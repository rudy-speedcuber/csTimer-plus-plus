"use strict";

/**
 * csTimer++ Core (MAIN world)
 * - Lightweight namespace window.__CSTIMER_PP__
 * - Dual-layer config persistence (chrome.storage.local bridge + csTimer kernel property)
 * - Event bus (config, gyro, gyroReset, cubeSolvedReset)
 * - Isolated native Scramble & SmartCube progress renderer (#cstpp-scr-view):
 *     * Renders original csTimer scramble + SmartCube current-move highlight (.smrtScrDim/.smrtScrCur/.smrtScrAct/.smrtScrMrk)
 *     * 100% immune to csTimer+ overwriting/squashing #scrambleTxt, with ZERO MutationObserver (cannot freeze)
 */
(function () {
	if (window.__CSTIMER_PP__ && window.__CSTIMER_PP__._initialized) {
		return;
	}

	var DEFAULT_VCUBE_BINDINGS = {
		KeyI: "R", KeyK: "R'", KeyJ: "U", KeyF: "U'",
		KeyH: "F", KeyG: "F'", KeyD: "L", KeyE: "L'",
		KeyS: "D", KeyL: "D'", KeyW: "B", KeyO: "B'",
		KeyU: "Rw", KeyM: "Rw'", KeyV: "Lw", KeyR: "Lw'",
		Comma: "Uw", KeyC: "Uw'", KeyZ: "Dw", Slash: "Dw'",
		Digit5: "M", Digit6: "M", Period: "M'", KeyX: "M'",
		Digit2: "E", Digit9: "E'", Digit0: "S", Digit1: "S'",
		KeyT: "x", KeyY: "x", KeyN: "x'", KeyB: "x'",
		Semicolon: "y", KeyA: "y'", KeyP: "z", KeyQ: "z'"
	};

	function normalizeVcubeMoveName(mv) {
		if (!mv || typeof mv !== 'string') return mv;
		var s = mv.trim();
		var m = /^([rludfb])(['2]?)$/.exec(s);
		if (m) return m[1].toUpperCase() + 'w' + m[2];
		return s;
	}

	function normalizeVcubeBindings(obj) {
		var out = {};
		if (obj && typeof obj === 'object') {
			for (var k in obj) {
				if (Object.prototype.hasOwnProperty.call(obj, k)) {
					out[k] = normalizeVcubeMoveName(obj[k]);
				}
			}
		}
		return out;
	}

	function normalizeSavedPresets(obj) {
		var out = {};
		if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
		var count = 0;
		for (var name in obj) {
			if (!Object.prototype.hasOwnProperty.call(obj, name)) continue;
			var cleanName = String(name || '').trim().slice(0, 32);
			if (!cleanName || !obj[name] || typeof obj[name] !== 'object' || Array.isArray(obj[name])) continue;
			out[cleanName] = normalizeVcubeBindings(obj[name]);
			if (++count >= 24) break;
		}
		return out;
	}

	function cloneFlat(obj) {
		var out = {};
		if (obj && typeof obj === 'object') {
			for (var k in obj) {
				if (Object.prototype.hasOwnProperty.call(obj, k)) {
					out[k] = obj[k];
				}
			}
		}
		return out;
	}

	var config = {
		vcube: {
			enabled: true,
			preset: 'cstimer',
			bindings: cloneFlat(DEFAULT_VCUBE_BINDINGS),
			savedPresets: {}
		},
		tools: {
			enabled: null // null = ALL tools enabled by default
		}
	};

	var listeners = {};
	var readyQueue = [];
	var csTimerReady = false;

	function on(evt, fn) {
		var list = listeners[evt] || (listeners[evt] = []);
		if (list.indexOf(fn) === -1) list.push(fn);
	}

	function emit(evt, a, b, c, d) {
		var list = listeners[evt];
		if (!list || !list.length) return;
		for (var i = 0; i < list.length; i++) {
			try {
				list[i](a, b, c, d);
			} catch (err) {
				console.error('[csTimer++] listener error:', evt, err);
			}
		}
	}

	var hasKernelCfgOnBoot = false;
	var bootComplete = false;

	function getConfigSnapshot() {
		return {
			vcube: {
				enabled: config.vcube.enabled,
				preset: config.vcube.preset,
				bindings: normalizeVcubeBindings(config.vcube.bindings),
				savedPresets: normalizeSavedPresets(config.vcube.savedPresets)
			},
			tools: {
				enabled: Array.isArray(config.tools.enabled) ? config.tools.enabled.slice() : null
			}
		};
	}

	function mergeIncoming(incoming) {
		if (!incoming || typeof incoming !== 'object') return;
		var v = incoming.vcube;
		if (v && typeof v === 'object') {
			if (v.enabled !== undefined) config.vcube.enabled = !!v.enabled;
			if (v.preset) config.vcube.preset = String(v.preset);
			if (v.bindings && typeof v.bindings === 'object') {
				config.vcube.bindings = normalizeVcubeBindings(v.bindings);
			}
			if (v.savedPresets && typeof v.savedPresets === 'object') {
				config.vcube.savedPresets = normalizeSavedPresets(v.savedPresets);
			}
		}
		var t = incoming.tools;
		if (t && typeof t === 'object') {
			if (t.enabled === null) config.tools.enabled = null;
			else if (Array.isArray(t.enabled)) config.tools.enabled = t.enabled.map(String);
		}
	}

	function loadFromKernelProp() {
		try {
			if (typeof kernel !== 'undefined' && kernel.getProp) {
				var raw = kernel.getProp('cstppCfg', '') || kernel.getProp('cstProCfg', '');
				if (raw && typeof raw === 'string' && raw.charCodeAt(0) === 123) {
					mergeIncoming(JSON.parse(raw));
					hasKernelCfgOnBoot = true;
					try {
						window.postMessage({ __cstppBridge: true, type: 'save_config', data: getConfigSnapshot() }, '*');
					} catch (e) {}
				}
			}
		} catch (e) {}
	}

	function saveConfig() {
		var snapshot = getConfigSnapshot();
		try {
			if (typeof kernel !== 'undefined' && kernel.setProp) {
				kernel.setProp('cstppCfg', JSON.stringify(snapshot));
			}
		} catch (e) {}
		try {
			window.postMessage({ __cstppBridge: true, type: 'save_config', data: snapshot }, '*');
		} catch (e) {}
	}

	function saveConfigAsync(snapshot) {
		var payload = snapshot ? Object.assign({}, snapshot) : getConfigSnapshot();
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function () {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				resolve(true);
			};
			pendingBatchResolvers[reqId] = finish;
			setTimeout(finish, 1200);
			try {
				payload.__reqId = reqId;
				window.postMessage({ __cstppBridge: true, type: 'save_config', data: payload }, '*');
			} catch (e) {
				finish();
			}
		});
	}

	function updateConfig(section, patch) {
		if (!patch) return config;
		if (section === 'vcube') {
			if (patch.enabled !== undefined) config.vcube.enabled = !!patch.enabled;
			if (patch.preset !== undefined) config.vcube.preset = String(patch.preset);
			if (patch.bindings && typeof patch.bindings === 'object') {
				config.vcube.bindings = normalizeVcubeBindings(patch.bindings);
			}
			if (patch.savedPresets && typeof patch.savedPresets === 'object') {
				config.vcube.savedPresets = normalizeSavedPresets(patch.savedPresets);
			}
		} else if (section === 'tools') {
			mergeIncoming({ tools: patch });
		} else {
			return config;
		}
		saveConfig();
		emit('config', config, section);
		return config;
	}

	var gyroSolveStore = {};
	var gyroBySolSig = {};
	var gyroByScramble = {};
	var inspTimeStore = {};
	var inspBySolSig = {};
	var reconEditStore = {};
	var reconEditBySolSig = {};
	var pendingBatchResolvers = {};
	var batchReqSeq = 0;
	var bridgeHydrated = false;
	var bridgeHydrateWaiters = [];

	function markBridgeHydrated() {
		if (bridgeHydrated) return;
		bridgeHydrated = true;
		var list = bridgeHydrateWaiters.slice();
		bridgeHydrateWaiters.length = 0;
		for (var i = 0; i < list.length; i++) {
			try { list[i](); } catch (e) {}
		}
	}

	function isBridgePresent() {
		if (bridgeHydrated) return true;
		try {
			return !!(typeof document !== 'undefined' && document.documentElement &&
				document.documentElement.getAttribute && document.documentElement.getAttribute('data-cstpp-bridge') === '1');
		} catch (e) {
			return false;
		}
	}

	function waitForBridgeHydration(maxWaitMs) {
		if (bridgeHydrated || !isBridgePresent()) return Promise.resolve();
		return new Promise(function (resolve) {
			var settled = false;
			var done = function () {
				if (settled) return;
				settled = true;
				resolve();
			};
			bridgeHydrateWaiters.push(done);
			setTimeout(done, typeof maxWaitMs === 'number' ? maxWaitMs : 2500);
		});
	}

	// --- Compact Gyro v3 Codec (~3x smaller than v2 JSON, higher angular precision via Smallest-Three) ---
	// Frame layout: 48 bits = 6 bytes = 8 Base64 chars per frame:
	//   w0 (24b) = (dt [13b, 0..8191ms] << 11) | (aQ + 1023 [11b, 0..2046])
	//   w1 (24b) = (largestIdx [2b, 0..3] << 22) | ((bQ + 1023) [11b] << 11) | (cQ + 1023 [11b])
	// Ori pairs layout: 2 ASCII chars 'A'..'X' (65..88) per [o0, o1] move pair.
	var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
	var B64_DEC = (function () {
		var lut = new Int8Array(128);
		for (var i = 0; i < 128; i++) lut[i] = -1;
		for (var j = 0; j < 64; j++) lut[B64_CHARS.charCodeAt(j)] = j;
		return lut;
	})();
	var GYRO_Q_SCALE = 1023 * Math.SQRT2;
	var GYRO_INV_Q_SCALE = Math.SQRT1_2 / 1023;
	var GYRO_DEADBAND_DOT = Math.cos(0.5 * Math.PI / 180 / 2); // 0.5 deg rotation threshold

	function encodeGyroFrameInto(chunks, dt, qx, qy, qz, qw) {
		var len = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
		if (len > 1e-6) {
			qx /= len; qy /= len; qz /= len; qw /= len;
		} else {
			qx = 0; qy = 0; qz = 0; qw = 1;
		}
		var ax = Math.abs(qx), ay = Math.abs(qy), az = Math.abs(qz), aw = Math.abs(qw);
		var idx = 3, sign = qw < 0 ? -1 : 1, maxV = aw;
		if (ax > maxV) { maxV = ax; idx = 0; sign = qx < 0 ? -1 : 1; }
		if (ay > maxV) { maxV = ay; idx = 1; sign = qy < 0 ? -1 : 1; }
		if (az > maxV) { maxV = az; idx = 2; sign = qz < 0 ? -1 : 1; }

		var a, b, c;
		if (idx === 0) { a = qy * sign; b = qz * sign; c = qw * sign; }
		else if (idx === 1) { a = qx * sign; b = qz * sign; c = qw * sign; }
		else if (idx === 2) { a = qx * sign; b = qy * sign; c = qw * sign; }
		else { a = qx * sign; b = qy * sign; c = qz * sign; }

		var aQ = Math.round(a * GYRO_Q_SCALE);
		var bQ = Math.round(b * GYRO_Q_SCALE);
		var cQ = Math.round(c * GYRO_Q_SCALE);
		if (aQ < -1023) aQ = -1023; else if (aQ > 1023) aQ = 1023;
		if (bQ < -1023) bQ = -1023; else if (bQ > 1023) bQ = 1023;
		if (cQ < -1023) cQ = -1023; else if (cQ > 1023) cQ = 1023;

		var dtC = dt < 0 ? 0 : (dt > 8191 ? 8191 : (dt | 0));
		var w0 = (dtC << 11) | (aQ + 1023);
		var w1 = (idx << 22) | ((bQ + 1023) << 11) | (cQ + 1023);

		chunks.push(
			B64_CHARS.charAt((w0 >>> 18) & 63) +
			B64_CHARS.charAt((w0 >>> 12) & 63) +
			B64_CHARS.charAt((w0 >>> 6) & 63) +
			B64_CHARS.charAt(w0 & 63) +
			B64_CHARS.charAt((w1 >>> 18) & 63) +
			B64_CHARS.charAt((w1 >>> 12) & 63) +
			B64_CHARS.charAt((w1 >>> 6) & 63) +
			B64_CHARS.charAt(w1 & 63)
		);
	}

	function packGyroFramesV3(flatFrames) {
		if (!Array.isArray(flatFrames) || flatFrames.length < 5) return '';
		var n = Math.floor(flatFrames.length / 5);
		var chunks = [];
		var prevT = 0;
		var hasPrev = false;
		var prevQx = 0, prevQy = 0, prevQz = 0, prevQw = 1;
		var hasPending = false;
		var pendT = 0, pendQx = 0, pendQy = 0, pendQz = 0, pendQw = 1;

		function emitPoint(t, qx, qy, qz, qw) {
			t = Math.max(hasPrev ? prevT : 0, Math.round(t));
			if (!hasPrev) {
				while (t - prevT > 8191) {
					encodeGyroFrameInto(chunks, 8191, qx, qy, qz, qw);
					prevT += 8191;
				}
				encodeGyroFrameInto(chunks, t - prevT, qx, qy, qz, qw);
				prevT = t;
				prevQx = qx; prevQy = qy; prevQz = qz; prevQw = qw;
				hasPrev = true;
				return;
			}
			var dt = t - prevT;
			while (dt > 8191) {
				encodeGyroFrameInto(chunks, 8191, prevQx, prevQy, prevQz, prevQw);
				prevT += 8191;
				dt -= 8191;
			}
			encodeGyroFrameInto(chunks, dt, qx, qy, qz, qw);
			prevT = t;
			prevQx = qx; prevQy = qy; prevQz = qz; prevQw = qw;
		}

		for (var i = 0; i < n; i++) {
			var base = i * 5;
			var t = flatFrames[base];
			var x = flatFrames[base + 1];
			var y = flatFrames[base + 2];
			var z = flatFrames[base + 3];
			var w = flatFrames[base + 4];
			var len = Math.sqrt(x * x + y * y + z * z + w * w);
			if (len > 1e-6) { x /= len; y /= len; z /= len; w /= len; }
			else { x = 0; y = 0; z = 0; w = 1; }

			if (!hasPrev) {
				emitPoint(t, x, y, z, w);
				continue;
			}
			var dot = Math.abs(x * prevQx + y * prevQy + z * prevQz + w * prevQw);
			if (dot >= GYRO_DEADBAND_DOT) {
				hasPending = true;
				pendT = t; pendQx = x; pendQy = y; pendQz = z; pendQw = w;
			} else {
				if (hasPending) {
					emitPoint(pendT, pendQx, pendQy, pendQz, pendQw);
					hasPending = false;
				}
				emitPoint(t, x, y, z, w);
			}
		}
		if (hasPending) {
			emitPoint(pendT, pendQx, pendQy, pendQz, pendQw);
		}
		return chunks.join('');
	}

	function unpackGyroFramesV3(b64) {
		if (typeof b64 !== 'string' || b64.length < 8) return [];
		var n = Math.floor(b64.length / 8);
		var out = new Array(n * 5);
		var curT = 0;
		var outLen = 0;
		for (var i = 0; i < n; i++) {
			var p = i * 8;
			var c0 = b64.charCodeAt(p), c1 = b64.charCodeAt(p + 1), c2 = b64.charCodeAt(p + 2), c3 = b64.charCodeAt(p + 3);
			var c4 = b64.charCodeAt(p + 4), c5 = b64.charCodeAt(p + 5), c6 = b64.charCodeAt(p + 6), c7 = b64.charCodeAt(p + 7);
			if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128 || c4 >= 128 || c5 >= 128 || c6 >= 128 || c7 >= 128) break;
			var d0 = B64_DEC[c0], d1 = B64_DEC[c1], d2 = B64_DEC[c2], d3 = B64_DEC[c3];
			var d4 = B64_DEC[c4], d5 = B64_DEC[c5], d6 = B64_DEC[c6], d7 = B64_DEC[c7];
			if ((d0 | d1 | d2 | d3 | d4 | d5 | d6 | d7) < 0) break;

			var w0 = (d0 << 18) | (d1 << 12) | (d2 << 6) | d3;
			var w1 = (d4 << 18) | (d5 << 12) | (d6 << 6) | d7;

			var dt = w0 >>> 11;
			var a = ((w0 & 2047) - 1023) * GYRO_INV_Q_SCALE;
			var idx = w1 >>> 22;
			var b = (((w1 >>> 11) & 2047) - 1023) * GYRO_INV_Q_SCALE;
			var c = ((w1 & 2047) - 1023) * GYRO_INV_Q_SCALE;
			var largest = Math.sqrt(Math.max(0, 1 - a * a - b * b - c * c));

			var qx, qy, qz, qw;
			if (idx === 0) { qx = largest; qy = a; qz = b; qw = c; }
			else if (idx === 1) { qx = a; qy = largest; qz = b; qw = c; }
			else if (idx === 2) { qx = a; qy = b; qz = largest; qw = c; }
			else { qx = a; qy = b; qz = c; qw = largest; }

			curT += dt;
			out[outLen++] = curT;
			out[outLen++] = qx * 1000;
			out[outLen++] = qy * 1000;
			out[outLen++] = qz * 1000;
			out[outLen++] = qw * 1000;
		}
		if (outLen !== out.length) out.length = outLen;
		return out;
	}

	function packGyroOrisV3(oris) {
		if (!Array.isArray(oris) || oris.length === 0) return '';
		var out = new Array(oris.length);
		for (var i = 0; i < oris.length; i++) {
			var p = oris[i];
			var o0 = Array.isArray(p) ? p[0] : p;
			var o1 = Array.isArray(p) ? p[1] : p;
			o0 = (typeof o0 === 'number' && o0 >= 0 && o0 < 24) ? (o0 | 0) : 0;
			o1 = (typeof o1 === 'number' && o1 >= 0 && o1 < 24) ? (o1 | 0) : 0;
			out[i] = String.fromCharCode(65 + o0, 65 + o1);
		}
		return out.join('');
	}

	function unpackGyroOrisV3(str) {
		if (typeof str !== 'string' || str.length < 2) return [];
		var n = Math.floor(str.length / 2);
		var out = new Array(n);
		for (var i = 0; i < n; i++) {
			var o0 = str.charCodeAt(i * 2) - 65;
			var o1 = str.charCodeAt(i * 2 + 1) - 65;
			out[i] = [
				(o0 >= 0 && o0 < 24) ? o0 : 0,
				(o1 >= 0 && o1 < 24) ? o1 : 0
			];
		}
		return out;
	}

	function isPackedGyroV3(obj) {
		return !!(obj && obj.v === 3 && !Array.isArray(obj.frames) && !Array.isArray(obj.oris));
	}

	function packGyroRecord(raw) {
		if (!raw || typeof raw !== 'object') return raw;
		if (isPackedGyroV3(raw)) return raw;
		var packed = { v: 3 };
		var cOri = (typeof raw.centerOri === 'number' ? raw.centerOri : (raw.c || 0)) | 0;
		var iOri = (typeof raw.initOri === 'number' ? raw.initOri : (raw.i || 0)) | 0;
		var eOri = (typeof raw.endOri === 'number' ? raw.endOri : (raw.e || 0)) | 0;
		var inspMs = Math.max(0, Math.round(typeof raw.inspMs === 'number' ? raw.inspMs : (raw.d || 0)));
		if (cOri) packed.c = cOri;
		if (iOri) packed.i = iOri;
		if (eOri) packed.e = eOri;
		if (inspMs > 0) packed.d = inspMs;

		var oStr = typeof raw.o === 'string' ? raw.o : packGyroOrisV3(raw.oris);
		if (oStr) packed.o = oStr;

		var fStr = typeof raw.f === 'string' ? raw.f : packGyroFramesV3(raw.frames);
		if (fStr) packed.f = fStr;
		return packed;
	}

	function unpackGyroRecord(raw, skipFrames) {
		if (!raw || typeof raw !== 'object') return null;
		if (!isPackedGyroV3(raw)) return raw;
		return {
			v: 3,
			centerOri: raw.c || 0,
			initOri: raw.i || 0,
			endOri: raw.e || 0,
			inspMs: raw.d || 0,
			oris: unpackGyroOrisV3(raw.o),
			frames: skipFrames ? null : unpackGyroFramesV3(raw.f)
		};
	}

	function makeSolSig(solStr) {
		var m = String(solStr || '').trim().replace(/\s+/g, ' ');
		return m ? (m.slice(0, 120) + '#' + m.length) : '';
	}

	function makeSolveKey(scramble, solStr) {
		var s = String(scramble || '').trim().replace(/\s+/g, ' ');
		return s + '||' + makeSolSig(solStr);
	}

	function indexGyroKey(key, packed) {
		if (!key || !packed) return;
		var sep = key.indexOf('||');
		if (sep >= 0) {
			var scr = key.slice(0, sep).trim().replace(/\s+/g, ' ');
			var sig = key.slice(sep + 2);
			if (sig) gyroBySolSig[sig] = packed;
			if (scr) {
				if (!gyroByScramble[scr]) gyroByScramble[scr] = [];
				var arr = gyroByScramble[scr];
				var updated = false;
				for (var i = 0; i < arr.length; i++) {
					if (arr[i].key === key) { arr[i].rec = packed; updated = true; break; }
				}
				if (!updated) arr.push({ key: key, rec: packed });
			}
		}
	}

	function countRawSolMovesQuick(solStr) {
		if (!solStr || typeof solStr !== 'string') return 0;
		var m = solStr.trim().match(/\S+/g);
		return m ? m.length : 0;
	}

	function getGyroOriCountQuick(packed) {
		if (!packed || typeof packed !== 'object') return 0;
		if (typeof packed.o === 'string') return Math.floor(packed.o.length / 2);
		if (Array.isArray(packed.oris)) return packed.oris.length;
		return 0;
	}

	function saveSolveGyro(scramble, solStr, data) {
		if (!data || !solStr) return;
		var key = makeSolveKey(scramble, solStr);
		var packed = packGyroRecord(data);
		gyroSolveStore[key] = packed;
		indexGyroKey(key, packed);
		try {
			window.postMessage({
				__cstppBridge: true,
				type: 'save_gyro_solve',
				data: { key: key, data: packed }
			}, '*');
		} catch (e) {}
	}

	function getSolveGyro(scramble, solStr, skipFrames) {
		if (!solStr) return null;
		var key = makeSolveKey(scramble, solStr);
		var raw = gyroSolveStore[key];
		if (!raw) {
			var sig = makeSolSig(solStr);
			if (sig) raw = gyroBySolSig[sig];
		}
		if (!raw && scramble) {
			var normScr = String(scramble || '').trim().replace(/\s+/g, ' ');
			var cands = normScr ? gyroByScramble[normScr] : null;
			if (cands && cands.length > 0) {
				var targetCnt = countRawSolMovesQuick(solStr);
				var best = null;
				for (var ci = cands.length - 1; ci >= 0; ci--) {
					var oCnt = getGyroOriCountQuick(cands[ci].rec);
					if (targetCnt > 0 && oCnt === targetCnt) {
						best = cands[ci].rec;
						break;
					}
				}
				if (!best && cands.length === 1) best = cands[0].rec;
				raw = best;
			}
		}
		return raw ? unpackGyroRecord(raw, skipFrames) : null;
	}

	function normalizeEntryPairs(raw) {
		if (!raw) return [];
		if (typeof raw === 'string') {
			try { raw = JSON.parse(raw); } catch (e) { return []; }
		}
		if (Array.isArray(raw)) return raw;
		if (raw && typeof raw === 'object') {
			var out = [];
			for (var k in raw) {
				if (Object.prototype.hasOwnProperty.call(raw, k)) out.push([k, raw[k]]);
			}
			return out;
		}
		return [];
	}

	function exportAllGyroEntries() {
		var out = [];
		for (var k in gyroSolveStore) {
			if (Object.prototype.hasOwnProperty.call(gyroSolveStore, k) && gyroSolveStore[k]) {
				out.push([k, packGyroRecord(gyroSolveStore[k])]);
			}
		}
		return out;
	}

	function importGyroEntries(entries) {
		var list = normalizeEntryPairs(entries);
		if (!list.length) return Promise.resolve(0);
		var batchMap = {};
		var count = 0;
		for (var i = 0; i < list.length; i++) {
			var pair = list[i];
			if (Array.isArray(pair) && typeof pair[0] === 'string' && pair[0] && pair[1] && typeof pair[1] === 'object') {
				var packed = packGyroRecord(pair[1]);
				gyroSolveStore[pair[0]] = packed;
				indexGyroKey(pair[0], packed);
				batchMap[pair[0]] = packed;
				count++;
			}
		}
		if (count === 0) return Promise.resolve(0);
		emit('gyroStoreUpdated', count);
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function () {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				resolve(count);
			};
			pendingBatchResolvers[reqId] = finish;
			var gyroTimeoutMs = isBridgePresent() ? Math.min(20000, Math.max(8000, count * 25)) : 200;
			setTimeout(finish, gyroTimeoutMs);
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'save_gyro_batch',
					data: { reqId: reqId, map: batchMap }
				}, '*');
			} catch (e) {
				finish();
			}
		});
	}

	function saveReconEdit(scramble, solStr, editRecord) {
		if (!solStr || !editRecord || !Array.isArray(editRecord.moves)) return false;
		var key = makeSolveKey(scramble, solStr);
		var sig = makeSolSig(solStr);
		var payload = {
			v: 1,
			moves: editRecord.moves.map(function (m) {
				return { s: String(m.s || m.str || ''), t: Math.max(0, Math.round(m.t != null ? m.t : (m.ts || 0))), i: m.i || m.isInspection ? 1 : 0 };
			})
		};
		reconEditStore[key] = payload;
		if (sig) reconEditBySolSig[sig] = payload;
		try {
			window.postMessage({
				__cstppBridge: true,
				type: 'save_recon_edit',
				data: { key: key, data: payload }
			}, '*');
		} catch (e) {}
		emit('reconEditUpdated', key);
		return true;
	}

	function getReconEdit(scramble, solStr) {
		if (!solStr) return null;
		var key = makeSolveKey(scramble, solStr);
		var rec = reconEditStore[key];
		if (!rec) {
			var sig = makeSolSig(solStr);
			if (sig) rec = reconEditBySolSig[sig];
		}
		return rec || null;
	}

	function deleteReconEdit(scramble, solStr) {
		if (!solStr) return false;
		var key = makeSolveKey(scramble, solStr);
		var sig = makeSolSig(solStr);
		var existed = !!(reconEditStore[key] || (sig && reconEditBySolSig[sig]));
		delete reconEditStore[key];
		if (sig) delete reconEditBySolSig[sig];
		try {
			window.postMessage({
				__cstppBridge: true,
				type: 'delete_recon_edit',
				data: { key: key }
			}, '*');
		} catch (e) {}
		emit('reconEditUpdated', key);
		return existed;
	}

	function exportAllReconEdits() {
		var out = [];
		for (var k in reconEditStore) {
			if (Object.prototype.hasOwnProperty.call(reconEditStore, k) && reconEditStore[k]) {
				out.push([k, reconEditStore[k]]);
			}
		}
		return out;
	}

	function importReconEdits(entries) {
		var list = normalizeEntryPairs(entries);
		if (!list.length) return Promise.resolve(0);
		var batch = {};
		var cnt = 0;
		for (var i = 0; i < list.length; i++) {
			var p = list[i];
			if (Array.isArray(p) && typeof p[0] === 'string' && p[0] && p[1] && Array.isArray(p[1].moves)) {
				reconEditStore[p[0]] = p[1];
				var sep = p[0].indexOf('||');
				if (sep >= 0) reconEditBySolSig[p[0].slice(sep + 2)] = p[1];
				batch[p[0]] = p[1];
				cnt++;
			}
		}
		if (!cnt) return Promise.resolve(0);
		emit('reconEditUpdated', cnt);
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function () {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				resolve(cnt);
			};
			pendingBatchResolvers[reqId] = finish;
			var reconTimeoutMs = isBridgePresent() ? Math.min(15000, Math.max(5000, cnt * 25)) : 200;
			setTimeout(finish, reconTimeoutMs);
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'save_recon_edit_batch',
					data: { reqId: reqId, map: batch }
				}, '*');
			} catch (e) {
				finish();
			}
		});
	}

	function makeInspKey(timeObj) {
		if (!timeObj) return '';
		var ts = (typeof timeObj[3] === 'number' && timeObj[3] > 0) ? String(Math.round(timeObj[3])) : '';
		var scr = String(timeObj[1] || '').trim().replace(/\s+/g, ' ');
		var ms = (timeObj[0] && typeof timeObj[0][1] === 'number') ? String(Math.round(timeObj[0][1])) : '';
		if (ts && scr) return ts + '|' + scr.slice(0, 80) + '|' + ms;
		if (timeObj[4] && timeObj[4][0]) return 's|' + makeSolSig(timeObj[4][0]);
		return scr ? ('x|' + scr.slice(0, 80) + '|' + ms) : '';
	}

	function saveSolveInsp(timeObj, inspMs) {
		if (!timeObj || typeof inspMs !== 'number' || !isFinite(inspMs) || inspMs < 0) return;
		var ms = Math.round(inspMs);
		var key = makeInspKey(timeObj);
		if (!key) return;
		inspTimeStore[key] = ms;
		if (timeObj[4] && timeObj[4][0]) {
			var sSig = makeSolSig(timeObj[4][0]);
			if (sSig) inspBySolSig[sSig] = ms;
		}
		try {
			window.postMessage({
				__cstppBridge: true,
				type: 'save_insp_solve',
				data: { key: key, ms: ms }
			}, '*');
		} catch (e) {}
		emit('inspStoreUpdated', 1);
	}

	function getSolveInsp(timeObj) {
		if (!timeObj) return -1;
		var key = makeInspKey(timeObj);
		if (key && Object.prototype.hasOwnProperty.call(inspTimeStore, key)) {
			return inspTimeStore[key];
		}
		if (timeObj[4] && timeObj[4][0]) {
			var sSig = makeSolSig(timeObj[4][0]);
			if (sSig && Object.prototype.hasOwnProperty.call(inspBySolSig, sSig)) {
				return inspBySolSig[sSig];
			}
		}
		return -1;
	}

	function exportAllInspEntries() {
		var out = [];
		for (var k in inspTimeStore) {
			if (Object.prototype.hasOwnProperty.call(inspTimeStore, k) && typeof inspTimeStore[k] === 'number') {
				out.push([k, inspTimeStore[k]]);
			}
		}
		return out;
	}

	function importInspEntries(entries, returnPromise) {
		var list = normalizeEntryPairs(entries);
		if (!list.length) {
			return returnPromise ? Promise.resolve(0) : 0;
		}
		var batch = {};
		var cnt = 0;
		for (var i = 0; i < list.length; i++) {
			var p = list[i];
			if (Array.isArray(p) && typeof p[0] === 'string' && p[0] && typeof p[1] === 'number' && isFinite(p[1]) && p[1] >= 0) {
				var ms = Math.round(p[1]);
				inspTimeStore[p[0]] = ms;
				if (p[0].indexOf('s|') === 0) inspBySolSig[p[0].slice(2)] = ms;
				batch[p[0]] = ms;
				cnt++;
			}
		}
		if (cnt === 0) {
			return returnPromise ? Promise.resolve(0) : 0;
		}
		emit('inspStoreUpdated', cnt);
		if (!returnPromise) {
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'save_insp_batch',
					data: { map: batch }
				}, '*');
			} catch (e) {}
			return cnt;
		}
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function () {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				resolve(cnt);
			};
			pendingBatchResolvers[reqId] = finish;
			var inspTimeoutMs = isBridgePresent() ? Math.min(20000, Math.max(8000, cnt * 20)) : 200;
			setTimeout(finish, inspTimeoutMs);
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'save_insp_batch',
					data: { reqId: reqId, map: batch }
				}, '*');
			} catch (e) {
				finish();
			}
		});
	}

	// Native csTimer [?] option help registrar:
	// csTimer's kernel.js automatically attaches <span class="click opthelp" data="KEY"> [?] </span>
	// whenever $('strong[data="opt_' + KEY + '"]') exists in the DOM!
	var optHelpRegistry = {};
	var optHelpContainer = null;

	function registerOptionHelp(key, title, helpText) {
		if (!key || !helpText) return;
		optHelpRegistry[key] = { title: title || key, text: helpText };
		if (typeof document === 'undefined' || !document.createElement || !document.body) return;
		if (!optHelpContainer) {
			optHelpContainer = document.getElementById('cstpp-opt-helps');
			if (!optHelpContainer) {
				optHelpContainer = document.createElement('ul');
				optHelpContainer.id = 'cstpp-opt-helps';
				optHelpContainer.style.display = 'none';
				document.body.appendChild(optHelpContainer);
			}
		}
		var existing = null;
		if (optHelpContainer.querySelector) {
			existing = optHelpContainer.querySelector('strong[data="opt_' + key + '"]');
		}
		if (existing && existing.parentNode) {
			existing.parentNode.innerHTML = '';
			var stE = document.createElement('strong');
			stE.setAttribute('data', 'opt_' + key);
			stE.textContent = title || key;
			existing.parentNode.appendChild(stE);
			existing.parentNode.appendChild(document.createTextNode('. ' + helpText));
			return;
		}
		var li = document.createElement('li');
		var st = document.createElement('strong');
		st.setAttribute('data', 'opt_' + key);
		st.textContent = title || key;
		li.appendChild(st);
		li.appendChild(document.createTextNode('. ' + helpText));
		optHelpContainer.appendChild(li);
	}

	// Real pre-solve WCA inspection duration tracker + Custom Inspection Time (1..600s)
	var inspStartWall = 0;
	var realInspStartCs = 0;
	var inspActive = false;
	var inspStartShifted = false;
	var inspLastRawStart = 0;
	var inspRawStartAt = 0;
	var pendingInspMs = -1;
	var pendingInspExpireTimer = null;
	var inspCountupRaf = 0;
	var origTimerStartTimeFn = null;

	function getCsNow() {
		if (typeof $ !== 'undefined' && typeof $.now === 'function') {
			return $.now();
		}
		if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
			return Math.floor(performance.now());
		}
		return Date.now();
	}

	function getCustomInspectionSec() {
		var raw = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('cstppInsTime', 15) : 15;
		var n = parseInt(raw, 10);
		if (!isFinite(n) || n < 1) return 15;
		if (n > 600) return 600;
		return n;
	}

	function getRealInspectionElapsedMs(nowCs) {
		if (realInspStartCs > 0) {
			var cur = typeof nowCs === 'number' ? nowCs : getCsNow();
			return Math.max(0, cur - realInspStartCs);
		}
		if (inspStartWall > 0) {
			return Math.max(0, Date.now() - inspStartWall);
		}
		return -1;
	}

	function clearPendingInspExpireTimer() {
		if (pendingInspExpireTimer) {
			clearTimeout(pendingInspExpireTimer);
			pendingInspExpireTimer = null;
		}
	}

	function stopInspCountupOverlay() {
		if (inspCountupRaf) {
			if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(inspCountupRaf);
			else clearTimeout(inspCountupRaf);
			inspCountupRaf = 0;
		}
	}

	function startInspCountupOverlay() {
		stopInspCountupOverlay();
		var sec = getCustomInspectionSec();
		if (sec === 15) return;
		var useInsProp = (typeof kernel !== 'undefined' && kernel.getProp) ? String(kernel.getProp('useIns', 'n') || 'n') : 'n';
		if (!/^[ab]p$/.test(useInsProp)) return;
		if (typeof kernel !== 'undefined' && kernel.getProp && kernel.getProp('timeU') === 'n') return;
		var applyCountupText = function () {
			if (!inspActive) return false;
			var elMs = getRealInspectionElapsedMs();
			if (elMs >= 0 && elMs < sec * 1000) {
				var wantTxt = String(Math.floor(elMs / 1000));
				try {
					var candidates = [];
					if (document.querySelector) {
						var rightActive = document.querySelector('#multiphase .activetimer');
						if (rightActive) candidates.push(rightActive);
						var anyActive = document.querySelector('.activetimer');
						if (anyActive && candidates.indexOf(anyActive) === -1) candidates.push(anyActive);
					}
					var mp = document.getElementById('multiphase');
					if (mp && mp.firstElementChild && candidates.indexOf(mp.firstElementChild) === -1) {
						candidates.push(mp.firstElementChild);
					}
					var lcd = document.getElementById('lcd');
					if (lcd) {
						if (lcd.querySelectorAll) {
							var spans = lcd.querySelectorAll('span');
							if (spans && spans.length && candidates.indexOf(spans[0]) === -1) candidates.push(spans[0]);
						}
						if (candidates.indexOf(lcd) === -1) candidates.push(lcd);
					}
					for (var c = 0; c < candidates.length; c++) {
						var el = candidates[c];
						if (!el || el.textContent === undefined) continue;
						var curTxt = String(el.textContent || '').trim();
						if (/^-?\d+$/.test(curTxt)) {
							if (curTxt !== wantTxt) el.textContent = wantTxt;
							break;
						}
					}
				} catch (e) {}
			}
			return true;
		};
		var tick = function () {
			if (!applyCountupText()) {
				inspCountupRaf = 0;
				return;
			}
			if (typeof requestAnimationFrame === 'function') {
				inspCountupRaf = requestAnimationFrame(tick);
			} else {
				inspCountupRaf = setTimeout(tick, 50);
			}
		};
		applyCountupText();
		if (typeof requestAnimationFrame === 'function') {
			inspCountupRaf = requestAnimationFrame(tick);
		} else {
			inspCountupRaf = setTimeout(tick, 50);
		}
	}

	function setPendingInspectionMs(ms) {
		if (typeof ms === 'number' && isFinite(ms) && ms >= 0) {
			clearPendingInspExpireTimer();
			pendingInspMs = Math.round(ms);
			inspStartWall = 0;
			realInspStartCs = 0;
			inspActive = false;
			inspStartShifted = false;
			stopInspCountupOverlay();
		}
	}

	function clearPendingInspection() {
		clearPendingInspExpireTimer();
		stopInspCountupOverlay();
		pendingInspMs = -1;
		inspStartWall = 0;
		realInspStartCs = 0;
		inspActive = false;
		inspStartShifted = false;
	}

	function hasPendingInspection() {
		return pendingInspMs >= 0;
	}

	function commitPendingInspection(timeRow) {
		clearPendingInspExpireTimer();
		if (pendingInspMs < 0) return -1;
		var msToSave = pendingInspMs;
		pendingInspMs = -1;
		if (timeRow) saveSolveInsp(timeRow, msToSave);
		return msToSave;
	}

	var inspAddedArrays = (typeof WeakSet === 'function') ? new WeakSet() : null;

	function isInspInSolveTimeEnabled() {
		return (typeof kernel !== 'undefined' && kernel.getProp) ? !!kernel.getProp('cstppInspInTime', false) : false;
	}

	function markInspAddedToTimeArr(timeArr) {
		if (!Array.isArray(timeArr)) return;
		if (inspAddedArrays) inspAddedArrays.add(timeArr);
		else {
			try { Object.defineProperty(timeArr, '_cstppInspAdded', { value: true, enumerable: false, configurable: true }); } catch (e) {}
		}
	}

	function applyInspectionToTimeArr(timeArr) {
		if (!isInspInSolveTimeEnabled()) return false;
		if (!Array.isArray(timeArr) || timeArr.length < 2) return false;
		if (inspAddedArrays ? inspAddedArrays.has(timeArr) : !!timeArr._cstppInspAdded) return false;
		if (typeof timeArr[1] !== 'number' || !isFinite(timeArr[1]) || timeArr[1] <= 0) return false;
		if (pendingInspMs <= 0) return false;
		var addMs = Math.round(pendingInspMs);
		for (var i = 1; i < timeArr.length; i++) {
			if (typeof timeArr[i] === 'number' && isFinite(timeArr[i])) {
				timeArr[i] += addMs;
			}
		}
		markInspAddedToTimeArr(timeArr);
		return true;
	}

	function installInspectionTracker() {
		if (CSTPP._inspTrackerInstalled || typeof kernel === 'undefined' || !kernel.regListener) return;
		CSTPP._inspTrackerInstalled = true;

		if (typeof kernel.regProp === 'function') {
			registerOptionHelp(
				'cstppInsTime',
				L('Inspection duration (sec)', 'Длительность инспекции (сек)', 'Duración de inspección (seg)', 'インスペクション時間 (秒)'),
				L(
					'Sets a custom WCA inspection duration (1 to 600 seconds, default 15). Automatically adjusts countdown display and +2 / DNF thresholds (N and N+2 sec) across all timer input modes.',
					'Задаёт собственную длительность инспекции WCA (от 1 до 600 секунд, по умолчанию 15). Пороги +2 и DNF (N и N+2 сек) и обратный отсчёт автоматически подстраиваются для всех режимов таймера.',
					'Define una duración personalizada de inspección WCA (de 1 a 600 segundos, por defecto 15). Ajusta automáticamente la cuenta regresiva y los límites de +2 / DNF (N y N+2 seg) en todos los modos.',
					'WCAインスペクション時間をカスタム設定します（1〜600秒、初期値15秒）。すべてのタイマー入力モードでカウントダウン表示と+2/DNFしきい値（N秒・N+2秒）が自動調整されます。'
				)
			);
			kernel.regProp(
				'timer',
				'cstppInsTime',
				2,
				L('Inspection duration (sec)', 'Длительность инспекции (сек)', 'Duración de inspección (seg)', 'インスペクション時間 (秒)'),
				[15, 1, 600],
				1
			);
		}

		// Wrap kernel.pushSignal('time', ...) so SmartCube, Virtual Cube, Stackmat, Stackmat Sim & BT timer
		// add elapsed inspection time to the final recorded solve time when cstppInspInTime is enabled.
		if (typeof kernel.pushSignal === 'function' && !kernel._cstppPushSignalWrapped) {
			var origPushSignal = kernel.pushSignal;
			kernel._cstppPushSignalWrapped = true;
			kernel.pushSignal = function (sig, val) {
				if (sig === 'time' && val && isInspInSolveTimeEnabled() && pendingInspMs > 0) {
					var targetArr = null;
					if (Array.isArray(val) && typeof val[0] === 'number') {
						targetArr = val;
					} else if (Array.isArray(val) && Array.isArray(val[2])) {
						targetArr = val[2];
					}
					if (targetArr && applyInspectionToTimeArr(targetArr)) {
						if (typeof timer !== 'undefined') {
							if (typeof timer.curTime === 'function' && timer.curTime() !== targetArr) {
								timer.curTime(targetArr);
							}
							if (typeof timer.hardTime === 'function' &&
								kernel.getProp && 'sb'.indexOf(String(kernel.getProp('input', '') || '')) !== -1) {
								timer.hardTime(targetArr[1]);
							}
							if (timer.lcd && typeof timer.lcd.fixDisplay === 'function') {
								try { timer.lcd.fixDisplay(false, true); } catch (e) {}
							}
						}
					}
				}
				return origPushSignal.apply(this, arguments);
			};
		}

		// Wrap timer.startTime so Custom Inspection Time shifts csTimer's internal 15s reference seamlessly
		// whether a timer module calls startTime() before status(-3) (keyboard/virtual) or after status(-2/-3) (smartcube/stackmat/bt).
		if (typeof timer !== 'undefined' && typeof timer.startTime === 'function' && !timer._cstppStartTimeWrapped) {
			origTimerStartTimeFn = timer.startTime;
			timer._cstppStartTimeWrapped = true;
			timer.startTime = function (val) {
				if (arguments.length > 0 && typeof val === 'number' && isFinite(val)) {
					var nowCs = getCsNow();
					inspLastRawStart = val;
					inspRawStartAt = nowCs;
					if (inspActive && !inspStartShifted) {
						var sec = getCustomInspectionSec();
						var shift = (sec - 15) * 1000;
						realInspStartCs = val;
						inspStartShifted = true;
						if (shift !== 0) {
							return origTimerStartTimeFn.call(this, val + shift);
						}
					}
				}
				return origTimerStartTimeFn.apply(this, arguments);
			};
		}

		kernel.regListener('cstppInspSt', 'timerStatus', function (sig, st) {
			var useIns = (typeof timer !== 'undefined' && typeof timer.checkUseIns === 'function')
				? !!timer.checkUseIns() : false;
			if (st === -3 || (st === -2 && useIns && !inspActive)) {
				clearPendingInspExpireTimer();
				var nowCs = getCsNow();
				var sec = getCustomInspectionSec();
				var shift = (sec - 15) * 1000;
				inspActive = true;
				inspStartShifted = false;
				inspStartWall = Date.now();
				realInspStartCs = nowCs;
				pendingInspMs = -1;
				if (origTimerStartTimeFn) {
					var curSt = origTimerStartTimeFn.call(timer);
					var justSet = (Math.abs(nowCs - inspRawStartAt) < 80 && Math.abs(curSt - inspLastRawStart) < 10) ||
						(typeof curSt === 'number' && Math.abs(nowCs - curSt) < 80);
					if (justSet && typeof curSt === 'number' && isFinite(curSt)) {
						realInspStartCs = curSt;
						inspStartShifted = true;
						if (shift !== 0) {
							origTimerStartTimeFn.call(timer, curSt + shift);
						}
					}
				}
				startInspCountupOverlay();
			} else if (st === -2) {
				clearPendingInspExpireTimer();
			} else if (st >= 1) {
				clearPendingInspExpireTimer();
				stopInspCountupOverlay();
				if (pendingInspMs < 0) {
					var elMs = getRealInspectionElapsedMs();
					if (elMs >= 0) pendingInspMs = Math.round(elMs);
				}
				inspActive = false;
				inspStartShifted = false;
				realInspStartCs = 0;
				inspStartWall = 0;
			} else if (st === 0) {
				// Keyboard timer sets status(0) right after populating curTime[1] and right BEFORE calling local pushSignal('time', curTime)
				if (typeof timer !== 'undefined' && typeof timer.curTime === 'function') {
					var ct0 = timer.curTime();
					if (applyInspectionToTimeArr(ct0) && timer.lcd && typeof timer.lcd.renderUtil === 'function') {
						timer.lcd.renderUtil();
					}
				}
			} else if (st === -1) {
				stopInspCountupOverlay();
				inspActive = false;
				inspStartShifted = false;
				realInspStartCs = 0;
				inspStartWall = 0;
				// If a solve was aborted via Esc (no timestd signal follows), expire stale pendingInspMs cleanly
				if (pendingInspMs >= 0) {
					clearPendingInspExpireTimer();
					pendingInspExpireTimer = setTimeout(function () {
						pendingInspExpireTimer = null;
						pendingInspMs = -1;
					}, 120);
				}
			}
		});
		kernel.regListener('cstppInspSave', 'timestd', function (sig, val) {
			clearPendingInspExpireTimer();
			if (val && pendingInspMs >= 0) {
				commitPendingInspection(val);
			} else {
				pendingInspMs = -1;
			}
		});
	}

	function getLocale() {
		var langStr = '';
		if (typeof LANG_CUR !== 'undefined' && LANG_CUR) langStr = String(LANG_CUR);
		else if (typeof kernel !== 'undefined' && kernel.getProp) langStr = String(kernel.getProp('lang', '') || '');
		if (/^ru/i.test(langStr)) return 'ru';
		if (/^es/i.test(langStr)) return 'es';
		if (/^ja/i.test(langStr)) return 'ja';
		if (typeof BUTTON_OPTIONS !== 'undefined') {
			var bo = String(BUTTON_OPTIONS);
			if (/[а-яё]/i.test(bo)) return 'ru';
			if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(bo)) return 'ja';
			if (/opci[oó]/i.test(bo)) return 'es';
		}
		return 'en';
	}

	function isRuLocale() {
		return getLocale() === 'ru';
	}

	function L(en, ru, es, ja) {
		var loc = getLocale();
		if (loc === 'ru' && ru !== undefined) return ru;
		if (loc === 'es' && es !== undefined) return es;
		if (loc === 'ja' && ja !== undefined) return ja;
		return en;
	}

	function getSolvingMethod() {
		var m = (typeof kernel !== 'undefined' && kernel.getProp) ? String(kernel.getProp('cstppMethod', 'cfop') || 'cfop') : 'cfop';
		return (m === 'roux' || m === 'zz' || m === 'zb' || m === 'beginner') ? m : 'cfop';
	}

	function installGlobalMethodAndTagsProps() {
		if (CSTPP._globalPropsInstalled || typeof kernel === 'undefined' || typeof kernel.regProp !== 'function') return;
		CSTPP._globalPropsInstalled = true;
		registerOptionHelp(
			'cstppMethod',
			L('Solving method', 'Метод сборки', 'Método de resolución', '解法メソッド'),
			L(
				'Selects your primary solving method (CFOP, Roux, ZZ, ZB, or Beginner\'s) for left-panel stage splits, CubeDB reconstructions, and Algorithm Statistics.',
				'Выбирает основной метод (CFOP, Roux, ZZ, ZB или Новичковый) для расчёта этапов в левой статистике, в окне реконструкции и в инструменте Algorithm Statistics.',
				'Selecciona tu método principal (CFOP, Roux, ZZ, ZB o Principiante) para los parciales del panel izquierdo, reconstrucciones CubeDB y Algorithm Statistics.',
				'左パネルのステージ別統計、CubeDBリコンストラクション、およびアルゴリズム統計で使用するメイン解法（CFOP / Roux / ZZ / ZB / 初心者法）を選択します。'
			)
		);
		kernel.regProp(
			'kernel',
			'cstppMethod',
			1,
			L('Solving method (stats & reconstructions)', 'Метод сборки (статистика и реконструкции)', 'Método de resolución (estadísticas y reconstrucciones)', '解法メソッド（統計・リコンストラクション）'),
			[
				'cfop',
				['cfop', 'roux', 'zz', 'zb', 'beginner'],
				L(
					['CFOP', 'Roux', 'ZZ', 'ZB', "Beginner's"],
					['CFOP', 'Roux', 'ZZ', 'ZB', 'Новичковый'],
					['CFOP', 'Roux', 'ZZ', 'ZB', 'Principiante'],
					['CFOP', 'Roux', 'ZZ', 'ZB', '初心者法']
				)
			],
			1
		);
		registerOptionHelp(
			'cstppAutoTag',
			L('Auto-tag skips, X-Cross & Optimal Cross', 'Авто-теги скипов, X-Cross и Optimal Cross', 'Auto-etiquetar skips, X-Cross y Optimal Cross', 'スキップ・X-Cross・最適クロス自動タグ'),
			L(
				'Automatically appends tags for skips (OLL/PLL/LL/CMLL/LSE/ZBLL Skip), X-Cross / XX-Cross / XXX-Cross, and Optimal Cross (when the cross matches optimal STM length) to solve comments. Existing notes are preserved.',
				'Автоматически добавляет в комментарий к сборке теги скипов (OLL/PLL/LL/CMLL/LSE/ZBLL Skip), X-Cross / XX-Cross / XXX-Cross и Optimal Cross (если крест собран за оптимальное число ходов STM). Ручные заметки сохраняются.',
				'Añade automáticamente etiquetas de skips (OLL/PLL/LL/CMLL/LSE/ZBLL Skip), X-Cross / XX-Cross / XXX-Cross y Optimal Cross (cuando la cruz iguala el STM óptimo) a los comentarios. Conserva tus notas.',
				'スキップ（OLL/PLL/LL/CMLL/LSE/ZBLL Skip）、X-Cross / XX-Cross / XXX-Cross、最適クロス（最短STM手数と一致）のタグをコメントに自動追記します。手動メモは保持されます。'
			)
		);
		kernel.regProp(
			'kernel',
			'cstppAutoTag',
			0,
			L('Auto-tag skips, X-Cross & Optimal Cross', 'Авто-теги скипов, X-Cross и Optimal Cross', 'Auto-etiquetar skips, X-Cross y Optimal Cross', 'スキップ・X-Cross・最適クロス自動タグ'),
			[true],
			1
		);
		registerOptionHelp(
			'cstppInspInTime',
			L('Include inspection in time', 'Добавлять инспекцию ко времени', 'Incluir inspección en el tiempo', 'インスペクションをタイムに含める'),
			L(
				'Adds the elapsed pre-solve inspection time to the final recorded solve time across all timer modes (keyboard, virtual cube, smartcube, Stackmat, Bluetooth timer).',
				'Добавляет фактическое время предынспекции к финальному времени сборки во всех режимах таймера (клавиатура, виртуальный куб, смарткуб, стакмат, Bluetooth-таймер).',
				'Suma el tiempo real de inspección previa al tiempo final registrado en todos los modos de temporizador (teclado, cubo virtual, smartcube, Stackmat, temporizador Bluetooth).',
				'すべてのタイマーモード（キーボード、バーチャルキューブ、スマートキューブ、スタックマット、Bluetoothタイマー）で、ソルブ前のインスペクション経過時間を最終タイムに加算します。'
			)
		);
		kernel.regProp(
			'kernel',
			'cstppInspInTime',
			0,
			L('Include inspection in time', 'Добавлять инспекцию ко времени', 'Incluir inspección en el tiempo', 'インスペクションをタイムに含める'),
			[false],
			1
		);
		if (typeof kernel.regListener === 'function') {
			kernel.regListener('cstppMethodChg', 'property', function (sig, val) {
				if (val && val[0] === 'cstppMethod') {
					emit('solvingMethodChanged', getSolvingMethod());
				}
			}, /^cstppMethod$/);
		}
	}

	// --- Screen Wake Lock while SmartCube is connected (prevents phone screen timeout) ---
	var wakeLockSentinel = null;
	var wakeLockWant = false;

	function requestScreenWakeLock() {
		wakeLockWant = true;
		if (wakeLockSentinel) return;
		if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
		if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
		try {
			var p = navigator.wakeLock.request('screen');
			if (p && typeof p.then === 'function') {
				p.then(function (sentinel) {
					if (!wakeLockWant) {
						try { if (sentinel && sentinel.release) sentinel.release(); } catch (e) {}
						return;
					}
					wakeLockSentinel = sentinel;
					if (sentinel && sentinel.addEventListener) {
						sentinel.addEventListener('release', function () {
							if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
						});
					}
				}, function () {});
			}
		} catch (e) {}
	}

	function releaseScreenWakeLock() {
		wakeLockWant = false;
		var s = wakeLockSentinel;
		wakeLockSentinel = null;
		if (s && typeof s.release === 'function') {
			try { s.release(); } catch (e) {}
		}
	}

	var EXTENSION_PROP_KEYS = [
		'cstppMethod', 'cstppAutoTag', 'cstppInspInTime', 'cstppExpGyro', 'cstppPartScr', 'cstppErgoScr',
		'cstppInsTime', 'cstppMultiImg', 'cstppMbldStop', 'cstppMbldAlerts',
		'cstppBldSilent', 'cstppRecAlerts', 'cstppRecSound',
		'cstppInspAudio', 'cstppInspWarnTimes', 'cstppCubeHealthBtn',
		'cstppAutoBackup',
		'giiGyroMode', 'giiStackmatSim', 'giiStackmatPlus2', 'giiStackmatStartMs', 'giiStackmatStopMs',
		'giiScrSound', 'giiGyroReset', 'giiStateReset', 'giiGyroDriftComp', 'giiIncInsp', 'vrcMP'
	];
	var CUSTOM_VRCMP_SET = { beginner: 1, zz: 1, zzline: 1, '3bld': 1 };
	var CUSTOM_SCRTYPE_SET = {
		crossprac: 1, xcrossprac: 1, xxcrossprac: 1, f2lprac: 1,
		eolineprac: 1, eocrossprac: 1, zzf2lprac: 1,
		fbprac: 1, f2bprac: 1, sbprac: 1,
		daisyprac: 1, flayerprac: 1
	};

	function sanitizePropsForVanilla() {
		if (typeof localStorage === 'undefined') return;
		try {
			var raw = localStorage['properties'];
			var p = (raw && typeof raw === 'string' && raw.charCodeAt(0) === 123) ? JSON.parse(raw) : {};
			if (!p || typeof p !== 'object') p = {};
			var changed = false;

			var snapStr = JSON.stringify(getConfigSnapshot());
			if (p.cstppCfg !== snapStr) {
				p.cstppCfg = snapStr;
				changed = true;
			}

			if (bootComplete && typeof kernel !== 'undefined' && typeof kernel.getProp === 'function') {
				var liveVrcMP = String(kernel.getProp('vrcMP', 'n') || 'n');
				if (CUSTOM_VRCMP_SET[liveVrcMP]) {
					if (p.cstppVrcMP !== liveVrcMP || p.vrcMP !== 'cfop') {
						p.cstppVrcMP = liveVrcMP;
						p.vrcMP = 'cfop';
						changed = true;
					}
				} else if (Object.prototype.hasOwnProperty.call(p, 'cstppVrcMP')) {
					delete p.cstppVrcMP;
					changed = true;
				}

				var liveScrType = String(kernel.getProp('scrType', '333') || '333');
				if (CUSTOM_SCRTYPE_SET[liveScrType]) {
					if (p.cstppScrType !== liveScrType || p.scrType !== '333') {
						p.cstppScrType = liveScrType;
						p.scrType = '333';
						changed = true;
					}
				} else if (CSTPP._crossInstalled && Object.prototype.hasOwnProperty.call(p, 'cstppScrType')) {
					delete p.cstppScrType;
					changed = true;
				}

				var liveStatsrc = String(kernel.getProp('statsrc', 't') || 't');
				if (liveStatsrc.indexOf('mcstpp_') === 0) {
					if (p.cstppStatsrc !== liveStatsrc || p.statsrc !== 't') {
						p.cstppStatsrc = liveStatsrc;
						p.statsrc = 't';
						changed = true;
					}
				} else if (Object.prototype.hasOwnProperty.call(p, 'cstppStatsrc')) {
					delete p.cstppStatsrc;
					changed = true;
				}

				// Also sanitize per-session options inside sessionData (csTimer stores scrType/vrcMP/statsrc per session!)
				if (typeof p.sessionData === 'string' && p.sessionData.charCodeAt(0) === 123) {
					try {
						var sd = JSON.parse(p.sessionData);
						if (sd && typeof sd === 'object') {
							var sdChanged = false;
							var curSid = String(kernel.getProp('session', 1));
							for (var sid in sd) {
								if (!Object.prototype.hasOwnProperty.call(sd, sid)) continue;
								var sOpt = sd[sid] && sd[sid].opt;
								if (!sOpt || typeof sOpt !== 'object') continue;
								if (sOpt.scrType && CUSTOM_SCRTYPE_SET[String(sOpt.scrType)]) {
									sOpt.cstppScrType = String(sOpt.scrType);
									sOpt.scrType = '333';
									sdChanged = true;
								} else if (sid === curSid && CUSTOM_SCRTYPE_SET[liveScrType]) {
									if (sOpt.cstppScrType !== liveScrType || sOpt.scrType !== '333') {
										sOpt.cstppScrType = liveScrType;
										sOpt.scrType = '333';
										sdChanged = true;
									}
								} else if (CSTPP._crossInstalled && sid === curSid && sOpt.cstppScrType && !CUSTOM_SCRTYPE_SET[liveScrType]) {
									delete sOpt.cstppScrType;
									sdChanged = true;
								}
								if (sOpt.vrcMP && CUSTOM_VRCMP_SET[String(sOpt.vrcMP)]) {
									sOpt.cstppVrcMP = String(sOpt.vrcMP);
									sOpt.vrcMP = 'cfop';
									sdChanged = true;
								} else if (sid === curSid && sOpt.cstppVrcMP && !CUSTOM_VRCMP_SET[liveVrcMP]) {
									delete sOpt.cstppVrcMP;
									sdChanged = true;
								}
								if (typeof sOpt.statsrc === 'string' && sOpt.statsrc.indexOf('mcstpp_') === 0) {
									sOpt.cstppStatsrc = sOpt.statsrc;
									sOpt.statsrc = 't';
									sdChanged = true;
								} else if (sid === curSid && sOpt.cstppStatsrc && liveStatsrc.indexOf('mcstpp_') !== 0) {
									delete sOpt.cstppStatsrc;
									sdChanged = true;
								}
							}
							if (sdChanged) {
								p.sessionData = JSON.stringify(sd);
								changed = true;
							}
						}
					} catch (eSd) {}
				}
			}

			if (changed) {
				localStorage['properties'] = JSON.stringify(p);
			}
		} catch (e) {}
	}

	function collectExtensionProps() {
		var out = {};
		if (typeof kernel !== 'undefined' && typeof kernel.getProp === 'function') {
			for (var i = 0; i < EXTENSION_PROP_KEYS.length; i++) {
				var k = EXTENSION_PROP_KEYS[i];
				var val = kernel.getProp(k);
				if (val !== undefined) out[k] = val;
			}
			var srKeys = ['cstppMethod', 'cstppAutoTag', 'cstppInspInTime', 'cstppPartScr', 'cstppErgoScr', 'cstppInsTime', 'vrcMP'];
			for (var j = 0; j < srKeys.length; j++) {
				var srk = 'sr_' + srKeys[j];
				var srv = kernel.getProp(srk);
				if (srv !== undefined) out[srk] = srv;
			}
			var liveScr = kernel.getProp('scrType');
			if (liveScr && CUSTOM_SCRTYPE_SET[String(liveScr)]) out.cstppScrType = String(liveScr);
			var liveStatsrc = kernel.getProp('statsrc');
			if (typeof liveStatsrc === 'string' && liveStatsrc.indexOf('mcstpp_') === 0) out.cstppStatsrc = liveStatsrc;
		}
		return out;
	}

	function exportExtensionStateEntry() {
		var snap = getConfigSnapshot();
		return [{
			v: 1,
			version: CSTPP.version,
			vcube: snap.vcube,
			tools: snap.tools,
			props: collectExtensionProps()
		}];
	}

	function applyImportedExtensionState(obj) {
		if (!obj || typeof obj !== 'object') return false;
		var changedCfg = false;
		var stateArr = obj['session_cstpp_state'] || obj['session_cstpro_state'];
		var st = (Array.isArray(stateArr) && stateArr.length > 0 && stateArr[0] && typeof stateArr[0] === 'object')
			? stateArr[0] : null;

		var rawPropCfg = null;
		if (obj.properties && typeof obj.properties === 'object' && obj.properties.cstppCfg) {
			rawPropCfg = obj.properties.cstppCfg;
		} else if (typeof kernel !== 'undefined' && kernel.getProp) {
			rawPropCfg = kernel.getProp('cstppCfg', '');
		}
		if (rawPropCfg && typeof rawPropCfg === 'string' && rawPropCfg.charCodeAt(0) === 123) {
			try {
				mergeIncoming(JSON.parse(rawPropCfg));
				changedCfg = true;
			} catch (e) {}
		}
		if (st && st.vcube && typeof st.vcube === 'object') {
			mergeIncoming({ vcube: st.vcube });
			changedCfg = true;
		}
		if (st && st.tools && typeof st.tools === 'object') {
			mergeIncoming({ tools: st.tools });
			changedCfg = true;
		}

		if (st && st.props && typeof st.props === 'object' && typeof kernel !== 'undefined' && typeof kernel.setProp === 'function') {
			for (var pk in st.props) {
				if (!Object.prototype.hasOwnProperty.call(st.props, pk)) continue;
				if (pk === 'cstppScrType' || pk === 'cstppStatsrc') continue;
				var pv = st.props[pk];
				if (pv !== undefined) {
					try { kernel.setProp(pk, pv); } catch (e) {}
				}
			}
			if (st.props.cstppScrType && CUSTOM_SCRTYPE_SET[st.props.cstppScrType]) {
				try { kernel.setProp('scrType', st.props.cstppScrType); } catch (e) {}
			}
			if (st.props.cstppStatsrc && String(st.props.cstppStatsrc).indexOf('mcstpp_') === 0) {
				try { kernel.setProp('statsrc', st.props.cstppStatsrc); } catch (e) {}
			}
		}

		if (changedCfg) {
			try {
				if (typeof kernel !== 'undefined' && kernel.setProp) {
					kernel.setProp('cstppCfg', JSON.stringify(getConfigSnapshot()));
				}
			} catch (e) {}
			emit('config', config, 'all');
		}
		sanitizePropsForVanilla();
		return changedCfg;
	}

	var restoringSessionMirrors = false;

	function restoreSessionMirroredProps(sid) {
		if (restoringSessionMirrors || typeof kernel === 'undefined' || !kernel.getProp || !kernel.setProp) return;
		var rawSd = kernel.getProp('sessionData', '');
		if (!rawSd || typeof rawSd !== 'string' || rawSd.charCodeAt(0) !== 123) {
			try {
				var rawP = typeof localStorage !== 'undefined' && localStorage['properties'];
				if (rawP && rawP.charCodeAt(0) === 123) rawSd = JSON.parse(rawP).sessionData;
			} catch (e) {}
		}
		if (!rawSd || typeof rawSd !== 'string' || rawSd.charCodeAt(0) !== 123) return;
		try {
			var sd = JSON.parse(rawSd);
			var sOpt = sd && sd[String(sid)] && sd[String(sid)].opt;
			if (!sOpt || typeof sOpt !== 'object') return;
			restoringSessionMirrors = true;
			try {
				if (sOpt.cstppScrType && CUSTOM_SCRTYPE_SET[String(sOpt.cstppScrType)] &&
					String(kernel.getProp('scrType', '333')) === '333') {
					kernel.setProp('scrType', String(sOpt.cstppScrType));
				}
				if (sOpt.cstppVrcMP && CUSTOM_VRCMP_SET[String(sOpt.cstppVrcMP)] &&
					String(kernel.getProp('vrcMP', 'n')) === 'cfop') {
					kernel.setProp('vrcMP', String(sOpt.cstppVrcMP));
				}
				if (typeof sOpt.cstppStatsrc === 'string' && sOpt.cstppStatsrc.indexOf('mcstpp_') === 0 &&
					String(kernel.getProp('statsrc', 't')) === 't') {
					kernel.setProp('statsrc', sOpt.cstppStatsrc);
				}
			} finally {
				restoringSessionMirrors = false;
			}
		} catch (e) {}
	}

	function installGyroExportImportHook() {
		if (CSTPP._gyroExportHookInstalled) return;
		CSTPP._gyroExportHookInstalled = true;

		if (typeof kernel !== 'undefined' && typeof kernel.regProp === 'function') {
			registerOptionHelp(
				'cstppExpGyro',
				L('Export gyroscope recordings', 'Экспорт записей гироскопа', 'Exportar grabaciones de giroscopio', 'ジャイロ記録をエクスポート'),
				L(
					'Includes compact v3 gyroscope recordings in csTimer Export & Cloud Sync. Extension settings and inspection times are always exported and remain compatible with vanilla csTimer.',
					'Включает в экспорт/синхронизацию csTimer компактные записи гироскопа (v3). Настройки расширения и время инспекции экспортируются всегда и совместимы с обычным csTimer.',
					'Incluye grabaciones compactas de giroscopio v3 en la exportación y sincronización en la nube de csTimer. Los ajustes de la extensión y tiempos de inspección se exportan siempre y son compatibles con csTimer original.',
					'csTimerのエクスポートとクラウド同期にコンパクトなv3ジャイロ記録を含めます。拡張機能の設定とインスペクション時間は常にエクスポートされ、通常のcsTimerとも互換性があります。'
				)
			);
			kernel.regProp(
				'kernel',
				'cstppExpGyro',
				0,
				L('Include gyroscope recordings in Export', 'Включать записи гироскопа в экспорт', 'Incluir grabaciones de giroscopio al exportar', 'エクスポートにジャイロ記録を含める'),
				[true]
			);
		}

		if (typeof kernel !== 'undefined' && typeof kernel.setSProps === 'function' && !kernel._cstppSetSPropsWrapped) {
			kernel._cstppSetSPropsWrapped = true;
			var origSetSProps = kernel.setSProps;
			kernel.setSProps = function (val) {
				if (val && typeof val === 'object') {
					var patched = Object.assign({}, val);
					if (patched.cstppScrType && CUSTOM_SCRTYPE_SET[String(patched.cstppScrType)] && (!patched.scrType || patched.scrType === '333')) {
						patched.scrType = String(patched.cstppScrType);
					}
					if (patched.cstppVrcMP && CUSTOM_VRCMP_SET[String(patched.cstppVrcMP)] && (!patched.vrcMP || patched.vrcMP === 'cfop')) {
						patched.vrcMP = String(patched.cstppVrcMP);
					}
					if (typeof patched.cstppStatsrc === 'string' && patched.cstppStatsrc.indexOf('mcstpp_') === 0 && (!patched.statsrc || patched.statsrc === 't')) {
						patched.statsrc = patched.cstppStatsrc;
					}
					return origSetSProps.call(this, patched);
				}
				return origSetSProps.apply(this, arguments);
			};
		}

		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppSafeProps', 'property', function (sig, val) {
				if (val && val[0] === 'session' && bootComplete) {
					restoreSessionMirroredProps(val[1]);
				}
				var kName = val && val[0] ? String(val[0]) : '';
				var isTrackedKey = /^(?:vrcMP|scrType|statsrc|session|sessionData|cstpp)/.test(kName);
				var hasActiveCustom = false;
				if (!isTrackedKey && bootComplete && kernel.getProp) {
					var curScrT = String(kernel.getProp('scrType', '333') || '333');
					var curMpT = String(kernel.getProp('vrcMP', 'n') || 'n');
					var curStT = String(kernel.getProp('statsrc', 't') || 't');
					hasActiveCustom = !!(CUSTOM_SCRTYPE_SET[curScrT] || CUSTOM_VRCMP_SET[curMpT] || curStT.indexOf('mcstpp_') === 0);
				}
				if (isTrackedKey || hasActiveCustom) {
					sanitizePropsForVanilla();
				}
			});
		}

		if (typeof storage === 'undefined' || !storage) return;
		if (typeof storage.exportAll === 'function') {
			var origExportAll = storage.exportAll;
			origExportAllRef = origExportAll;
			storage.exportAll = function () {
				sanitizePropsForVanilla();
				var self = this;
				var args = arguments;
				var propsSnapBefore = readLocalPropertiesObj();
				return waitForBridgeHydration(1200).then(function () {
					return origExportAll.apply(self, args);
				}).then(function (exportObj) {
					if (exportObj && typeof exportObj === 'object') {
						attachExtensionExportFields(exportObj);
						lastExportedPreImportSnap = {
							ts: Date.now(),
							sessions: exportObj,
							properties: propsSnapBefore
						};
					}
					return exportObj;
				});
			};
		}
		if (typeof storage.importAll === 'function') {
			var origImportAll = storage.importAll;
			storage.importAll = function (obj) {
				var self = this;
				var args = arguments;
				var freshCached = (lastExportedPreImportSnap && (Date.now() - lastExportedPreImportSnap.ts) < 300000)
					? lastExportedPreImportSnap : null;
				lastExportedPreImportSnap = null;

				var autoBackupOn = (freshCached && freshCached.properties && freshCached.properties.cstppAutoBackup !== undefined)
					? !!freshCached.properties.cstppAutoBackup
					: (!kernel.getProp || kernel.getProp('cstppAutoBackup', true));
				var shouldPreBackup = !restoringBackupInProgress && autoBackupOn;

				function runActualImport(preBackupTask) {
					var gyroEntries = normalizeEntryPairs(obj && (obj['session_cstpp_gyro'] || obj['session_cstpro_gyro']));
					var inspEntries = normalizeEntryPairs(obj && (obj['session_cstpp_insp'] || obj['session_cstpro_insp']));
					var reconEntries = normalizeEntryPairs(obj && obj['session_cstpp_recon']);
					var cfgUpdated = applyImportedExtensionState(obj);

					var tasks = [Promise.resolve(origImportAll.apply(self, args))];
					if (preBackupTask) {
						tasks.push(preBackupTask.catch(function () { return { ok: false }; }));
					}
					if (cfgUpdated) {
						tasks.push(saveConfigAsync(getConfigSnapshot()));
					}
					if (inspEntries.length > 0) {
						tasks.push(importInspEntries(inspEntries, true));
					}
					if (reconEntries.length > 0) {
						tasks.push(importReconEdits(reconEntries));
					}
					if (gyroEntries.length > 0) {
						tasks.push(importGyroEntries(gyroEntries));
					}
					if (tasks.length === 1) return tasks[0];
					return Promise.all(tasks).then(function (res) {
						return res[0];
					});
				}

				if (shouldPreBackup) {
					if (freshCached && freshCached.sessions) {
						var cachedPreTask = buildAndSaveBackupSnapshot(freshCached.sessions, freshCached.properties, 'pre-import', true);
						return runActualImport(cachedPreTask);
					}
					if (origExportAllRef) {
						var propsNow = readLocalPropertiesObj();
						return Promise.resolve(origExportAllRef.call(self)).then(function (curData) {
							var directPreTask = null;
							if (curData && typeof curData === 'object') {
								attachExtensionExportFields(curData);
								directPreTask = buildAndSaveBackupSnapshot(curData, propsNow, 'pre-import', true);
							}
							return runActualImport(directPreTask);
						}, function () {
							return runActualImport(null);
						});
					}
				}
				return runActualImport(null);
			};
		}
	}

	window.addEventListener('message', function (ev) {
		if (ev.source !== window || !ev.data || !ev.data.__cstppBridge) return;
		if (ev.data.type === 'config_loaded' && ev.data.data) {
			// Prefer localStorage['properties'].cstppCfg (set by csTimer Export/Import) over stale chrome.storage.local
			if (!hasKernelCfgOnBoot) {
				mergeIncoming(ev.data.data);
				emit('config', config, 'all');
			}
		} else if (ev.data.type === 'gyro_solves_loaded' && ev.data.data && ev.data.data.map) {
			var incomingMap = ev.data.data.map;
			var loadedGyroCnt = 0;
			for (var k in incomingMap) {
				if (Object.prototype.hasOwnProperty.call(incomingMap, k) && incomingMap[k] && !gyroSolveStore[k]) {
					gyroSolveStore[k] = incomingMap[k];
					indexGyroKey(k, incomingMap[k]);
					loadedGyroCnt++;
				}
			}
			markBridgeHydrated();
			if (loadedGyroCnt > 0) emit('gyroStoreUpdated', loadedGyroCnt);
		} else if (ev.data.type === 'insp_solves_loaded' && ev.data.data && ev.data.data.map) {
			var inInsp = ev.data.data.map;
			var loadedInspCnt = 0;
			for (var ik in inInsp) {
				if (Object.prototype.hasOwnProperty.call(inInsp, ik) && typeof inInsp[ik] === 'number' && !Object.prototype.hasOwnProperty.call(inspTimeStore, ik)) {
					inspTimeStore[ik] = inInsp[ik];
					if (ik.indexOf('s|') === 0) inspBySolSig[ik.slice(2)] = inInsp[ik];
					loadedInspCnt++;
				}
			}
			if (loadedInspCnt > 0) emit('inspStoreUpdated', loadedInspCnt);
		} else if (ev.data.type === 'recon_edits_loaded' && ev.data.data && ev.data.data.map) {
			var inRecon = ev.data.data.map;
			var loadedReconCnt = 0;
			for (var rk in inRecon) {
				if (Object.prototype.hasOwnProperty.call(inRecon, rk) && inRecon[rk] && Array.isArray(inRecon[rk].moves) && !reconEditStore[rk]) {
					reconEditStore[rk] = inRecon[rk];
					var rSep = rk.indexOf('||');
					if (rSep >= 0) reconEditBySolSig[rk.slice(rSep + 2)] = inRecon[rk];
					loadedReconCnt++;
				}
			}
			if (loadedReconCnt > 0) emit('reconEditUpdated', loadedReconCnt);
		} else if ((ev.data.type === 'gyro_batch_saved' || ev.data.type === 'insp_batch_saved' || ev.data.type === 'recon_batch_saved' || ev.data.type === 'config_saved' || ev.data.type === 'backup_saved' || ev.data.type === 'backups_loaded' || ev.data.type === 'backup_payload_loaded') &&
			ev.data.data && ev.data.data.reqId) {
			var fn = pendingBatchResolvers[ev.data.data.reqId];
			if (fn) fn(ev.data.data);
		} else if (ev.data.type === 'query_cube_battery' && ev.data.data) {
			handleBatteryQuery(ev.data.data.reqId);
		} else if (ev.data.type === 'cube_action' && ev.data.data) {
			handleCubeAction(ev.data.data.reqId, ev.data.data.action);
		}
	});

	function parseCssColorRgb(str, fallback) {
		if (!str || typeof str !== 'string') return fallback;
		var s = str.trim();
		var hm = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
		if (hm) {
			var h = hm[1];
			if (h.length === 3) {
				return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
			}
			return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
		}
		var rm = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(s);
		if (rm) {
			var a = rm[4] !== undefined ? parseFloat(rm[4]) : 1;
			if (a < 0.1) return fallback;
			return [parseInt(rm[1], 10), parseInt(rm[2], 10), parseInt(rm[3], 10)];
		}
		return fallback;
	}

	function rgbToHex(rgb) {
		function h2(n) {
			var s = Math.max(0, Math.min(255, Math.round(n))).toString(16);
			return s.length < 2 ? '0' + s : s;
		}
		return '#' + h2(rgb[0]) + h2(rgb[1]) + h2(rgb[2]);
	}

	function mixRgb(a, b, t) {
		return [
			Math.round(a[0] + (b[0] - a[0]) * t),
			Math.round(a[1] + (b[1] - a[1]) * t),
			Math.round(a[2] + (b[2] - a[2]) * t)
		];
	}

	function rgbLum(rgb) {
		return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
	}

	function getCsTimerThemeColors() {
		var getP = (typeof kernel !== 'undefined' && typeof kernel.getProp === 'function')
			? function (k) { try { return kernel.getProp(k); } catch (e) { return null; } }
			: function () { return null; };

		var bodyBg = null, bodyFg = null, dlgBg = null, fontFamily = '';
		try {
			if (typeof window !== 'undefined' && window.getComputedStyle && typeof document !== 'undefined' && document.body) {
				var bcs = window.getComputedStyle(document.body);
				if (bcs) {
					bodyBg = bcs.backgroundColor;
					bodyFg = bcs.color;
					if (bcs.fontFamily) fontFamily = String(bcs.fontFamily);
				}
				var dlgEl = document.querySelector && (document.querySelector('.dialog') || document.querySelector('.mywindow'));
				if (dlgEl) {
					var dcs = window.getComputedStyle(dlgEl);
					if (dcs) dlgBg = dcs.backgroundColor;
				}
			}
		} catch (e) {}

		var bgRgb = parseCssColorRgb(getP('col-back') || bodyBg, [0, 34, 51]);
		var isDark = rgbLum(bgRgb) < 130;
		var fgRgb = parseCssColorRgb(getP('col-font') || bodyFg, isDark ? [238, 238, 238] : [0, 0, 0]);
		if (Math.abs(rgbLum(fgRgb) - rgbLum(bgRgb)) < 45) {
			fgRgb = isDark ? [240, 244, 248] : [17, 24, 39];
		}
		var boardRgb = parseCssColorRgb(getP('col-board') || dlgBg, mixRgb(bgRgb, fgRgb, 0.08));
		var btnRgb = parseCssColorRgb(getP('col-button'), mixRgb(boardRgb, fgRgb, 0.16));
		var linkRgb = parseCssColorRgb(getP('col-link'), isDark ? [96, 165, 250] : [29, 78, 216]);
		var logoFgRgb = parseCssColorRgb(getP('col-logo'), [255, 255, 0]);
		var logoBgRgb = parseCssColorRgb(getP('col-logoback'), [0, 0, 0]);
		var pbRgb = parseCssColorRgb(getP('col-pbs'), [255, 68, 0]);

		var accentRgb = linkRgb;
		if (Math.abs(rgbLum(accentRgb) - rgbLum(boardRgb)) < 45) {
			accentRgb = isDark ? [110, 190, 255] : [29, 78, 216];
		}
		var btnTextRgb = rgbLum(btnRgb) < 130 ? [255, 255, 255] : [15, 23, 42];
		if (Math.abs(rgbLum(logoFgRgb) - rgbLum(logoBgRgb)) < 45) {
			logoFgRgb = rgbLum(logoBgRgb) < 130 ? [255, 255, 255] : [0, 0, 0];
		}

		var reconBgRgb = mixRgb(boardRgb, bgRgb, 0.45);
		var borderRgb = mixRgb(boardRgb, fgRgb, isDark ? 0.30 : 0.36);
		var mutedRgb = mixRgb(fgRgb, boardRgb, 0.42);
		var uidesign = String(getP('uidesign') || '');
		var flatUi = (uidesign === 'ns' || uidesign === 'mtns');

		return {
			isDark: isDark,
			flatUi: flatUi,
			fontFamily: fontFamily,
			bg: rgbToHex(bgRgb),
			fg: rgbToHex(fgRgb),
			board: rgbToHex(boardRgb),
			reconBg: rgbToHex(reconBgRgb),
			button: rgbToHex(btnRgb),
			buttonText: rgbToHex(btnTextRgb),
			link: rgbToHex(accentRgb),
			logoFg: rgbToHex(logoFgRgb),
			logoBg: rgbToHex(logoBgRgb),
			pb: rgbToHex(pbRgb),
			border: rgbToHex(borderRgb),
			muted: rgbToHex(mutedRgb),
			bgRgb: bgRgb,
			fgRgb: fgRgb,
			boardRgb: boardRgb,
			reconBgRgb: reconBgRgb,
			buttonRgb: btnRgb,
			linkRgb: accentRgb,
			borderRgb: borderRgb,
			mutedRgb: mutedRgb
		};
	}

	/**
	 * Isolated Native Scramble & SmartCube Progress Renderer (#cstpp-scr-view).
	 * Keeps csTimer's #scrambleTxt hidden so csTimer+ cannot overwrite or squash SmartCube spans
	 * and cannot trigger any MutationObserver feedback loop.
	 */
	function installNativeScrambleView() {
		if (CSTPP._scrGuardInstalled) return;
		var scrDiv = document.getElementById('scrambleDiv');
		var scrTxt = document.getElementById('scrambleTxt');
		if (!scrDiv || !scrTxt) return;
		CSTPP._scrGuardInstalled = true;

		var view = document.createElement('div');
		view.id = 'cstpp-scr-view';
		view.className = 'cstpp-scr-view';
		var inner = document.createElement('div');
		inner.className = 'cstpp-scr-inner';
		view.appendChild(inner);

		if (scrTxt.nextSibling) scrDiv.insertBefore(view, scrTxt.nextSibling);
		else scrDiv.appendChild(view);
		scrTxt.classList.add('cstpp-scr-hidden');

		var curType = '333';
		var curLen = 0;
		var scrfixReceivedThisTurn = false;
		function resetScrfixFlag() { scrfixReceivedThisTurn = false; }

		// Partial Scrambles (auto-enabled per 1 move by default) with live Draw Scramble sync!
		var MULTI_SCR_RE = /^r(3(ni)?|23\d+w?|mngf)$/;
		var RELAY_TYPES = ['222', '333', '444', '555', '666', '777'];
		var lastPlainScr = '';
		var partialItems = [];
		var partialIdx = -1;
		var partialChunkEls = [];
		var partialLpEls = [];

		function getPartialChunkSize() {
			var raw = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('cstppPartScr', '1') : '1';
			var v = parseInt(raw, 10);
			return (v === 1 || v === 5 || v === 10 || v === 15) ? v : 0;
		}

		function escHtmlScr(s) {
			return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
		}

		function buildPartialItems(type, rawStr, chunkSize) {
			if (!rawStr || chunkSize <= 0) return [];
			var trimmed = String(rawStr).trim();
			if (!trimmed) return [];
			var items = [];

			// Multi-line numbered scrambles (MBLD r3ni / Relays / Mini Guildford with multi-line Megaminx):
			// clickable/hoverable per move inside each sub-puzzle!
			if (MULTI_SCR_RE.test(type || '') && /(?:^|\n)\s*(?:\d+|3oh|pyr|skb|sq1|clk|mgm)\)/.test(trimmed)) {
				var cubeIdx = 0;
				var blockRe = /(?:^|\n)\s*(\d+|3oh|pyr|skb|sq1|clk|mgm)\)\s*([\s\S]*?)(?=\n\s*(?:\d+|3oh|pyr|skb|sq1|clk|mgm)\)|$)/g;
				var bm;
				while ((bm = blockRe.exec(trimmed)) !== null) {
					var lbl = bm[1];
					var body = bm[2].trim();
					var subType = type.indexOf('r3') === 0
						? '333'
						: (type === 'rmngf'
							? lbl.replace('3oh', '333').padEnd(3, lbl)
							: (RELAY_TYPES[cubeIdx] || '333'));
					var subLines = body ? body.split(/\r?\n/) : [];
					var acc = [];
					var totalToks = 0;
					var parsedLines = [];
					for (var slIdx = 0; slIdx < subLines.length; slIdx++) {
						var lt = subLines[slIdx].trim().split(/\s+/).filter(Boolean);
						if (lt.length) {
							parsedLines.push(lt);
							totalToks += lt.length;
						}
					}
					var firstInCube = true;
					for (var pl = 0; pl < parsedLines.length; pl++) {
						var mToks = parsedLines[pl];
						for (var ti = 0; ti < mToks.length; ti += chunkSize) {
							var slice = mToks.slice(ti, ti + chunkSize);
							for (var s = 0; s < slice.length; s++) acc.push(slice[s]);
							items.push({
								text: slice.join(' '),
								lineIdx: cubeIdx,
								linePrefix: firstInCube ? (lbl + ') ') : '',
								subType: subType,
								prefixStr: acc.join(' '),
								posInLine: acc.length,
								totalInLine: totalToks,
								isEndOfLine: (ti + chunkSize >= mToks.length)
							});
							firstInCube = false;
						}
					}
					cubeIdx++;
				}
				return items.length >= 2 ? items : [];
			}

			// Single- or multi-line puzzle scramble (3x3..7x7, Megaminx, Square-1, Clock, etc.)
			var rawLines = trimmed.split(/\r?\n/);
			var accAll = [];
			for (var rli = 0; rli < rawLines.length; rli++) {
				var lToks = rawLines[rli].trim().split(/\s+/).filter(Boolean);
				for (var j = 0; j < lToks.length; j += chunkSize) {
					var sl = lToks.slice(j, j + chunkSize);
					for (var k = 0; k < sl.length; k++) accAll.push(sl[k]);
					items.push({
						text: sl.join(' '),
						lineIdx: -1,
						linePrefix: '',
						subType: type || '333',
						prefixStr: accAll.join(' '),
						posInLine: accAll.length,
						totalInLine: 0,
						isEndOfLine: (j + chunkSize >= lToks.length) && (rli < rawLines.length - 1)
					});
				}
			}
			for (var p = 0; p < items.length; p++) items[p].totalInLine = accAll.length;
			return items.length >= 2 ? items : [];
		}

		function updateDrawScramble(scrType, scrStr, len) {
			if (typeof image === 'undefined' || typeof image.draw !== 'function') return false;
			try {
				if (document.querySelector) {
					var toolImg = document.querySelector('#toolsDiv img[src^="data:image/svg+xml"]');
					if (toolImg && typeof $ === 'function') {
						try { $(toolImg).off('click'); } catch (e) {}
					}
				}
				return !!image.draw([scrType, scrStr, len || 0], true);
			} catch (e) {
				return false;
			}
		}

		function applyPartialClassesInPlace() {
			if (!partialItems.length) return;
			var hasSel = partialIdx >= 0 && partialIdx < partialItems.length;
			var selItem = hasSel ? partialItems[partialIdx] : null;

			if (partialChunkEls.length === partialItems.length) {
				for (var i = 0; i < partialChunkEls.length; i++) {
					var el = partialChunkEls[i];
					if (!el || !el.classList) continue;
					var it = partialItems[i];
					var sameLine = hasSel && (selItem.lineIdx === -1 || selItem.lineIdx === it.lineIdx);
					el.classList.remove('is-cur');
					el.classList.remove('is-prefix');
					el.classList.remove('is-rest');
					if (hasSel) {
						if (i === partialIdx) el.classList.add('is-cur');
						else if (sameLine && i < partialIdx) el.classList.add('is-prefix');
						else el.classList.add('is-rest');
					}
				}
				for (var l = 0; l < partialLpEls.length; l++) {
					var lp = partialLpEls[l];
					if (!lp || !lp.classList) continue;
					var lpLine = parseInt(lp.getAttribute('data-line'), 10);
					if (hasSel && selItem.lineIdx !== lpLine) lp.classList.add('is-rest');
					else lp.classList.remove('is-rest');
				}
				return;
			}
			renderPartialHtml();
		}

		function renderPartialHtml() {
			if (!partialItems.length) return false;
			var hasSel = partialIdx >= 0 && partialIdx < partialItems.length;
			var selItem = hasSel ? partialItems[partialIdx] : null;
			var isSingleMove = getPartialChunkSize() === 1;
			var parts = [];
			for (var i = 0; i < partialItems.length; i++) {
				var it = partialItems[i];
				if (it.linePrefix) {
					var lpCls = 'cstpp-part-lp' + (hasSel && selItem.lineIdx !== it.lineIdx ? ' is-rest' : '');
					parts.push('<span class="' + lpCls + '" data-line="' + it.lineIdx + '">' + escHtmlScr(it.linePrefix) + '</span>');
				}
				var cls = isSingleMove ? 'cstpp-part-chunk is-mv' : 'cstpp-part-chunk';
				if (hasSel) {
					var sameLine = (selItem.lineIdx === -1 || selItem.lineIdx === it.lineIdx);
					if (i === partialIdx) cls += ' is-cur';
					else if (sameLine && i < partialIdx) cls += ' is-prefix';
					else cls += ' is-rest';
				}
				parts.push('<span class="' + cls + '" data-chunk="' + i + '">' + escHtmlScr(it.text) + '</span>');
				parts.push(it.isEndOfLine ? '\n' : ' ');
			}
			renderHtml(parts.join('').trim());
			partialChunkEls = inner.querySelectorAll ? Array.prototype.slice.call(inner.querySelectorAll('.cstpp-part-chunk')) : [];
			partialLpEls = inner.querySelectorAll ? Array.prototype.slice.call(inner.querySelectorAll('.cstpp-part-lp')) : [];
			return true;
		}

		function hoverPartialIdx(nextIdx) {
			if (!partialItems.length) return;
			var clamped = (nextIdx >= 0 && nextIdx < partialItems.length) ? nextIdx : -1;
			if (clamped === partialIdx) return;
			partialIdx = clamped;
			applyPartialClassesInPlace();
			if (partialIdx < 0) {
				updateDrawScramble(curType, lastPlainScr, curLen);
			} else {
				var item = partialItems[partialIdx];
				updateDrawScramble(item.subType, item.prefixStr, curLen);
			}
		}

		function renderCurrentScramble(type, rawStr, len, forceKeyM) {
			lastPlainScr = String(rawStr || '');
			partialIdx = -1;
			partialChunkEls = [];
			partialLpEls = [];
			var chunkSize = forceKeyM ? 0 : getPartialChunkSize();
			partialItems = chunkSize > 0 ? buildPartialItems(type, lastPlainScr, chunkSize) : [];
			if (partialItems.length >= 2) {
				renderPartialHtml();
				return;
			}
			partialItems = [];
			renderHtml(formatDisplay(type, lastPlainScr, len, forceKeyM));
		}

		// Desktop: hover any move -> live-update Draw Scramble; mouseleave -> restore full scramble.
		// Phone (touch): single tap on a move -> toggle partial scramble (tap same move again to reset);
		//                1s long-press anywhere on scramble -> copy full scramble (with haptic + toast).
		var lastTouchViewTs = 0;
		var suppressNextClickUntil = 0;
		var touchState = null;
		var longPressTimer = null;

		function clearLongPressTimer() {
			if (longPressTimer) {
				clearTimeout(longPressTimer);
				longPressTimer = null;
			}
		}

		function copyCurrentScrambleText() {
			var curCopy = (typeof tools !== 'undefined' && tools.getCurScramble) ? tools.getCurScramble() : null;
			var txt = (curCopy && curCopy[1]) ? String(curCopy[1]).trim() : '';
			if (!txt) txt = String(lastPlainScr || '').trim();
			if (!txt) return false;
			var okMsg = (typeof LGHINT_SCRCOPY !== 'undefined' && LGHINT_SCRCOPY)
				? LGHINT_SCRCOPY
				: L('Scramble copied', 'Скрамбл скопирован', 'Mezcla copiada', 'スクランブルをコピーしました');
			var notifyCopied = function () {
				try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(25); } catch (e) {}
				if (typeof logohint !== 'undefined' && logohint.push) logohint.push(okMsg);
			};
			var fallbackExecCopy = function () {
				try {
					var ta = document.createElement('textarea');
					ta.value = txt;
					ta.setAttribute('readonly', '');
					ta.style.position = 'fixed';
					ta.style.opacity = '0';
					document.body.appendChild(ta);
					ta.select();
					if (document.execCommand) document.execCommand('copy');
					document.body.removeChild(ta);
					notifyCopied();
				} catch (e) {}
			};
			if (typeof $ !== 'undefined' && typeof $.clipboardCopy === 'function') {
				try {
					Promise.resolve($.clipboardCopy(txt)).then(notifyCopied, fallbackExecCopy);
					return true;
				} catch (e) {}
			}
			if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(txt).then(notifyCopied, fallbackExecCopy);
				return true;
			}
			fallbackExecCopy();
			return true;
		}

		function resolveTouchChunkIdx(target, clientX, clientY) {
			var chunkEl = (target && target.closest) ? target.closest('.cstpp-part-chunk') : null;
			if (chunkEl) {
				var ci = parseInt(chunkEl.getAttribute('data-chunk'), 10);
				if (!isNaN(ci)) return ci;
			}
			// On touchscreens, fingers often land on the narrow space between two moves:
			// snap to the nearest chunk on the same line within 16px horizontally.
			if (!partialChunkEls.length || typeof clientX !== 'number' || typeof clientY !== 'number') return -1;
			var bestIdx = -1;
			var bestDist = 17;
			for (var i = 0; i < partialChunkEls.length; i++) {
				var el = partialChunkEls[i];
				if (!el || typeof el.getBoundingClientRect !== 'function') continue;
				var r = el.getBoundingClientRect();
				if (!r || (!r.width && !r.height)) continue;
				if (clientY < r.top - 8 || clientY > r.bottom + 8) continue;
				var dx = clientX < r.left ? (r.left - clientX) : (clientX > r.right ? (clientX - r.right) : 0);
				if (dx < bestDist) {
					bestDist = dx;
					bestIdx = i;
				}
			}
			return bestIdx;
		}

		view.addEventListener('touchstart', function (e) {
			clearLongPressTimer();
			lastTouchViewTs = Date.now();
			if (!e || !e.touches || e.touches.length !== 1) {
				touchState = null;
				return;
			}
			var touch = e.touches[0];
			var ci = resolveTouchChunkIdx(e.target, touch.clientX, touch.clientY);
			var state = {
				startX: touch.clientX,
				startY: touch.clientY,
				chunkIdx: ci,
				moved: false,
				longPressed: false
			};
			touchState = state;
			longPressTimer = setTimeout(function () {
				longPressTimer = null;
				if (!touchState || touchState !== state || state.moved) return;
				state.longPressed = true;
				suppressNextClickUntil = Date.now() + 900;
				copyCurrentScrambleText();
			}, 1000);
		}, { passive: true });

		view.addEventListener('touchmove', function (e) {
			if (!touchState || !e || !e.touches || e.touches.length !== 1) {
				clearLongPressTimer();
				if (touchState) touchState.moved = true;
				return;
			}
			var touch = e.touches[0];
			var dx = touch.clientX - touchState.startX;
			var dy = touch.clientY - touchState.startY;
			if (dx * dx + dy * dy > 144) { // > 12px drag/scroll cancels tap & long-press
				touchState.moved = true;
				clearLongPressTimer();
			}
		}, { passive: true });

		view.addEventListener('touchend', function () {
			clearLongPressTimer();
			lastTouchViewTs = Date.now();
			var state = touchState;
			touchState = null;
			if (!state) return;
			if (state.longPressed) {
				suppressNextClickUntil = Date.now() + 700;
				return;
			}
			if (state.moved) return;
			if (partialItems.length >= 2) {
				suppressNextClickUntil = Date.now() + 700;
				if (state.chunkIdx >= 0) {
					hoverPartialIdx(state.chunkIdx === partialIdx ? -1 : state.chunkIdx);
				} else if (partialIdx >= 0) {
					hoverPartialIdx(-1);
				}
			}
		}, { passive: true });

		view.addEventListener('touchcancel', function () {
			clearLongPressTimer();
			touchState = null;
		}, { passive: true });

		// Prevent native mobile browser context menu from interrupting 1s long-press copy on scramble
		view.addEventListener('contextmenu', function (e) {
			if (touchState || (Date.now() - lastTouchViewTs) < 1500) {
				if (e && e.preventDefault) e.preventDefault();
			}
		});

		view.addEventListener('mouseover', function (e) {
			if (partialItems.length < 2) return;
			if ((Date.now() - lastTouchViewTs) < 650) return;
			if (e && e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
			var t = e && e.target;
			var chunkEl = (t && t.closest) ? t.closest('.cstpp-part-chunk') : null;
			if (!chunkEl) return;
			var ci = parseInt(chunkEl.getAttribute('data-chunk'), 10);
			if (!isNaN(ci)) hoverPartialIdx(ci);
		});
		view.addEventListener('mouseleave', function () {
			if ((Date.now() - lastTouchViewTs) < 650) return;
			if (partialIdx >= 0) hoverPartialIdx(-1);
		});

		// Keep native desktop csTimer scramble click behavior (copy / next) intact while skipping touch-handled taps
		view.addEventListener('click', function () {
			if (Date.now() < suppressNextClickUntil) return;
			if (typeof $ === 'function') $(scrTxt).click();
			else if (scrTxt.click) scrTxt.click();
		});

		document.addEventListener('keydown', function (e) {
			if (!partialItems.length || !e || e.ctrlKey || e.metaKey) return;
			var tgt = e.target;
			if (tgt && (/^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName || '') || tgt.isContentEditable)) return;
			if (typeof kernel !== 'undefined' && typeof kernel.isDialogShown === 'function' && kernel.isDialogShown()) return;
			if (typeof timer !== 'undefined' && timer.status && timer.status() !== -1) return;
			if (e.code === 'Escape' && partialIdx >= 0) {
				hoverPartialIdx(-1);
				return;
			}
			if (!e.altKey) return;
			if (e.code === 'ArrowRight') {
				e.preventDefault();
				hoverPartialIdx(partialIdx < 0 ? 0 : Math.min(partialItems.length - 1, partialIdx + 1));
			} else if (e.code === 'ArrowLeft') {
				e.preventDefault();
				hoverPartialIdx(partialIdx <= 0 ? -1 : partialIdx - 1);
			}
		});

		if (typeof kernel.regProp === 'function') {
			registerOptionHelp(
				'cstppPartScr',
				L('Partial scramble', 'Частичный скрамбл', 'Mezcla parcial', '部分スクランブル'),
				L(
					'Hovering a scramble move (desktop) or tapping once (mobile) previews the cube state up to that move in Draw Scramble. Holding 1s on mobile copies the full scramble.',
					'При наведении на ход скрамбла (на ПК) или одиночном тапе (на телефоне) показывает состояние куба до этого хода в Draw Scramble. Удержание 1с на телефоне копирует весь скрамбл.',
					'Pasar el cursor (PC) o tocar un giro (móvil) previsualiza el estado del cubo hasta ese giro en Draw Scramble. Mantener 1s en móvil copia la mezcla completa.',
					'PCでホバーまたはスマホで1回タップすると、その手までのキューブ状態をDraw Scrambleに表示します。スマホで1秒長押しすると全スクランブルをコピーします。'
				)
			);
			kernel.regProp(
				'scramble',
				'cstppPartScr',
				1,
				L('Partial scramble (hover → Draw Scramble)', 'Частичный скрамбл (наведение → Draw Scramble)', 'Mezcla parcial (cursor → Draw Scramble)', '部分スクランブル（ホバー → Draw Scramble）'),
				[
					'1',
					['1', '5', '10', '15', '0'],
					L(
						['Per move (1)', '5 moves', '10 moves', '15 moves', 'Off'],
						['По 1 ходу', 'По 5 ходов', 'По 10 ходов', 'По 15 ходов', 'Выкл'],
						['Por giro (1)', '5 giros', '10 giros', '15 giros', 'Desactivado'],
						['1手ごと', '5手ごと', '10手ごと', '15手ごと', 'オフ']
					)
				],
				1
			);
		}

		function syncViewStyles() {
			// Match csTimer scramble font size, limit, wrap, and cursor properties
			var sz = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('scrSize', 15) : 15;
			view.style.fontSize = (sz / 7) + 'em';
			var scrLim = kernel.getProp('scrLim', false);
			if (scrLim) view.classList.add('limit');
			else view.classList.remove('limit');

			var scrClk = kernel.getProp('scrClk', 'c');
			view.style.cursor = { n: 'default', c: 'copy', '+': 'pointer' }[scrClk] || 'default';
			view.style.textWrap = kernel.getProp('scrWrap', 'b') === 'b' ? 'balance' : 'unset';

			var origInner = scrTxt.firstElementChild;
			if (origInner && origInner.style && origInner.style.fontSize) {
				inner.style.fontSize = origInner.style.fontSize;
			}

			// Compute exact high-contrast inverted colors for .smrtScrCur (matches original csTimer
			// AND works cleanly even when csTimer+ forces a dark background over csTimer's light colors)
			if (typeof window.getComputedStyle === 'function') {
				try {
					var csDiv = window.getComputedStyle(scrDiv);
					var csBody = window.getComputedStyle(document.body);
					var fgRgb = parseCssColorRgb(csDiv.color, null) || parseCssColorRgb(csBody.color, null) || [0, 0, 0];
					var bgRgb = parseCssColorRgb(csDiv.backgroundColor, null) || parseCssColorRgb(csBody.backgroundColor, null) || [255, 255, 255];
					var fgLum = rgbLum(fgRgb) / 255;
					var bgLum = rgbLum(bgRgb) / 255;
					var curBg, curFg;
					if (Math.abs(fgLum - bgLum) > 0.25) {
						curBg = 'rgb(' + fgRgb[0] + ',' + fgRgb[1] + ',' + fgRgb[2] + ')';
						curFg = 'rgb(' + bgRgb[0] + ',' + bgRgb[1] + ',' + bgRgb[2] + ')';
					} else if (bgLum < 0.5) {
						curBg = '#ffffff';
						curFg = '#111111';
					} else {
						curBg = '#111111';
						curFg = '#ffffff';
					}
					view.style.setProperty('--cstpp-cur-bg', curBg);
					view.style.setProperty('--cstpp-cur-fg', curFg);
					if (document.documentElement && document.documentElement.style) {
						document.documentElement.style.setProperty('--cstpp-cur-bg', curBg);
						document.documentElement.style.setProperty('--cstpp-cur-fg', curFg);
					}
				} catch (e) {}
			}
		}

		function renderHtml(html) {
			// Insert zero-width <wbr> between adjacent smartcube move spans for crisp line wrapping
			// without adding extra horizontal spacing beyond original csTimer's 0.3em span padding
			if (typeof html === 'string' && html.indexOf('</span><span') !== -1) {
				html = html.replace(/<\/span><span/g, '</span><wbr><span');
			}
			inner.innerHTML = html || '';
			setTimeout(syncViewStyles, 0);
		}

		function formatDisplay(type, rawStr, len, forceKeyM) {
			if (typeof scramble !== 'undefined' && typeof scramble.scrStd === 'function') {
				try {
					return scramble.scrStd(type, rawStr, len || 0, true, !!forceKeyM);
				} catch (e) {}
			}
			return String(rawStr || '');
		}

		function onSignal(sig, val) {
			if (sig === 'scrambling') {
				scrfixReceivedThisTurn = false;
				inner.textContent = (typeof SCRAMBLE_SCRAMBLING !== 'undefined' ? SCRAMBLE_SCRAMBLING : 'Scrambling') + '...';
				return;
			}
			if (sig === 'scramble' || sig === 'scrambleX') {
				if (!val || val[0] === '-') {
					scrfixReceivedThisTurn = false;
					inner.innerHTML = '';
					return;
				}
				curType = val[0] || curType;
				curLen = val[2] || 0;
				lastPlainScr = String(val[1] || '');
				// If csTimer's giiker listener synchronously pushed 'scrfix' during this very 'scramble'
				// dispatch (highlighting move #1), do NOT overwrite the highlighted spans with plain text!
				if (scrfixReceivedThisTurn) {
					scrfixReceivedThisTurn = false;
					return;
				}
				renderCurrentScramble(curType, val[1] || '', curLen, false);
			} else if (sig === 'scrfix') {
				if (!val) return;
				var valStr = String(val);
				var isSmartHighlight = (valStr.indexOf('smrtScr') !== -1);
				if (!isSmartHighlight) {
					scrfixReceivedThisTurn = false;
					var curPlain = (typeof tools !== 'undefined' && tools.getCurScramble && tools.getCurScramble()) || null;
					var plainText = (curPlain && curPlain[1]) ? curPlain[1] : valStr.replace(/<[^>]*>/g, '');
					renderCurrentScramble(curPlain ? curPlain[0] : curType, plainText, curPlain ? curPlain[2] : curLen, false);
					return;
				}
				scrfixReceivedThisTurn = true;
				partialItems = [];
				partialChunkEls = [];
				partialLpEls = [];
				partialIdx = -1;
				Promise.resolve().then(resetScrfixFlag);
				renderHtml(formatDisplay(curType, val, curLen, true));
			} else if (sig === 'property') {
				syncViewStyles();
				if (val && (val[0] === 'scrKeyM' || val[0] === 'cstppPartScr' || val[0] === 'input') &&
					typeof tools !== 'undefined' && tools.getCurScramble) {
					var cur = tools.getCurScramble();
					var switchingAwayFromBt = (val[0] === 'input' && kernel.getProp('input', 't') !== 'g');
					if (cur && cur[1] && (switchingAwayFromBt || inner.innerHTML.indexOf('smrtScr') === -1)) {
						scrfixReceivedThisTurn = false;
						renderCurrentScramble(cur[0], cur[1], cur[2], false);
					}
				}
			}
		}

		kernel.regListener('cstppScrView', 'scramble', onSignal);
		kernel.regListener('cstppScrViewX', 'scrambleX', onSignal);
		kernel.regListener('cstppScrViewF', 'scrfix', onSignal);
		kernel.regListener('cstppScrViewG', 'scrambling', onSignal);
		kernel.regListener('cstppScrViewP', 'property', onSignal, /^(?:scr(?:Size|ASize|Mono|Lim|Align|Wrap|KeyM|Clk)|cstppPartScr|input|col-font|col-board|col-back|color|uidesign)$/);
		kernel.regListener('cstppScrViewSt', 'timerStatus', function (sig, st) {
			if (st !== -1 && partialIdx >= 0) hoverPartialIdx(-1);
		});
		on('deviceDisconnected', function () {
			scrfixReceivedThisTurn = false;
			if (typeof tools !== 'undefined' && tools.getCurScramble) {
				var curD = tools.getCurScramble();
				if (curD && curD[1]) renderCurrentScramble(curD[0], curD[1], curD[2], false);
			}
		});

		// Hydrate initial scramble immediately on load (preserve active SmartCube highlights if present)
		var origInner = scrTxt.firstElementChild;
		if (origInner && origInner.innerHTML && origInner.innerHTML.indexOf('smrtScr') !== -1) {
			renderHtml(origInner.innerHTML);
		} else {
			var initScr = (typeof tools !== 'undefined' && tools.getCurScramble) ? tools.getCurScramble() : null;
			if (initScr && initScr[1]) {
				curType = initScr[0];
				curLen = initScr[2] || 0;
				renderCurrentScramble(curType, initScr[1], curLen, false);
			} else if (origInner && origInner.innerHTML) {
				renderHtml(origInner.innerHTML);
			} else {
				syncViewStyles();
			}
		}

		CSTPP.partialScramble = {
			buildPartialItems: buildPartialItems,
			hoverIdx: hoverPartialIdx,
			getState: function () { return { idx: partialIdx, items: partialItems.slice() }; }
		};
		// One delayed style sync in case csTimer+ finishes applying its dark theme slightly after document_idle
		setTimeout(syncViewStyles, 250);
	}

	function isCsTimerLoaded() {
		return (
			typeof window.$ === 'function' &&
			typeof window.kernel === 'object' && window.kernel && typeof window.kernel.getProp === 'function' &&
			typeof window.timer === 'object' && window.timer &&
			typeof window.tools === 'object' && window.tools &&
			typeof window.scrMgr === 'object' && window.scrMgr &&
			typeof window.cubeutil === 'object' && window.cubeutil &&
			typeof window.mathlib === 'object' && window.mathlib &&
			typeof window.scrdata !== 'undefined' &&
			!!document.getElementById('scrambleDiv')
		);
	}

	function onReady(fn) {
		if (csTimerReady) {
			try { fn(); } catch (e) { console.error('[csTimer++] ready hook error:', e); }
		} else {
			readyQueue.push(fn);
		}
	}

	/**
	 * Enhanced SmartCube Scramble Progress (scrHinter):
	 * Fixes csTimer's limitation where partial/wrong quarter-turns only updated move #0 (`next == 0 && i == 0`).
	 * Now works on ANY move in the scramble (and recovery moves): e.g. on `B2`, turning `B'` immediately
	 * updates the highlighted move to `B'`; turning `B` updates it to `B`; turning `B'` on `B` shows `B2`.
	 */
	function installSmartScrHinterFix() {
		if (CSTPP._scrHinterFixed || typeof scrHinter === 'undefined' || !scrHinter.setScramble || !scrHinter.checkState) {
			return;
		}
		CSTPP._scrHinterFixed = true;

		var CubieCube = mathlib.CubieCube;
		var origSetScramble = scrHinter.setScramble;
		var rawScr = [];
		var rawScrTxt = null;
		var genState = null;
		var genScr = null;
		var scrState = new CubieCube();
		var rawScrValid = true;

		function parseLocalScramble(scr) {
			rawScrTxt = scr;
			var conj = cubeutil.getConjMoves(scr || '');
			var parsed = cubeutil.parseScramble(conj, 'URFDLB');
			rawScr = parsed.slice();
			genState = null;
			genScr = null;
			rawScrValid = true;

			scrState = new CubieCube();
			for (var i = 0; i < parsed.length; i++) {
				var m = parsed[i][0] * 3 + parsed[i][2] - 1;
				if (m < 0 || m >= 18) {
					rawScrValid = false;
					continue;
				}
				scrState.selfMoveStr('URFDLB'.charAt(parsed[i][0]) + " 2'".charAt(parsed[i][2] - 1));
			}
		}

		function checkInSeq(state, gen, seq, puzzle) {
			var c = new CubieCube();
			var d = new CubieCube();
			if (gen) c.init(gen.ca, gen.ea);
			var is222 = puzzle == '222';
			var next = 99;
			if (cubeutil.cubiesMatch(c, state, is222)) {
				next = 0;
			}
			var pow = 3;
			for (var i = 0; i < seq.length; i++) {
				var a = seq[i][0] * 3;
				if (seq[i][0] < 0 || seq[i][0] > 5) return null;
				for (pow = 0; pow < 3; pow++) {
					CubieCube.CubeMult(c, CubieCube.moveCube[a + pow], d);
					if (cubeutil.cubiesMatch(d, state, is222)) {
						next = (pow == seq[i][2] - 1) ? i + 1 : i;
						break;
					}
				}
				if (next == i) break;
				var m = seq[i][0] * 3 + seq[i][2] - 1;
				if (m < 0 || m >= 18) return null;
				CubieCube.CubeMult(c, CubieCube.moveCube[m], d);
				c.init(d.ca, d.ea);
			}
			if (next == 99) return null;

			var ret = [];
			for (var j = 0; j < seq.length; j++) {
				var mv = seq[j];
				// Dynamically display remaining quarter-turn(s) on ANY move (e.g. B2 after B' -> B')
				if (j == next && pow < 3) {
					mv = [mv[0], mv[1], (mv[2] - pow + 7) % 4];
				}
				if (j == next) ret.push(':');
				ret.push('URFDLB'.charAt(mv[0]) + [null, '', '2', "'"][mv[2]]);
				if (j == next) ret.push(':');
			}
			return cubeutil.getConjMoves(ret.join(' '), true);
		}

		function partToHtml(part, cls) {
			if (!part) return '';
			var moves = part.split(' ');
			var out = '';
			for (var i = 0; i < moves.length; i++) {
				var t = moves[i].trim();
				if (t) out += "<span class='" + cls + "'>" + t + "</span>";
			}
			return out;
		}

		function scrToHtml(scrTxt) {
			var isScrambled = scrTxt.indexOf(':') === -1;
			var parts = scrTxt.split(':', 3);
			for (var i = 0; i < parts.length; i++) parts[i] = parts[i].trim();
			if (isScrambled) {
				return partToHtml(parts[0], 'smrtScrAct') + "<span class='smrtScrMrk'>&#x2713;</span>";
			}
			return partToHtml(parts[0], 'smrtScrDim') +
				partToHtml(parts[1], 'smrtScrCur') +
				partToHtml(parts[2], 'smrtScrAct');
		}

		var sharedAudioCtx = null;
		function playOfflineTone(freq, durMs, gainVal, type, freqEnd) {
			try {
				var AC = window.AudioContext || window.webkitAudioContext;
				if (!AC) return;
				if (!sharedAudioCtx) sharedAudioCtx = new AC();
				if (sharedAudioCtx.state === 'suspended' && sharedAudioCtx.resume) sharedAudioCtx.resume();
				var t0 = sharedAudioCtx.currentTime;
				var osc = sharedAudioCtx.createOscillator();
				var g = sharedAudioCtx.createGain();
				osc.type = type || 'sine';
				osc.frequency.setValueAtTime(freq, t0);
				if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + durMs / 1000);
				g.gain.setValueAtTime(gainVal || 0.08, t0);
				g.gain.exponentialRampToValueAtTime(0.0001, t0 + durMs / 1000);
				osc.connect(g);
				g.connect(sharedAudioCtx.destination);
				osc.start(t0);
				osc.stop(t0 + durMs / 1000 + 0.01);
			} catch (e) {}
		}

		// Register 3.2 SmartCube Scramble Sound option (vrc)
		if (typeof kernel !== 'undefined' && kernel.regProp) {
			registerOptionHelp(
				'giiScrSound',
				L('SmartCube scramble sound', 'Звук скрамбла смарткуба', 'Sonido de mezcla SmartCube', 'スマートキューブ スクランブル音'),
				L(
					'Plays a soft low beep on a wrong move while scrambling a SmartCube, and a gentle chime once the cube is fully scrambled.',
					'Издаёт тихий низкий сигнал при ошибочном ходе во время скрамбла смарткуба и мягкий высокий сигнал, когда куб полностью заскрэмблен.',
					'Emite un tono grave suave al hacer un giro erróneo al mezclar un SmartCube, y un sonido agudo suave al completar la mezcla.',
					'スマートキューブのスクランブル中に誤った手を回すと低いビープ音を鳴らし、スクランブル完了時に柔らかなチャイム音を鳴らします。'
				)
			);
			kernel.regProp('vrc', 'giiScrSound', 0, L('SmartCube scramble sound', 'Звук скрамбла смарткуба', 'Sonido de mezcla SmartCube', 'スマートキューブ スクランブル音'), [false], 1);
		}
		var lastScrWasComplete = false;
		var lastScrWasWrong = false;

		scrHinter.setScramble = function (scr) {
			lastScrWasComplete = false;
			lastScrWasWrong = false;
			parseLocalScramble(scr);
			return origSetScramble.apply(this, arguments);
		};

		scrHinter.checkState = function (state, puzzle) {
			var smSt = (CSTPP.smartCube && CSTPP.smartCube.stackmatSim && CSTPP.smartCube.stackmatSim.getState)
				? CSTPP.smartCube.stackmatSim.getState() : 'idle';
			if (smSt === 'solving' || smSt === 'solved_wait_table') return;
			if (!state || !rawScrTxt || !rawScrValid ||
				typeof GiikerCube === 'undefined' || !GiikerCube.isConnected || !GiikerCube.isConnected() ||
				tools.getCurPuzzle() != puzzle || timer.getCurTime() != 0 || timer.status() > 0) {
				return;
			}
			var soundOn = !!(typeof kernel !== 'undefined' && kernel.getProp && kernel.getProp('giiScrSound', false));
			// Always prefer matching the original scramble first so undoing a wrong move (e.g. R -> R')
			// immediately restores the original scramble even if recovery genScr started with R'
			var toMoveRaw = checkInSeq(state, null, rawScr, puzzle);
			if (toMoveRaw != null) {
				genState = null;
				genScr = null;
				lastScrWasWrong = false;
				var isDone = toMoveRaw.indexOf(':') === -1;
				if (soundOn && isDone && !lastScrWasComplete) {
					playOfflineTone(880, 120, 0.09, 'sine', 1175);
				}
				lastScrWasComplete = isDone;
				kernel.pushSignal('scrfix', scrToHtml(toMoveRaw));
				return;
			}
			var toMoveFix = genState ? checkInSeq(state, genState, genScr, puzzle) : null;
			var regenedFix = false;
			if (toMoveFix == null && typeof scramble_333 !== 'undefined' && scramble_333.genFacelet) {
				genState = new CubieCube();
				genState.init(state.ca, state.ea);
				var stateInv = new CubieCube();
				stateInv.invFrom(state);
				var toSolve = new CubieCube();
				CubieCube.CubeMult(stateInv, scrState, toSolve);
				var gen = scramble_333.genFacelet(toSolve.toFaceCube());
				genScr = cubeutil.parseScramble(gen, 'URFDLB');
				toMoveFix = checkInSeq(state, genState, genScr, puzzle);
				regenedFix = true;
			}
			if (toMoveFix != null) {
				if (soundOn && (!lastScrWasWrong || regenedFix)) {
					playOfflineTone(250, 75, 0.08, 'triangle');
				}
				lastScrWasWrong = true;
				lastScrWasComplete = false;
				kernel.pushSignal('scrfix', scrToHtml(toMoveFix));
			}
		};

		// Hydrate current scramble already loaded before extension init
		var initScr = (typeof tools !== 'undefined' && tools.getCurScramble) ? tools.getCurScramble() : null;
		if (initScr && initScr[1] && /^(222|333)$/.test(tools.puzzleType(initScr[0]))) {
			parseLocalScramble(initScr[1]);
		}
	}

	var cubeBatState = {
		connected: false,
		level: null,
		name: ''
	};
	var batInitPollTimer = null;

	function cleanCubeName(name) {
		return name ? String(name).replace(/\*+$/, '').trim() : '';
	}

	function parseBatteryPayload(val, fallbackName) {
		var lvl = null;
		var nm = cleanCubeName(fallbackName);
		// In csTimer cube drivers, 0 is the uninitialized "unknown" sentinel (shown as "??%"),
		// never a real powered-on battery reading. Accept strictly 1..100%.
		if (Array.isArray(val)) {
			if (typeof val[0] === 'number' && isFinite(val[0]) && val[0] > 0 && val[0] <= 100) {
				lvl = Math.round(val[0]);
			}
			if (val[1]) nm = cleanCubeName(val[1]);
		} else if (typeof val === 'number' && isFinite(val) && val > 0 && val <= 100) {
			lvl = Math.round(val);
		}
		return { level: lvl, name: nm };
	}

	function buildPopupPayload(onCsTimerFlag) {
		var onCs = onCsTimerFlag !== false;
		var conn = onCs && !!cubeBatState.connected;
		return {
			onCsTimer: onCs,
			connected: conn,
			level: (conn && cubeBatState.level > 0) ? cubeBatState.level : null,
			name: conn ? cubeBatState.name : '',
			isRu: isRuLocale(),
			locale: getLocale(),
			version: CSTPP.version,
			theme: onCs ? getCsTimerThemeColors() : null
		};
	}

	function pushCubeBatteryState(onCsTimerFlag) {
		if (cubeBatState.connected && onCsTimerFlag !== false) requestScreenWakeLock();
		else releaseScreenWakeLock();
		try {
			window.postMessage({
				__cstppBridge: true,
				type: 'cube_battery_state',
				data: buildPopupPayload(onCsTimerFlag)
			}, '*');
		} catch (e) {}
	}

	function setCubeDisconnected(leavingPage) {
		if (batInitPollTimer) { clearTimeout(batInitPollTimer); batInitPollTimer = null; }
		var wasConn = cubeBatState.connected || cubeBatState.level !== null || !!cubeBatState.name;
		cubeBatState.connected = false;
		cubeBatState.level = null;
		cubeBatState.name = '';
		if (leavingPage) {
			pushCubeBatteryState(false);
		} else if (wasConn) {
			pushCubeBatteryState(true);
		}
	}

	function pollLiveCubeBattery(cb) {
		var isConn = (typeof GiikerCube !== 'undefined' && typeof GiikerCube.isConnected === 'function')
			? !!GiikerCube.isConnected() : cubeBatState.connected;
		if (!isConn) {
			setCubeDisconnected();
			if (cb) cb();
			return;
		}
		var cube = (typeof GiikerCube !== 'undefined' && typeof GiikerCube.getCube === 'function')
			? GiikerCube.getCube() : null;
		if (!cube || typeof cube.getBatteryLevel !== 'function') {
			if (cb) cb();
			return;
		}
		var settled = false;
		var finish = function () {
			if (settled) return;
			settled = true;
			if (cb) cb();
		};
		setTimeout(finish, 1150);
		try {
			Promise.resolve(cube.getBatteryLevel()).then(function (val) {
				if (typeof GiikerCube !== 'undefined' && GiikerCube.isConnected && !GiikerCube.isConnected()) {
					setCubeDisconnected();
					finish();
					return;
				}
				var parsed = parseBatteryPayload(val, cubeBatState.name);
				cubeBatState.connected = true;
				if (parsed.level !== null) {
					cubeBatState.level = parsed.level;
					if (batInitPollTimer) { clearTimeout(batInitPollTimer); batInitPollTimer = null; }
				}
				if (parsed.name) cubeBatState.name = parsed.name;
				pushCubeBatteryState();
				finish();
			}, finish);
		} catch (e) {
			finish();
		}
	}

	function handleBatteryQuery(reqId) {
		pollLiveCubeBattery(function () {
			try {
				var payload = buildPopupPayload(true);
				payload.reqId = reqId;
				window.postMessage({
					__cstppBridge: true,
					type: 'cube_battery_reply',
					data: payload
				}, '*');
			} catch (e) {}
		});
	}

	function handleCubeAction(reqId, action) {
		var ok = false;
		try {
			if (action === 'reset_gyro') {
				if (CSTPP.smartCube && typeof CSTPP.smartCube.resetGyro === 'function') {
					ok = !!CSTPP.smartCube.resetGyro('popup');
				}
			} else if (action === 'reset_state') {
				if (CSTPP.smartCube && typeof CSTPP.smartCube.resetState === 'function') {
					ok = !!CSTPP.smartCube.resetState('popup');
				} else if (typeof giikerutil !== 'undefined') {
					if (giikerutil.reSync) giikerutil.reSync();
					if (giikerutil.markSolved) giikerutil.markSolved();
					emit('cubeSolvedReset', 'popup');
					ok = true;
				}
			} else if (action === 'connect_cube') {
				if (typeof kernel !== 'undefined' && kernel.getProp && kernel.setProp && kernel.getProp('input') !== 'g') {
					kernel.setProp('input', 'g');
					ok = true;
				} else if (typeof timer !== 'undefined' && timer.giiker && typeof timer.giiker.setEnable === 'function') {
					timer.giiker.setEnable('g');
					ok = true;
				} else if (typeof giikerutil !== 'undefined' && typeof giikerutil.init === 'function') {
					try { giikerutil.init(); } catch (e) {}
					ok = true;
				}
			} else if (action === 'open_options') {
				var optBtn = document.querySelector && document.querySelector('#leftbar .c1');
				if (optBtn) {
					if (typeof $ === 'function') $(optBtn).click();
					else if (optBtn.click) optBtn.click();
					ok = true;
				}
			}
		} catch (e) {}
		try {
			window.postMessage({
				__cstppBridge: true,
				type: 'cube_action_reply',
				data: { reqId: reqId, ok: ok, action: action }
			}, '*');
		} catch (e) {}
	}

	function installCubeBatteryTracker() {
		if (CSTPP._batTrackerInstalled) return;
		CSTPP._batTrackerInstalled = true;

		if (typeof giikerutil !== 'undefined' && typeof giikerutil.updateBattery === 'function') {
			var origUpdBat = giikerutil.updateBattery;
			giikerutil.updateBattery = function (val) {
				var parsed = parseBatteryPayload(val, cubeBatState.name);
				var isConn = (typeof GiikerCube === 'undefined' || !GiikerCube.isConnected || GiikerCube.isConnected());
				if (isConn) {
					cubeBatState.connected = true;
					if (parsed.level !== null) {
						cubeBatState.level = parsed.level;
						if (batInitPollTimer) { clearTimeout(batInitPollTimer); batInitPollTimer = null; }
					}
					if (parsed.name) cubeBatState.name = parsed.name;
					pushCubeBatteryState();
				}
				return origUpdBat.apply(this, arguments);
			};
		}

		if (typeof GiikerCube !== 'undefined') {
			if (typeof GiikerCube.callback === 'function') {
				var origBatCb = GiikerCube.callback;
				GiikerCube.callback = function (facelet, prevMoves, lastTs, hardware, puzzle) {
					var nm = cleanCubeName(hardware);
					var changed = !cubeBatState.connected || (nm && nm !== cubeBatState.name);
					if (changed) {
						cubeBatState.connected = true;
						if (nm) cubeBatState.name = nm;
						pushCubeBatteryState();
						if (cubeBatState.level === null && !batInitPollTimer) {
							batInitPollTimer = setTimeout(function () {
								batInitPollTimer = null;
								if (cubeBatState.connected && cubeBatState.level === null) {
									pollLiveCubeBattery();
								}
							}, 900);
						}
					}
					return origBatCb.apply(this, arguments);
				};
			}
			if (typeof GiikerCube.stop === 'function') {
				var origStop = GiikerCube.stop;
				GiikerCube.stop = function () {
					setCubeDisconnected();
					return origStop.apply(this, arguments);
				};
			}
			if (typeof GiikerCube.onDisconnect === 'function') {
				var origOnDisc = GiikerCube.onDisconnect;
				GiikerCube.onDisconnect = function () {
					setCubeDisconnected();
					return origOnDisc.apply(this, arguments);
				};
			}
		}

		on('deviceDisconnected', function () { setCubeDisconnected(false); });
		window.addEventListener('pagehide', function () { setCubeDisconnected(true); });
		window.addEventListener('pageshow', function () { pushCubeBatteryState(true); });
		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppPopupTheme', 'property', function () {
				setTimeout(function () { pushCubeBatteryState(true); }, 20);
			}, /^(?:col-|color$|uidesign$|font$|lang$)/);
		}
		if (typeof document !== 'undefined' && document.addEventListener) {
			document.addEventListener('visibilitychange', function () {
				if (document.visibilityState === 'visible' && cubeBatState.connected) {
					requestScreenWakeLock();
				}
			});
		}
	}

	// =========================================================================
	// 4.1 Local Auto-Backups (chrome.storage.local)
	// =========================================================================
	var autoBackupSolveCnt = 0;
	var lastAutoBackupTs = 0;
	var lastExportedPreImportSnap = null;
	var restoringBackupInProgress = false;
	var origExportAllRef = null;

	function readLocalPropertiesObj() {
		try {
			var rawP = typeof localStorage !== 'undefined' && localStorage['properties'];
			if (rawP && typeof rawP === 'string' && rawP.charCodeAt(0) === 123) {
				return JSON.parse(rawP);
			}
		} catch (e) {}
		return null;
	}

	function attachExtensionExportFields(exportObj) {
		if (!exportObj || typeof exportObj !== 'object') return exportObj;
		// Always include full extension settings, recon edits & inspection times under session_* Arrays
		// so File Export, Google Drive, csTimer Server/WCA sliced sync, AND vanilla csTimer (extension OFF)
		// all remain 100% compatible!
		exportObj['session_cstpp_state'] = exportExtensionStateEntry();
		var inspEntries = exportAllInspEntries();
		if (inspEntries.length > 0) {
			exportObj['session_cstpp_insp'] = inspEntries;
		}
		var reconEntries = exportAllReconEdits();
		if (reconEntries.length > 0) {
			exportObj['session_cstpp_recon'] = reconEntries;
		}
		if (typeof kernel === 'undefined' || !kernel.getProp || kernel.getProp('cstppExpGyro', true)) {
			var entries = exportAllGyroEntries();
			if (entries.length > 0) {
				exportObj['session_cstpp_gyro'] = entries;
			}
		}
		return exportObj;
	}

	function buildAndSaveBackupSnapshot(data, propsObj, reason, skipIfEmpty) {
		if (!data || typeof data !== 'object') return Promise.resolve({ ok: false });
		var solveCount = 0;
		var sessionCount = 0;
		for (var k in data) {
			if (/^session\d+$/.test(k) && Array.isArray(data[k])) {
				sessionCount++;
				solveCount += data[k].length;
			}
		}
		if (skipIfEmpty && solveCount === 0) {
			return Promise.resolve({ ok: false, skipped: 'empty' });
		}
		var bundle = { v: 2, sessions: data, properties: propsObj || null };
		var jsonStr = JSON.stringify(bundle);
		var compressed = (typeof LZString !== 'undefined' && LZString.compressToUTF16)
			? LZString.compressToUTF16(jsonStr) : jsonStr;
		var snap = {
			id: 'bk_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
			ts: Date.now(),
			reason: reason || 'auto',
			solves: solveCount,
			sessions: sessionCount,
			compressed: typeof LZString !== 'undefined' && !!LZString.compressToUTF16,
			payload: compressed
		};
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function (res) {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				resolve(res || { ok: true, id: snap.id });
			};
			pendingBatchResolvers[reqId] = finish;
			var hasBridge = isBridgePresent();
			var timeoutMs = hasBridge ? 6000 : 120;
			setTimeout(function () {
				finish(hasBridge ? { ok: false, error: 'timeout', id: snap.id } : { ok: true, id: snap.id });
			}, timeoutMs);
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'save_backup_snapshot',
					data: { reqId: reqId, snapshot: snap }
				}, '*');
			} catch (e) {
				finish({ ok: false });
			}
		});
	}

	function createBackupSnapshot(reason) {
		if (typeof storage === 'undefined' || typeof storage.exportAll !== 'function') {
			return Promise.resolve({ ok: false });
		}
		var propsObj = readLocalPropertiesObj();
		return Promise.resolve(storage.exportAll()).then(function (data) {
			return buildAndSaveBackupSnapshot(data, propsObj, reason || 'auto', false);
		});
	}

	function listBackupSnapshots() {
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function (res) {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				var list = (res && Array.isArray(res.list)) ? res.list : [];
				if (res && res.error) list._error = res.error;
				resolve(list);
			};
			pendingBatchResolvers[reqId] = finish;
			var hasBridge = isBridgePresent();
			setTimeout(function () {
				finish(hasBridge ? { list: [], error: 'timeout' } : { list: [] });
			}, hasBridge ? 3000 : 150);
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'request_backups',
					data: { reqId: reqId }
				}, '*');
			} catch (e) {
				finish({ list: [], error: 'post_error' });
			}
		});
	}

	function fetchBackupPayload(id) {
		if (!id) return Promise.resolve(null);
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function (res) {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				resolve((res && typeof res.payload === 'string') ? res.payload : null);
			};
			pendingBatchResolvers[reqId] = finish;
			setTimeout(function () { finish(null); }, isBridgePresent() ? 5000 : 150);
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'request_backup_payload',
					data: { reqId: reqId, id: id }
				}, '*');
			} catch (e) {
				finish(null);
			}
		});
	}

	function deleteBackupSnapshot(id) {
		return new Promise(function (resolve) {
			var reqId = ++batchReqSeq;
			var done = false;
			var finish = function (res) {
				if (done) return;
				done = true;
				delete pendingBatchResolvers[reqId];
				resolve((res && Array.isArray(res.list)) ? res.list : []);
			};
			pendingBatchResolvers[reqId] = finish;
			setTimeout(function () { finish({ list: [] }); }, 1200);
			try {
				window.postMessage({
					__cstppBridge: true,
					type: 'delete_backup_snapshot',
					data: { reqId: reqId, id: id }
				}, '*');
			} catch (e) {
				finish({ list: [] });
			}
		});
	}

	function parseSessionTimesArr(val) {
		if (Array.isArray(val)) return val;
		if (typeof val === 'string' && val.length > 0 && val.charCodeAt(0) === 91) {
			try {
				var parsed = JSON.parse(val);
				if (Array.isArray(parsed)) return parsed;
			} catch (e) {}
		}
		return [];
	}

	function parseBackupSnapshotPayload(snap, payloadStr) {
		if (!snap || typeof payloadStr !== 'string' || !payloadStr) return null;
		try {
			var raw = snap.compressed && typeof LZString !== 'undefined' && LZString.decompressFromUTF16
				? LZString.decompressFromUTF16(payloadStr) : payloadStr;
			var obj = JSON.parse(raw);
			if (!obj || typeof obj !== 'object') return null;
			var sessionsObj = (obj.v === 2 && obj.sessions && typeof obj.sessions === 'object') ? obj.sessions : obj;
			var propsObj = (obj.v === 2 && obj.properties && typeof obj.properties === 'object') ? obj.properties : null;
			return { sessionsObj: sessionsObj, propsObj: propsObj };
		} catch (e) {
			return null;
		}
	}

	function computeSessionDiff(curSessions, backupSessions) {
		var cur = (curSessions && typeof curSessions === 'object') ? curSessions : {};
		var bak = (backupSessions && typeof backupSessions === 'object') ? backupSessions : {};
		var keysMap = {};
		var k;
		for (k in cur) {
			if (/^session\d+$/.test(k)) keysMap[k] = 1;
		}
		for (k in bak) {
			if (/^session\d+$/.test(k)) keysMap[k] = 1;
		}
		var sessionDelta = 0;
		var solveAdd = 0;
		var solveRm = 0;
		var curSolves = 0;
		var newSolves = 0;
		for (k in keysMap) {
			if (!Object.prototype.hasOwnProperty.call(keysMap, k)) continue;
			var curArr = parseSessionTimesArr(cur[k]);
			var newArr = parseSessionTimesArr(bak[k]);
			curSolves += curArr.length;
			newSolves += newArr.length;
			if (curArr.length !== newArr.length) {
				sessionDelta++;
				solveAdd += Math.max(newArr.length - curArr.length, 0);
				solveRm += Math.max(curArr.length - newArr.length, 0);
			} else if (curArr.length > 0) {
				try {
					if (JSON.stringify(curArr) !== JSON.stringify(newArr)) {
						sessionDelta++;
					}
				} catch (e) {}
			}
		}
		return {
			sessionDelta: sessionDelta,
			solveAdd: solveAdd,
			solveRm: solveRm,
			curSolves: curSolves,
			newSolves: newSolves
		};
	}

	function formatBackupRestoreConfirmMsg(diff, dateStr, reasonLbl) {
		var d = diff || { sessionDelta: 0, solveAdd: 0, solveRm: 0, curSolves: 0, newSolves: 0 };
		var metaTxt = dateStr + ', ' + reasonLbl;
		return L(
			'Warning! Restoring this backup (' + metaTxt + ') will overwrite all local data!\n\nIt will modify ' + d.sessionDelta + ' session(s), add ' + d.solveAdd + ' and remove ' + d.solveRm + ' solve(s) at least (total solves: ' + d.curSolves + ' → ' + d.newSolves + ').\n\nConfirm to restore and reload the page?',
			'Внимание! Восстановление этого бэкапа (' + metaTxt + ') перезапишет все локальные данные!\n\nБудет изменено сессий: ' + d.sessionDelta + ', добавлено как минимум ' + d.solveAdd + ' и удалено ' + d.solveRm + ' сборок (всего сборок: ' + d.curSolves + ' → ' + d.newSolves + ').\n\nПродолжить восстановление и перезагрузить страницу?',
			'¡Atención! ¡Restaurar esta copia (' + metaTxt + ') sobrescribirá todos los datos locales!\n\nModificará ' + d.sessionDelta + ' sesión(es), añadirá ' + d.solveAdd + ' y eliminará ' + d.solveRm + ' resolución(es) al menos (resoluciones totales: ' + d.curSolves + ' → ' + d.newSolves + ').\n\n¿Confirmar restauración y recargar la página?',
			'注意！このバックアップ（' + metaTxt + '）を復元するとローカルデータがすべて上書きされます！\n\n' + d.sessionDelta + ' 個のセッションが変更され、少なくとも ' + d.solveAdd + ' 個のソルブが追加、' + d.solveRm + ' 個のソルブが削除されます（合計ソルブ数: ' + d.curSolves + ' → ' + d.newSolves + '）。\n\n復元してページを再読み込みしますか？'
		);
	}

	function formatBackupDeleteConfirmMsg(nSol, dateStr, reasonLbl) {
		return L(
			'Are you sure you want to delete this local backup (' + dateStr + ', ' + nSol + ' solves, ' + reasonLbl + ')?\n\nThis action cannot be undone.',
			'Вы уверены, что хотите удалить этот локальный бэкап (' + dateStr + ', ' + nSol + ' сб., ' + reasonLbl + ')?\n\nЭто действие нельзя отменить.',
			'¿Seguro que quieres eliminar esta copia local (' + dateStr + ', ' + nSol + ' resol., ' + reasonLbl + ')?\n\nEsta acción no se puede deshacer.',
			'このローカルバックアップ（' + dateStr + '、' + nSol + ' ソルブ、' + reasonLbl + '）を削除してもよろしいですか？\n\nこの操作は元に戻せません。'
		);
	}

	function applyParsedBackupSnapshot(parsed) {
		if (!parsed || !parsed.sessionsObj || typeof storage === 'undefined' || typeof storage.importAll !== 'function') {
			return Promise.resolve(false);
		}
		var sessionsObj = parsed.sessionsObj;
		var propsObj = parsed.propsObj;
		if (propsObj) {
			try {
				if (typeof localStorage !== 'undefined') {
					localStorage['properties'] = JSON.stringify(propsObj);
				}
				if (typeof kernel !== 'undefined' && typeof kernel.loadProp === 'function') {
					kernel.loadProp();
				} else if (typeof kernel !== 'undefined' && typeof kernel.setProp === 'function') {
					if (propsObj.sessionN !== undefined) kernel.setProp('sessionN', propsObj.sessionN);
					if (propsObj.sessionData !== undefined) kernel.setProp('sessionData', propsObj.sessionData);
					if (propsObj.session !== undefined) kernel.setProp('session', propsObj.session);
				}
			} catch (e) {}
		}
		restoringBackupInProgress = true;
		return Promise.resolve(storage.importAll(sessionsObj)).then(function () {
			restoringBackupInProgress = false;
			return true;
		}, function () {
			restoringBackupInProgress = false;
			return false;
		});
	}

	function restoreBackupSnapshot(snap) {
		if (!snap || typeof storage === 'undefined' || typeof storage.importAll !== 'function') {
			return Promise.resolve(false);
		}
		var payloadPromise = (typeof snap.payload === 'string' && snap.payload)
			? Promise.resolve(snap.payload)
			: fetchBackupPayload(snap.id);
		return payloadPromise.then(function (payloadStr) {
			var parsed = parseBackupSnapshotPayload(snap, payloadStr);
			if (!parsed) return false;
			return applyParsedBackupSnapshot(parsed);
		});
	}

	function openBackupsDialog() {
		var box = document.createElement('div');
		box.className = 'cstpp-backups-dlg';

		var topBar = document.createElement('div');
		topBar.className = 'cstpp-backups-bar';
		var btnNow = document.createElement('button');
		btnNow.type = 'button';
		btnNow.textContent = L('+ Backup now', '+ Создать бэкап сейчас', '+ Crear copia ahora', '+ 今すぐバックアップ');
		topBar.appendChild(btnNow);
		var statusSp = document.createElement('span');
		statusSp.className = 'cstpp-backups-status';
		topBar.appendChild(statusSp);
		box.appendChild(topBar);

		var listDiv = document.createElement('div');
		listDiv.className = 'cstpp-backups-list';
		box.appendChild(listDiv);

		function renderList(snaps) {
			listDiv.innerHTML = '';
			if (!snaps || !snaps.length) {
				var emp = document.createElement('div');
				emp.className = 'cstpp-backups-empty';
				if (snaps && (snaps._error === 'context_invalidated' || snaps._error === 'timeout')) {
					emp.textContent = L(
						'Extension was updated — please reload csTimer (F5) to access local backups.',
						'Расширение было обновлено — обновите страницу csTimer (F5) для доступа к локальным бэкапам.',
						'La extensión se actualizó — recarga csTimer (F5) para acceder a las copias locales.',
						'拡張機能が更新されました — ローカルバックアップを使うにはcsTimerを再読み込み (F5) してください。'
					);
				} else {
					emp.textContent = L('No local backups yet.', 'Локальных бэкапов пока нет.', 'Aún no hay copias locales.', 'ローカルバックアップはまだありません。');
				}
				listDiv.appendChild(emp);
				return;
			}
			for (var i = 0; i < snaps.length; i++) {
				(function (sn) {
					var row = document.createElement('div');
					row.className = 'cstpp-backups-row';
					var dt = new Date(sn.ts || 0);
					var dateStr = isNaN(dt.getTime()) ? '-' : dt.toLocaleString();
					var meta = document.createElement('span');
					meta.className = 'cstpp-backups-meta';
					var reasonLbl = sn.reason === 'manual'
						? L('manual', 'ручн.', 'manual', '手動')
						: (sn.reason === 'pre-import'
							? L('before import', 'перед импортом', 'antes de importar', 'インポート前')
							: L('auto', 'авто', 'auto', '自動'));
					meta.textContent = dateStr + ' · ' + (sn.solves || 0) + L(' solves', ' сб.', ' resol.', ' ソルブ') + ' (' + reasonLbl + ')';
					row.appendChild(meta);

					var bRest = document.createElement('button');
					bRest.type = 'button';
					bRest.textContent = L('Restore', 'Восстановить', 'Restaurar', '復元');
					bRest.addEventListener('click', function () {
						bRest.disabled = true;
						var payloadPromise = (typeof sn.payload === 'string' && sn.payload)
							? Promise.resolve(sn.payload)
							: fetchBackupPayload(sn.id);
						var curExportPromise = (typeof storage !== 'undefined' && (origExportAllRef || typeof storage.exportAll === 'function'))
							? Promise.resolve(origExportAllRef ? origExportAllRef.call(storage) : storage.exportAll()).catch(function () { return {}; })
							: Promise.resolve({});
						Promise.all([payloadPromise, curExportPromise]).then(function (pair) {
							var parsed = parseBackupSnapshotPayload(sn, pair[0]);
							if (!parsed) {
								bRest.disabled = false;
								statusSp.textContent = L('Restore failed', 'Ошибка восстановления', 'Error al restaurar', '復元に失敗しました');
								return;
							}
							var diff = computeSessionDiff(pair[1], parsed.sessionsObj);
							var msg = formatBackupRestoreConfirmMsg(diff, dateStr, reasonLbl);
							if (typeof confirm === 'function' && !confirm(msg)) {
								bRest.disabled = false;
								return;
							}
							applyParsedBackupSnapshot(parsed).then(function (ok) {
								if (ok && typeof location !== 'undefined' && location.reload) location.reload();
								else {
									bRest.disabled = false;
									statusSp.textContent = L('Restore failed', 'Ошибка восстановления', 'Error al restaurar', '復元に失敗しました');
								}
							});
						}, function () {
							bRest.disabled = false;
							statusSp.textContent = L('Restore failed', 'Ошибка восстановления', 'Error al restaurar', '復元に失敗しました');
						});
					});
					var bDel = document.createElement('button');
					bDel.type = 'button';
					bDel.textContent = '✕';
					bDel.title = L('Delete', 'Удалить', 'Eliminar', '削除');
					bDel.addEventListener('click', function () {
						var nSol = sn.solves || 0;
						var delMsg = formatBackupDeleteConfirmMsg(nSol, dateStr, reasonLbl);
						if (typeof confirm === 'function' && !confirm(delMsg)) return;
						bDel.disabled = true;
						deleteBackupSnapshot(sn.id).then(renderList);
					});
					row.appendChild(bRest);
					row.appendChild(bDel);
					listDiv.appendChild(row);
				})(snaps[i]);
			}
		}

		btnNow.addEventListener('click', function () {
			btnNow.disabled = true;
			statusSp.textContent = L('Saving…', 'Сохранение…', 'Guardando…', '保存中…');
			createBackupSnapshot('manual').then(function (res) {
				btnNow.disabled = false;
				if (res && res.ok) {
					statusSp.textContent = L('✓ Saved', '✓ Сохранено', '✓ Guardado', '✓ 保存しました');
					if (Array.isArray(res.list)) renderList(res.list);
					else listBackupSnapshots().then(renderList);
				} else if (res && (res.error === 'context_invalidated' || res.error === 'timeout')) {
					statusSp.textContent = L('Reload page (F5) & retry', 'Обновите страницу (F5)', 'Recarga (F5) y reintenta', 'F5で再読み込みしてください');
				} else {
					statusSp.textContent = L('Save failed', 'Ошибка сохранения', 'Error al guardar', '保存に失敗しました');
				}
			}, function () {
				btnNow.disabled = false;
				statusSp.textContent = L('Save failed', 'Ошибка сохранения', 'Error al guardar', '保存に失敗しました');
			});
		});

		listBackupSnapshots().then(renderList);

		if (typeof kernel !== 'undefined' && typeof kernel.showDialog === 'function') {
			var $c = (typeof $ === 'function') ? $(box) : box;
			kernel.showDialog([$c, $.noop, $.noop, $.noop], 'cstpp_backups', L('csTimer++ Local Backups', 'Локальные бэкапы csTimer++', 'Copias locales de csTimer++', 'csTimer++ ローカルバックアップ'));
		}
	}

	function injectBackupsOptionButton() {
		var optTable = document.querySelector && document.querySelector('table.opttable');
		if (!optTable) return;
		if (optTable.querySelector && optTable.querySelector('.cstpp-backups-opt-row')) return;
		var autoCb = optTable.querySelector && optTable.querySelector('input[name="cstppAutoBackup"]');
		if (!autoCb) return;
		var anchorRow = autoCb.closest ? autoCb.closest('tr') : null;
		if (!anchorRow || !anchorRow.parentNode) return;
		var tr = document.createElement('tr');
		tr.className = 'cstpp-backups-opt-row';
		var td1 = document.createElement('td');
		td1.colSpan = 2;
		var btn = document.createElement('input');
		btn.type = 'button';
		btn.value = L('Manage Local Backups…', 'Управление локальными бэкапами…', 'Gestionar copias locales…', 'ローカルバックアップを管理…');
		btn.addEventListener('click', openBackupsDialog);
		td1.appendChild(btn);
		var helpSpan = document.createElement('span');
		helpSpan.className = 'click opthelp';
		helpSpan.setAttribute('data', 'cstppBackupsBtn');
		helpSpan.textContent = ' [?] ';
		helpSpan.addEventListener('click', function () {
			var reg = optHelpRegistry['cstppBackupsBtn'];
			if (!reg) return;
			if (helpSpan.textContent.trim() === '[?]') {
				helpSpan.innerHTML = '<br> [?] ' + reg.text;
			} else {
				helpSpan.textContent = ' [?] ';
			}
		});
		td1.appendChild(helpSpan);
		var td2 = document.createElement('td');
		td2.className = 'sr';
		tr.appendChild(td1);
		tr.appendChild(td2);
		anchorRow.parentNode.insertBefore(tr, anchorRow.nextSibling);
	}

	function installLocalBackups() {
		if (CSTPP._backupsInstalled) return;
		CSTPP._backupsInstalled = true;

		if (typeof kernel !== 'undefined' && kernel.regProp) {
			registerOptionHelp(
				'cstppAutoBackup',
				L('Auto session backups', 'Авто-бэкапы сессий', 'Copias automáticas de sesión', 'セッション自動バックアップ'),
				L(
					'Periodically saves compressed local session snapshots (up to 5 latest) in extension storage and automatically creates a safety backup right before every Import so you can undo bad imports in one click.',
					'Периодически сохраняет сжатые локальные снапшоты ваших сессий (до 5 последних) в хранилище расширения и автоматически делает защитный бэкап прямо перед каждым Импортом, чтобы неудачный импорт можно было откатить в 1 клик.',
					'Guarda periódicamente copias locales comprimidas de tus sesiones (hasta las 5 últimas) y crea automáticamente una copia de seguridad justo antes de cada Importación para deshacer importaciones fallidas con un clic.',
					'圧縮されたローカルセッションのスナップショット（最大5件）を自動保存し、インポート直前にも安全バックアップを自動作成してワンクリックで元に戻せます。'
				)
			);
			registerOptionHelp(
				'cstppBackupsBtn',
				L('Manage local backups', 'Управление локальными бэкапами', 'Gestionar copias locales', 'ローカルバックアップを管理'),
				L(
					'Opens your saved csTimer++ local snapshots to create a manual backup or restore any previous snapshot in one click.',
					'Открывает список сохранённых локальных снапшотов csTimer++: можно создать бэкап вручную или восстановить любой прошлый снапшот в один клик.',
					'Abre tus copias locales guardadas de csTimer++ para crear una copia manual o restaurar cualquier copia anterior con un clic.',
					'保存済みのcsTimer++ローカルスナップショット一覧を開き、手動バックアップの作成やワンクリック復元を行えます。'
				)
			);

			kernel.regProp('kernel', 'cstppAutoBackup', 0, L('Auto session backups', 'Авто-бэкапы сессий', 'Copias automáticas de sesión', 'セッション自動バックアップ'), [true], 1);
		}

		if (typeof kernel !== 'undefined' && kernel.regListener) {
			kernel.regListener('cstppBackupDlg', 'dialog', function (sig, val) {
				if (val === 'option') {
					injectBackupsOptionButton();
					setTimeout(injectBackupsOptionButton, 0);
				}
			});
			kernel.regListener('cstppAutoBkSolve', 'timestd', function () {
				lastExportedPreImportSnap = null;
				var on = !!(kernel.getProp && kernel.getProp('cstppAutoBackup', true));
				if (!on) return;
				autoBackupSolveCnt++;
				var now = Date.now();
				if (autoBackupSolveCnt >= 15 && (now - lastAutoBackupTs) > 120000) {
					autoBackupSolveCnt = 0;
					lastAutoBackupTs = now;
					createBackupSnapshot('auto').catch(function () {});
				}
			});
		}
	}

	// =========================================================================
	// Ergonomic 3x3 Move Scorer & WCA Random-State Ergonomic Scramble Solver
	// =========================================================================
	var ERGO_BASE_SCRAMBLE = {
		U: [1.00, 1.35, 1.00],
		R: [1.00, 1.35, 1.00],
		L: [1.15, 1.55, 1.15],
		F: [1.25, 1.95, 1.25],
		D: [1.65, 2.15, 1.50],
		B: [3.20, 4.10, 3.20],
		Rw: [1.10, 1.58, 1.10],
		Uw: [1.15, 1.68, 1.15],
		Lw: [1.28, 1.78, 1.28],
		Fw: [1.32, 2.02, 1.32],
		Dw: [1.75, 2.30, 1.65],
		Bw: [3.40, 4.30, 3.40]
	};
	var ERGO_BASE_SOLVE = {
		U: [1.00, 1.35, 1.00],
		R: [1.00, 1.35, 1.00],
		L: [1.15, 1.55, 1.15],
		F: [1.25, 1.90, 1.25],
		D: [1.35, 1.80, 1.25],
		B: [3.10, 4.00, 3.10],
		Rw: [1.08, 1.55, 1.08],
		Uw: [1.12, 1.65, 1.12],
		Lw: [1.25, 1.75, 1.25],
		Fw: [1.28, 1.98, 1.28],
		Dw: [1.70, 2.25, 1.60],
		Bw: [3.35, 4.25, 3.35]
	};

	function scoreMoveSequence(movesOrStr, profile) {
		var toks = Array.isArray(movesOrStr)
			? movesOrStr
			: String(movesOrStr || '').trim().split(/\s+/);
		var baseTbl = (profile === 'solve') ? ERGO_BASE_SOLVE : ERGO_BASE_SCRAMBLE;
		var isSolve = (profile === 'solve');
		var score = 0;
		var len = 0;
		var bCnt = 0;
		var dCnt = 0;
		var prevF = '';
		var prev2F = '';
		var prevMod = 0;

		for (var i = 0; i < toks.length; i++) {
			var raw = String(toks[i] || '').trim();
			if (!raw) continue;
			var isWide = raw.length >= 2 && raw.charAt(1) === 'w';
			var f = isWide ? raw.slice(0, 2) : raw.charAt(0);
			if (!baseTbl[f]) continue;
			len++;
			var suf = raw.slice(f.length);
			var mod = suf === '' ? 0 : (suf === '2' ? 1 : 2);
			if (f === 'B' || f === 'Bw') bCnt++;
			if (f === 'D' || f === 'Dw') dCnt++;
			score += baseTbl[f][mod];

			if (prevF) {
				var pair = prevF + '|' + f;
				if (pair === 'F|B' || pair === 'B|F') score += 1.50;
				else if (pair === 'B|D' || pair === 'D|B') score += 1.35;
				else if (pair === 'F|D' || pair === 'D|F') score += (isSolve ? 0.35 : 0.55);
				else if (pair === 'B|R' || pair === 'R|B' || pair === 'B|L' || pair === 'L|B') score += 0.55;
				else if (pair === 'R|U' || pair === 'U|R') score -= 0.28;
				else if (pair === 'L|U' || pair === 'U|L') score -= 0.22;
				else if (pair === 'R|F' || pair === 'F|R') score -= 0.16;
				else if (pair === 'L|F' || pair === 'F|L') score -= 0.12;
				else if (pair === 'U|F' || pair === 'F|U') score -= 0.10;
				else if (isSolve && (pair === 'R|D' || pair === 'D|R')) score -= 0.20;
				else if (isSolve && (pair === 'L|D' || pair === 'D|L')) score -= 0.12;
				else if (isSolve && (pair === 'Rw|U' || pair === 'U|Rw' || pair === 'Rw|R' || pair === 'R|Rw' || pair === 'Rw|F' || pair === 'F|Rw')) score -= 0.22;
				else if (isSolve && (pair === 'Uw|R' || pair === 'R|Uw' || pair === 'Uw|L' || pair === 'L|Uw' || pair === 'Uw|F' || pair === 'F|Uw' || pair === 'Uw|U' || pair === 'U|Uw')) score -= 0.20;
				else if (isSolve && (pair === 'Fw|R' || pair === 'R|Fw' || pair === 'Fw|U' || pair === 'U|Fw')) score -= 0.18;
				else if (isSolve && (pair === 'Lw|U' || pair === 'U|Lw')) score -= 0.16;
				else if ((prevF === 'B' && isWide) || (prevF.length === 2 && f === 'B')) score += 0.50;

				if (prevMod === 1 && (prevF === 'F' || prevF === 'B' || prevF === 'D') && (f === 'B' || f === 'D')) {
					score += 0.50;
				}
			}
			if (prev2F === 'B' && f === 'B') score += 0.65;
			prev2F = prevF;
			prevF = f;
			prevMod = mod;
		}
		return { score: score, len: len, bCnt: bCnt, dCnt: dCnt };
	}

	// Exact outer+rot / rot+outer -> wide move collapse map (verified on CubieCube: L' x' === x' L' === Rw', etc.)
	var ROT_OUTER_WIDE_PAIR = {
		'L|x': 'Rw', 'x|L': 'Rw',
		"L'|x'": "Rw'", "x'|L'": "Rw'",
		'L2|x2': 'Rw2', 'x2|L2': 'Rw2',
		'D|y': 'Uw', 'y|D': 'Uw',
		"D'|y'": "Uw'", "y'|D'": "Uw'",
		'D2|y2': 'Uw2', 'y2|D2': 'Uw2',
		'B|z': 'Fw', 'z|B': 'Fw',
		"B'|z'": "Fw'", "z'|B'": "Fw'",
		'B2|z2': 'Fw2', 'z2|B2': 'Fw2'
	};

	function collapseMoveRotations(movesOrStr) {
		var isArr = Array.isArray(movesOrStr);
		var toks = isArr ? movesOrStr.slice() : String(movesOrStr || '').trim().split(/\s+/).filter(Boolean);
		var out = [];
		for (var i = 0; i < toks.length; i++) {
			if (i + 1 < toks.length) {
				var wide = ROT_OUTER_WIDE_PAIR[toks[i] + '|' + toks[i + 1]];
				if (wide) {
					out.push(wide);
					i++;
					continue;
				}
			}
			out.push(toks[i]);
		}
		return isArr ? out : out.join(' ');
	}

	var _ergoMin2PhaseSearcher = null;
	var _ergoReentryGuard = false;
	var PURE_333_SCR_RE = /^[URFDLB][2']?(?:\s+[URFDLB][2']?){7,29}$/;

	function applyOuterMovesToCubie(scrStr) {
		var CC = mathlib.CubieCube;
		var c = new CC();
		c.ori = 0;
		var parts = String(scrStr || '').trim().split(/\s+/);
		for (var i = 0; i < parts.length; i++) {
			if (parts[i]) c.selfMoveStr(parts[i], false);
		}
		return c;
	}

	function ensureErgoSearcher() {
		if (_ergoMin2PhaseSearcher) return _ergoMin2PhaseSearcher;
		if (typeof min2phase === 'undefined' || !min2phase.Search) return null;
		var s = new min2phase.Search();
		var origSolToStr = min2phase.Search.prototype.solutionToString;
		var origInitP2Pre = min2phase.Search.prototype.initPhase2Pre;
		s.solutionToString = function () {
			var res = origSolToStr.call(this);
			if (this._ergoHook && res && res.indexOf('Error') !== 0) {
				this._ergoHook(res);
				if (this._ergoMaxDepth) {
					this.sol = Math.max(this.sol, this._ergoMaxDepth + 1);
				}
			}
			return res;
		};
		if (typeof origInitP2Pre === 'function') {
			s.initPhase2Pre = function () {
				if (this._ergoDeadline && (this.probe & 31) === 0 && Date.now() >= this._ergoDeadline) {
					this.probe = this.probeMax;
					return 0;
				}
				return origInitP2Pre.call(this);
			};
		}
		_ergoMin2PhaseSearcher = s;
		return s;
	}

	function optimize3x3Scramble(origScr, opts) {
		var rawStr = typeof origScr === 'string' ? origScr : String(origScr || '');
		var trimmedRaw = rawStr.trim();
		var hasNewline = /[\r\n]/.test(trimmedRaw);
		var cleanOrig = trimmedRaw.replace(/\s+/g, ' ');
		var origMet = scoreMoveSequence(cleanOrig, 'scramble');
		if (!cleanOrig || hasNewline || !PURE_333_SCR_RE.test(cleanOrig) ||
			typeof mathlib === 'undefined' || !mathlib.CubieCube) {
			return { scramble: rawStr, origMetrics: origMet, bestMetrics: origMet, candidatesTried: 1 };
		}
		var searcher = ensureErgoSearcher();
		if (!searcher) {
			return { scramble: rawStr, origMetrics: origMet, bestMetrics: origMet, candidatesTried: 1 };
		}
		try {
			var budgetMs = (opts && typeof opts.budgetMs === 'number') ? opts.budgetMs : 36;
			var maxDepth = (opts && typeof opts.maxDepth === 'number') ? opts.maxDepth : 22;
			var t0 = Date.now();
			var targetCC = applyOuterMovesToCubie(cleanOrig);
			var origFace = targetCC.toFaceCube();

			var bestScr = cleanOrig;
			var bestMet = origMet;
			var bestObj = origMet.score + Math.max(0, origMet.len - 21) * 0.8;
			var seen = {};
			seen[cleanOrig] = 1;
			var tried = 1;
			var hits = 0;

			searcher._ergoMaxDepth = maxDepth;
			searcher._ergoDeadline = t0 + budgetMs;
			searcher._ergoHook = function (raw) {
				var cand = String(raw || '').replace(/\s+/g, ' ').trim();
				if (!cand || seen[cand]) return;
				seen[cand] = 1;
				tried++;
				hits++;
				var m = scoreMoveSequence(cand, 'scramble');
				if (m.len < 8 || m.len > maxDepth) return;
				var obj = m.score + Math.max(0, m.len - 21) * 0.8;
				if (obj < bestObj) {
					bestObj = obj;
					bestMet = m;
					bestScr = cand;
				}
				if (hits >= 250 || Date.now() >= searcher._ergoDeadline || (m.bCnt === 0 && m.dCnt <= 1 && m.len <= 21)) {
					searcher.probe = searcher.probeMax;
				}
			};

			searcher.solution(origFace, maxDepth, 2500, 1200, 2);
			searcher._ergoHook = null;
			searcher._ergoDeadline = 0;

			// 100% mathematical guarantee: final scramble reaches the EXACT same WCA cube state!
			if (bestScr !== cleanOrig) {
				var chkCC = applyOuterMovesToCubie(bestScr);
				if (!chkCC.isEqual(targetCC)) {
					return { scramble: cleanOrig, origMetrics: origMet, bestMetrics: origMet, candidatesTried: tried };
				}
			}
			return { scramble: bestScr, origMetrics: origMet, bestMetrics: bestMet, candidatesTried: tried };
		} catch (e) {
			try { searcher._ergoHook = null; searcher._ergoDeadline = 0; } catch (e2) {}
			return { scramble: cleanOrig, origMetrics: origMet, bestMetrics: origMet, candidatesTried: 1 };
		}
	}

	function isErgoScrambleEnabled() {
		return !!(typeof kernel !== 'undefined' && kernel.getProp && kernel.getProp('cstppErgoScr', false));
	}

	function installErgonomicScrambleSolver() {
		if (CSTPP._ergoScrInstalled) return;
		CSTPP._ergoScrInstalled = true;

		if (typeof kernel !== 'undefined' && typeof kernel.regProp === 'function') {
			registerOptionHelp(
				'cstppErgoScr',
				L('Ergonomic 3x3 scrambles', 'Эргономичные скрамблы 3×3', 'Mezclas ergonómicas 3×3', 'エルゴノミック3×3スクランブル'),
				L(
					'Keeps the exact WCA random-state cube distribution while picking a more fingertrick-friendly 3×3 scramble sequence with far fewer awkward B / D moves (also applies to csTimer++ 3×3 trainers).',
					'Сохраняет 100% честное WCA random-state распределение состояний куба, но выбирает более удобную для рук последовательность ходов 3×3 с минимумом неудобных B / D (работает и для 3×3 тренажёров csTimer++).',
					'Mantiene la distribución aleatoria oficial WCA mientras elige una secuencia 3×3 más cómoda para los dedos con muchos menos giros incómodos B / D (también en entrenadores 3×3 de csTimer++).',
					'WCAの完全なランダム状態分布を維持したまま、不自然なB / D手を大幅に減らした回しやすい3×3スクランブル手順を選びます（csTimer++の3×3トレーナーにも適用）。'
				)
			);
			kernel.regProp(
				'scramble',
				'cstppErgoScr',
				0,
				L('Ergonomic 3x3 scrambles (fewer B / D moves)', 'Эргономичные скрамблы 3×3 (меньше B / D ходов)', 'Mezclas ergonómicas 3×3 (menos B / D)', 'エルゴノミック3×3スクランブル（B / D削減）'),
				[false],
				1
			);
		}

		// 1) Hook csTimerWorker.getScramble for WCA 3x3 & 3x3 OH (worker-generated random-state)
		if (typeof csTimerWorker !== 'undefined' && csTimerWorker && typeof csTimerWorker.getScramble === 'function' && !csTimerWorker._cstppErgoWrapped) {
			csTimerWorker._cstppErgoWrapped = true;
			var origWorkerGetScr = csTimerWorker.getScramble;
			csTimerWorker.getScramble = function (args, callback) {
				var sType = args && args[0];
				if ((sType === '333' || sType === '333oh') && isErgoScrambleEnabled() && typeof callback === 'function') {
					return origWorkerGetScr.call(this, args, function (scr) {
						if (!_ergoReentryGuard && typeof scr === 'string' && PURE_333_SCR_RE.test(scr.trim())) {
							_ergoReentryGuard = true;
							try { scr = optimize3x3Scramble(scr).scramble; } finally { _ergoReentryGuard = false; }
						}
						return callback(scr);
					});
				}
				return origWorkerGetScr.apply(this, arguments);
			};
		}

		// 2) Hook scramble_333.getRandomScramble & scrMgr.scramblers['333'] (covers non-worker fallback & csTimer++ trainers)
		if (typeof scramble_333 !== 'undefined' && scramble_333 && typeof scramble_333.getRandomScramble === 'function' && !scramble_333._cstppErgoWrapped) {
			scramble_333._cstppErgoWrapped = true;
			var origGetRnd333 = scramble_333.getRandomScramble;
			var wrappedGetRnd333 = function () {
				var scr = origGetRnd333.apply(this, arguments);
				if (!_ergoReentryGuard && isErgoScrambleEnabled() && typeof scr === 'string' && PURE_333_SCR_RE.test(scr.trim())) {
					_ergoReentryGuard = true;
					try { scr = optimize3x3Scramble(scr).scramble; } finally { _ergoReentryGuard = false; }
				}
				return scr;
			};
			scramble_333.getRandomScramble = wrappedGetRnd333;
			if (typeof scrMgr !== 'undefined' && scrMgr.scramblers && scrMgr.scramblers['333'] === origGetRnd333) {
				scrMgr.scramblers['333'] = wrappedGetRnd333;
			}
		}

		// 3) Clear stale cached 3x3/333oh scrambles when toggling cstppErgoScr so next scramble applies immediately
		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppErgoScrCache', 'property', function (sig, val) {
				if (val && val[0] === 'cstppErgoScr') {
					try {
						var rawC = localStorage['cachedScr'];
						if (rawC) {
							var obj = JSON.parse(rawC);
							if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
								var dirty = false;
								for (var ck in obj) {
									if (Object.prototype.hasOwnProperty.call(obj, ck) &&
										(ck.indexOf('["333",') === 0 || ck.indexOf('["333oh",') === 0)) {
										delete obj[ck];
										dirty = true;
									}
								}
								if (dirty) localStorage['cachedScr'] = JSON.stringify(obj);
							}
						}
					} catch (e) {}
				}
			});
		}
	}

	function flushReady() {
		if (csTimerReady) return;
		csTimerReady = true;
		loadFromKernelProp();
		try { window.postMessage({ __cstppBridge: true, type: 'request_config' }, '*'); } catch (e) {}
		installGlobalMethodAndTagsProps();
		installInspectionTracker();
		installNativeScrambleView();
		installErgonomicScrambleSolver();
		installSmartScrHinterFix();
		installGyroExportImportHook();
		installCubeBatteryTracker();
		installLocalBackups();
		var q = readyQueue.slice();
		readyQueue = [];
		for (var i = 0; i < q.length; i++) {
			try { q[i](); } catch (e) { console.error('[csTimer++] module init error:', e); }
		}
		bootComplete = true;
		sanitizePropsForVanilla();
		pushCubeBatteryState(true);
	}

	var CSTPP = {
		_initialized: true,
		version: '1.6.1',
		ergonomics: {
			scoreMoveSequence: scoreMoveSequence,
			collapseMoveRotations: collapseMoveRotations,
			optimize3x3Scramble: optimize3x3Scramble,
			isErgoScrambleEnabled: isErgoScrambleEnabled
		},
		backups: {
			create: createBackupSnapshot,
			list: listBackupSnapshots,
			remove: deleteBackupSnapshot,
			restore: restoreBackupSnapshot,
			computeDiff: computeSessionDiff,
			formatRestoreConfirm: formatBackupRestoreConfirmMsg,
			formatDeleteConfirm: formatBackupDeleteConfirmMsg,
			openDialog: openBackupsDialog
		},
		DEFAULT_VCUBE_BINDINGS: DEFAULT_VCUBE_BINDINGS,
		normalizeVcubeMoveName: normalizeVcubeMoveName,
		normalizeVcubeBindings: normalizeVcubeBindings,
		getCsTimerThemeColors: getCsTimerThemeColors,
		colorUtils: {
			parseRgb: parseCssColorRgb,
			rgbToHex: rgbToHex,
			mixRgb: mixRgb,
			rgbLum: rgbLum
		},
		getLocale: getLocale,
		L: L,
		isRuLocale: isRuLocale,
		getSolvingMethod: getSolvingMethod,
		getCustomInspectionSec: getCustomInspectionSec,
		isInspInSolveTimeEnabled: isInspInSolveTimeEnabled,
		markInspAddedToTimeArr: markInspAddedToTimeArr,
		getRealInspectionElapsedMs: getRealInspectionElapsedMs,
		clearPendingInspection: clearPendingInspection,
		registerOptionHelp: registerOptionHelp,
		getOptionHelpRegistry: function () { return optHelpRegistry; },
		isWakeLockActive: function () { return !!wakeLockSentinel || !!wakeLockWant; },
		onReady: onReady,
		on: on,
		emit: emit,
		getConfig: function () { return config; },
		updateConfig: updateConfig,
		exportExtensionStateEntry: exportExtensionStateEntry,
		sanitizePropsForVanilla: sanitizePropsForVanilla,
		packGyroRecord: packGyroRecord,
		unpackGyroRecord: unpackGyroRecord,
		saveSolveGyro: saveSolveGyro,
		getSolveGyro: getSolveGyro,
		exportAllGyroEntries: exportAllGyroEntries,
		importGyroEntries: importGyroEntries,
		saveReconEdit: saveReconEdit,
		getReconEdit: getReconEdit,
		deleteReconEdit: deleteReconEdit,
		exportAllReconEdits: exportAllReconEdits,
		importReconEdits: importReconEdits,
		saveSolveInsp: saveSolveInsp,
		getSolveInsp: getSolveInsp,
		setPendingInspectionMs: setPendingInspectionMs,
		hasPendingInspection: hasPendingInspection,
		commitPendingInspection: commitPendingInspection,
		exportAllInspEntries: exportAllInspEntries,
		importInspEntries: importInspEntries,
		getCubeBatteryState: function () {
			return {
				onCsTimer: true,
				connected: !!cubeBatState.connected,
				level: cubeBatState.connected ? cubeBatState.level : null,
				name: cubeBatState.connected ? cubeBatState.name : ''
			};
		},
		emitGyro: function (quat) { emit('gyro', quat); }
	};

	window.__CSTIMER_PP__ = CSTPP;

	(function waitLoop(tries) {
		if (isCsTimerLoaded()) {
			window.$(function () { setTimeout(flushReady, 30); });
			return;
		}
		if (tries > 300) return;
		setTimeout(function () { waitLoop(tries + 1); }, 50);
	})(0);
})();
