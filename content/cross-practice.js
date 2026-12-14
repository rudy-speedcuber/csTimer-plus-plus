"use strict";

/**
 * csTimer++ — Custom Scramble Group ("csTimer++" right below "Input")
 *
 * Includes 12 color-neutral auto-stop trainers for SmartCube & Virtual Cube,
 * configurable via csTimer's native Scramble Options (⚙) Length input:
 *  CFOP:       Cross, X-Cross, XX-Cross, F2L
 *  ZZ:         EOLine, EOCross, ZZ F2L
 *  Roux:       First Block, F2B, Second Block
 *  Beginner's: Daisy, First Layer
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var SCR_TYPE = 'crossprac';
	var XCROSS_TYPE = 'xcrossprac';
	var XXCROSS_TYPE = 'xxcrossprac';
	var F2L_TYPE = 'f2lprac';
	var EOLINE_TYPE = 'eolineprac';
	var EOCROSS_TYPE = 'eocrossprac';
	var ZZF2L_TYPE = 'zzf2lprac';
	var FB_TYPE = 'fbprac';
	var F2B_TYPE = 'f2bprac';
	var SB_TYPE = 'sbprac';
	var DAISY_TYPE = 'daisyprac';
	var FLAYER_TYPE = 'flayerprac';

	var AUTO_STOP_TYPES = {
		crossprac:   { label: 'Cross',        defaultLen: 20, kind: 'cross' },
		xcrossprac:  { label: 'X-Cross',      defaultLen: 20, kind: 'cfop', targetProg: 5 },
		xxcrossprac: { label: 'XX-Cross',     defaultLen: 20, kind: 'cfop', targetProg: 4 },
		f2lprac:     { label: 'F2L',          defaultLen: 20, kind: 'cfop', targetProg: 2 },
		eolineprac:  { label: 'EOLine',       defaultLen: 20, kind: 'zzline', targetProg: 3 },
		eocrossprac: { label: 'EOCross',      defaultLen: 20, kind: 'zz', targetProg: 5 },
		zzf2lprac:   { label: 'ZZ F2L',       defaultLen: 20, kind: 'zz', targetProg: 1 },
		fbprac:      { label: 'First Block',  defaultLen: 20, kind: 'roux', step: 'fb' },
		f2bprac:     { label: 'F2B',          defaultLen: 20, kind: 'roux', step: 'sb' },
		sbprac:      { label: 'Second Block', defaultLen: 20, kind: 'roux', step: 'sb', preFB: true },
		daisyprac:   { label: 'Daisy',        defaultLen: 20, kind: 'daisy' },
		flayerprac:  { label: 'First Layer',  defaultLen: 20, kind: 'beginner', targetProg: 3 }
	};

	var ORDERED_KEYS = [
		SCR_TYPE, XCROSS_TYPE, XXCROSS_TYPE, F2L_TYPE,
		EOLINE_TYPE, EOCROSS_TYPE, ZZF2L_TYPE,
		FB_TYPE, F2B_TYPE, SB_TYPE,
		DAISY_TYPE, FLAYER_TYPE
	];

	// Flat 6-face cross edge table on a 54-char URFDLB facelet string:
	// [center, e0, adj0, ac0, e1, adj1, ac1, e2, adj2, ac2, e3, adj3, ac3]
	var FACE_CROSS_TABLE = [
		[4,  1, 46, 49,  3, 37, 40,  5, 10, 13,  7, 19, 22], // U
		[13, 10, 5,  4, 12, 23, 22, 14, 48, 49, 16, 32, 31], // R
		[22, 19, 7,  4, 21, 41, 40, 23, 12, 13, 25, 28, 31], // F
		[31, 28, 25, 22, 30, 43, 40, 32, 16, 13, 34, 52, 49], // D
		[40, 37, 3,  4, 39, 50, 49, 41, 21, 22, 43, 30, 31], // L
		[49, 46, 1,  4, 48, 14, 13, 50, 39, 40, 52, 34, 31]  // B
	];
	// Opposite face index for each of U(0), R(1), F(2), D(3), L(4), B(5)
	var OPP_FACE = [3, 4, 5, 0, 1, 2];
	var CENTER_POS = [4, 13, 22, 31, 40, 49];
	// 4 edge sticker positions on each face (indices within 54-char URFDLB string)
	var FACE_EDGE_POS = [
		[1, 3, 5, 7],     // U
		[10, 12, 14, 16], // R
		[19, 21, 23, 25], // F
		[28, 30, 32, 34], // D
		[37, 39, 41, 43], // L
		[46, 48, 50, 52]  // B
	];

	function hasValidDistinctCenters(facelet) {
		if (!facelet || facelet.length !== 54) return false;
		var seen = 0;
		for (var i = 0; i < 6; i++) {
			var idx = 'URFDLB'.indexOf(facelet.charAt(CENTER_POS[i]));
			if (idx < 0) return false;
			var bit = 1 << idx;
			if (seen & bit) return false;
			seen |= bit;
		}
		return seen === 63;
	}

	function findSolvedCrossColor(facelet) {
		if (!facelet || facelet.length !== 54) return null;
		for (var f = 0; f < 6; f++) {
			var t = FACE_CROSS_TABLE[f];
			var c = facelet.charCodeAt(t[0]);
			var cCh = facelet.charAt(t[0]);
			if ('URFDLB'.indexOf(cCh) === -1) continue;
			var ac0 = facelet.charCodeAt(t[3]);
			var ac1 = facelet.charCodeAt(t[6]);
			var ac2 = facelet.charCodeAt(t[9]);
			var ac3 = facelet.charCodeAt(t[12]);
			if (ac0 === c || ac1 === c || ac2 === c || ac3 === c) continue;
			if (
				facelet.charCodeAt(t[1]) === c && facelet.charCodeAt(t[2]) === ac0 &&
				facelet.charCodeAt(t[4]) === c && facelet.charCodeAt(t[5]) === ac1 &&
				facelet.charCodeAt(t[7]) === c && facelet.charCodeAt(t[8]) === ac2 &&
				facelet.charCodeAt(t[10]) === c && facelet.charCodeAt(t[11]) === ac3
			) {
				return cCh;
			}
		}
		return null;
	}

	/**
	 * Pure 6-face color-neutral Daisy check:
	 * Returns the cross color char if all 4 edges on the opposite face carry the cross center's sticker,
	 * without falsely triggering on an already-solved cross.
	 */
	function isDaisySolved(facelet) {
		if (!hasValidDistinctCenters(facelet)) return false;
		for (var f = 0; f < 6; f++) {
			var crossCenter = facelet.charCodeAt(CENTER_POS[f]);
			var oppFace = OPP_FACE[f];
			var oppEdges = FACE_EDGE_POS[oppFace];
			if (
				facelet.charCodeAt(oppEdges[0]) === crossCenter &&
				facelet.charCodeAt(oppEdges[1]) === crossCenter &&
				facelet.charCodeAt(oppEdges[2]) === crossCenter &&
				facelet.charCodeAt(oppEdges[3]) === crossCenter
			) {
				return true;
			}
		}
		return false;
	}

	function isEasyCrossLengthParam(len) {
		if (typeof len !== 'number' || !isFinite(len) || len <= 0) return false;
		if (len >= 1 && len <= 8) return true;
		// csTimer two-digit range encoding: e.g. 35 => 3..5 moves
		if (len >= 11 && len <= 88) {
			var a = len % 10;
			var b = Math.floor(len / 10);
			if (a >= 1 && a <= 8 && b >= 1 && b <= 8) return true;
		}
		return false;
	}

	function generateRandomMoveScramble(moves, len) {
		if (typeof scrMgr !== 'undefined' && typeof scrMgr.mega === 'function') {
			return scrMgr.mega(moves, ['', "'", '2'], len).trim();
		}
		var out = [];
		var lastAxis = -1;
		for (var i = 0; i < len; i++) {
			var axis = Math.floor(Math.random() * moves.length);
			if (axis === lastAxis) axis = (axis + 1) % moves.length;
			lastAxis = axis;
			var group = moves[axis];
			var face = group[Math.floor(Math.random() * group.length)];
			var suf = ['', "'", '2'][Math.floor(Math.random() * 3)];
			out.push(face + suf);
		}
		return out.join(' ');
	}

	function generateCrossPracticeScramble() {
		return scramble_333.getRandomScramble();
	}

	function generateForType(scrType, length, neut) {
		var len = (typeof length === 'number' && isFinite(length)) ? Math.floor(length) : 0;
		var info = AUTO_STOP_TYPES[scrType];

		// Cross & X-Cross: when native Length is set to 1..8 (or two-digit AB range 11..88),
		// use csTimer's exact optimal-depth easyc / easyxc generators; otherwise full random 3x3.
		if (scrType === SCR_TYPE && isEasyCrossLengthParam(len)) {
			if (typeof scrMgr !== 'undefined' && scrMgr.scramblers && typeof scrMgr.scramblers.easyc === 'function') {
				try {
					var ec = scrMgr.scramblers.easyc('easyc', len, undefined, neut);
					if (ec && typeof ec === 'string' && ec.trim()) return ec.trim();
				} catch (e) {}
			}
		}
		if (scrType === XCROSS_TYPE && isEasyCrossLengthParam(len)) {
			if (typeof scrMgr !== 'undefined' && scrMgr.scramblers && typeof scrMgr.scramblers.easyxc === 'function') {
				try {
					var exc = scrMgr.scramblers.easyxc('easyxc', len, undefined, neut);
					if (exc && typeof exc === 'string' && exc.trim()) return exc.trim();
				} catch (e) {}
			}
		}

		// Second Block: starts with First Block solved (native sbrx when len <= 0 or >= 20,
		// or len moves from <R, Rw, U, M> preserving First Block when 1..19).
		if (info && info.preFB) {
			if (len >= 1 && len < 20) {
				return generateRandomMoveScramble([['R', 'Rw', 'M'], ['U']], len);
			}
			if (typeof scrMgr !== 'undefined' && scrMgr.scramblers && typeof scrMgr.scramblers.sbrx === 'function') {
				try {
					var sb = scrMgr.scramblers.sbrx('sbrx', 0, undefined, neut);
					if (sb && typeof sb === 'string' && sb.trim()) return sb.trim();
				} catch (e) {}
			}
			return generateRandomMoveScramble([['R', 'Rw', 'M'], ['U']], 20);
		}

		// All other trainers: len in 1..19 generates exact N-move random scramble; len >= 20 or 0 => full WCA random-state 3x3.
		if (len >= 1 && len < 20) {
			return generateRandomMoveScramble([['U', 'D'], ['R', 'L'], ['F', 'B']], len);
		}
		return generateCrossPracticeScramble();
	}

	function getActiveScrambleType() {
		var selects = document.querySelectorAll('#scrambleDiv select');
		if (selects.length >= 2 && selects[1] && selects[1].value) {
			return selects[1].value;
		}
		var cur = tools.getCurScramble && tools.getCurScramble();
		return (cur && cur[0]) ? cur[0] : '';
	}

	function getActivePracticeMode() {
		var curType = getActiveScrambleType();
		return (curType in AUTO_STOP_TYPES) ? curType : null;
	}

	function isCrossPracticeActive() {
		return getActivePracticeMode() === SCR_TYPE;
	}

	function injectIntoScrData() {
		if (typeof scrdata === 'undefined' || !Array.isArray(scrdata)) return;
		var existingIdx = -1;
		var inputIdx = -1;
		for (var i = 0; i < scrdata.length; i++) {
			var grp = scrdata[i];
			if (!grp || !Array.isArray(grp[1])) continue;
			if (grp[0] === 'csTimer++') {
				existingIdx = i;
				break;
			}
			for (var j = 0; j < grp[1].length; j++) {
				if (grp[1][j] && grp[1][j][1] === 'input') {
					inputIdx = i;
				}
			}
		}
		if (existingIdx !== -1) return;

		var groupItems = [];
		for (var m = 0; m < ORDERED_KEYS.length; m++) {
			var k = ORDERED_KEYS[m];
			var cfg = AUTO_STOP_TYPES[k];
			groupItems.push([cfg.label, k, cfg.defaultLen]);
		}

		var insertIdx = inputIdx !== -1 ? (inputIdx + 1) : scrdata.length;
		scrdata.splice(insertIdx, 0, ['csTimer++', groupItems]);

		var selects = document.querySelectorAll('#scrambleDiv select');
		if (selects.length >= 1 && selects[0]) {
			var sel1 = selects[0];
			var prevSelIdx = sel1.selectedIndex;
			var prevSubVal = (selects.length >= 2 && selects[1]) ? selects[1].value : '';
			sel1.innerHTML = '';
			for (var n = 0; n < scrdata.length; n++) {
				var opt = document.createElement('option');
				opt.value = Array.isArray(scrdata[n][1]) ? String(n) : String(scrdata[n][1]);
				opt.textContent = scrdata[n][0];
				if (/===/.test(String(scrdata[n][0]))) opt.disabled = true;
				sel1.appendChild(opt);
			}
			if (prevSelIdx >= 0) {
				sel1.selectedIndex = prevSelIdx >= insertIdx ? (prevSelIdx + 1) : prevSelIdx;
			}
			if (selects.length >= 2 && selects[1] && prevSubVal) {
				selects[1].value = prevSubVal;
			}
		}
	}

	function installCrossPractice() {
		if (CSTPP._crossInstalled) return;
		CSTPP._crossInstalled = true;

		for (var tk = 0; tk < ORDERED_KEYS.length; tk++) {
			(function (key) {
				scrMgr.reg(key, function (type, len, cases, neut) {
					return generateForType(key, len, neut);
				});
			})(ORDERED_KEYS[tk]);
		}

		if (typeof csTimerWorker !== 'undefined' && csTimerWorker && typeof csTimerWorker.getScramble === 'function') {
			var origWorkerGet = csTimerWorker.getScramble;
			csTimerWorker.getScramble = function (args, callback) {
				if (args && (args[0] in AUTO_STOP_TYPES)) {
					var scr = generateForType(args[0], args[1], args[3]);
					setTimeout(function () { if (typeof callback === 'function') callback(scr); }, 0);
					return 0;
				}
				return origWorkerGet.apply(this, arguments);
			};
		}

		var origPuzzleType = tools.puzzleType;
		tools.puzzleType = function (scrType) {
			return (scrType in AUTO_STOP_TYPES) ? '333' : origPuzzleType.apply(this, arguments);
		};
		var origGetCurPuzzle = tools.getCurPuzzle;
		tools.getCurPuzzle = function () {
			var cur = tools.getCurScramble && tools.getCurScramble();
			return (cur && (cur[0] in AUTO_STOP_TYPES)) ? '333' : origGetCurPuzzle.apply(this, arguments);
		};
		var origIsPuzzle = tools.isPuzzle;
		tools.isPuzzle = function (puzzle, scr) {
			var cur = scr || (tools.getCurScramble && tools.getCurScramble());
			return (cur && (cur[0] in AUTO_STOP_TYPES)) ? (puzzle === '333') : origIsPuzzle.apply(this, arguments);
		};

		injectIntoScrData();

		var origGetProgress = (typeof cubeutil.getProgress === 'function') ? cubeutil.getProgress : null;
		var origGetStepProgress = (typeof cubeutil.getStepProgress === 'function') ? cubeutil.getStepProgress : null;

		function isPracticeStageSolved(facelet, mode) {
			if (!mode || !(mode in AUTO_STOP_TYPES)) return false;
			var cfg = AUTO_STOP_TYPES[mode];
			if (cfg.kind === 'cross') {
				return !!findSolvedCrossColor(facelet);
			}
			if (!hasValidDistinctCenters(facelet)) return false;
			if (cfg.kind === 'cfop') {
				if (!findSolvedCrossColor(facelet)) return false;
				if (origGetProgress) {
					var prog = origGetProgress.call(cubeutil, facelet, 'cf4op');
					return prog <= cfg.targetProg;
				}
				return false;
			}
			if (cfg.kind === 'zzline') {
				if (CSTPP.multiphase && typeof CSTPP.multiphase.getZZLineProgress === 'function') {
					return CSTPP.multiphase.getZZLineProgress(facelet) <= cfg.targetProg;
				}
				return false;
			}
			if (cfg.kind === 'zz') {
				if (CSTPP.multiphase && typeof CSTPP.multiphase.getZZProgress === 'function') {
					return CSTPP.multiphase.getZZProgress(facelet) <= cfg.targetProg;
				}
				return false;
			}
			if (cfg.kind === 'roux') {
				if (origGetStepProgress) {
					return origGetStepProgress.call(cubeutil, cfg.step, facelet) === 0;
				}
				if (origGetProgress) {
					var rp = origGetProgress.call(cubeutil, facelet, 'roux');
					return rp <= (cfg.step === 'fb' ? 3 : 2);
				}
				return false;
			}
			if (cfg.kind === 'daisy') {
				return isDaisySolved(facelet);
			}
			if (cfg.kind === 'beginner') {
				if (CSTPP.multiphase && typeof CSTPP.multiphase.getBeginnerProgress === 'function') {
					return CSTPP.multiphase.getBeginnerProgress(facelet) <= cfg.targetProg;
				}
				return false;
			}
			return false;
		}

		if (typeof cubeutil.isFaceletSolved === 'function') {
			var origIsFaceletSolved = cubeutil.isFaceletSolved;
			cubeutil.isFaceletSolved = function (facelet, cornerOnly) {
				if (!cornerOnly && timer.status && timer.status() >= 1) {
					var mode = getActivePracticeMode();
					if (mode) return isPracticeStageSolved(facelet, mode);
				}
				return origIsFaceletSolved.apply(this, arguments);
			};
		}

		if (origGetProgress) {
			cubeutil.getProgress = function (facelet, method) {
				if (timer.status && timer.status() >= 1) {
					var mode = getActivePracticeMode();
					if (mode) {
						return isPracticeStageSolved(facelet, mode) ? 0 : Math.max(1, origGetProgress.apply(this, arguments));
					}
				}
				return origGetProgress.apply(this, arguments);
			};
		}

		// Restore saved csTimer++ scramble type across page reloads (checks active session opt, localStorage properties, and kernel prop)
		var savedCustomScr = '';
		try {
			var rawPropsStr = (typeof localStorage !== 'undefined') ? localStorage['properties'] : '';
			if (rawPropsStr && typeof rawPropsStr === 'string' && rawPropsStr.charCodeAt(0) === 123) {
				var parsedProps = JSON.parse(rawPropsStr);
				var curSidStr = String((kernel.getProp && kernel.getProp('session', 1)) || parsedProps.session || 1);
				if (typeof parsedProps.sessionData === 'string' && parsedProps.sessionData.charCodeAt(0) === 123) {
					var parsedSd = JSON.parse(parsedProps.sessionData);
					var sOptCur = parsedSd && parsedSd[curSidStr] && parsedSd[curSidStr].opt;
					if (sOptCur && sOptCur.cstppScrType && (sOptCur.cstppScrType in AUTO_STOP_TYPES)) {
						savedCustomScr = String(sOptCur.cstppScrType);
					}
				}
				if (!savedCustomScr && parsedProps.cstppScrType && (parsedProps.cstppScrType in AUTO_STOP_TYPES)) {
					savedCustomScr = String(parsedProps.cstppScrType);
				}
			}
		} catch (e) {}
		if (!savedCustomScr && kernel.getProp) {
			var kSavedScr = String(kernel.getProp('cstppScrType', '') || '');
			if (kSavedScr && (kSavedScr in AUTO_STOP_TYPES)) savedCustomScr = kSavedScr;
		}
		var selEls = document.querySelectorAll('#scrambleDiv select');
		if (savedCustomScr && (savedCustomScr in AUTO_STOP_TYPES)) {
			if (kernel.getProp && kernel.getProp('scrType') === savedCustomScr) {
				if (typeof kernel.pushSignal === 'function') {
					kernel.pushSignal('property', ['scrType', savedCustomScr, 'modify']);
				}
			} else {
				kernel.setProp('scrType', savedCustomScr);
			}
		} else if (selEls.length >= 2 && selEls[1] && selEls[1].value && !(selEls[1].value in AUTO_STOP_TYPES) && (kernel.getProp('scrType') in AUTO_STOP_TYPES)) {
			kernel.setProp('scrType', selEls[1].value);
		}
		if (CSTPP.sanitizePropsForVanilla) CSTPP.sanitizePropsForVanilla();

		CSTPP.crossPractice = {
			SCR_TYPE: SCR_TYPE,
			XCROSS_TYPE: XCROSS_TYPE,
			XXCROSS_TYPE: XXCROSS_TYPE,
			F2L_TYPE: F2L_TYPE,
			EOLINE_TYPE: EOLINE_TYPE,
			EOCROSS_TYPE: EOCROSS_TYPE,
			ZZF2L_TYPE: ZZF2L_TYPE,
			FB_TYPE: FB_TYPE,
			F2B_TYPE: F2B_TYPE,
			SB_TYPE: SB_TYPE,
			DAISY_TYPE: DAISY_TYPE,
			FLAYER_TYPE: FLAYER_TYPE,
			TYPES: ORDERED_KEYS.slice(),
			findSolvedCrossColor: findSolvedCrossColor,
			isDaisySolved: isDaisySolved,
			isPracticeStageSolved: isPracticeStageSolved,
			generateScramble: generateCrossPracticeScramble,
			generateForType: generateForType,
			isCrossPracticeActive: isCrossPracticeActive,
			getActivePracticeMode: getActivePracticeMode
		};
	}

	CSTPP.onReady(installCrossPractice);
})();
