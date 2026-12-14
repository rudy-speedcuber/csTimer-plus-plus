"use strict";

/**
 * csTimer++ — Solid csTimer-Style 3D SmartCube & GAN Gyroscope (Optimized Zero-Alloc Hot Path)
 *
 * - Classic csTimer vcube look with opaque black body + core (zero back-sticker bleed) and tight borders
 * - Default & Gyro-Reset angle: ~2/3 Green (F) and ~1/3 White (U) (pitch = 32 deg)
 * - Physical cube gestures: U4 -> Reset Gyroscope, D4 -> Reset Cube State (Mark Solved)
 * - 3-Layer GAN IMU drift compensation (slice & wide-move exact-90° correction + stationary ZUPT deadzone/bias lock + U4 hard reset)
 * - Pre-allocated scratch math objects & idle-sleep rAF loop (0% idle GPU/CPU)
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var INDEX_SIDE = ['U', 'R', 'F', 'D', 'L', 'B'];
	var DEFAULT_RAW_HEX = [0xffffff, 0xff0000, 0x00dd00, 0xffff00, 0xffaa00, 0x0000ff];

	// Exact viewing angle for ~2/3 Green (66.5%) + ~1/3 White (33.5%) at FOV 28 deg, dist 6.8
	var DEFAULT_PITCH = 0.5585;
	var DEFAULT_YAW = 0.0;
	var DEFAULT_CAM_DIST = 6.8;
	var GYRO_SMOOTH = 0.34;

	var FACE_NORMALS = {
		U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1],
		D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1]
	};
	var FACE_ROT_AXIS = {
		U: [0, -1, 0], R: [-1, 0, 0], F: [0, 0, -1],
		D: [0, 1, 0], L: [1, 0, 0], B: [0, 0, 1]
	};
	var FACE_ORIENTATION = [
		{ name: 'U', rotX: -Math.PI / 2, rotY: 0, rotZ: 0 },
		{ name: 'R', rotX: 0, rotY: Math.PI / 2, rotZ: 0 },
		{ name: 'F', rotX: 0, rotY: 0, rotZ: 0 },
		{ name: 'D', rotX: Math.PI / 2, rotY: 0, rotZ: 0 },
		{ name: 'L', rotX: 0, rotY: -Math.PI / 2, rotZ: 0 },
		{ name: 'B', rotX: 0, rotY: Math.PI, rotZ: 0 }
	];

	function easeOutCubic(t) {
		var inv = 1 - t;
		return 1 - inv * inv * inv;
	}

	function easeInOutCubic(t) {
		var x = t < 0 ? 0 : (t > 1 ? 1 : t);
		return x < 0.5 ? (4 * x * x * x) : (1 - Math.pow(-2 * x + 2, 3) / 2);
	}

	function getSliceCoreRotation(moveA, moveB) {
		var key = moveA + '|' + moveB;
		switch (key) {
			case "R'|L": case "L|R'": return { axis: [1, 0, 0], angle: -Math.PI / 2, name: "M'" };
			case "R|L'": case "L'|R": return { axis: [1, 0, 0], angle:  Math.PI / 2, name: "M"  };
			case "U'|D": case "D|U'": return { axis: [0, 1, 0], angle: -Math.PI / 2, name: "E'" };
			case "U|D'": case "D'|U": return { axis: [0, 1, 0], angle:  Math.PI / 2, name: "E"  };
			case "F'|B": case "B|F'": return { axis: [0, 0, 1], angle: -Math.PI / 2, name: "S"  };
			case "F|B'": case "B'|F": return { axis: [0, 0, 1], angle:  Math.PI / 2, name: "S'" };
			default: return null;
		}
	}

	/**
	 * Exact 90° core rotation for physical wide moves (e.g. holding L while turning R+M = 'r'
	 * reports physical encoder move 'L' while rotating the core by 'x' = [-1,0,0] +pi/2).
	 */
	function getWideCoreRotation(moveStr) {
		switch (moveStr) {
			case "L":  return { axis: [-1, 0, 0], angle:  Math.PI / 2, name: "r"  };
			case "L'": return { axis: [ 1, 0, 0], angle:  Math.PI / 2, name: "r'" };
			case "R":  return { axis: [ 1, 0, 0], angle:  Math.PI / 2, name: "l"  };
			case "R'": return { axis: [-1, 0, 0], angle:  Math.PI / 2, name: "l'" };
			case "D":  return { axis: [0, -1, 0], angle:  Math.PI / 2, name: "u"  };
			case "D'": return { axis: [0,  1, 0], angle:  Math.PI / 2, name: "u'" };
			case "U":  return { axis: [0,  1, 0], angle:  Math.PI / 2, name: "d"  };
			case "U'": return { axis: [0, -1, 0], angle:  Math.PI / 2, name: "d'" };
			case "B":  return { axis: [0, 0, -1], angle:  Math.PI / 2, name: "f"  };
			case "B'": return { axis: [0, 0,  1], angle:  Math.PI / 2, name: "f'" };
			case "F":  return { axis: [0, 0,  1], angle:  Math.PI / 2, name: "b"  };
			case "F'": return { axis: [0, 0, -1], angle:  Math.PI / 2, name: "b'" };
			default: return null;
		}
	}

	// Exact 24 Three.js quaternions matching csTimer's mathlib.CubieCube.rot2str[0..23]
	var cachedOriQuats = null;
	function getOriQuats(T) {
		if (cachedOriQuats) return cachedOriQuats;
		if (typeof mathlib === 'undefined' || !mathlib.CubieCube || !mathlib.CubieCube.rot2str) return null;
		var rot2str = mathlib.CubieCube.rot2str;
		var rotQ = {
			x: new T.Quaternion().setFromAxisAngle(new T.Vector3(-1, 0, 0), Math.PI / 2),
			y: new T.Quaternion().setFromAxisAngle(new T.Vector3(0, -1, 0), Math.PI / 2),
			z: new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, -1), Math.PI / 2)
		};
		var list = [];
		for (var ori = 0; ori < 24; ori++) {
			var q = new T.Quaternion();
			var parts = (rot2str[ori] || '').split(/\s+/);
			for (var p = 0; p < parts.length; p++) {
				var tok = parts[p];
				if (!tok) continue;
				var ax = tok.charAt(0);
				var cnt = tok.charAt(1) === '2' ? 2 : (tok.charAt(1) === "'" ? 3 : 1);
				if (rotQ[ax]) {
					for (var k = 0; k < cnt; k++) q.premultiply(rotQ[ax]);
				}
			}
			list.push(q.normalize());
		}
		cachedOriQuats = list;
		return list;
	}

	function quatToOri(quat, T) {
		var list = getOriQuats(T || window.THREE_GL);
		if (!list || !quat) return 0;
		var bestOri = 0, bestDot = -1;
		for (var i = 0; i < 24; i++) {
			var d = Math.abs(quat.dot(list[i]));
			if (d > bestDot) { bestDot = d; bestOri = i; }
		}
		return bestOri;
	}

	/**
	 * Hysteresis-guarded orientation quantization: stays on prevOri until the cube genuinely
	 * reaches within ~32° (0.56 rad) of another discrete orientation (rotated >=58° away from prevOri).
	 * Eliminates 45°-boundary hand-wobble flickers during fast speedsolves!
	 */
	function quatToOriHysteresis(quat, prevOri, T) {
		var list = getOriQuats(T || window.THREE_GL);
		if (!list || !quat) return typeof prevOri === 'number' ? prevOri : 0;
		var bestOri = 0, bestDot = -1;
		for (var i = 0; i < 24; i++) {
			var d = Math.abs(quat.dot(list[i]));
			if (d > bestDot) { bestDot = d; bestOri = i; }
		}
		if (typeof prevOri !== 'number' || prevOri < 0 || prevOri >= 24 || bestOri === prevOri) {
			return bestOri;
		}
		// cos(32° / 2) = cos(16°) ≈ 0.9613 => only switch when clearly settled near the new 90° face!
		return bestDot >= 0.9613 ? bestOri : prevOri;
	}

	function createStickerGeometry(T, size, cornerRadius) {
		var half = size / 2;
		var r = Math.min(cornerRadius, half * 0.35);
		var shape = new T.Shape();
		shape.moveTo(-half + r, -half);
		shape.lineTo(half - r, -half);
		shape.quadraticCurveTo(half, -half, half, -half + r);
		shape.lineTo(half, half - r);
		shape.quadraticCurveTo(half, half, half - r, half);
		shape.lineTo(-half + r, half);
		shape.quadraticCurveTo(-half, half, -half, half - r);
		shape.lineTo(-half, -half + r);
		shape.quadraticCurveTo(-half, -half, -half + r, -half);
		var geom = new T.ShapeGeometry(shape, 4);
		geom.computeVertexNormals();
		return geom;
	}

	function CstppCube3DScene() {
		var T = window.THREE_GL;
		var that = this;
		this._disposed = false;

		var wrap = document.createElement('div');
		wrap.className = 'cstpp-cube-wrap';

		var renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		renderer.toneMapping = T.NoToneMapping;
		if (T.SRGBColorSpace) renderer.outputColorSpace = T.SRGBColorSpace;

		var canvas = renderer.domElement;
		canvas.className = 'cstpp-cube-canvas';
		wrap.appendChild(canvas);

		var scene = new T.Scene();
		var camera = new T.PerspectiveCamera(28, 1, 0.1, 100);

		scene.add(new T.AmbientLight(0xffffff, 2.55));
		var keyLight = new T.DirectionalLight(0xffffff, 0.62);
		keyLight.position.set(2.5, 6.0, 5.5);
		scene.add(keyLight);
		var fillLight = new T.DirectionalLight(0xffffff, 0.25);
		fillLight.position.set(-4.0, -2.0, 3.0);
		scene.add(fillLight);

		var rootGroup = new T.Group();
		var cubeGroup = new T.Group();
		var activePivot = new T.Group();
		cubeGroup.add(activePivot);
		rootGroup.add(cubeGroup);
		scene.add(rootGroup);

		// Reusable scratch math objects (zero allocations in rAF & gyro hot paths)
		var _identQ = new T.Quaternion();
		var _tmpQ1 = new T.Quaternion();
		var _tmpQ2 = new T.Quaternion();
		var _tmpQ3 = new T.Quaternion();
		var _tmpQ4 = new T.Quaternion();
		var _tmpV1 = new T.Vector3();
		var _activeAxisVec = new T.Vector3();
		var _tmpM1 = new T.Matrix4();
		var _upAxis = new T.Vector3(0, 1, 0);

		var dimension = 3;
		var rawFaceColors = DEFAULT_RAW_HEX.slice();
		var cubies = [];
		var centerCubies = [];
		var tileMaterials = [];
		var bodyMaterial = null;
		var coreMesh = null;
		var geometriesToDispose = [];
		var moveListeners = [];

		var moveQueue = [];
		var activeMove = null;
		var rafId = null;
		var lastFrameTs = 0;

		var orbitYaw = DEFAULT_YAW;
		var orbitPitch = DEFAULT_PITCH;
		var dragState = null;

		// Gyroscope + Drift Compensation state (Slice-pair exact-90° + Stationary ZUPT Lock)
		var gyroActive = false;
		var gyroFrontLocal = new T.Vector3(0, 0, 1);
		var gyroRawLast = new T.Quaternion();
		var gyroHasRaw = false;
		var gyroBasisLeft = new T.Quaternion();
		var gyroBasisRight = new T.Quaternion();
		var gyroHasBasis = false;
		var gyroDriftFix = new T.Quaternion();
		var gyroDriftFixTarget = new T.Quaternion();
		var gyroTargetQuat = new T.Quaternion();
		var gyroDisplayQuat = new T.Quaternion();
		var gyroStillAnchorRaw = new T.Quaternion();
		var gyroHasStillAnchor = false;
		var gyroStillSince = 0;
		var gyroStationaryLocked = false;
		var gyroLockedDisp = new T.Quaternion();
		var gyroLockLastAbsorbTs = 0;
		// Online hardware MEMS World-Y bias estimator (rad/s) + cardinal upright yaw anchor
		var gyroYawBiasRate = 0;
		var gyroLastPacketTs = 0;
		var gyroBiasRefRaw = new T.Quaternion();
		var gyroBiasRefTs = 0;
		var cardinalYawSamples = [];
		var gyroHistory = [];
		var pendingCoreComp = null;
		var sliceBurst = null;
		var previewState = null;
		var playbackQuatActive = false;
		var reconPlaybackMode = false;
		var reconSpeedMult = 1;

		function applyCameraTransform() {
			var effDist = DEFAULT_CAM_DIST / Math.min(1, Math.max(0.35, camera.aspect || 1));
			camera.position.set(
				effDist * Math.sin(orbitYaw) * Math.cos(orbitPitch),
				effDist * Math.sin(orbitPitch),
				effDist * Math.cos(orbitYaw) * Math.cos(orbitPitch)
			);
			camera.lookAt(0, 0, 0);
		}

		canvas.addEventListener('pointerdown', function (e) {
			if (e.button !== 0) return;
			dragState = { x: e.clientX, y: e.clientY, yaw: orbitYaw, pitch: orbitPitch };
			try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
		});
		canvas.addEventListener('pointermove', function (e) {
			if (!dragState) return;
			orbitYaw = dragState.yaw - (e.clientX - dragState.x) * 0.009;
			orbitPitch = Math.max(-1.3, Math.min(1.3, dragState.pitch + (e.clientY - dragState.y) * 0.009));
			applyCameraTransform();
			renderOnce();
		});
		canvas.addEventListener('pointerup', function (e) {
			if (!dragState) return;
			dragState = null;
			try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
		});
		canvas.addEventListener('pointercancel', function (e) {
			if (!dragState) return;
			dragState = null;
			try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
		});
		canvas.addEventListener('dblclick', function (e) {
			e.stopPropagation();
			that.resetGyro();
		});
		canvas.addEventListener('webglcontextlost', function (e) {
			that._contextLost = true;
			if (e && e.preventDefault) e.preventDefault();
		});

		function disposeCubeMeshes() {
			if (activeMove) finishActiveMove(true);
			moveQueue.length = 0;
			for (var i = 0; i < cubies.length; i++) cubeGroup.remove(cubies[i]);
			if (coreMesh) { cubeGroup.remove(coreMesh); coreMesh = null; }
			for (var g = 0; g < geometriesToDispose.length; g++) geometriesToDispose[g].dispose();
			geometriesToDispose.length = 0;
			for (var m = 0; m < tileMaterials.length; m++) tileMaterials[m].dispose();
			tileMaterials.length = 0;
			if (bodyMaterial) { bodyMaterial.dispose(); bodyMaterial = null; }
			cubies.length = 0;
			centerCubies.length = 0;
		}

		function buildCube(dim, faceColors) {
			disposeCubeMeshes();
			dimension = Math.max(2, Math.min(7, ~~dim || 3));
			if (faceColors && faceColors.length >= 6) rawFaceColors = faceColors.slice(0, 6);

			var totalSpan = 1.92;
			var step = totalSpan / dimension;
			var bodySize = step * 0.992;
			var bodyGeom = new T.BoxGeometry(bodySize, bodySize, bodySize);
			geometriesToDispose.push(bodyGeom);

			var tileSize = bodySize * 0.928;
			var tileGeom = createStickerGeometry(T, tileSize, tileSize * 0.055);
			geometriesToDispose.push(tileGeom);

			bodyMaterial = new T.MeshBasicMaterial({ color: 0x0e0e10 });
			for (var f = 0; f < 6; f++) {
				tileMaterials.push(new T.MeshLambertMaterial({ color: rawFaceColors[f] }));
			}

			var coreGeom = new T.SphereGeometry(totalSpan * 0.46, 20, 16);
			geometriesToDispose.push(coreGeom);
			coreMesh = new T.Mesh(coreGeom, bodyMaterial);
			cubeGroup.add(coreMesh);

			var halfIdx = (dimension - 1) / 2;
			var stickerOffset = bodySize / 2 + 0.0025;

			for (var ix = 0; ix < dimension; ix++) {
				for (var iy = 0; iy < dimension; iy++) {
					for (var iz = 0; iz < dimension; iz++) {
						if (ix > 0 && ix < dimension - 1 && iy > 0 && iy < dimension - 1 && iz > 0 && iz < dimension - 1) continue;

						var cubie = new T.Group();
						cubie.position.set((ix - halfIdx) * step, (iy - halfIdx) * step, (iz - halfIdx) * step);
						cubie.userData = { step: step, halfIdx: halfIdx, homeCenter: null };
						cubie.add(new T.Mesh(bodyGeom, bodyMaterial));

						var faces = [];
						if (iy === dimension - 1) faces.push(0);
						if (ix === dimension - 1) faces.push(1);
						if (iz === dimension - 1) faces.push(2);
						if (iy === 0) faces.push(3);
						if (ix === 0) faces.push(4);
						if (iz === 0) faces.push(5);

						if (dimension % 2 === 1 && faces.length === 1) {
							cubie.userData.homeCenter = INDEX_SIDE[faces[0]];
							centerCubies.push(cubie);
						}

						for (var fi = 0; fi < faces.length; fi++) {
							var faceIdx = faces[fi];
							var fo = FACE_ORIENTATION[faceIdx];
							var n = FACE_NORMALS[fo.name];
							var mat = tileMaterials[faceIdx];
							var tile = new T.Mesh(tileGeom, mat);
							tile.position.set(n[0] * stickerOffset, n[1] * stickerOffset, n[2] * stickerOffset);
							tile.rotation.set(fo.rotX, fo.rotY, fo.rotZ);
							cubie.add(tile);
						}

						cubeGroup.add(cubie);
						cubies.push(cubie);
					}
				}
			}

			updateFrontVectorFromCenters();
			applyCameraTransform();
			renderOnce();
		}

		function snapCubieTransform(cubie) {
			var step = cubie.userData.step;
			var halfIdx = cubie.userData.halfIdx;
			cubie.position.set(
				(Math.round(cubie.position.x / step + halfIdx) - halfIdx) * step,
				(Math.round(cubie.position.y / step + halfIdx) - halfIdx) * step,
				(Math.round(cubie.position.z / step + halfIdx) - halfIdx) * step
			);
			_tmpM1.makeRotationFromQuaternion(cubie.quaternion);
			var e = _tmpM1.elements;
			for (var i = 0; i < 15; i++) {
				if (i === 12 || i === 13 || i === 14) continue;
				e[i] = Math.abs(e[i]) > 0.5 ? (e[i] > 0 ? 1 : -1) : 0;
			}
			e[15] = 1;
			cubie.quaternion.setFromRotationMatrix(_tmpM1);
			cubie.updateMatrixWorld(true);
		}

		function updateFrontVectorFromCenters() {
			if (!centerCubies.length) return;
			var best = null, bestZ = -Infinity;
			for (var i = 0; i < centerCubies.length; i++) {
				if (centerCubies[i].position.z > bestZ) {
					bestZ = centerCubies[i].position.z;
					best = centerCubies[i];
				}
			}
			if (best && best.userData.homeCenter) {
				var fn = FACE_NORMALS[best.userData.homeCenter] || [0, 0, 1];
				gyroFrontLocal.set(fn[0], fn[1], fn[2]).normalize();
				// Only initialize basis on first gyro calibration; never re-zero an active gyro on D4 rebuild
				if (gyroHasRaw && !gyroHasBasis) computeScreenFrameBasis(gyroRawLast);
			}
		}

		function getPiecesForMove(move) {
			var lStart = move[0];
			var lEnd = move[1] < 0 ? (dimension + 1 + move[1]) : Math.min(move[1], dimension);
			var norm = FACE_NORMALS[move[2]];
			if (!norm) return [];
			var step = 1.92 / dimension;
			var halfIdx = (dimension - 1) / 2;
			var selected = [];
			for (var i = 0; i < cubies.length; i++) {
				var c = cubies[i];
				var layerIdx;
				if (norm[0] !== 0) {
					var gx = Math.round(c.position.x / step + halfIdx);
					layerIdx = norm[0] > 0 ? (dimension - gx) : (gx + 1);
				} else if (norm[1] !== 0) {
					var gy = Math.round(c.position.y / step + halfIdx);
					layerIdx = norm[1] > 0 ? (dimension - gy) : (gy + 1);
				} else {
					var gz = Math.round(c.position.z / step + halfIdx);
					layerIdx = norm[2] > 0 ? (dimension - gz) : (gz + 1);
				}
				if (layerIdx >= lStart && layerIdx <= lEnd) selected.push(c);
			}
			return selected;
		}

		function fireMoveEvent(move, mstep, ts) {
			for (var i = 0; i < moveListeners.length; i++) moveListeners[i](move, mstep, ts);
		}

		function startNextMove() {
			if (activeMove || moveQueue.length === 0) return;
			var item = moveQueue.shift();
			var move = item[0], ts = item[1];
			var axisArr = FACE_ROT_AXIS[move[2]];
			if (!axisArr) { fireMoveEvent(move, 2, ts); return; }

			var pieces = getPiecesForMove(move);
			activePivot.quaternion.identity();
			activePivot.updateMatrixWorld(true);
			for (var i = 0; i < pieces.length; i++) activePivot.attach(pieces[i]);

			var baseDur;
			if (reconPlaybackMode) {
				var isWholeRot = (move[0] <= 1 && move[1] >= dimension);
				var spd = Math.max(0.25, Math.min(3, reconSpeedMult || 1));
				baseDur = Math.max(40, Math.min(260, Math.round((isWholeRot ? 135 : 95) / spd)));
			} else {
				var speedProp = (typeof kernel !== 'undefined' && kernel.getProp) ? ~~kernel.getProp('vrcSpeed', 100) : 100;
				baseDur = speedProp <= 0 ? 1 : Math.min(260, Math.max(40, speedProp));
			}
			_activeAxisVec.set(axisArr[0], axisArr[1], axisArr[2]);
			activeMove = {
				move: move,
				ts: ts,
				pieces: pieces,
				axisVec: _activeAxisVec,
				targetAngle: move[3] * (Math.PI / 2),
				progress: 0,
				duration: baseDur * Math.max(0.35, 1 / (1 + moveQueue.length * (reconPlaybackMode ? 0.22 : 0.45)))
			};
			fireMoveEvent(move, 1, ts);
		}

		function finishActiveMove(silent) {
			if (!activeMove) return;
			var am = activeMove;
			activePivot.quaternion.setFromAxisAngle(am.axisVec, am.targetAngle);
			activePivot.updateMatrixWorld(true);
			for (var i = 0; i < am.pieces.length; i++) {
				cubeGroup.attach(am.pieces[i]);
				snapCubieTransform(am.pieces[i]);
			}
			activePivot.quaternion.identity();
			activeMove = null;
			if (am.move[0] <= 1 && am.move[1] >= dimension) updateFrontVectorFromCenters();
			if (!silent) fireMoveEvent(am.move, 2, am.ts);
		}

		function clearMovePreview() {
			if (!previewState) return;
			var ps = previewState;
			previewState = null;
			activePivot.quaternion.identity();
			activePivot.updateMatrixWorld(true);
			for (var i = 0; i < ps.pieces.length; i++) {
				cubeGroup.attach(ps.pieces[i]);
				snapCubieTransform(ps.pieces[i]);
			}
			activePivot.quaternion.identity();
		}

		this.clearMovePreview = clearMovePreview;

		/**
		 * Deterministically pose a single move/rotation at fractional progress (0..1) without committing it.
		 * Used by the offline GIF exporter to animate smooth face turns, slices, wide moves, and x/y/z rotations.
		 */
		this.setMovePreview = function (move, frac) {
			if (that._disposed) return false;
			if (!move || !(frac > 0)) {
				clearMovePreview();
				return false;
			}
			if (activeMove) finishActiveMove(false);
			var axisArr = FACE_ROT_AXIS[move[2]];
			if (!axisArr) {
				clearMovePreview();
				return false;
			}
			var sameMove = !!(previewState &&
				previewState.move[0] === move[0] &&
				previewState.move[1] === move[1] &&
				previewState.move[2] === move[2] &&
				previewState.move[3] === move[3]);
			if (!sameMove) {
				clearMovePreview();
				var pieces = getPiecesForMove(move);
				activePivot.quaternion.identity();
				activePivot.updateMatrixWorld(true);
				for (var i = 0; i < pieces.length; i++) activePivot.attach(pieces[i]);
				_activeAxisVec.set(axisArr[0], axisArr[1], axisArr[2]);
				previewState = {
					move: move,
					pieces: pieces,
					axisVec: _activeAxisVec.clone(),
					targetAngle: move[3] * (Math.PI / 2)
				};
			}
			var clamped = frac >= 1 ? 1 : frac;
			activePivot.quaternion.setFromAxisAngle(previewState.axisVec, previewState.targetAngle * easeInOutCubic(clamped));
			activePivot.updateMatrixWorld(true);
			renderOnce();
			return true;
		};

		function applyMoveImmediate(move, ts) {
			if (previewState) clearMovePreview();
			var axisArr = FACE_ROT_AXIS[move[2]];
			if (!axisArr) { fireMoveEvent(move, 2, ts); return; }
			var pieces = getPiecesForMove(move);
			_tmpV1.set(axisArr[0], axisArr[1], axisArr[2]);
			_tmpQ1.setFromAxisAngle(_tmpV1, move[3] * (Math.PI / 2));
			for (var i = 0; i < pieces.length; i++) {
				pieces[i].position.applyQuaternion(_tmpQ1);
				pieces[i].quaternion.premultiply(_tmpQ1);
				snapCubieTransform(pieces[i]);
			}
			if (move[0] <= 1 && move[1] >= dimension) updateFrontVectorFromCenters();
			fireMoveEvent(move, 2, ts);
		}

		function writeDisplayFromRaw(qRaw, driftQuat, outQ) {
			outQ.copy(gyroBasisLeft).multiply(qRaw).multiply(gyroBasisRight).normalize();
			if (driftQuat) outQ.premultiply(driftQuat).normalize();
			return outQ;
		}

		// Extract strictly pure World-Y (vertical gravity axis) twist: x === 0, z === 0 always!
		function extractWorldYTwist(q, outQ) {
			var s = q.w < 0 ? -1 : 1;
			var y = q.y * s;
			var w = q.w * s;
			var len = Math.hypot(y, w);
			if (len < 1e-5) return outQ.set(0, 0, 0, 1);
			return outQ.set(0, y / len, 0, w / len);
		}

		function computeScreenFrameBasis(q0) {
			// GAN's 6-axis IMU already anchors +Y to real-world gravity.
			// When held reasonably upright (< ~38° tilt during U4/connect), zero ONLY the horizontal
			// World-Y heading so wrist tilt is NEVER baked into gyroBasisRight (which would otherwise
			// rotate into sideways ROLL after z2 / y flips!).
			var qYaw0 = extractWorldYTwist(q0, _tmpQ1);
			var qTilt = _tmpQ2.copy(qYaw0).invert().multiply(q0).normalize();
			var tiltAngle = 2 * Math.acos(Math.min(1, Math.abs(qTilt.w)));
			if (tiltAngle < 0.66) {
				gyroBasisLeft.copy(qYaw0).invert();
				gyroBasisRight.identity();
			} else {
				_tmpV1.copy(gyroFrontLocal).applyQuaternion(q0);
				var psi = Math.atan2(_tmpV1.x, _tmpV1.z);
				if (!isFinite(psi)) psi = 0;
				gyroBasisLeft.setFromAxisAngle(_upAxis, -psi);
				_tmpQ2.setFromAxisAngle(_upAxis, psi);
				gyroBasisRight.copy(q0).invert().multiply(_tmpQ2);
			}
			gyroHasBasis = true;
		}

		function getHistoryQuatBefore(ts, marginMs) {
			var cutoff = ts - (marginMs || 40);
			for (var i = gyroHistory.length - 1; i >= 0; i--) {
				if (gyroHistory[i].ts <= cutoff) return gyroHistory[i].qDisp.clone();
			}
			return gyroHistory.length > 0 ? gyroHistory[0].qDisp.clone() : null;
		}

		/**
		 * Find the most recent steady (low-angular-velocity) display pose BEFORE a fast slice/wide flick.
		 * Because the cube core starts rotating 35–75ms before the hall-sensor encoder triggers the BLE packet,
		 * scanning back for a quiet sample in [ts - 180ms, ts - 45ms] avoids capturing a mid-flight quaternion!
		 */
		function getStableQuatBefore(ts) {
			var hi = ts - 45;
			var lo = ts - 185;
			for (var i = gyroHistory.length - 1; i >= 1; i--) {
				var cur = gyroHistory[i];
				if (cur.ts > hi) continue;
				if (cur.ts < lo) break;
				var prev = gyroHistory[i - 1];
				if (cur.qDisp.angleTo(prev.qDisp) < 0.08) {
					return cur.qDisp.clone();
				}
			}
			return getHistoryQuatBefore(ts, 80);
		}

		/**
		 * Returns true if the physical encoder face `moveStr` (e.g. 'U', 'F', 'D', 'B')
		 * currently faces World UP (+Y) or World DOWN (-Y) given the cube's live orientation.
		 * Crucial for <M, U> spam (Roux LSE): after M', physical 'F' is on top (World +Y);
		 * after M2, 'D' is on top; after 3x M', 'B' is on top!
		 */
		function isWorldUpDownMove(moveStr) {
			var f0 = moveStr ? moveStr.charAt(0) : '';
			var nArr = FACE_NORMALS[f0];
			if (!nArr) return false;
			if (!gyroActive || !gyroHasRaw || !gyroHasBasis) {
				return f0 === 'U' || f0 === 'D';
			}
			var qNow = writeDisplayFromRaw(gyroRawLast, gyroDriftFixTarget, _tmpQ1);
			_tmpV1.set(nArr[0], nArr[1], nArr[2]).applyQuaternion(qNow);
			return Math.abs(_tmpV1.y) > 0.70;
		}

		/**
		 * Apply ONLY the pure World-Y (horizontal yaw) component of a verified slice/wide drift error.
		 * Handles high-speed MEMS saturation spikes while rejecting real wrist regrips
		 * via tilt agreement (< ~19.5° residual tilt error).
		 */
		function applyYawOnlyDriftFix(qExpected, qAfter, maxYawErr, gain) {
			var qCorr = _tmpQ4.copy(qExpected).multiply(_tmpQ2.copy(qAfter).invert()).normalize();
			var twistY = extractWorldYTwist(qCorr, _tmpQ2);
			var yawErr = 2 * Math.acos(Math.min(1, Math.abs(twistY.w)));
			var qTiltErr = _tmpQ1.copy(twistY).invert().multiply(qCorr).normalize();
			var tiltErr = 2 * Math.acos(Math.min(1, Math.abs(qTiltErr.w)));
			var capYaw = maxYawErr || 0.56;
			if (tiltErr < 0.34 && yawErr > 0.012 && yawErr < capYaw) {
				_tmpQ4.copy(_identQ).slerp(twistY, gain || 0.85);
				gyroStationaryLocked = false;
				gyroDriftFixTarget.premultiply(_tmpQ4).normalize();
				extractWorldYTwist(gyroDriftFixTarget, gyroDriftFixTarget);
				cardinalYawSamples.length = 0;
				writeDisplayFromRaw(gyroRawLast, gyroDriftFix, gyroTargetQuat);
				ensureLoopRunning();
				return true;
			}
			return false;
		}

		function clearSliceBurst() {
			if (sliceBurst && sliceBurst.timer) {
				clearTimeout(sliceBurst.timer);
			}
			sliceBurst = null;
		}

		function clearPendingCoreComp() {
			if (pendingCoreComp && pendingCoreComp.timer) {
				clearTimeout(pendingCoreComp.timer);
			}
			pendingCoreComp = null;
			clearSliceBurst();
		}

		function evaluateSliceBurst(clearAfter) {
			var sb = sliceBurst;
			if (!sb) return false;
			if (clearAfter) {
				if (sb.timer) { clearTimeout(sb.timer); sb.timer = null; }
				sliceBurst = null;
			}
			if (!isGyroDriftCompEnabled() || !gyroHasRaw || !gyroHasBasis) return false;
			var qAfter = writeDisplayFromRaw(gyroRawLast, gyroDriftFixTarget, _tmpQ1);
			var qExpected = _tmpQ3.copy(sb.qBase).multiply(sb.expectedRot).normalize();
			// Burst-scaled yaw cap (stays safely below 90° so real intentional y rotations are never cancelled)
			var capYaw = Math.min(1.15, 0.58 + sb.count * 0.14);
			var fixed = applyYawOnlyDriftFix(qExpected, qAfter, capYaw, 0.88);
			// If user performed an intentional ~90° y rotation (> 70° yaw error), retire the burst cleanly
			if (!fixed) {
				var qDiff = _tmpQ4.copy(qExpected).multiply(_tmpQ2.copy(qAfter).invert()).normalize();
				var twY = extractWorldYTwist(qDiff, _tmpQ2);
				var yErr = 2 * Math.acos(Math.min(1, Math.abs(twY.w)));
				if (yErr > 1.22) clearSliceBurst();
			}
			return fixed;
		}

		function evaluatePendingCoreComp() {
			var comp = pendingCoreComp;
			if (!comp) {
				if (sliceBurst) return evaluateSliceBurst(true);
				return false;
			}
			if (comp.timer) { clearTimeout(comp.timer); comp.timer = null; }
			pendingCoreComp = null;
			if (!isGyroDriftCompEnabled() || !gyroHasRaw || !gyroHasBasis) return false;

			var qAfter = writeDisplayFromRaw(gyroRawLast, gyroDriftFixTarget, _tmpQ1);
			var qExpected = _tmpQ3.copy(comp.qBefore).multiply(comp.expectedRot).normalize();

			if (!comp.isSlice) {
				// Confirm physical core actually rotated ~90° in the expected wide-move direction
				// (rejects normal outer turns where dist < 58°, and rejects unrelated regrips)
				var distFromBefore = qAfter.angleTo(comp.qBefore);
				if (distFromBefore < 1.02) return false;
				if (qAfter.angleTo(qExpected) > 0.58) return false;
			}
			var capYaw = comp.isSlice ? Math.min(1.15, 0.58 + comp.count * 0.14) : 0.56;
			var ok = applyYawOnlyDriftFix(qExpected, qAfter, capYaw, 0.86);
			if (comp.isSlice && sliceBurst && (Date.now() - sliceBurst.lastSliceTs) >= 520) {
				clearSliceBurst();
			}
			return ok;
		}

		this.cancelPendingWide = function () {
			if (pendingCoreComp && !pendingCoreComp.isSlice) {
				if (pendingCoreComp.timer) clearTimeout(pendingCoreComp.timer);
				pendingCoreComp = null;
			}
		};
		this.flushPendingCoreComp = evaluatePendingCoreComp;

		/**
		 * Layer 1A Drift Compensation: Burst-aware Slice (M / M2 / E / S) & <M, U> Spam World-Y yaw lock.
		 * Maintains a continuous pre-burst anchor across rapid M'/U/M'/U2/M' sequences so intervening
		 * top/bottom-layer turns (even when reported as F/D/B after core pitch!) trigger incremental
		 * yaw cancellation instead of breaking the chain or letting drift snowball.
		 */
		this.compensateSliceDrift = function (sliceInfo, firstMoveTs, secondMoveTs) {
			if (!isGyroDriftCompEnabled() || !gyroActive || !gyroHasBasis || !sliceInfo) return false;
			var nowTs = secondMoveTs || firstMoveTs || Date.now();
			var axKey = sliceInfo.name ? sliceInfo.name.charAt(0) : 'M';
			_tmpV1.set(sliceInfo.axis[0], sliceInfo.axis[1], sliceInfo.axis[2]);
			var qStep = new T.Quaternion().setFromAxisAngle(_tmpV1, sliceInfo.angle);

			// Cancel any pending non-slice wide candidate started by the 1st half of this slice
			var upgradedWideQBefore = null;
			if (pendingCoreComp && !pendingCoreComp.isSlice && Math.abs(pendingCoreComp.startTs - firstMoveTs) <= 130) {
				upgradedWideQBefore = pendingCoreComp.qBefore;
				if (pendingCoreComp.timer) clearTimeout(pendingCoreComp.timer);
				pendingCoreComp = null;
			} else if (pendingCoreComp && !pendingCoreComp.isSlice) {
				if ((firstMoveTs - pendingCoreComp.lastMoveTs) >= 85) evaluatePendingCoreComp();
				else {
					if (pendingCoreComp.timer) clearTimeout(pendingCoreComp.timer);
					pendingCoreComp = null;
				}
			}

			// Continue active same-axis slice burst (e.g. M' U M' U2 M' or M2 within 620ms)
			if (sliceBurst && sliceBurst.axisKey === axKey && (firstMoveTs - sliceBurst.lastSliceTs) <= 620) {
				if (sliceBurst.timer) clearTimeout(sliceBurst.timer);
				sliceBurst.expectedRot.multiply(qStep).normalize();
				sliceBurst.lastSliceTs = nowTs;
				sliceBurst.count++;
				// Also update pendingCoreComp mirror for flushPendingCoreComp compatibility
				if (pendingCoreComp && pendingCoreComp.timer) clearTimeout(pendingCoreComp.timer);
				pendingCoreComp = {
					qBefore: sliceBurst.qBase,
					expectedRot: sliceBurst.expectedRot.clone(),
					startTs: firstMoveTs,
					lastMoveTs: nowTs,
					count: sliceBurst.count,
					isSlice: true,
					axisKey: axKey,
					timer: setTimeout(function () { evaluatePendingCoreComp(); }, 110)
				};
				sliceBurst.timer = setTimeout(function () { evaluateSliceBurst(true); }, 640);
				// On rapid back-to-back slices without U (e.g. M2 M2), apply incremental mid-burst yaw check every 2 slices
				if (sliceBurst.count >= 2 && (sliceBurst.count % 2 === 0)) {
					evaluateSliceBurst(false);
				}
				return true;
			}

			// Start a fresh slice burst anchored cleanly BEFORE the first slice flick
			if (sliceBurst) evaluateSliceBurst(true);
			var qBefore = upgradedWideQBefore || getStableQuatBefore(firstMoveTs);
			if (!qBefore) return false;
			sliceBurst = {
				qBase: qBefore.clone(),
				expectedRot: qStep.clone(),
				axisKey: axKey,
				lastSliceTs: nowTs,
				count: 1,
				timer: setTimeout(function () { evaluateSliceBurst(true); }, 640)
			};
			if (pendingCoreComp && pendingCoreComp.timer) clearTimeout(pendingCoreComp.timer);
			pendingCoreComp = {
				qBefore: sliceBurst.qBase,
				expectedRot: sliceBurst.expectedRot.clone(),
				startTs: firstMoveTs,
				lastMoveTs: nowTs,
				count: 1,
				isSlice: true,
				axisKey: axKey,
				timer: setTimeout(function () { evaluatePendingCoreComp(); }, 110)
			};
			return true;
		};

		/**
		 * Layer 1B Drift Compensation: Wide-move (Rw/Lw/Fw/Bw) exact-90° World-Y yaw error cancellation.
		 * - Uses World-UP/DOWN normal check (`isWorldUpDownMove`) instead of static U/D letters so
		 *   top-layer U flicks after M'/M2 (reported by encoder as F/D/B!) NEVER trigger false Bw wide
		 *   compensation and instead perform immediate mid-burst yaw cancellation!
		 */
		this.compensateWideDrift = function (moveStr, moveTs) {
			if (!isGyroDriftCompEnabled() || !gyroActive || !gyroHasBasis) return false;
			var f0 = moveStr ? moveStr.charAt(0) : '';

			// World-UP/DOWN turn (e.g. U before M', F after M', D after M2, B after 3xM'):
			// NEVER treat as wide move; if an M/S slice burst is active, this is the ideal quiet moment
			// between slices to immediately absorb the just-finished slice's yaw drift!
			if (isWorldUpDownMove(moveStr)) {
				if (sliceBurst && (sliceBurst.axisKey === 'M' || sliceBurst.axisKey === 'S') &&
					(moveTs - sliceBurst.lastSliceTs) <= 620) {
					if ((moveTs - sliceBurst.lastSliceTs) >= 35) {
						evaluateSliceBurst(false);
					}
					if (sliceBurst && sliceBurst.timer) clearTimeout(sliceBurst.timer);
					if (sliceBurst) {
						sliceBurst.timer = setTimeout(function () { evaluateSliceBurst(true); }, 640);
					}
				}
				return false;
			}

			// If we're in the middle of an M/S slice burst and an R/L (or F/B) move arrives,
			// it is very likely the 1st half of the next M (or S) slice — do NOT flush the pending slice mid-flight!
			if (sliceBurst && (moveTs - sliceBurst.lastSliceTs) <= 620) {
				var isBurstSliceFace = (sliceBurst.axisKey === 'M' && (f0 === 'R' || f0 === 'L')) ||
					(sliceBurst.axisKey === 'S' && (f0 === 'F' || f0 === 'B'));
				if (isBurstSliceFace) {
					return false;
				}
			}

			var wideInfo = getWideCoreRotation(moveStr);
			if (!wideInfo) return false;

			// If a previous wide/slice has already settled (>= 85ms), evaluate it BEFORE starting a new one!
			if (pendingCoreComp) {
				if ((moveTs - pendingCoreComp.lastMoveTs) >= 85) {
					evaluatePendingCoreComp();
				} else {
					return false;
				}
			}

			var qBefore = getStableQuatBefore(moveTs);
			if (!qBefore) return false;
			_tmpV1.set(wideInfo.axis[0], wideInfo.axis[1], wideInfo.axis[2]);
			var qStep = new T.Quaternion().setFromAxisAngle(_tmpV1, wideInfo.angle);
			pendingCoreComp = {
				qBefore: qBefore,
				expectedRot: qStep,
				startTs: moveTs,
				lastMoveTs: moveTs,
				count: 1,
				isSlice: false,
				timer: setTimeout(evaluatePendingCoreComp, 130)
			};
			return true;
		};

		/**
		 * Layer 3 Drift Compensation: Fast Cardinal-Yaw Anchor during active upright turning.
		 * Rapidly absorbs any residual yaw drift (up to ~42°) within 3 upright turns (< 0.5s).
		 */
		this.sampleActiveMoveHeading = function () {
			if (!isGyroDriftCompEnabled() || !gyroActive || !gyroHasBasis || gyroStationaryLocked) return false;
			var oriList = getOriQuats(T);
			if (!oriList) return false;
			var qNow = writeDisplayFromRaw(gyroRawLast, gyroDriftFixTarget, _tmpQ1);
			var nearestIdx = quatToOri(qNow, T);
			var qNear = oriList[nearestIdx];
			if (!qNear) return false;

			var qErr = _tmpQ2.copy(qNow).multiply(_tmpQ3.copy(qNear).invert()).normalize();
			var errYaw = extractWorldYTwist(qErr, _tmpQ3);
			var signedYawErr = 2 * Math.atan2(errYaw.y, errYaw.w);
			var qTilt = _tmpQ4.copy(errYaw).invert().multiply(qErr).normalize();
			var tiltErr = 2 * Math.acos(Math.min(1, Math.abs(qTilt.w)));

			// Only sample clean upright turns (allows ~28° natural wrist pitch, safely below 45° midpoint)
			if (tiltErr > 0.52 || Math.abs(signedYawErr) > 0.74) return false;

			cardinalYawSamples.push(signedYawErr);
			if (cardinalYawSamples.length > 5) cardinalYawSamples.shift();
			if (cardinalYawSamples.length < 3) return false;

			var sum = 0;
			for (var i = 0; i < cardinalYawSamples.length; i++) sum += cardinalYawSamples[i];
			var mean = sum / cardinalYawSamples.length;
			var varSum = 0;
			for (var j = 0; j < cardinalYawSamples.length; j++) {
				var d = cardinalYawSamples[j] - mean;
				varSum += d * d;
			}
			var std = Math.sqrt(varSum / cardinalYawSamples.length);
			if (std < 0.17 && Math.abs(mean) > 0.04) {
				var corrAngle = -Math.max(-0.34, Math.min(0.34, mean * 0.72));
				_tmpQ4.setFromAxisAngle(_upAxis, corrAngle);
				gyroDriftFixTarget.premultiply(_tmpQ4).normalize();
				extractWorldYTwist(gyroDriftFixTarget, gyroDriftFixTarget);
				cardinalYawSamples.length = 0;
				ensureLoopRunning();
				return true;
			}
			return false;
		};

		this.getGyroYawBiasRate = function () { return gyroYawBiasRate; };
		this.resetDriftComp = function () {
			clearPendingCoreComp();
			gyroDriftFix.identity();
			gyroDriftFixTarget.identity();
			gyroYawBiasRate = 0;
			gyroStationaryLocked = false;
			gyroBiasRefTs = 0;
			cardinalYawSamples.length = 0;
			if (gyroActive && gyroHasRaw && gyroHasBasis) {
				writeDisplayFromRaw(gyroRawLast, gyroDriftFix, gyroTargetQuat);
				ensureLoopRunning();
			}
		};
		this.setReconPlaybackMode = function (enabled, speedMult) {
			reconPlaybackMode = !!enabled;
			if (typeof speedMult === 'number' && isFinite(speedMult) && speedMult > 0) {
				reconSpeedMult = speedMult;
			}
		};

		this.isGyroActive = function () { return gyroActive && gyroHasBasis; };
		this.getCenterOri = function () {
			if (!centerCubies.length || typeof mathlib === 'undefined' || !mathlib.CubieCube) return 0;
			var bestU = null, bestY = -Infinity, bestF = null, bestZ = -Infinity;
			for (var i = 0; i < centerCubies.length; i++) {
				var c = centerCubies[i];
				if (c.position.y > bestY) { bestY = c.position.y; bestU = c; }
				if (c.position.z > bestZ) { bestZ = c.position.z; bestF = c; }
			}
			var uCh = bestU && bestU.userData.homeCenter ? bestU.userData.homeCenter : 'U';
			var fCh = bestF && bestF.userData.homeCenter ? bestF.userData.homeCenter : 'F';
			if (uCh === 'U' && fCh === 'F') return 0;
			var CC = mathlib.CubieCube;
			if (!CSTPP._centerPairToOri) {
				var map = {};
				for (var o = 0; o < 24; o++) {
					var cc = new CC();
					var rStr = CC.rot2str[o];
					if (rStr) {
						var rToks = rStr.trim().split(/\s+/);
						for (var k = 0; k < rToks.length; k++) if (rToks[k]) cc.selfMoveStr(rToks[k], false);
					}
					var fc = cc.toFaceCube();
					map[fc.charAt(4) + fc.charAt(22)] = o;
				}
				CSTPP._centerPairToOri = map;
			}
			return CSTPP._centerPairToOri[uCh + fCh] || 0;
		};
		this.getDisplayQuatCopy = function (outQ) {
			var q = gyroStationaryLocked ? gyroLockedDisp : gyroDisplayQuat;
			return outQ ? outQ.copy(q) : q.clone();
		};
		/**
		 * Set continuous cube orientation directly for CubeDB gyro-replay playback
		 * (bypasses live IMU tracking while keeping camera orbit drag functional).
		 */
		this.setPlaybackQuaternion = function (q) {
			if (!q || that._disposed) return;
			playbackQuatActive = true;
			rootGroup.quaternion.set(q.x, q.y, q.z, q.w).normalize();
			renderOnce();
		};
		this.resetPlaybackQuaternion = function () {
			if (that._disposed) return;
			playbackQuatActive = false;
			rootGroup.quaternion.identity();
			renderOnce();
		};
		this.getDiscreteOri = function (prevOri) {
			if (!gyroActive || !gyroHasBasis) return 0;
			var q = gyroStationaryLocked ? gyroLockedDisp : gyroDisplayQuat;
			return typeof prevOri === 'number' ? quatToOriHysteresis(q, prevOri, T) : quatToOri(q, T);
		};
		this.getOriBeforeTime = function (ts, marginMs, prevOri) {
			if (!gyroActive || !gyroHasBasis) return 0;
			var q = getHistoryQuatBefore(ts, marginMs || 35) || (gyroStationaryLocked ? gyroLockedDisp : gyroDisplayQuat);
			return typeof prevOri === 'number' ? quatToOriHysteresis(q, prevOri, T) : quatToOri(q, T);
		};

		function renderOnce() {
			if (!that._disposed) renderer.render(scene, camera);
		}
		this.renderNow = renderOnce;
		this.getCanvas = function () { return renderer ? renderer.domElement : null; };
		this.getCameraOrbit = function () { return { yaw: orbitYaw, pitch: orbitPitch }; };
		this.setCameraOrbit = function (yaw, pitch) {
			if (typeof yaw === 'number' && isFinite(yaw)) orbitYaw = yaw;
			if (typeof pitch === 'number' && isFinite(pitch)) orbitPitch = Math.max(-1.3, Math.min(1.3, pitch));
			applyCameraTransform();
			renderOnce();
		};

		function ensureLoopRunning() {
			if (rafId !== null || that._disposed) return;
			lastFrameTs = performance.now();
			rafId = requestAnimationFrame(tick);
		}

		function tick(now) {
			if (that._disposed) { rafId = null; return; }
			var dt = Math.min(64, Math.max(1, now - lastFrameTs));
			lastFrameTs = now;
			var needsMore = false;

			if (!activeMove && moveQueue.length > 0) startNextMove();
			if (activeMove) {
				activeMove.progress += dt / Math.max(1, activeMove.duration);
				if (activeMove.progress >= 1) {
					finishActiveMove(false);
					if (moveQueue.length > 0) startNextMove();
				} else {
					activePivot.quaternion.setFromAxisAngle(activeMove.axisVec, activeMove.targetAngle * easeOutCubic(activeMove.progress));
				}
				if (activeMove || moveQueue.length > 0) needsMore = true;
			}

			if (gyroActive && gyroHasRaw && gyroHasBasis) {
				if (gyroStationaryLocked) {
					// Cube is stationary on table: hold exact frozen pose, zero jitter & zero idle rAF!
					rootGroup.quaternion.copy(gyroLockedDisp);
				} else {
					if (gyroDriftFix.angleTo(gyroDriftFixTarget) > 0.0008) {
						gyroDriftFix.slerp(gyroDriftFixTarget, 1 - Math.pow(0.72, dt / 16.67));
						needsMore = true;
					} else {
						gyroDriftFix.copy(gyroDriftFixTarget);
					}

					writeDisplayFromRaw(gyroRawLast, gyroDriftFix, gyroTargetQuat);
					gyroDisplayQuat.slerp(gyroTargetQuat, 1 - Math.pow(1 - GYRO_SMOOTH, dt / 16.67));
					rootGroup.quaternion.copy(gyroDisplayQuat);

					if (gyroDisplayQuat.angleTo(gyroTargetQuat) > 0.0012) needsMore = true;
				}
			} else if (!playbackQuatActive && rootGroup.quaternion.angleTo(_identQ) > 0.001) {
				gyroDisplayQuat.slerp(_identQ, 0.22);
				rootGroup.quaternion.copy(gyroDisplayQuat);
				needsMore = true;
			}

			renderOnce();
			rafId = needsMore ? requestAnimationFrame(tick) : null;
		}

		// --- TwistyScene-compatible API ---
		this.getDomElement = function () { return wrap; };

		this.resize = function () {
			if (that._disposed) return;
			var w = Math.max(120, wrap.clientWidth || (wrap.parentElement && wrap.parentElement.clientWidth) || 260);
			var h = Math.max(120, wrap.clientHeight || (wrap.parentElement && wrap.parentElement.clientHeight) || 260);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
			renderer.setSize(w, h, false);
			applyCameraTransform();
			renderOnce();
		};

		this.addMoveListener = function (l) {
			if (typeof l === 'function' && moveListeners.indexOf(l) === -1) moveListeners.push(l);
		};

		function flushPendingMoves() {
			if (that._disposed) return;
			var didFlush = false;
			if (activeMove) {
				finishActiveMove(false);
				didFlush = true;
			}
			while (moveQueue.length > 0) {
				var q = moveQueue.shift();
				applyMoveImmediate(q[0], q[1]);
				didFlush = true;
			}
			if (gyroActive && gyroHasRaw && gyroHasBasis) {
				gyroDriftFix.copy(gyroDriftFixTarget);
				writeDisplayFromRaw(gyroRawLast, gyroDriftFix, gyroTargetQuat);
				gyroDisplayQuat.copy(gyroTargetQuat);
				rootGroup.quaternion.copy(gyroDisplayQuat);
				didFlush = true;
			}
			lastFrameTs = performance.now();
			if (didFlush) renderOnce();
		}

		function isWindowUnfocused() {
			if (typeof document === 'undefined') return false;
			if (document.hidden) return true;
			if (typeof document.hasFocus === 'function' && !document.hasFocus()) return true;
			return false;
		}

		function onVisibilityOrFocusReturn() {
			if (that._disposed) return;
			if (typeof document !== 'undefined' && document.hidden) return;
			if (moveQueue.length > 0 || activeMove) {
				flushPendingMoves();
			} else if (gyroActive && gyroHasRaw && gyroHasBasis) {
				writeDisplayFromRaw(gyroRawLast, gyroDriftFix, gyroTargetQuat);
				gyroDisplayQuat.copy(gyroTargetQuat);
				rootGroup.quaternion.copy(gyroDisplayQuat);
				renderOnce();
			}
		}

		if (typeof document !== 'undefined' && document.addEventListener) {
			document.addEventListener('visibilitychange', onVisibilityOrFocusReturn);
		}
		if (typeof window !== 'undefined' && window.addEventListener) {
			window.addEventListener('focus', onVisibilityOrFocusReturn);
		}

		this.flushPendingMoves = flushPendingMoves;
		this.getMoveQueueLength = function () { return moveQueue.length; };

		this.addMoves = function (moves, ts) {
			if (!moves || !moves.length) return;
			var timestamp = ts || Date.now();
			var nowPerf = performance.now();
			var rafStalled = (rafId !== null && (nowPerf - lastFrameTs) > 350);
			// When tab/window is unfocused or rAF is throttled, apply moves immediately so
			// returning focus never plays back a long backlog of stale animations!
			if (isWindowUnfocused() || rafStalled) {
				if (activeMove) finishActiveMove(false);
				while (moveQueue.length > 0) {
					var oldQ = moveQueue.shift();
					applyMoveImmediate(oldQ[0], oldQ[1]);
				}
				for (var j = 0; j < moves.length; j++) {
					fireMoveEvent(moves[j], 0, timestamp);
					applyMoveImmediate(moves[j], timestamp);
				}
				lastFrameTs = nowPerf;
				renderOnce();
				return;
			}
			// Cap queue backlog even while focused so rapid bursts never lag behind the physical cube
			var maxBacklog = reconPlaybackMode ? 24 : 4;
			if (moveQueue.length > maxBacklog) {
				if (activeMove) finishActiveMove(false);
				while (moveQueue.length > 1) {
					var staleQ = moveQueue.shift();
					applyMoveImmediate(staleQ[0], staleQ[1]);
				}
			}
			for (var i = 0; i < moves.length; i++) {
				fireMoveEvent(moves[i], 0, timestamp);
				moveQueue.push([moves[i], timestamp]);
			}
			ensureLoopRunning();
		};

		this.applyMoves = function (moves, ts) {
			if (!moves || !moves.length) return;
			var timestamp = ts || Date.now();
			if (previewState) clearMovePreview();
			if (activeMove) finishActiveMove(false);
			while (moveQueue.length > 0) {
				var q = moveQueue.shift();
				applyMoveImmediate(q[0], q[1]);
			}
			for (var i = 0; i < moves.length; i++) applyMoveImmediate(moves[i], timestamp);
			renderOnce();
		};

		this.move2str = function (move) {
			var layer = move[0], layer2 = move[1], face = move[2], pow = move[3];
			var suf = { 1: '', 2: '2', '-1': "'", '-2': "2'" }[pow] || '';
			if (layer <= 1 && layer2 >= dimension) {
				var rBase = { R: 'x', L: "x'", U: 'y', D: "y'", F: 'z', B: "z'" }[face] || 'y';
				if (rBase.length === 2) { rBase = rBase[0]; suf = { 1: '', 2: '2', '-1': "'", '-2': "2'" }[-pow] || ''; }
				return rBase + suf;
			}
			if (layer === 1 && layer2 === 1) return face + suf;
			if (layer === 1 && layer2 === 2) return face + 'w' + suf;
			if (dimension === 3 && layer === 2 && layer2 === 2) {
				var sBase = { L: 'M', R: "M'", D: 'E', U: "E'", F: 'S', B: "S'" }[face] || 'M';
				if (sBase.length === 2) { sBase = sBase[0]; suf = { 1: '', 2: '2', '-1': "'", '-2': "2'" }[-pow] || ''; }
				return sBase + suf;
			}
			return (layer2 > 2 ? layer2 : '') + face + (layer2 > 1 ? 'w' : '') + suf;
		};

		this.moveInv = function (move) { return [move[0], move[1], move[2], -move[3]]; };

		this.parseScramble = function (scr, addPreScr) {
			if (!scr || /^\s*$/.exec(scr)) return [];
			var str = String(scr);
			if (addPreScr && typeof kernel !== 'undefined' && typeof tools !== 'undefined' && tools.isCurTrainScramble) {
				var pre = kernel.getProp(tools.isCurTrainScramble() ? 'preScrT' : 'preScr', '');
				if (pre) str = pre + ' ' + str;
			}
			var tokens = str.trim().split(/\s+/);
			var out = [];
			var sliceMap = { M: 'L', E: 'D', S: 'F' };
			var rotMap = { x: 'R', y: 'U', z: 'F' };
			for (var i = 0; i < tokens.length; i++) {
				var tok = tokens[i];
				if (!tok) continue;
				// Direct 3x3 single-move slice parsing (M/E/S) so replay animates smoothly as 1 move
				var sm = /^([MES])(['2]?)$/.exec(tok);
				if (sm && dimension === 3) {
					var spow = sm[2] === '2' ? 2 : (sm[2] === "'" ? -1 : 1);
					out.push([2, 2, sliceMap[sm[1]], spow]);
					continue;
				}
				var rm = /^([xyz])(['2]?)$/.exec(tok);
				if (rm) {
					var rpow = rm[2] === '2' ? 2 : (rm[2] === "'" ? -1 : 1);
					out.push([1, 100, rotMap[rm[1]], rpow]);
					continue;
				}
				var wm = /^([URFDLB])w(['2]?)$/.exec(tok) || /^([urfdlb])(['2]?)$/.exec(tok);
				if (wm) {
					var wpow = wm[2] === '2' ? 2 : (wm[2] === "'" ? -1 : 1);
					out.push([1, Math.min(2, dimension), wm[1].toUpperCase(), wpow]);
					continue;
				}
				var parsed = cubeutil.parseScramble(tok, "URFDLB", false);
				if (!parsed || !parsed.length) continue;
				for (var j = 0; j < parsed.length; j++) {
					var mv = parsed[j];
					if (mv[1] > 0) {
						var l1 = mv[1];
						var l2 = (mv[3] === -1 || mv[3] == null) ? 1 : mv[3];
						out.push([Math.min(l1, l2), Math.max(l1, l2), "URFDLB".charAt(mv[0]), [1, 2, -1][mv[2] - 1]]);
					} else {
						out.push([1, 100, "URFDLB".charAt(mv[0]), [1, 2, -1][-mv[2] - 1]]);
					}
				}
			}
			return out;
		};

		this.unlockStationary = function () {
			if (!gyroStationaryLocked) return;
			gyroStationaryLocked = false;
			gyroStillSince = Date.now();
			if (gyroHasRaw) gyroStillAnchorRaw.copy(gyroRawLast);
		};

		this.setGyroQuaternion = function (quat, explicitNowMs) {
			if (!quat) return;
			var nowMs = typeof explicitNowMs === 'number' ? explicitNowMs : Date.now();
			var prevPacketTs = gyroLastPacketTs;
			gyroLastPacketTs = nowMs;
			gyroRawLast.set(quat.x, quat.y, quat.z, quat.w).normalize();
			gyroHasRaw = true;
			gyroActive = true;

			if (!gyroHasBasis) {
				computeScreenFrameBasis(gyroRawLast);
				gyroDriftFix.identity();
				gyroDriftFixTarget.identity();
				gyroStillAnchorRaw.copy(gyroRawLast);
				gyroHasStillAnchor = true;
				gyroStillSince = nowMs;
				gyroStationaryLocked = false;
				gyroBiasRefRaw.copy(gyroRawLast);
				gyroBiasRefTs = nowMs;
				cardinalYawSamples.length = 0;
			}

			var driftCompOn = isGyroDriftCompEnabled();

			// Continuous online MEMS yaw-bias cancellation (gated by giiGyroDriftComp)
			if (driftCompOn && !gyroStationaryLocked && prevPacketTs > 0 && Math.abs(gyroYawBiasRate) > 0.00015) {
				var dtMoveSec = (nowMs - prevPacketTs) / 1000;
				if (dtMoveSec > 0 && dtMoveSec <= 0.5) {
					_tmpQ4.setFromAxisAngle(_upAxis, -gyroYawBiasRate * dtMoveSec);
					gyroDriftFix.premultiply(_tmpQ4).normalize();
					extractWorldYTwist(gyroDriftFix, gyroDriftFix);
					gyroDriftFixTarget.premultiply(_tmpQ4).normalize();
					extractWorldYTwist(gyroDriftFixTarget, gyroDriftFixTarget);
				}
			}

			// Layer 2: Stationary ZUPT Lock — freezes table noise, cancels yaw drift & calibrates hardware bias rate
			if (!driftCompOn) {
				gyroStationaryLocked = false;
			} else if (gyroStationaryLocked) {
				var qDispNow = writeDisplayFromRaw(gyroRawLast, gyroDriftFix, _tmpQ1);
				var qDelta = _tmpQ2.copy(qDispNow).multiply(_tmpQ3.copy(gyroLockedDisp).invert()).normalize();
				if (qDelta.w < 0) qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
				var yLen = Math.hypot(qDelta.y, qDelta.w);
				var twistY = yLen > 1e-4 ? _tmpQ3.set(0, qDelta.y / yLen, 0, qDelta.w / yLen) : _tmpQ3.set(0, 0, 0, 1);
				var yawAngle = 2 * Math.acos(Math.min(1, Math.abs(twistY.w)));
				var qTilt = _tmpQ4.copy(qDelta).multiply(_tmpQ1.copy(twistY).invert()).normalize();
				var tiltAngle = 2 * Math.acos(Math.min(1, Math.abs(qTilt.w)));

				if (tiltAngle > 0.014 || yawAngle > 0.018) {
					// Real hand movement (> ~0.8° tilt or > ~1.0° yaw): unlock immediately
					gyroStationaryLocked = false;
					gyroStillAnchorRaw.copy(gyroRawLast);
					gyroHasStillAnchor = true;
					gyroStillSince = nowMs;
				} else {
					// Measure true uncontaminated hardware World-Y bias rate every >=800ms while motionless on table
					if (gyroBiasRefTs > 0 && (nowMs - gyroBiasRefTs) >= 800 && tiltAngle < 0.008) {
						var dtBias = (nowMs - gyroBiasRefTs) / 1000;
						if (dtBias >= 0.75 && dtBias <= 10) {
							var qRefNoFix = writeDisplayFromRaw(gyroBiasRefRaw, null, _tmpQ1);
							var qCurNoFix = writeDisplayFromRaw(gyroRawLast, null, _tmpQ2);
							var qRawD = _tmpQ4.copy(qCurNoFix).multiply(_tmpQ1.copy(qRefNoFix).invert()).normalize();
							var rawTw = extractWorldYTwist(qRawD, _tmpQ1);
							var rawSignedY = 2 * Math.atan2(rawTw.y, rawTw.w);
							var instRate = rawSignedY / dtBias;
							if (Math.abs(instRate) < 0.035) {
								gyroYawBiasRate = (Math.abs(gyroYawBiasRate) < 1e-5)
									? (instRate * 0.65)
									: (gyroYawBiasRate * 0.70 + instRate * 0.30);
							}
						}
						gyroBiasRefRaw.copy(gyroRawLast);
						gyroBiasRefTs = nowMs;
					}
					// Still motionless on table: every >=250ms silently cancel slow pure-yaw IMU drift
					// without moving the displayed cube by even a single pixel!
					if ((nowMs - gyroLockLastAbsorbTs) >= 250) {
						gyroLockLastAbsorbTs = nowMs;
						if (yawAngle > 0.0006 && yawAngle < 0.015 && tiltAngle < 0.008) {
							var invTwist = _tmpQ1.copy(twistY).invert();
							gyroDriftFix.premultiply(invTwist).normalize();
							extractWorldYTwist(gyroDriftFix, gyroDriftFix);
							gyroDriftFixTarget.premultiply(invTwist).normalize();
							extractWorldYTwist(gyroDriftFixTarget, gyroDriftFixTarget);
							gyroStillAnchorRaw.copy(gyroRawLast);
						}
					}
					// Keep ring buffer fresh with locked pose for slice-drift reference
					if (gyroHistory.length === 0 || (nowMs - gyroHistory[gyroHistory.length - 1].ts) >= 25) {
						if (gyroHistory.length >= 28) {
							var recLock = gyroHistory.shift();
							recLock.ts = nowMs;
							recLock.qDisp.copy(gyroLockedDisp);
							gyroHistory.push(recLock);
						} else {
							gyroHistory.push({ ts: nowMs, qDisp: gyroLockedDisp.clone() });
						}
					}
					if (that === activeSmartScene) {
						if (solveGyroRec.active) sampleSolveGyroFrame(nowMs, gyroLockedDisp);
						else if (inspGyroRec.active) sampleInspGyroFrame(nowMs, gyroLockedDisp);
						onStackmatGyro(gyroLockedDisp, csNow());
					}
					return;
				}
			} else {
				if (!gyroHasStillAnchor) {
					gyroStillAnchorRaw.copy(gyroRawLast);
					gyroHasStillAnchor = true;
					gyroStillSince = nowMs;
				} else if (gyroRawLast.angleTo(gyroStillAnchorRaw) < 0.014) {
					if ((nowMs - gyroStillSince) >= 280 && !activeMove && moveQueue.length === 0 &&
						gyroDriftFix.angleTo(gyroDriftFixTarget) < 0.005 &&
						gyroDisplayQuat.angleTo(gyroTargetQuat) < 0.006) {
						gyroStationaryLocked = true;
						gyroLockedDisp.copy(gyroDisplayQuat);
						gyroTargetQuat.copy(gyroDisplayQuat);
						gyroStillAnchorRaw.copy(gyroRawLast);
						gyroLockLastAbsorbTs = nowMs;
						gyroBiasRefRaw.copy(gyroRawLast);
						gyroBiasRefTs = nowMs;
						if (that === activeSmartScene) {
							if (solveGyroRec.active) sampleSolveGyroFrame(nowMs, gyroLockedDisp);
							else if (inspGyroRec.active) sampleInspGyroFrame(nowMs, gyroLockedDisp);
							onStackmatGyro(gyroLockedDisp, csNow());
						}
						return;
					}
				} else {
					gyroStillAnchorRaw.copy(gyroRawLast);
					gyroStillSince = nowMs;
				}
			}

			var qDisp = writeDisplayFromRaw(gyroRawLast, driftCompOn ? gyroDriftFixTarget : null, _tmpQ1);
			// Record slice-history at most every 25ms (low allocation ring buffer)
			if (gyroHistory.length === 0 || (nowMs - gyroHistory[gyroHistory.length - 1].ts) >= 25) {
				if (gyroHistory.length >= 28) {
					var recycled = gyroHistory.shift();
					recycled.ts = nowMs;
					recycled.qDisp.copy(qDisp);
					gyroHistory.push(recycled);
				} else {
					gyroHistory.push({ ts: nowMs, qDisp: qDisp.clone() });
				}
			}

			writeDisplayFromRaw(gyroRawLast, driftCompOn ? gyroDriftFix : null, gyroTargetQuat);
			if (gyroTargetQuat.angleTo(gyroDisplayQuat) > 0.0012) {
				ensureLoopRunning();
			}
			// Sample continuous 30Hz gyro keyframes while recording a SmartCube solve (or 15Hz inspection if giiIncInsp)
			if (that === activeSmartScene) {
				if (solveGyroRec.active) sampleSolveGyroFrame(nowMs, gyroTargetQuat);
				else if (inspGyroRec.active) sampleInspGyroFrame(nowMs, gyroTargetQuat);
				onStackmatGyro(gyroTargetQuat, csNow());
			}
		};

		this.resetGyro = function () {
			clearPendingCoreComp();
			orbitYaw = DEFAULT_YAW;
			orbitPitch = DEFAULT_PITCH;
			applyCameraTransform();
			gyroDriftFix.identity();
			gyroDriftFixTarget.identity();
			gyroStationaryLocked = false;
			gyroHasStillAnchor = false;
			gyroStillSince = 0;
			gyroBiasRefTs = 0;
			cardinalYawSamples.length = 0;
			gyroHistory.length = 0;
			if (gyroHasRaw) {
				computeScreenFrameBasis(gyroRawLast);
				gyroBiasRefRaw.copy(gyroRawLast);
				gyroBiasRefTs = Date.now();
				writeDisplayFromRaw(gyroRawLast, gyroDriftFix, gyroTargetQuat);
				gyroDisplayQuat.copy(gyroTargetQuat);
				rootGroup.quaternion.copy(gyroDisplayQuat);
			} else {
				gyroHasBasis = false;
				gyroTargetQuat.identity();
				gyroDisplayQuat.identity();
				rootGroup.quaternion.identity();
			}
			renderOnce();
		};

		this.clearGyro = function () {
			clearPendingCoreComp();
			gyroActive = false;
			gyroHasRaw = false;
			gyroHasBasis = false;
			gyroStationaryLocked = false;
			gyroHasStillAnchor = false;
			gyroStillSince = 0;
			gyroYawBiasRate = 0;
			gyroLastPacketTs = 0;
			gyroBiasRefTs = 0;
			cardinalYawSamples.length = 0;
			gyroDriftFix.identity();
			gyroDriftFixTarget.identity();
			gyroHistory.length = 0;
			gyroTargetQuat.identity();
			ensureLoopRunning();
		};

		this.initializeTwisty = function (options) {
			previewState = null;
			buildCube(options.dimension || 3, options.faceColors || DEFAULT_RAW_HEX);
			that.resize();
		};

		this.dispose = function () {
			that._disposed = true;
			if (typeof document !== 'undefined' && document.removeEventListener) {
				document.removeEventListener('visibilitychange', onVisibilityOrFocusReturn);
			}
			if (typeof window !== 'undefined' && window.removeEventListener) {
				window.removeEventListener('focus', onVisibilityOrFocusReturn);
			}
			clearPendingCoreComp();
			if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
			disposeCubeMeshes();
			try { renderer.dispose(); } catch (e) {}
			// Explicitly release the browser WebGL context slot so opening many reconstruction
			// modals never triggers "Too many active WebGL contexts. Oldest context will be lost."
			try {
				if (typeof renderer.forceContextLoss === 'function') {
					renderer.forceContextLoss();
				} else if (typeof renderer.getContext === 'function') {
					var glCtx = renderer.getContext();
					var loseExt = glCtx && typeof glCtx.getExtension === 'function' ? glCtx.getExtension('WEBGL_lose_context') : null;
					if (loseExt && typeof loseExt.loseContext === 'function') loseExt.loseContext();
				}
			} catch (e) {}
		};

		this.createPuzzleProxy = function () {
			return {
				twistyScene: that,
				twisty: that,
				resize: that.resize,
				addMoves: that.addMoves,
				applyMoves: that.applyMoves,
				addMoveListener: that.addMoveListener,
				getDomElement: that.getDomElement,
				move2str: that.move2str,
				moveInv: that.moveInv,
				parseScramble: that.parseScramble,
				dispose: that.dispose
			};
		};
	}

	// --- SmartCube Gestures (U4 -> Gyro Reset, D4 -> Cube Reset), Slice/Wide Drift & Solve Gyro Recorder ---
	var activeSmartScene = null;
	var recentMoves = [];
	var lastPhysicalMove = null;
	var origGiiCbRef = null;
	var lastRawPacket = null;

	// Per-solve GAN gyro orientation + tiered quaternion recorder:
	//   0–1 min: 30 Hz | 1–5 min: 10 Hz | 5–10 min: 5 Hz | >10 min: 2 Hz
	var GYRO_RECORD_HZ = 30;
	var INSP_GYRO_HZ = 15;
	var MAX_INSP_GYRO_FRAMES = 1000;
	var inspGyroRec = {
		active: false,
		startWallTs: 0,
		lastFrameTs: -1,
		lastFrameBucket: -1,
		initOri: 0,
		centerOri: 0,
		scramble: '',
		frames: [],
		lastEmittedQ: null,
		pendingStatic: null
	};
	var solveGyroRec = {
		active: false,
		hasGyro: false,
		initOri: 0,
		lastOri: 0,
		startWallTs: 0,
		inspMs: 0,
		lastFrameTs: -1,
		lastFrameBucket: -1,
		centerOri: 0,
		scramble: '',
		entries: [], // [{ m, o0, o1, ts }]
		frames: [],  // flat [relMs, qx*1000, qy*1000, qz*1000, qw*1000, ...] (packed to v3 on save)
		lastEmittedQ: null,
		pendingStatic: null,
		pendingAfterTimer: null
	};
	var lastCompletedGyroLog = null;
	var MAX_GYRO_FRAMES = 12000; // >60 min with tiered 30/10/5/2 Hz recording
	var GYRO_LIVE_DEADBAND_DOT = Math.cos(0.5 * Math.PI / 180 / 2); // 0.5 deg deadband

	function isGyroDriftCompEnabled() {
		return !!(typeof kernel !== 'undefined' && kernel.getProp && kernel.getProp('giiGyroDriftComp', false));
	}

	function isIncludeInspectionEnabled() {
		return !!(typeof kernel !== 'undefined' && kernel.getProp && kernel.getProp('giiIncInsp', false));
	}

	function resetInspGyroRec() {
		inspGyroRec.active = false;
		inspGyroRec.startWallTs = 0;
		inspGyroRec.lastFrameTs = -1;
		inspGyroRec.lastFrameBucket = -1;
		inspGyroRec.initOri = 0;
		inspGyroRec.centerOri = 0;
		inspGyroRec.scramble = '';
		inspGyroRec.frames = [];
		inspGyroRec.lastEmittedQ = null;
		inspGyroRec.pendingStatic = null;
	}

	function pushInspQuantizedFrame(relMs, q) {
		if (!q || inspGyroRec.frames.length >= MAX_INSP_GYRO_FRAMES * 5) return;
		var t = Math.max(0, Math.round(relMs));
		if (inspGyroRec.lastFrameTs >= 0 && t < inspGyroRec.lastFrameTs) t = inspGyroRec.lastFrameTs;
		var nx = q.x, ny = q.y, nz = q.z, nw = q.w;
		var len = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
		if (len > 1e-6) { nx /= len; ny /= len; nz /= len; nw /= len; }
		else { nx = 0; ny = 0; nz = 0; nw = 1; }

		if (inspGyroRec.lastEmittedQ) {
			var prev = inspGyroRec.lastEmittedQ;
			var dot = Math.abs(nx * prev[0] + ny * prev[1] + nz * prev[2] + nw * prev[3]);
			if (dot >= GYRO_LIVE_DEADBAND_DOT) {
				inspGyroRec.pendingStatic = [t, nx * 1000, ny * 1000, nz * 1000, nw * 1000];
				inspGyroRec.lastFrameTs = t;
				inspGyroRec.lastFrameBucket = Math.floor((t * INSP_GYRO_HZ) / 1000);
				return;
			}
			if (inspGyroRec.pendingStatic && inspGyroRec.frames.length + 5 <= MAX_INSP_GYRO_FRAMES * 5) {
				var ps = inspGyroRec.pendingStatic;
				inspGyroRec.frames.push(ps[0], ps[1], ps[2], ps[3], ps[4]);
				inspGyroRec.pendingStatic = null;
			}
		}

		if (inspGyroRec.frames.length < MAX_INSP_GYRO_FRAMES * 5) {
			inspGyroRec.frames.push(t, nx * 1000, ny * 1000, nz * 1000, nw * 1000);
			inspGyroRec.lastEmittedQ = [nx, ny, nz, nw];
		}
		inspGyroRec.lastFrameTs = t;
		inspGyroRec.lastFrameBucket = Math.floor((t * INSP_GYRO_HZ) / 1000);
	}

	function sampleInspGyroFrame(nowMs, q) {
		if (!inspGyroRec.active || !q) return;
		var maxInspCap = Math.min(60000, Math.max(20000, ((CSTPP.getCustomInspectionSec ? CSTPP.getCustomInspectionSec() : 15) + 5) * 1000));
		var relMs = Math.max(0, nowMs - inspGyroRec.startWallTs);
		if (relMs > maxInspCap) return;
		var bucket = Math.floor((relMs * INSP_GYRO_HZ) / 1000);
		if (bucket <= inspGyroRec.lastFrameBucket) return;
		pushInspQuantizedFrame(relMs, q);
	}

	function startInspGyroRecIfEnabled(wallNow) {
		resetInspGyroRec();
		if (!isIncludeInspectionEnabled() || !isGyroAllowedNow()) return false;
		if (!activeSmartScene || activeSmartScene._disposed || !activeSmartScene.isGyroActive || !activeSmartScene.isGyroActive()) return false;
		var ts = typeof wallNow === 'number' ? wallNow : Date.now();
		inspGyroRec.active = true;
		inspGyroRec.startWallTs = ts;
		inspGyroRec.initOri = activeSmartScene.getDiscreteOri();
		inspGyroRec.centerOri = activeSmartScene.getCenterOri ? activeSmartScene.getCenterOri() : 0;
		inspGyroRec.scramble = (typeof tools !== 'undefined' && tools.getCurScramble && tools.getCurScramble()[1]) || '';
		pushInspQuantizedFrame(0, activeSmartScene.getDisplayQuatCopy());
		return true;
	}

	function beginSolveGyroRec(solveStartWall) {
		var carryFrames = [];
		var carryInspMs = 0;
		var carryLastQ = null;
		var carryLastT = -1;
		if (inspGyroRec.active && inspGyroRec.frames.length >= 5) {
			if (inspGyroRec.pendingStatic && inspGyroRec.frames.length + 5 <= MAX_INSP_GYRO_FRAMES * 5) {
				var ps = inspGyroRec.pendingStatic;
				inspGyroRec.frames.push(ps[0], ps[1], ps[2], ps[3], ps[4]);
				inspGyroRec.pendingStatic = null;
			}
			carryFrames = inspGyroRec.frames.slice();
			var lastInspT = carryFrames.length >= 5 ? carryFrames[carryFrames.length - 5] : 0;
			var rawSpan = Math.max(0, Math.min(60000, Math.round(solveStartWall - inspGyroRec.startWallTs)));
			carryInspMs = Math.max(lastInspT, rawSpan);
			carryLastT = lastInspT;
			carryLastQ = inspGyroRec.lastEmittedQ ? inspGyroRec.lastEmittedQ.slice() : null;
		}
		resetInspGyroRec();
		resetSolveGyroRec();
		solveGyroRec.active = true;
		solveGyroRec.hasGyro = true;
		solveGyroRec.startWallTs = solveStartWall;
		solveGyroRec.inspMs = carryInspMs;
		solveGyroRec.initOri = activeSmartScene.getOriBeforeTime(solveStartWall, 40);
		solveGyroRec.lastOri = solveGyroRec.initOri;
		solveGyroRec.centerOri = activeSmartScene.getCenterOri ? activeSmartScene.getCenterOri() : 0;
		var curScrG = (typeof tools !== 'undefined' && tools.getCurScramble) ? tools.getCurScramble() : null;
		solveGyroRec.scramble = (curScrG && curScrG[1]) || '';
		solveGyroRec.frames = carryFrames;
		solveGyroRec.lastFrameTs = carryLastT;
		solveGyroRec.lastFrameBucket = carryLastT >= 0 ? getGyroRecordSlot(carryLastT) : -1;
		solveGyroRec.lastEmittedQ = carryLastQ;
		pushQuantizedFrame(carryInspMs, activeSmartScene.getDisplayQuatCopy());
	}

	// --- Gyroscope Stackmat Simulation (NO status text banner — pure LCD color feedback) ---
	// IMPORTANT: csTimer's timer.js uses $.now() (= Math.floor(performance.now())), NOT Date.now()!
	// Modes: 'never' | 'start' (Only start) | 'end' (Only end) | 'always' (Always)
	var SM_ARM_STILL_RAD = 0.018;  // ~1.03 deg max drift considered motionless on table to arm (and for +2 table drop)
	var SM_STOP_STILL_RAD = 0.028; // ~1.60 deg max drift considered motionless on table to stop when solved
	var SM_LIFT_RAD = 0.055;       // ~3.15 deg tilt/yaw triggers lift-off start (prevents accidental starts)
	var SM_ARM_MS = 420;           // ms still on table to arm (green LCD)
	var SM_STOP_MS = 160;          // ms solved & still on table to stop retroactively at smStillSince
	var SM_PLUS2_STOP_MS = 320;    // ms 1-HTM-off (+2) & strictly still on table to stop retroactively at smStillSince
	var smState = 'idle';          // 'idle' | 'wait_table' | 'armed' | 'solving' | 'solved_wait_table'
	var smStopKind = 'ok';         // 'ok' | 'plus2'
	var smAnchorQuat = null;
	var smArmedQuat = null;
	var smStillSince = 0;
	var smStillTimer = null;
	var smReadyWall = 0;
	var smSolveStartWall = 0;
	var smSolvePenalty = 0;
	var smSolveMoves = [];
	var smTotPhases = 1;
	var smMpMethod = 'n';
	var smLastGyroWall = 0;
	var smInternalStatusChange = false;

	function csNow() {
		if (typeof $ !== 'undefined' && typeof $.now === 'function') return $.now();
		if (typeof performance !== 'undefined' && typeof performance.now === 'function') return Math.floor(performance.now());
		return Date.now();
	}

	function getStackmatSimMode() {
		if (typeof kernel === 'undefined' || !kernel.getProp) return 'never';
		var v = kernel.getProp('giiStackmatSim', 'never');
		if (v === true) return 'always'; // backward compat with v2.2.0 boolean
		if (v === 'start' || v === 'end' || v === 'always') return v;
		return 'never';
	}

	function isStackmatStartEnabled() {
		var m = getStackmatSimMode();
		return m === 'start' || m === 'always';
	}

	function isStackmatEndEnabled() {
		var m = getStackmatSimMode();
		return m === 'end' || m === 'always';
	}

	function clearStackmatStillTimer() {
		if (smStillTimer) {
			clearTimeout(smStillTimer);
			smStillTimer = null;
		}
	}

	function scheduleStackmatStillTimer(delayMs) {
		clearStackmatStillTimer();
		smStillTimer = setTimeout(function () {
			smStillTimer = null;
			if (!isStackmatSimOptionOn() || !smAnchorQuat) return;
			var nowCs = csNow();
			if (smState === 'wait_table' && (nowCs - smStillSince) >= getStackmatStartMs()) {
				smState = 'armed';
				smArmedQuat = copyQuatObj(smAnchorQuat);
				applyStackmatLcdColor('g');
			} else if (smState === 'solved_wait_table') {
				var reqStopMs = (smStopKind === 'plus2') ? getStackmatPlus2StopMs() : getStackmatStopMs();
				if (smStopKind === 'plus2' && !isStackmatPlus2Enabled()) {
					smState = 'solving';
					smStopKind = 'ok';
					smAnchorQuat = null;
					smStillSince = 0;
					return;
				}
				if ((nowCs - smStillSince) >= reqStopMs) {
					var stopWall = Math.max(smSolveStartWall + 10, smStillSince);
					var solveMs = Math.max(10, Math.round(stopWall - smSolveStartWall));
					if (smStopKind === 'plus2' && smSolvePenalty >= 0) {
						smSolvePenalty += 2000;
					}
					finishStackmatSolve(solveMs);
				}
			}
		}, delayMs);
	}

	function quatAngleRad(a, b) {
		if (!a || !b) return 0;
		var dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
		if (dot > 1) dot = 1;
		return 2 * Math.acos(dot);
	}

	function copyQuatObj(q) {
		return q ? { x: q.x || 0, y: q.y || 0, z: q.z || 0, w: q.w != null ? q.w : 1 } : null;
	}

	function isStackmatSimOptionOn() {
		if (typeof kernel === 'undefined' || !kernel.getProp) return false;
		if (getStackmatSimMode() === 'never') return false;
		if (kernel.getProp('input') !== 'g') return false;
		if (!isGyroAllowedNow()) return false;
		return true;
	}

	function isStackmatPlus2Enabled() {
		return (typeof kernel !== 'undefined' && kernel.getProp) ? !!kernel.getProp('giiStackmatPlus2', true) : true;
	}

	function getStackmatStartMs() {
		var raw = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('giiStackmatStartMs', SM_ARM_MS) : SM_ARM_MS;
		var n = parseInt(raw, 10);
		if (!isFinite(n)) return SM_ARM_MS;
		if (n < 100) return 100;
		if (n > 3000) return 3000;
		return n;
	}

	function getStackmatStopMs() {
		var raw = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('giiStackmatStopMs', SM_STOP_MS) : SM_STOP_MS;
		var n = parseInt(raw, 10);
		if (!isFinite(n)) return SM_STOP_MS;
		if (n < 50) return 50;
		if (n > 2000) return 2000;
		return n;
	}

	function getStackmatPlus2StopMs() {
		return getStackmatStopMs() + 160;
	}

	function syncStackmatSubOptionsVisibility() {
		if (typeof document === 'undefined' || !document.querySelectorAll) return;
		var show = getStackmatSimMode() !== 'never';
		var keys = ['giiStackmatPlus2', 'giiStackmatStartMs', 'giiStackmatStopMs'];
		for (var i = 0; i < keys.length; i++) {
			var els = document.querySelectorAll('.opttable [name="' + keys[i] + '"]');
			for (var j = 0; j < els.length; j++) {
				var row = els[j].closest ? els[j].closest('tr') : null;
				if (!row) {
					var p = els[j].parentNode;
					while (p && p.tagName !== 'TR') p = p.parentNode;
					row = p;
				}
				if (row && row.style) {
					row.style.display = show ? '' : 'none';
				}
			}
		}
	}

	function isStackmatSimReady() {
		if (!isStackmatSimOptionOn()) return false;
		var sceneHasGyro = !!(activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive && activeSmartScene.isGyroActive());
		return sceneHasGyro || smLastGyroWall > 0;
	}

	function resetStackmatSim() {
		clearStackmatStillTimer();
		smState = 'idle';
		smStopKind = 'ok';
		smAnchorQuat = null;
		smArmedQuat = null;
		smStillSince = 0;
		smReadyWall = 0;
		smSolveStartWall = 0;
		smSolvePenalty = 0;
		smSolveMoves = [];
		smTotPhases = 1;
		smMpMethod = 'n';
	}

	function applyStackmatLcdColor(colorCode) {
		try {
			if (typeof timer !== 'undefined' && timer.lcd && typeof timer.lcd.color === 'function') {
				timer.lcd.color(colorCode);
			}
		} catch (e) {}
	}

	var _cachedGiiSolvedStr = '';
	var _cachedGiiSolvedInvCC = null;
	var _smRawCC = null;
	var _smOutCC = null;
	var _smPlus2CC = null;
	var _smPlus2Tmp = null;

	function isCubieSolvedFast(cc) {
		for (var i = 0; i < 8; i++) if (cc.ca[i] !== i) return false;
		for (var j = 0; j < 12; j++) if (cc.ea[j] !== (j << 1)) return false;
		return true;
	}

	function rawFaceletToCurState(rawFacelet) {
		if (typeof rawFacelet !== 'string' || rawFacelet.length !== 54) return rawFacelet;
		var giiSolved = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('giiSolved', '') : '';
		var stdSolved = (typeof mathlib !== 'undefined' && mathlib.SOLVED_FACELET) ? mathlib.SOLVED_FACELET : '';
		if (!giiSolved || giiSolved === stdSolved) return rawFacelet;
		if (rawFacelet === giiSolved && stdSolved) return stdSolved;
		if (typeof mathlib !== 'undefined' && mathlib.CubieCube) {
			try {
				if (!_cachedGiiSolvedInvCC || _cachedGiiSolvedStr !== giiSolved) {
					var solvedCC = new mathlib.CubieCube();
					solvedCC.fromFacelet(giiSolved);
					_cachedGiiSolvedInvCC = new mathlib.CubieCube();
					_cachedGiiSolvedInvCC.invFrom(solvedCC);
					_cachedGiiSolvedStr = giiSolved;
				}
				if (!_smRawCC) {
					_smRawCC = new mathlib.CubieCube();
					_smOutCC = new mathlib.CubieCube();
				}
				_smRawCC.fromFacelet(rawFacelet);
				mathlib.CubieCube.CubeMult(_cachedGiiSolvedInvCC, _smRawCC, _smOutCC);
				return _smOutCC.toFaceCube();
			} catch (e) {}
		}
		return rawFacelet;
	}

	function isStackmatFaceletSolved(rawFacelet, puzzle) {
		var facelet = rawFaceletToCurState(rawFacelet);
		var puz = puzzle || (lastRawPacket && lastRawPacket.puzzle) || '333';
		try {
			if (typeof kernel !== 'undefined' && kernel.getProp && kernel.getProp('giiMode') != 'n' && typeof tools !== 'undefined' && tools.getCurScramble && typeof cubeutil !== 'undefined' && cubeutil.getStepProgress) {
				var curScrType = (tools.getCurScramble() || [])[0];
				var chkstep = {
					'coll': 'cpll', 'cmll': 'cmll', 'oll': 'oll', 'eols': 'oll',
					'wvls': 'oll', 'zbls': 'eoll', 'f2l': 'f2l', 'lsll2': 'f2l'
				}[curScrType];
				if (chkstep) return cubeutil.getStepProgress(chkstep, facelet) == 0;
			}
			if (typeof cubeutil !== 'undefined' && typeof cubeutil.isFaceletSolved === 'function') {
				return !!cubeutil.isFaceletSolved(facelet, puz == '222');
			}
			if (typeof mathlib !== 'undefined' && mathlib.SOLVED_FACELET) {
				return facelet === mathlib.SOLVED_FACELET;
			}
		} catch (e) {}
		return false;
	}

	function isStackmatFaceletPlus2(rawFacelet, puzzle) {
		if (typeof rawFacelet !== 'string' || rawFacelet.length !== 54) return false;
		if (isStackmatFaceletSolved(rawFacelet, puzzle)) return false;
		// Only full-cube solves support WCA 1-HTM +2 (skip partial stage drills like OLL/F2L)
		try {
			if (typeof kernel !== 'undefined' && kernel.getProp && kernel.getProp('giiMode') != 'n' && typeof tools !== 'undefined' && tools.getCurScramble) {
				var curScrType = (tools.getCurScramble() || [])[0];
				if (/^(?:coll|cmll|oll|eols|wvls|zbls|f2l|lsll2|crossprac|xcrossprac|f2lprac)$/i.test(String(curScrType || ''))) {
					return false;
				}
			}
		} catch (e) {}
		if (typeof mathlib === 'undefined' || !mathlib.CubieCube || !mathlib.CubieCube.moveCube) return false;
		var facelet = rawFaceletToCurState(rawFacelet);
		var puz = puzzle || (lastRawPacket && lastRawPacket.puzzle) || '333';
		var is222 = (puz == '222');
		try {
			if (!_smPlus2CC) {
				_smPlus2CC = new mathlib.CubieCube();
				_smPlus2Tmp = new mathlib.CubieCube();
			}
			if (_smPlus2CC.fromFacelet(facelet) === -1) return false;
			var moveCube = mathlib.CubieCube.moveCube;
			// Strictly 1 HTM = 18 outer face moves (U/R/F/D/L/B x {1, 2, '}); slice moves (M/E/S) are 2 HTM = DNF!
			for (var m = 0; m < 18; m++) {
				mathlib.CubieCube.CubeMult(_smPlus2CC, moveCube[m], _smPlus2Tmp);
				if (is222) {
					var ok2 = true;
					for (var ci = 0; ci < 8; ci++) {
						if (_smPlus2Tmp.ca[ci] !== ci) { ok2 = false; break; }
					}
					if (ok2) return true;
				} else if (isCubieSolvedFast(_smPlus2Tmp)) {
					return true;
				}
			}
		} catch (e) {}
		return false;
	}

	function startStackmatSolve(nowCsMs) {
		clearStackmatStillTimer();
		var ts = typeof nowCsMs === 'number' ? nowCsMs : csNow();
		var wallNow = Date.now();
		var useIns = (typeof timer !== 'undefined' && typeof timer.checkUseIns === 'function') ? !!timer.checkUseIns() : false;
		var realEl = (CSTPP.getRealInspectionElapsedMs && useIns) ? CSTPP.getRealInspectionElapsedMs(ts) : -1;
		var insStart = (typeof timer !== 'undefined' && typeof timer.startTime === 'function' && typeof timer.startTime() === 'number' && timer.startTime() > 0)
			? timer.startTime() : (smReadyWall || ts);
		var insMs = (realEl >= 0)
			? Math.round(realEl)
			: ((ts >= insStart && (ts - insStart) < 3600000) ? Math.round(ts - insStart) : 0);
		if (useIns && CSTPP.setPendingInspectionMs) {
			CSTPP.setPendingInspectionMs(insMs);
		}
		var customInsSec = (CSTPP.getCustomInspectionSec ? CSTPP.getCustomInspectionSec() : 15);
		var pen = 0;
		if (useIns) {
			if (insMs > (customInsSec + 2) * 1000) pen = -1;
			else if (insMs > customInsSec * 1000) pen = 2000;
		}
		var mpMethod = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('vrcMP', 'n') : 'n';
		var totPhases = (mpMethod && mpMethod !== 'n' && typeof cubeutil !== 'undefined' && typeof cubeutil.getStepCount === 'function')
			? Math.max(1, cubeutil.getStepCount(mpMethod)) : 1;
		smState = 'solving';
		smStopKind = 'ok';
		smSolveStartWall = ts;
		smSolvePenalty = pen;
		smSolveMoves = [];
		smTotPhases = totPhases;
		smMpMethod = mpMethod || 'n';
		smAnchorQuat = null;
		smArmedQuat = null;
		smStillSince = 0;

		if (isGyroAllowedNow() && activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive && activeSmartScene.isGyroActive()) {
			beginSolveGyroRec(wallNow);
		} else {
			resetInspGyroRec();
		}

		smInternalStatusChange = true;
		try {
			if (typeof timer !== 'undefined') {
				if (timer.startTime) timer.startTime(ts);
				if (timer.curTime) timer.curTime([pen, 0]);
				if (timer.status) timer.status(totPhases);
				if (totPhases > 1 && timer.updateMulPhase && lastRawPacket && lastRawPacket.facelet &&
					typeof cubeutil !== 'undefined' && typeof cubeutil.getProgress === 'function') {
					var initProg = cubeutil.getProgress(rawFaceletToCurState(lastRawPacket.facelet), smMpMethod);
					timer.updateMulPhase(totPhases, initProg, ts);
				}
				if (timer.lcd) {
					if (timer.lcd.fixDisplay) timer.lcd.fixDisplay(false, true);
					if (timer.lcd.color) timer.lcd.color('');
				}
			}
		} finally {
			smInternalStatusChange = false;
		}
	}

	function triggerStackmatPreTableDnf() {
		resetStackmatSim();
		resetInspGyroRec();
		resetSolveGyroRec();
		if (CSTPP.clearPendingInspection) CSTPP.clearPendingInspection();
		lastCompletedGyroLog = null;
		smInternalStatusChange = true;
		try {
			if (typeof timer !== 'undefined') {
				if (timer.curTime) timer.curTime([-1, 0]);
				if (timer.status) timer.status(-1);
				if (typeof giikerutil !== 'undefined' && giikerutil.reSync) giikerutil.reSync();
				if (timer.lcd && timer.lcd.fixDisplay) timer.lcd.fixDisplay(false, true);
			}
		} finally {
			smInternalStatusChange = false;
		}
		if (typeof kernel !== 'undefined' && kernel.pushSignal) {
			kernel.pushSignal('time', ['', 0, [-1, 0], 0]);
		}
	}

	function finishStackmatSolve(solveMs) {
		var moves = smSolveMoves.map(function (m) { return [m[0], m[1], m[2]]; });
		var pen = smSolvePenalty;
		var startWall = smSolveStartWall;
		var totPh = smTotPhases;
		var curPuz = (lastRawPacket && lastRawPacket.puzzle) || '333';
		var existingCur = (typeof timer !== 'undefined' && typeof timer.curTime === 'function') ? timer.curTime() : null;
		var finalCurTime = (totPh > 1 && Array.isArray(existingCur) && existingCur.length > 2)
			? existingCur.slice() : [pen, solveMs];
		finalCurTime[0] = pen;
		finalCurTime[1] = solveMs;
		resetStackmatSim();

		smInternalStatusChange = true;
		try {
			if (typeof timer !== 'undefined') {
				if (timer.curTime) timer.curTime(finalCurTime);
				if (timer.status) timer.status(-1);
				if (typeof giikerutil !== 'undefined' && giikerutil.reSync) giikerutil.reSync();
				if (timer.lcd && timer.lcd.fixDisplay) timer.lcd.fixDisplay(false, true);
			}
		} finally {
			smInternalStatusChange = false;
		}

		var solStr = '';
		if (moves.length > 0) {
			try {
				var movesForFit = moves.map(function (m) { return [m[0], m[1], m[2]]; });
				var fitted = null;
				if (typeof giikerutil !== 'undefined' && typeof giikerutil.tsLinearFix === 'function') {
					fitted = giikerutil.tsLinearFix(movesForFit, startWall, startWall + solveMs);
				}
				if (fitted && fitted.length === moves.length && typeof cubeutil !== 'undefined' && typeof cubeutil.moveSeq2str === 'function') {
					var prevRel = 0;
					for (var fi = 0; fi < fitted.length; fi++) {
						var rawRel = fitted[fi][1];
						if (typeof rawRel !== 'number' || !isFinite(rawRel)) {
							rawRel = Math.round((moves[fi][2] || startWall) - startWall);
						}
						rawRel = Math.min(solveMs, Math.max(prevRel, Math.round(rawRel)));
						fitted[fi][1] = rawRel;
						prevRel = rawRel;
					}
					solStr = cubeutil.moveSeq2str(fitted);
					if (typeof cubeutil.getConjMoves === 'function') {
						solStr = cubeutil.getConjMoves(solStr, true);
					}
				} else {
					var parts = [];
					var prevFallback = 0;
					for (var mi = 0; mi < moves.length; mi++) {
						var mTok = String(moves[mi][0] || '').trim();
						var rel = Math.min(solveMs, Math.max(prevFallback, Math.round((moves[mi][2] || startWall) - startWall)));
						prevFallback = rel;
						if (mTok) parts.push(mTok + '@' + rel);
					}
					solStr = parts.join(' ');
				}
			} catch (e) {}
		}

		if (typeof kernel !== 'undefined' && kernel.pushSignal) {
			if (solStr) {
				kernel.pushSignal('time', ['', 0, finalCurTime, 0, [solStr, curPuz]]);
			} else {
				kernel.pushSignal('time', ['', 0, finalCurTime, 0]);
			}
		}
	}

	function onStackmatGyro(q, nowCsMs) {
		var ts = typeof nowCsMs === 'number' ? nowCsMs : csNow();
		if (q) smLastGyroWall = ts;
		if (!isStackmatSimOptionOn() || !q) return;
		if (smState === 'idle') return;

		if (smState === 'wait_table') {
			var armMs = getStackmatStartMs();
			if (!smAnchorQuat) {
				smAnchorQuat = copyQuatObj(q);
				smStillSince = ts;
				applyStackmatLcdColor('r');
				scheduleStackmatStillTimer(armMs + 20);
				return;
			}
			if (quatAngleRad(q, smAnchorQuat) <= SM_ARM_STILL_RAD) {
				if ((ts - smStillSince) >= armMs) {
					clearStackmatStillTimer();
					smState = 'armed';
					smArmedQuat = copyQuatObj(q);
					applyStackmatLcdColor('g');
				}
			} else {
				smAnchorQuat = copyQuatObj(q);
				smStillSince = ts;
				applyStackmatLcdColor('r');
				scheduleStackmatStillTimer(armMs + 20);
			}
		} else if (smState === 'armed') {
			if (smArmedQuat && quatAngleRad(q, smArmedQuat) > SM_LIFT_RAD) {
				startStackmatSolve(ts);
			}
		} else if (smState === 'solved_wait_table') {
			var reqRad = (smStopKind === 'plus2') ? SM_ARM_STILL_RAD : SM_STOP_STILL_RAD;
			var reqMs = (smStopKind === 'plus2') ? getStackmatPlus2StopMs() : getStackmatStopMs();
			if (!smAnchorQuat) {
				smAnchorQuat = copyQuatObj(q);
				smStillSince = ts;
				scheduleStackmatStillTimer(reqMs + 20);
				return;
			}
			if (quatAngleRad(q, smAnchorQuat) <= reqRad) {
				if ((ts - smStillSince) >= reqMs) {
					clearStackmatStillTimer();
					var stopWall = Math.max(smSolveStartWall + 10, smStillSince);
					var solveMs = Math.max(10, Math.round(stopWall - smSolveStartWall));
					if (smStopKind === 'plus2' && smSolvePenalty >= 0) {
						smSolvePenalty += 2000;
					}
					finishStackmatSolve(solveMs);
				}
			} else {
				smAnchorQuat = copyQuatObj(q);
				smStillSince = ts;
				scheduleStackmatStillTimer(reqMs + 20);
			}
		}
	}

	function callOrigGiiCbSuppressed(ctx, args) {
		var hasTimerStatus = (typeof timer !== 'undefined' && typeof timer.status === 'function');
		var origStatusFn = hasTimerStatus ? timer.status : null;
		if (hasTimerStatus) {
			timer.status = function (val) {
				if (arguments.length === 0) return -99;
				return -99;
			};
		}
		try {
			return origGiiCbRef.apply(ctx, args);
		} finally {
			if (hasTimerStatus) timer.status = origStatusFn;
		}
	}

	function getGyroRecordSlot(relMs) {
		var t = Math.max(0, relMs);
		if (t < 60000) return Math.floor((t * GYRO_RECORD_HZ) / 1000);                    // 0..1799  (30 Hz)
		if (t < 300000) return 1800 + Math.floor(((t - 60000) * 10) / 1000);             // 1800..4199 (10 Hz)
		if (t < 600000) return 4200 + Math.floor(((t - 300000) * 5) / 1000);             // 4200..5699 (5 Hz)
		return 5700 + Math.floor(((t - 600000) * 2) / 1000);                             // 5700+      (2 Hz)
	}

	function resetSolveGyroRec() {
		if (solveGyroRec.pendingAfterTimer) {
			clearTimeout(solveGyroRec.pendingAfterTimer);
			solveGyroRec.pendingAfterTimer = null;
		}
		solveGyroRec.active = false;
		solveGyroRec.hasGyro = false;
		solveGyroRec.initOri = 0;
		solveGyroRec.lastOri = 0;
		solveGyroRec.startWallTs = 0;
		solveGyroRec.inspMs = 0;
		solveGyroRec.lastFrameTs = -1;
		solveGyroRec.lastFrameBucket = -1;
		solveGyroRec.centerOri = 0;
		solveGyroRec.scramble = '';
		solveGyroRec.entries = [];
		solveGyroRec.frames = [];
		solveGyroRec.lastEmittedQ = null;
		solveGyroRec.pendingStatic = null;
	}

	function pushQuantizedFrame(relMs, q) {
		if (!q || solveGyroRec.frames.length >= MAX_GYRO_FRAMES * 5) return;
		var t = Math.max(0, Math.round(relMs));
		// Enforce monotonic non-decreasing timestamps
		if (solveGyroRec.lastFrameTs >= 0 && t < solveGyroRec.lastFrameTs) {
			t = solveGyroRec.lastFrameTs;
		}
		var nx = q.x, ny = q.y, nz = q.z, nw = q.w;
		var len = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
		if (len > 1e-6) { nx /= len; ny /= len; nz /= len; nw /= len; }
		else { nx = 0; ny = 0; nz = 0; nw = 1; }

		if (solveGyroRec.lastEmittedQ) {
			var prev = solveGyroRec.lastEmittedQ;
			var dot = Math.abs(nx * prev[0] + ny * prev[1] + nz * prev[2] + nw * prev[3]);
			if (dot >= GYRO_LIVE_DEADBAND_DOT) {
				solveGyroRec.pendingStatic = [t, nx * 1000, ny * 1000, nz * 1000, nw * 1000];
				solveGyroRec.lastFrameTs = t;
				solveGyroRec.lastFrameBucket = getGyroRecordSlot(t);
				return;
			}
			if (solveGyroRec.pendingStatic && solveGyroRec.frames.length + 5 <= MAX_GYRO_FRAMES * 5) {
				var ps = solveGyroRec.pendingStatic;
				solveGyroRec.frames.push(ps[0], ps[1], ps[2], ps[3], ps[4]);
				solveGyroRec.pendingStatic = null;
			}
		}

		if (solveGyroRec.frames.length < MAX_GYRO_FRAMES * 5) {
			solveGyroRec.frames.push(t, nx * 1000, ny * 1000, nz * 1000, nw * 1000);
			solveGyroRec.lastEmittedQ = [nx, ny, nz, nw];
		}
		solveGyroRec.lastFrameTs = t;
		solveGyroRec.lastFrameBucket = getGyroRecordSlot(t);
	}

	function sampleSolveGyroFrame(nowMs, q) {
		if (!solveGyroRec.active || !q) return;
		var relMs = (solveGyroRec.inspMs || 0) + Math.max(0, nowMs - solveGyroRec.startWallTs);
		var bucket = getGyroRecordSlot(relMs);
		if (bucket <= solveGyroRec.lastFrameBucket) return;
		pushQuantizedFrame(relMs, q);
	}

	function isGyroAllowedNow() {
		var mode = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('giiGyroMode', 'on') : 'on';
		return mode !== 'off';
	}

	function syncGyroEnabledState() {
		if (!isGyroAllowedNow()) {
			resetInspGyroRec();
			resetSolveGyroRec();
			lastCompletedGyroLog = null;
			if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive()) {
				activeSmartScene.clearGyro();
			}
		}
	}

	function recordMoveGyroPre(mv, ts, prevSt) {
		if (!mv || !/^[URFDLB]['2]?$/.test(mv)) return;
		if (!isGyroAllowedNow()) return;
		if (!activeSmartScene || activeSmartScene._disposed || !activeSmartScene.isGyroActive()) return;
		if (prevSt !== -2 && prevSt !== -3 && prevSt < 1) return;

		if (!solveGyroRec.active) {
			beginSolveGyroRec(ts);
		} else {
			sampleSolveGyroFrame(ts, activeSmartScene.getDisplayQuatCopy());
		}

		var oriBefore = activeSmartScene.getOriBeforeTime(ts, 35, solveGyroRec.lastOri);
		solveGyroRec.lastOri = oriBefore;
		if (solveGyroRec.entries.length > 0) {
			var prevEntry = solveGyroRec.entries[solveGyroRec.entries.length - 1];
			if (prevEntry.o1 == null) {
				// On rapid moves (<80ms apart), oriBefore (t - 35ms) was sampled mid-prev-move; use live orientation instead
				prevEntry.o1 = (typeof prevEntry.ts === 'number' && (ts - prevEntry.ts) < 80)
					? activeSmartScene.getDiscreteOri(solveGyroRec.lastOri)
					: oriBefore;
			}
		}
		var entry = { m: mv, o0: oriBefore, o1: null, ts: ts };
		solveGyroRec.entries.push(entry);

		if (solveGyroRec.pendingAfterTimer) clearTimeout(solveGyroRec.pendingAfterTimer);
		solveGyroRec.pendingAfterTimer = setTimeout(function () {
			solveGyroRec.pendingAfterTimer = null;
			if (entry.o1 == null && activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive()) {
				entry.o1 = activeSmartScene.getDiscreteOri(solveGyroRec.lastOri);
				solveGyroRec.lastOri = entry.o1;
			}
		}, 115);
	}

	function finalizeSolveGyroLog() {
		if (!solveGyroRec.hasGyro || solveGyroRec.entries.length === 0) return null;
		var curOri = (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive())
			? activeSmartScene.getDiscreteOri(solveGyroRec.lastOri) : solveGyroRec.lastOri;
		if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive()) {
			var endRel = Math.max(
				solveGyroRec.lastFrameTs >= 0 ? solveGyroRec.lastFrameTs : 0,
				(solveGyroRec.inspMs || 0) + Math.max(0, Date.now() - solveGyroRec.startWallTs)
			);
			pushQuantizedFrame(endRel, activeSmartScene.getDisplayQuatCopy());
		}
		if (solveGyroRec.pendingStatic && solveGyroRec.frames.length < MAX_GYRO_FRAMES * 5) {
			var endPs = solveGyroRec.pendingStatic;
			solveGyroRec.frames.push(endPs[0], endPs[1], endPs[2], endPs[3], endPs[4]);
			solveGyroRec.pendingStatic = null;
		}
		var pairs = [];
		for (var i = 0; i < solveGyroRec.entries.length; i++) {
			var e = solveGyroRec.entries[i];
			pairs.push([e.o0, e.o1 != null ? e.o1 : curOri]);
		}
		var snapshot = {
			v: 2,
			scramble: solveGyroRec.scramble,
			centerOri: solveGyroRec.centerOri,
			initOri: solveGyroRec.initOri,
			endOri: curOri,
			inspMs: solveGyroRec.inspMs || 0,
			oris: pairs,
			frames: solveGyroRec.frames.slice()
		};
		resetSolveGyroRec();
		return snapshot;
	}

	var GESTURE_OPT_KEYS = ['off', 'U4', 'U8', 'D4', 'D8', 'F4', 'F8', 'B4', 'B8', 'R4', 'R8', 'L4', 'L8'];

	function parseGestureSetting(raw) {
		if (!raw || raw === 'off') return null;
		var m = /^([URFDLB])(\d+)$/.exec(String(raw).trim().toUpperCase());
		if (!m) return null;
		var cnt = parseInt(m[2], 10);
		if (!isFinite(cnt) || cnt < 2 || cnt > 12) return null;
		return { face: m[1], count: cnt, raw: m[1] + cnt };
	}

	function getGestureConfig() {
		var gyroRaw = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('giiGyroReset', 'U4') : 'U4';
		var stateRaw = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('giiStateReset', 'D4') : 'D4';
		return {
			gyro: parseGestureSetting(gyroRaw),
			state: parseGestureSetting(stateRaw)
		};
	}

	function performGyroReset(source) {
		var isFromPopup = (source === 'popup');
		if (!isFromPopup && !isGyroAllowedNow()) return false;
		recentMoves.length = 0;
		if (activeSmartScene && !activeSmartScene._disposed) activeSmartScene.resetGyro();
		CSTPP.emit('gyroReset', source || 'manual');
		if (typeof logohint !== 'undefined' && logohint.push) {
			var isGestureSrc = typeof source === 'string' && /^[URFDLB]\d+$/.test(source);
			logohint.push(isGestureSrc ? ('Gyro Reset (' + source + ')') : (CSTPP.L ? CSTPP.L('Gyro Reset', 'Гироскоп сброшен', 'Giroscopio reiniciado', 'ジャイロをリセット') : 'Gyro Reset'));
		}
		return true;
	}

	function performCubeSolvedReset(source) {
		recentMoves.length = 0;
		var now = Date.now();
		var st = (typeof timer !== 'undefined' && timer.status) ? timer.status() : -1;
		if (st !== -1 && typeof timer !== 'undefined' && timer.status) {
			timer.status(-1);
			if (timer.lcd && timer.lcd.fixDisplay) timer.lcd.fixDisplay(false, true);
		}
		if (typeof giikerutil !== 'undefined') {
			if (giikerutil.reSync) giikerutil.reSync();
			if (giikerutil.markSolved) giikerutil.markSolved();
		}
		// Sync csTimer's private curCubie & refresh scrHinter to identity (solved) state
		if (origGiiCbRef && lastRawPacket && typeof lastRawPacket.facelet === 'string' && lastRawPacket.facelet.length === 54) {
			try {
				origGiiCbRef(lastRawPacket.facelet, [], [null, now], lastRawPacket.hardware, lastRawPacket.puzzle);
			} catch (e) {}
		}
		if (typeof scrHinter !== 'undefined' && scrHinter.checkState && typeof mathlib !== 'undefined') {
			scrHinter.checkState(new mathlib.CubieCube(), (lastRawPacket && lastRawPacket.puzzle) || (typeof tools !== 'undefined' && tools.getCurPuzzle && tools.getCurPuzzle()) || '333');
		}
		CSTPP.emit('cubeSolvedReset', source || 'manual');
		if (typeof logohint !== 'undefined' && logohint.push) {
			var isGestureSrc = typeof source === 'string' && /^[URFDLB]\d+$/.test(source);
			logohint.push(isGestureSrc ? ('Cube Solved Reset (' + source + ')') : (CSTPP.L ? CSTPP.L('Cube State Reset', 'Состояние куба сброшено', 'Estado del cubo reiniciado', 'キューブ状態をリセット') : 'Cube State Reset'));
		}
		return true;
	}

	function handlePhysicalSmartMove(moveStr, ts, prevSt) {
		if (!moveStr || typeof moveStr !== 'string') return;
		var mv = moveStr.trim();
		if (!/^[URFDLB]'?$/.test(mv)) return;
		var now = ts || Date.now();
		if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.unlockStationary) {
			activeSmartScene.unlockStationary();
		}

		// 1) Slice-pair (M/E/S) OR Wide-move (Rw/Lw/Fw/Bw) drift compensation (only while gyro & drift comp enabled)
		var gyroOk = isGyroAllowedNow();
		if (gyroOk && isGyroDriftCompEnabled()) {
			var handledSlice = false;
			if (lastPhysicalMove && (now - lastPhysicalMove.ts) <= 120) {
				var sliceInfo = getSliceCoreRotation(lastPhysicalMove.move, mv);
				if (sliceInfo && activeSmartScene && !activeSmartScene._disposed) {
					activeSmartScene.compensateSliceDrift(sliceInfo, lastPhysicalMove.ts, now);
					lastPhysicalMove = null;
					handledSlice = true;
				}
			}
			if (!handledSlice) {
				lastPhysicalMove = { move: mv, ts: now };
				if (activeSmartScene && !activeSmartScene._disposed) {
					activeSmartScene.compensateWideDrift(mv, now);
					if (activeSmartScene.sampleActiveMoveHeading) {
						activeSmartScene.sampleActiveMoveHeading();
					}
				}
			}
		}

		// 2) Configurable Idle Gestures (default U4 -> Gyro Reset, D4 -> Cube Solved State Reset) — IDLE ONLY!
		var curSt = (typeof timer !== 'undefined' && timer.status) ? timer.status() : -1;
		if (curSt !== -1 || (typeof prevSt === 'number' && prevSt !== -1)) {
			recentMoves.length = 0;
			return;
		}
		var gCfg = getGestureConfig();
		if (!gCfg.gyro && !gCfg.state) {
			recentMoves.length = 0;
			return;
		}
		var maxNeed = Math.max(8, gCfg.gyro ? gCfg.gyro.count : 0, gCfg.state ? gCfg.state.count : 0);
		var maxWindow = maxNeed > 4 ? 4500 : 2500;
		recentMoves.push({ move: mv, ts: now });
		while (recentMoves.length > maxNeed || (recentMoves.length > 0 && (now - recentMoves[0].ts) > maxWindow)) {
			recentMoves.shift();
		}

		function matchesGesture(g) {
			if (!g || recentMoves.length < g.count) return false;
			var n = recentMoves.length;
			var winMs = g.count > 4 ? 4500 : 2500;
			if ((now - recentMoves[n - g.count].ts) > winMs) return false;
			var m0 = recentMoves[n - g.count].move;
			if (m0.charAt(0) !== g.face) return false;
			for (var gi = n - g.count + 1; gi < n; gi++) {
				if (recentMoves[gi].move !== m0) return false;
			}
			return true;
		}

		var hitGyro = matchesGesture(gCfg.gyro);
		var hitState = matchesGesture(gCfg.state);
		if (hitGyro && hitState) {
			// If both share the exact same gesture, perform state reset + gyro reset together
			var gRaw = gCfg.gyro.raw;
			var sRaw = gCfg.state.raw;
			performCubeSolvedReset(sRaw);
			performGyroReset(gRaw);
		} else if (hitGyro) {
			performGyroReset(gCfg.gyro.raw);
		} else if (hitState) {
			performCubeSolvedReset(gCfg.state.raw);
		}
	}

	function installSmartCubeOverride() {
		if (typeof puzzleFactory === 'undefined' || !puzzleFactory.init || !window.THREE_GL || CSTPP._smartCubeInstalled) {
			return;
		}
		CSTPP._smartCubeInstalled = true;

		var origInit = puzzleFactory.init;
		var parentCache = [];

		function findCache(parentEl) {
			for (var i = 0; i < parentCache.length; i++) if (parentCache[i][0] === parentEl) return parentCache[i];
			return null;
		}

		function isMainSmartContainer(el) {
			if (!el) return true;
			try {
				if (el.closest && (el.closest('.dialog') || el.closest('.cstpp-recons-modal'))) return false;
			} catch (e) {}
			return true;
		}

		function isSmart3DDesired() {
			if (typeof kernel === 'undefined' || !kernel.getProp) return false;
			if (kernel.getProp('input') !== 'g') return false;
			var gv = String(kernel.getProp('giiVRC', 'v') || 'v');
			if (gv === 'n' || /^q/.test(gv)) return false;
			return true;
		}

		function isSceneMountedCleanly(sc) {
			if (!sc || sc._disposed || sc._contextLost) return false;
			var el = sc.getDomElement ? sc.getDomElement() : null;
			if (!el) return false;
			if (typeof el.isConnected === 'boolean' && !el.isConnected) return false;
			if (el.parentNode && el.parentNode.children && el.parentNode.children.length > 1) return false;
			return true;
		}

		var ensuringSmart3D = false;
		var lastEnsureSmart3DTs = 0;

		function ensureSmart3DMounted(forceNow) {
			if (ensuringSmart3D || !isSmart3DDesired()) return false;
			if (isSceneMountedCleanly(activeSmartScene)) return false;
			var nowTs = Date.now();
			if (!forceNow && (nowTs - lastEnsureSmart3DTs) < 1200) return false;
			if (typeof timer === 'undefined' || !timer.giiker || typeof timer.giiker.setVRC !== 'function') return false;
			lastEnsureSmart3DTs = nowTs;
			ensuringSmart3D = true;
			try {
				timer.giiker.setVRC(true);
				return isSceneMountedCleanly(activeSmartScene);
			} catch (e) {
				return false;
			} finally {
				ensuringSmart3D = false;
			}
		}

		puzzleFactory.init = function (options, moveListener, parent, callback) {
			var puzzle = options && options.puzzle ? String(options.puzzle) : '';
			var style = options && options.style ? String(options.style) : 'v';
			var isCube = /^cube([2-7])$/.exec(puzzle);
			var isQcube = /^q/.test(style);
			var parentEl = parent && parent[0] ? parent[0] : parent;
			var isMainParent = isMainSmartContainer(parentEl);
			var isVirtualTimer = (kernel.getProp('input') === 'v') || !!(options && options.allowDragging);
			var isSmart = !isVirtualTimer && isMainParent && (kernel.getProp('input') === 'g');
			var dimNum = isCube ? parseInt(isCube[1], 10) : 0;
			var shouldUse3D = !!(isCube && !isQcube && isSmart);

			if (!shouldUse3D) {
				var prev = findCache(parentEl);
				if (prev) {
					prev[2].dispose();
					parentCache.splice(parentCache.indexOf(prev), 1);
					if (activeSmartScene === prev[2]) activeSmartScene = null;
				}
				return origInit.call(this, options, moveListener, parent, callback);
			}

			var entry = findCache(parentEl);
			var isInit = !entry || entry[1] !== isSmart || entry[2]._disposed || entry[2]._contextLost;
			if (isInit) {
				if (entry && entry[2]) entry[2].dispose();
				try {
					var sceneObj = new CstppCube3DScene();
					var proxy = sceneObj.createPuzzleProxy();
					if (entry) { entry[1] = isSmart; entry[2] = sceneObj; entry[3] = proxy; }
					else { entry = [parentEl, isSmart, sceneObj, proxy]; parentCache.push(entry); }
					if (isSmart && isMainParent) activeSmartScene = sceneObj;
					if (parent && parent.empty) parent.empty().append(proxy.getDomElement());
					else if (parentEl) { parentEl.innerHTML = ''; parentEl.appendChild(proxy.getDomElement()); }
					if (typeof moveListener === 'function') proxy.addMoveListener(moveListener);
				} catch (err) {
					console.error('[csTimer++] WebGL 3D init failed, falling back:', err);
					return origInit.call(this, options, moveListener, parent, callback);
				}
			} else {
				// Guard against stale native vcube canvas or detached DOM node when csTimer reuses parentEl
				var existingEl = entry[3].getDomElement();
				if (parentEl && (existingEl.parentNode !== parentEl || (parentEl.children && parentEl.children.length > 1))) {
					if (parent && parent.empty) parent.empty().append(existingEl);
					else { parentEl.innerHTML = ''; parentEl.appendChild(existingEl); }
				}
				if (isSmart && isMainParent) activeSmartScene = entry[2];
			}

			var faceColors = DEFAULT_RAW_HEX.slice();
			try {
				if (typeof $ !== 'undefined' && $.col2std) {
					faceColors = $.col2std(kernel.getProp('colcube'), [3, 4, 5, 0, 1, 2]);
				}
			} catch (e) {}

			entry[2].initializeTwisty({ dimension: dimNum, faceColors: faceColors });
			entry[3].resize();
			if (typeof callback === 'function') callback(entry[3], isInit);
		};

		// Single unified smartcube move hook covering GAN and all other Bluetooth cubes.
		// IMPORTANT: Run origGiiCb FIRST so curRawCubie is updated BEFORE D4 calls markSolved()!
		if (typeof GiikerCube !== 'undefined' && typeof GiikerCube.callback === 'function') {
			origGiiCbRef = GiikerCube.callback;
			GiikerCube.callback = function (facelet, prevMoves, lastTs, hardware, puzzle) {
				if (typeof facelet === 'string' && facelet.length === 54) {
					lastRawPacket = { facelet: facelet, hardware: hardware, puzzle: puzzle };
				}
				if (isSmart3DDesired() && !isSceneMountedCleanly(activeSmartScene)) {
					ensureSmart3DMounted(false);
				}
				var prevSt = (typeof timer !== 'undefined' && timer.status) ? timer.status() : -1;
				var hostWallNow = Date.now();
				var hostCsNow = csNow();
				var mvCsTs = (Array.isArray(lastTs) && typeof lastTs[1] === 'number' && Math.abs(hostCsNow - lastTs[1]) < 5000)
					? lastTs[1] : hostCsNow;
				var mvWallTs = (Array.isArray(lastTs) && typeof lastTs[1] === 'number' && Math.abs(hostWallNow - lastTs[1]) < 5000)
					? lastTs[1] : hostWallNow;
				var hasMove = !!(Array.isArray(prevMoves) && prevMoves.length > 0 && prevMoves[0]);

				// 'Only end' mode: intercept 1st move right away (handles BOTH 1-move drills and N-move solves cleanly!)
				if (smState === 'idle' && isStackmatSimReady() && isStackmatEndEnabled() && !isStackmatStartEnabled() &&
					(prevSt === -2 || prevSt === -3) && hasMove) {
					startStackmatSolve(mvCsTs);
				}

				// Stackmat Simulation interception:
				// - Turn before placing cube on table ('wait_table') -> immediate DNF!
				// - Turn simultaneously with lift from table ('armed') -> start solve immediately & record move!
				// - Moves during 'solving' / 'solved_wait_table' -> animate 3D cube via suppressed origGiiCb without auto-stopping!
				if (smState !== 'idle' && isStackmatSimOptionOn()) {
					if (smState === 'wait_table') {
						if (hasMove) {
							var retDnf = callOrigGiiCbSuppressed(this, arguments);
							handlePhysicalSmartMove(prevMoves[0], mvWallTs, -1);
							triggerStackmatPreTableDnf();
							return retDnf;
						}
						return callOrigGiiCbSuppressed(this, arguments);
					}
					if (smState === 'armed') {
						if (hasMove) {
							startStackmatSolve(mvCsTs);
						} else {
							return callOrigGiiCbSuppressed(this, arguments);
						}
					}
					if (smState === 'solving' || smState === 'solved_wait_table') {
						if (hasMove) {
							recordMoveGyroPre(prevMoves[0].trim(), mvWallTs, 1);
							smSolveMoves.push([prevMoves[0], Array.isArray(lastTs) ? lastTs[0] : mvCsTs, mvCsTs]);
						}
						var retSm = callOrigGiiCbSuppressed(this, arguments);
						if (hasMove) {
							handlePhysicalSmartMove(prevMoves[0], mvWallTs, 1);
						}
						if (typeof facelet === 'string' && facelet.length === 54) {
							if (smTotPhases > 1 && smState === 'solving' && typeof timer !== 'undefined' && timer.updateMulPhase &&
								typeof cubeutil !== 'undefined' && typeof cubeutil.getProgress === 'function') {
								smInternalStatusChange = true;
								try {
									var curProg = cubeutil.getProgress(rawFaceletToCurState(facelet), smMpMethod);
									timer.updateMulPhase(smTotPhases, curProg, mvCsTs);
								} finally {
									smInternalStatusChange = false;
								}
							}
							var isSolvedNow = isStackmatFaceletSolved(facelet, puzzle);
							var isPlus2Now = !isSolvedNow && isStackmatEndEnabled() && isStackmatPlus2Enabled() && isStackmatFaceletPlus2(facelet, puzzle);
							if (isSolvedNow) {
								if (smState === 'solving') {
									if (!isStackmatEndEnabled()) {
										// 'Only start' mode: stop immediately when cube is solved!
										var immediateMs = Math.max(10, Math.round(mvCsTs - smSolveStartWall));
										finishStackmatSolve(immediateMs);
									} else {
										smState = 'solved_wait_table';
										smStopKind = 'ok';
										if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive && activeSmartScene.isGyroActive()) {
											smAnchorQuat = copyQuatObj(activeSmartScene.getDisplayQuatCopy());
											smStillSince = csNow();
											scheduleStackmatStillTimer(getStackmatStopMs() + 20);
										} else {
											smAnchorQuat = null;
											smStillSince = 0;
										}
									}
								} else if (smState === 'solved_wait_table' && smStopKind === 'plus2') {
									// User corrected the +2 AUF before setting down on the table!
									smStopKind = 'ok';
									if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive && activeSmartScene.isGyroActive()) {
										smAnchorQuat = copyQuatObj(activeSmartScene.getDisplayQuatCopy());
										smStillSince = csNow();
										scheduleStackmatStillTimer(getStackmatStopMs() + 20);
									} else {
										smAnchorQuat = null;
										smStillSince = 0;
									}
								}
							} else if (isPlus2Now) {
								smState = 'solved_wait_table';
								smStopKind = 'plus2';
								if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive && activeSmartScene.isGyroActive()) {
									smAnchorQuat = copyQuatObj(activeSmartScene.getDisplayQuatCopy());
									smStillSince = csNow();
									scheduleStackmatStillTimer(getStackmatPlus2StopMs() + 20);
								} else {
									smAnchorQuat = null;
									smStillSince = 0;
								}
							} else if (smState === 'solved_wait_table') {
								clearStackmatStillTimer();
								smState = 'solving';
								smStopKind = 'ok';
								smAnchorQuat = null;
								smStillSince = 0;
							}
						}
						return retSm;
					}
				}

				if (hasMove) {
					recordMoveGyroPre(prevMoves[0].trim(), mvWallTs, prevSt);
				}
				var ret = origGiiCbRef.apply(this, arguments);
				if (hasMove) {
					handlePhysicalSmartMove(prevMoves[0], mvWallTs, prevSt);
				}
				return ret;
			};
		}

		// Protect Esc abort during Stackmat Simulation so giiker.js never runs rawMoves.reverse() on stale moves!
		if (typeof timer !== 'undefined' && timer.giiker && typeof timer.giiker.onkeydown === 'function' && !timer.giiker._cstppSmEscWrapped) {
			timer.giiker._cstppSmEscWrapped = true;
			var origGiiKeydown = timer.giiker.onkeydown;
			timer.giiker.onkeydown = function (keyCode) {
				if ((keyCode === 27 || keyCode === 28) && smState !== 'idle' && isStackmatSimOptionOn()) {
					if (smState === 'solving' || smState === 'solved_wait_table') {
						var abortMs = Math.max(10, Math.round(csNow() - smSolveStartWall));
						smSolvePenalty = -1;
						finishStackmatSolve(abortMs);
					} else {
						resetStackmatSim();
						resetInspGyroRec();
						resetSolveGyroRec();
						if (CSTPP.clearPendingInspection) CSTPP.clearPendingInspection();
						smInternalStatusChange = true;
						try {
							if (timer.status) timer.status(-1);
							if (typeof giikerutil !== 'undefined' && giikerutil.reSync) giikerutil.reSync();
							if (timer.lcd && timer.lcd.fixDisplay) timer.lcd.fixDisplay(false, true);
						} finally {
							smInternalStatusChange = false;
						}
					}
					return;
				}
				return origGiiKeydown.apply(this, arguments);
			};
		}

		// Register native csTimer options in Options -> Virtual & Bluetooth (with native [?] help buttons)
		if (typeof kernel !== 'undefined' && typeof kernel.regProp === 'function') {
			var L = CSTPP.L || function (en) { return en; };
			var gestureLabels = GESTURE_OPT_KEYS.map(function (k) {
				return k === 'off' ? L('Off', 'Выкл', 'Desactivado', 'オフ') : k;
			});
			if (CSTPP.registerOptionHelp) {
				CSTPP.registerOptionHelp(
					'giiGyroMode',
					L('SmartCube gyroscope', 'Гироскоп смарткуба', 'Giroscopio SmartCube', 'スマートキューブ ジャイロ'),
					L(
						'Enables or completely disables SmartCube gyroscope tracking and recording.',
						'Включает или полностью отключает отслеживание и запись гироскопа смарткуба.',
						'Activa o desactiva por completo el seguimiento y la grabación del giroscopio del SmartCube.',
						'スマートキューブのジャイロ追跡および記録を有効または完全に無効にします。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiGyroDriftComp',
					L('Gyro drift compensation', 'Компенсация дрейфа гироскопа', 'Compensación de deriva del giroscopio', 'ジャイロドリフト補正'),
					L(
						'Enables 3-layer gyroscope yaw drift compensation (ZUPT, bias-rate estimation, cardinal-yaw anchor). Off by default for raw uncompensated IMU tracking without injected corrections.',
						'Включает 3-уровневую компенсацию дрейфа гироскопа по оси рыскания (ZUPT, оценка смещения, привязка к осям). По умолчанию выключена для чистого сырого гироскопа без искусственных поправок.',
						'Activa la compensación de deriva de giroscopio de 3 capas (ZUPT, estimación de sesgo y anclaje cardinal). Desactivada por defecto para lectura IMU pura sin correcciones.',
						'3層ヨー軸ドリフト補正（ZUPT、バイアス推定、基本方位アンカー）を有効にします。未補正の生IMU追跡のため初期値はオフです。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiIncInsp',
					L('Record inspection', 'Записывать инспекцию', 'Grabar inspección', 'インスペクションを記録'),
					L(
						'Records cube gyroscope orientation during pre-solve inspection and displays the gray inspection segment in the 3D replay and reconstruction timeline.',
						'Записывает вращения куба во время инспекции перед сборкой и отображает серый участок инспекции в 3D-повторе и на таймлайне реконструкции.',
						'Graba la orientación del giroscopio durante la inspección previa y muestra el tramo gris de inspección en el visor 3D y la línea de tiempo.',
						'ソルブ前のインスペクション中のキューブ回転を記録し、3Dリプレイとリコンストラクションのタイムラインにグレー区間で表示します。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiGyroReset',
					L('Gyro-reset gesture', 'Жест сброса гироскопа', 'Gesto de reinicio de giroscopio', 'ジャイロリセット ジェスチャー'),
					L(
						'Selects the idle cube gesture (e.g. U4 or D8) that resets the SmartCube gyroscope orientation.',
						'Выбирает жест в режиме ожидания (например, U4 или D8), который сбрасывает ориентацию гироскопа смарткуба.',
						'Selecciona el gesto en reposo (p. ej. U4 o D8) que reinicia la orientación del giroscopio del SmartCube.',
						'待機中にスマートキューブのジャイロ向きをリセットするジェスチャー（例：U4やD8）を選択します。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiStateReset',
					L('Cube-state-reset gesture', 'Жест сброса состояния куба', 'Gesto de reinicio de estado', '状態リセット ジェスチャー'),
					L(
						'Selects the idle cube gesture (e.g. D4 or D8) that marks the SmartCube state as solved.',
						'Выбирает жест в режиме ожидания (например, D4 или D8), который сбрасывает состояние смарткуба как собранного.',
						'Selecciona el gesto en reposo (p. ej. D4 o D8) que restablece el SmartCube como resuelto.',
						'待機中にスマートキューブを完成状態としてリセットするジェスチャー（例：D4やD8）を選択します。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiStackmatSim',
					L('Stackmat simulation (gyroscope)', 'Симуляция стакмата (гироскоп)', 'Simulación Stackmat (giroscopio)', 'スタックマット擬似モード（ジャイロ）'),
					L(
						'Simulates a Stackmat timer via the SmartCube gyroscope (Never / Only start / Only end / Always): on start, waits for the cube to rest on the table (green timer; turning before table = DNF) and starts on lift; on finish, stops when placed on the table solved (or +2 when 1 HTM away, if +2 penalties are enabled).',
						'Имитирует стакмат через гироскоп смарткуба (Никогда / Только старт / Только стоп / Всегда): на старте ждёт постановки на стол (зелёный таймер; ход до стола = DNF) и стартует при подъёме; на финише останавливает таймер при постановке собранного куба (или +2 за 1 ход HTM, если включены штрафы +2).',
						'Simula un Stackmat mediante el giroscopio del SmartCube (Nunca / Solo inicio / Solo fin / Siempre): al iniciar espera a apoyar el cubo en la mesa (temporizador verde; girar antes = DNF) y arranca al levantarlo; al terminar detiene al apoyarlo resuelto (o +2 a 1 giro HTM si +2 está activado).',
						'スマートキューブのジャイロでスタックマットを擬似再現します（しない / スタートのみ / ストップのみ / 常に）：開始時は机に置くと緑色になり持ち上げでスタート（置く前に回すとDNF）、終了時は完成させて机に置くと停止します（+2有効時は1 HTM手前でも+2で停止）。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiStackmatPlus2',
					L('Stackmat simulation +2', 'Штрафы +2 в симуляции стакмата', 'Penalización +2 en simulación Stackmat', 'スタックマット擬似モード +2判定'),
					L(
						'When enabled, placing the cube on the table 1 outer face turn (1 HTM) away from solved stops the timer with a +2 penalty. Disable to stop only when fully solved.',
						'Если включено, постановка куба на стол за 1 ход внешней грани (1 HTM) от собранного останавливает таймер со штрафом +2. Отключите, чтобы остановка срабатывала только на полностью собранном кубе.',
						'Si está activado, apoyar el cubo a 1 giro de cara exterior (1 HTM) de resuelto detiene el temporizador con +2. Desactívalo para detener solo al estar completamente resuelto.',
						'有効にすると、完成まで外層1手（1 HTM）の状態でも机に置いた際に+2ペナルティでタイマーを停止します。無効にすると完全完成時のみ停止します。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiStackmatStartMs',
					L('Stackmat start time (ms)', 'Время старта стакмата (мс)', 'Tiempo de inicio Stackmat (ms)', 'スタックマット開始待機 (ms)'),
					L(
						'Milliseconds the cube must remain motionless on the table to arm the timer (green LCD) before lift-off. Default 420 ms.',
						'Сколько миллисекунд куб должен неподвижно лежать на столе для готовности старта (зелёный таймер). По умолчанию 420 мс.',
						'Milisegundos que el cubo debe permanecer inmóvil sobre la mesa para armar el temporizador (verde) antes de levantarlo. Por defecto 420 ms.',
						'タイマーが準備完了（緑表示）になるまでキューブを机上に静止させる時間（ミリ秒）。初期値420ms。'
					)
				);
				CSTPP.registerOptionHelp(
					'giiStackmatStopMs',
					L('Stackmat stop time (ms)', 'Время остановки стакмата (мс)', 'Tiempo de parada Stackmat (ms)', 'スタックマット停止判定 (ms)'),
					L(
						'Milliseconds the solved cube must remain motionless on the table to stop the timer (time is stamped retroactively at touchdown). Default 160 ms.',
						'Сколько миллисекунд собранный куб должен неподвижно лежать на столе для остановки таймера (время фиксируется по моменту касания стола). По умолчанию 160 мс.',
						'Milisegundos que el cubo resuelto debe permanecer inmóvil en la mesa para detener el temporizador (el tiempo se marca al tocar la mesa). Por defecto 160 ms.',
						'完成したキューブを机に置いてから停止確定までの静止時間（タイムは着地瞬間に遡って記録）。初期値160ms。'
					)
				);
			}
			kernel.regProp(
				'vrc',
				'giiGyroMode',
				1,
				L('SmartCube gyroscope', 'Гироскоп смарткуба', 'Giroscopio SmartCube', 'スマートキューブ ジャイロ'),
				[
					'on',
					['on', 'off'],
					L(['On', 'Off'], ['Вкл', 'Выкл'], ['Activado', 'Desactivado'], ['オン', 'オフ'])
				],
				1
			);
			// Migrate legacy 'nobld' -> 'on'
			if (kernel.getProp && kernel.setProp && kernel.getProp('giiGyroMode') === 'nobld') {
				kernel.setProp('giiGyroMode', 'on');
			}
			kernel.regProp(
				'vrc',
				'giiGyroDriftComp',
				0,
				L('Gyro drift compensation', 'Компенсация дрейфа гироскопа', 'Compensación de deriva del giroscopio', 'ジャイロドリフト補正'),
				[false],
				1
			);
			kernel.regProp(
				'vrc',
				'giiIncInsp',
				0,
				L('Record inspection', 'Записывать инспекцию', 'Grabar inspección', 'インスペクションを記録'),
				[false],
				1
			);
			kernel.regProp(
				'vrc',
				'giiGyroReset',
				1,
				L('Gyro-reset gesture', 'Жест сброса гироскопа', 'Gesto de reinicio de giroscopio', 'ジャイロリセット ジェスチャー'),
				['U4', GESTURE_OPT_KEYS.slice(), gestureLabels.slice()],
				1
			);
			kernel.regProp(
				'vrc',
				'giiStateReset',
				1,
				L('Cube-state-reset gesture', 'Жест сброса состояния куба', 'Gesto de reinicio de estado', '状態リセット ジェスチャー'),
				['D4', GESTURE_OPT_KEYS.slice(), gestureLabels.slice()],
				1
			);
			kernel.regProp(
				'vrc',
				'giiStackmatSim',
				1,
				L('Stackmat simulation (gyroscope)', 'Симуляция стакмата (гироскоп)', 'Simulación Stackmat (giroscopio)', 'スタックマット擬似モード（ジャイロ）'),
				[
					'never',
					['never', 'start', 'end', 'always'],
					L(
						['Never', 'Only start', 'Only end', 'Always'],
						['Никогда', 'Только старт', 'Только стоп', 'Всегда'],
						['Nunca', 'Solo inicio', 'Solo fin', 'Siempre'],
						['しない', 'スタートのみ', 'ストップのみ', '常に']
					)
				],
				1
			);
			kernel.regProp(
				'vrc',
				'giiStackmatPlus2',
				0,
				L('Stackmat simulation +2', 'Штрафы +2 в симуляции стакмата', 'Penalización +2 en simulación Stackmat', 'スタックマット擬似モード +2判定'),
				[true],
				1
			);
			kernel.regProp(
				'vrc',
				'giiStackmatStartMs',
				2,
				L('Stackmat start time (ms)', 'Время старта стакмата (мс)', 'Tiempo de inicio Stackmat (ms)', 'スタックマット開始待機 (ms)'),
				[SM_ARM_MS, 100, 3000],
				1
			);
			kernel.regProp(
				'vrc',
				'giiStackmatStopMs',
				2,
				L('Stackmat stop time (ms)', 'Время остановки стакмата (мс)', 'Tiempo de parada Stackmat (ms)', 'スタックマット停止判定 (ms)'),
				[SM_STOP_MS, 50, 2000],
				1
			);
		}

		// Show/hide Stackmat sub-options dynamically whenever csTimer's Options dialog opens
		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppSmOptDlg', 'dialog', function (sig, val) {
				if (val === 'option') {
					syncStackmatSubOptionsVisibility();
					setTimeout(syncStackmatSubOptionsVisibility, 0);
				}
			});
		}

		// Persist recorded gyro orientations whenever csTimer saves a SmartCube solve
		if (typeof kernel !== 'undefined' && kernel.regListener) {
			kernel.regListener('cstppGyroOpt', 'property', function (sig, val) {
				syncGyroEnabledState();
				if (val && val[0] === 'giiGyroDriftComp' && !isGyroDriftCompEnabled() &&
					activeSmartScene && !activeSmartScene._disposed && activeSmartScene.resetDriftComp) {
					activeSmartScene.resetDriftComp();
				}
				if (val && val[0] === 'giiIncInsp' && !isIncludeInspectionEnabled()) {
					resetInspGyroRec();
				}
				if (val && val[0] === 'giiStackmatSim') {
					syncStackmatSubOptionsVisibility();
				}
				if (!isStackmatSimOptionOn() && smState !== 'idle') {
					resetStackmatSim();
				} else if (val && val[0] === 'giiStackmatPlus2' && !isStackmatPlus2Enabled() &&
					smState === 'solved_wait_table' && smStopKind === 'plus2') {
					clearStackmatStillTimer();
					smState = 'solving';
					smStopKind = 'ok';
					smAnchorQuat = null;
					smStillSince = 0;
				}
				if (val && (val[0] === 'input' || val[0] === 'giiVRC')) {
					setTimeout(function () { ensureSmart3DMounted(true); }, 60);
				}
			}, /^(?:giiGyroMode|giiGyroDriftComp|giiIncInsp|giiStackmatSim|giiStackmatPlus2|giiStackmatStartMs|giiStackmatStopMs|input|giiVRC|scrType)$/);
			kernel.regListener('cstppGyroScr', 'scramble', syncGyroEnabledState);
			kernel.regListener('cstppGyroScrX', 'scrambleX', syncGyroEnabledState);
			kernel.regListener('cstppGyroRec', 'time', function (sig, val) {
				if (!val || !val[4] || !val[4][0]) return;
				var log = lastCompletedGyroLog || finalizeSolveGyroLog();
				lastCompletedGyroLog = null;
				if (log && CSTPP.saveSolveGyro) {
					var scr = '';
					if (typeof stats !== 'undefined' && stats.getTimesStatsTable && stats.timesAt) {
						var tblG = stats.getTimesStatsTable();
						var len = tblG ? tblG.timesLen : 0;
						if (len > 0) {
							var lastRow = stats.timesAt(len - 1);
							if (lastRow && lastRow[4] && lastRow[4][0] === val[4][0] && lastRow[1]) {
								scr = lastRow[1];
							}
						}
					}
					if (!scr) scr = log.scramble || '';
					CSTPP.saveSolveGyro(scr, val[4][0], {
						v: 2, centerOri: log.centerOri || 0, initOri: log.initOri, endOri: log.endOri,
						inspMs: log.inspMs || 0, oris: log.oris, frames: log.frames
					});
				}
			});
			kernel.regListener('cstppGyroRecG', 'giirecons', function (sig, val) {
				if (!val || !val[1] || !val[1][0]) return;
				var log = lastCompletedGyroLog || finalizeSolveGyroLog();
				if (log) lastCompletedGyroLog = log;
				if (log && CSTPP.saveSolveGyro) {
					CSTPP.saveSolveGyro(val[0] || log.scramble || '', val[1][0], {
						v: 2, centerOri: log.centerOri || 0, initOri: log.initOri, endOri: log.endOri,
						inspMs: log.inspMs || 0, oris: log.oris, frames: log.frames
					});
				}
			});
			kernel.regListener('cstppGyroSt', 'timerStatus', function (sig, st) {
				if (st !== -1) recentMoves.length = 0;
				if (smInternalStatusChange) return;
				if (st === -1) {
					resetInspGyroRec();
					if (smState !== 'idle') {
						resetStackmatSim();
						resetSolveGyroRec();
					}
				} else if (st === -2 || st === -3) {
					resetSolveGyroRec();
					lastCompletedGyroLog = null;
					if (isGyroAllowedNow() && activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive()) {
						solveGyroRec.initOri = activeSmartScene.getDiscreteOri();
						solveGyroRec.scramble = (typeof tools !== 'undefined' && tools.getCurScramble && tools.getCurScramble()[1]) || '';
						solveGyroRec.hasGyro = true;
						startInspGyroRecIfEnabled(Date.now());
					} else {
						resetInspGyroRec();
					}
					if (isStackmatSimReady() && isStackmatStartEnabled()) {
						if (smState === 'idle') {
							clearStackmatStillTimer();
							smState = 'wait_table';
							smArmedQuat = null;
							smReadyWall = csNow();
							smSolveMoves = [];
							if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive && activeSmartScene.isGyroActive()) {
								smAnchorQuat = copyQuatObj(activeSmartScene.getDisplayQuatCopy());
								smStillSince = smReadyWall;
								scheduleStackmatStillTimer(getStackmatStartMs() + 20);
							} else {
								smAnchorQuat = null;
								smStillSince = 0;
							}
						}
						var targetCol = (smState === 'armed') ? 'g' : 'r';
						applyStackmatLcdColor(targetCol);
						setTimeout(function () {
							if (smState === 'wait_table') applyStackmatLcdColor('r');
							else if (smState === 'armed') applyStackmatLcdColor('g');
						}, 0);
					}
				}
			});
		}

		CSTPP.on('gyro', function (quat) {
			if (!isGyroAllowedNow()) {
				if (activeSmartScene && !activeSmartScene._disposed && activeSmartScene.isGyroActive()) {
					activeSmartScene.clearGyro();
				}
				return;
			}
			if (activeSmartScene && !activeSmartScene._disposed) {
				activeSmartScene.setGyroQuaternion(quat);
			} else if (quat) {
				onStackmatGyro(quat, csNow());
			}
		});
		CSTPP.on('deviceDisconnected', function () {
			recentMoves.length = 0;
			lastPhysicalMove = null;
			lastRawPacket = null;
			smLastGyroWall = 0;
			resetStackmatSim();
			resetInspGyroRec();
			resetSolveGyroRec();
			lastCompletedGyroLog = null;
			if (activeSmartScene && !activeSmartScene._disposed) activeSmartScene.clearGyro();
		});

		document.addEventListener('keydown', function (e) {
			if (!e || !e.shiftKey || e.ctrlKey || e.altKey || e.code !== 'KeyG') return;
			var tgt = e.target;
			if (tgt && (/^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName || '') || tgt.isContentEditable)) return;
			if (typeof kernel !== 'undefined' && typeof kernel.isDialogShown === 'function' && kernel.isDialogShown()) return;
			if (isGyroAllowedNow() && activeSmartScene && !activeSmartScene._disposed) {
				activeSmartScene.resetGyro();
			}
		});

		if (isSmart3DDesired() && timer.giiker && timer.giiker.setVRC) {
			ensureSmart3DMounted(true);
		}
		setTimeout(function () { ensureSmart3DMounted(false); }, 250);
		setTimeout(function () { ensureSmart3DMounted(false); }, 1000);
		if (typeof document !== 'undefined' && document.addEventListener) {
			document.addEventListener('visibilitychange', function () {
				if (document.visibilityState === 'visible') ensureSmart3DMounted(false);
			});
		}

		CSTPP.smartCube = {
			DEFAULT_PITCH: DEFAULT_PITCH,
			getActiveScene: function () { return activeSmartScene; },
			ensureMounted: ensureSmart3DMounted,
			createScene: function () { return new CstppCube3DScene(); },
			handlePhysicalSmartMove: handlePhysicalSmartMove,
			resetGyro: performGyroReset,
			resetState: performCubeSolvedReset,
			getPendingGyroLog: function (scrambleStr) {
				if (lastCompletedGyroLog && lastCompletedGyroLog.oris && lastCompletedGyroLog.oris.length > 0) {
					if (!scrambleStr || !lastCompletedGyroLog.scramble || String(scrambleStr).trim() === String(lastCompletedGyroLog.scramble).trim()) {
						return {
							v: 2,
							centerOri: lastCompletedGyroLog.centerOri || 0,
							initOri: lastCompletedGyroLog.initOri || 0,
							endOri: lastCompletedGyroLog.endOri || 0,
							inspMs: lastCompletedGyroLog.inspMs || 0,
							oris: lastCompletedGyroLog.oris,
							frames: lastCompletedGyroLog.frames || null
						};
					}
				}
				if (solveGyroRec.hasGyro && solveGyroRec.entries && solveGyroRec.entries.length > 0) {
					if (!scrambleStr || !solveGyroRec.scramble || String(scrambleStr).trim() === String(solveGyroRec.scramble).trim()) {
						var pairs = [];
						for (var pi = 0; pi < solveGyroRec.entries.length; pi++) {
							var en = solveGyroRec.entries[pi];
							pairs.push([en.o0, en.o1 != null ? en.o1 : solveGyroRec.lastOri]);
						}
						return {
							v: 2,
							centerOri: solveGyroRec.centerOri || 0,
							initOri: solveGyroRec.initOri || 0,
							endOri: solveGyroRec.lastOri || 0,
							inspMs: solveGyroRec.inspMs || 0,
							oris: pairs,
							frames: solveGyroRec.frames ? solveGyroRec.frames.slice() : null
						};
					}
				}
				return null;
			},
			getSliceCoreRotation: getSliceCoreRotation,
			getWideCoreRotation: getWideCoreRotation,
			quatToOri: quatToOri,
			quatToOriHysteresis: quatToOriHysteresis,
			isGyroAllowedNow: isGyroAllowedNow,
			isGyroDriftCompEnabled: isGyroDriftCompEnabled,
			isIncludeInspectionEnabled: isIncludeInspectionEnabled,
			parseGestureSetting: parseGestureSetting,
			getGestureConfig: getGestureConfig,
			getGyroRecordSlot: getGyroRecordSlot,
			stackmatSim: {
				getState: function () { return smState; },
				getStopKind: function () { return smStopKind; },
				getMode: getStackmatSimMode,
				isEnabled: isStackmatSimReady,
				isPlus2Enabled: isStackmatPlus2Enabled,
				isFaceletPlus2: isStackmatFaceletPlus2,
				onGyroSample: onStackmatGyro,
				reset: resetStackmatSim
			}
		};
	}

	CSTPP.onReady(installSmartCubeOverride);
})();
