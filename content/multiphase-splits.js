"use strict";

/**
 * csTimer++ — Extended Multi-Phase Splits (ZZ, ZB & 3BLD)
 *
 * Extends csTimer's native Options -> Virtual & Bluetooth -> Multi-phase (`vrcMP`)
 * with zero-allocation, orientation-independent splits for both SmartCube & Virtual Cube:
 *   - ZZ (EOCross) ['zz']     : EOCross -> F2L-1 -> F2L-2 -> F2L-3 -> F2L-4 -> LL (6 phases, 12-axis CN)
 *   - ZZ (EOLine)  ['zzline'] : EOLine -> Block 1 -> Block 2 -> LL (4 phases, 12-axis CN)
 *   - ZB           ['cf3zb']  : Cross -> F2L-1 -> F2L-2 -> F2L-3 -> ZBF2L (ZBLS) -> ZBLL (6 phases, native)
 *   - 3BLD         ['3bld']   : Memo -> Edges -> Corners (3 phases: Memo auto-timed from ready to 1st move, Edges even/odd parity, Corners)
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	// 12 unique (D-face, F/B-axis) rotations covering all 24 color-neutral ZZ orientations
	// (every ZZ stage is symmetric under y2, so 12 orientations cover all 24 exactly).
	var ZZ_ROTS = [0, 1, 4, 5, 8, 9, 10, 11, 16, 17, 18, 19];
	// 6 unique rotations putting each of the 6 faces (D, U, L, B, R, F) on D.
	var BEGINNER_ROTS = [0, 4, 8, 9, 10, 11];

	var CUSTOM_STEP_NAMES = {
		zz: ['ll', 'f2l-4', 'f2l-3', 'f2l-2', 'f2l-1', 'eocross'],
		zzline: ['ll', 'block-2', 'block-1', 'eoline'],
		beginner: ['ll corners', 'll edges', 'second layer', 'first layer', 'white cross', 'daisy'],
		'3bld': ['corners', 'edges', 'memo']
	};

	// Live 3BLD Memo -> Edges -> Corners tracker
	var bldMemoStartWall = 0;
	var bldMemoMs = 0;
	var bldSolveActive = false;
	var bldScrambleParity = -1; // -1 = unknown/standalone, 0 = even, 1 = odd

	function resetBldTracker(clearMemoMs) {
		bldMemoStartWall = 0;
		bldSolveActive = false;
		bldScrambleParity = -1;
		if (clearMemoMs) bldMemoMs = 0;
	}

	// Reusable CubieCube scratch instances (zero GC churn per move)
	var _ccIn = null;
	var _ccTmp1 = null;
	var _ccTmp2 = null;

	function ensureScratch() {
		if (!_ccIn && typeof mathlib !== 'undefined' && mathlib.CubieCube) {
			_ccIn = new mathlib.CubieCube();
			_ccTmp1 = new mathlib.CubieCube();
			_ccTmp2 = new mathlib.CubieCube();
		}
		return !!_ccIn;
	}

	function loadCubie(faceletOrCubie) {
		if (!ensureScratch()) return null;
		if (faceletOrCubie instanceof mathlib.CubieCube) {
			_ccIn.init(faceletOrCubie.ca, faceletOrCubie.ea);
			return _ccIn;
		}
		if (typeof faceletOrCubie === 'string' && faceletOrCubie.length === 54) {
			if (_ccIn.fromFacelet(faceletOrCubie) === -1) return null;
			return _ccIn;
		}
		return null;
	}

	function isCubieSolved(cc) {
		for (var i = 0; i < 8; i++) if (cc.ca[i] !== i) return false;
		for (var j = 0; j < 12; j++) if (cc.ea[j] !== (j << 1)) return false;
		return true;
	}

	function isAllEdgesOriented(cc) {
		for (var i = 0; i < 12; i++) {
			if (cc.ea[i] & 1) return false;
		}
		return true;
	}

	/**
	 * Compute parity (0 = even, 1 = odd) of a permutation array of length n,
	 * extracting piece index via `shift` / `mask`.
	 */
	function permParity(arr, n, shift, mask) {
		var parity = 0;
		for (var i = 0; i < n; i++) {
			var ai = (arr[i] >> shift) & mask;
			for (var j = i + 1; j < n; j++) {
				if (ai > ((arr[j] >> shift) & mask)) parity ^= 1;
			}
		}
		return parity;
	}

	/**
	 * ZZ (EOCross) progress:
	 * 6: nothing, 5: EOCross, 4: F2L-1, 3: F2L-2, 2: F2L-3, 1: F2L-4 (ZZF2L), 0: solved
	 */
	function getZZProgress(faceletOrCubie) {
		var cc = loadCubie(faceletOrCubie);
		if (!cc) return 6;
		if (isCubieSolved(cc)) return 0;

		var CC = mathlib.CubieCube;
		var best = 6;
		for (var ri = 0; ri < ZZ_ROTS.length; ri++) {
			var r = ZZ_ROTS[ri];
			var c = cc;
			if (r !== 0) {
				var invR = CC.rotMulI[0][r];
				CC.CubeMult(CC.rotCube[r], cc, _ccTmp1);
				CC.CubeMult(_ccTmp1, CC.rotCube[invR], _ccTmp2);
				c = _ccTmp2;
			}
			// Check EO (all 12 edges oriented in this F/B axis)
			if (!isAllEdgesOriented(c)) continue;
			// Check all 4 D-cross edges: DR(4)=8, DF(5)=10, DL(6)=12, DB(7)=14
			if (c.ea[4] !== 8 || c.ea[5] !== 10 || c.ea[6] !== 12 || c.ea[7] !== 14) continue;

			// Count unsolved F2L pairs: FR(c4,e8), FL(c5,e9), BL(c6,e10), BR(c7,e11)
			var unsolved = 0;
			if (c.ca[4] !== 4 || c.ea[8] !== 16) unsolved++;
			if (c.ca[5] !== 5 || c.ea[9] !== 18) unsolved++;
			if (c.ca[6] !== 6 || c.ea[10] !== 20) unsolved++;
			if (c.ca[7] !== 7 || c.ea[11] !== 22) unsolved++;

			var prog = 1 + unsolved; // 5 (EOCross) .. 1 (full ZZF2L)
			if (prog < best) {
				best = prog;
				if (best === 1) return 1;
			}
		}
		return best;
	}

	/**
	 * ZZ (EOLine) progress:
	 * 4: nothing, 3: EOLine (EO + DF & DB), 2: Block 1 (LB or RB), 1: Block 2 (ZZF2L), 0: solved
	 */
	function getZZLineProgress(faceletOrCubie) {
		var cc = loadCubie(faceletOrCubie);
		if (!cc) return 4;
		if (isCubieSolved(cc)) return 0;

		var CC = mathlib.CubieCube;
		var best = 4;
		for (var ri = 0; ri < ZZ_ROTS.length; ri++) {
			var r = ZZ_ROTS[ri];
			var c = cc;
			if (r !== 0) {
				var invR = CC.rotMulI[0][r];
				CC.CubeMult(CC.rotCube[r], cc, _ccTmp1);
				CC.CubeMult(_ccTmp1, CC.rotCube[invR], _ccTmp2);
				c = _ccTmp2;
			}
			// Check EO + Line (DF=5 -> 10, DB=7 -> 14)
			if (!isAllEdgesOriented(c)) continue;
			if (c.ea[5] !== 10 || c.ea[7] !== 14) continue;

			// Left Block: DL(e6=12) + FL(c5=5, e9=18) + BL(c6=6, e10=20)
			var lb = (c.ea[6] === 12 && c.ca[5] === 5 && c.ea[9] === 18 && c.ca[6] === 6 && c.ea[10] === 20);
			// Right Block: DR(e4=8) + FR(c4=4, e8=16) + BR(c7=7, e11=22)
			var rb = (c.ea[4] === 8 && c.ca[4] === 4 && c.ea[8] === 16 && c.ca[7] === 7 && c.ea[11] === 22);

			var prog = 3 - (lb ? 1 : 0) - (rb ? 1 : 0); // 3 (EOLine), 2 (1 block), 1 (both blocks)
			if (prog < best) {
				best = prog;
				if (best === 1) return 1;
			}
		}
		return best;
	}

	/**
	 * Beginner's method progress (6 stages, 6-axis CN unless lockedRotIdx is given):
	 *   6: nothing
	 *   5: daisy (all 4 D-cross edges placed in U-layer slots 0..3 with D sticker facing U)
	 *   4: white cross (all 4 D-cross edges solved)
	 *   3: first layer (white cross + all 4 D corners solved)
	 *   2: second layer (first layer + all 4 E-layer edges solved)
	 *   1: ll edges (second layer + all 4 U-layer edges solved & aligned)
	 *   0: ll corners / solved
	 */
	function evalBeginnerProgressSingle(c) {
		var crossOk = (c.ea[4] === 8 && c.ea[5] === 10 && c.ea[6] === 12 && c.ea[7] === 14);
		if (!crossOk) {
			var daisyOk = true;
			for (var u = 0; u < 4; u++) {
				var ev = c.ea[u];
				if ((ev & 1) !== 0 || (ev >> 1) < 4 || (ev >> 1) > 7) {
					daisyOk = false;
					break;
				}
			}
			return daisyOk ? 5 : 6;
		}
		var flOk = (c.ca[4] === 4 && c.ca[5] === 5 && c.ca[6] === 6 && c.ca[7] === 7);
		if (!flOk) return 4;
		var slOk = (c.ea[8] === 16 && c.ea[9] === 18 && c.ea[10] === 20 && c.ea[11] === 22);
		if (!slOk) return 3;
		var lleOk = (c.ea[0] === 0 && c.ea[1] === 2 && c.ea[2] === 4 && c.ea[3] === 6);
		if (!lleOk) return 2;
		return 1;
	}

	function getBeginnerProgress(faceletOrCubie, lockedRotIdx) {
		var cc = loadCubie(faceletOrCubie);
		if (!cc) return 6;
		if (isCubieSolved(cc)) return 0;

		var CC = mathlib.CubieCube;
		if (typeof lockedRotIdx === 'number' && lockedRotIdx >= 0 && lockedRotIdx < 24) {
			var cLock = cc;
			if (lockedRotIdx !== 0) {
				var invL = CC.rotMulI[0][lockedRotIdx];
				CC.CubeMult(CC.rotCube[lockedRotIdx], cc, _ccTmp1);
				CC.CubeMult(_ccTmp1, CC.rotCube[invL], _ccTmp2);
				cLock = _ccTmp2;
			}
			return evalBeginnerProgressSingle(cLock);
		}

		var best = 6;
		for (var ri = 0; ri < BEGINNER_ROTS.length; ri++) {
			var r = BEGINNER_ROTS[ri];
			var c = cc;
			if (r !== 0) {
				var invR = CC.rotMulI[0][r];
				CC.CubeMult(CC.rotCube[r], cc, _ccTmp1);
				CC.CubeMult(_ccTmp1, CC.rotCube[invR], _ccTmp2);
				c = _ccTmp2;
			}
			var prog = evalBeginnerProgressSingle(c);
			if (prog < best) {
				best = prog;
				if (best === 1) return 1;
			}
		}
		return best;
	}

	/**
	 * 3BLD progress for 3 phases: 1) Memo -> 2) Edges -> 3) Corners
	 *   - Phase 1 (Memo): tracked from ready (-2/-3) until the 1st physical/virtual move;
	 *     at initialProgress (first move), returning <=2 immediately closes Memo (phase 3 -> 2).
	 *   - Phase 2 (Edges): returns 2 while edges are unsolved; drops to 1 when all 12 edges
	 *     are solved (even parity) OR 10 edges are solved + 2-edge parity swap (odd parity,
	 *     strictly guarding against 2-flipped edges in place and mid-alg quarter turns!).
	 *   - Phase 3 (Corners + Parity): returns 1 until the entire cube is solved -> 0.
	 */
	function get3BLDProgress(faceletOrCubie) {
		var cc = loadCubie(faceletOrCubie);
		if (!cc) return 2;

		var cUnsolved = 0;
		for (var i = 0; i < 8; i++) {
			if (cc.ca[i] !== i) cUnsolved++;
		}
		var eUnsolved = 0;
		for (var j = 0; j < 12; j++) {
			if (cc.ea[j] !== (j << 1)) eUnsolved++;
		}
		if (cUnsolved === 0 && eUnsolved === 0) return 0;

		var eParity = permParity(cc.ea, 12, 1, 15);
		if (bldSolveActive && bldScrambleParity === -1) {
			bldScrambleParity = eParity;
		}

		// On even-parity scrambles, edges are ONLY done when all 12 edges are 100% solved (no false 2-swap!).
		// On odd-parity scrambles (or standalone check), 10 solved edges + 2-edge swap (odd perm) marks Edges done.
		var allowOddSwap = (bldScrambleParity !== 0);
		var edgesDone = (eUnsolved === 0) || (allowOddSwap && eUnsolved === 2 && eParity === 1);

		return edgesDone ? 1 : 2;
	}

	function installMultiphaseSplits() {
		if (CSTPP._multiphaseInstalled || typeof cubeutil === 'undefined') return;
		CSTPP._multiphaseInstalled = true;

		// 1) Wrap cubeutil.getProgress
		if (typeof cubeutil.getProgress === 'function') {
			var origGetProgress = cubeutil.getProgress;
			cubeutil.getProgress = function (facelet, method) {
				if (method === 'zz') return getZZProgress(facelet);
				if (method === 'zzline') return getZZLineProgress(facelet);
				if (method === 'beginner') return getBeginnerProgress(facelet);
				if (method === '3bld') return get3BLDProgress(facelet);
				return origGetProgress.apply(this, arguments);
			};
		}

		// 2) Wrap cubeutil.getStepNames
		if (typeof cubeutil.getStepNames === 'function') {
			var origGetStepNames = cubeutil.getStepNames;
			cubeutil.getStepNames = function (method) {
				if (method in CUSTOM_STEP_NAMES) return CUSTOM_STEP_NAMES[method].slice();
				return origGetStepNames.apply(this, arguments);
			};
		}

		// 3) Wrap cubeutil.getStepCount (cubeutil's internal closure uses private getStepNames)
		if (typeof cubeutil.getStepCount === 'function') {
			var origGetStepCount = cubeutil.getStepCount;
			cubeutil.getStepCount = function (method) {
				if (method in CUSTOM_STEP_NAMES) return CUSTOM_STEP_NAMES[method].length;
				return origGetStepCount.apply(this, arguments);
			};
		}

		// 4) Wrap cubeutil.getPrettyReconstruction for custom methods
		if (typeof cubeutil.getPrettyReconstruction === 'function') {
			var origGetPretty = cubeutil.getPrettyReconstruction;
			cubeutil.getPrettyReconstruction = function (rawMoves, method) {
				if (method in CUSTOM_STEP_NAMES && typeof cubeutil.getPrettyMoves === 'function') {
					var prettyMoves = cubeutil.getPrettyMoves(rawMoves);
					var stepNames = CUSTOM_STEP_NAMES[method].slice().reverse();
					var prettySolve = '';
					var totalMoves = 0;
					for (var i = 0; i < prettyMoves.length; i++) {
						totalMoves += prettyMoves[i][1];
						prettySolve += prettyMoves[i][0].replace(/ /g, '') +
							(stepNames[i] ? ' // ' + stepNames[i] + ' ' + prettyMoves[i][1] + ' move(s)' : '') + '\n';
					}
					return { prettySolve: prettySolve, totalMoves: totalMoves };
				}
				return origGetPretty.apply(this, arguments);
			};
		}

		// 5) Extend csTimer's native Options -> Virtual & Bluetooth -> Multi-phase (`vrcMP`) dropdown
		//    Removes CFFFFOP (cf4op) & CFFFFOOPP (cf4o2p2) and adds Beginner's, ZZ, ZB, and 3BLD!
		if (typeof kernel !== 'undefined' && typeof kernel.regProp === 'function') {
			var L = CSTPP.L || function (en) { return en; };
			var rawBaseLabels = (typeof PROPERTY_VRCMPS === 'string' && PROPERTY_VRCMPS)
				? PROPERTY_VRCMPS.split('|')
				: ['None', 'CFOP', 'CF+OP', 'CFFFFOP', 'CFFFFOOPP', 'Roux'];
			var lblNone = rawBaseLabels[0] || L('None', 'Ничего', 'Ninguno', 'なし');
			var lblCfop = rawBaseLabels[1] || 'CFOP';
			var lblFp = rawBaseLabels[2] || 'CF+OP';
			var lblRoux = rawBaseLabels[5] || 'Roux';

			var extKeys = ['n', 'cfop', 'fp', 'roux', 'zz', 'zzline', 'cf3zb', 'beginner', '3bld'];
			var extLabels = [
				lblNone, lblCfop, lblFp, lblRoux,
				'ZZ (EOCross)', 'ZZ (EOLine)', 'ZB',
				L("Beginner's", 'Новичковый', 'Principiante', '初心者法'),
				'3BLD'
			];
			var mpDesc = (typeof PROPERTY_VRCMP === 'string' && PROPERTY_VRCMP) ? PROPERTY_VRCMP : 'Multi-phase';

			kernel.regProp('vrc', 'vrcMP', 1, mpDesc, ['n', extKeys, extLabels], 1);

			// Restore custom vanilla-safe mirrored vrcMP if present, and migrate removed cf4op/cf4o2p2 -> cfop
			if (typeof kernel.getProp === 'function' && typeof kernel.setProp === 'function') {
				var savedCustom = kernel.getProp('cstppVrcMP', '');
				if (savedCustom && (savedCustom === 'beginner' || savedCustom === 'zz' || savedCustom === 'zzline' || savedCustom === '3bld')) {
					kernel.setProp('vrcMP', savedCustom);
				} else {
					var curMp = kernel.getProp('vrcMP', 'n');
					if (curMp === 'cf4op' || curMp === 'cf4o2p2') {
						kernel.setProp('vrcMP', 'cfop');
					}
				}
			}
		}

		// 6) Track 3BLD Memo duration (from ready -2/-3 until 1st move) and inject into 3-phase splits [Total, EdgesEnd, MemoEnd]
		// Strictly active ONLY for SmartCube ('g') or Virtual Cube ('v') so Spacebar/Stackmat timers are never touched!
		function is3BldCubeModeActive() {
			if (typeof kernel === 'undefined' || !kernel.getProp) return false;
			if (kernel.getProp('vrcMP', 'n') !== '3bld') return false;
			var inp = kernel.getProp('input', 't');
			return inp === 'g' || inp === 'v';
		}

		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppBldMemoSt', 'timerStatus', function (sig, st) {
				if (!is3BldCubeModeActive()) {
					resetBldTracker(true);
					return;
				}
				if (st === -2 || st === -3) {
					bldMemoStartWall = Date.now();
					bldMemoMs = 0;
					bldSolveActive = false;
					bldScrambleParity = -1;
				} else if (st >= 1) {
					if (bldMemoStartWall > 0) {
						bldMemoMs = Math.max(0, Date.now() - bldMemoStartWall);
						bldMemoStartWall = 0;
					}
					bldSolveActive = true;
				} else if (st === -1) {
					// Keep bldMemoMs alive until pushSignal('time') consumes it right after status(-1)
					resetBldTracker(false);
				}
			});
			kernel.regListener('cstppBldMemoProp', 'property', function () {
				if (!is3BldCubeModeActive()) {
					resetBldTracker(true);
				}
			}, /^(?:vrcMP|input)$/);
		}

		if (typeof kernel !== 'undefined' && typeof kernel.pushSignal === 'function') {
			var origPushSignal = kernel.pushSignal;
			kernel.pushSignal = function (sig, val) {
				if (sig === 'time' && bldMemoMs > 0 && is3BldCubeModeActive()) {
					var timeArr = (Array.isArray(val) && typeof val[0] === 'string' && Array.isArray(val[2])) ? val[2] : null;
					if (timeArr && timeArr.length >= 2) {
						var memo = bldMemoMs;
						bldMemoMs = 0;
						resetBldTracker(false);
						// Never inflate a 0ms pre-table DNF with memo time
						if (!(timeArr[0] === -1 && timeArr[1] <= 0)) {
							for (var ti = 1; ti < timeArr.length; ti++) {
								if (typeof timeArr[ti] === 'number') {
									timeArr[ti] += memo;
								}
							}
							if (CSTPP.markInspAddedToTimeArr) CSTPP.markInspAddedToTimeArr(timeArr);
						}
						if (typeof timer !== 'undefined' && timer.lcd && typeof timer.lcd.fixDisplay === 'function') {
							try { timer.lcd.fixDisplay(false, true); } catch (e) {}
						}
					} else {
						bldMemoMs = 0;
					}
				}
				return origPushSignal.apply(this, arguments);
			};
		}

		CSTPP.on('cubeSolvedReset', function () { resetBldTracker(true); });
		CSTPP.on('deviceDisconnected', function () { resetBldTracker(true); });

		CSTPP.multiphase = {
			CUSTOM_STEP_NAMES: CUSTOM_STEP_NAMES,
			BEGINNER_ROTS: BEGINNER_ROTS,
			getZZProgress: getZZProgress,
			getZZLineProgress: getZZLineProgress,
			getBeginnerProgress: getBeginnerProgress,
			get3BLDProgress: get3BLDProgress,
			_setMemoMsForTest: function (ms) { bldMemoMs = ms; }
		};
	}

	CSTPP.onReady(installMultiphaseSplits);
})();
