"use strict";

/**
 * csTimer++ — Cross, X-Cross & F2L Practice (Full 6-Face Color Neutrality)
 *
 * - Adds "Cross (CN)", "X-Cross (CN)", and "F2L (CN)" into csTimer's "3x3x3 CFOP" scramble group (all languages)
 * - Generates standard random WCA 3x3x3 scrambles (zero extra UI/popups)
 * - Automatically stops SmartCube & Virtual Cube when Cross / X-Cross / Full F2L is solved on ANY of the 6 faces
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var SCR_TYPE = 'crossprac';
	var XCROSS_TYPE = 'xcrossprac';
	var F2L_TYPE = 'f2lprac';
	var CUSTOM_TYPES = {
		crossprac: { label: 'Cross (CN)', targetProg: 6 },
		xcrossprac: { label: 'X-Cross (CN)', targetProg: 5 },
		f2lprac: { label: 'F2L (CN)', targetProg: 2 }
	};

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

	var CENTER_POS = [4, 13, 22, 31, 40, 49];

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

	/**
	 * Zero-allocation, orientation-independent 6-face CN cross-solved check.
	 * Works on BOTH SmartCube (fixed centers) AND rotated Virtual Cube.
	 */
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

	function generateCrossPracticeScramble() {
		return scramble_333.getRandomScramble();
	}

	function getActivePracticeMode() {
		// Visible scramble dropdown is the single source of truth so stale kernel 'scrType'
		// after reload or session switch can NEVER cause false auto-stops on normal 3x3!
		var selects = document.querySelectorAll('#scrambleDiv select');
		if (selects.length >= 2 && selects[1] && selects[1].value) {
			return (selects[1].value in CUSTOM_TYPES) ? selects[1].value : null;
		}
		var cur = tools.getCurScramble && tools.getCurScramble();
		return (cur && (cur[0] in CUSTOM_TYPES)) ? cur[0] : null;
	}

	function isCrossPracticeActive() {
		return getActivePracticeMode() === SCR_TYPE;
	}

	function injectIntoScrData() {
		if (typeof scrdata === 'undefined' || !Array.isArray(scrdata)) return;
		var cfopIdx = -1;
		for (var i = 0; i < scrdata.length; i++) {
			var list = scrdata[i] && scrdata[i][1];
			if (!Array.isArray(list)) continue;
			for (var j = 0; j < list.length; j++) {
				if (list[j][1] === SCR_TYPE) return;
				if (list[j][1] === 'easyc' || list[j][1] === 'f2l') cfopIdx = i;
			}
		}
		if (cfopIdx === -1) return;

		var cfopList = scrdata[cfopIdx][1];
		var insertPos = cfopList.length;
		for (var k = 0; k < cfopList.length; k++) {
			if (cfopList[k][1] === 'easyc') { insertPos = k; break; }
		}
		cfopList.splice(
			insertPos,
			0,
			['Cross (CN)', SCR_TYPE, 0],
			['X-Cross (CN)', XCROSS_TYPE, 0],
			['F2L (CN)', F2L_TYPE, 0]
		);

		var selects = document.querySelectorAll('#scrambleDiv select');
		if (selects.length >= 2 && selects[0].selectedIndex === cfopIdx) {
			var sel2 = selects[1];
			var curVal = sel2.value;
			sel2.innerHTML = '';
			for (var m = 0; m < cfopList.length; m++) {
				var opt = document.createElement('option');
				opt.value = cfopList[m][1];
				opt.textContent = cfopList[m][0];
				sel2.appendChild(opt);
			}
			sel2.value = curVal;
		}
	}

	function installCrossPractice() {
		if (CSTPP._crossInstalled) return;
		CSTPP._crossInstalled = true;

		var typeKeys = [SCR_TYPE, XCROSS_TYPE, F2L_TYPE];
		for (var tk = 0; tk < typeKeys.length; tk++) {
			scrMgr.reg(typeKeys[tk], generateCrossPracticeScramble);
		}

		if (typeof csTimerWorker !== 'undefined' && csTimerWorker && typeof csTimerWorker.getScramble === 'function') {
			var origWorkerGet = csTimerWorker.getScramble;
			csTimerWorker.getScramble = function (args, callback) {
				if (args && (args[0] in CUSTOM_TYPES)) {
					var scr = generateCrossPracticeScramble();
					setTimeout(function () { if (typeof callback === 'function') callback(scr); }, 0);
					return 0;
				}
				return origWorkerGet.apply(this, arguments);
			};
		}

		var origPuzzleType = tools.puzzleType;
		tools.puzzleType = function (scrType) {
			return (scrType in CUSTOM_TYPES) ? '333' : origPuzzleType.apply(this, arguments);
		};
		var origGetCurPuzzle = tools.getCurPuzzle;
		tools.getCurPuzzle = function () {
			var cur = tools.getCurScramble && tools.getCurScramble();
			return (cur && (cur[0] in CUSTOM_TYPES)) ? '333' : origGetCurPuzzle.apply(this, arguments);
		};
		var origIsPuzzle = tools.isPuzzle;
		tools.isPuzzle = function (puzzle, scr) {
			var cur = scr || (tools.getCurScramble && tools.getCurScramble());
			return (cur && (cur[0] in CUSTOM_TYPES)) ? (puzzle === '333') : origIsPuzzle.apply(this, arguments);
		};

		injectIntoScrData();

		var origGetProgress = (typeof cubeutil.getProgress === 'function') ? cubeutil.getProgress : null;

		function isPracticeStageSolved(facelet, mode) {
			if (!mode || !(mode in CUSTOM_TYPES)) return false;
			if (mode === SCR_TYPE) return !!findSolvedCrossColor(facelet);
			if (!hasValidDistinctCenters(facelet)) return false;
			if (!findSolvedCrossColor(facelet)) return false;
			if (origGetProgress) {
				var prog = origGetProgress.call(cubeutil, facelet, 'cf4op');
				return prog <= CUSTOM_TYPES[mode].targetProg;
			}
			return false;
		}

		// SmartCube auto-stop on any 6-face Cross / X-Cross / Full F2L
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

		// Virtual Cube & qCube auto-stop on any 6-face Cross / X-Cross / Full F2L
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

		// Restore custom vanilla-safe mirrored scrType if saved, else sync stale scrType with visible dropdown
		var savedCustomScr = kernel.getProp ? kernel.getProp('cstppScrType', '') : '';
		var selEls = document.querySelectorAll('#scrambleDiv select');
		if (savedCustomScr && (savedCustomScr in CUSTOM_TYPES)) {
			kernel.setProp('scrType', savedCustomScr);
		} else if (selEls.length >= 2 && selEls[1] && selEls[1].value && !(selEls[1].value in CUSTOM_TYPES) && (kernel.getProp('scrType') in CUSTOM_TYPES)) {
			kernel.setProp('scrType', selEls[1].value);
		}

		CSTPP.crossPractice = {
			SCR_TYPE: SCR_TYPE,
			XCROSS_TYPE: XCROSS_TYPE,
			F2L_TYPE: F2L_TYPE,
			findSolvedCrossColor: findSolvedCrossColor,
			isPracticeStageSolved: isPracticeStageSolved,
			generateScramble: generateCrossPracticeScramble,
			isCrossPracticeActive: isCrossPracticeActive,
			getActivePracticeMode: getActivePracticeMode
		};
	}

	CSTPP.onReady(installCrossPractice);
})();
