"use strict";

/**
 * csTimer++ — Optimized GAN SmartCube BLE Driver (V1 / V2 / V3 / V4 / 251 UI + Gen1/Gen2/Gen4 Gyro)
 *
 * Hot-path optimization: Gen2 & Gen4 gyroscope packets decode directly via bitwise byte ops
 * with zero binary-string conversion and a single reused quaternion object (zero GC churn at 100Hz).
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	function installGanGyroDriver() {
		if (typeof GiikerCube === 'undefined' || !GiikerCube.regCubeModel || CSTPP._ganDriverInstalled) {
			return;
		}
		CSTPP._ganDriverInstalled = true;

		var _gatt, _service_data, _service_meta, _chrct_f2, _chrct_f5, _chrct_f6, _chrct_f7;
		var _service_v2data, _chrct_v2read, _chrct_v2write;
		var _service_v3data, _chrct_v3read, _chrct_v3write;
		var _service_v4data, _chrct_v4read, _chrct_v4write;

		var UUID_SUFFIX = '-0000-1000-8000-00805f9b34fb';
		var SERVICE_UUID_META = '0000180a' + UUID_SUFFIX;
		var CHRCT_UUID_VERSION = '00002a28' + UUID_SUFFIX;
		var CHRCT_UUID_HARDWARE = '00002a23' + UUID_SUFFIX;
		var SERVICE_UUID_DATA = '0000fff0' + UUID_SUFFIX;
		var CHRCT_UUID_F2 = '0000fff2' + UUID_SUFFIX;
		var CHRCT_UUID_F5 = '0000fff5' + UUID_SUFFIX;
		var CHRCT_UUID_F6 = '0000fff6' + UUID_SUFFIX;
		var CHRCT_UUID_F7 = '0000fff7' + UUID_SUFFIX;

		var SERVICE_UUID_V2DATA = '6e400001-b5a3-f393-e0a9-e50e24dc4179';
		var CHRCT_UUID_V2READ = '28be4cb6-cd67-11e9-a32f-2a2ae2dbcce4';
		var CHRCT_UUID_V2WRITE = '28be4a4a-cd67-11e9-a32f-2a2ae2dbcce4';

		var SERVICE_UUID_V3DATA = '8653000a-43e6-47b7-9cb0-5fc21d4ae340';
		var CHRCT_UUID_V3READ = '8653000b-43e6-47b7-9cb0-5fc21d4ae340';
		var CHRCT_UUID_V3WRITE = '8653000c-43e6-47b7-9cb0-5fc21d4ae340';

		var SERVICE_UUID_V4DATA = '00000010-0000-fff7-fff6-fff5fff4fff0';
		var CHRCT_UUID_V4READ = '0000fff6-0000-1000-8000-00805f9b34fb';
		var CHRCT_UUID_V4WRITE = '0000fff5-0000-1000-8000-00805f9b34fb';

		var GAN_CIC_LIST = mathlib.valuedArray(256, function (i) { return (i << 8) | 0x01; });
		var KEYS = [
			"NoRgnAHANATADDWJYwMxQOxiiEcfYgSK6Hpr4TYCs0IG1OEAbDszALpA",
			"NoNg7ANATFIQnARmogLBRUCs0oAYN8U5J45EQBmFADg0oJAOSlUQF0g",
			"NoRgNATGBs1gLABgQTjCeBWSUDsYBmKbCeMADjNnXxHIoIF0g",
			"NoRg7ANAzBCsAMEAsioxBEIAc0Cc0ATJkgSIYhXIjhMQGxgC6QA",
			"NoVgNAjAHGBMYDYCcdJgCwTFBkYVgAY9JpJYUsYBmAXSA",
			"NoRgNAbAHGAsAMkwgMyzClH0LFcArHnAJzIqIBMGWEAukA",
			"NoDhBoEYFYCZwJwHZyzuAzJVGBsqZF8YEoMMDsEJIEAGcaaHcAFlYF0g",
			"NoRgTA7ANAnNYAYAcUliiE0QwMxQFZo1UoAWANlTKjBg1xXAVnoggF0g"
		];

		var decoder = null;
		var deviceName = null;
		var deviceMac = null;
		var is251 = false;
		var prevMoves = [];
		var timeOffs = [];
		var moveBuffer = [];
		var prevCubie = new mathlib.CubieCube();
		var curCubie = new mathlib.CubieCube();
		var latestFacelet = mathlib.SOLVED_FACELET;
		var deviceTime = 0;
		var deviceTimeOffset = 0;
		var moveCnt = -1;
		var prevMoveCnt = -1;
		var prevMoveLocTime = null;
		var movesFromLastCheck = 1000;
		var batteryLevel = 0;
		var lastBatReqTs = 0;
		var writeChain = Promise.resolve();
		var pendingBatResolvers = [];
		var initBatRetryTimer = null;
		var gyroSupported = false;

		// Single reused quaternion object (zero allocations per gyro packet)
		var gyroOut = { x: 0, y: 0, z: 0, w: 1 };
		var V34_AXIS_HOT = [2, 32, 8, 1, 16, 4];

		function log() {
			if (typeof giikerutil !== 'undefined' && giikerutil.log) {
				giikerutil.log.apply(giikerutil, arguments);
			}
		}

		function decode(value) {
			return decoder == null ? GiikerCube.dataViewToBytes(value) : decoder.decode(value);
		}

		function encode(ret) {
			return decoder == null ? ret : decoder.encode(ret);
		}

		function bytesToBits(bytes) {
			var parts = new Array(bytes.length);
			for (var i = 0; i < bytes.length; i++) {
				parts[i] = (bytes[i] + 256).toString(2).slice(1);
			}
			return parts.join('');
		}

		function decodeSignMag16(val) {
			return (1 - (val >> 15) * 2) * (val & 0x7FFF) / 0x7FFF;
		}

		function emitGanGyro(gx, gy, gz, gw, alreadyMapped) {
			// GAN native (+X=R, +Y=B, +Z=U) -> Three.js (+X=R, +Y=U, +Z=F)
			var tx = gx;
			var ty = alreadyMapped ? gy : gz;
			var tz = alreadyMapped ? gz : -gy;
			var tw = gw;
			var norm = Math.sqrt(tx * tx + ty * ty + tz * tz + tw * tw);
			if (!isFinite(norm) || norm < 1e-4) return;
			var inv = 1 / norm;
			gyroOut.x = tx * inv;
			gyroOut.y = ty * inv;
			gyroOut.z = tz * inv;
			gyroOut.w = tw * inv;
			gyroSupported = true;
			CSTPP.emitGyro(gyroOut);
		}

		function parseV1F5Gyro(bytes) {
			if (!bytes || bytes.length < 6) return;
			var r0 = bytes[0] | (bytes[1] << 8); if (r0 >= 0x8000) r0 -= 0x10000;
			var r1 = bytes[2] | (bytes[3] << 8); if (r1 >= 0x8000) r1 -= 0x10000;
			var r2 = bytes[4] | (bytes[5] << 8); if (r2 >= 0x8000) r2 -= 0x10000;
			var tx = -r1 / 16384;
			var ty = r2 / 16384;
			var tz = -r0 / 16384;
			var lenSq = tx * tx + ty * ty + tz * tz;
			if (lenSq > 0 && lenSq <= 1.08) {
				var wSq = 1 - lenSq;
				emitGanGyro(tx, ty, tz, wSq > 0 ? Math.sqrt(wSq) : 0, true);
			}
		}

		function decodeCubieFacelets(bitStr, cOff, eOff) {
			var cc = new mathlib.CubieCube();
			var echk = 0, cchk = 0xf00;
			for (var c = 0; c < 7; c++) {
				var perm = parseInt(bitStr.slice(cOff + c * 3, cOff + c * 3 + 3), 2);
				var ori = parseInt(bitStr.slice(cOff + 21 + c * 2, cOff + 23 + c * 2), 2);
				cchk -= ori << 3;
				cchk ^= perm;
				cc.ca[c] = (ori << 3) | perm;
			}
			cc.ca[7] = (cchk & 0xff8) % 24 | (cchk & 0x7);
			for (var e = 0; e < 11; e++) {
				var eperm = parseInt(bitStr.slice(eOff + e * 4, eOff + e * 4 + 4), 2);
				var eori = parseInt(bitStr.slice(eOff + 44 + e, eOff + 45 + e), 2);
				echk ^= (eperm << 1) | eori;
				cc.ea[e] = (eperm << 1) | eori;
			}
			cc.ea[11] = echk;
			return cc.verify() === 0 ? cc.toFaceCube() : null;
		}

		function getKey(version, value) {
			var key = KEYS[(version >> 8) & 0xff];
			if (!key) return;
			key = JSON.parse(LZString.decompressFromEncodedURIComponent(key));
			for (var i = 0; i < 6; i++) key[i] = (key[i] + value.getUint8(5 - i)) & 0xff;
			return key;
		}

		function getManufacturerDataBytes(mfData) {
			if (mfData instanceof DataView) return new DataView(mfData.buffer.slice(2, 11));
			for (var idx = 0; idx < GAN_CIC_LIST.length; idx++) {
				var id = GAN_CIC_LIST[idx];
				if (mfData.has && mfData.has(id)) return new DataView(mfData.get(id).buffer.slice(0, 9));
			}
		}

		function v2initKey(ver) {
			var mac = giikerutil.reqMacAddr(true, false, deviceMac, null);
			if (!mac) { decoder = null; return; }
			ver = ver || 0;
			var value = [];
			for (var i = 0; i < 6; i++) value.push(parseInt(mac.slice(i * 3, i * 3 + 2), 16));
			var key = JSON.parse(LZString.decompressFromEncodedURIComponent(KEYS[2 + ver * 2]));
			var iv = JSON.parse(LZString.decompressFromEncodedURIComponent(KEYS[3 + ver * 2]));
			for (var j = 0; j < 6; j++) {
				key[j] = (key[j] + value[5 - j]) % 255;
				iv[j] = (iv[j] + value[5 - j]) % 255;
			}
			decoder = GiikerCube.createAesCbcCodec(key, iv);
		}

		function writeEncoded(chrct, req) {
			if (!chrct) return Promise.resolve();
			var payload = new Uint8Array(encode(req.slice())).buffer;
			var job = writeChain.then(function () {
				if (!chrct || !_gatt) return;
				return chrct.writeValue(payload);
			}, function () {
				if (!chrct || !_gatt) return;
				return chrct.writeValue(payload);
			});
			writeChain = job.catch($.noop);
			return job;
		}

		function resolveBatteryLevel(lvl) {
			if (typeof lvl === 'number' && isFinite(lvl) && lvl > 0 && lvl <= 100) {
				batteryLevel = Math.round(lvl);
			}
			if (pendingBatResolvers.length > 0) {
				var list = pendingBatResolvers.splice(0, pendingBatResolvers.length);
				for (var i = 0; i < list.length; i++) {
					try { list[i]([batteryLevel, deviceName + '*']); } catch (e) {}
				}
			}
			if (batteryLevel > 0) {
				giikerutil.updateBattery([batteryLevel, deviceName + '*']);
			}
		}

		function sendActiveBatteryRequest() {
			lastBatReqTs = Date.now();
			if (_service_v2data) return v2sendSimple(9).catch($.noop);
			if (_service_v3data) return v3sendSimple(7).catch($.noop);
			if (_service_v4data) return v4sendCmd(0xDD, 0x04, 0xEF).catch($.noop);
			return Promise.resolve();
		}

		function scheduleInitBatteryRetry() {
			if (initBatRetryTimer) clearTimeout(initBatRetryTimer);
			initBatRetryTimer = setTimeout(function () {
				initBatRetryTimer = null;
				if (_gatt && batteryLevel <= 0) sendActiveBatteryRequest();
			}, 450);
		}

		function v2sendSimple(op) {
			var req = mathlib.valuedArray(20, 0); req[0] = op;
			return writeEncoded(_chrct_v2write, req);
		}
		function v3sendSimple(op) {
			var req = mathlib.valuedArray(16, 0); req[0] = 0x68; req[1] = op;
			return writeEncoded(_chrct_v3write, req);
		}
		function v4sendCmd(b0, b1, b3) {
			var req = mathlib.valuedArray(20, 0); req[0] = b0; req[1] = b1; if (b3) req[3] = b3;
			return writeEncoded(_chrct_v4write, req);
		}

		function v1init() {
			return _service_meta.getCharacteristic(CHRCT_UUID_VERSION).then(function (c) {
				return c.readValue();
			}).then(function (val) {
				var ver = val.getUint8(0) << 16 | val.getUint8(1) << 8 | val.getUint8(2);
				decoder = null;
				if (ver > 0x010007 && (ver & 0xfffe00) == 0x010000) {
					return _service_meta.getCharacteristic(CHRCT_UUID_HARDWARE).then(function (c) {
						return c.readValue();
					}).then(function (hw) {
						var k = getKey(ver, hw);
						if (k) decoder = GiikerCube.createAesCbcCodec(k);
						else typeof logohint !== 'undefined' && logohint.push(typeof LGHINT_BTNOTSUP !== 'undefined' ? LGHINT_BTNOTSUP : 'Not supported');
					});
				}
				typeof logohint !== 'undefined' && logohint.push(typeof LGHINT_BTNOTSUP !== 'undefined' ? LGHINT_BTNOTSUP : 'Not supported');
			}).then(function () {
				return _service_data.getCharacteristics();
			}).then(function (chrcts) {
				_chrct_f2 = GiikerCube.findUUID(chrcts, CHRCT_UUID_F2);
				_chrct_f5 = GiikerCube.findUUID(chrcts, CHRCT_UUID_F5);
				_chrct_f6 = GiikerCube.findUUID(chrcts, CHRCT_UUID_F6);
				_chrct_f7 = GiikerCube.findUUID(chrcts, CHRCT_UUID_F7);
			}).then(loopRead);
		}

		function v2init(ver) {
			v2initKey(ver);
			return _service_v2data.getCharacteristics().then(function (chrcts) {
				_chrct_v2read = GiikerCube.findUUID(chrcts, CHRCT_UUID_V2READ);
				_chrct_v2write = GiikerCube.findUUID(chrcts, CHRCT_UUID_V2WRITE);
			}).then(function () { return _chrct_v2read.startNotifications(); })
			  .then(function () { return _chrct_v2read.addEventListener('characteristicvaluechanged', onStateChangedV2); })
			  .then(function () { return v2sendSimple(5); })
			  .then(function () { return v2sendSimple(4); })
			  .then(function () { lastBatReqTs = Date.now(); return v2sendSimple(9); })
			  .then(scheduleInitBatteryRetry);
		}

		function v3init() {
			v2initKey(0);
			return _service_v3data.getCharacteristics().then(function (chrcts) {
				_chrct_v3read = GiikerCube.findUUID(chrcts, CHRCT_UUID_V3READ);
				_chrct_v3write = GiikerCube.findUUID(chrcts, CHRCT_UUID_V3WRITE);
			}).then(function () { return _chrct_v3read.startNotifications(); })
			  .then(function () { return _chrct_v3read.addEventListener('characteristicvaluechanged', onStateChangedV3); })
			  .then(function () { return v3sendSimple(4); })
			  .then(function () { return v3sendSimple(1); })
			  .then(function () { lastBatReqTs = Date.now(); return v3sendSimple(7); })
			  .then(scheduleInitBatteryRetry);
		}

		function v4init() {
			v2initKey(is251 ? 2 : 0);
			return _service_v4data.getCharacteristics().then(function (chrcts) {
				_chrct_v4read = GiikerCube.findUUID(chrcts, CHRCT_UUID_V4READ);
				_chrct_v4write = GiikerCube.findUUID(chrcts, CHRCT_UUID_V4WRITE);
			}).then(function () { return _chrct_v4read.startNotifications(); })
			  .then(function () { return _chrct_v4read.addEventListener('characteristicvaluechanged', onStateChangedV4); })
			  .then(function () { return v4sendCmd(0xDF, 0x03, 0); })
			  .then(function () { return v4sendCmd(0xDD, 0x04, 0xED); })
			  .then(function () { lastBatReqTs = Date.now(); return v4sendCmd(0xDD, 0x04, 0xEF); })
			  .then(scheduleInitBatteryRetry);
		}

		function init(device) {
			clear();
			deviceName = device.name;
			is251 = /^(GAN251Ui|GAN251UI|gan251ui|GANic251|ganic251)/i.test(deviceName || '');
			log('[gancube-pro] init', deviceName);
			return GiikerCube.waitForAdvs().then(function (mfData) {
				var dv = getManufacturerDataBytes(mfData);
				if (dv && dv.byteLength >= 6) {
					var mac = [];
					for (var i = 0; i < 6; i++) mac.push((dv.getUint8(dv.byteLength - i - 1) + 0x100).toString(16).slice(1));
					return Promise.resolve(mac.join(':'));
				}
				return Promise.reject(-3);
			}).then(function (mac) {
				deviceMac = mac;
			}, function () {}).then(function () {
				return device.gatt.connect();
			}).then(function (gatt) {
				_gatt = gatt;
				return gatt.getPrimaryServices();
			}).then(function (services) {
				_service_v2data = GiikerCube.findUUID(services, SERVICE_UUID_V2DATA);
				if (_service_v2data) return v2init((deviceName || '').startsWith('AiCube') ? 1 : 0);
				_service_v3data = GiikerCube.findUUID(services, SERVICE_UUID_V3DATA);
				if (_service_v3data) return v3init();
				_service_v4data = GiikerCube.findUUID(services, SERVICE_UUID_V4DATA);
				if (_service_v4data) return v4init();
				_service_meta = GiikerCube.findUUID(services, SERVICE_UUID_META);
				_service_data = GiikerCube.findUUID(services, SERVICE_UUID_DATA);
				if (_service_data && _service_meta) return v1init();
				typeof logohint !== 'undefined' && logohint.push(typeof LGHINT_BTNOTSUP !== 'undefined' ? LGHINT_BTNOTSUP : 'Not supported');
			});
		}

		function initCubeState() {
			var locTime = $.now();
			GiikerCube.callback(latestFacelet, [], [null, locTime], deviceName, is251 ? '222' : '333');
			prevCubie.fromFacelet(latestFacelet);
			prevMoveCnt = moveCnt;
			if (latestFacelet != kernel.getProp('giiSolved', mathlib.SOLVED_FACELET)) {
				var rst = kernel.getProp('giiRST');
				if (rst == 'a' || (rst == 'p' && confirm(typeof CONFIRM_GIIRST !== 'undefined' ? CONFIRM_GIIRST : 'Mark cube as solved?'))) {
					giikerutil.markSolved();
				}
			}
		}

		function checkState() {
			if (movesFromLastCheck < 50) return Promise.resolve(false);
			return _chrct_f2.readValue().then(function (val) {
				val = decode(val);
				var state = [];
				for (var i = 0; i < val.length - 2; i += 3) {
					var face = val[i ^ 1] << 16 | val[(i + 1) ^ 1] << 8 | val[(i + 2) ^ 1];
					for (var j = 21; j >= 0; j -= 3) {
						state.push("URFDLB".charAt((face >> j) & 0x7));
						if (j == 12) state.push("URFDLB".charAt(i / 3));
					}
				}
				latestFacelet = state.join("");
				movesFromLastCheck = 0;
				if (prevMoveCnt == -1) { initCubeState(); return; }
				return Promise.resolve(true);
			});
		}

		function updateMoveTimes(locTime, isV2) {
			var moveDiff = (moveCnt - prevMoveCnt) & 0xff;
			prevMoveCnt = moveCnt;
			movesFromLastCheck += moveDiff;
			if (moveDiff > prevMoves.length) {
				movesFromLastCheck = 50;
				moveDiff = prevMoves.length;
			}
			var calcTs = deviceTime + deviceTimeOffset;
			for (var i = moveDiff - 1; i >= 0; i--) calcTs += timeOffs[i];
			if (!deviceTime || Math.abs(locTime - calcTs) > 2000) deviceTime += locTime - calcTs;
			for (var j = moveDiff - 1; j >= 0; j--) {
				var m = "URFDLB".indexOf(prevMoves[j][0]) * 3 + " 2'".indexOf(prevMoves[j][1]);
				mathlib.CubieCube.CubeMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
				deviceTime += timeOffs[j];
				GiikerCube.callback(curCubie.toFaceCube(), prevMoves.slice(j), [deviceTime, j == 0 ? locTime : null], deviceName + (isV2 ? '*' : ''), is251 ? '222' : '333');
				var tmp = curCubie; curCubie = prevCubie; prevCubie = tmp;
			}
			deviceTimeOffset = locTime - deviceTime;
		}

		function loopRead() {
			if (!_gatt || !_chrct_f5) return;
			return _chrct_f5.readValue().then(function (val) {
				if (!_gatt) return;
				val = decode(val);
				var locTime = $.now();
				parseV1F5Gyro(val);
				moveCnt = val[12];
				if (moveCnt == prevMoveCnt) return;
				prevMoves = [];
				for (var i = 0; i < 6; i++) {
					var m = val[13 + i];
					prevMoves.unshift("URFDLB".charAt(~~(m / 3)) + " 2'".charAt(m % 3));
				}
				var f6val;
				return _chrct_f6.readValue().then(function (v6) {
					if (!_gatt) return;
					f6val = decode(v6);
					return checkState();
				}).then(function (isUpdated) {
					if (!_gatt || isUpdated) return;
					timeOffs = [];
					for (var k = 0; k < 9; k++) timeOffs.unshift(f6val[k * 2 + 1] | (f6val[k * 2 + 2] << 8));
					updateMoveTimes(locTime, 0);
				});
			}).then(loopRead, $.noop);
		}

		function getBatteryLevel() {
			if (!_gatt) return Promise.reject("Bluetooth Cube is not connected");
			if (_service_v2data || _service_v3data || _service_v4data) {
				var nowBat = Date.now();
				if (batteryLevel <= 0) {
					return new Promise(function (resolve) {
						var settled = false;
						var finish = function (res) {
							if (settled) return;
							settled = true;
							var idx = pendingBatResolvers.indexOf(finish);
							if (idx !== -1) pendingBatResolvers.splice(idx, 1);
							resolve(res || [batteryLevel, deviceName + '*']);
						};
						pendingBatResolvers.push(finish);
						setTimeout(function () { finish([batteryLevel, deviceName + '*']); }, 750);
						if (nowBat - lastBatReqTs > 500) {
							sendActiveBatteryRequest();
						}
					});
				}
				if (nowBat - lastBatReqTs > 15000) {
					sendActiveBatteryRequest();
				}
				return Promise.resolve([batteryLevel, deviceName + '*']);
			}
			if (_chrct_f7) {
				return _chrct_f7.readValue().then(function (v) { return [decode(v)[7], deviceName]; });
			}
			return Promise.resolve([batteryLevel, deviceName]);
		}

		function onStateChangedV2(event) {
			if (decoder != null) parseV2Data(event.target.value);
		}

		function parseV2Data(value) {
			var bytes = decode(value);
			if (!bytes || bytes.length < 1) return;
			var mode = bytes[0] >> 4;
			// Fast-path: Gen2 Gyroscope (bitwise decode, zero string allocations!)
			if (mode === 1 && bytes.length >= 9) {
				var qw = ((bytes[0] & 0x0F) << 12) | (bytes[1] << 4) | (bytes[2] >> 4);
				var qx = ((bytes[2] & 0x0F) << 12) | (bytes[3] << 4) | (bytes[4] >> 4);
				var qy = ((bytes[4] & 0x0F) << 12) | (bytes[5] << 4) | (bytes[6] >> 4);
				var qz = ((bytes[6] & 0x0F) << 12) | (bytes[7] << 4) | (bytes[8] >> 4);
				emitGanGyro(decodeSignMag16(qx), decodeSignMag16(qy), decodeSignMag16(qz), decodeSignMag16(qw), false);
				return;
			}
			if (mode === 9) { // battery (no bit-string conversion needed)
				resolveBatteryLevel(bytes[1]);
				return;
			}
			if (mode === 4 && prevMoveCnt != -1) return;
			var locTime = $.now();
			var bits = bytesToBits(bytes);
			if (mode === 2) { // cube move
				moveCnt = parseInt(bits.slice(4, 12), 2);
				if (moveCnt == prevMoveCnt || prevMoveCnt == -1) return;
				timeOffs = []; prevMoves = [];
				var invalid = false;
				for (var j = 0; j < 7; j++) {
					var m = parseInt(bits.slice(12 + j * 5, 17 + j * 5), 2);
					timeOffs[j] = parseInt(bits.slice(47 + j * 16, 63 + j * 16), 2);
					if (m >= 12) { invalid = true; break; }
					prevMoves[j] = "URFDLB".charAt(m >> 1) + " '".charAt(m & 1);
				}
				if (!invalid) updateMoveTimes(locTime, 1);
			} else if (mode === 4) { // cube state
				moveCnt = parseInt(bits.slice(4, 12), 2);
				var fl = decodeCubieFacelets(bits, 12, 47);
				if (fl) { latestFacelet = fl; initCubeState(); }
			} else if (mode === 5) { // hardware info
				gyroSupported = parseInt(bits.slice(104, 105), 2) === 1;
			}
		}

		function isMoveNumberInRange(start, end, cnt, closedStart, closedEnd) {
			return ((end - start) & 0xFF) >= ((cnt - start) & 0xFF)
				&& (closedStart || ((start - cnt) & 0xFF) > 0)
				&& (closedEnd || ((end - cnt) & 0xFF) > 0);
		}

		function injectLostMoveToBuffer(move) {
			if (moveBuffer.length > 0) {
				for (var i = 0; i < moveBuffer.length; i++) if (moveBuffer[i][0] == move[0]) return;
				if (!isMoveNumberInRange(prevMoveCnt, moveBuffer[0][0], move[0])) return;
				if (move[0] == ((moveBuffer[0][0] - 1) & 0xFF)) moveBuffer.unshift(move);
			} else if (isMoveNumberInRange(prevMoveCnt, moveCnt, move[0], false, true)) {
				moveBuffer.unshift(move);
			}
		}

		function requestMoveHistory(startMoveCnt, numberOfMoves) {
			if (startMoveCnt % 2 == 0) startMoveCnt = (startMoveCnt - 1) & 0xFF;
			if (numberOfMoves % 2 == 1) numberOfMoves++;
			numberOfMoves = Math.min(numberOfMoves, startMoveCnt + 1);
			var chrct, req;
			if (_service_v3data) {
				req = mathlib.valuedArray(16, 0); req[0] = 0x68; req[1] = 0x03; chrct = _chrct_v3write;
			} else if (_service_v4data) {
				req = mathlib.valuedArray(20, 0); req[0] = 0xD1; req[1] = 0x04; chrct = _chrct_v4write;
			} else return;
			req[2] = startMoveCnt; req[4] = numberOfMoves;
			return writeEncoded(chrct, req).catch($.noop);
		}

		function decodeV4Move(pow, faceHot) {
			var axis = V34_AXIS_HOT.indexOf(faceHot);
			if (axis == -1 && is251) {
				var rev = 0;
				for (var b = 0; b < 6; b++) if (faceHot & (1 << b)) rev |= 1 << (5 - b);
				axis = V34_AXIS_HOT.indexOf(rev);
			}
			return (axis == -1 || pow > 2) ? null : ("URFDLB".charAt(axis) + (pow == 2 ? "2" : " '".charAt(pow)));
		}

		function evictMoveBuffer(reqLostMoves) {
			while (moveBuffer.length > 0) {
				var diff = (moveBuffer[0][0] - prevMoveCnt) & 0xFF;
				if (diff > 1) {
					if (is251) { prevMoveCnt = (moveBuffer[0][0] - 1) & 0xFF; continue; }
					if (reqLostMoves) requestMoveHistory(moveBuffer[0][0], diff);
					break;
				}
				var move = moveBuffer.shift();
				var m = "URFDLB".indexOf(move[1][0]) * 3 + " 2'".indexOf(move[1][1]);
				mathlib.CubieCube.CubeMult(prevCubie, mathlib.CubieCube.moveCube[m], curCubie);
				prevMoves.unshift(move[1]);
				if (prevMoves.length > 8) prevMoves.length = 8;
				GiikerCube.callback(curCubie.toFaceCube(), prevMoves, [move[2], move[3]], deviceName + '*', is251 ? '222' : '333');
				var tmp = curCubie; curCubie = prevCubie; prevCubie = tmp;
				prevMoveCnt = move[0];
			}
			if (moveBuffer.length > 16) GiikerCube.onDisconnect();
		}

		function onStateChangedV3(event) {
			if (decoder != null) parseV3Data(event.target.value);
		}

		function parseV3Data(value) {
			var bytes = decode(value);
			if (!bytes || bytes.length < 3 || bytes[0] !== 0x55 || bytes[2] <= 0) return;
			var mode = bytes[1];
			var len = bytes[2];
			var locTime = $.now();

			if (mode === 1) {
				prevMoveLocTime = locTime;
				moveCnt = (bytes[8] << 8) | bytes[7];
				if (moveCnt == prevMoveCnt || prevMoveCnt == -1) return;
				var ts = ((bytes[6] << 24) | (bytes[5] << 16) | (bytes[4] << 8) | bytes[3]) >>> 0;
				var pow = bytes[9] >> 6;
				var axis = V34_AXIS_HOT.indexOf(bytes[9] & 0x3F);
				if (axis == -1) return;
				moveBuffer.push([moveCnt, "URFDLB".charAt(axis) + " '".charAt(pow), ts, locTime]);
				evictMoveBuffer(true);
			} else if (mode === 2) {
				moveCnt = (bytes[4] << 8) | bytes[3];
				if (prevMoveCnt != -1) {
					if (prevMoveLocTime != null && locTime - prevMoveLocTime > 500) {
						var diff = (moveCnt - prevMoveCnt) & 0xFF;
						if (diff > 0 && moveCnt != 0) {
							requestMoveHistory(moveBuffer[0] ? moveBuffer[0][0] : (moveCnt + 1) & 0xFF, diff + 1);
						}
					}
					return;
				}
				var fl = decodeCubieFacelets(bytesToBits(bytes), 40, 77);
				if (fl) { latestFacelet = fl; initCubeState(); }
			} else if (mode === 6) {
				var startCnt = bytes[3];
				var num = (len - 1) * 2;
				var bits = bytesToBits(bytes);
				for (var k = 0; k < num; k++) {
					var hAxis = parseInt(bits.slice(32 + 4 * k, 35 + 4 * k), 2);
					var hPow = parseInt(bits.slice(35 + 4 * k, 36 + 4 * k), 2);
					if (hAxis < 6) injectLostMoveToBuffer([(startCnt - k) & 0xFF, "DUBFLR".charAt(hAxis) + " '".charAt(hPow), null, null]);
				}
				evictMoveBuffer(false);
			} else if (mode === 16) {
				resolveBatteryLevel(bytes[3]);
			}
		}

		function onStateChangedV4(event) {
			if (decoder != null) parseV4Data(event.target.value);
		}

		function parseV4Data(value) {
			var bytes = decode(value);
			if (!bytes || bytes.length < 2) return;
			var mode = bytes[0];
			// Fast-path: Gen4 Gyroscope (0xEC) — direct bitwise decode, zero string allocations!
			if (mode === 0xEC && bytes.length >= 10) {
				var qw = (bytes[2] << 8) | bytes[3];
				var qx = (bytes[4] << 8) | bytes[5];
				var qy = (bytes[6] << 8) | bytes[7];
				var qz = (bytes[8] << 8) | bytes[9];
				emitGanGyro(decodeSignMag16(qx), decodeSignMag16(qy), decodeSignMag16(qz), decodeSignMag16(qw), false);
				return;
			}
			var len = bytes[1];
			var locTime = $.now();

			if (mode === 0x01) { // cube move (may carry multiple 9-byte records)
				prevMoveLocTime = locTime;
				if (prevMoveCnt == -1) return;
				var added = 0;
				for (var off = 0; off + 9 <= bytes.length && bytes[off] === 0x01; off += 9) {
					moveCnt = (bytes[off + 7] << 8) | bytes[off + 6];
					if (moveCnt == prevMoveCnt) continue;
					var ts = ((bytes[off + 5] << 24) | (bytes[off + 4] << 16) | (bytes[off + 3] << 8) | bytes[off + 2]) >>> 0;
					var b8 = bytes[off + 8];
					var mv = decodeV4Move(b8 >> 6, b8 & 0x3F);
					if (!mv && is251) mv = decodeV4Move(b8 & 0x03, b8 >> 2);
					if (!mv) break;
					moveBuffer.push([moveCnt, mv, ts, locTime]);
					added++;
				}
				if (added > 0) evictMoveBuffer(true);
			} else if (mode === 0xED) { // cube state
				moveCnt = (bytes[3] << 8) | bytes[2];
				if (prevMoveCnt != -1) {
					if (prevMoveLocTime != null && locTime - prevMoveLocTime > 500) {
						var diff = (moveCnt - prevMoveCnt) & 0xFF;
						if (diff > 0 && moveCnt != 0) {
							requestMoveHistory(moveBuffer[0] ? moveBuffer[0][0] : (moveCnt + 1) & 0xFF, diff + 1);
						}
					}
					return;
				}
				var fl = decodeCubieFacelets(bytesToBits(bytes), 32, 69);
				if (fl) { latestFacelet = fl; initCubeState(); }
			} else if (mode === 0xD1) { // move history
				var startCnt = bytes[2];
				var num = (len - 1) * 2;
				var bits = bytesToBits(bytes);
				for (var k = 0; k < num; k++) {
					var hAxis = parseInt(bits.slice(24 + 4 * k, 27 + 4 * k), 2);
					var hPow = parseInt(bits.slice(27 + 4 * k, 28 + 4 * k), 2);
					if (hAxis < 6) injectLostMoveToBuffer([(startCnt - k) & 0xFF, "DUBFLR".charAt(hAxis) + " '".charAt(hPow), null, null]);
				}
				evictMoveBuffer(false);
			} else if (mode === 0xFC) { // hardware name
				var hwName = '';
				for (var h = 0; h < len - 1 && 3 + h < bytes.length; h++) hwName += String.fromCharCode(bytes[3 + h]);
				if (/GAN12ui|GAN14ui|GAN356i/i.test(hwName)) gyroSupported = true;
			} else if (mode === 0xEF) { // battery
				var bVal = (1 + len < bytes.length) ? bytes[1 + len] : 0;
				resolveBatteryLevel(bVal);
			}
		}

		function clear() {
			var result = Promise.resolve();
			if (_chrct_v2read) { _chrct_v2read.removeEventListener('characteristicvaluechanged', onStateChangedV2); result = _chrct_v2read.stopNotifications().catch($.noop); _chrct_v2read = null; }
			if (_chrct_v3read) { _chrct_v3read.removeEventListener('characteristicvaluechanged', onStateChangedV3); result = _chrct_v3read.stopNotifications().catch($.noop); _chrct_v3read = null; }
			if (_chrct_v4read) { _chrct_v4read.removeEventListener('characteristicvaluechanged', onStateChangedV4); result = _chrct_v4read.stopNotifications().catch($.noop); _chrct_v4read = null; }
			_service_data = _service_meta = _chrct_f2 = _chrct_f5 = _chrct_f6 = _chrct_f7 = null;
			_chrct_v2write = _chrct_v3write = _chrct_v4write = null;
			_service_v2data = _service_v3data = _service_v4data = _gatt = null;
			decoder = null;
			deviceName = deviceMac = null;
			is251 = false;
			prevMoves = []; timeOffs = []; moveBuffer = [];
			prevCubie = new mathlib.CubieCube(); curCubie = new mathlib.CubieCube();
			latestFacelet = mathlib.SOLVED_FACELET;
			deviceTime = deviceTimeOffset = 0;
			moveCnt = prevMoveCnt = -1;
			prevMoveLocTime = null;
			movesFromLastCheck = 1000;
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
			prefix: ['GAN', 'MG', 'AiCube'],
			init: init,
			opservs: [SERVICE_UUID_DATA, SERVICE_UUID_META, SERVICE_UUID_V2DATA, SERVICE_UUID_V3DATA, SERVICE_UUID_V4DATA],
			cics: GAN_CIC_LIST,
			getBatteryLevel: getBatteryLevel,
			isGyroSupported: function () { return gyroSupported; },
			clear: clear
		});

		CSTPP.ganDriver = {
			parseV1F5Gyro: parseV1F5Gyro,
			parseV2Data: parseV2Data,
			parseV4Data: parseV4Data
		};
	}

	CSTPP.onReady(installGanGyroDriver);
})();
