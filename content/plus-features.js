"use strict";

/**
 * csTimer++ — Offline csTimer+ Essentials (Categories 3–5)
 *
 * 100% offline, zero external requests, zero floating clutter, native csTimer Options:
 *  - Multi-puzzle Scramble Image Gallery for MBLD (`r3ni`) & Relays (`r3`, `r234..r234567`, `rmngf`)
 *  - MBLD Auto-Stop (60 min or WCA 10 min/cube max 60 min) + Web Audio milestone alerts
 *  - Silent BLD Mode (mute inspection / +2 / DNF voice in BLD) + instant `Esc` voice skip
 *  - Offline Single / Ao5 / Ao12 PB & WCA World Record alerts (Web Audio chime or local Speech API)
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	// Official WCA Single World Records in milliseconds (2026)
	var WCA_SINGLE_WR_MS = {
		'333': 2510,
		'222so': 390,
		'444wca': 15180,
		'555wca': 29490,
		'666wca': 57690,
		'777wca': 87470,
		'333ni': 11560,
		'444bld': 58860,
		'555bld': 118590,
		'333oh': 5620,
		'pyrso': 700,
		'skbso': 730,
		'clkwca': 1530,
		'mgmp': 21040,
		'sqrs': 2850
	};

	var MULTI_PUZZLE_RE = /^r(3(ni)?|23\d+w?|mngf)$/;
	var TYPES_NNN = ['222', '333', '444', '555', '666', '777'];

	function L(en, ru, es, ja) {
		return CSTPP.L ? CSTPP.L(en, ru, es, ja) : en;
	}

	function getLocale() {
		return CSTPP.getLocale ? CSTPP.getLocale() : 'en';
	}

	function getActiveScrType() {
		try {
			var sels = document.querySelectorAll('#scrambleDiv select');
			if (sels.length >= 2 && sels[1] && sels[1].value) return sels[1].value;
		} catch (e) {}
		if (typeof tools !== 'undefined' && tools.getCurScramble) {
			var cur = tools.getCurScramble();
			if (cur && cur[0]) return cur[0];
		}
		return (typeof kernel !== 'undefined' && kernel.getProp) ? (kernel.getProp('scrType') || '') : '';
	}

	function isBldActive() {
		return /^(?:333ni|444bld|555bld|r3ni)$|bld/i.test(String(getActiveScrType() || ''));
	}

	function parseMultiScrambles(type, scrStr) {
		if (!type || !scrStr || !MULTI_PUZZLE_RE.test(type)) return [];
		var subScrs = [];
		var blockRe = /(?:^|\n)\s*(\d+|3oh|pyr|skb|sq1|clk|mgm)\)\s*([\s\S]*?)(?=\n\s*(?:\d+|3oh|pyr|skb|sq1|clk|mgm)\)|$)/g;
		String(scrStr).replace(blockRe, function (m, p1, p2) {
			var subType = type.indexOf('r3') === 0
				? '333'
				: (type === 'rmngf'
					? p1.replace('3oh', '333').padEnd(3, p1)
					: (TYPES_NNN[subScrs.length] || '333'));
			subScrs.push({ label: p1, scr: [subType, p2.trim(), 0] });
		});
		return subScrs;
	}

	// --- Offline Web Audio Synth + Speech + Instant Esc Skip ---
	var audioCtx = null;
	var activeAudioEls = [];

	function getAudioVolume() {
		var v = (typeof kernel !== 'undefined' && kernel.getProp) ? Number(kernel.getProp('voiceVol', 100)) : 100;
		if (!isFinite(v)) v = 100;
		return Math.max(0.05, Math.min(1, v / 100));
	}

	function ensureAudioCtx() {
		if (audioCtx) {
			if (audioCtx.state === 'suspended' && audioCtx.resume) {
				try { audioCtx.resume(); } catch (e) {}
			}
			return audioCtx;
		}
		var Ctx = window.AudioContext || window.webkitAudioContext;
		if (!Ctx) return null;
		try { audioCtx = new Ctx(); } catch (e) { return null; }
		return audioCtx;
	}

	function playNotes(notes) {
		var ctx = ensureAudioCtx();
		if (!ctx) return;
		var vol = getAudioVolume() * 0.22;
		var now = ctx.currentTime;
		for (var i = 0; i < notes.length; i++) {
			var n = notes[i]; // [freq, startOffsetSec, durSec, type]
			try {
				var osc = ctx.createOscillator();
				var gain = ctx.createGain();
				osc.type = n[3] || 'sine';
				osc.frequency.setValueAtTime(n[0], now + n[1]);
				gain.gain.setValueAtTime(0.0001, now + n[1]);
				gain.gain.exponentialRampToValueAtTime(vol, now + n[1] + 0.015);
				gain.gain.exponentialRampToValueAtTime(0.0001, now + n[1] + n[2]);
				osc.connect(gain);
				gain.connect(ctx.destination);
				osc.start(now + n[1]);
				osc.stop(now + n[1] + n[2] + 0.02);
			} catch (e) {}
		}
	}

	function playPbChime(isWr) {
		if (isWr) {
			playNotes([[523.25, 0, 0.14], [659.25, 0.09, 0.14], [783.99, 0.18, 0.16], [1046.5, 0.28, 0.34]]);
		} else {
			playNotes([[523.25, 0, 0.13], [659.25, 0.09, 0.13], [783.99, 0.18, 0.26]]);
		}
	}

	function playMbldBeep(count) {
		var seq = [];
		for (var i = 0; i < (count || 1); i++) {
			seq.push([880, i * 0.22, 0.14, 'triangle']);
		}
		playNotes(seq);
	}

	function speakOffline(text) {
		try {
			if (typeof window.speechSynthesis === 'undefined' || typeof window.SpeechSynthesisUtterance === 'undefined') return;
			window.speechSynthesis.cancel();
			var u = new window.SpeechSynthesisUtterance(text);
			var loc = getLocale();
			u.lang = loc === 'ru' ? 'ru-RU' : (loc === 'es' ? 'es-ES' : (loc === 'ja' ? 'ja-JP' : 'en-US'));
			u.volume = getAudioVolume();
			u.rate = 1.08;
			window.speechSynthesis.speak(u);
		} catch (e) {}
	}

	function stopAllVoicePlayback() {
		try {
			if (typeof window.speechSynthesis !== 'undefined' && window.speechSynthesis.cancel) {
				window.speechSynthesis.cancel();
			}
		} catch (e) {}
		for (var i = activeAudioEls.length - 1; i >= 0; i--) {
			try {
				activeAudioEls[i].pause();
				activeAudioEls[i].currentTime = 0;
			} catch (e) {}
		}
		activeAudioEls.length = 0;
	}

	// --- Feature 5B: Inspection Audio Coach (offline voice clips + custom warning times) ---
	var inspCoachInterval = null;
	var inspCoachStartWall = 0;
	var inspCoachWarnSecs = [];
	var inspCoachFired = {};
	var inspCoachActive = false;
	var inspCoachEls = [];
	var inspCoachLog = [];
	var inspCoachElapsedOverride = null;

	function parseInspWarnTimes(raw) {
		if (Array.isArray(raw)) raw = raw.join(' ');
		var parts = String(raw === undefined || raw === null ? '' : raw).replace(/[,;]+/g, ' ').split(/\s+/);
		var out = [];
		for (var i = 0; i < parts.length; i++) {
			var tok = parts[i];
			if (!/^\d+$/.test(tok)) continue;
			var n = parseInt(tok, 10);
			if (!isFinite(n) || n < 1 || n > 600) continue;
			if (out.indexOf(n) === -1) out.push(n);
		}
		out.sort(function (a, b) { return a - b; });
		return out.length ? out : [8, 12];
	}

	function normalizeInspWarnTimes(raw) {
		return parseInspWarnTimes(raw).join(' ');
	}

	function isInspCoachMuted() {
		if (typeof kernel === 'undefined' || !kernel.getProp) return false;
		return !!(kernel.getProp('cstppBldSilent', true) && isBldActive());
	}

	function stopInspCoachEls() {
		for (var i = inspCoachEls.length - 1; i >= 0; i--) {
			try {
				if (inspCoachEls[i].pause) inspCoachEls[i].pause();
				inspCoachEls[i].currentTime = 0;
			} catch (e) {}
		}
		inspCoachEls.length = 0;
	}

	function playInspCoachSecond(sec) {
		var clipMap = (typeof window !== 'undefined' && window.__CSTPP_INSP_VOICE__) ? window.__CSTPP_INSP_VOICE__ : null;
		var clip = (sec <= 30 && clipMap) ? clipMap[sec] : null;
		var playedType = 'beep';
		if (clip && typeof window.Audio === 'function') {
			try {
				stopInspCoachEls();
				var el = new window.Audio(clip);
				el._cstppInspCoach = true;
				try { el.volume = getAudioVolume(); } catch (eVol) {}
				if (typeof el.addEventListener === 'function') {
					var cleanup = function () {
						var idx = inspCoachEls.indexOf(el);
						if (idx !== -1) inspCoachEls.splice(idx, 1);
					};
					el.addEventListener('ended', cleanup, { once: true });
					el.addEventListener('error', cleanup, { once: true });
				}
				inspCoachEls.push(el);
				var p = el.play();
				if (p && typeof p.catch === 'function') p.catch(function () {});
				playedType = 'voice';
			} catch (ePlay) {
				playedType = 'beep';
				playNotes([[880, 0, 0.14, 'triangle']]);
			}
		} else {
			// Fallback for >30s warning times (no offline clip) or missing Audio
			playNotes([[880, 0, 0.14, 'triangle'], [880, 0.2, 0.14, 'triangle']]);
		}
		var elMs = inspCoachElapsedOverride !== null ? inspCoachElapsedOverride : Date.now() - inspCoachStartWall;
		inspCoachLog.push({ sec: sec, elapsedMs: elMs, type: playedType, ts: Date.now() });
		if (inspCoachLog.length > 100) inspCoachLog.splice(0, inspCoachLog.length - 100);
	}

	function inspCoachTick() {
		if (!inspCoachActive) return;
		if (typeof kernel !== 'undefined' && kernel.getProp && !kernel.getProp('cstppInspAudio', false)) {
			stopInspCoach();
			return;
		}
		var elapsedMs;
		if (inspCoachElapsedOverride !== null) {
			elapsedMs = inspCoachElapsedOverride;
		} else {
			elapsedMs = (CSTPP.getRealInspectionElapsedMs && typeof CSTPP.getRealInspectionElapsedMs === 'function')
				? CSTPP.getRealInspectionElapsedMs()
				: -1;
			if (elapsedMs < 0) elapsedMs = Date.now() - inspCoachStartWall;
		}
		if (!isFinite(elapsedMs) || elapsedMs < 0) return;
		for (var i = 0; i < inspCoachWarnSecs.length; i++) {
			var sec = inspCoachWarnSecs[i];
			if (elapsedMs >= sec * 1000 && !inspCoachFired[sec]) {
				inspCoachFired[sec] = true;
				playInspCoachSecond(sec);
			}
		}
		if (elapsedMs > 660000) stopInspCoach();
	}

	function startInspCoach() {
		if (typeof kernel === 'undefined' || !kernel.getProp) return;
		if (!kernel.getProp('cstppInspAudio', false)) return;
		if (isInspCoachMuted()) return;
		if (inspCoachInterval) {
			clearInterval(inspCoachInterval);
			inspCoachInterval = null;
		}
		inspCoachWarnSecs = parseInspWarnTimes(kernel.getProp('cstppInspWarnTimes', '8 12'));
		inspCoachFired = {};
		inspCoachStartWall = Date.now();
		inspCoachElapsedOverride = null;
		inspCoachActive = true;
		inspCoachInterval = setInterval(inspCoachTick, 50);
	}

	function stopInspCoach() {
		if (inspCoachInterval) {
			clearInterval(inspCoachInterval);
			inspCoachInterval = null;
		}
		inspCoachActive = false;
		inspCoachStartWall = 0;
		inspCoachElapsedOverride = null;
		inspCoachFired = {};
		stopInspCoachEls();
	}

	function getInspWarnTimesInputValue() {
		var raw = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('cstppInspWarnTimes', '8 12') : '8 12';
		return normalizeInspWarnTimes(raw);
	}

	function applyInspWarnTimesInput(input) {
		if (!input) return;
		var norm = normalizeInspWarnTimes(input.value);
		if (input.value !== norm) input.value = norm;
		if (typeof kernel !== 'undefined' && typeof kernel.setProp === 'function') {
			if (String(kernel.getProp('cstppInspWarnTimes', '')) !== norm) {
				kernel.setProp('cstppInspWarnTimes', norm);
			}
		}
	}

	function injectInspWarnTimesInput() {
		var optTable = document.querySelector && document.querySelector('table.opttable');
		if (!optTable || !optTable.querySelector) return;
		var hidden = optTable.querySelector('[name="cstppInspWarnTimes"]');
		if (!hidden || !hidden.parentNode) return;
		var existing = hidden.parentNode.querySelector && hidden.parentNode.querySelector('[name="cstppInspWarnTimesInput"]');
		if (existing) {
			var curVal = getInspWarnTimesInputValue();
			if (existing.value !== curVal) existing.value = curVal;
			return;
		}
		try { hidden.style.display = 'none'; } catch (e) {}
		var inp = document.createElement('input');
		inp.type = 'text';
		inp.name = 'cstppInspWarnTimesInput';
		inp.className = 'cstpp-insp-warn-input';
		inp.setAttribute('type', 'text');
		inp.setAttribute('name', 'cstppInspWarnTimesInput');
		inp.setAttribute('inputmode', 'text');
		inp.setAttribute('autocomplete', 'off');
		inp.setAttribute('placeholder', '8 12');
		inp.setAttribute('aria-label', L('Inspection warning times in seconds (space separated)', 'Секунды голосовых предупреждений (через пробел)', 'Segundos de aviso de inspección (separados por espacios)', 'インスペクション警告の秒数（スペース区切り）'));
		inp.value = getInspWarnTimesInputValue();
		inp.title = L('Seconds from inspection start, e.g. 5 10 15 (default 8 12)', 'Секунды от начала инспекции, напр. 5 10 15 (по умолчанию 8 12)', 'Segundos desde el inicio de la inspección, p. ej. 5 10 15 (por defecto 8 12)', 'インスペクション開始からの秒数（例: 5 10 15、既定 8 12）');
		var apply = function () { applyInspWarnTimesInput(inp); };
		inp.addEventListener('change', apply);
		inp.addEventListener('blur', apply);
		inp.addEventListener('keydown', function (e) {
			if (e && (e.key === 'Enter' || e.keyCode === 13)) apply();
		});
		hidden.parentNode.insertBefore(inp, hidden.nextSibling);
	}

	// --- Feature 5A: Silent BLD Mode + Esc Voice Skip ---
	function installVoiceControls() {
		if (typeof HTMLAudioElement !== 'undefined' && HTMLAudioElement.prototype && typeof HTMLAudioElement.prototype.play === 'function') {
			var origPlay = HTMLAudioElement.prototype.play;
			HTMLAudioElement.prototype.play = function () {
				var src = String(this.src || '');
				var isDataAudio = src.indexOf('data:audio/') === 0;
				var isCoachClip = !!this._cstppInspCoach;
				if (isDataAudio && !isCoachClip && kernel.getProp && kernel.getProp('cstppInspAudio', false)) {
					return Promise.resolve();
				}
				if (isDataAudio && !isCoachClip && kernel.getProp && kernel.getProp('cstppBldSilent', true) && isBldActive()) {
					return Promise.resolve();
				}
				// Suppress premature frame-1 inspection voice callout when custom inspection duration <= 12s
				if (isDataAudio && !isCoachClip && CSTPP.getCustomInspectionSec && CSTPP.getCustomInspectionSec() <= 12 &&
					CSTPP.getRealInspectionElapsedMs) {
					var inspEl = CSTPP.getRealInspectionElapsedMs();
					if (inspEl >= 0 && inspEl < 350) {
						return Promise.resolve();
					}
				}
				if (isDataAudio) {
					for (var ai = activeAudioEls.length - 1; ai >= 0; ai--) {
						if (activeAudioEls[ai].ended || activeAudioEls[ai].paused) activeAudioEls.splice(ai, 1);
					}
					if (activeAudioEls.indexOf(this) === -1) {
						var audioEl = this;
						activeAudioEls.push(audioEl);
						if (typeof audioEl.addEventListener === 'function') {
							var rmAudio = function () {
								var idx = activeAudioEls.indexOf(audioEl);
								if (idx !== -1) activeAudioEls.splice(idx, 1);
							};
							audioEl.addEventListener('ended', rmAudio, { once: true });
							audioEl.addEventListener('error', rmAudio, { once: true });
						}
					}
				}
				return origPlay.apply(this, arguments);
			};
		}

		document.addEventListener('keydown', function (e) {
			if (e && e.code === 'Escape') {
				stopInspCoach();
				stopAllVoicePlayback();
			}
		}, true);
	}

	// --- Feature 4: MBLD Auto-Stop (60m / WCA 10m*N max 60m) + Milestone Alerts ---
	var mbldInterval = null;
	var mbldStartWall = 0;
	var mbldLimitMs = 0;
	var mbldAlertMarks = []; // sorted ms timestamps
	var mbldFiredIdx = 0;

	function computeMbldLimitMs(mode, cubeCount) {
		if (mode === 'off') return 0;
		if (mode === 'wca') {
			var n = Math.max(1, cubeCount || 2);
			return Math.min(60, n * 10) * 60 * 1000;
		}
		return 60 * 60 * 1000; // '60' -> 1 hour
	}

	function computeMbldAlertMarks(alertMode, limitMs) {
		if (alertMode === 'off') return [];
		var marks = [];
		var maxMs = limitMs > 0 ? limitMs : 60 * 60 * 1000;
		if (alertMode === '50_55_59') {
			var offsets = [10 * 60000, 5 * 60000, 1 * 60000];
			for (var i = 0; i < offsets.length; i++) {
				var t = maxMs - offsets[i];
				if (t > 30000) marks.push(t);
			}
		} else if (alertMode === '10m' || alertMode === '5m') {
			var step = (alertMode === '5m' ? 5 : 10) * 60000;
			for (var m = step; m < maxMs; m += step) {
				marks.push(m);
			}
		}
		marks.sort(function (a, b) { return a - b; });
		return marks;
	}

	function stopMbldWatchdog() {
		if (mbldInterval) {
			clearInterval(mbldInterval);
			mbldInterval = null;
		}
		mbldStartWall = 0;
		mbldLimitMs = 0;
		mbldAlertMarks = [];
		mbldFiredIdx = 0;
	}

	function triggerMbldAutoStop() {
		playMbldBeep(3);
		if (typeof logohint !== 'undefined' && logohint.push) {
			logohint.push(L(
				'MBLD: Time limit reached!',
				'MBLD: время вышло!',
				'MBLD: ¡Tiempo límite alcanzado!',
				'MBLD: 制限時間に達しました！'
			));
		}
		try {
			if (typeof timer !== 'undefined' && timer.status && timer.status() >= 1) {
				var elapsed = Math.max(1000, mbldLimitMs || (Date.now() - mbldStartWall));
				if (typeof timer.curTime === 'function') timer.curTime([0, elapsed]);
				timer.status(-1);
				if (timer.lcd && timer.lcd.fixDisplay) timer.lcd.fixDisplay(false, false);
				kernel.pushSignal('time', [0, elapsed]);
			}
		} catch (e) {}
		stopMbldWatchdog();
	}

	function startMbldWatchdog() {
		stopMbldWatchdog();
		if (getActiveScrType() !== 'r3ni') return;
		var stopMode = kernel.getProp ? kernel.getProp('cstppMbldStop', '60') : '60';
		var alertMode = kernel.getProp ? kernel.getProp('cstppMbldAlerts', '50_55_59') : '50_55_59';
		if (stopMode === 'off' && alertMode === 'off') return;

		var cur = (typeof tools !== 'undefined' && tools.getCurScramble) ? tools.getCurScramble() : null;
		var subs = cur ? parseMultiScrambles(cur[0], cur[1]) : [];
		mbldLimitMs = computeMbldLimitMs(stopMode, subs.length || (cur && cur[2]) || 2);
		mbldAlertMarks = computeMbldAlertMarks(alertMode, mbldLimitMs);
		mbldStartWall = Date.now();
		mbldFiredIdx = 0;

		mbldInterval = setInterval(function () {
			if (typeof timer === 'undefined' || !timer.status || timer.status() < 1) {
				stopMbldWatchdog();
				return;
			}
			var elapsed = Date.now() - mbldStartWall;
			while (mbldFiredIdx < mbldAlertMarks.length && elapsed >= mbldAlertMarks[mbldFiredIdx]) {
				var markMs = mbldAlertMarks[mbldFiredIdx];
				mbldFiredIdx++;
				playMbldBeep(1);
				if (typeof logohint !== 'undefined' && logohint.push) {
					if (mbldLimitMs > 0 && mbldLimitMs > markMs) {
						var leftMin = Math.max(1, Math.round((mbldLimitMs - markMs) / 60000));
						logohint.push(L(
							'MBLD: ' + leftMin + ' min left',
							'MBLD: осталось ' + leftMin + ' мин',
							'MBLD: quedan ' + leftMin + ' min',
							'MBLD: 残り ' + leftMin + ' 分'
						));
					} else {
						var passedMin = Math.round(markMs / 60000);
						logohint.push(L(
							'MBLD: ' + passedMin + ' min elapsed',
							'MBLD: прошло ' + passedMin + ' мин',
							'MBLD: ' + passedMin + ' min transcurridos',
							'MBLD: ' + passedMin + ' 分経過'
						));
					}
				}
			}
			if (mbldLimitMs > 0 && elapsed >= mbldLimitMs) {
				triggerMbldAutoStop();
			}
		}, 500);
	}

	// --- Feature 5B: Offline Single / Ao5 / Ao12 PB & WCA WR Alerts ---
	function solveEffMs(timeObj) {
		if (!timeObj || !Array.isArray(timeObj[0])) return Infinity;
		var pen = timeObj[0][0];
		var raw = timeObj[0][1];
		if (pen === -1 || typeof raw !== 'number' || raw <= 0) return Infinity;
		return raw + (pen > 0 ? pen : 0);
	}

	function calcTrimmedAvg(timesArr, endIdx, n) {
		if (endIdx + 1 < n) return Infinity;
		var trim = Math.ceil(n * 0.05);
		// Zero-allocation O(n) fast-path for Ao5 & Ao12 (trim === 1)
		if (trim === 1) {
			var sum1 = 0, minV = Infinity, maxV = -Infinity, dnfs1 = 0;
			for (var j = endIdx - n + 1; j <= endIdx; j++) {
				var v = timesArr[j];
				if (!isFinite(v)) {
					if (++dnfs1 > 1) return Infinity;
					maxV = Infinity;
				} else {
					sum1 += v;
					if (v < minV) minV = v;
					if (v > maxV) maxV = v;
				}
			}
			return (dnfs1 === 1 ? (sum1 - minV) : (sum1 - minV - maxV)) / (n - 2);
		}
		var slice = [];
		var dnfs = 0;
		for (var i = endIdx - n + 1; i <= endIdx; i++) {
			var ms = timesArr[i];
			if (!isFinite(ms)) dnfs++;
			slice.push(ms);
		}
		if (dnfs > trim) return Infinity;
		slice.sort(function (a, b) { return a - b; });
		var sum = 0;
		for (var k = trim; k < n - trim; k++) sum += slice[k];
		return sum / (n - 2 * trim);
	}

	function formatTimeShort(ms) {
		if (!isFinite(ms) || ms <= 0) return '0.00';
		var totalCs = Math.floor(ms / 10);
		var cs = totalCs % 100;
		var totalS = Math.floor(totalCs / 100);
		var s = totalS % 60;
		var m = Math.floor(totalS / 60);
		var csStr = (cs < 10 ? '0' : '') + cs;
		if (m > 0) return m + ':' + (s < 10 ? '0' : '') + s + '.' + csStr;
		return s + '.' + csStr;
	}

	function evaluateSolveRecords(effList, scrType) {
		if (!effList || effList.length === 0) return null;
		var lastIdx = effList.length - 1;
		var curMs = effList[lastIdx];
		if (!isFinite(curMs) || curMs <= 0) return null;

		var res = {
			isSinglePb: false,
			isAo5Pb: false,
			isAo12Pb: false,
			isWrPace: false,
			curMs: curMs,
			ao5Ms: Infinity,
			ao12Ms: Infinity
		};

		// WR check
		var wrMs = WCA_SINGLE_WR_MS[scrType];
		if (wrMs && curMs <= wrMs) res.isWrPace = true;

		// Single PB (require at least 2 solves in session so solve #1 doesn't spam)
		if (effList.length >= 2) {
			var prevBest = Infinity;
			for (var i = 0; i < lastIdx; i++) {
				if (effList[i] < prevBest) prevBest = effList[i];
			}
			if (isFinite(prevBest) && curMs < prevBest) res.isSinglePb = true;
		}

		// Ao5 PB (require at least 6 solves so first Ao5 isn't compared against nothing)
		if (effList.length >= 6) {
			var curAo5 = calcTrimmedAvg(effList, lastIdx, 5);
			res.ao5Ms = curAo5;
			if (isFinite(curAo5)) {
				var prevBest5 = Infinity;
				for (var a5 = 4; a5 < lastIdx; a5++) {
					var v5 = calcTrimmedAvg(effList, a5, 5);
					if (v5 < prevBest5) prevBest5 = v5;
				}
				if (isFinite(prevBest5) && curAo5 < prevBest5) res.isAo5Pb = true;
			}
		}

		// Ao12 PB (require at least 13 solves)
		if (effList.length >= 13) {
			var curAo12 = calcTrimmedAvg(effList, lastIdx, 12);
			res.ao12Ms = curAo12;
			if (isFinite(curAo12)) {
				var prevBest12 = Infinity;
				for (var a12 = 11; a12 < lastIdx; a12++) {
					var v12 = calcTrimmedAvg(effList, a12, 12);
					if (v12 < prevBest12) prevBest12 = v12;
				}
				if (isFinite(prevBest12) && curAo12 < prevBest12) res.isAo12Pb = true;
			}
		}

		return res;
	}

	function handleNewSolveForRecords() {
		var mode = kernel.getProp ? kernel.getProp('cstppRecAlerts', 'pb_wca') : 'pb_wca';
		if (mode === 'off') return;
		if (typeof stats === 'undefined' || !stats.getTimesStatsTable || !stats.timesAt) return;

		var tblR = stats.getTimesStatsTable();
		var len = tblR ? tblR.timesLen : 0;
		if (!len || len < 1) return;
		var effList = [];
		for (var i = 0; i < len; i++) {
			effList.push(solveEffMs(stats.timesAt(i)));
		}

		var scrType = getActiveScrType();
		var rec = evaluateSolveRecords(effList, scrType);
		if (!rec) return;

		var tags = [];
		var isWrHit = (mode === 'pb_wca' && rec.isWrPace);
		if (isWrHit) tags.push('WR (' + formatTimeShort(rec.curMs) + ')');
		if (rec.isSinglePb) tags.push(L('Single PB ', 'PB одиночная ', 'PB individual ', '単発PB ') + formatTimeShort(rec.curMs));
		if (rec.isAo5Pb) tags.push('Ao5 PB ' + formatTimeShort(rec.ao5Ms));
		if (rec.isAo12Pb) tags.push('Ao12 PB ' + formatTimeShort(rec.ao12Ms));
		if (!tags.length) return;

		var msg = '🏆 ' + tags.join(' · ');
		if (typeof logohint !== 'undefined' && logohint.push) {
			logohint.push(msg);
		}

		var silentBld = kernel.getProp && kernel.getProp('cstppBldSilent', true) && isBldActive();
		var snd = kernel.getProp ? kernel.getProp('cstppRecSound', 'chime') : 'chime';
		if (snd === 'off' || silentBld) return;
		if (snd === 'voice') {
			if (isWrHit) speakOffline(L('World record pace!', 'Мировой рекорд!', '¡Récord mundial!', '世界記録ペース！'));
			else if (rec.isSinglePb) speakOffline(L('New personal best!', 'Новый личный рекорд!', '¡Nuevo récord personal!', '自己ベスト更新！'));
			else if (rec.isAo5Pb) speakOffline(L('New average of 5 P B!', 'Новый рекорд авг 5!', '¡Nuevo récord de Ao5!', 'Ao5 自己ベスト更新！'));
			else if (rec.isAo12Pb) speakOffline(L('New average of 12 P B!', 'Новый рекорд авг 12!', '¡Nuevo récord de Ao12!', 'Ao12 自己ベスト更新！'));
		} else {
			playPbChime(isWrHit);
		}
	}

	// --- Feature 3B: Multi-Puzzle Scramble Image Gallery (MBLD / Relay) ---
	function openMultiPuzzleGallery(type, scrStr) {
		if (typeof image === 'undefined' || typeof image.draw !== 'function' || typeof kernel.showDialog !== 'function') {
			return false;
		}
		var subs = parseMultiScrambles(type, scrStr);
		if (subs.length < 2) return false;

		var grid = document.createElement('div');
		grid.className = 'cstpp-multiimg-grid';

		for (var i = 0; i < subs.length; i++) {
			(function (item, idx) {
				var svg = image.draw(item.scr, false);
				if (!svg || !svg.render) return;
				var svgStr = svg.render();
				var dataUrl;
				try { dataUrl = 'data:image/svg+xml;base64,' + btoa(svgStr); }
				catch (e) { dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr); }
				var card = document.createElement('div');
				card.className = 'cstpp-multiimg-card';

				var cap = document.createElement('div');
				cap.className = 'cstpp-multiimg-cap';
				cap.textContent = '#' + (idx + 1) + (item.label && item.label !== String(idx + 1) ? (' (' + item.label + ')') : '');

				var imgEl = document.createElement('img');
				imgEl.src = dataUrl;
				imgEl.className = 'cstpp-multiimg-pic';
				imgEl.alt = cap.textContent;

				card.appendChild(cap);
				card.appendChild(imgEl);
				card.addEventListener('click', function () {
					var big = document.createElement('div');
					big.className = 'cstpp-multiimg-zoom';
					var bigCap = document.createElement('div');
					bigCap.className = 'cstpp-multiimg-zoom-scr';
					bigCap.textContent = cap.textContent + ': ' + item.scr[1];
					var bigImg = document.createElement('img');
					bigImg.src = dataUrl;
					big.appendChild(bigCap);
					big.appendChild(bigImg);
					kernel.showDialog([$(big), $.noop, undefined, $.noop], 'share', cap.textContent);
				});
				grid.appendChild(card);
			})(subs[i], i);
		}

		var title = L('Scramble Gallery (', 'Превью скрамблов (', 'Galería de mezclas (', 'スクランブル一覧 (') + subs.length + ')';
		kernel.showDialog([$(grid), $.noop, undefined, $.noop], 'share', title);
		return true;
	}

	function installMultiPuzzleGalleryHook() {
		document.addEventListener('click', function (e) {
			if (!kernel.getProp || !kernel.getProp('cstppMultiImg', true)) return;
			var t = e && e.target;
			if (!t || t.tagName !== 'IMG') return;
			var inTools = t.closest && (t.closest('#toolsDiv') || t.closest('.tools'));
			if (!inTools) return;
			var cur = (typeof tools !== 'undefined' && tools.getCurScramble) ? tools.getCurScramble() : null;
			if (!cur || !MULTI_PUZZLE_RE.test(cur[0] || '')) return;
			if (openMultiPuzzleGallery(cur[0], cur[1])) {
				e.preventDefault();
				e.stopImmediatePropagation();
			}
		}, true);
	}

	function installPlusFeatures() {
		if (CSTPP._plusInstalled) return;
		CSTPP._plusInstalled = true;

		if (typeof kernel !== 'undefined' && typeof kernel.regProp === 'function') {
			if (CSTPP.registerOptionHelp) {
				CSTPP.registerOptionHelp(
					'cstppMultiImg',
					L('Multi-puzzle scramble gallery', 'Галерея превью для MBLD / Relay', 'Galería de mezclas MBLD / Relay', 'MBLD / リレー スクランブル一覧'),
					L(
						'Clicking the scramble preview for MBLD or Relay opens a full gallery showing every puzzle image at once.',
						'По клику на превью скрамбла для MBLD и Relay открывает полноразмерную галерею развёрток всех кубов сразу.',
						'Al hacer clic en la vista previa de mezcla en MBLD o Relay se abre una galería completa con todos los cubos a la vez.',
						'MBLDやリレーのスクランブル画像をクリックすると、すべてのキューブの展開図を一覧表示するギャラリーを開きます。'
					)
				);
				CSTPP.registerOptionHelp(
					'cstppMbldStop',
					L('MBLD: auto-stop timer', 'MBLD: автостоп таймера', 'MBLD: detención automática', 'MBLD: タイマー自動停止'),
					L(
						'Automatically stops the timer when the MBLD time limit is reached: fixed 60 minutes or WCA rule (10 min per cube, max 60).',
						'Автоматически останавливает таймер по истечении лимита времени MBLD: ровно через 60 минут или по правилу WCA (10 мин на куб, максимум 60).',
						'Detiene automáticamente el temporizador al alcanzar el límite de tiempo de MBLD: 60 minutos fijos o regla WCA (10 min por cubo, máx. 60).',
						'MBLDの制限時間に達するとタイマーを自動停止します（固定60分、またはWCA規定の1個あたり10分・最大60分）。'
					)
				);
				CSTPP.registerOptionHelp(
					'cstppMbldAlerts',
					L('MBLD: sound alerts', 'MBLD: звуковые оповещения', 'MBLD: alertas de sonido', 'MBLD: サウンド通知'),
					L(
						'Plays audio chimes during MBLD attempts so you can track time without looking at the screen.',
						'Проигрывает звуковые сигналы во время попытки MBLD, чтобы ориентироваться во времени без взгляда на экран.',
						'Reproduce tonos durante intentos de MBLD para controlar el tiempo sin mirar la pantalla.',
						'MBLDの試技中にチャイム音を鳴らし、画面を見ずに経過時間を把握できます。'
					)
				);
				CSTPP.registerOptionHelp(
					'cstppBldSilent',
					L('Silent BLD mode', 'Тихий режим BLD', 'Modo BLD silencioso', 'BLD サイレントモード'),
					L(
						'Mutes inspection voice callouts (8s/12s) and +2 / DNF voice alerts during blindfolded events (3BLD, 4BLD, 5BLD, MBLD).',
						'Отключает голосовую озвучку инспекции (8/12 сек) и штрафов +2 / DNF в дисциплинах вслепую (3BLD, 4BLD, 5BLD, MBLD).',
						'Silencia los avisos de voz de inspección (8s/12s) y penalizaciones +2 / DNF en modalidades a ciegas (3BLD, 4BLD, 5BLD, MBLD).',
						'目隠し競技（3BLD / 4BLD / 5BLD / MBLD）中、インスペクション（8秒/12秒）および+2/DNFの音声読み上げをミュートします。'
					)
				);
				CSTPP.registerOptionHelp(
					'cstppRecAlerts',
					L('Record alerts', 'Оповещения о рекордах', 'Alertas de récords', '記録更新アラート'),
					L(
						'Displays a notification when you set a new personal best (PB single / ao5 / ao12) and/or beat a WCA World Record.',
						'Показывает уведомление при установке нового личного рекорда (PB single / ao5 / ao12) и/или побитии мирового рекорда WCA.',
						'Muestra una notificación cuando logras un nuevo récord personal (PB single / ao5 / ao12) y/o superas un récord mundial WCA.',
						'自己ベスト（単発 / ao5 / ao12）やWCA世界記録を更新した際に通知を表示します。'
					)
				);
				CSTPP.registerOptionHelp(
					'cstppRecSound',
					L('Record alert sound', 'Звук при рекорде', 'Sonido de alerta de récord', '記録更新サウンド'),
					L(
						'Selects audio feedback when a record is set: muted, short chime, or spoken announcement via Speech API.',
						'Выбирает звуковое сопровождение при установке рекорда: без звука, короткий сигнал (Chime) или голосовое объявление.',
						'Elige el sonido al lograr un récord: silencio, tono corto (Chime) o anuncio por voz (Speech API).',
						'記録更新時の音声フィードバックを選択します（無音、短いチャイム、または音声読み上げ）。'
					)
				);
				CSTPP.registerOptionHelp(
					'cstppInspAudio',
					L('Inspection audio coach', 'Голосовой тренер инспекции', 'Entrenador de voz de inspección', 'インスペクション音声コーチ'),
					L(
						'Counts down inspection aloud at custom warning times using offline voice clips (1–30 s) or beeps. Built-in csTimer inspection voice callouts are replaced.',
						'Озвучивает инспекцию на заданных секундах офлайн-голосовыми клипами (1–30 с) или сигналами. Встроенные голосовые предупреждения csTimer заменяются.',
						'Anuncia la inspección en los segundos configurados con clips de voz sin conexión (1–30 s) o tonos. Sustituye los avisos de voz integrados de csTimer.',
						'指定した秒数でインスペクションをオフライン音声クリップ（1〜30秒）またはビープ音で通知します。csTimer標準の音声通知は置き換えられます。'
					)
				);
				CSTPP.registerOptionHelp(
					'cstppInspWarnTimes',
					L('Inspection warning times (sec)', 'Секунды предупреждений инспекции', 'Segundos de aviso de inspección', 'インスペクション警告の秒数'),
					L(
						'Space-separated seconds elapsed from the start of inspection when the audio coach speaks, e.g. "5 10 15" (default "8 12"). Values 1–30 use voice clips; 31+ use beeps.',
						'Секунды от начала инспекции через пробел, когда звучит голосовое предупреждение, напр. "5 10 15" (по умолчанию "8 12"). 1–30 — голосовые клипы, 31+ — сигналы.',
						'Segundos transcurridos desde el inicio de la inspección separados por espacios, p. ej. "5 10 15" (por defecto "8 12"). 1–30 usan voz; 31+ usan tonos.',
						'インスペクション開始からの経過秒数をスペース区切りで指定します（例: "5 10 15"、既定 "8 12"）。1〜30は音声、31以上はビープ音です。'
					)
				);
			}
			kernel.regProp(
				'tools',
				'cstppMultiImg',
				0,
				L('Multi-puzzle scramble gallery (MBLD / Relay)', 'Галерея превью для MBLD / Relay', 'Galería de mezclas (MBLD / Relay)', 'マルチパズル画像ギャラリー（MBLD / リレー）'),
				[true],
				1
			);
			kernel.regProp(
				'timer',
				'cstppMbldStop',
				1,
				L('MBLD: auto-stop timer', 'MBLD: автостоп таймера', 'MBLD: detención automática', 'MBLD: タイマー自動停止'),
				[
					'60',
					['off', '60', 'wca'],
					L(
						['Off', '1 hour (60 min)', 'WCA (10 min/cube, max 60)'],
						['Выкл', '1 час (60 мин)', 'WCA (10 мин/куб, макс 60)'],
						['Desactivado', '1 hora (60 min)', 'WCA (10 min/cubo, máx. 60)'],
						['オフ', '1時間 (60分)', 'WCA (10分/個、最大60分)']
					)
				],
				1
			);
			kernel.regProp(
				'timer',
				'cstppMbldAlerts',
				1,
				L('MBLD: sound alerts', 'MBLD: звуковые оповещения', 'MBLD: alertas de sonido', 'MBLD: サウンド通知'),
				[
					'50_55_59',
					['off', '50_55_59', '10m', '5m'],
					L(
						['Off', '10 / 5 / 1 min remaining', 'Every 10 min', 'Every 5 min'],
						['Выкл', 'За 10 / 5 / 1 мин до конца', 'Каждые 10 мин', 'Каждые 5 мин'],
						['Desactivado', '10 / 5 / 1 min restantes', 'Cada 10 min', 'Cada 5 min'],
						['オフ', '残り 10 / 5 / 1 分', '10分ごと', '5分ごと']
					)
				],
				1
			);
			kernel.regProp(
				'timer',
				'cstppBldSilent',
				0,
				L('Silent BLD mode (mute voice alerts)', 'Тихий режим BLD (без озвучки +2 / DNF)', 'Modo BLD silencioso (silenciar voz)', 'BLD サイレントモード（音声通知ミュート）'),
				[true],
				1
			);
			kernel.regProp(
				'timer',
				'cstppRecAlerts',
				1,
				L('Record alerts (PB / WCA WR)', 'Оповещения о рекордах (PB / WR)', 'Alertas de récords (PB / WCA WR)', '記録更新アラート（PB / WCA WR）'),
				[
					'pb_wca',
					['off', 'pb', 'pb_wca'],
					L(
						['Off', 'PB only', 'PB + WCA WR'],
						['Выкл', 'Только PB', 'PB + WCA WR'],
						['Desactivado', 'Solo PB', 'PB + WCA WR'],
						['オフ', 'PBのみ', 'PB + WCA WR']
					)
				],
				1
			);
			kernel.regProp(
				'timer',
				'cstppRecSound',
				1,
				L('Record alert sound', 'Звук при рекорде', 'Sonido de alerta de récord', '記録更新サウンド'),
				[
					'chime',
					['off', 'chime', 'voice'],
					L(
						['Mute', 'Chime', 'Voice (Speech API)'],
						['Без звука', 'Сигнал (Chime)', 'Голос (Speech API)'],
						['Silencio', 'Tono (Chime)', 'Voz (Speech API)'],
						['ミュート', 'チャイム', '音声 (Speech API)']
					)
				],
				1
			);
			kernel.regProp(
				'timer',
				'cstppInspAudio',
				0,
				L('Inspection audio coach', 'Голосовой тренер инспекции', 'Entrenador de voz de inspección', 'インスペクション音声コーチ'),
				[false],
				1
			);
			kernel.regProp(
				'timer',
				'cstppInspWarnTimes',
				5,
				L('Inspection warning times (sec)', 'Секунды предупреждений инспекции', 'Segundos de aviso de inspección', 'インスペクション警告の秒数'),
				['8 12'],
				1
			);
		}

		installVoiceControls();
		installMultiPuzzleGalleryHook();

		// Sync timer turns / tps readout under the LCD with canonical STM (instead of csTimer's default HTM)
		if (typeof recons !== 'undefined' && typeof recons.getMoveCnt === 'function' && !recons._cstppStmWrapped) {
			recons._cstppStmWrapped = true;
			var origGetMoveCnt = recons.getMoveCnt;
			recons.getMoveCnt = function (sol, metric) {
				if (metric === 'lfmc') return origGetMoveCnt.apply(this, arguments);
				if (typeof sol === 'string' && sol && CSTPP.recons && typeof CSTPP.recons.countSolveStm === 'function') {
					var scr = '';
					try {
						if (typeof stats !== 'undefined' && stats.getTimesStatsTable && stats.timesAt) {
							var tLen = stats.getTimesStatsTable().timesLen || 0;
							var minIdx = Math.max(0, tLen - 50);
							for (var ti = tLen - 1; ti >= minIdx; ti--) {
								var r = stats.timesAt(ti);
								if (r && r[4] && r[4][0] === sol && r[1]) {
									scr = r[1];
									break;
								}
							}
						}
						if (!scr && typeof tools !== 'undefined' && tools.getCurScramble) {
							var curS = tools.getCurScramble();
							if (curS && curS[1]) scr = curS[1];
						}
					} catch (e) {}
					var stm = CSTPP.recons.countSolveStm(scr, sol, '333');
					if (typeof stm === 'number' && stm >= 0) return stm;
				}
				return origGetMoveCnt.apply(this, arguments);
			};
			try {
				if (typeof timer !== 'undefined' && timer.status && timer.status() === -1 && timer.lcd && typeof timer.lcd.renderUtil === 'function') {
					timer.lcd.renderUtil();
				}
			} catch (e) {}
		}

		// Helper: compute step duration from CSTPP.recons.computeSolveMetricsFast for active method
		function getActiveMethod() {
			return CSTPP.getSolvingMethod ? CSTPP.getSolvingMethod() : 'cfop';
		}

		function getMethodMetricsForRow(times, reqMethod) {
			if (getActiveMethod() !== reqMethod) return null;
			if (!times || !times[4] || !times[4][0]) return null;
			if (times[0] && times[0][0] < 0) return null;
			if (!CSTPP.recons || typeof CSTPP.recons.computeSolveMetricsFast !== 'function') return null;
			return CSTPP.recons.computeSolveMetricsFast(times[1] || '', times[4][0], times[0] ? times[0][1] : 0, reqMethod, times[4][1] || '333', times);
		}

		function sumStepRangeMs(met, idSet) {
			if (!met || !met.steps) return -1;
			var sum = 0;
			var found = false;
			for (var i = 0; i < met.steps.length; i++) {
				var st = met.steps[i];
				if (!st || st.isInspection) continue;
				if (idSet[st.id]) {
					sum += Math.max(0, (st.endMs || 0) - (st.startMs || 0));
					found = true;
				}
			}
			return found ? sum : -1;
		}

		// Replace csTimer's HTM -> STM, FPS -> TPS, hide Linear FMC & method insp/exec, add inspection time & Fluency %, and adapt step metrics to cstppMethod!
		if (typeof stats !== 'undefined' && typeof stats.regExtraInfo === 'function') {
			var prettyTime = (typeof kernel !== 'undefined' && kernel.pretty) ? kernel.pretty : function (v) { return (v / 1000).toFixed(2); };
			var timeWord = (typeof STATS_TIME !== 'undefined' && STATS_TIME) ? STATS_TIME : 'time';

			// 1) Method-aware CFOP step metrics (only active when cstppMethod === 'cfop')
			stats.regExtraInfo('recons_cfop_ct', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'cfop'), { cross: 1 });
			}, ['cross ' + timeWord, prettyTime]);
			stats.regExtraInfo('recons_cfop_ft', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'cfop'), { f2l1: 1, f2l2: 1, f2l3: 1, f2l4: 1 });
			}, ['F2L ' + timeWord, prettyTime]);
			stats.regExtraInfo('recons_cfop_ot', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'cfop'), { oll: 1 });
			}, ['OLL ' + timeWord, prettyTime]);
			stats.regExtraInfo('recons_cfop_pt', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'cfop'), { pll: 1 });
			}, ['PLL ' + timeWord, prettyTime]);
			// Disable csTimer's built-in CFOP insp / exec metrics (replaced by real pre-solve inspection time)
			stats.regExtraInfo('recons_cfop_it', function () {
				return -1;
			}, ['CFOP insp', function () { return 'N/A'; }]);
			stats.regExtraInfo('recons_cfop_et', function () {
				return -1;
			}, ['CFOP exec', function () { return 'N/A'; }]);

			// 2) Method-aware Roux step metrics (only active when cstppMethod === 'roux')
			stats.regExtraInfo('cstpp_roux_fb', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'roux'), { fb: 1 });
			}, ['FB ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_roux_sb', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'roux'), { sb: 1 });
			}, ['SB ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_roux_cmll', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'roux'), { cmll: 1 });
			}, ['CMLL ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_roux_lse', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'roux'), { lse: 1 });
			}, ['LSE ' + timeWord, prettyTime]);

			// 3) Method-aware ZZ step metrics (only active when cstppMethod === 'zz')
			stats.regExtraInfo('cstpp_zz_eoc', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'zz'), { eocross: 1 });
			}, ['EOCross ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_zz_f2l', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'zz'), { f2l1: 1, f2l2: 1, f2l3: 1, f2l4: 1 });
			}, ['ZZ F2L ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_zz_ll', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'zz'), { ll: 1 });
			}, ['LL ' + timeWord, prettyTime]);

			// 4) Method-aware ZB step metrics (only active when cstppMethod === 'zb')
			stats.regExtraInfo('cstpp_zb_cr', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'zb'), { cross: 1 });
			}, ['cross ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_zb_f2l', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'zb'), { f2l1: 1, f2l2: 1, f2l3: 1, zbls: 1 });
			}, ['ZBF2L ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_zb_zbll', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'zb'), { zbll: 1 });
			}, ['ZBLL ' + timeWord, prettyTime]);

			// 4b) Method-aware Beginner's step metrics (only active when cstppMethod === 'beginner')
			stats.regExtraInfo('cstpp_beg_daisy', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'beginner'), { daisy: 1 });
			}, ['Daisy ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_beg_cross', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'beginner'), { cross: 1 });
			}, ['White Cross ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_beg_fl', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'beginner'), { flayer: 1 });
			}, ['First Layer ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_beg_sl', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'beginner'), { slayer: 1 });
			}, ['Second Layer ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_beg_lle', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'beginner'), { lledges: 1 });
			}, ['LL Edges ' + timeWord, prettyTime]);
			stats.regExtraInfo('cstpp_beg_llc', function (times) {
				return sumStepRangeMs(getMethodMetricsForRow(times, 'beginner'), { llcorners: 1 });
			}, ['LL Corners ' + timeWord, prettyTime]);

			// 5) Real pre-solve WCA inspection time (method-independent)
			stats.regExtraInfo('cstpp_insptime', function (times, idx) {
				if (!times || !times[0]) return -1;
				if (CSTPP.hasPendingInspection && CSTPP.hasPendingInspection()) {
					var tLen = (stats.getTimesStatsTable ? stats.getTimesStatsTable().timesLen : 0) || 0;
					var nowSec = Math.round(Date.now() / 1000);
					var rowSec = typeof times[3] === 'number' ? times[3] : 0;
					if ((idx === tLen - 1 || tLen === 0) && (!rowSec || Math.abs(nowSec - rowSec) <= 15)) {
						CSTPP.commitPendingInspection(times);
					}
				}
				if (times[0][0] < 0) return -1;
				if (!CSTPP.getSolveInsp) return -1;
				return CSTPP.getSolveInsp(times);
			}, ['inspection ' + timeWord, prettyTime]);

			// 6) Canonical STM (replaces HTM)
			stats.regExtraInfo('mvcnt_htm', function (times) {
				if (!times || !times[4] || !times[4][0]) return -1;
				if (times[0] && times[0][0] < 0) return -1;
				if (CSTPP.recons && typeof CSTPP.recons.countSolveStm === 'function') {
					return CSTPP.recons.countSolveStm(times[1] || '', times[4][0], times[4][1] || '333');
				}
				return -1;
			}, ['STM', function (val) {
				return '' + (val >= 0 ? val.toFixed(kernel.getProp('useMilli') ? 3 : 2).replace(/\.?0+$/, '') : 'N/A');
			}, function (val) {
				return '' + (val >= 0 ? val.toFixed(kernel.getProp('useMilli') ? 3 : 2) : 'N/A');
			}]);

			// 7) TPS (STM / time, renamed from FPS, statssum-safe)
			stats.regExtraInfo('recons_n_fps', function (times, idx) {
				var moveCnt = stats.getExtraInfo ? stats.getExtraInfo('mvcnt_htm', idx) : -1;
				if (!moveCnt || moveCnt == -1 || !times || !times[0] || times[0][0] < 0) {
					return -1;
				}
				return 1e9 - moveCnt / Math.max(1, times[0][1]) * 1000;
			}, ['TPS', function (val) {
				if (val <= 0 || val > 1.0001e9) return '-';
				return '' + (1e9 - val).toFixed(kernel.getProp('useMilli') ? 3 : 2);
			}, function (val) {
				if (val <= 0 || val > 1.0001e9) return 'N/A';
				return '' + (1e9 - val).toFixed(kernel.getProp('useMilli') ? 3 : 2);
			}]);

			// 8) Remove Linear FMC from left stats dropdown completely
			stats.regExtraInfo('mvcnt_lfmc', function () {
				return -1;
			}, ['Linear FMC', function () { return 'N/A'; }]);

			// 9) Fluency % (higher is better -> encoded as 1e9 - fluencyPct so best = max fluency)
			stats.regExtraInfo('cstpp_fluency', function (times) {
				if (!times || !times[4] || !times[4][0]) return -1;
				if (times[0] && times[0][0] < 0) return -1;
				if (!CSTPP.recons || typeof CSTPP.recons.computeSolveMetricsFast !== 'function') return -1;
				var met = CSTPP.recons.computeSolveMetricsFast(times[1] || '', times[4][0], times[0] ? times[0][1] : 0, getActiveMethod(), times[4][1] || '333', times);
				if (!met || met.totalMs <= 0) return -1;
				return 1e9 - Math.max(0, Math.min(100, met.totalFluency));
			}, ['Fluency %', function (val) {
				if (val <= 0 || val > 1.0001e9) return '-';
				return (1e9 - val).toFixed(1).replace(/\.0$/, '') + '%';
			}, function (val) {
				if (val <= 0 || val > 1.0001e9) return 'N/A';
				return (1e9 - val).toFixed(1) + '%';
			}]);

			var syncMetricOptionLabels = function () {
				try {
					if (typeof kernel !== 'undefined' && kernel.getProp && kernel.setProp) {
						var curSrcChk = kernel.getProp('statsrc', 't');
						if (curSrcChk === 'mmvcnt_lfmc' || curSrcChk === 'mrecons_cfop_it' || curSrcChk === 'mrecons_cfop_et') {
							kernel.setProp('statsrc', 't');
						}
					}
					if (!document.querySelectorAll) return;
					var stmOpts = document.querySelectorAll('#stats option[value="mmvcnt_htm"]');
					for (var so = 0; so < stmOpts.length; so++) stmOpts[so].textContent = 'STM';
					var fpsOpts = document.querySelectorAll('#stats option[value="mrecons_n_fps"]');
					for (var fo = 0; fo < fpsOpts.length; fo++) fpsOpts[fo].textContent = 'TPS';
					var hiddenOpts = document.querySelectorAll('#stats option[value="mmvcnt_lfmc"], #stats option[value="mrecons_cfop_it"], #stats option[value="mrecons_cfop_et"]');
					for (var ho = 0; ho < hiddenOpts.length; ho++) {
						if (hiddenOpts[ho].parentNode) hiddenOpts[ho].parentNode.removeChild(hiddenOpts[ho]);
					}
				} catch (e) {}
			};
			// Restore custom vanilla-safe mirrored statsrc if saved
			if (typeof kernel !== 'undefined' && kernel.getProp && kernel.setProp) {
				var savedStatsrc = kernel.getProp('cstppStatsrc', '');
				if (typeof savedStatsrc === 'string' && savedStatsrc.indexOf('mcstpp_') === 0) {
					kernel.setProp('statsrc', savedStatsrc);
				}
			}
			syncMetricOptionLabels();

			// Clear csTimer's private timesExtra cache (populated before document_idle, async gyro/insp load, or method change)
			var refreshTimer = null;
			var pendingStmRefresh = false;
			var runStmStatsRefresh = function () {
				refreshTimer = null;
				if (CSTPP.recons && CSTPP.recons.clearStmCache) CSTPP.recons.clearStmCache();
				if (typeof timer !== 'undefined' && timer.status && timer.status() !== -1) {
					pendingStmRefresh = true;
					return;
				}
				if (typeof kernel !== 'undefined' && kernel.isDialogShown && (kernel.isDialogShown('cfm') || kernel.isDialogShown('ssmgr'))) {
					pendingStmRefresh = true;
					return;
				}
				pendingStmRefresh = false;
				var hasExtra = false;
				try {
					var tbl = stats.getTimesStatsTable ? stats.getTimesStatsTable() : null;
					var len = tbl ? tbl.timesLen : 0;
					var curSrc = (typeof kernel !== 'undefined' && kernel.getProp) ? kernel.getProp('statsrc', 't') : 't';
					if (len > 0 && curSrc && curSrc.charAt(0) === 'm') {
						hasExtra = true;
					} else {
						for (var ri = Math.max(0, len - 25); ri < len; ri++) {
							var row = stats.timesAt ? stats.timesAt(ri) : null;
							if (row && ((row[4] && row[4][0]) || (CSTPP.getSolveInsp && CSTPP.getSolveInsp(row) >= 0))) {
								hasExtra = true;
								break;
							}
						}
					}
				} catch (e) {}
				try {
					if (typeof timer !== 'undefined' && timer.status && timer.status() === -1 && timer.lcd && typeof timer.lcd.renderUtil === 'function') {
						timer.lcd.renderUtil();
					}
				} catch (e) {}
				if (!hasExtra) {
					syncMetricOptionLabels();
					return;
				}
				try {
					var sm = stats.getSessionManager ? stats.getSessionManager() : null;
					if (sm && typeof sm.load === 'function') {
						var p = sm.load();
						if (p && typeof p.then === 'function') p.then(syncMetricOptionLabels, function () {});
						return;
					}
				} catch (e) {}
				syncMetricOptionLabels();
			};
			var scheduleStmStatsRefresh = function () {
				if (refreshTimer) clearTimeout(refreshTimer);
				refreshTimer = setTimeout(runStmStatsRefresh, 80);
			};
			scheduleStmStatsRefresh();
			CSTPP.on('gyroStoreUpdated', scheduleStmStatsRefresh);
			CSTPP.on('inspStoreUpdated', scheduleStmStatsRefresh);
			CSTPP.on('solvingMethodChanged', function () {
				// If selected metric belonged to the previous method, reset statsrc cleanly to 't'
				try {
					var cur = kernel.getProp('statsrc', 't');
					if (cur && cur.charAt(0) === 'm' && cur !== 'mmvcnt_htm' && cur !== 'mrecons_n_fps' && cur !== 'mcstpp_fluency' && cur !== 'mcstpp_insptime') {
						kernel.setProp('statsrc', 't');
					}
				} catch (e) {}
				scheduleStmStatsRefresh();
			});
			if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
				kernel.regListener('cstppStmRef', 'timerStatus', function (sig, st) {
					if (st === -1 && pendingStmRefresh) scheduleStmStatsRefresh();
				});
			}
		}

		// Auto-tag skips, X-Cross / XX-Cross / XXX-Cross / F2L Skip, and Optimal Cross into solve comments
		// Strictly skipped on partial-stage trainers (Cross/X-Cross/F2L/OLL/PLL/ZBLL/CMLL drills) so they never get fake LL Skip tags!
		var PARTIAL_TRAINER_RE = /^(?:crossprac|xcrossprac|xxcrossprac|f2lprac|eolineprac|eocrossprac|zzf2lprac|fbprac|f2bprac|sbprac|daisyprac|flayerprac|oll|pll|zbll|cmll|coll|cll|eols|wvls|zbls|f2l|lsll2|ll|2gll|333lse|333edges|333corners|333cmll|ell|ble|cls|vls|ttll|sbrx)$/i;
		function tryAutoTagLatestSolve(expectedScr) {
			try {
				if (!kernel.getProp('cstppAutoTag', true)) return false;
				if (PARTIAL_TRAINER_RE.test(String(getActiveScrType() || ''))) return false;
				if (typeof stats === 'undefined' || !stats.getTimesStatsTable || !stats.timesAt) return false;
				if (!CSTPP.recons || typeof CSTPP.recons.computeSolveMetricsFast !== 'function') return false;
				var tblT = stats.getTimesStatsTable();
				var len = tblT ? tblT.timesLen : 0;
				if (!len || len < 1) return false;
				var idx = len - 1;
				var row = stats.timesAt(idx);
				if (!row || !row[0] || row[0][0] < 0 || !row[4] || !row[4][0]) return false;
				if (expectedScr && row[1] && String(row[1]).trim() !== String(expectedScr).trim()) return false;
				var puz = row[4][1] || '333';
				if (typeof tools !== 'undefined' && tools.puzzleType && tools.puzzleType(puz)) puz = tools.puzzleType(puz);
				if (puz !== '333') return false;
				var activeM = getActiveMethod();
				var met = CSTPP.recons.computeSolveMetricsFast(row[1] || '', row[4][0], row[0][1] || 0, activeM, '333', row);
				if (!met) return false;
				var candTags = (met.skipTags && met.skipTags.length) ? met.skipTags.slice() : [];
				// Check Optimal Cross for CFOP / ZB when cross was actually executed (stm > 0)
				if ((activeM === 'cfop' || activeM === 'zb') && row[1] && met.steps &&
					typeof CSTPP.recons.isOptimalCrossSolve === 'function') {
					for (var si = 0; si < met.steps.length; si++) {
						var st = met.steps[si];
						if (st && st.id === 'cross' && !st.isInspection && !st.isSkip && st.stm > 0) {
							if (CSTPP.recons.isOptimalCrossSolve(row[1], row[4][0], st.stm)) {
								candTags.push('Optimal Cross');
							}
							break;
						}
					}
				}
				if (!candTags.length) return false;
				var curCmt = String(row[2] || '').trim();
				var curLow = curCmt.toLowerCase();
				var toAdd = [];
				for (var i = 0; i < candTags.length; i++) {
					var tg = candTags[i];
					if (curLow.indexOf(tg.toLowerCase()) === -1) toAdd.push(tg);
				}
				if (!toAdd.length) return false;
				var tagStr = toAdd.join(', ');
				row[2] = curCmt ? (curCmt + ' · ' + tagStr) : tagStr;
				var sm = stats.getSessionManager ? stats.getSessionManager() : null;
				if (sm && typeof sm.save === 'function') sm.save(idx);
				if (typeof logohint !== 'undefined' && logohint.push) logohint.push(tagStr);
				return true;
			} catch (e) {
				return false;
			}
		}

		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppInspCoachDlg', 'dialog', function (sig, val) {
				if (val === 'option') {
					injectInspWarnTimesInput();
					setTimeout(injectInspWarnTimesInput, 0);
				}
			});
			kernel.regListener('cstppInspWarnProp', 'property', function () {
				injectInspWarnTimesInput();
			}, /^cstppInspWarnTimes$/);
			kernel.regListener('cstppInspCoachSt', 'timerStatus', function (sig, st) {
				var useIns = (typeof timer !== 'undefined' && typeof timer.checkUseIns === 'function')
					? !!timer.checkUseIns() : false;
				if ((st === -3 && !inspCoachActive) || (st === -2 && useIns && !inspCoachActive)) {
					startInspCoach();
				} else if (st >= 1 || st === 0 || st === -1) {
					stopInspCoach();
				}
			});
			kernel.regListener('cstppMbldSt', 'timerStatus', function (sig, st) {
				if (st >= 1) startMbldWatchdog();
				else stopMbldWatchdog();
			});
			kernel.regListener('cstppRecTime', 'time', function (sig, val) {
				setTimeout(function () {
					handleNewSolveForRecords();
					if (val && val[4] && val[4][0]) tryAutoTagLatestSolve();
				}, 0);
			});
			kernel.regListener('cstppTagGii', 'giirecons', function (sig, val) {
				var scr = (val && val[0]) || '';
				setTimeout(function () { tryAutoTagLatestSolve(scr); }, 30);
			});
		}

		CSTPP.plus = {
			WCA_SINGLE_WR_MS: WCA_SINGLE_WR_MS,
			parseMultiScrambles: parseMultiScrambles,
			computeMbldLimitMs: computeMbldLimitMs,
			computeMbldAlertMarks: computeMbldAlertMarks,
			evaluateSolveRecords: evaluateSolveRecords,
			openMultiPuzzleGallery: openMultiPuzzleGallery,
			stopAllVoicePlayback: stopAllVoicePlayback,
			tryAutoTagLatestSolve: tryAutoTagLatestSolve,
			parseInspWarnTimes: parseInspWarnTimes,
			normalizeInspWarnTimes: normalizeInspWarnTimes,
			startInspCoach: startInspCoach,
			stopInspCoach: stopInspCoach,
			tickInspCoach: inspCoachTick,
			isInspCoachActive: function () { return !!inspCoachActive; },
			getInspCoachFired: function () { return inspCoachFired; },
			getInspCoachLog: function () { return inspCoachLog.slice(); },
			getInspCoachWarnSecs: function () { return inspCoachWarnSecs.slice(); },
			setInspCoachElapsedOverride: function (ms) {
				inspCoachElapsedOverride = (typeof ms === 'number' && isFinite(ms) && ms >= 0) ? ms : null;
			},
			clearInspCoachLog: function () { inspCoachLog.length = 0; },
			injectInspWarnTimesInput: injectInspWarnTimesInput
		};
	}

	CSTPP.onReady(installPlusFeatures);
})();
