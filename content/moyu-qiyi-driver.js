"use strict";

/**
 * csTimer++ — MoYu & QiYi SmartCube BLE Drivers (Gyroscope, 2x2/3x3, Battery & Reliability)
 *
 * Supported cubes:
 *  - MoYu Modern (WCU_MY3 / WCU_MY32 / WCU_MY33 / WCU_MY22 2x2 / ^S):
 *      WeiLong V10 AI, Super WeiLong AI, WeiLong AI 2024, RS3M AI, WeiLong V11 AI, WeiPo V5 AI (2x2)
 *      + Real-time Gyroscope (0xAB / 171) with auto-enable (0xAC / 172)
 *      + Serialized BLE writes, async battery resolution, and smart MAC fallback
 *  - MoYu Classic (MHC — MoYu AI 2020):
 *      + Real-time Gyroscope on 0x1004 (Float32 quaternion)
 *      + MoYu V1 framed battery & initial state queries (fixes vanilla csTimer missing return)
 *  - QiYi / X-Man Design (QY-QYSC / XMD-TornadoV4-i):
 *      QiYi Smart Cube (A / S) & X-Man Tornado V4 AI
 *      + Real-time Gyroscope (0xCC 0x10) with CRC16-Modbus verification
 *      + Fixed Tornado V4 AI / QY-QYSC-A MAC inference, 11-slot move history, opcode 0x04 sync,
 *        serialized ACK writes, and immediate battery reporting on connect
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	function installMoyuQiyiDrivers() {
		if (typeof GiikerCube === 'undefined' || !GiikerCube.regCubeModel || CSTPP._moyuQiyiInstalled) {
			return;
		}
		CSTPP._moyuQiyiInstalled = true;

		function log() {
			if (typeof giikerutil !== 'undefined' && giikerutil.log) {
				giikerutil.log.apply(giikerutil, arguments);
			}
		}

		// Shared zero-alloc quaternion emitter: GAN native (+X=R, +Y=B, +Z=U) -> Three.js (+X=R, +Y=U, +Z=F)
		var gyroOut = { x: 0, y: 0, z: 0, w: 1 };
		function emitNativeGyro(gx, gy, gz, gw) {
			var tx = gx;
			var ty = gz;
			var tz = -gy;
			var tw = gw;
			var norm = Math.sqrt(tx * tx + ty * ty + tz * tz + tw * tw);
			if (!isFinite(norm) || norm < 1e-4) return false;
			var inv = 1 / norm;
			gyroOut.x = tx * inv;
			gyroOut.y = ty * inv;
			gyroOut.z = tz * inv;
			gyroOut.w = tw * inv;
			CSTPP.emitGyro(gyroOut);
			return true;
		}

		function readInt32LE(bytes, off) {
			return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24));
		}

		function readInt16BE(bytes, off) {
			var v = (bytes[off] << 8) | bytes[off + 1];
			return v >= 0x8000 ? v - 0x10000 : v;
		}

		function readUint32BE(bytes, off) {
			return ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
		}

		function bytesToBits(bytes) {
			var parts = new Array(bytes.length);
			for (var i = 0; i < bytes.length; i++) {
				parts[i] = ((bytes[i] & 0xFF) + 256).toString(2).slice(1);
			}
			return parts.join('');
		}

		// =====================================================================
		// 2x2 Facelets -> 54-char csTimer CubieCube helper (for MoYu WCU_MY22)
		// =====================================================================
		var C_FACELET = [
			[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
			[29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]
		];
		var FACES_URFDLB = 'URFDLB';
		var CORNER_2X2_SLOT = [0, -1, 1, -1, -1, -1, 2, -1, 3];

		function parse2x2FaceletsToCubie(facelets24) {
			if (!facelets24 || facelets24.length !== 24 || /[^URFDLB]/.test(facelets24)) return null;
			var counts = [0, 0, 0, 0, 0, 0];
			for (var ci = 0; ci < 24; ci++) {
				var fi = FACES_URFDLB.indexOf(facelets24.charAt(ci));
				if (fi < 0) return null;
				counts[fi]++;
			}
			for (var cf = 0; cf < 6; cf++) {
				if (counts[cf] !== 4) return null;
			}
			var cc = new mathlib.CubieCube();
			var used = 0;
			var twist = 0;
			for (var pos = 0; pos < 8; pos++) {
				var c0 = facelets24.charAt(Math.floor(C_FACELET[pos][0] / 9) * 4 + CORNER_2X2_SLOT[C_FACELET[pos][0] % 9]);
				var c1 = facelets24.charAt(Math.floor(C_FACELET[pos][1] / 9) * 4 + CORNER_2X2_SLOT[C_FACELET[pos][1] % 9]);
				var c2 = facelets24.charAt(Math.floor(C_FACELET[pos][2] / 9) * 4 + CORNER_2X2_SLOT[C_FACELET[pos][2] % 9]);
				var cols = [c0, c1, c2];
				var ori = -1;
				for (var o = 0; o < 3; o++) {
					if (cols[o] === 'U' || cols[o] === 'D') { ori = o; break; }
				}
				if (ori < 0) return null;
				var piece = -1;
				for (var p = 0; p < 8; p++) {
					var match = true;
					for (var n = 0; n < 3; n++) {
						if (FACES_URFDLB.charAt(Math.floor(C_FACELET[p][n] / 9)) !== cols[(ori + n) % 3]) {
							match = false;
							break;
						}
					}
					if (match) { piece = p; break; }
				}
				if (piece < 0 || (used & (1 << piece))) return null;
				used |= (1 << piece);
				cc.ca[pos] = piece | (ori << 3);
				twist += ori;
			}
			return (twist % 3 === 0) ? cc : null;
		}

		// =====================================================================
		// 1. MoYu Modern Driver (WCU_MY3 / WCU_MY32 / WCU_MY33 / WCU_MY22 / ^S)
		// =====================================================================
		var moyu32Api = (function () {
			var _gatt = null;
			var _service = null;
			var _chrct_read = null;
			var _chrct_write = null;
			var deviceName = null;
			var deviceMac = null;
			var cubeSize = 3;
			var prevMoves = [];
			var timeOffs = [];
			var prevCubie = new mathlib.CubieCube();
			var curCubie = new mathlib.CubieCube();
			var latestFacelet = mathlib.SOLVED_FACELET;
			var deviceTime = 0;
			var deviceTimeOffset = 0;
			var moveCnt = -1;
			var prevMoveCnt = -1;
			var stateMoveCnt = -1;
			var batteryLevel = 0;
			var lastBatReqTs = 0;
			var pendingBatResolvers = [];
			var initBatRetryTimer = null;
			var writeChain = Promise.resolve();
			var gyroSupported = false;
			var decoder = null;

			var SERVICE_UUID = '0783b03e-7735-b5a0-1760-a305d2795cb0';
			var CHRT_UUID_READ = '0783b03e-7735-b5a0-1760-a305d2795cb1';
			var CHRT_UUID_WRITE = '0783b03e-7735-b5a0-1760-a305d2795cb2';
			var ENABLE_GYRO_REQ = [172, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
			var GYRO_SCALE = 1073741824; // 2^30

			var KEYS = [
				'NoJgjANGYJwQrADgjEUAMBmKAWCP4JNIRswt81Yp5DztE1EB2AXSA',
				'NoRg7ANAzArNAc1IigFgqgTB9MCcE8cAbBCJpKgeaSAAxTSPxgC6QA'
			];

			function skipCic0000() {
				var brands = (typeof navigator !== 'undefined' && navigator.userAgentData && navigator.userAgentData.brands) || null;
				if (!brands) return false;
				for (var i = 0; i < brands.length; i++) {
					var b = brands[i];
					if ((b.brand === 'Google Chrome' || b.brand === 'Chromium') && parseInt(b.version, 10) < 130) {
						return true;
					}
				}
				return false;
			}

			var MOYU32_CIC_LIST = mathlib.valuedArray(255, function (i) { return (i + 1) << 8; });
			if (!skipCic0000()) MOYU32_CIC_LIST.unshift(0x0000);

			function inferDefaultMac(name) {
				if (!name) return null;
				var t = String(name).trim();
				var m32 = /^WCU_MY32_([0-9A-Fa-f]{4})$/.exec(t);
				if (m32) return 'CF:30:16:00:' + m32[1].slice(0, 2).toUpperCase() + ':' + m32[1].slice(2, 4).toUpperCase();
				var m33 = /^WCU_MY33_([0-9A-Fa-f]{4})$/.exec(t);
				if (m33) return 'CF:30:16:02:' + m33[1].slice(0, 2).toUpperCase() + ':' + m33[1].slice(2, 4).toUpperCase();
				var m22 = /^WCU_MY22_([0-9A-Fa-f]{4})$/.exec(t);
				if (m22) return 'CF:30:16:01:' + m22[1].slice(0, 2).toUpperCase() + ':' + m22[1].slice(2, 4).toUpperCase();
				return null;
			}

			function initDecoder(mac) {
				var value = [];
				for (var i = 0; i < 6; i++) {
					value.push(parseInt(mac.slice(i * 3, i * 3 + 2), 16));
				}
				var key = JSON.parse(LZString.decompressFromEncodedURIComponent(KEYS[0]));
				var iv = JSON.parse(LZString.decompressFromEncodedURIComponent(KEYS[1]));
				for (var j = 0; j < 6; j++) {
					key[j] = (key[j] + value[5 - j]) % 255;
					iv[j] = (iv[j] + value[5 - j]) % 255;
				}
				decoder = GiikerCube.createAesCbcCodec(key, iv);
			}

			function decode(value) {
				return decoder == null ? GiikerCube.dataViewToBytes(value) : decoder.decode(value);
			}

			function encode(ret) {
				return decoder == null ? ret : decoder.encode(ret);
			}

			function sendRequest(req) {
				if (!_chrct_write) return Promise.resolve();
				var payload = new Uint8Array(encode(req.slice())).buffer;
				var job = writeChain.then(function () {
					if (!_chrct_write || !_gatt) return;
					return _chrct_write.writeValue(payload);
				}, function () {
					if (!_chrct_write || !_gatt) return;
					return _chrct_write.writeValue(payload);
				});
				writeChain = job.catch($.noop);
				return job;
			}

			function sendSimpleRequest(opcode) {
				var req = mathlib.valuedArray(20, 0);
				req[0] = opcode;
				return sendRequest(req);
			}

			function resolveBatteryLevel(lvl) {
				if (typeof lvl === 'number' && isFinite(lvl) && lvl > 0 && lvl <= 100) {
					batteryLevel = Math.round(lvl);
				}
				if (pendingBatResolvers.length > 0) {
					var list = pendingBatResolvers.splice(0, pendingBatResolvers.length);
					for (var i = 0; i < list.length; i++) {
						try { list[i]([batteryLevel, deviceName]); } catch (e) {}
					}
				}
				if (batteryLevel > 0) {
					giikerutil.updateBattery([batteryLevel, deviceName]);
				}
			}

			function scheduleInitBatteryRetry() {
				if (initBatRetryTimer) clearTimeout(initBatRetryTimer);
				initBatRetryTimer = setTimeout(function () {
					initBatRetryTimer = null;
					if (_gatt && batteryLevel <= 0) {
						lastBatReqTs = Date.now();
						sendSimpleRequest(164).catch($.noop);
					}
				}, 500);
			}

			function extractMacFromDataView(dv) {
				if (!dv || dv.byteLength < 6) return null;
				var skipCid = dv.byteLength >= 8 ? 2 : 0;
				if (dv.byteLength < skipCid + 6) return null;
				var mac = [];
				for (var i = 0; i < 6; i++) {
					mac.push((dv.getUint8(skipCid + 5 - i) + 0x100).toString(16).slice(1));
				}
				return mac.join(':');
			}

			function extractMacFromMfData(mfData) {
				if (!mfData) return null;
				if (mfData instanceof DataView) {
					return extractMacFromDataView(mfData);
				}
				for (var idx = 0; idx < MOYU32_CIC_LIST.length; idx++) {
					var id = MOYU32_CIC_LIST[idx];
					if (mfData.has && mfData.has(id)) {
						var mac = extractMacFromDataView(mfData.get(id));
						if (mac) return mac;
					}
				}
				if (typeof mfData.forEach === 'function') {
					var found = null;
					mfData.forEach(function (dv) {
						if (!found) found = extractMacFromDataView(dv);
					});
					return found;
				}
				return null;
			}

			function initMac(forcePrompt, isWrongKey) {
				var defaultMac = inferDefaultMac(deviceName);
				deviceMac = giikerutil.reqMacAddr(forcePrompt, isWrongKey, deviceMac, defaultMac);
				if (!deviceMac) {
					decoder = null;
					return;
				}
				initDecoder(deviceMac);
			}

			function init(device) {
				clear();
				deviceName = (device.name || 'WCU_MY3').trim();
				cubeSize = /^WCU_MY22_/i.test(deviceName) ? 2 : 3;
				log('[moyu32-pp] init', deviceName, 'size=' + cubeSize);
				return GiikerCube.waitForAdvs().then(function (mfData) {
					var mac = extractMacFromMfData(mfData);
					return mac ? Promise.resolve(mac) : Promise.reject(-3);
				}).then(function (mac) {
					deviceMac = mac;
				}, function () {}).then(function () {
					return device.gatt.connect();
				}).then(function (gatt) {
					_gatt = gatt;
					return gatt.getPrimaryService(SERVICE_UUID);
				}).then(function (service) {
					_service = service;
					return _service.getCharacteristics();
				}).then(function (chrcts) {
					_chrct_read = GiikerCube.findUUID(chrcts, CHRT_UUID_READ);
					_chrct_write = GiikerCube.findUUID(chrcts, CHRT_UUID_WRITE);
					if (!_chrct_read) {
						return Promise.reject('[moyu32-pp] Cannot find required read characteristic');
					}
					_chrct_read.addEventListener('characteristicvaluechanged', onStateChanged);
					return _chrct_read.startNotifications();
				}).then(function () {
					initMac(true);
					return sendSimpleRequest(161);
				}).then(function () {
					return sendSimpleRequest(163);
				}).then(function () {
					lastBatReqTs = Date.now();
					return sendSimpleRequest(164);
				}).then(function () {
					// Enable real-time gyroscope notifications (0xAC -> cube streams 0xAB if equipped)
					return sendRequest(ENABLE_GYRO_REQ);
				}).then(function () {
					return sendSimpleRequest(163);
				}).then(scheduleInitBatteryRetry);
			}

			function onStateChanged(event) {
				if (decoder != null) parseData(event.target.value);
			}

			function parseFaceletBits(faceletBits, size) {
				var state = [];
				var faces = [2, 5, 0, 3, 4, 1]; // URFDLB from MoYu FBUDLR order
				var perFace = size === 2 ? 4 : 8;
				var faceBits = perFace * 3;
				for (var i = 0; i < 6; i++) {
					var face = faceletBits.slice(faces[i] * faceBits, (faces[i] + 1) * faceBits);
					for (var j = 0; j < perFace; j++) {
						state.push('FBUDLR'.charAt(parseInt(face.slice(j * 3, j * 3 + 3), 2)));
						if (size === 3 && j === 3) {
							state.push('FBUDLR'.charAt(faces[i]));
						}
					}
				}
				return state.join('');
			}

			function initCubeState() {
				var locTime = $.now();
				var puz = cubeSize === 2 ? '222' : '333';
				GiikerCube.callback(latestFacelet, [], [null, locTime], deviceName, puz);
				prevMoveCnt = moveCnt;
				stateMoveCnt = moveCnt;
				if (latestFacelet != kernel.getProp('giiSolved', mathlib.SOLVED_FACELET)) {
					var rst = kernel.getProp('giiRST');
					if (rst == 'a' || (rst == 'p' && confirm(typeof CONFIRM_GIIRST !== 'undefined' ? CONFIRM_GIIRST : 'Mark cube as solved?'))) {
						giikerutil.markSolved();
					}
				}
			}

			function parseData(value, isPlainBytes) {
				var bytes = isPlainBytes ? value : decode(value);
				if (!bytes || bytes.length < 2) return;
				var msgType = bytes[0] & 0xFF;

				// Hot-path: Gyroscope quaternion (0xAB = 171) — zero bit-string conversion!
				if (msgType === 171 && bytes.length >= 17) {
					var gw = readInt32LE(bytes, 1) / GYRO_SCALE;
					var gx = readInt32LE(bytes, 5) / GYRO_SCALE;
					var gy = readInt32LE(bytes, 9) / GYRO_SCALE;
					var gz = readInt32LE(bytes, 13) / GYRO_SCALE;
					if (emitNativeGyro(gx, gy, gz, gw)) {
						gyroSupported = true;
					}
					return;
				}

				// Fast-path: Battery level (0xA4 = 164)
				if (msgType === 164) {
					resolveBatteryLevel(bytes[1] & 0xFF);
					return;
				}

				var locTime = $.now();
				var bits = bytesToBits(bytes);

				if (msgType === 163) { // Facelet state
					var stateEnd = cubeSize === 2 ? 80 : 152;
					if (bits.length < stateEnd + 8) return;
					var seq = parseInt(bits.slice(stateEnd, stateEnd + 8), 2);
					if (prevMoveCnt !== -1 && cubeSize === 3) return;
					var rawFl = parseFaceletBits(bits.slice(8, stateEnd), cubeSize);
					if (cubeSize === 2) {
						var cc2 = parse2x2FaceletsToCubie(rawFl);
						if (!cc2) return;
						prevCubie = cc2;
						latestFacelet = cc2.toFaceCube();
					} else {
						prevCubie.fromFacelet(rawFl);
						latestFacelet = rawFl;
					}
					moveCnt = seq;
					stateMoveCnt = seq;
					if (prevMoveCnt === -1) {
						initCubeState();
					}
				} else if (msgType === 165) { // Moves
					if (bits.length < 160) return;
					var count = cubeSize === 2 ? 6 : 5;
					var codeWidth = cubeSize === 2 ? 3 : 5;
					var counterOff = 8 + count * 16;
					var codesOff = counterOff + 8;
					moveCnt = parseInt(bits.slice(counterOff, counterOff + 8), 2);
					if (moveCnt === prevMoveCnt || prevMoveCnt === -1) return;

					var rawDelta = (moveCnt - prevMoveCnt) & 0xFF;
					if (cubeSize === 2 && rawDelta >= 128) return;

					var faceMap = cubeSize === 2 ? 'FUR' : 'FBUDLR';
					var maxCode = faceMap.length * 2;
					timeOffs = [];
					prevMoves = [];
					var invalidMove = false;
					for (var i = 0; i < count; i++) {
						var m = parseInt(bits.slice(codesOff + i * codeWidth, codesOff + (i + 1) * codeWidth), 2);
						timeOffs[i] = parseInt(bits.slice(8 + i * 16, 24 + i * 16), 2);
						if (m >= maxCode) {
							if (cubeSize === 3 || i < Math.min(rawDelta, count)) {
								invalidMove = true;
							}
							prevMoves[i] = 'U ';
						} else {
							prevMoves[i] = faceMap.charAt(m >> 1) + " '".charAt(m & 1);
						}
					}
					if (!invalidMove) {
						updateMoveTimes(locTime);
					}
				}
			}

			function updateMoveTimes(locTime) {
				var moveDiff = (moveCnt - prevMoveCnt) & 0xFF;
				prevMoveCnt = moveCnt;
				if (moveDiff > prevMoves.length) moveDiff = prevMoves.length;
				var calcTs = deviceTime + deviceTimeOffset;
				for (var i = moveDiff - 1; i >= 0; i--) calcTs += timeOffs[i];
				if (!deviceTime || Math.abs(locTime - calcTs) > 2000) {
					deviceTime += locTime - calcTs;
				}
				var puz = cubeSize === 2 ? '222' : '333';
				for (var j = moveDiff - 1; j >= 0; j--) {
					var m = 'URFDLB'.indexOf(prevMoves[j][0]) * 3 + " 2'".indexOf(prevMoves[j][1]);
					var serial = (moveCnt - j) & 0xFF;
					var stateDelta = (serial - stateMoveCnt) & 0xFF;
					var applyState = cubeSize === 3 || (stateDelta > 0 && stateDelta < 128);
					if (applyState) {
						mathlib.CubieCube.CubeMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
						var tmp = curCubie; curCubie = prevCubie; prevCubie = tmp;
						stateMoveCnt = serial;
					}
					deviceTime += timeOffs[j];
					GiikerCube.callback(prevCubie.toFaceCube(), prevMoves.slice(j), [deviceTime, j === 0 ? locTime : null], deviceName, puz);
				}
				deviceTimeOffset = locTime - deviceTime;
			}

			function getBatteryLevel() {
				if (!_gatt) return Promise.reject('Bluetooth Cube is not connected');
				var nowBat = Date.now();
				if (batteryLevel <= 0) {
					return new Promise(function (resolve) {
						var settled = false;
						var finish = function (res) {
							if (settled) return;
							settled = true;
							var idx = pendingBatResolvers.indexOf(finish);
							if (idx !== -1) pendingBatResolvers.splice(idx, 1);
							resolve(res || [batteryLevel, deviceName]);
						};
						pendingBatResolvers.push(finish);
						setTimeout(function () { finish([batteryLevel, deviceName]); }, 750);
						if (nowBat - lastBatReqTs > 500) {
							lastBatReqTs = nowBat;
							sendSimpleRequest(164).catch($.noop);
						}
					});
				}
				if (nowBat - lastBatReqTs > 15000) {
					lastBatReqTs = nowBat;
					sendSimpleRequest(164).catch($.noop);
				}
				return Promise.resolve([batteryLevel, deviceName]);
			}

			function clear() {
				var result = Promise.resolve();
				if (_chrct_read) {
					_chrct_read.removeEventListener('characteristicvaluechanged', onStateChanged);
					result = _chrct_read.stopNotifications().catch($.noop);
					_chrct_read = null;
				}
				_chrct_write = null;
				_service = null;
				_gatt = null;
				decoder = null;
				deviceName = null;
				deviceMac = null;
				cubeSize = 3;
				prevMoves = [];
				timeOffs = [];
				prevCubie = new mathlib.CubieCube();
				curCubie = new mathlib.CubieCube();
				latestFacelet = mathlib.SOLVED_FACELET;
				deviceTime = 0;
				deviceTimeOffset = 0;
				moveCnt = -1;
				prevMoveCnt = -1;
				stateMoveCnt = -1;
				if (initBatRetryTimer) { clearTimeout(initBatRetryTimer); initBatRetryTimer = null; }
				writeChain = Promise.resolve();
				pendingBatResolvers.length = 0;
				batteryLevel = 0;
				lastBatReqTs = 0;
				gyroSupported = false;
				CSTPP.emit('deviceDisconnected');
				return result;
			}

			GiikerCube.regCubeModel({
				prefix: ['WCU_MY3', 'WCU_MY22', 'WCU_', '^S'],
				init: init,
				opservs: [SERVICE_UUID],
				cics: MOYU32_CIC_LIST,
				getBatteryLevel: getBatteryLevel,
				isGyroSupported: function () { return gyroSupported; },
				clear: clear
			});

			return {
				parseData: function (bytes, nameOverride) {
					if (nameOverride) {
						deviceName = String(nameOverride).trim();
						cubeSize = /^WCU_MY22_/i.test(deviceName) ? 2 : 3;
					} else if (!deviceName) {
						deviceName = 'WCU_MY32_TEST';
					}
					parseData(bytes, Array.isArray(bytes) || bytes instanceof Uint8Array);
				},
				resetTestState: function () {
					clear();
				},
				inferDefaultMac: inferDefaultMac,
				isGyroSupported: function () { return gyroSupported; }
			};
		})();

		// =====================================================================
		// 2. MoYu Classic Driver (MHC — MoYu AI 2020 with Gyro & V1 Battery)
		// =====================================================================
		var moyuMhcApi = (function () {
			var _gatt = null;
			var _service = null;
			var _deviceName = null;
			var _chrct_write = null;
			var _chrct_read = null;
			var _chrct_turn = null;
			var _chrct_gyro = null;

			var UUID_SUFFIX = '-0000-1000-8000-00805f9b34fb';
			var SERVICE_UUID = '00001000' + UUID_SUFFIX;
			var CHRCT_UUID_WRITE = '00001001' + UUID_SUFFIX;
			var CHRCT_UUID_READ = '00001002' + UUID_SUFFIX;
			var CHRCT_UUID_TURN = '00001003' + UUID_SUFFIX;
			var CHRCT_UUID_GYRO = '00001004' + UUID_SUFFIX;

			var STICKER_ID_TO_COLOR = 'DLBRFU';
			var MOYU_CELL_TO_STD = [
				[27, 28, 29, 30, 31, 32, 33, 34, 35],
				[44, 43, 42, 41, 40, 39, 38, 37, 36],
				[53, 52, 51, 50, 49, 48, 47, 46, 45],
				[17, 16, 15, 14, 13, 12, 11, 10, 9],
				[26, 25, 24, 23, 22, 21, 20, 19, 18],
				[0, 1, 2, 3, 4, 5, 6, 7, 8]
			];

			var faceStatus = [0, 0, 0, 0, 0, 0];
			var curFacelet = mathlib.SOLVED_FACELET;
			var curCubie = new mathlib.CubieCube();
			var prevCubie = new mathlib.CubieCube();
			var prevMoves = [];
			var batteryLevel = 0;
			var gyroSupported = false;
			var writeChain = Promise.resolve();
			var v1Parts = [];
			var v1Waiters = [];
			var v1CmdId = 0;
			var v1SendSeq = -1;

			function v1SendCommand(command) {
				if (!_chrct_write || !_gatt) return Promise.reject('Not connected');
				v1CmdId = (v1CmdId + 1) % 8;
				var id = v1CmdId;
				var header = (command & 15) | (id << 5);
				var frame = new Uint8Array(20);
				v1SendSeq = (v1SendSeq + 1) & 0xFF;
				frame[0] = v1SendSeq;
				frame[1] = 0 | (1 << 4); // part 0 of 1
				frame[2] = header;

				return new Promise(function (resolve, reject) {
					var timer = setTimeout(function () {
						for (var i = 0; i < v1Waiters.length; i++) {
							if (v1Waiters[i].command === command && v1Waiters[i].id === id) {
								v1Waiters.splice(i, 1);
								break;
							}
						}
						reject('MoYu v1 timeout');
					}, 2500);
					v1Waiters.push({ command: command, id: id, resolve: resolve, reject: reject, timer: timer });

					var job = writeChain.then(function () {
						if (!_chrct_write || !_gatt) return;
						return _chrct_write.writeValue(frame.buffer);
					}, function () {
						if (!_chrct_write || !_gatt) return;
						return _chrct_write.writeValue(frame.buffer);
					});
					writeChain = job.catch($.noop);
					job.catch(function (err) {
						clearTimeout(timer);
						for (var k = 0; k < v1Waiters.length; k++) {
							if (v1Waiters[k].command === command && v1Waiters[k].id === id) {
								v1Waiters.splice(k, 1);
								break;
							}
						}
						reject(err);
					});
				});
			}

			function onReadEvent(event) {
				var dv = event && event.target ? event.target.value : event;
				if (!dv || dv.byteLength < 2) return;
				var index = dv.getUint8(1) & 15;
				var total = dv.getUint8(1) >> 4;
				var chunk = new Uint8Array(dv.buffer, dv.byteOffset + 2, Math.max(0, dv.byteLength - 2));
				v1Parts.push({ index: index, total: total, payload: chunk });
				if (total <= 0 || index !== total - 1) return;

				v1Parts.sort(function (a, b) { return a.index - b.index; });
				var totalLen = 0;
				for (var i = 0; i < v1Parts.length; i++) totalLen += v1Parts[i].payload.length;
				var merged = new Uint8Array(totalLen);
				var off = 0;
				for (var j = 0; j < v1Parts.length; j++) {
					merged.set(v1Parts[j].payload, off);
					off += v1Parts[j].payload.length;
				}
				v1Parts = [];
				if (merged.length < 1) return;

				var hdr = merged[0];
				var cmd = hdr & 15;
				var ok = ((hdr >> 4) & 1) === 1;
				var id = (hdr >> 5) & 7;
				var payload = new DataView(merged.buffer, 1, merged.length - 1);

				for (var w = 0; w < v1Waiters.length; w++) {
					if (v1Waiters[w].command === cmd && v1Waiters[w].id === id) {
						var waiter = v1Waiters.splice(w, 1)[0];
						clearTimeout(waiter.timer);
						if (ok) waiter.resolve(payload);
						else waiter.reject('MoYu v1 command failed');
						break;
					}
				}
			}

			function parseV1CubeState(dv) {
				if (!dv || dv.byteLength < 30) return false;
				var chars = new Array(54);
				for (var s = 0; s < 6; s++) {
					var rowMap = MOYU_CELL_TO_STD[s];
					for (var a = 0; a < 9; a++) {
						var b = dv.getUint8(Math.floor((9 * s + a) / 2));
						var id = (b >> ((9 * s + a) % 2 === 0 ? 0 : 4)) & 15;
						chars[rowMap[a]] = id < 6 ? STICKER_ID_TO_COLOR.charAt(id) : '?';
					}
				}
				var fl = chars.join('');
				if (fl.indexOf('?') !== -1) return false;
				var tmpC = new mathlib.CubieCube();
				if (tmpC.fromFacelet(fl) === -1) return false;
				prevCubie = tmpC;
				curFacelet = prevCubie.toFaceCube();
				for (var f = 0; f < 6; f++) {
					var ab = dv.getUint8(27 + Math.floor(f / 2));
					faceStatus[f] = ((ab >> (f % 2 === 0 ? 0 : 4)) & 15) % 9;
				}
				return true;
			}

			function onGyroEvent(event) {
				var dv = event && event.target ? event.target.value : event;
				if (!dv || dv.byteLength < 20) return;
				var fw = dv.getFloat32(4, true);
				var fx = dv.getFloat32(8, true);
				var fy = dv.getFloat32(12, true);
				var fz = dv.getFloat32(16, true);
				// MoYu MHC -> GAN native (fx, -fy, fz, fw) -> Three.js (fx, fz, fy, fw)
				if (emitNativeGyro(fx, -fy, fz, fw)) {
					gyroSupported = true;
				}
			}

			function onTurnEvent(event) {
				var value = event && event.target ? event.target.value : event;
				if (value) parseTurn(value);
			}

			function parseTurn(data) {
				var locTime = $.now();
				if (!data || data.byteLength < 1) return;
				var n_moves = data.getUint8(0);
				if (data.byteLength < 1 + n_moves * 6) return;
				for (var i = 0; i < n_moves; i++) {
					var offset = 1 + i * 6;
					var ts = (data.getUint8(offset + 1) << 24)
						| (data.getUint8(offset + 0) << 16)
						| (data.getUint8(offset + 3) << 8)
						| data.getUint8(offset + 2);
					ts = Math.round((ts >>> 0) / 65536 * 1000);
					var face = data.getUint8(offset + 4);
					if (face > 5) continue;
					var rawDir = data.getUint8(offset + 5);
					if (rawDir >= 128) rawDir -= 256;
					var dir = Math.round(rawDir / 36);
					var prevRot = faceStatus[face];
					var curRot = faceStatus[face] + dir;
					faceStatus[face] = ((curRot % 9) + 9) % 9;
					var axis = [3, 4, 5, 1, 2, 0][face];
					var pow = 0;
					if (prevRot >= 5 && curRot <= 4) {
						pow = 2;
					} else if (prevRot <= 4 && curRot >= 5) {
						pow = 0;
					} else {
						continue;
					}
					var m = axis * 3 + pow;
					mathlib.CubieCube.CubeMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
					curFacelet = curCubie.toFaceCube();
					prevMoves.unshift('URFDLB'.charAt(axis) + " 2'".charAt(pow));
					if (prevMoves.length > 8) prevMoves.length = 8;
					GiikerCube.callback(curFacelet, prevMoves, [ts, locTime], _deviceName, '333');
					var tmp = curCubie; curCubie = prevCubie; prevCubie = tmp;
				}
			}

			function pollBattery() {
				if (!_chrct_write || !_gatt) {
					return Promise.resolve([batteryLevel || 100, _deviceName]);
				}
				return v1SendCommand(3).then(function (dv) {
					if (dv && dv.byteLength >= 4) {
						var pct = dv.getUint16(2, true);
						if (pct > 0 && pct <= 100) {
							batteryLevel = Math.round(pct);
							giikerutil.updateBattery([batteryLevel, _deviceName]);
						}
					}
					return [batteryLevel || 100, _deviceName];
				}, function () {
					return [batteryLevel || 100, _deviceName];
				});
			}

			function init(device) {
				clear();
				_deviceName = (device.name || 'MHC').trim();
				log('[moyu-mhc-pp] init', _deviceName);
				return device.gatt.connect().then(function (gatt) {
					_gatt = gatt;
					return gatt.getPrimaryService(SERVICE_UUID);
				}).then(function (service) {
					_service = service;
					return _service.getCharacteristics();
				}).then(function (chrcts) {
					_chrct_write = GiikerCube.findUUID(chrcts, CHRCT_UUID_WRITE);
					_chrct_read = GiikerCube.findUUID(chrcts, CHRCT_UUID_READ);
					_chrct_turn = GiikerCube.findUUID(chrcts, CHRCT_UUID_TURN);
					_chrct_gyro = GiikerCube.findUUID(chrcts, CHRCT_UUID_GYRO);
				}).then(function () {
					var starts = [];
					if (_chrct_read) {
						_chrct_read.addEventListener('characteristicvaluechanged', onReadEvent);
						starts.push(_chrct_read.startNotifications().catch($.noop));
					}
					if (_chrct_turn) {
						_chrct_turn.addEventListener('characteristicvaluechanged', onTurnEvent);
						starts.push(_chrct_turn.startNotifications().catch($.noop));
					}
					if (_chrct_gyro) {
						_chrct_gyro.addEventListener('characteristicvaluechanged', onGyroEvent);
						starts.push(_chrct_gyro.startNotifications().catch($.noop));
					}
					return Promise.all(starts);
				}).then(function () {
					if (_chrct_write && _chrct_read) {
						pollBattery().catch($.noop);
						return v1SendCommand(10).then(function (dv) {
							parseV1CubeState(dv);
							GiikerCube.callback(curFacelet, [], [null, $.now()], _deviceName, '333');
						}, function () {
							GiikerCube.callback(curFacelet, [], [null, $.now()], _deviceName, '333');
						});
					}
					GiikerCube.callback(curFacelet, [], [null, $.now()], _deviceName, '333');
				});
			}

			function getBatteryLevel() {
				if (!_gatt) return Promise.reject('Bluetooth Cube is not connected');
				if (batteryLevel > 0) return Promise.resolve([batteryLevel, _deviceName]);
				return pollBattery();
			}

			function clear() {
				var result = Promise.resolve();
				if (_chrct_read || _chrct_turn || _chrct_gyro) {
					_chrct_read && _chrct_read.removeEventListener('characteristicvaluechanged', onReadEvent);
					_chrct_turn && _chrct_turn.removeEventListener('characteristicvaluechanged', onTurnEvent);
					_chrct_gyro && _chrct_gyro.removeEventListener('characteristicvaluechanged', onGyroEvent);
					result = Promise.all([
						_chrct_read && _chrct_read.stopNotifications().catch($.noop),
						_chrct_turn && _chrct_turn.stopNotifications().catch($.noop),
						_chrct_gyro && _chrct_gyro.stopNotifications().catch($.noop)
					]);
					_chrct_read = null;
					_chrct_turn = null;
					_chrct_gyro = null;
				}
				for (var i = 0; i < v1Waiters.length; i++) {
					clearTimeout(v1Waiters[i].timer);
				}
				v1Waiters = [];
				v1Parts = [];
				writeChain = Promise.resolve();
				_chrct_write = null;
				_service = null;
				_gatt = null;
				_deviceName = null;
				faceStatus = [0, 0, 0, 0, 0, 0];
				curFacelet = mathlib.SOLVED_FACELET;
				curCubie = new mathlib.CubieCube();
				prevCubie = new mathlib.CubieCube();
				prevMoves = [];
				batteryLevel = 0;
				gyroSupported = false;
				CSTPP.emit('deviceDisconnected');
				return result;
			}

			GiikerCube.regCubeModel({
				prefix: 'MHC',
				init: init,
				opservs: [SERVICE_UUID],
				getBatteryLevel: getBatteryLevel,
				isGyroSupported: function () { return gyroSupported; },
				clear: clear
			});

			return {
				parseGyro: onGyroEvent,
				parseTurn: function (dv, nameOverride) {
					if (nameOverride) _deviceName = nameOverride;
					else if (!_deviceName) _deviceName = 'MHC-TEST';
					parseTurn(dv);
				},
				getBatteryLevel: getBatteryLevel,
				isGyroSupported: function () { return gyroSupported; },
				resetTestState: clear
			};
		})();

		// =====================================================================
		// 3. QiYi / X-Man Design Driver (QY-QYSC / XMD-TornadoV4-i with Gyro)
		// =====================================================================
		var qiyiApi = (function () {
			var _gatt = null;
			var _service = null;
			var _deviceName = null;
			var _chrct_cube = null;
			var UUID_SUFFIX = '-0000-1000-8000-00805f9b34fb';
			var SERVICE_UUID = '0000fff0' + UUID_SUFFIX;
			var CHRCT_UUID_CUBE = '0000fff6' + UUID_SUFFIX;
			var QIYI_CIC_LIST = [0x0504];
			var KEYS = ['NoDg7ANAjGkEwBYCc0xQnADAVgkzGAzHNAGyRTanQi5QIFyHrjQMQgsC6QA'];

			var decoder = null;
			var deviceMac = null;
			var curCubie = new mathlib.CubieCube();
			var prevCubie = new mathlib.CubieCube();
			var prevMoves = [];
			var lastTs = 0;
			var batteryLevel = 0;
			var pendingBatResolvers = [];
			var writeChain = Promise.resolve();
			var gyroSupported = false;

			function getAes() {
				if (!decoder) {
					decoder = $.aes128(JSON.parse(LZString.decompressFromEncodedURIComponent(KEYS[0])));
				}
				return decoder;
			}

			function inferDefaultMac(name) {
				if (!name) return null;
				var t = String(name).trim();
				var xmd = /^XMD-TornadoV4-i-([0-9A-Fa-f]{4})$/.exec(t);
				if (xmd) return 'CC:A6:00:00:' + xmd[1].slice(0, 2).toUpperCase() + ':' + xmd[1].slice(2, 4).toUpperCase();
				var qyA = /^QY-QYSC-A-([0-9A-Fa-f]{4})$/.exec(t);
				if (qyA) return 'CC:A2:00:00:' + qyA[1].slice(0, 2).toUpperCase() + ':' + qyA[1].slice(2, 4).toUpperCase();
				var qyS = /^QY-QYSC-S-([0-9A-Fa-f]{4})$/.exec(t);
				if (qyS) return 'CC:A3:00:00:' + qyS[1].slice(0, 2).toUpperCase() + ':' + qyS[1].slice(2, 4).toUpperCase();
				var gen = /^(?:QY-QYSC|XMD-TornadoV4-i)-[^-]+-([0-9A-Fa-f]{4})$/.exec(t);
				if (gen) return 'CC:A3:00:00:' + gen[1].slice(0, 2).toUpperCase() + ':' + gen[1].slice(2, 4).toUpperCase();
				return null;
			}

			function initMac(forcePrompt, isWrongKey) {
				var defaultMac = inferDefaultMac(_deviceName);
				deviceMac = giikerutil.reqMacAddr(forcePrompt, isWrongKey, deviceMac, defaultMac);
			}

			function sendMessage(content) {
				if (!_chrct_cube || (typeof DEBUGBL !== 'undefined' && DEBUGBL)) {
					return (typeof DEBUGBL !== 'undefined' && DEBUGBL) ? Promise.resolve() : Promise.reject();
				}
				var msg = [0xfe, 4 + content.length];
				for (var i = 0; i < content.length; i++) msg.push(content[i]);
				var crc = GiikerCube.crc16modbus(msg);
				msg.push(crc & 0xff, (crc >> 8) & 0xff);
				var npad = (16 - (msg.length % 16)) % 16;
				for (var p = 0; p < npad; p++) msg.push(0);
				var encMsg = [];
				var aes = getAes();
				for (var b = 0; b < msg.length; b += 16) {
					var block = msg.slice(b, b + 16);
					aes.encrypt(block);
					for (var j = 0; j < 16; j++) encMsg[b + j] = block[j];
				}
				var payload = new Uint8Array(encMsg).buffer;
				var job = writeChain.then(function () {
					if (!_chrct_cube || !_gatt) return;
					return _chrct_cube.writeValue(payload);
				}, function () {
					if (!_chrct_cube || !_gatt) return;
					return _chrct_cube.writeValue(payload);
				});
				writeChain = job.catch($.noop);
				return job;
			}

			function sendHello(mac) {
				if (!mac) return Promise.reject('empty mac');
				var content = [0x00, 0x6b, 0x01, 0x00, 0x00, 0x22, 0x06, 0x00, 0x02, 0x08, 0x00];
				for (var i = 5; i >= 0; i--) {
					content.push(parseInt(mac.slice(i * 3, i * 3 + 2), 16));
				}
				return sendMessage(content);
			}

			function resolveBatteryLevel(lvl) {
				if (typeof lvl === 'number' && isFinite(lvl) && lvl > 0 && lvl <= 100) {
					var prev = batteryLevel;
					batteryLevel = Math.round(lvl);
					if (pendingBatResolvers.length > 0) {
						var list = pendingBatResolvers.splice(0, pendingBatResolvers.length);
						for (var i = 0; i < list.length; i++) {
							try { list[i]([batteryLevel, _deviceName]); } catch (e) {}
						}
					}
					if (batteryLevel !== prev || prev === 0) {
						giikerutil.updateBattery([batteryLevel, _deviceName]);
					}
				}
			}

			function getManufacturerDataBytes(mfData) {
				if (!mfData) return null;
				if (mfData instanceof DataView) {
					return new DataView(mfData.buffer.slice(2));
				}
				for (var i = 0; i < QIYI_CIC_LIST.length; i++) {
					var id = QIYI_CIC_LIST[i];
					if (mfData.has && mfData.has(id)) return mfData.get(id);
				}
				return null;
			}

			function init(device) {
				clear();
				_deviceName = (device.name || 'QY-QYSC').trim();
				log('[qiyi-pp] init', _deviceName);
				return GiikerCube.waitForAdvs().then(function (mfData) {
					var dv = getManufacturerDataBytes(mfData);
					if (dv && dv.byteLength >= 6) {
						var mac = [];
						for (var i = 5; i >= 0; i--) {
							mac.push((dv.getUint8(i) + 0x100).toString(16).slice(1));
						}
						return Promise.resolve(mac.join(':'));
					}
					return Promise.reject(-3);
				}).then(function (mac) {
					deviceMac = mac;
				}, function () {}).then(function () {
					return device.gatt.connect();
				}).then(function (gatt) {
					_gatt = gatt;
					return gatt.getPrimaryService(SERVICE_UUID);
				}).then(function (service) {
					_service = service;
					return _service.getCharacteristics();
				}).then(function (chrcts) {
					_chrct_cube = GiikerCube.findUUID(chrcts, CHRCT_UUID_CUBE);
					if (!_chrct_cube) {
						return Promise.reject('[qiyi-pp] Cannot find required characteristic');
					}
				}).then(function () {
					_chrct_cube.addEventListener('characteristicvaluechanged', onCubeEvent);
					return _chrct_cube.startNotifications();
				}).then(function () {
					initMac(true);
					return sendHello(deviceMac);
				});
			}

			function handleGyroPacket(msg) {
				if (!msg || msg.length < 16) return false;
				var expectedCrc = GiikerCube.crc16modbus(msg.slice(0, 14));
				var actualCrc = (msg[14] & 0xFF) | ((msg[15] & 0xFF) << 8);
				if (expectedCrc !== actualCrc) return false;

				var ax = readInt16BE(msg, 6) / 1000;
				var ay = readInt16BE(msg, 8) / 1000;
				var az = readInt16BE(msg, 10) / 1000;
				var aw = readInt16BE(msg, 12) / 1000;
				// XMD Tornado V4 AI -> GAN native (ax, -az, ay, aw) -> Three.js (ax, ay, az, aw)
				if (emitNativeGyro(ax, -az, ay, aw)) {
					gyroSupported = true;
					return true;
				}
				return false;
			}

			function parseDecryptedPacket(msg) {
				if (!msg || msg.length < 3) return;
				// Fast-path: X-Man Tornado V4 AI Gyroscope quaternion packet (0xCC 0x10)
				if (msg[0] === 0xCC && msg[1] === 0x10) {
					handleGyroPacket(msg);
					return;
				}
				var trimmed = msg.slice(0, msg[1]);
				if (trimmed.length < 3 || GiikerCube.crc16modbus(trimmed) !== 0) {
					return;
				}
				parseCubeData(trimmed);
			}

			function onCubeEvent(event) {
				var value = event.target.value;
				var encMsg = GiikerCube.dataViewToBytes(value);
				var aes = getAes();
				var msg = [];
				for (var i = 0; i < encMsg.length; i += 16) {
					var block = encMsg.slice(i, i + 16);
					aes.decrypt(block);
					for (var j = 0; j < 16; j++) msg[i + j] = block[j];
				}
				parseDecryptedPacket(msg);
			}

			function parseFacelet(faceMsg) {
				var ret = [];
				for (var i = 0; i < 54; i++) {
					ret.push('LRDUFB'.charAt((faceMsg[i >> 1] >> ((i % 2) << 2)) & 0xf));
				}
				return ret.join('');
			}

			function collectStateChangeMoves(msg, headerTs) {
				var out = [[msg[34], headerTs]];
				for (var i = 0; i < 11; i++) {
					var off = 36 + 5 * i;
					if (off + 5 > msg.length) break;
					var allFf = true;
					for (var j = 0; j < 5; j++) {
						if (msg[off + j] !== 0xff) { allFf = false; break; }
					}
					if (allFf) continue;
					var slotTs = readUint32BE(msg, off);
					out.push([msg[off + 4], slotTs]);
				}
				out.sort(function (a, b) { return a[1] - b[1]; });
				var dedup = [];
				var seen = {};
				for (var k = 0; k < out.length; k++) {
					var key = out[k][0] + ',' + out[k][1];
					if (!seen[key]) {
						seen[key] = 1;
						dedup.push(out[k]);
					}
				}
				return dedup;
			}

			function parseCubeData(msg) {
				var locTime = $.now();
				if (msg[0] !== 0xfe) return;
				var opcode = msg[2];
				var ts = readUint32BE(msg, 3);

				if (opcode === 0x2) { // cube hello
					if (_chrct_cube && _gatt) sendMessage(msg.slice(2, 7)).catch($.noop);
					var newFacelet = parseFacelet(msg.slice(7, 34));
					GiikerCube.callback(newFacelet, [], [Math.trunc(ts / 1.6), locTime], _deviceName, '333');
					prevCubie.fromFacelet(newFacelet);
					resolveBatteryLevel(msg[35]);
					if (newFacelet != kernel.getProp('giiSolved', mathlib.SOLVED_FACELET)) {
						var rst = kernel.getProp('giiRST');
						if (rst == 'a' || (rst == 'p' && confirm(typeof CONFIRM_GIIRST !== 'undefined' ? CONFIRM_GIIRST : 'Mark cube as solved?'))) {
							giikerutil.markSolved();
						}
					}
					lastTs = ts;
				} else if (opcode === 0x3) { // state change
					var needsAck = msg.length > 91 && msg[91] !== 0;
					if (needsAck && _chrct_cube && _gatt) {
						sendMessage(msg.slice(2, 7)).catch($.noop);
					}
					var candidates = collectStateChangeMoves(msg, ts);
					var newMoves = [];
					for (var c = 0; c < candidates.length; c++) {
						if (candidates[c][0] >= 1 && candidates[c][0] <= 12 && candidates[c][1] > lastTs) {
							newMoves.push(candidates[c]);
						}
					}
					var toCallback = [];
					var curFacelet = null;
					for (var i = 0; i < newMoves.length; i++) {
						var code = newMoves[i][0];
						var moveTs = newMoves[i][1];
						var axis = [4, 1, 3, 0, 2, 5][(code - 1) >> 1];
						if (axis === undefined) continue;
						var power = [0, 2][code & 1];
						var m = axis * 3 + power;
						mathlib.CubieCube.CubeMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
						prevMoves.unshift('URFDLB'.charAt(axis) + " 2'".charAt(power));
						if (prevMoves.length > 8) prevMoves.length = 8;
						curFacelet = curCubie.toFaceCube();
						toCallback.push([curFacelet, prevMoves.slice(), [Math.trunc(moveTs / 1.6), i === newMoves.length - 1 ? locTime : null], _deviceName, '333']);
						var tmp = curCubie; curCubie = prevCubie; prevCubie = tmp;
					}
					var snapshotFl = parseFacelet(msg.slice(7, 34));
					if (toCallback.length > 0 && snapshotFl !== curFacelet) {
						curCubie.fromFacelet(snapshotFl);
						GiikerCube.callback(snapshotFl, prevMoves.slice(), [Math.trunc(ts / 1.6), locTime], _deviceName, '333');
						var tmp2 = curCubie; curCubie = prevCubie; prevCubie = tmp2;
					} else {
						for (var t = 0; t < toCallback.length; t++) {
							GiikerCube.callback.apply(null, toCallback[t]);
						}
					}
					if (newMoves.length > 0) {
						lastTs = newMoves[newMoves.length - 1][1];
					}
					resolveBatteryLevel(msg[35]);
				} else if (opcode === 0x4) { // sync solved confirmation
					if (msg[1] !== 38) return;
					prevCubie.fromFacelet(mathlib.SOLVED_FACELET);
					GiikerCube.callback(mathlib.SOLVED_FACELET, [], [Math.trunc(ts / 1.6), locTime], _deviceName, '333');
					lastTs = ts;
				}
			}

			function getBatteryLevel() {
				if (!_gatt) return Promise.reject('Bluetooth Cube is not connected');
				if (batteryLevel > 0) return Promise.resolve([batteryLevel, _deviceName]);
				return new Promise(function (resolve) {
					var settled = false;
					var finish = function (res) {
						if (settled) return;
						settled = true;
						var idx = pendingBatResolvers.indexOf(finish);
						if (idx !== -1) pendingBatResolvers.splice(idx, 1);
						resolve(res || [batteryLevel, _deviceName]);
					};
					pendingBatResolvers.push(finish);
					setTimeout(function () { finish([batteryLevel, _deviceName]); }, 750);
					if (deviceMac && _chrct_cube) {
						sendHello(deviceMac).catch($.noop);
					}
				});
			}

			function clear() {
				var result = Promise.resolve();
				if (_chrct_cube) {
					_chrct_cube.removeEventListener('characteristicvaluechanged', onCubeEvent);
					result = _chrct_cube.stopNotifications().catch($.noop);
					_chrct_cube = null;
				}
				_service = null;
				_gatt = null;
				_deviceName = null;
				deviceMac = null;
				curCubie = new mathlib.CubieCube();
				prevCubie = new mathlib.CubieCube();
				prevMoves = [];
				lastTs = 0;
				batteryLevel = 0;
				pendingBatResolvers.length = 0;
				writeChain = Promise.resolve();
				gyroSupported = false;
				CSTPP.emit('deviceDisconnected');
				return result;
			}

			GiikerCube.regCubeModel({
				prefix: ['QY-QYSC', 'XMD-TornadoV4-i', 'XMD-TornadoV4'],
				init: init,
				opservs: [SERVICE_UUID],
				cics: QIYI_CIC_LIST,
				getBatteryLevel: getBatteryLevel,
				isGyroSupported: function () { return gyroSupported; },
				clear: clear
			});

			return {
				parseDecryptedPacket: function (msg, nameOverride) {
					if (nameOverride) _deviceName = String(nameOverride).trim();
					else if (!_deviceName) _deviceName = 'XMD-TornadoV4-i-034C';
					parseDecryptedPacket(msg);
				},
				inferDefaultMac: inferDefaultMac,
				isGyroSupported: function () { return gyroSupported; },
				resetTestState: clear
			};
		})();

		// =====================================================================
		// 4. GoCube & Rubik's Connected Driver (with GoCube 3D Gyroscope)
		// =====================================================================
		var gocubeApi = (function () {
			var _gatt = null;
			var _service = null;
			var _read = null;
			var _write = null;
			var _deviceName = null;
			var UUID_SUFFIX = '-b5a3-f393-e0a9-e50e24dcca9e';
			var SERVICE_UUID = '6e400001' + UUID_SUFFIX;
			var CHRCT_UUID_WRITE = '6e400002' + UUID_SUFFIX;
			var CHRCT_UUID_READ = '6e400003' + UUID_SUFFIX;

			var WRITE_BATTERY = 50;
			var WRITE_STATE = 51;
			var WRITE_ENABLE_ORIENTATION = 0x38;

			var axisPerm = [5, 2, 0, 3, 1, 4];
			var facePerm = [0, 1, 2, 5, 8, 7, 6, 3];
			var faceOffset = [0, 0, 6, 2, 0, 0];
			var moveCntFree = 100;
			var curFacelet = mathlib.SOLVED_FACELET;
			var curCubie = new mathlib.CubieCube();
			var prevCubie = new mathlib.CubieCube();
			var prevMoves = [];
			var hasInitState = false;
			var batteryLevel = 0;
			var pendingBatResolvers = [];
			var writeChain = Promise.resolve();
			var gyroCapable = false;
			var gyroSupported = false;

			function writeByte(b) {
				if (!_write || !_gatt) return Promise.resolve();
				var payload = new Uint8Array([b]).buffer;
				var job = writeChain.then(function () {
					if (!_write || !_gatt) return;
					return _write.writeValue(payload);
				}, function () {
					if (!_write || !_gatt) return;
					return _write.writeValue(payload);
				});
				writeChain = job.catch($.noop);
				return job;
			}

			function isChecksumValid(dv) {
				if (!dv || dv.byteLength < 7) return false;
				var sum = 0;
				for (var i = 0; i <= dv.byteLength - 4; i++) sum += dv.getUint8(i);
				return (sum & 0xFF) === dv.getUint8(dv.byteLength - 3);
			}

			function resolveBatteryLevel(lvl) {
				if (typeof lvl === 'number' && isFinite(lvl) && lvl > 0 && lvl <= 100) {
					batteryLevel = Math.round(lvl);
					if (pendingBatResolvers.length > 0) {
						var list = pendingBatResolvers.splice(0, pendingBatResolvers.length);
						for (var i = 0; i < list.length; i++) {
							try { list[i]([batteryLevel, _deviceName]); } catch (e) {}
						}
					}
					giikerutil.updateBattery([batteryLevel, _deviceName]);
				}
			}

			function parseOrientationText(text) {
				var parts = String(text || '').split('#');
				if (parts.length !== 4) return false;
				var rx = parseInt(parts[0].trim(), 10);
				var ry = parseInt(parts[1].trim(), 10);
				var rz = parseInt(parts[2].trim(), 10);
				var rw = parseInt(parts[3].trim(), 10);
				if (!isFinite(rx) || !isFinite(ry) || !isFinite(rz) || !isFinite(rw)) return false;
				var len = Math.sqrt(rx * rx + ry * ry + rz * rz + rw * rw);
				if (len < 1e-4) return false;
				var nx = rx / len, ny = ry / len, nz = rz / len, nw = rw / len;
				// GoCube wire (nx, ny, nz, nw) -> GAN native (nx, -nz, -ny, nw) -> Three.js
				if (emitNativeGyro(nx, -nz, -ny, nw)) {
					gyroSupported = true;
					return true;
				}
				return false;
			}

			function parseData(value) {
				var locTime = $.now();
				if (!value || value.byteLength < 4) return;
				if (value.getUint8(0) !== 0x2a ||
					value.getUint8(value.byteLength - 2) !== 0x0d ||
					value.getUint8(value.byteLength - 1) !== 0x0a) {
					return;
				}
				if (value.byteLength >= 7 && !isChecksumValid(value)) return;
				var msgType = value.getUint8(2);
				var msgLen = value.byteLength - 6;

				if (msgType === 3) { // Orientation quaternion (ASCII "x#y#z#w")
					if (value.byteLength < 8) return;
					var end = value.byteLength - 3;
					var txt = '';
					for (var ti = 3; ti < end; ti++) txt += String.fromCharCode(value.getUint8(ti));
					parseOrientationText(txt);
				} else if (msgType === 1) { // Moves
					for (var i = 0; i < msgLen; i += 2) {
						var b = value.getUint8(3 + i);
						var axis = axisPerm[b >> 1];
						if (axis === undefined) continue;
						var power = [0, 2][b & 1];
						var m = axis * 3 + power;
						mathlib.CubieCube.CubeMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
						curFacelet = curCubie.toFaceCube();
						prevMoves.unshift('URFDLB'.charAt(axis) + " 2'".charAt(power));
						if (prevMoves.length > 8) prevMoves.length = 8;
						GiikerCube.callback(curFacelet, prevMoves, [locTime, locTime], _deviceName, '333');
						var tmp = curCubie; curCubie = prevCubie; prevCubie = tmp;
						if (++moveCntFree > 20) {
							moveCntFree = 0;
							writeByte(WRITE_STATE).catch($.noop);
						}
					}
				} else if (msgType === 2 && value.byteLength >= 57) { // Cube state
					var facelet = [];
					for (var a = 0; a < 6; a++) {
						var axOff = axisPerm[a] * 9;
						var aoff = faceOffset[a];
						facelet[axOff + 4] = 'BFUDRL'.charAt(value.getUint8(3 + a * 9));
						for (var k = 0; k < 8; k++) {
							facelet[axOff + facePerm[(k + aoff) % 8]] = 'BFUDRL'.charAt(value.getUint8(3 + a * 9 + k + 1));
						}
					}
					var newFacelet = facelet.join('');
					if (!hasInitState || newFacelet !== curFacelet) {
						var checkCc = new mathlib.CubieCube();
						if (checkCc.fromFacelet(newFacelet) !== -1) {
							hasInitState = true;
							curFacelet = newFacelet;
							prevCubie = checkCc;
							GiikerCube.callback(newFacelet, [], [locTime, locTime], _deviceName, '333');
						}
					}
				} else if (msgType === 5) { // Battery level
					resolveBatteryLevel(value.getUint8(3));
				}
			}

			function onStateChanged(event) {
				parseData(event.target.value);
			}

			function init(device) {
				clear();
				var rawName = (device.name || '').trim();
				_deviceName = rawName.indexOf('GoCube') === 0 ? 'GoCube' : 'Rubiks Connected';
				gyroCapable = rawName.indexOf('GoCube') === 0 && rawName.indexOf('GoCubeX') !== 0;
				log('[gocube-pp] init', rawName, 'gyroCapable=' + gyroCapable);
				return device.gatt.connect().then(function (gatt) {
					_gatt = gatt;
					return gatt.getPrimaryService(SERVICE_UUID);
				}).then(function (service) {
					_service = service;
					return _service.getCharacteristic(CHRCT_UUID_WRITE);
				}).then(function (chrct) {
					_write = chrct;
					return _service.getCharacteristic(CHRCT_UUID_READ);
				}).then(function (chrct) {
					_read = chrct;
					return _read.startNotifications();
				}).then(function () {
					_read.addEventListener('characteristicvaluechanged', onStateChanged);
					if (gyroCapable) return writeByte(WRITE_ENABLE_ORIENTATION).catch($.noop);
				}).then(function () {
					return writeByte(WRITE_STATE);
				}).then(function () {
					return writeByte(WRITE_BATTERY).catch($.noop);
				});
			}

			function getBatteryLevel() {
				if (!_write || !_gatt) return Promise.reject('Bluetooth Cube is not connected');
				if (batteryLevel > 0) {
					writeByte(WRITE_BATTERY).catch($.noop);
					return Promise.resolve([batteryLevel, _deviceName]);
				}
				return new Promise(function (resolve) {
					var settled = false;
					var finish = function (res) {
						if (settled) return;
						settled = true;
						var idx = pendingBatResolvers.indexOf(finish);
						if (idx !== -1) pendingBatResolvers.splice(idx, 1);
						resolve(res || [batteryLevel, _deviceName]);
					};
					pendingBatResolvers.push(finish);
					setTimeout(function () { finish([batteryLevel, _deviceName]); }, 850);
					writeByte(WRITE_BATTERY).catch($.noop);
				});
			}

			function clear() {
				var result = Promise.resolve();
				if (_read) {
					_read.removeEventListener('characteristicvaluechanged', onStateChanged);
					result = _read.stopNotifications().catch($.noop);
					_read = null;
				}
				_write = null;
				_service = null;
				_gatt = null;
				_deviceName = null;
				moveCntFree = 100;
				curFacelet = mathlib.SOLVED_FACELET;
				curCubie = new mathlib.CubieCube();
				prevCubie = new mathlib.CubieCube();
				prevMoves = [];
				hasInitState = false;
				batteryLevel = 0;
				pendingBatResolvers.length = 0;
				writeChain = Promise.resolve();
				gyroCapable = false;
				gyroSupported = false;
				CSTPP.emit('deviceDisconnected');
				return result;
			}

			GiikerCube.regCubeModel({
				prefix: ['GoCube', 'Rubiks'],
				init: init,
				opservs: [SERVICE_UUID],
				getBatteryLevel: getBatteryLevel,
				isGyroSupported: function () { return gyroSupported; },
				clear: clear
			});

			return {
				parseData: function (dv, nameOverride) {
					if (nameOverride) _deviceName = nameOverride;
					else if (!_deviceName) _deviceName = 'GoCube';
					parseData(dv);
				},
				isGyroSupported: function () { return gyroSupported; },
				resetTestState: clear
			};
		})();

		// =====================================================================
		// 5. Giiker / Mi Smart Magic Cube Driver (Timeout-safe Battery & Disconnect)
		// =====================================================================
		var giikerApi = (function () {
			var _gatt = null;
			var _chrct = null;
			var deviceName = null;
			var batteryLevel = 0;
			var UUID_SUFFIX = '-0000-1000-8000-00805f9b34fb';
			var SERVICE_UUID_DATA = '0000aadb' + UUID_SUFFIX;
			var CHRCT_UUID_DATA = '0000aadc' + UUID_SUFFIX;
			var SERVICE_UUID_RW = '0000aaaa' + UUID_SUFFIX;
			var CHRCT_UUID_READ = '0000aaab' + UUID_SUFFIX;
			var CHRCT_UUID_WRITE = '0000aaac' + UUID_SUFFIX;

			var cFacelet = [
				[26, 15, 29], [20, 8, 9], [18, 38, 6], [24, 27, 44],
				[51, 35, 17], [45, 11, 2], [47, 0, 36], [53, 42, 33]
			];
			var eFacelet = [
				[25, 28], [23, 12], [19, 7], [21, 41],
				[32, 16], [5, 10], [3, 37], [30, 43],
				[52, 34], [48, 14], [46, 1], [50, 39]
			];
			var DEC_KEY = [176, 81, 104, 224, 86, 137, 237, 119, 38, 26, 193, 161, 210, 126, 150, 81, 93, 13, 236, 249, 89, 235, 88, 24, 113, 81, 214, 131, 130, 199, 2, 169, 39, 165, 171, 41];

			function toHexVal(value) {
				var raw = [];
				for (var i = 0; i < 20; i++) raw.push(value.getUint8(i));
				if (raw[18] === 0xa7) {
					var k1 = (raw[19] >> 4) & 0xf;
					var k2 = raw[19] & 0xf;
					for (var j = 0; j < 18; j++) raw[j] = (raw[j] + DEC_KEY[j + k1] + DEC_KEY[j + k2]) & 0xff;
					raw = raw.slice(0, 18);
				}
				var valhex = [];
				for (var m = 0; m < raw.length; m++) {
					valhex.push((raw[m] >> 4) & 0xf);
					valhex.push(raw[m] & 0xf);
				}
				return valhex;
			}

			function parseState(value) {
				if (!value || value.byteLength < 20) return null;
				var locTime = $.now();
				var valhex = toHexVal(value);
				var eo = [];
				for (var i = 0; i < 3; i++) {
					for (var mask = 8; mask !== 0; mask >>= 1) {
						eo.push((valhex[i + 28] & mask) ? 1 : 0);
					}
				}
				var cc = new mathlib.CubieCube();
				var coMask = [-1, 1, -1, 1, 1, -1, 1, -1];
				for (var c = 0; c < 8; c++) {
					cc.ca[c] = (valhex[c] - 1) | (((3 + valhex[c + 8] * coMask[c]) % 3) << 3);
				}
				for (var e = 0; e < 12; e++) {
					cc.ea[e] = ((valhex[e + 16] - 1) << 1) | eo[e];
				}
				var facelet = cc.toFaceCube(cFacelet, eFacelet);
				var moves = valhex.slice(32, 40);
				var prevMoves = [];
				for (var k = 0; k < moves.length; k += 2) {
					if (moves[k] >= 1 && moves[k] <= 6 && moves[k + 1] >= 1) {
						prevMoves.push('BDLURF'.charAt(moves[k] - 1) + " 2'".charAt((moves[k + 1] - 1) % 7));
					}
				}
				GiikerCube.callback(facelet, prevMoves, [locTime, locTime], deviceName, '333');
				return [facelet, prevMoves];
			}

			function onStateChanged(event) {
				parseState(event.target.value);
			}

			function init(device) {
				clear();
				deviceName = (device.name || '').indexOf('Gi') === 0 ? 'Giiker' : 'Mi Smart';
				log('[giiker-pp] init', deviceName);
				return device.gatt.connect().then(function (gatt) {
					_gatt = gatt;
					return gatt.getPrimaryService(SERVICE_UUID_DATA);
				}).then(function (service) {
					return service.getCharacteristic(CHRCT_UUID_DATA);
				}).then(function (chrct) {
					_chrct = chrct;
					return _chrct.startNotifications();
				}).then(function () {
					return _chrct.readValue();
				}).then(function (value) {
					var initState = parseState(value);
					if (initState && initState[0] != kernel.getProp('giiSolved', mathlib.SOLVED_FACELET)) {
						var rst = kernel.getProp('giiRST');
						if (rst == 'a' || (rst == 'p' && confirm(typeof CONFIRM_GIIRST !== 'undefined' ? CONFIRM_GIIRST : 'Mark cube as solved?'))) {
							giikerutil.markSolved();
						}
					}
					_chrct.addEventListener('characteristicvaluechanged', onStateChanged);
				});
			}

			function getBatteryLevel() {
				if (!_gatt) return Promise.reject('Bluetooth Cube is not connected');
				var _service, _read;
				return new Promise(function (resolve) {
					var settled = false;
					var finish = function (lvl) {
						if (settled) return;
						settled = true;
						if (typeof lvl === 'number' && lvl > 0 && lvl <= 100) {
							batteryLevel = Math.round(lvl);
							giikerutil.updateBattery([batteryLevel, deviceName]);
						}
						resolve([batteryLevel, deviceName]);
					};
					var timer = setTimeout(function () { finish(batteryLevel); }, 1500);
					var listener = function (event) {
						clearTimeout(timer);
						var lvl = event && event.target && event.target.value ? event.target.value.getUint8(1) : batteryLevel;
						if (_read) {
							_read.removeEventListener('characteristicvaluechanged', listener);
							_read.stopNotifications().catch($.noop);
						}
						finish(lvl);
					};
					_gatt.getPrimaryService(SERVICE_UUID_RW).then(function (service) {
						_service = service;
						return service.getCharacteristic(CHRCT_UUID_READ);
					}).then(function (chrct) {
						_read = chrct;
						return _read.startNotifications();
					}).then(function () {
						_read.addEventListener('characteristicvaluechanged', listener);
						return _service.getCharacteristic(CHRCT_UUID_WRITE);
					}).then(function (chrct) {
						return chrct.writeValue(new Uint8Array([0xb5]).buffer);
					}).catch(function () {
						clearTimeout(timer);
						finish(batteryLevel);
					});
				});
			}

			function clear() {
				var result = Promise.resolve();
				if (_chrct) {
					_chrct.removeEventListener('characteristicvaluechanged', onStateChanged);
					result = _chrct.stopNotifications().catch($.noop);
					_chrct = null;
				}
				_gatt = null;
				deviceName = null;
				batteryLevel = 0;
				CSTPP.emit('deviceDisconnected');
				return result;
			}

			GiikerCube.regCubeModel({
				prefix: ['Gi', 'Mi Smart Magic Cube', 'Hi-'],
				init: init,
				opservs: [SERVICE_UUID_DATA, SERVICE_UUID_RW],
				getBatteryLevel: getBatteryLevel,
				isGyroSupported: function () { return false; },
				clear: clear
			});

			return {
				parseState: parseState,
				resetTestState: clear
			};
		})();

		CSTPP.moyuQiyiDriver = {
			moyu32: moyu32Api,
			moyuMhc: moyuMhcApi,
			qiyi: qiyiApi,
			gocube: gocubeApi,
			giiker: giikerApi,
			parse2x2FaceletsTo54: function (fl24) {
				var cc = parse2x2FaceletsToCubie(fl24);
				return cc ? cc.toFaceCube() : null;
			}
		};
	}

	CSTPP.onReady(installMoyuQiyiDrivers);
})();
