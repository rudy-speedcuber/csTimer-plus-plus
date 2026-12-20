"use strict";

/**
 * csTimer++ — CubeDB-Style Reconstruction Engine & Interactive 3D Modal
 *
 * - Supports full rotations (x/y/z), wide moves (r/l/u/d/f/b), and slices (M/E/S)
 * - Uses exact recorded GAN gyroscope orientations when available (100% physical accuracy)
 * - Smart CN cross + wide-move + slice + y-rotation ergonomic inference for non-gyro / legacy solves
 * - Mathematically verified via CubieCube state equivalence (never corrupts solve state)
 * - Wired natively into csTimer's Solve Detail dialog ("Review" and "Reconstruct")
 * - Includes interactive 3D playback, clickable step-by-step moves, OLL/PLL case names,
 *   STM/ETM/TPS breakdown table, Copy CubeDB text, and "Open in CubeDB.net" export.
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	function getLocale(isRuHint) {
		if (typeof isRuHint === 'string' && /^(?:en|ru|es|ja)$/.test(isRuHint)) return isRuHint;
		if (isRuHint === true) return 'ru';
		if (CSTPP.getLocale) return CSTPP.getLocale();
		return (typeof LANG_CUR !== 'undefined' && /^ru/i.test(String(LANG_CUR))) ? 'ru' : 'en';
	}

	function L(en, ru, es, ja, locHint) {
		var loc = getLocale(locHint);
		if (loc === 'ru' && ru !== undefined) return ru;
		if (loc === 'es' && es !== undefined) return es;
		if (loc === 'ja' && ja !== undefined) return ja;
		return en;
	}

	var WIDE_BASE_ROT = [3, 15, 17, 1, 11, 23]; // U->y, R->x, F->z, D->y', L->x', B->z'
	var URFDLB = 'URFDLB';
	var LOWER_URFDLB = 'urfdlb';

	// Opposite-face opposite-direction pairs in viewing frame -> [sliceName, deltaRotIdx]
	var VIEW_SLICE_PAIRS = {
		"L'|R": ['M', 11],  "R|L'": ['M', 11],
		"L|R'": ["M'", 15], "R'|L": ["M'", 15],
		"D'|U": ['E', 1],   "U|D'": ['E', 1],
		"D|U'": ["E'", 3],  "U'|D": ["E'", 3],
		"F'|B": ['S', 17],  "B|F'": ['S', 17],
		"F|B'": ["S'", 23], "B'|F": ["S'", 23]
	};
	// Opposite-face 180° pairs in viewing frame -> [doubleSliceName, rot180Idx] (rotX2=6, rotZ2=4, rotY2=2)
	var VIEW_DOUBLE_SLICE_PAIRS = {
		"R2|L2": ['M2', 6], "L2|R2": ['M2', 6],
		"F2|B2": ['S2', 4], "B2|F2": ['S2', 4],
		"U2|D2": ['E2', 2], "D2|U2": ['E2', 2]
	};
	// Non-gyro slice pairs (exclude E/E' because simultaneous U' D / U D' in G-perms & F2L is NOT an E slice!)
	var INFER_SLICE_PAIRS = {
		"L'|R": ['M', 11],  "R|L'": ['M', 11],
		"L|R'": ["M'", 15], "R'|L": ["M'", 15],
		"F'|B": ['S', 17],  "B|F'": ['S', 17],
		"F|B'": ["S'", 23], "B'|F": ["S'", 23]
	};

	/**
	 * Detect ANY 4-quarter-turn permutation of a double M2/S2 slice
	 * (e.g. R L' L' R, L' R R L', R R L L, R R L' L', F B' B' F, F F B B).
	 * Returns ['M2', 6] or ['S2', 4] or null.
	 */
	function detectFourQuarterDoubleSlice(v0, v1, v2, v3) {
		var arr = [v0, v1, v2, v3];
		var fA = null, fB = null, dirA = null, dirB = null, cntA = 0, cntB = 0;
		for (var i = 0; i < 4; i++) {
			var m = /^([RLFB])('?)$/.exec(arr[i] || '');
			if (!m) return null;
			var f = m[1], d = m[2];
			if (!fA || f === fA) {
				if (dirA !== null && dirA !== d) return null; // cancels instead of 180°
				fA = f; dirA = d; cntA++;
			} else if (!fB || f === fB) {
				if (dirB !== null && dirB !== d) return null;
				fB = f; dirB = d; cntB++;
			} else {
				return null;
			}
		}
		if (cntA !== 2 || cntB !== 2) return null;
		if ((fA === 'R' && fB === 'L') || (fA === 'L' && fB === 'R')) return ['M2', 6];
		if ((fA === 'F' && fB === 'B') || (fA === 'B' && fB === 'F')) return ['S2', 4];
		return null;
	}

	// Face ergonomic cost for non-gyro heuristic inference
	var FACE_COST = { R: 0, U: 0, L: 1, F: 1, D: 2, B: 4 };

	function powSuffix(pow) {
		var p = ((pow % 4) + 4) % 4;
		return p === 1 ? '' : (p === 2 ? '2' : (p === 3 ? "'" : ''));
	}

	function parsePow(suf) {
		return suf === '2' ? 2 : (suf === "'" ? 3 : 1);
	}

	function isRotationMove(str) {
		return /^[xyz]['2]?$/.test(str);
	}

	function wideStr(axisIdx, pow) {
		return URFDLB.charAt(axisIdx) + 'w' + powSuffix(pow);
	}

	function parseWideMove(str) {
		if (!str || typeof str !== 'string') return null;
		var m = /^([URFDLB])w(['2]?)$/.exec(str);
		if (m) return { axis: URFDLB.indexOf(m[1]), pow: parsePow(m[2]) };
		var ml = /^([urfdlb])(['2]?)$/.exec(str);
		if (ml) return { axis: LOWER_URFDLB.indexOf(ml[1]), pow: parsePow(ml[2]) };
		return null;
	}

	/**
	 * Convert CubeDB/display notation (Rw, r, Uw2, M', x) to csTimer CubieCube.selfMoveStr format (Rw, Rw', Uw2, M', x).
	 */
	function toCubieMoveStr(str) {
		var m = /^([urfdlb])(['2]?)$/.exec(str);
		if (m) return m[1].toUpperCase() + 'w' + m[2];
		return str;
	}

	/**
	 * Normalize csTimer Virtual Cube / legacy tokens (r -> Rw, 2-2Lw -> M, etc.) to Rw/Lw/Uw/Dw/Fw/Bw display notation.
	 */
	function normalizeDisplayMove(tok) {
		var ml = /^([urfdlb])(['2]?)$/.exec(tok);
		if (ml) return ml[1].toUpperCase() + 'w' + ml[2];
		var sm = /^2-2([URFDLB])w(['2]?)$/.exec(tok);
		if (sm) {
			var map = { L: 'M', R: "M'", D: 'E', U: "E'", F: 'S', B: "S'" };
			var base = map[sm[1]];
			var p = parsePow(sm[2]);
			if (base.length === 2) { base = base[0]; p = (4 - p) % 4; }
			return base + powSuffix(p);
		}
		return tok;
	}

	function parseRawTimedMoves(solStr) {
		if (!solStr || typeof solStr !== 'string') return [];
		var parts = solStr.trim().split(/\s+/);
		var out = [];
		for (var i = 0; i < parts.length; i++) {
			var p = parts[i];
			if (!p) continue;
			var atIdx = p.indexOf('@');
			var mv = atIdx >= 0 ? p.slice(0, atIdx) : p;
			var ts = atIdx >= 0 ? (parseInt(p.slice(atIdx + 1), 10) || 0) : 0;
			if (!mv) continue;
			out.push({ raw: mv, move: normalizeDisplayMove(mv), ts: ts });
		}
		return out;
	}

	function applyRotPow(baseRot, pow) {
		var CC = mathlib.CubieCube;
		var r = 0;
		for (var i = 0; i < pow; i++) r = CC.rotMult[baseRot][r];
		return r;
	}

	function deltaOri(fromOri, toOri) {
		var CC = mathlib.CubieCube;
		return CC.rotMult[toOri][CC.rotMulI[0][fromOri]];
	}

	function pushRotTokens(out, rotIdx, ts, isInspection) {
		var CC = mathlib.CubieCube;
		var s = (CC.rot2str[rotIdx] || '').trim();
		if (!s) return;
		var toks = s.split(/\s+/);
		for (var i = 0; i < toks.length; i++) {
			if (toks[i]) {
				out.push({ str: toks[i], ts: ts, isRot: true, isInspection: !!isInspection });
			}
		}
	}

	function physToViewStr(physMoveIdx, curOri) {
		var CC = mathlib.CubieCube;
		var invOri = CC.rotMulI[0][curOri];
		var mView = CC.rotMulM[invOri][physMoveIdx];
		return URFDLB.charAt(~~(mView / 3)) + powSuffix((mView % 3) + 1);
	}

	function parseOuterMoveIdx(mv) {
		var m = /^([URFDLB])(['2]?)$/.exec(mv);
		if (!m) return -1;
		return URFDLB.indexOf(m[1]) * 3 + (parsePow(m[2]) - 1);
	}

	function rotTokenToIdx(str) {
		var m = /^([xyz])(['2]?)$/.exec(str);
		if (!m) return 0;
		var base = { y: 3, x: 15, z: 17 }[m[1]];
		return applyRotPow(base, parsePow(m[2]));
	}

	function conjugateOuterMove(mvStr, rotIdx) {
		var CC = mathlib.CubieCube;
		if (!rotIdx) return mvStr;
		var mOuter = /^([URFDLB])(['2]?)$/.exec(mvStr);
		if (!mOuter) return null;
		var idx = URFDLB.indexOf(mOuter[1]) * 3 + (parsePow(mOuter[2]) - 1);
		var conjIdx = CC.rotMulM[rotIdx][idx];
		return URFDLB.charAt(~~(conjIdx / 3)) + powSuffix((conjIdx % 3) + 1);
	}

	function moveErgonomicCost(mvStr) {
		var wm = parseWideMove(mvStr);
		if (wm) {
			// Natural wide moves Rw/Lw/Uw/Fw are ergonomic (0.5); Dw/Bw are awkward (1.5)
			return (wm.axis === 3 || wm.axis === 5) ? 1.5 : 0.5;
		}
		var ch = mvStr.charAt(0).toUpperCase();
		return ch in FACE_COST ? FACE_COST[ch] : 1;
	}

	/**
	 * Clean up spurious rotations while preserving 100% mathematical cube equivalence:
	 * 1) Combine adjacent rotations into shortest single rotation (or cancel x x' -> empty)
	 * 2) Collapse (rot + outer) or (outer + rot) matching wide moves -> r/l/u/d/f/b (e.g. x L -> r, L x -> r)
	 * 3) Eliminate short 1..3-move reversible tilt flickers (e.g. x' F x -> U, x F x' -> D)
	 * 4) Strip trailing rotations after the final move (putting cube down on table)
	 */
	function optimizeReconRotations(seq) {
		var CC = mathlib.CubieCube;
		var cur = seq.slice();

		for (var pass = 0; pass < 4; pass++) {
			var changed = false;

			// Pass A: Combine adjacent non-inspection rotations into shortest CubieCube.rot2str
			var combined = [];
			for (var i = 0; i < cur.length; i++) {
				if (cur[i].isRot && !cur[i].isInspection) {
					var accOri = rotTokenToIdx(cur[i].str);
					var ts = cur[i].ts;
					var j = i + 1;
					while (j < cur.length && cur[j].isRot && !cur[j].isInspection) {
						accOri = CC.rotMult[rotTokenToIdx(cur[j].str)][accOri];
						ts = cur[j].ts;
						j++;
					}
					if (j > i + 1 || accOri === 0) changed = true;
					if (accOri !== 0) pushRotTokens(combined, accOri, ts, false);
					i = j - 1;
				} else {
					combined.push(cur[i]);
				}
			}
			cur = combined;

			// Pass B0: Cancel (rot + inverse-rot wide) AND (wide + inverse-rot), e.g. y Dw -> U, Dw y -> U!
			var wid0 = [];
			for (var k0 = 0; k0 < cur.length; k0++) {
				// Pass B0a: rot + wide whose core rotation is inverse of rot (e.g. y + Dw -> U, x' + Rw -> L)
				if (k0 + 1 < cur.length && cur[k0].isRot && !cur[k0].isInspection && !cur[k0 + 1].isRot && !cur[k0 + 1].isInspection) {
					var mWideA = parseWideMove(cur[k0 + 1].str);
					if (mWideA) {
						var wAxA = mWideA.axis;
						var wPwA = mWideA.pow;
						var wRotA = applyRotPow(WIDE_BASE_ROT[wAxA], wPwA);
						if (CC.rotMult[wRotA][rotTokenToIdx(cur[k0].str)] === 0) {
							wid0.push({ str: URFDLB.charAt((wAxA + 3) % 6) + powSuffix(wPwA), ts: cur[k0 + 1].ts, isRot: false, isInspection: false });
							changed = true;
							k0++;
							continue;
						}
					}
				}
				// Pass B0b: wide + rot whose rot is inverse of wide's core rotation (e.g. Dw + y -> U, Rw + x' -> L!)
				if (k0 + 1 < cur.length && !cur[k0].isRot && !cur[k0].isInspection && cur[k0 + 1].isRot && !cur[k0 + 1].isInspection) {
					var mWideB = parseWideMove(cur[k0].str);
					if (mWideB) {
						var wAxB = mWideB.axis;
						var wPwB = mWideB.pow;
						var wRotB = applyRotPow(WIDE_BASE_ROT[wAxB], wPwB);
						if (CC.rotMult[rotTokenToIdx(cur[k0 + 1].str)][wRotB] === 0) {
							wid0.push({ str: URFDLB.charAt((wAxB + 3) % 6) + powSuffix(wPwB), ts: cur[k0].ts, isRot: false, isInspection: false });
							changed = true;
							k0++;
							continue;
						}
					}
				}
				wid0.push(cur[k0]);
			}
			cur = wid0;

			// Pass B3 (runs BEFORE Pass B1/B2 wide collapse so genuine slices are NEVER split into fake Rw/Uw/Fw!):
			// Collapse delayed / early / zero-gap 90° & 180° slice + core rotation sequences:
			//   - "F B' D z'"   -> "S' R"   (gyro registered z' 1-3 moves after F B')
			//   - "F B' D y x"  -> "S' R y" (compound z' + y regrip emitted as y x!)
			//   - "F B' z'"     -> "S'"     (zero-gap even across a post-slice pause!)
			//   - "R2 L2 x2"    -> "M2"     (180° double slice + core rotation)
			//   - "z' B' F"     -> "S'"     (early gyro before B' F)
			//   - "x L R'"      -> "M'"     (early gyro before L R')
			var slFix = [];
			for (var k3 = 0; k3 < cur.length; k3++) {
				// B3a: Early rotation(s) directly before matching 90° or 180° slice pair (rot + A + B -> slice)
				if (cur[k3].isRot && !cur[k3].isInspection) {
					var erEnd = k3;
					var erAcc = rotTokenToIdx(cur[k3].str);
					while (erEnd + 1 < cur.length && cur[erEnd + 1].isRot && !cur[erEnd + 1].isInspection) {
						erEnd++;
						erAcc = CC.rotMult[rotTokenToIdx(cur[erEnd].str)][erAcc];
					}
					if (erEnd + 2 < cur.length &&
						!cur[erEnd + 1].isRot && !cur[erEnd + 1].isInspection &&
						!cur[erEnd + 2].isRot && !cur[erEnd + 2].isInspection) {
						var pairKeyE = cur[erEnd + 1].str + '|' + cur[erEnd + 2].str;
						var earlySl = VIEW_SLICE_PAIRS[pairKeyE] || VIEW_DOUBLE_SLICE_PAIRS[pairKeyE];
						if (earlySl) {
							var isEarlyE = earlySl[0].charAt(0) === 'E';
							var isEarlyDbl = earlySl[0].length === 2 && earlySl[0].charAt(1) === '2';
							var dtEarlyPair = Math.abs((cur[erEnd + 2].ts || 0) - (cur[erEnd + 1].ts || 0));
							var dtEarlyRot = Math.abs((cur[erEnd + 1].ts || 0) - (cur[erEnd].ts || 0));
							var maxPairDtE = isEarlyDbl ? 280 : (isEarlyE ? 135 : 185);
							if (erAcc === earlySl[1] && dtEarlyPair <= maxPairDtE && dtEarlyRot <= maxPairDtE) {
								slFix.push({ str: earlySl[0], ts: cur[erEnd + 2].ts, isRot: false, isInspection: false });
								changed = true;
								k3 = erEnd + 2;
								continue;
							}
						}
					}
				}
				// B3b: 90° or 180° slice pair followed by 0..3 moves then matching core rotation (A + B + [mid...] + rot -> slice + conj(mid...))
				if (!cur[k3].isRot && !cur[k3].isInspection && k3 + 2 < cur.length &&
					!cur[k3 + 1].isRot && !cur[k3 + 1].isInspection) {
					var pairKeyD = cur[k3].str + '|' + cur[k3 + 1].str;
					var delSl = VIEW_SLICE_PAIRS[pairKeyD] || VIEW_DOUBLE_SLICE_PAIRS[pairKeyD];
					if (delSl) {
						var isDelE = delSl[0].charAt(0) === 'E';
						var isDelDbl = delSl[0].length === 2 && delSl[0].charAt(1) === '2';
						var dtDelPair = Math.abs((cur[k3 + 1].ts || 0) - (cur[k3].ts || 0));
						var maxPairDtD = isDelDbl ? 280 : (isDelE ? 135 : 185);
						if (dtDelPair <= maxPairDtD) {
							var slRot = delSl[1];
							var invSlRot = CC.rotMulI[0][slRot];
							var maxGap = isDelE ? 0 : 3;
							var matchedRotEnd = -1;
							var conjMids = null;
							var remRotAfter = 0;
							var remRotTs = 0;

							for (var rIdx = k3 + 2; rIdx <= Math.min(cur.length - 1, k3 + 2 + maxGap); rIdx++) {
								if (cur[rIdx].isInspection) break;
								var dtToRot = Math.abs((cur[rIdx].ts || 0) - (cur[k3 + 1].ts || 0));
								// For zero-gap (rIdx === k3 + 2) followed directly by a rotation, tolerate post-slice pauses
								// because preRot carries the *next* move's timestamp!
								var allowZeroGapPause = (rIdx === k3 + 2 && cur[rIdx].isRot && dtDelPair <= (isDelDbl ? 240 : 135));
								if (!allowZeroGapPause && dtToRot > (isDelE ? 140 : 420)) break;

								if (cur[rIdx].isRot) {
									var rEnd = rIdx;
									var accR = rotTokenToIdx(cur[rIdx].str);
									while (rEnd + 1 < cur.length && cur[rEnd + 1].isRot && !cur[rEnd + 1].isInspection) {
										rEnd++;
										accR = CC.rotMult[rotTokenToIdx(cur[rEnd].str)][accR];
									}
									var remR = (accR === slRot) ? 0 : CC.rotMult[accR][invSlRot];
									var isCleanRem = (remR === 0) || (!isDelE && (remR === 1 || remR === 2 || remR === 3));
									if (isCleanRem) {
										var mCand = [];
										var mOk = true;
										var mRaw = 0, mNew = 0;
										for (var mi = k3 + 2; mi < rIdx; mi++) {
											var cmv = conjugateOuterMove(cur[mi].str, invSlRot);
											if (!cmv) { mOk = false; break; }
											mRaw += moveErgonomicCost(cur[mi].str);
											mNew += moveErgonomicCost(cmv);
											mCand.push({ str: cmv, ts: cur[mi].ts, isRot: false, isInspection: false });
										}
										if (mOk && (remR === 0 ? (mNew <= mRaw + 2) : (mNew <= mRaw))) {
											matchedRotEnd = rEnd;
											conjMids = mCand;
											remRotAfter = remR;
											remRotTs = cur[rEnd].ts;
										}
									}
									break;
								}
							}
							if (matchedRotEnd !== -1 && conjMids) {
								slFix.push({ str: delSl[0], ts: cur[k3 + 1].ts, isRot: false, isInspection: false });
								for (var ci = 0; ci < conjMids.length; ci++) slFix.push(conjMids[ci]);
								if (remRotAfter !== 0) pushRotTokens(slFix, remRotAfter, remRotTs, false);
								changed = true;
								k3 = matchedRotEnd;
								continue;
							}
						}
					}
				}
				slFix.push(cur[k3]);
			}
			cur = slFix;

			// Pass B3w: Delayed wide-move collapse (outer L/R/D/B + 1..2 moves + delayed core rot -> wide + conj(mid...))
			// Verified via CubieCube: L F x === Rw U, L' B x' === Rw' U, B D' z === Fw R', D F y' === Uw L.
			var widDel = [];
			for (var kw = 0; kw < cur.length; kw++) {
				var matchedDelWideEnd = -1;
				if (!cur[kw].isRot && !cur[kw].isInspection && kw + 2 < cur.length) {
					var mOutW = /^([RLDB])([']?)$/.exec(cur[kw].str);
					if (mOutW) {
						var axW = URFDLB.indexOf(mOutW[1]);
						var pwW = parsePow(mOutW[2]);
						var wAxW = (axW + 3) % 6;
						var wRotW = applyRotPow(WIDE_BASE_ROT[wAxW], pwW);
						var invWRotW = CC.rotMulI[0][wRotW];
						for (var rIdxW = kw + 2; rIdxW <= Math.min(cur.length - 1, kw + 3); rIdxW++) {
							if (cur[rIdxW].isInspection) break;
							if (Math.abs((cur[rIdxW].ts || 0) - (cur[kw].ts || 0)) > 360) break;
							if (cur[rIdxW].isRot) {
								var rEndW = rIdxW;
								var accRW = rotTokenToIdx(cur[rIdxW].str);
								while (rEndW + 1 < cur.length && cur[rEndW + 1].isRot && !cur[rEndW + 1].isInspection) {
									rEndW++;
									accRW = CC.rotMult[rotTokenToIdx(cur[rEndW].str)][accRW];
								}
								if (accRW === wRotW) {
									var wMidCand = [];
									var wMidOk = true;
									var wRawC = moveErgonomicCost(cur[kw].str);
									var wNewC = moveErgonomicCost(wideStr(wAxW, pwW));
									for (var wmi = kw + 1; wmi < rIdxW; wmi++) {
										var wcmv = conjugateOuterMove(cur[wmi].str, invWRotW);
										if (!wcmv) { wMidOk = false; break; }
										wRawC += moveErgonomicCost(cur[wmi].str);
										wNewC += moveErgonomicCost(wcmv);
										wMidCand.push({ str: wcmv, ts: cur[wmi].ts, isRot: false, isInspection: false });
									}
									if (wMidOk && wNewC < wRawC) {
										widDel.push({ str: wideStr(wAxW, pwW), ts: cur[kw].ts, isRot: false, isInspection: false });
										for (var wci = 0; wci < wMidCand.length; wci++) widDel.push(wMidCand[wci]);
										matchedDelWideEnd = rEndW;
										changed = true;
									}
								}
								break;
							}
						}
					}
				}
				if (matchedDelWideEnd !== -1) {
					kw = matchedDelWideEnd;
					continue;
				}
				widDel.push(cur[kw]);
			}
			cur = widDel;

			// Pass B1/B2: Collapse remaining simultaneous (outer + rot) / (rot + outer) matching Rw/Lw/Uw/Fw (dt <= 200ms for x/z, 110ms for y; never Dw/Bw).
			var wid = [];
			for (var k = 0; k < cur.length; k++) {
				// Pass B1: Simultaneous outer + rot (only L->Rw, R->Lw, D->Uw, B->Fw; never U->Dw or F->Bw)
				if (k + 1 < cur.length && !cur[k].isRot && !cur[k].isInspection && cur[k + 1].isRot && !cur[k + 1].isInspection) {
					var mOut1 = /^([RLDB])(['2]?)$/.exec(cur[k].str);
					var maxDt1 = (mOut1 && mOut1[1] === 'D') ? 110 : 200;
					if (mOut1 && Math.abs((cur[k + 1].ts || 0) - (cur[k].ts || 0)) <= maxDt1) {
						var ax1 = URFDLB.indexOf(mOut1[1]);
						var pw1 = parsePow(mOut1[2]);
						var wAx1 = (ax1 + 3) % 6;
						if (rotTokenToIdx(cur[k + 1].str) === applyRotPow(WIDE_BASE_ROT[wAx1], pw1)) {
							wid.push({ str: wideStr(wAx1, pw1), ts: cur[k].ts, isRot: false, isInspection: false });
							changed = true;
							k++;
							continue;
						}
					}
				}
				// Pass B2: Simultaneous rot + outer (only L->Rw, R->Lw, D->Uw, B->Fw)
				if (k + 1 < cur.length && cur[k].isRot && !cur[k].isInspection && !cur[k + 1].isRot && !cur[k + 1].isInspection) {
					var mOut2 = /^([RLDB])(['2]?)$/.exec(cur[k + 1].str);
					var maxDt2 = (mOut2 && mOut2[1] === 'D') ? 110 : 200;
					if (mOut2 && Math.abs((cur[k + 1].ts || 0) - (cur[k].ts || 0)) <= maxDt2) {
						var ax2 = URFDLB.indexOf(mOut2[1]);
						var pw2 = parsePow(mOut2[2]);
						var wAx2 = (ax2 + 3) % 6;
						if (rotTokenToIdx(cur[k].str) === applyRotPow(WIDE_BASE_ROT[wAx2], pw2)) {
							wid.push({ str: wideStr(wAx2, pw2), ts: cur[k + 1].ts, isRot: false, isInspection: false });
							changed = true;
							k++;
							continue;
						}
					}
				}
				wid.push(cur[k]);
			}
			cur = wid;

			// Pass C: Eliminate BOTH short 1..3-move tilt flickers AND longer false z/x/y wrist-tilt brackets
			// (e.g. Ga-perm wrapped in fake z ... z' -> unwrapped to clean U R' U' R U' R2 U' D R' U R D'!)
			// Also handles unclosed trailing fake z/x tilts at the end of a solve.
			var unflick = [];
			for (var u = 0; u < cur.length; u++) {
				if (cur[u].isRot && !cur[u].isInspection) {
					var rA = rotTokenToIdx(cur[u].str);
					var rAInv = CC.rotMulI[0][rA];
					var matchedEnd = -1;
					var conjChunk = null;
					var maxSpan = Math.min(24, cur.length - u - 1);
					var hitClosingRot = false;

					for (var len = 1; len <= maxSpan; len++) {
						var tok = cur[u + len];
						if (tok.isRot) {
							hitClosingRot = true;
							if (!tok.isInspection && rotTokenToIdx(tok.str) === rAInv && len > 1) {
								var innerLen = len - 1;
								var cand = [];
								var ok = true;
								var rawCost = 0, conjCost = 0;
								for (var m = 1; m <= innerLen; m++) {
									var cm = conjugateOuterMove(cur[u + m].str, rA);
									if (!cm) { ok = false; break; }
									rawCost += moveErgonomicCost(cur[u + m].str);
									conjCost += moveErgonomicCost(cm);
									cand.push({ str: cm, ts: cur[u + m].ts, isRot: false, isInspection: false });
								}
								// For y/y'/y2 brackets, NEVER unwrap if ergonomics worsen (protects genuine y' R U' R' y from becoming F U' F'!)
								// For x/z short tilt flickers (<=3 moves), remove unless noticeably worse.
								var isYBracket = /^y/.test(cur[u].str);
								var shouldUnwrap = isYBracket
									? (innerLen === 1 ? conjCost <= rawCost : conjCost < rawCost)
									: (innerLen <= 3 ? conjCost <= rawCost + 2 : conjCost < rawCost);
								if (ok && shouldUnwrap) {
									matchedEnd = u + len;
									conjChunk = cand;
								}
							}
							break;
						}
					}
					// Unclosed trailing z/x wrist-tilt at the very end of the solve
					if (matchedEnd === -1 && !hitClosingRot && /^[xz]/.test(cur[u].str) && maxSpan >= 1) {
						var tCand = [];
						var tOk = true;
						var tRaw = 0, tConj = 0;
						for (var tm = 1; tm <= maxSpan; tm++) {
							var tcm = conjugateOuterMove(cur[u + tm].str, rA);
							if (!tcm) { tOk = false; break; }
							tRaw += moveErgonomicCost(cur[u + tm].str);
							tConj += moveErgonomicCost(tcm);
							tCand.push({ str: tcm, ts: cur[u + tm].ts, isRot: false, isInspection: false });
						}
						if (tOk && tConj < tRaw) {
							matchedEnd = u + maxSpan;
							conjChunk = tCand;
						}
					}
					if (matchedEnd !== -1 && conjChunk) {
						for (var c = 0; c < conjChunk.length; c++) unflick.push(conjChunk[c]);
						changed = true;
						u = matchedEnd;
						continue;
					}
				}
				unflick.push(cur[u]);
			}
			cur = unflick;

			// Pass D: Recover simultaneous M/S slice brackets even if gyro missed the fast middle-slice core rotation
			// (e.g. OLL 11: B F' U L U' L U L2 U' L2 F B' -> S R U R' U R U2 R' U2 S'!)
			var sliced = [];
			for (var s = 0; s < cur.length; s++) {
				var matchedSliceEnd = -1;
				if (s + 4 < cur.length && !cur[s].isRot && !cur[s + 1].isRot &&
					Math.abs((cur[s + 1].ts || 0) - (cur[s].ts || 0)) <= 160) {
					var openPair = INFER_SLICE_PAIRS[cur[s].str + '|' + cur[s + 1].str];
					if (openPair) {
						var openSlice = openPair[0];
						var openRot = openPair[1];
						var invOpenRot = CC.rotMulI[0][openRot];
						var closeSlice = openSlice.length === 2 ? openSlice[0] : openSlice + "'";
						var maxLookS = Math.min(cur.length - 2, s + 16);
						for (var e = s + 3; e <= maxLookS; e++) {
							if (cur[e].isRot) break;
							if (!cur[e + 1].isRot && Math.abs((cur[e + 1].ts || 0) - (cur[e].ts || 0)) <= 160) {
								var closePair = INFER_SLICE_PAIRS[cur[e].str + '|' + cur[e + 1].str];
								if (closePair && closePair[0] === closeSlice) {
									var sCand = [];
									var sOk = true;
									var sRawCost = moveErgonomicCost(cur[s].str) + moveErgonomicCost(cur[s + 1].str) +
										moveErgonomicCost(cur[e].str) + moveErgonomicCost(cur[e + 1].str);
									var sNewCost = 1.5; // M/S open + close
									var innerImproved = false;
									for (var sm = s + 2; sm < e; sm++) {
										var scm = conjugateOuterMove(cur[sm].str, invOpenRot);
										if (!scm) { sOk = false; break; }
										var rC = moveErgonomicCost(cur[sm].str);
										var nC = moveErgonomicCost(scm);
										if (nC < rC) innerImproved = true;
										sRawCost += rC;
										sNewCost += nC;
										sCand.push({ str: scm, ts: cur[sm].ts, isRot: false, isInspection: false });
									}
									var tightSync = Math.abs((cur[s + 1].ts || 0) - (cur[s].ts || 0)) <= 130 &&
										Math.abs((cur[e + 1].ts || 0) - (cur[e].ts || 0)) <= 130;
									if (sOk && ((sRawCost - sNewCost) >= 3.5 || (tightSync && innerImproved && (sRawCost - sNewCost) >= 1.5))) {
										sliced.push({ str: openSlice, ts: cur[s + 1].ts, isRot: false, isInspection: false });
										for (var sc = 0; sc < sCand.length; sc++) sliced.push(sCand[sc]);
										sliced.push({ str: closeSlice, ts: cur[e + 1].ts, isRot: false, isInspection: false });
										matchedSliceEnd = e + 1;
										changed = true;
									}
									break;
								}
							}
						}
					}
				}
				if (matchedSliceEnd !== -1) {
					s = matchedSliceEnd;
					continue;
				}
				sliced.push(cur[s]);
			}
			cur = sliced;

			// Pass D2: Recover genuine 3..6-move wide brackets (Rw U R' U' Rw', Fw R U R' U' Fw', Rw' U' R U' R' U2 Rw)
			// Strictly requires >=3 inner moves, 100% ergonomic {U,R,L} inner moves after conjugation, and gain >= 3
			// so 1-move brackets like L D L' (Ra-perm) or L F' L' F (lefty hedge) are NEVER corrupted into fake Rw!
			var wb = [];
			for (var w = 0; w < cur.length; w++) {
				var matchedWideEnd = -1;
				if (w + 4 < cur.length && !cur[w].isRot && !cur[w].isInspection) {
					var mOpen = /^([LRBD])([']?)$/.exec(cur[w].str);
					if (mOpen) {
						var oAx = URFDLB.indexOf(mOpen[1]);
						var oPw = parsePow(mOpen[2]);
						var wAx = (oAx + 3) % 6;
						var wOpenRot = applyRotPow(WIDE_BASE_ROT[wAx], oPw);
						var invWOpenRot = CC.rotMulI[0][wOpenRot];
						var expectedCloseStr = mOpen[1] + powSuffix(4 - oPw);
						var maxLookW = Math.min(cur.length - 1, w + 7);
						for (var we = w + 4; we <= maxLookW; we++) {
							if (cur[we].isRot) break;
							if (cur[we].str === expectedCloseStr) {
								var wCand = [];
								var wOk = true;
								var awkwardInner = 0;
								var wRawCost = moveErgonomicCost(cur[w].str) + moveErgonomicCost(cur[we].str);
								var wNewCost = 1; // Rw + Rw'
								for (var wm = w + 1; wm < we; wm++) {
									var wcm = conjugateOuterMove(cur[wm].str, invWOpenRot);
									if (!wcm) { wOk = false; break; }
									var conjFace = wcm.charAt(0);
									// Genuine wide triggers keep every inner move cleanly in {U, R, L} (never D/B/F inside Rw...Rw')
									if (conjFace !== 'U' && conjFace !== 'R' && conjFace !== 'L') { wOk = false; break; }
									var rawFace = cur[wm].str.charAt(0);
									if (rawFace === 'F' || rawFace === 'B' || rawFace === 'D') awkwardInner++;
									wRawCost += moveErgonomicCost(cur[wm].str);
									wNewCost += moveErgonomicCost(wcm);
									wCand.push({ str: wcm, ts: cur[wm].ts, isRot: false, isInspection: false });
								}
								var isOpenerAwkward = (oAx === 5 || oAx === 3); // B->Fw or D->Uw
								if (wOk && (isOpenerAwkward || awkwardInner >= 2) && (wRawCost - wNewCost) >= 3) {
									wb.push({ str: wideStr(wAx, oPw), ts: cur[w].ts, isRot: false, isInspection: false });
									for (var wc = 0; wc < wCand.length; wc++) wb.push(wCand[wc]);
									wb.push({ str: wideStr(wAx, 4 - oPw), ts: cur[we].ts, isRot: false, isInspection: false });
									matchedWideEnd = we;
									changed = true;
								}
								break;
							}
						}
					}
				}
				if (matchedWideEnd !== -1) {
					w = matchedWideEnd;
					continue;
				}
				wb.push(cur[w]);
			}
			cur = wb;

			// Pass E: Strip trailing rotations after the last actual move
			while (cur.length > 0 && cur[cur.length - 1].isRot && !cur[cur.length - 1].isInspection) {
				cur.pop();
				changed = true;
			}

			if (!changed) break;
		}

		var merged = mergeDoubleMoves(cur);
		// Fold any remaining leading rotations before the 1st actual move into clean shortest // inspection orientation
		// (runs AFTER wide/slice passes so e.g. x L -> Rw is already collapsed cleanly!)
		var firstTurnIdx = 0;
		var hasLeadNonInspRot = false;
		while (firstTurnIdx < merged.length && merged[firstTurnIdx].isRot) {
			if (!merged[firstTurnIdx].isInspection) hasLeadNonInspRot = true;
			firstTurnIdx++;
		}
		if (hasLeadNonInspRot && firstTurnIdx < merged.length) {
			var leadOri = 0;
			for (var li = 0; li < firstTurnIdx; li++) {
				leadOri = CC.rotMult[rotTokenToIdx(merged[li].str)][leadOri];
			}
			var folded = [];
			if (leadOri !== 0) pushRotTokens(folded, leadOri, -1, true);
			for (var ri = firstTurnIdx; ri < merged.length; ri++) folded.push(merged[ri]);
			return folded;
		}
		return merged;
	}

	/**
	 * Merge consecutive identical-direction moves (e.g. R + R -> R2, r' + r' -> r2, M' + M' -> M2, y + y -> y2)
	 * within mergeWindowMs without cancelling genuine R R' hesitations.
	 */
	function mergeDoubleMoves(seq) {
		var out = [];
		for (var i = 0; i < seq.length; i++) {
			var cur = seq[i];
			if (out.length > 0 && !cur.isInspection && !out[out.length - 1].isInspection) {
				var prev = out[out.length - 1];
				var mPrev = /^([URFDLB]w|[URFDLBurfdlbMESxyz])(['2]?)$/.exec(prev.str);
				var mCur = /^([URFDLB]w|[URFDLBurfdlbMESxyz])(['2]?)$/.exec(cur.str);
				if (mPrev && mCur && mPrev[1] === mCur[1]) {
					var p1 = parsePow(mPrev[2]);
					var p2 = parsePow(mCur[2]);
					var dt = Math.abs((cur.ts || 0) - (prev.ts || 0));
					if (prev.isRot && cur.isRot) {
						var sumR = (p1 + p2) % 4;
						if (sumR === 0) {
							out.pop();
						} else {
							prev.str = mPrev[1] + powSuffix(sumR);
							prev.ts = cur.ts;
						}
						continue;
					}
					if (!prev.isRot && !cur.isRot && p1 === p2 && (p1 === 1 || p1 === 3) && dt <= 320) {
						prev.str = mPrev[1] + '2';
						prev.ts = cur.ts;
						continue;
					}
				}
			}
			out.push({
				str: cur.str,
				ts: cur.ts,
				isRot: !!cur.isRot,
				isInspection: !!cur.isInspection
			});
		}
		return out;
	}

	function buildGyroMovesWithYawOffset(rawTokens, gyroLog, yOffRot) {
		var CC = mathlib.CubieCube;
		var oris = gyroLog && Array.isArray(gyroLog.oris) ? gyroLog.oris : null;
		if (!oris || oris.length === 0) return null;

		function shiftOri(o) {
			return yOffRot ? CC.rotMult[yOffRot][o] : o;
		}

		var out = [];
		var curOri = shiftOri(typeof gyroLog.initOri === 'number' ? gyroLog.initOri : oris[0][0]);
		if (curOri !== 0) {
			pushRotTokens(out, curOri, -1, true);
		}

		for (var i = 0; i < rawTokens.length; i++) {
			var physIdx = parseOuterMoveIdx(rawTokens[i].move);
			if (physIdx < 0) return null;

			var pair = oris[Math.min(i, oris.length - 1)];
			var o0 = shiftOri(pair[0]);
			var o1 = shiftOri(pair[1]);

			// 1) Pre-move cube rotation (regrip)
			if (o0 !== curOri) {
				var preRot = deltaOri(curOri, o0);
				if (preRot !== 0) {
					pushRotTokens(out, preRot, rawTokens[i].ts, false);
					curOri = o0;
				}
			}

			var viewStrA = physToViewStr(physIdx, curOri);

			// 2) Slice move check:
			//    2a) Any 4-quarter-turn permutation of M2/S2 (R R L' L', R L' L' R, L' R R L', R R L L, F B' B' F, etc.) within <=280ms
			if (i + 3 < rawTokens.length && (rawTokens[i + 3].ts - rawTokens[i].ts) <= 280) {
				var pB0 = parseOuterMoveIdx(rawTokens[i + 1].move);
				var pC0 = parseOuterMoveIdx(rawTokens[i + 2].move);
				var pD0 = parseOuterMoveIdx(rawTokens[i + 3].move);
				if (pB0 >= 0 && pC0 >= 0 && pD0 >= 0) {
					var gSlice = detectFourQuarterDoubleSlice(
						viewStrA,
						physToViewStr(pB0, curOri),
						physToViewStr(pC0, curOri),
						physToViewStr(pD0, curOri)
					);
					if (gSlice) {
						var rot180g = gSlice[1];
						var endOriG = shiftOri(oris[Math.min(i + 3, oris.length - 1)][1]);
						var nextOriG = (i + 4 < rawTokens.length)
							? shiftOri(oris[Math.min(i + 4, oris.length - 1)][0]) : endOriG;
						var dEndG = deltaOri(curOri, endOriG);
						var dNextG = deltaOri(curOri, nextOriG);
						var remEndG = CC.rotMult[dEndG][rot180g];
						var remNextG = CC.rotMult[dNextG][rot180g];
						if (dEndG === rot180g || dNextG === rot180g ||
							remEndG === 1 || remEndG === 2 || remEndG === 3 ||
							remNextG === 1 || remNextG === 2 || remNextG === 3) {
							out.push({ str: gSlice[0], ts: rawTokens[i + 3].ts, isRot: false, isInspection: false });
							curOri = CC.rotMult[rot180g][curOri];
							i += 3;
							continue;
						}
					}
				}
			}
			//    2b) Opposite faces within <= 180ms (<= 135ms for E) AND gyro confirms core rotated
			//    (exact match OR compound slice + pure y/y'/y2 regrip, preventing U' D -> E' y'!).
			if (i + 1 < rawTokens.length && (rawTokens[i + 1].ts - rawTokens[i].ts) <= 180) {
				var physIdxB = parseOuterMoveIdx(rawTokens[i + 1].move);
				if (physIdxB >= 0) {
					var viewStrB = physToViewStr(physIdxB, curOri);
					var sliceHit = VIEW_SLICE_PAIRS[viewStrA + '|' + viewStrB];
					if (sliceHit && (sliceHit[0].charAt(0) !== 'E' || (rawTokens[i + 1].ts - rawTokens[i].ts) <= 135)) {
						var pairNext = oris[Math.min(i + 1, oris.length - 1)];
						var endOriPair = shiftOri(pairNext[1]);
						var coreDelta = deltaOri(curOri, endOriPair);
						var nextStartDelta = (i + 2 < rawTokens.length)
							? deltaOri(curOri, shiftOri(oris[Math.min(i + 2, oris.length - 1)][0]))
							: 0;
						var invSlH = CC.rotMulI[0][sliceHit[1]];
						var isE = sliceHit[0].charAt(0) === 'E';
						var remCore = CC.rotMult[coreDelta][invSlH];
						var remNext = nextStartDelta ? CC.rotMult[nextStartDelta][invSlH] : 0;
						var compoundOk = !isE && ((remCore === 1 || remCore === 2 || remCore === 3) || (nextStartDelta && (remNext === 1 || remNext === 2 || remNext === 3)));
						if (coreDelta === sliceHit[1] || nextStartDelta === sliceHit[1] || compoundOk) {
							out.push({ str: sliceHit[0], ts: rawTokens[i + 1].ts, isRot: false, isInspection: false });
							curOri = CC.rotMult[sliceHit[1]][curOri];
							i++;
							continue;
						}
						// Fast M2 / S2 double-slice check: two identical M/S pairs within <=280ms
						// where gyro jumped straight to 180° (rot^2) skipping the intermediate 90°!
						if ((sliceHit[0].charAt(0) === 'M' || sliceHit[0].charAt(0) === 'S') &&
							i + 3 < rawTokens.length &&
							(rawTokens[i + 3].ts - rawTokens[i].ts) <= 280 &&
							(rawTokens[i + 3].ts - rawTokens[i + 2].ts) <= 135) {
							var pC = parseOuterMoveIdx(rawTokens[i + 2].move);
							var pD = parseOuterMoveIdx(rawTokens[i + 3].move);
							if (pC >= 0 && pD >= 0) {
								var vC = physToViewStr(pC, curOri);
								var vD = physToViewStr(pD, curOri);
								var sliceHit2 = VIEW_SLICE_PAIRS[vC + '|' + vD];
								if (sliceHit2 && sliceHit2[0] === sliceHit[0]) {
									var rot180 = CC.rotMult[sliceHit[1]][sliceHit[1]];
									var endOri2 = shiftOri(oris[Math.min(i + 3, oris.length - 1)][1]);
									var nextOri2 = (i + 4 < rawTokens.length)
										? shiftOri(oris[Math.min(i + 4, oris.length - 1)][0]) : endOri2;
									if (deltaOri(curOri, endOri2) === rot180 || deltaOri(curOri, nextOri2) === rot180) {
										out.push({ str: sliceHit[0].charAt(0) + '2', ts: rawTokens[i + 3].ts, isRot: false, isInspection: false });
										curOri = CC.rotMult[rot180][curOri];
										i += 3;
										continue;
									}
								}
							}
						}
					}
				}
			}

			// 3) Wide move check (exact core rotation matching r/l/u/f; NEVER auto-fake d from U+y' or b from F+z')
			var invOri = CC.rotMulI[0][curOri];
			var mView = CC.rotMulM[invOri][physIdx];
			var viewAxis = ~~(mView / 3);
			var pow = (mView % 3) + 1;
			var dRot = deltaOri(curOri, o1);
			var wideAxis = (viewAxis + 3) % 6;
			var expectedWideRot = applyRotPow(WIDE_BASE_ROT[wideAxis], pow);

			// Only emit natural wide moves: L->Rw, R->Lw, D->Uw, B->Fw (viewAxis 4, 1, 3, 5)
			if ((viewAxis === 4 || viewAxis === 1 || viewAxis === 3 || viewAxis === 5) &&
				dRot !== 0 && dRot === expectedWideRot) {
				out.push({
					str: wideStr(wideAxis, pow),
					ts: rawTokens[i].ts,
					isRot: false,
					isInspection: false
				});
				curOri = o1;
				continue;
			}

			// 4) Regular outer move
			out.push({ str: viewStrA, ts: rawTokens[i].ts, isRot: false, isInspection: false });
		}

		return optimizeReconRotations(mergeDoubleMoves(out));
	}

	function scoreReconErgonomics(seq) {
		var cost = 0;
		for (var i = 0; i < seq.length; i++) {
			if (seq[i].isInspection) continue;
			if (seq[i].isRot) cost += 1.5;
			else cost += moveErgonomicCost(seq[i].str);
		}
		return cost;
	}

	/**
	 * Mode A: Build CubeDB move sequence from exact recorded GAN Gyro orientations.
	 * Automatically tests 4 global yaw headings (0, y, y', y2) to correct 90° IMU yaw drift
	 * before/between solves (e.g. turning drifted B' U2 B2 U B2 U B back into R' U2 R2 U R2 U R),
	 * while keeping calibrated heading (0) whenever B-move cost is already low.
	 */
	function buildGyroMoves(rawTokens, gyroLog) {
		var yOffsets = [0, 3, 1, 2]; // "", y, y', y2
		var best = null;
		var bestScore = Infinity;
		for (var i = 0; i < yOffsets.length; i++) {
			var cand = buildGyroMovesWithYawOffset(rawTokens, gyroLog, yOffsets[i]);
			if (!cand) continue;
			// Prefer calibrated heading (0) unless a yaw offset yields a substantial ergonomic improvement
			var sc = scoreReconErgonomics(cand) + (i === 0 ? -4.5 : 0);
			if (sc < bestScore) {
				bestScore = sc;
				best = cand;
			}
		}
		return best;
	}

	var _f2lT1 = null;
	var _f2lT2 = null;

	function isDF2LSolvedCubie(c) {
		return c.ea[4] === 8 && c.ea[5] === 10 && c.ea[6] === 12 && c.ea[7] === 14 &&
			c.ca[4] === 4 && c.ca[5] === 5 && c.ca[6] === 6 && c.ca[7] === 7 &&
			c.ea[8] === 16 && c.ea[9] === 18 && c.ea[10] === 20 && c.ea[11] === 22;
	}

	function findUniqueF2LBaseFace(cc) {
		var CC = mathlib.CubieCube;
		if (!_f2lT1) { _f2lT1 = new CC(); _f2lT2 = new CC(); }
		var found = -1;
		for (var f = 0; f < 6; f++) {
			var rot = CROSS_FACE_TO_BASE_ORI[f];
			var curC = cc;
			if (rot !== 0) {
				CC.CubeMult(CC.rotCube[rot], cc, _f2lT1);
				CC.CubeMult(_f2lT1, CC.rotCube[CC.rotMulI[0][rot]], _f2lT2);
				curC = _f2lT2;
			}
			if (isDF2LSolvedCubie(curC)) {
				if (found !== -1) return -1; // More than 1 face has F2L solved (cube solved)
				found = f;
			}
		}
		return found;
	}

	/**
	 * Find which physical face (0..5: U,R,F,D,L,B) is the true CFOP Cross base face (CN 6-face).
	 * Prefers the unique F2L base face across the solve (ignoring accidental 1-move penultimate face),
	 * falling back to solved Cross face for Cross-only (Cross CN) solves.
	 */
	function detectSolvedCrossFace(scrambleStr, rawTokens) {
		var CC = mathlib.CubieCube;
		var cc = new CC();
		cc.ori = 0;
		var scrParts = String(scrambleStr || '').trim().split(/\s+/);
		for (var s = 0; s < scrParts.length; s++) {
			if (scrParts[s]) cc.selfMoveStr(toCubieMoveStr(scrParts[s]), false);
		}
		var crossCheck = CSTPP.crossPractice && CSTPP.crossPractice.findSolvedCrossColor;

		var f2lCounts = [0, 0, 0, 0, 0, 0];
		var initF2L = findUniqueF2LBaseFace(cc);
		if (initF2L !== -1) f2lCounts[initF2L] += 3;
		var crossFace = null;

		for (var i = 0; i < rawTokens.length; i++) {
			cc.selfMoveStr(toCubieMoveStr(rawTokens[i].move), false);
			if (i < rawTokens.length - 2) {
				var uf = findUniqueF2LBaseFace(cc);
				if (uf !== -1) f2lCounts[uf]++;
			}
			if (crossFace === null && crossCheck) {
				var fl = cc.toFaceCube();
				var c = crossCheck(fl);
				if (c && i <= Math.max(14, Math.floor(rawTokens.length * 0.45))) {
					crossFace = URFDLB.indexOf(c);
				}
			}
		}
		var bestF2L = -1, bestF2LCnt = 0;
		for (var f = 0; f < 6; f++) {
			if (f2lCounts[f] > bestF2LCnt) { bestF2LCnt = f2lCounts[f]; bestF2L = f; }
		}
		if (bestF2L !== -1) return bestF2L;
		var endF2L = findUniqueF2LBaseFace(cc);
		if (endF2L !== -1) return endF2L;
		if (crossFace !== null) return crossFace;
		if (crossCheck) {
			var endC = crossCheck(cc.toFaceCube());
			if (endC) return URFDLB.indexOf(endC);
		}
		return 3; // default D (Yellow)
	}

	// Base inspection orientation placing physical face (U=0,R=1,F=2,D=3,L=4,B=5) onto D (bottom)
	var CROSS_FACE_TO_BASE_ORI = [4, 17, 11, 0, 23, 15]; // U->z2, R->z, F->x', D->"", L->z', B->x

	function scorePhysWindow(physList, start, end, ori) {
		var CC = mathlib.CubieCube;
		var inv = CC.rotMulI[0][ori];
		var cost = 0;
		for (var k = start; k < end; k++) {
			var mv = CC.rotMulM[inv][physList[k]];
			var ch = URFDLB.charAt(~~(mv / 3));
			cost += FACE_COST[ch] || 0;
		}
		return cost;
	}

	var STM_LAYER_AXIS = {
		U: 0, D: 0, E: 0, u: 0, d: 0, Uw: 0, Dw: 0,
		R: 1, L: 1, M: 1, r: 1, l: 1, Rw: 1, Lw: 1,
		F: 2, B: 2, S: 2, f: 2, b: 2, Fw: 2, Bw: 2
	};
	var STM_ROT_AXIS = { y: 0, x: 1, z: 2 };

	function getMoveLayerKey(s) {
		if (!s) return '';
		if (s.length >= 2 && s.charAt(1) === 'w') return s.slice(0, 2);
		var c0 = s.charAt(0);
		if (LOWER_URFDLB.indexOf(c0) >= 0) return c0.toUpperCase() + 'w';
		return c0;
	}

	/**
	 * Canonical Slice Turn Metric (STM) counter:
	 * - Merges consecutive turns of the same layer regardless of pause duration (e.g. slow U ... U -> U2 = 1 STM)
	 * - Cancels hesitations / self-undo turns (e.g. R R' -> 0 STM, U2 U2 -> 0 STM, U D' U -> U2 D' = 2 STM)
	 * - Preserves axis across same-axis rotations (U y U -> 1 STM), isolates across perpendicular rotations (U x U -> 2 STM)
	 * - Keeps R and Rw as distinct layers on axis 1 (so R Rw' stays 2 STM, while Rw Rw' -> 0 STM!)
	 * - Keeps ETM untouched elsewhere so ETM still counts every physical turn, hesitation, and regrip.
	 */
	function countCanonicalStm(seq) {
		if (!seq || !seq.length) return 0;
		var stack = []; // entries: { axis: 0|1|2|-1, layers: { [layer]: pow 1..3 }, count: n }
		for (var i = 0; i < seq.length; i++) {
			var item = seq[i];
			var mv = item && item.move ? item.move : item;
			if (!mv || mv.isInspection) continue;
			var s = mv.str || '';
			if (!s) continue;
			if (mv.isRot) {
				var rAx = STM_ROT_AXIS[s.charAt(0)];
				if (rAx !== undefined && stack.length > 0) {
					var topR = stack[stack.length - 1];
					if (topR.axis !== -1 && topR.axis !== rAx) {
						stack.push({ axis: -1, layers: null, count: 0 });
					}
				}
				continue;
			}
			var ch = getMoveLayerKey(s);
			var ax = STM_LAYER_AXIS[ch];
			var sufIdx = (s.length >= 2 && s.charAt(1) === 'w') ? 2 : 1;
			var pow = parsePow(s.slice(sufIdx));
			if (ax === undefined) {
				stack.push({ axis: -1, layers: null, count: 1 });
				continue;
			}
			var top = stack.length > 0 ? stack[stack.length - 1] : null;
			if (!top || top.axis !== ax) {
				var layersObj = {};
				layersObj[ch] = pow;
				stack.push({ axis: ax, layers: layersObj, count: 1 });
			} else {
				var prevPow = top.layers[ch] || 0;
				var nextPow = (prevPow + pow) % 4;
				if (nextPow === 0) {
					if (prevPow !== 0) {
						delete top.layers[ch];
						top.count--;
					}
					if (top.count <= 0) stack.pop();
				} else {
					if (prevPow === 0) top.count++;
					top.layers[ch] = nextPow;
				}
			}
		}
		var total = 0;
		for (var k = 0; k < stack.length; k++) total += stack[k].count;
		return total;
	}

	/**
	 * Lookahead validator for non-gyro slice inference:
	 * Prevents fast separate opposite-face moves (e.g. cross/F2L R L' or R2 L2) from falsely
	 * turning into M'/M2 and corrupting subsequent moves, while accurately accepting true
	 * M/M'/M2/S/S'/S2 triggers (e.g. OLL 28, H-perm, Z-perm, S-slice OLLs, ending M').
	 */
	function shouldAcceptInferredSlice(physList, rawTokens, curIdx, endIdx, sliceRot, curOri, isDouble) {
		var CC = mathlib.CubieCube;
		var nextStart = endIdx + 1;
		var rem = rawTokens.length - nextStart;
		var nextOri = CC.rotMult[sliceRot][curOri];

		// End of solve: accept M2/S2 or synchronous <=95ms finishing slice (e.g. MU U-perm)
		if (rem <= 0) {
			return isDouble || (rawTokens[endIdx].ts - rawTokens[curIdx].ts) <= 95;
		}

		// 1) Look for a paired closing / follow-up slice on the same axis within 1..5 moves
		var maxPairSearch = Math.min(rawTokens.length - 2, nextStart + 5);
		for (var j = nextStart; j <= maxPairSearch; j++) {
			// Grouped 4-move double slice follow-up (e.g. M2 U M2)
			if (j + 3 < rawTokens.length && (rawTokens[j + 3].ts - rawTokens[j].ts) <= 240 &&
				physList[j + 1] === physList[j] && physList[j + 2] === physList[j + 3]) {
				var fA = physToViewStr(physList[j], nextOri);
				var fC = physToViewStr(physList[j + 2], nextOri);
				var fAxA = fA.charAt(0), fAxC = fC.charAt(0);
				var sameDoubleAxis = (fAxA === 'R' && fAxC === 'L') || (fAxA === 'L' && fAxC === 'R') ||
					(fAxA === 'F' && fAxC === 'B') || (fAxA === 'B' && fAxC === 'F');
				if (sameDoubleAxis) {
					if (j === nextStart) return true;
					var inCurD = scorePhysWindow(physList, nextStart, j, curOri);
					var inNextD = scorePhysWindow(physList, nextStart, j, nextOri);
					if (inNextD <= inCurD + 0.5) return true;
					// Allow MU-style 1..2 move U/D bridge between consecutive M2 triggers
					if (isDouble && (j - nextStart) <= 2) {
						var allUD = true;
						for (var u = nextStart; u < j; u++) {
							var chU = physToViewStr(physList[u], nextOri).charAt(0);
							if (chU !== 'U' && chU !== 'D') { allUD = false; break; }
						}
						if (allUD) return true;
					}
				}
			}
			// 2-move slice pair follow-up (e.g. M' U M, M' M', S R' U' R S')
			if ((rawTokens[j + 1].ts - rawTokens[j].ts) <= 125) {
				var pA = physToViewStr(physList[j], nextOri);
				var pB = physToViewStr(physList[j + 1], nextOri);
				var nextSlice = INFER_SLICE_PAIRS[pA + '|' + pB];
				if (nextSlice) {
					if (j === nextStart) {
						// Consecutive pair (e.g. M' + M' -> M2): check moves after both pairs
						var after2 = j + 2;
						if (after2 >= rawTokens.length) return true;
						var oriAfter2 = CC.rotMult[nextSlice[1]][nextOri];
						var end2 = Math.min(rawTokens.length, after2 + 6);
						if (scorePhysWindow(physList, after2, end2, oriAfter2) <= scorePhysWindow(physList, after2, end2, curOri) + 0.5) {
							return true;
						}
					} else {
						var inCur = scorePhysWindow(physList, nextStart, j, curOri);
						var inNext = scorePhysWindow(physList, nextStart, j, nextOri);
						if (inNext <= inCur + 0.5) return true;
					}
				}
			}
		}

		// 2) General ergonomic lookahead over next 6 moves: a real slice rotated the core so
		//    subsequent moves stay ergonomic (U/R/F) in nextOri rather than becoming B/D.
		var lookEnd = Math.min(rawTokens.length, nextStart + 6);
		var curCost = scorePhysWindow(physList, nextStart, lookEnd, curOri);
		var nextCost = scorePhysWindow(physList, nextStart, lookEnd, nextOri);
		if (nextCost <= curCost + 0.5) return true;

		// Single trailing move after M2/S2 at the very end (e.g. M2 U AUF)
		if (isDouble && rem === 1) return true;

		return false;
	}

	/**
	 * Mode B: Ergonomic non-gyro reconstruction (CN Cross -> D, Slices M/E/S, Wide-Move brackets
	 * like r U R' U' r' / f R U R' U' f', and ergonomic y/y' regrips).
	 */
	function buildInferredMoves(scrambleStr, rawTokens) {
		var CC = mathlib.CubieCube;
		var physList = [];
		for (var p = 0; p < rawTokens.length; p++) {
			var idx = parseOuterMoveIdx(rawTokens[p].move);
			if (idx < 0) return null; // Already contains non-outer moves (e.g. VCube) -> preserve directly
			physList.push(idx);
		}

		// 1) Pick inspection orientation putting Cross on D + best y-rotation for opening moves
		var crossFace = detectSolvedCrossFace(scrambleStr, rawTokens);
		var baseOri = CROSS_FACE_TO_BASE_ORI[crossFace] || 0;
		var yCandidates = [0, 3, 1, 2]; // "", y, y', y2
		var bestOri = baseOri;
		var bestScore = Infinity;
		var sampleEnd = Math.min(physList.length, 24);
		for (var yc = 0; yc < yCandidates.length; yc++) {
			var candOri = CC.rotMult[yCandidates[yc]][baseOri];
			var sc = scorePhysWindow(physList, 0, sampleEnd, candOri) + (yc === 0 ? 0 : 0.4);
			if (sc < bestScore) { bestScore = sc; bestOri = candOri; }
		}

		var out = [];
		var curOri = bestOri;
		if (curOri !== 0) {
			pushRotTokens(out, curOri, -1, true);
		}

		// Track active inferred wide-bracket closing targets: [{ closeIdx, wideAxis, closePow }]
		var pendingWideClose = null;

		for (var i = 0; i < rawTokens.length; i++) {
			var physIdx = physList[i];
			var viewStrA = physToViewStr(physIdx, curOri);

			// 2) Pending wide-bracket close (e.g. closing Rw' of Rw U R' U' Rw')
			if (pendingWideClose && i === pendingWideClose.closeIdx) {
				var invO = CC.rotMulI[0][curOri];
				var mvC = CC.rotMulM[invO][physIdx];
				var vAxisC = ~~(mvC / 3);
				var vPowC = (mvC % 3) + 1;
				var wAxisC = (vAxisC + 3) % 6;
				out.push({
					str: wideStr(wAxisC, vPowC),
					ts: rawTokens[i].ts,
					isRot: false,
					isInspection: false
				});
				var closeRot = applyRotPow(WIDE_BASE_ROT[wAxisC], vPowC);
				curOri = CC.rotMult[closeRot][curOri];
				pendingWideClose = null;
				continue;
			}

			// 3a) Any 4-quarter-turn permutation of M2/S2 (R R L' L', R L' L' R, L' R R L', R R L L, F B' B' F, etc.) within <=240ms
			if (!pendingWideClose && i + 3 < rawTokens.length && (rawTokens[i + 3].ts - rawTokens[i].ts) <= 240) {
				var gInfSlice = detectFourQuarterDoubleSlice(
					viewStrA,
					physToViewStr(physList[i + 1], curOri),
					physToViewStr(physList[i + 2], curOri),
					physToViewStr(physList[i + 3], curOri)
				);
				if (gInfSlice) {
					var rot180Inf = gInfSlice[1];
					if (shouldAcceptInferredSlice(physList, rawTokens, i, i + 3, rot180Inf, curOri, true)) {
						out.push({ str: gInfSlice[0], ts: rawTokens[i + 3].ts, isRot: false, isInspection: false });
						curOri = CC.rotMult[rot180Inf][curOri];
						i += 3;
						continue;
					}
				}
			}

			// 3b) Slice pair detection (<= 115ms opposite faces with lookahead validation; excludes E/E'!)
			if (!pendingWideClose && i + 1 < rawTokens.length && (rawTokens[i + 1].ts - rawTokens[i].ts) <= 115) {
				var viewStrB = physToViewStr(physList[i + 1], curOri);
				var sliceHit = INFER_SLICE_PAIRS[viewStrA + '|' + viewStrB];
				if (sliceHit && shouldAcceptInferredSlice(physList, rawTokens, i, i + 1, sliceHit[1], curOri, false)) {
					out.push({ str: sliceHit[0], ts: rawTokens[i + 1].ts, isRot: false, isInspection: false });
					curOri = CC.rotMult[sliceHit[1]][curOri];
					i++;
					continue;
				}
			}

			// 4) Genuine 3..6-move Wide-Move bracket detection (Rw...Rw', Lw...Lw', Fw...Fw', Uw...Uw')
			//    Checked BEFORE y/y'/y2 so genuine Fw R U R' U' Fw' never gets split into y2 F U R U' R' F' y2!
			//    Requires >=3 inner moves, 100% {U,R,L} conjugated inner moves, and gain >= 3
			//    (NEVER corrupts 1-move hedges like L F' L' F or Ra-perm L D L' into fake Rw!)
			if (!pendingWideClose && i + 4 < rawTokens.length) {
				var invCur = CC.rotMulI[0][curOri];
				var mvCur = CC.rotMulM[invCur][physIdx];
				var vAx = ~~(mvCur / 3);
				var vPw = (mvCur % 3) + 1;
				// Candidate wide-openers: L->Rw, R->Lw, B->Fw, D->Uw (90° turns only)
				if ((vAx === 4 || vAx === 1 || vAx === 5 || vAx === 3) && (vPw === 1 || vPw === 3)) {
					var wAx = (vAx + 3) % 6;
					var openRot = applyRotPow(WIDE_BASE_ROT[wAx], vPw);
					var wideOri = CC.rotMult[openRot][curOri];
					var invPhysClose = (~~(physIdx / 3)) * 3 + ((4 - ((physIdx % 3) + 1)) - 1);
					var maxLook = Math.min(rawTokens.length - 1, i + 7);
					var chosenClose = -1;
					var bestGain = 2.99;

					for (var j = i + 4; j <= maxLook; j++) {
						if (physList[j] === invPhysClose) {
							var allCleanInner = true;
							var awkCnt = 0;
							for (var wi = i + 1; wi < j; wi++) {
								var wFace = physToViewStr(physList[wi], wideOri).charAt(0);
								if (wFace !== 'U' && wFace !== 'R' && wFace !== 'L') { allCleanInner = false; break; }
								var rFace = physToViewStr(physList[wi], curOri).charAt(0);
								if (rFace === 'F' || rFace === 'B' || rFace === 'D') awkCnt++;
							}
							if (allCleanInner && ((vAx === 5 || vAx === 3) || awkCnt >= 2)) {
								var rawCost = scorePhysWindow(physList, i + 1, j, curOri) + (FACE_COST[URFDLB.charAt(vAx)] * 2);
								var wideCost = scorePhysWindow(physList, i + 1, j, wideOri) + 1;
								var gain = rawCost - wideCost;
								if (gain > bestGain) {
									bestGain = gain;
									chosenClose = j;
								}
							}
							break;
						}
					}
					if (chosenClose !== -1) {
						out.push({
							str: wideStr(wAx, vPw),
							ts: rawTokens[i].ts,
							isRot: false,
							isInspection: false
						});
						curOri = wideOri;
						pendingWideClose = { closeIdx: chosenClose };
						continue;
					}
				}
			}

			// 5) Ergonomic y / y' / y2 rotation detection
			//    Catches B-heavy clusters, sustained L/B-heavy LL algorithms (e.g. y2 OLL 52 / y2 Ra-perm),
			//    AND sustained F-heavy F2L pairs (e.g. y' R U R' U' R U R' with yGain >= 5, protecting F R U R' U' F' / sledge).
			var vFaceY = viewStrA.charAt(0);
			if (!pendingWideClose && (vFaceY === 'B' || vFaceY === 'L' || vFaceY === 'F') && i + 2 < rawTokens.length) {
				var isBMove = vFaceY === 'B';
				var isFMove = vFaceY === 'F';
				var winEnd = Math.min(rawTokens.length, i + (isBMove ? 8 : (isFMove ? 10 : 12)));
				var curWinCost = scorePhysWindow(physList, i, winEnd, curOri);
				var bestY = 0;
				var bestYGain = 0;
				var yList = [3, 1, 2]; // y, y', y2
				for (var yi = 0; yi < yList.length; yi++) {
					var yCand = yList[yi];
					var testOri = CC.rotMult[yCand][curOri];
					var testCost = scorePhysWindow(physList, i, winEnd, testOri);
					var minNeeded = isFMove
						? (yCand === 2 ? 7 : 5)
						: (yCand === 2 ? (isBMove ? 6 : 6.5) : (isBMove ? 5 : 6.5));
					var yGain = curWinCost - testCost;
					if (yGain >= minNeeded && yGain > bestYGain) {
						bestYGain = yGain;
						bestY = yCand;
					}
				}
				if (bestY !== 0) {
					pushRotTokens(out, bestY, rawTokens[i].ts, false);
					curOri = CC.rotMult[bestY][curOri];
					viewStrA = physToViewStr(physIdx, curOri);
				}
			}

			out.push({ str: viewStrA, ts: rawTokens[i].ts, isRot: false, isInspection: false });
		}

		return optimizeReconRotations(mergeDoubleMoves(out));
	}

	/**
	 * Mode C: Preserve solve that already contains rotations / wide / slice moves (e.g. Virtual Cube).
	 */
	function buildPreservedMoves(rawTokens) {
		var out = [];
		var seenNonRot = false;
		for (var i = 0; i < rawTokens.length; i++) {
			var str = rawTokens[i].move;
			var isRot = isRotationMove(str);
			if (!isRot) seenNonRot = true;
			out.push({
				str: str,
				ts: rawTokens[i].ts,
				isRot: isRot,
				isInspection: isRot && !seenNonRot && rawTokens[i].ts <= 0
			});
		}
		return mergeDoubleMoves(out);
	}

	/**
	 * Verify mathematical state equivalence: scramble + reconstructedMoves == scramble + rawMoves (modulo ori).
	 */
	function verifyEquivalence(scrambleStr, rawTokens, reconMoves) {
		var CC = mathlib.CubieCube;
		function evalSeq(list, isRaw) {
			var c = new CC();
			c.ori = 0;
			var sp = String(scrambleStr || '').trim().split(/\s+/);
			for (var s = 0; s < sp.length; s++) {
				if (sp[s]) c.selfMoveStr(toCubieMoveStr(sp[s]), false);
			}
			for (var i = 0; i < list.length; i++) {
				var tok = toCubieMoveStr(isRaw ? list[i].move : list[i].str);
				c.selfMoveStr(tok, false);
			}
			return c;
		}
		var cRaw = evalSeq(rawTokens, true);
		var cRec = evalSeq(reconMoves, false);
		return cRaw.isEqual(cRec);
	}

	// --- CMLL (42 Roux cases + O-AUF skip) identifier built on csTimer's scramble_333.getCOLLImage('G', i) ---
	var _cmllInitDone = false;
	var _cmllCubeRots = null;
	var _cmllBaseMask = null;
	var _cmllPatterns = null;

	function toFaceletEqus(patternStr) {
		var col2equ = {};
		for (var i = 0; i < patternStr.length; i++) {
			var ch = patternStr.charAt(i);
			if (ch === '-') continue;
			if (!col2equ[ch]) col2equ[ch] = [];
			col2equ[ch].push(i);
		}
		var equs = [];
		for (var k in col2equ) {
			if (Object.prototype.hasOwnProperty.call(col2equ, k) && col2equ[k].length > 1) {
				equs.push(col2equ[k]);
			}
		}
		return equs;
	}

	function checkFaceletMask(facelet, rotPerm, equs) {
		for (var i = 0; i < equs.length; i++) {
			var equ = equs[i];
			var c0 = facelet.charCodeAt(rotPerm[equ[0]]);
			for (var j = 1; j < equ.length; j++) {
				if (facelet.charCodeAt(rotPerm[equ[j]]) !== c0) return false;
			}
		}
		return true;
	}

	function ensureCmllTables() {
		if (_cmllInitDone) return !!(_cmllCubeRots && _cmllPatterns && _cmllPatterns.length);
		_cmllInitDone = true;
		if (typeof mathlib === 'undefined' || !mathlib.CubieCube || !mathlib.circle ||
			typeof scramble_333 === 'undefined' || typeof scramble_333.getCOLLImage !== 'function') {
			return false;
		}
		function faceletRot(arr, rot) {
			var out = new Array(54);
			for (var i = 0; i < 54; i++) out[rot[i]] = arr[i];
			return out;
		}
		var CC = mathlib.CubieCube;
		var rotY = CC.rotCube[3].toPerm(); mathlib.circle(rotY, 13, 49, 40, 22);
		var rotX = CC.rotCube[15].toPerm(); mathlib.circle(rotX, 4, 22, 31, 49);
		var rotZ = CC.rotCube[17].toPerm(); mathlib.circle(rotZ, 4, 40, 31, 13);
		_cmllCubeRots = new Array(24);
		var cur = new Array(54);
		for (var idx = 0; idx < 54; idx++) cur[idx] = idx;
		for (var a = 0; a < 24; a++) {
			_cmllCubeRots[a] = cur.slice();
			cur = faceletRot(cur, (a & 1) ? rotX : rotZ);
			if (a % 6 === 5) { cur = faceletRot(cur, rotZ); cur = faceletRot(cur, rotZ); }
			if (a % 12 === 11) { cur = faceletRot(cur, rotY); cur = faceletRot(cur, rotY); }
		}
		// roux2Mask: FB + SB solved; U-layer edges & M-slice edges ignored
		_cmllBaseMask = toFaceletEqus('------------RRRRRR---F-FF-FD-DD-DD-D---LLLLLL---B-BB-B');
		var CMLL_PATTERN = '0-2---6-8c-eRRRRRR9-bF-FF-FD-DD-DD-Di-kLLLLLLf-hB-BB-B';
		_cmllPatterns = [];
		for (var c = 0; c < 43; c++) {
			var info = null;
			try { info = scramble_333.getCOLLImage('G', c); } catch (e) { break; }
			if (!info || !info[0]) break;
			var param = info[0].replace(/G/g, '-');
			var mapped = CMLL_PATTERN.replace(/[0-9a-z]/g, function (v) {
				var ch = param.charAt(parseInt(v, 36));
				return ch ? ch.toLowerCase() : '-';
			});
			_cmllPatterns.push(toFaceletEqus(mapped));
		}
		return _cmllPatterns.length > 0;
	}

	function identCMLL(facelet) {
		if (!facelet || facelet.length !== 54 || !ensureCmllTables()) return -1;
		var chk = [];
		for (var a = 0; a < 24; a++) {
			if (checkFaceletMask(facelet, _cmllCubeRots[a], _cmllBaseMask)) chk.push(a);
		}
		if (!chk.length) return -1;
		for (var i = 0; i < _cmllPatterns.length; i++) {
			for (var j = 0; j < chk.length; j++) {
				if (checkFaceletMask(facelet, _cmllCubeRots[chk[j]], _cmllPatterns[i])) return i;
			}
		}
		return -1;
	}

	/**
	 * Identify exact LL case (OLL, PLL, CMLL, COLL, ZBLL) from a CubieCube state.
	 * Returns { set, id, name, label, isSkip } or null.
	 */
	function identifyLLCaseFull(stepName, cc) {
		try {
			var fl = cc.toFaceCube();
			if (stepName === 'OLL') {
				var oid = cubeutil.identStep('OLL', fl);
				if (oid === 0) return { set: 'OLL', id: 0, name: 'OLL Skip', label: 'OLL Skip', isSkip: true };
				if (oid > 0 && oid <= 57) return { set: 'OLL', id: oid, name: 'OLL ' + oid, label: 'OLL ' + oid, isSkip: false };
				return null;
			}
			if (stepName === 'PLL') {
				var pid = cubeutil.identStep('PLL', fl);
				if (pid === 21) return { set: 'PLL', id: 21, name: 'PLL Skip', label: 'PLL Skip', isSkip: true };
				if (pid >= 0 && pid < 21 && typeof scramble_333 !== 'undefined' && scramble_333.getPLLImage) {
					var pImg = scramble_333.getPLLImage(pid);
					var pName = (pImg && pImg[2]) ? String(pImg[2]) : ('PLL ' + pid);
					return { set: 'PLL', id: pid, name: pName, label: 'PLL (' + pName + ')', isSkip: false };
				}
				return null;
			}
			if (stepName === 'CMLL') {
				var cid = identCMLL(fl);
				if (cid === 42) return { set: 'CMLL', id: 42, name: 'CMLL Skip', label: 'CMLL Skip', isSkip: true };
				if (cid >= 0 && cid < 42 && typeof scramble_333 !== 'undefined' && scramble_333.getCOLLImage) {
					var cImg = scramble_333.getCOLLImage('G', cid);
					var cName = (cImg && cImg[2]) ? String(cImg[2]) : ('CMLL ' + cid);
					return { set: 'CMLL', id: cid, name: cName, label: 'CMLL (' + cName + ')', isSkip: false };
				}
				return null;
			}
			if (stepName === 'COLL') {
				var coid = cubeutil.identStep('COLL', fl);
				if (coid === 42) return { set: 'COLL', id: 42, name: 'COLL Skip', label: 'COLL Skip', isSkip: true };
				if (coid >= 0 && coid < 42 && typeof scramble_333 !== 'undefined' && scramble_333.getCOLLImage) {
					var coImg = scramble_333.getCOLLImage('D', coid);
					var coName = (coImg && coImg[2]) ? String(coImg[2]) : ('COLL ' + coid);
					return { set: 'COLL', id: coid, name: coName, label: 'COLL (' + coName + ')', isSkip: false };
				}
				return null;
			}
			if (stepName === 'ZBLL') {
				var zid = cubeutil.identStep('ZBLL', fl);
				if (zid >= 0 && zid < 493 && typeof scramble_333 !== 'undefined' && scramble_333.getZBLLImage) {
					var zImg = scramble_333.getZBLLImage(zid);
					var zName = (zImg && zImg[2]) ? String(zImg[2]) : ('ZBLL ' + zid);
					return { set: 'ZBLL', id: zid, name: zName, label: 'ZBLL (' + zName + ')', isSkip: false };
				}
				return null;
			}
		} catch (e) {}
		return null;
	}

	// --- Optimal Advisors for all 4 methods: Cross, X-Cross, Roux FB, ZZ EOLine & ZZ EOCross ---
	var optCrossCache = {};
	var optCrossCacheSize = 0;
	var optXCrossCache = {};
	var optZZCache = {};
	var optRouxCache = {};
	var URFDLB_TO_CROSS_IDX = [1, 3, 4, 0, 2, 5]; // URFDLB (U=0,R=1,F=2,D=3,L=4,B=5) -> cross.js (D=0,U=1,L=2,R=3,F=4,B=5)
	var CROSS_MOVE_IDX = ['FRUBLD', 'FLDBRU', 'FDRBUL', 'FULBDR', 'URBDLF', 'DRFULB'];
	var CROSS_ROT_PREFIX = ['', 'z2', "z'", 'z', "x'", 'x'];
	var CROSS_FACE_NAMES_EN = ['Yellow (D)', 'White (U)', 'Orange (L)', 'Red (R)', 'Green (F)', 'Blue (B)'];
	var CROSS_FACE_NAMES_RU = ['Жёлтый (D)', 'Белый (U)', 'Оранжевый (L)', 'Красный (R)', 'Зелёный (F)', 'Синий (B)'];

	function scoreAdvisorMoves(toks) {
		if (CSTPP && CSTPP.ergonomics && typeof CSTPP.ergonomics.scoreMoveSequence === 'function') {
			return CSTPP.ergonomics.scoreMoveSequence(toks, 'solve').score;
		}
		return toks ? toks.length : 0;
	}

	function mapSearcherSolTokens(sol, faceChars) {
		var out = [];
		for (var i = 0; i < sol.length; i++) {
			var suf = " 2'".charAt(sol[i][1]);
			out.push(faceChars.charAt(sol[i][0]) + (suf === ' ' ? '' : suf));
		}
		return out;
	}

	// Exact face conjugation maps verified on CubieCube: rot + conj(rot, m) === m + rot
	var ADVISOR_CONJ_MAP = {
		"y":  { U: 'U', D: 'D', R: 'F', F: 'L', L: 'B', B: 'R' },
		"y'": { U: 'U', D: 'D', R: 'B', B: 'L', L: 'F', F: 'R' },
		"y2": { U: 'U', D: 'D', R: 'L', L: 'R', F: 'B', B: 'F' },
		"x":  { R: 'R', L: 'L', F: 'U', U: 'B', B: 'D', D: 'F' },
		"x'": { R: 'R', L: 'L', U: 'F', F: 'D', D: 'B', B: 'U' },
		"x2": { R: 'R', L: 'L', U: 'D', D: 'U', F: 'B', B: 'F' }
	};
	var ADVISOR_ROT_WIDE_COLLAPSE = {
		'x|L': 'Rw', "x'|L'": "Rw'", 'x2|L2': 'Rw2',
		'y|D': 'Uw', "y'|D'": "Uw'", 'y2|D2': 'Uw2',
		'z|B': 'Fw', "z'|B'": "Fw'", 'z2|B2': 'Fw2'
	};
	// Exact cancellation when leading rot + opposite wide cancel the rotation (e.g. x' Rw === L, y' Uw === D)
	var ADVISOR_ROT_WIDE_CANCEL = {
		"x'|Rw": 'L', "x|Rw'": "L'", 'x2|Rw2': 'L2',
		"y'|Uw": 'D', "y|Uw'": "D'", 'y2|Uw2': 'D2',
		"z'|Fw": 'B', "z|Fw'": "B'", 'z2|Fw2': 'B2'
	};
	var ADVISOR_WIDE_SUB_Y = {
		'D':  { w: 'Uw',  fwd: 'y'  },
		"D'": { w: "Uw'", fwd: "y'" },
		'D2': { w: 'Uw2', fwd: 'y2' }
	};
	var ADVISOR_WIDE_SUB_Y2 = {
		'D2': { w: 'Uw2', fwd: 'y2' }
	};
	var ADVISOR_WIDE_SUB_X = {
		'L':  { w: 'Rw',  fwd: 'x'  },
		"L'": { w: "Rw'", fwd: "x'" },
		'L2': { w: 'Rw2', fwd: 'x2' }
	};

	function conjugateAdvisorTokens(toks, rotStr) {
		var mp = ADVISOR_CONJ_MAP[rotStr];
		if (!mp) return toks.slice();
		var out = [];
		for (var i = 0; i < toks.length; i++) {
			var t = toks[i];
			var isW = t.length >= 2 && t.charAt(1) === 'w';
			var f = t.charAt(0);
			var nf = mp[f];
			out.push(nf ? (nf + (isW ? 'w' : '') + t.slice(isW ? 2 : 1)) : t);
		}
		return out;
	}

	function combineAdvisorRotWithY(baseRot, yRot) {
		if (!yRot) return baseRot || '';
		var parts = baseRot ? baseRot.trim().split(/\s+/).filter(Boolean) : [];
		if (parts.length && /^y/.test(parts[parts.length - 1])) {
			var prev = parts.pop();
			var p1 = prev === 'y' ? 1 : (prev === 'y2' ? 2 : 3);
			var p2 = yRot === 'y' ? 1 : (yRot === 'y2' ? 2 : 3);
			var sum = (p1 + p2) % 4;
			if (sum === 1) parts.push('y');
			else if (sum === 2) parts.push('y2');
			else if (sum === 3) parts.push("y'");
		} else {
			parts.push(yRot);
		}
		return parts.join(' ');
	}

	function advisorRotPenalty(rotStr) {
		if (!rotStr) return 0;
		var parts = rotStr.trim().split(/\s+/).filter(Boolean);
		var pen = 0;
		for (var i = 0; i < parts.length; i++) {
			pen += (parts[i].length === 2 && parts[i].charAt(1) === '2') ? 0.14 : 0.10;
		}
		return pen;
	}

	function optimizeAdvisorWideMoves(toks, subTbl) {
		var bestToks = toks;
		var bestSc = scoreAdvisorMoves(toks);
		if (!subTbl || toks.length < 2) return { toks: bestToks, score: bestSc };

		// Up to 2 passes of greedy single-move wide rewrites (e.g. D B' -> Uw R', L' B -> Rw' U)
		var cur = toks;
		var curSc = bestSc;
		for (var pass = 0; pass < 2; pass++) {
			var improved = false;
			var nextBest = cur;
			var nextBestSc = curSc;
			for (var i = 0; i < cur.length - 1; i++) {
				var rule = subTbl[cur[i]];
				if (!rule) continue;
				var tail = conjugateAdvisorTokens(cur.slice(i + 1), rule.fwd);
				var cand = cur.slice(0, i).concat([rule.w], tail);
				var sc = scoreAdvisorMoves(cand);
				if (sc <= nextBestSc - 0.35) {
					nextBest = cand;
					nextBestSc = sc;
					improved = true;
				}
			}
			if (!improved) break;
			cur = nextBest;
			curSc = nextBestSc;
		}
		return { toks: cur, score: curSc };
	}

	function tryCollapseAdvisorLeadRot(rotStr, toks) {
		if (!rotStr || !toks || !toks.length) return { rot: rotStr || '', toks: toks, collapsed: false };
		var rParts = rotStr.trim().split(/\s+/).filter(Boolean);
		if (!rParts.length) return { rot: '', toks: toks, collapsed: false };
		var lastRot = rParts[rParts.length - 1];
		var key = lastRot + '|' + toks[0];
		var cancelOuter = ADVISOR_ROT_WIDE_CANCEL[key];
		if (cancelOuter) {
			return { rot: rParts.slice(0, -1).join(' '), toks: [cancelOuter].concat(toks.slice(1)), collapsed: true };
		}
		var wide = ADVISOR_ROT_WIDE_COLLAPSE[key];
		if (!wide) return { rot: rotStr, toks: toks, collapsed: false };
		var newRot = rParts.slice(0, -1).join(' ');
		var newToks = [wide].concat(toks.slice(1));
		var origTotal = scoreAdvisorMoves(toks) + advisorRotPenalty(rotStr);
		var newTotal = scoreAdvisorMoves(newToks) + advisorRotPenalty(newRot) - 0.15;
		if (newTotal <= origTotal) {
			return { rot: newRot, toks: newToks, collapsed: true };
		}
		return { rot: rotStr, toks: toks, collapsed: false };
	}

	/**
	 * Pick the most ergonomic inspection y-angle + wide-move rewrite (e.g. z2 B' D' F' B2 -> z2 y R' D' L' R2,
	 * D B' -> Uw R', x' L' ... -> Rw' ...) while preserving 100% exact optimal STM length.
	 */
	function polishAdvisorCandidate(baseRot, rawToks, mode) {
		var yChoices = mode === 'cross' ? ['', 'y', "y'", 'y2'] : (mode === 'zz' ? ['', 'y2'] : ['']);
		var subTbl = mode === 'cross' ? ADVISOR_WIDE_SUB_Y : (mode === 'zz' ? ADVISOR_WIDE_SUB_Y2 : (mode === 'roux' ? ADVISOR_WIDE_SUB_X : null));
		var best = null;
		for (var yi = 0; yi < yChoices.length; yi++) {
			var yRot = yChoices[yi];
			var rot = combineAdvisorRotWithY(baseRot, yRot);
			var conj = yRot ? conjugateAdvisorTokens(rawToks, yRot) : rawToks.slice();
			var wid = optimizeAdvisorWideMoves(conj, subTbl);
			var col = tryCollapseAdvisorLeadRot(rot, wid.toks);
			var finalRot = col.rot;
			var finalToks = col.toks;
			var totalScore = scoreAdvisorMoves(finalToks) + advisorRotPenalty(finalRot) - (col.collapsed ? 0.15 : 0);
			if (!best || totalScore < best.score) {
				best = { rot: finalRot, toks: finalToks, score: totalScore };
			}
		}
		return best || { rot: baseRot || '', toks: rawToks.slice(), score: scoreAdvisorMoves(rawToks) };
	}

	// Shared Cross & X-Cross Pruning Tables (exact mathlib.Searcher)
	var _crossPrunInitDone = false;
	var _xcInitDone = false;
	var _xcCmv, _xcPmul, _xcFmul, _xcPermPrun, _xcFlipPrun, _crossPmv, _crossFmv, _crossOptSearcher;
	var _xcE1mv, _xcC1mv, _xcEcPrun, _xcSearcher;

	function ensureCrossPrunTables() {
		if (_crossPrunInitDone) return !!_crossOptSearcher;
		_crossPrunInitDone = true;
		if (typeof mathlib === 'undefined' || !mathlib.edgeMove || !mathlib.createPrun ||
			!mathlib.setNPerm || !mathlib.getNPerm || !mathlib.Cnk || !mathlib.getPruning || !mathlib.Searcher) {
			return false;
		}
		try {
			var edgeMove = mathlib.edgeMove, createPrun = mathlib.createPrun, getPruning = mathlib.getPruning;
			var setNPerm = mathlib.setNPerm, getNPerm = mathlib.getNPerm, Cnk = mathlib.Cnk;
			_xcCmv = []; _xcPmul = []; _xcFmul = [];
			function i2f(a, c) { for (var b = 3; b >= 0; b--) { c[b] = a & 1; a >>= 1; } }
			function f2i(c) { var a = 0; for (var b = 0; b < 4; b++) a = (a << 1) | c[b]; return a; }
			for (var i = 0; i < 24; i++) _xcPmul[i] = [];
			for (var f = 0; f < 16; f++) _xcFmul[f] = [];
			var pm1 = [], pm2 = [], pm3 = [];
			for (var a = 0; a < 24; a++) {
				for (var b = 0; b < 24; b++) {
					setNPerm(pm1, a, 4); setNPerm(pm2, b, 4);
					for (var k = 0; k < 4; k++) pm3[k] = pm1[pm2[k]];
					_xcPmul[a][b] = getNPerm(pm3, 4);
					if (a < 16) {
						i2f(a, pm1);
						for (var k2 = 0; k2 < 4; k2++) pm3[k2] = pm1[pm2[k2]];
						_xcFmul[a][b] = f2i(pm3);
					}
				}
			}
			function getCombMv(comb, m) {
				var arr = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], r = 4;
				for (var ii = 0; ii < 12; ii++) {
					if (comb >= Cnk[11 - ii][r]) { comb -= Cnk[11 - ii][r--]; arr[ii] = r << 1; }
					else arr[ii] = -1;
				}
				edgeMove(arr, m);
				comb = 0; r = 4; var t = 0, pm = [];
				for (var jj = 0; jj < 12; jj++) {
					if (arr[jj] >= 0) {
						comb += Cnk[11 - jj][r--];
						pm[r] = arr[jj] >> 1;
						t |= (arr[jj] & 1) << (3 - r);
					}
				}
				return ((comb * 24 + getNPerm(pm, 4)) << 4) | t;
			}
			for (var mv = 0; mv < 6; mv++) {
				_xcCmv[mv] = [];
				for (var cb = 0; cb < 495; cb++) _xcCmv[mv][cb] = getCombMv(cb, mv);
			}
			_crossPmv = function (x, m) { var bb = _xcCmv[m][~~(x / 24)]; return 24 * ~~(bb / 384) + _xcPmul[x % 24][(bb >> 4) % 24]; };
			_crossFmv = function (x, m) { var aa = _xcCmv[m][x >> 4]; return (~~(aa / 384) << 4) | (_xcFmul[x & 15][(aa >> 4) % 24] ^ (aa & 15)); };
			_xcPermPrun = []; _xcFlipPrun = [];
			createPrun(_xcPermPrun, 0, 11880, 6, _crossPmv);
			createPrun(_xcFlipPrun, 0, 7920, 6, _crossFmv);
			_crossOptSearcher = new mathlib.Searcher(
				function (idx) { return idx[0] === 0 && idx[1] === 0; },
				function (idx) { return Math.max(getPruning(_xcPermPrun, idx[0]), getPruning(_xcFlipPrun, idx[1])); },
				function (idx, m4) { return [_crossPmv(idx[0], m4), _crossFmv(idx[1], m4)]; },
				6, 3, [1, 2, 4, 9, 18, 36]
			);
			return true;
		} catch (e) {
			_crossOptSearcher = null;
			return false;
		}
	}

	function solveOptimalCross(scrambleStr, urfdlbFaceIdx) {
		if (!scrambleStr || typeof cubeutil === 'undefined' || typeof cubeutil.parseScramble !== 'function') {
			return null;
		}
		var key = String(scrambleStr).trim();
		if (!key) return null;
		var cIdx = (typeof urfdlbFaceIdx === 'number' && urfdlbFaceIdx >= 0 && urfdlbFaceIdx < 6)
			? URFDLB_TO_CROSS_IDX[urfdlbFaceIdx] : 0;
		var cacheKey = key + '|' + cIdx;
		if (optCrossCache[cacheKey]) return optCrossCache[cacheKey];

		var baseRot = CROSS_ROT_PREFIX[cIdx] || '';
		var bestCand = null;
		try {
			var parsed = cubeutil.parseScramble(key, 'FRUBLD');
			if (!parsed || !parsed.length) return null;
			if (ensureCrossPrunTables()) {
				var flip = 0, perm = 0;
				for (var i = 0; i < parsed.length; i++) {
					var m = CROSS_MOVE_IDX[cIdx].indexOf('FRUBLD'.charAt(parsed[i][0]));
					var p = parsed[i][2];
					for (var j = 0; j < p; j++) {
						flip = _crossFmv(flip, m);
						perm = _crossPmv(perm, m);
					}
				}
				var first = _crossOptSearcher.solve([perm, flip], 0, 9);
				if (first) {
					var optLen = first.length;
					bestCand = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(first, 'FRUBLD'), 'cross');
					if (optLen > 0) {
						var solCnt = 0;
						_crossOptSearcher.solve([perm, flip], optLen, optLen, function (sol) {
							solCnt++;
							var cand = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(sol, 'FRUBLD'), 'cross');
							if (cand.score < bestCand.score) bestCand = cand;
							return solCnt >= 48;
						}, 40000);
					}
				}
			}
			if (!bestCand && typeof cross !== 'undefined' && typeof cross.solve === 'function') {
				var allSols = cross.solve(parsed);
				if (Array.isArray(allSols) && allSols.length >= 6) {
					var fbToks = (allSols[cIdx] || []).map(function (t) { return String(t).trim(); }).filter(Boolean);
					bestCand = polishAdvisorCandidate(baseRot, fbToks, 'cross');
				}
			}
		} catch (e) {
			return null;
		}
		if (!bestCand) return null;

		var rot = bestCand.rot || '';
		var bestToks = bestCand.toks;
		var movesStr = (rot ? rot + ' ' : '') + bestToks.join(' ').replace(/\s+/g, ' ').trim();
		var out = {
			kind: 'cross',
			crossIdx: cIdx,
			urfdlbFaceIdx: urfdlbFaceIdx,
			faceNameEn: CROSS_FACE_NAMES_EN[cIdx],
			faceNameRu: CROSS_FACE_NAMES_RU[cIdx],
			rotPrefix: rot,
			moves: bestToks.slice(),
			movesStr: movesStr.trim(),
			len: bestToks.length
		};
		if (optCrossCacheSize > 400) { optCrossCache = {}; optCrossCacheSize = 0; }
		optCrossCache[cacheKey] = out;
		optCrossCacheSize++;
		return out;
	}

	function ensureXCrossSolver() {
		if (_xcInitDone) return !!_xcSearcher;
		_xcInitDone = true;
		if (!ensureCrossPrunTables()) return false;
		try {
			var edgeMove = mathlib.edgeMove, createPrun = mathlib.createPrun, getPruning = mathlib.getPruning;
			var pmv = _crossPmv, fmv = _crossFmv;
			var idxt = [[3,1,2,7,0,5,6,4],[0,1,6,2,4,5,7,3],[1,2,3,0,4,5,6,7],[0,5,1,3,4,6,2,7],[4,0,2,3,5,1,6,7],[0,1,2,3,7,4,5,6]];
			var twstt = [[2,0,0,1,1,0,0,2],[0,0,1,2,0,0,2,1],[0,0,0,0,0,0,0,0],[0,1,2,0,0,2,1,0],[1,2,0,0,2,1,0,0],[0,0,0,0,0,0,0,0]];
			_xcC1mv = []; _xcE1mv = [];
			for (var ci = 0; ci < 24; ci++) {
				_xcC1mv[ci] = []; _xcE1mv[ci] = [];
				for (var m2 = 0; m2 < 6; m2++) {
					var cix = ~~(ci / 3), tw = (ci % 3 + twstt[m2][cix]) % 3;
					_xcC1mv[ci][m2] = idxt[m2][cix] * 3 + tw;
					var ed = [-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1];
					ed[ci >> 1] = ci & 1;
					edgeMove(ed, m2);
					for (var ei = 0; ei < 12; ei++) { if (ed[ei] >= 0) { _xcE1mv[ci][m2] = (ei << 1) | ed[ei]; break; } }
				}
			}
			_xcEcPrun = [];
			for (var obj = 0; obj < 4; obj++) {
				var pr = [];
				createPrun(pr, (obj + 4) * 3 * 24 + (obj + 4) * 2, 576, 5, function (q, m3) {
					return _xcC1mv[~~(q / 24)][m3] * 24 + _xcE1mv[q % 24][m3];
				});
				_xcEcPrun[obj] = pr;
			}
			_xcSearcher = new mathlib.Searcher(
				function (idx) { return idx[0] + idx[1] === 0 && idx[2] === (idx[4] + 4) * 2 && idx[3] === (idx[4] + 4) * 3; },
				function (idx) {
					return Math.max(
						getPruning(_xcPermPrun, idx[0]),
						getPruning(_xcFlipPrun, idx[1]),
						getPruning(_xcEcPrun[idx[4]], idx[3] * 24 + idx[2])
					);
				},
				function (idx, m4) { return [pmv(idx[0], m4), fmv(idx[1], m4), _xcE1mv[idx[2]][m4], _xcC1mv[idx[3]][m4], idx[4]]; },
				6, 3, [1, 2, 4, 9, 18, 36]
			);
			_xcSearcher._pmv = pmv;
			_xcSearcher._fmv = fmv;
			return true;
		} catch (e) {
			return false;
		}
	}

	function solveOptimalXCross(scrambleStr, urfdlbFaceIdx) {
		if (!scrambleStr || typeof cubeutil === 'undefined' || !cubeutil.parseScramble || !ensureXCrossSolver()) return null;
		var cIdx = (typeof urfdlbFaceIdx === 'number' && urfdlbFaceIdx >= 0 && urfdlbFaceIdx < 6)
			? URFDLB_TO_CROSS_IDX[urfdlbFaceIdx] : 0;
		var key = String(scrambleStr).trim() + '|' + cIdx;
		if (optXCrossCache[key]) return optXCrossCache[key];
		try {
			var moves = cubeutil.parseScramble(String(scrambleStr).trim(), 'FRUBLD');
			if (!moves || !moves.length) return null;
			var flip = 0, perm = 0;
			var e1 = [8, 10, 12, 14], c1 = [12, 15, 18, 21];
			var pmv = _xcSearcher._pmv, fmv = _xcSearcher._fmv;
			for (var i = 0; i < moves.length; i++) {
				var m = CROSS_MOVE_IDX[cIdx].indexOf('FRUBLD'.charAt(moves[i][0]));
				var p = moves[i][2];
				for (var j = 0; j < p; j++) {
					flip = fmv(flip, m);
					perm = pmv(perm, m);
					for (var obj = 0; obj < 4; obj++) {
						e1[obj] = _xcE1mv[e1[obj]][m];
						c1[obj] = _xcC1mv[c1[obj]][m];
					}
				}
			}
			var idxs = [];
			for (var o = 0; o < 4; o++) idxs.push([perm, flip, e1[o], c1[o], o]);
			var multi = _xcSearcher.solveMulti(idxs, 0, 12);
			if (!multi || !multi[0]) return null;
			var optLen = multi[0].length;
			var baseRot = CROSS_ROT_PREFIX[cIdx] || '';
			var bestCand = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(multi[0], 'FRUBLD'), 'cross');
			if (optLen > 0) {
				var solCnt = 0;
				_xcSearcher.solveMulti(idxs, optLen, optLen, function (sol) {
					solCnt++;
					var cand = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(sol, 'FRUBLD'), 'cross');
					if (cand.score < bestCand.score) bestCand = cand;
					return solCnt >= 32;
				}, 60000);
			}
			var rot = bestCand.rot || '';
			var bestToks = bestCand.toks;
			var movesStr = (rot ? rot + ' ' : '') + bestToks.join(' ').replace(/\s+/g, ' ').trim();
			var out = {
				kind: 'xcross',
				crossIdx: cIdx,
				urfdlbFaceIdx: urfdlbFaceIdx,
				faceNameEn: CROSS_FACE_NAMES_EN[cIdx],
				faceNameRu: CROSS_FACE_NAMES_RU[cIdx],
				rotPrefix: rot,
				moves: bestToks.slice(),
				movesStr: movesStr.trim(),
				len: bestToks.length
			};
			optXCrossCache[key] = out;
			return out;
		} catch (e) {
			return null;
		}
	}

	// Lazy Optimal ZZ Solver (EOLine & EOCross across all 12 CN orientations)
	var _zzInitDone = false;
	var _zzFmv, _zzPmv, _zzSolvLine, _zzSolvCross;
	var ZZ_FACE_STR = ['D(LR)', 'D(FB)', 'U(LR)', 'U(FB)', 'L(UD)', 'L(FB)', 'R(UD)', 'R(FB)', 'F(LR)', 'F(UD)', 'B(LR)', 'B(UD)'];
	var ZZ_MOVE_IDX = ['FRUBLD', 'RBULFD', 'FLDBRU', 'LBDRFU', 'FDRBUL', 'DBRUFL', 'FULBDR', 'UBLDFR', 'URBDLF', 'RDBLUF', 'DRFULB', 'RUFLDB'];
	var ZZ_ROT_IDX = ['', 'y', 'z2', 'z2 y', "z'", "z' y", 'z', 'z y', "x'", "x' y", 'x', 'x y'];

	function ensureZZSolver() {
		if (_zzInitDone) return !!(_zzSolvLine && _zzSolvCross);
		_zzInitDone = true;
		if (typeof mathlib === 'undefined' || !mathlib.createMove || !mathlib.edgeMove || !mathlib.Solver) return false;
		try {
			var edgeMove = mathlib.edgeMove;
			function permMove(idx, m) {
				var arr = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
				var a = idx % 12, b = ~~(idx / 12);
				if (b >= a) b++;
				arr[a] = 2; arr[b] = 4;
				edgeMove(arr, m);
				for (var i = 0; i < 12; i++) {
					if ((arr[i] >> 1) === 1) a = i;
					else if ((arr[i] >> 1) === 2) b = i;
				}
				if (b > a) b--;
				return b * 12 + a;
			}
			_zzFmv = []; _zzPmv = [];
			mathlib.createMove(_zzFmv, 2048, [edgeMove, 'o', 12, -2]);
			mathlib.createMove(_zzPmv, 132, permMove);
			_zzSolvLine = new mathlib.Solver(6, 3, [
				[0, [edgeMove, 'o', 12, -2], 2048],
				[9 * 12 + 8, permMove, 132]
			]);
			_zzSolvCross = new mathlib.Solver(6, 3, [
				[0, [edgeMove, 'o', 12, -2], 2048],
				[9 * 12 + 8, permMove, 132],
				[10 * 12 + 9, permMove, 132]
			]);
			return true;
		} catch (e) {
			return false;
		}
	}

	function solveOptimalZZ(scrambleStr, isEOCross) {
		if (!scrambleStr || typeof cubeutil === 'undefined' || !cubeutil.parseScramble || !ensureZZSolver()) return null;
		var key = (isEOCross ? 'eoc|' : 'eol|') + String(scrambleStr).trim();
		if (optZZCache[key]) return optZZCache[key];
		try {
			var moves = cubeutil.parseScramble(String(scrambleStr).trim(), 'FRUBLD');
			if (!moves || !moves.length) return null;
			var solver = isEOCross ? _zzSolvCross : _zzSolvLine;
			if (!solver.inited) solver.init();
			var best = null;
			var bestScore = Infinity;
			for (var face = 0; face < 12; face++) {
				var flip = 0, perm1 = 9 * 12 + 8, perm2 = 10 * 12 + 9;
				for (var i = 0; i < moves.length; i++) {
					var m = ZZ_MOVE_IDX[face].indexOf('FRUBLD'.charAt(moves[i][0]));
					var p = moves[i][2];
					for (var j = 0; j < p; j++) {
						flip = _zzFmv[m][flip];
						perm1 = _zzPmv[m][perm1];
						perm2 = _zzPmv[m][perm2];
					}
				}
				var state = isEOCross ? [flip, perm1, perm2] : [flip, perm1];
				var maxD = best ? best.len : 14;
				var first = solver.solv.solve(state, 0, maxD);
				if (!first) continue;
				var optLen = first.length;
				var baseRot = ZZ_ROT_IDX[face];
				var fBest = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(first, 'FRUBLD'), 'zz');
				if (optLen > 0) {
					var solCnt = 0;
					solver.solv.solve(state, optLen, optLen, function (sol) {
						solCnt++;
						var cand = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(sol, 'FRUBLD'), 'zz');
						if (cand.score < fBest.score) fBest = cand;
						return solCnt >= 48;
					}, 35000);
				}
				if (!best || optLen < best.len || (optLen === best.len && fBest.score < bestScore)) {
					bestScore = fBest.score;
					best = {
						kind: isEOCross ? 'eocross' : 'eoline',
						faceNameEn: ZZ_FACE_STR[face],
						faceNameRu: ZZ_FACE_STR[face],
						rotPrefix: fBest.rot,
						moves: fBest.toks.slice(),
						movesStr: ((fBest.rot ? fBest.rot + ' ' : '') + fBest.toks.join(' ')).replace(/\s+/g, ' ').trim(),
						len: optLen
					};
				}
			}
			if (best) optZZCache[key] = best;
			return best;
		} catch (e) {
			return null;
		}
	}

	// Lazy Optimal Roux First Block (FB) Solver (exact mathlib.Solver from csTimer roux1.js)
	var _rxInitDone = false;
	var _rxSolv, _rxCMove, _rxEMove;
	var RX_SOLVED_CORN = 5 * 24 + 6;
	var RX_SOLVED_EDGE = 20 * 24 * 24 + 18 * 24 + 12;
	var RX_FACE_STR = ['LU', 'LD', 'FU', 'FD'];
	var RX_MOVE_IDX = ['DRBULF', 'URFDLB', 'DBLUFR', 'UBRDFL'];
	var RX_ROT_BASE = ['', '', 'y', 'y'];
	var RX_ROT_X = ['', "x'", 'x2', 'x'];

	function ensureRouxFBSolver() {
		if (_rxInitDone) return !!_rxSolv;
		_rxInitDone = true;
		if (typeof mathlib === 'undefined' || !mathlib.CubieCube || !mathlib.Solver || !mathlib.circle) return false;
		try {
			var CC = mathlib.CubieCube;
			var cc = new CC(), cd = new CC();
			_rxCMove = function (idx, m) {
				cc.ca = [0, 0, 0, 0, 0, 0, 0, 0];
				for (var i = 1; i < 3; i++) {
					var val = idx % 24; idx = ~~(idx / 24);
					cc.ca[val & 0x7] = i | (val & 0x18);
				}
				CC.CornMult(cc, CC.moveCube[m * 3], cd);
				var ret = [];
				for (var j = 0; j < 8; j++) ret[cd.ca[j] & 0x7] = j | (cd.ca[j] & 0x18);
				idx = 0;
				for (var k = 2; k > 0; k--) idx = idx * 24 + ret[k];
				return idx;
			};
			_rxEMove = function (idx, m) {
				cc.ea = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
				for (var i = 1; i < 4; i++) {
					var val = idx % 24; idx = ~~(idx / 24);
					cc.ea[val >> 1] = (i << 1) | (val & 1);
				}
				CC.EdgeMult(cc, CC.moveCube[m * 3], cd);
				var ret = [];
				for (var j = 0; j < 12; j++) ret[cd.ea[j] >> 1] = (j << 1) | (cd.ea[j] & 1);
				idx = 0;
				for (var k = 3; k > 0; k--) idx = idx * 24 + ret[k];
				return idx;
			};
			_rxSolv = new mathlib.Solver(6, 3, [
				[RX_SOLVED_CORN, _rxCMove, 24 * 24],
				[RX_SOLVED_EDGE, _rxEMove, 24 * 24 * 24]
			]);
			return true;
		} catch (e) {
			return false;
		}
	}

	function solveOptimalRouxFB(scrambleStr) {
		if (!scrambleStr || typeof cubeutil === 'undefined' || !cubeutil.parseScramble || !ensureRouxFBSolver()) return null;
		var key = String(scrambleStr).trim();
		if (optRouxCache[key]) return optRouxCache[key];
		try {
			if (!_rxSolv.inited) _rxSolv.init();
			var best = null;
			var bestScore = Infinity;
			var globalMaxL = 10;
			for (var face = 0; face < 4; face++) {
				var corn = [RX_SOLVED_CORN], edge = [RX_SOLVED_EDGE];
				for (var ii = 1; ii < 4; ii++) {
					corn[ii] = _rxCMove(corn[ii - 1], 4);
					edge[ii] = _rxEMove(edge[ii - 1], 4);
				}
				var solvOri = RX_MOVE_IDX[face].split('');
				for (var s = 0; s < 4; s++) {
					var moves = cubeutil.parseScramble(key, solvOri.join(''));
					for (var mi = 0; mi < moves.length; mi++) {
						var m = moves[mi][0];
						for (var p = 0; p < moves[mi][2]; p++) {
							corn[s] = _rxCMove(corn[s], m);
							edge[s] = _rxEMove(edge[s], m);
						}
					}
					mathlib.circle(solvOri, 0, 2, 3, 5);
				}
				for (var maxl = 0; maxl <= globalMaxL; maxl++) {
					var foundAtDepth = false;
					for (var s2 = 0; s2 < 4; s2++) {
						var state = [corn[s2], edge[s2]];
						var first = _rxSolv.solv.solve(state, maxl, maxl);
						if (!first) continue;
						foundAtDepth = true;
						var ori = (face % 2 === 0 ? (s2 + 2) % 4 : s2);
						var baseRot = [RX_ROT_BASE[face], RX_ROT_X[ori]].filter(Boolean).join(' ');
						var fBest = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(first, 'URFDLB'), 'roux');
						if (maxl > 0) {
							var solCnt = 0;
							_rxSolv.solv.solve(state, maxl, maxl, function (sol) {
								solCnt++;
								var cand = polishAdvisorCandidate(baseRot, mapSearcherSolTokens(sol, 'URFDLB'), 'roux');
								if (cand.score < fBest.score) fBest = cand;
								return solCnt >= 48;
							}, 35000);
						}
						if (!best || maxl < best.len || (maxl === best.len && fBest.score < bestScore)) {
							bestScore = fBest.score;
							globalMaxL = maxl;
							best = {
								kind: 'fb',
								faceNameEn: RX_FACE_STR[face],
								faceNameRu: RX_FACE_STR[face],
								rotPrefix: fBest.rot,
								moves: fBest.toks.slice(),
								movesStr: ((fBest.rot ? fBest.rot + ' ' : '') + fBest.toks.join(' ')).replace(/\s+/g, ' ').trim(),
								len: maxl
							};
						}
					}
					if (foundAtDepth) break;
				}
			}
			if (best) optRouxCache[key] = best;
			return best;
		} catch (e) {
			return null;
		}
	}

	/**
	 * Detect whether a ZZ solve actually opened with EOLine (2-edge line -> Blocks)
	 * or EOCross (full 4-edge cross -> 4 F2L pairs).
	 */
	function detectZzVariant(scrambleStr, reconMoves) {
		if (typeof cubeutil === 'undefined' || !cubeutil.getProgress || typeof mathlib === 'undefined' || !mathlib.CubieCube) {
			return 'eocross';
		}
		try {
			var cc = new mathlib.CubieCube();
			cc.ori = 0;
			var sp = String(scrambleStr || '').trim().split(/\s+/);
			for (var s = 0; s < sp.length; s++) if (sp[s]) cc.selfMoveStr(toCubieMoveStr(sp[s]), false);
			var eolineIdx = -1, block1Idx = -1, eocrossIdx = -1;
			for (var i = 0; i < reconMoves.length; i++) {
				cc.selfMoveStr(toCubieMoveStr(reconMoves[i].str), false);
				if (reconMoves[i].isInspection) continue;
				if (eocrossIdx === -1 && cubeutil.getProgress(cc, 'zz') <= 5) eocrossIdx = i;
				var pLine = cubeutil.getProgress(cc, 'zzline');
				if (eolineIdx === -1 && pLine <= 3) eolineIdx = i;
				if (block1Idx === -1 && pLine <= 2) block1Idx = i;
				if (block1Idx !== -1 && eocrossIdx !== -1) break;
			}
			// If a full 1x2x3 side block (Block 1) was solved before the 4-edge EOCross, it's an EOLine solve
			if (block1Idx !== -1 && (eocrossIdx === -1 || block1Idx < eocrossIdx)) return 'eoline';
			if (eolineIdx !== -1 && eocrossIdx === -1) return 'eoline';
			return 'eocross';
		} catch (e) {}
		return 'eocross';
	}

	/**
	 * Extra Moves & AUF Execution Analysis:
	 * Quantifies hesitations/cancels (R R', U U'), slow merges (U ... U), extra AUF on LL boundaries,
	 * regrips (x/y/z), and total execution overhead (ETM - STM).
	 */
	function analyzeExtraMoves(reconMoves, steps, totalStm, totalEtm) {
		var cancels = 0;
		var slowMerges = 0;
		var regrips = 0;
		var stack = [];
		for (var i = 0; i < reconMoves.length; i++) {
			var mv = reconMoves[i];
			if (!mv || mv.isInspection) continue;
			var s = mv.str || '';
			if (!s) continue;
			if (mv.isRot) {
				regrips++;
				var rAx = STM_ROT_AXIS[s.charAt(0)];
				if (rAx !== undefined && stack.length > 0) {
					var topR = stack[stack.length - 1];
					if (topR.axis !== -1 && topR.axis !== rAx) stack.push({ axis: -1, layers: null, count: 0 });
				}
				continue;
			}
			var ch = getMoveLayerKey(s);
			var ax = STM_LAYER_AXIS[ch];
			var sufIdxE = (s.length >= 2 && s.charAt(1) === 'w') ? 2 : 1;
			var pow = parsePow(s.slice(sufIdxE));
			if (ax === undefined) {
				stack.push({ axis: -1, layers: null, count: 1 });
				continue;
			}
			var top = stack.length > 0 ? stack[stack.length - 1] : null;
			if (!top || top.axis !== ax) {
				var obj = {}; obj[ch] = pow;
				stack.push({ axis: ax, layers: obj, count: 1 });
			} else {
				var prevPow = top.layers[ch] || 0;
				if (prevPow !== 0) {
					var nextPow = (prevPow + pow) % 4;
					if (nextPow === 0) {
						cancels += 2; // two physical moves cancelled completely (e.g. R R')
						delete top.layers[ch];
						top.count--;
						if (top.count <= 0) stack.pop();
					} else {
						slowMerges += 1; // extra turn on same layer merged (e.g. slow U ... U -> U2)
						top.layers[ch] = nextPow;
					}
				} else {
					top.layers[ch] = pow;
					top.count++;
				}
			}
		}

		// Extra AUF analysis around LL steps (OLL / PLL / CMLL / ZBLL / LL)
		var extraAuf = 0;
		var llIds = { oll: 1, pll: 1, cmll: 1, zbll: 1, ll: 1 };
		var prevEndedU = false;
		for (var si = 0; si < (steps || []).length; si++) {
			var st = steps[si];
			if (!st || st.isInspection || !st.moves || !st.moves.length) continue;
			var isLl = !!llIds[st.id];
			// Count consecutive U/U'/U2 runs at start or end of LL steps (e.g. U U' pre-AUF hesitation or double post-AUF)
			if (isLl) {
				var leadU = 0;
				for (var a = 0; a < st.moves.length; a++) {
					var mA = st.moves[a].move;
					if (!mA || mA.isRot) continue;
					if (mA.str.charAt(0) === 'U') leadU++;
					else break;
				}
				if (leadU >= 2) extraAuf += (leadU - 1);
				if (prevEndedU && leadU >= 1) extraAuf += 1; // U at end of prev step + U at start of this LL step
				var trailU = 0;
				for (var b = st.moves.length - 1; b >= 0; b--) {
					var mB = st.moves[b].move;
					if (!mB || mB.isRot) continue;
					if (mB.str.charAt(0) === 'U') trailU++;
					else break;
				}
				if (trailU >= 2) extraAuf += (trailU - 1);
				prevEndedU = trailU > 0;
			} else {
				var lastM = null;
				for (var c = st.moves.length - 1; c >= 0; c--) {
					if (st.moves[c].move && !st.moves[c].move.isRot) { lastM = st.moves[c].move.str; break; }
				}
				prevEndedU = !!(lastM && lastM.charAt(0) === 'U');
			}
		}

		var cleanExtra = cancels + extraAuf;
		return {
			dirtyTotal: Math.max(0, (totalEtm || 0) - (totalStm || 0)),
			cleanExtra: cleanExtra,
			cancels: cancels,
			slowMerges: slowMerges,
			extraAuf: extraAuf,
			regrips: regrips
		};
	}

	var _oneHtmTmp = null;

	function isCubieSolvedFast(c) {
		for (var i = 0; i < 8; i++) if (c.ca[i] !== i) return false;
		for (var j = 0; j < 12; j++) if (c.ea[j] !== (j << 1)) return false;
		return true;
	}

	function isCubieOneHtmFromSolved(cc) {
		if (!cc || typeof mathlib === 'undefined' || !mathlib.CubieCube || !mathlib.CubieCube.moveCube) return false;
		var CC = mathlib.CubieCube;
		if (isCubieSolvedFast(cc)) return false;
		if (!_oneHtmTmp) _oneHtmTmp = new CC();
		for (var m = 0; m < 18; m++) {
			CC.CubeMult(cc, CC.moveCube[m], _oneHtmTmp);
			if (isCubieSolvedFast(_oneHtmTmp)) return true;
		}
		return false;
	}

	var METHOD_STEP_SPECS = {
		cfop: {
			progMethod: 'cf4op',
			maxProg: 7,
			labels: {
				6: { id: 'cross', label: 'cross' },
				5: { id: 'f2l1', label: '1st pair' },
				4: { id: 'f2l2', label: '2nd pair' },
				3: { id: 'f2l3', label: '3rd pair' },
				2: { id: 'f2l4', label: '4th pair' },
				1: { id: 'oll', label: 'OLL' },
				0: { id: 'pll', label: 'PLL' }
			},
			caseAtProg: { 2: 'OLL', 1: 'PLL' },
			finalStepId: 'pll'
		},
		roux: {
			progMethod: 'roux',
			maxProg: 4,
			labels: {
				3: { id: 'fb', label: 'FB' },
				2: { id: 'sb', label: 'SB' },
				1: { id: 'cmll', label: 'CMLL' },
				0: { id: 'lse', label: 'LSE' }
			},
			caseAtProg: { 2: 'CMLL' },
			finalStepId: 'lse'
		},
		zz: {
			progMethod: 'zz',
			maxProg: 6,
			labels: {
				5: { id: 'eocross', label: 'EOCross' },
				4: { id: 'f2l1', label: '1st pair' },
				3: { id: 'f2l2', label: '2nd pair' },
				2: { id: 'f2l3', label: '3rd pair' },
				1: { id: 'f2l4', label: '4th pair' },
				0: { id: 'll', label: 'LL' }
			},
			caseAtProg: { 1: 'ZBLL' },
			finalStepId: 'll'
		},
		zzline: {
			progMethod: 'zzline',
			maxProg: 4,
			labels: {
				3: { id: 'eoline', label: 'EOLine' },
				2: { id: 'block1', label: 'Block 1' },
				1: { id: 'block2', label: 'Block 2' },
				0: { id: 'll', label: 'LL' }
			},
			caseAtProg: { 1: 'ZBLL' },
			finalStepId: 'll'
		},
		zb: {
			progMethod: 'cf3zb',
			maxProg: 6,
			labels: {
				5: { id: 'cross', label: 'cross' },
				4: { id: 'f2l1', label: '1st pair' },
				3: { id: 'f2l2', label: '2nd pair' },
				2: { id: 'f2l3', label: '3rd pair' },
				1: { id: 'zbls', label: 'ZBLS' },
				0: { id: 'zbll', label: 'ZBLL' }
			},
			caseAtProg: { 1: 'ZBLL' },
			finalStepId: 'zbll'
		},
		beginner: {
			progMethod: 'beginner',
			maxProg: 6,
			labels: {
				5: { id: 'daisy', label: 'daisy' },
				4: { id: 'cross', label: 'white cross' },
				3: { id: 'flayer', label: 'first layer' },
				2: { id: 'slayer', label: 'second layer' },
				1: { id: 'lledges', label: 'll edges' },
				0: { id: 'llcorners', label: 'll corners' }
			},
			caseAtProg: {},
			finalStepId: 'llcorners'
		}
	};

	function extractSkipTagsFromSteps(steps, method) {
		var tags = [];
		var hasOllSkip = false, hasPllSkip = false;
		var hasCmllSkip = false, hasLseSkip = false;
		for (var i = 0; i < steps.length; i++) {
			var st = steps[i];
			if (!st || st.isInspection) continue;
			if (st.skipTag) tags.push(st.skipTag);
			if (st.id === 'oll' && st.isSkip) hasOllSkip = true;
			if (st.id === 'pll' && st.isSkip) hasPllSkip = true;
			if (st.id === 'cmll' && st.isSkip) hasCmllSkip = true;
			if (st.id === 'lse' && st.isSkip) hasLseSkip = true;
		}
		if (hasOllSkip && hasPllSkip) {
			tags.push('LL Skip');
		} else {
			if (hasOllSkip) tags.push('OLL Skip');
			if (hasPllSkip) tags.push('PLL Skip');
		}
		if (hasCmllSkip && hasLseSkip) {
			tags.push('CMLL+LSE Skip');
		} else {
			if (hasCmllSkip) tags.push('CMLL Skip');
			if (hasLseSkip) tags.push('LSE Skip');
		}
		if ((method === 'zb' || method === 'zz')) {
			for (var j = 0; j < steps.length; j++) {
				if ((steps[j].id === 'zbll' || steps[j].id === 'll') && steps[j].isSkip) {
					tags.push(method === 'zb' ? 'ZBLL Skip' : 'LL Skip');
				}
			}
		}
		// Deduplicate preserving order
		var out = [];
		for (var k = 0; k < tags.length; k++) {
			if (out.indexOf(tags[k]) === -1) out.push(tags[k]);
		}
		return out;
	}

	/**
	 * Split reconstructed move list into CubeDB steps for the chosen method (cfop | roux | zz | zb)
	 * with per-step timing, canonical STM, ETM, TPS, Fluency %, LL case info, and skip tags.
	 */
	function splitIntoMethodSteps(scrambleStr, reconMoves, totalTimeMs, method) {
		var mKey = (method && METHOD_STEP_SPECS[method]) ? method : (CSTPP.getSolvingMethod ? CSTPP.getSolvingMethod() : 'cfop');
		var spec = METHOD_STEP_SPECS[mKey];
		var CC = mathlib.CubieCube;
		var cc = new CC();
		cc.ori = 0;
		var sp = String(scrambleStr || '').trim().split(/\s+/);
		for (var s = 0; s < sp.length; s++) {
			if (sp[s]) cc.selfMoveStr(toCubieMoveStr(sp[s]), false);
		}

		var steps = [];
		var inspMoves = [];
		var idx = 0;
		while (idx < reconMoves.length && reconMoves[idx].isInspection) {
			cc.selfMoveStr(toCubieMoveStr(reconMoves[idx].str), false);
			inspMoves.push({ move: reconMoves[idx], globalIdx: idx });
			idx++;
		}
		if (inspMoves.length > 0) {
			steps.push({
				id: 'inspection',
				label: 'inspection',
				moves: inspMoves,
				stm: 0,
				etm: 0,
				startMs: 0,
				firstMoveMs: 0,
				endMs: 0,
				isInspection: true
			});
		}

		// For Beginner's method, lock Daisy/Cross detection to the solve's actual cross face so an accidental
		// unrelated-color daisy never steals moves from the true white cross!
		var begLockedRot = null;
		if (mKey === 'beginner' && CSTPP.multiphase && typeof CSTPP.multiphase.getBeginnerProgress === 'function') {
			var reconAsRaw = [];
			for (var br = 0; br < reconMoves.length; br++) {
				reconAsRaw.push({ move: reconMoves[br].str, ts: reconMoves[br].ts });
			}
			var begCrossFace = detectSolvedCrossFace(scrambleStr, reconAsRaw);
			begLockedRot = CROSS_FACE_TO_BASE_ORI[begCrossFace] || 0;
		}
		function evalStepProgress(cubie) {
			if (mKey === 'beginner' && begLockedRot !== null && CSTPP.multiphase && typeof CSTPP.multiphase.getBeginnerProgress === 'function') {
				return CSTPP.multiphase.getBeginnerProgress(cubie, begLockedRot);
			}
			return cubeutil.getProgress(cubie, spec.progMethod);
		}

		var progress = evalStepProgress(cc);
		var curMoves = [];
		var curStartMs = 0;
		var curFirstMs = null;
		var curStm = 0;
		var curEtm = 0;
		var pendingCase = null;
		var pendingColl = null;

		function capturePendingCase(progVal) {
			pendingCase = null;
			pendingColl = null;
			var setNm = spec.caseAtProg[progVal];
			if (!setNm) return;
			pendingCase = identifyLLCaseFull(setNm, cc);
			if (setNm === 'ZBLL') {
				pendingColl = identifyLLCaseFull('COLL', cc);
				if (!pendingCase && mKey === 'zz') {
					pendingCase = identifyLLCaseFull('OLL', cc) || identifyLLCaseFull('PLL', cc);
				}
			}
		}
		capturePendingCase(progress);

		for (; idx < reconMoves.length; idx++) {
			var mv = reconMoves[idx];
			cc.selfMoveStr(toCubieMoveStr(mv.str), false);
			curMoves.push({ move: mv, globalIdx: idx });
			if (curFirstMs === null && mv.ts >= 0) curFirstMs = mv.ts;
			curEtm++;
			if (!mv.isRot) curStm++;

			var curProg = evalStepProgress(cc);
			if (curProg < progress) {
				var targetProg = progress - 1;
				// In Beginner's method, if the solver skipped Daisy and solved White Cross directly (6 -> 4 or lower),
				// attribute those moves directly to 'white cross' (4) instead of mislabeling them as 'daisy' (5)!
				if (mKey === 'beginner' && progress === 6 && curProg <= 4) {
					targetProg = 4;
					progress = 5;
				}
				var info = spec.labels[targetProg] || { id: 'step', label: 'step' };
				var stepLabel = info.label;
				var skipTag = null;

				if (pendingCase && (targetProg === 0 || (mKey === 'cfop' && targetProg === 1) || (mKey === 'roux' && targetProg === 1))) {
					stepLabel = pendingCase.label;
				} else if (curProg < targetProg) {
					// Detect X-Cross / XX-Cross / XXX-Cross / XXXX-Cross (CFOP, ZB, ZZ)
					var jump = targetProg - curProg;
					if (mKey === 'cfop' && targetProg === 6) {
						if (jump === 1) { stepLabel = 'xcross'; skipTag = 'X-Cross'; }
						else if (jump === 2) { stepLabel = 'xxcross'; skipTag = 'XX-Cross'; }
						else if (jump === 3) { stepLabel = 'xxxcross'; skipTag = 'XXX-Cross'; }
						else if (jump >= 4) { stepLabel = 'xxxxcross'; skipTag = 'F2L Skip'; }
					} else if (mKey === 'zb' && targetProg === 5) {
						if (jump === 1) { stepLabel = 'xcross'; skipTag = 'X-Cross'; }
						else if (jump === 2) { stepLabel = 'xxcross'; skipTag = 'XX-Cross'; }
						else if (jump === 3) { stepLabel = 'xxxcross'; skipTag = 'XXX-Cross'; }
						else if (jump >= 4) { stepLabel = 'xxxxcross'; skipTag = 'F2L Skip'; }
					} else if (mKey === 'zz' && targetProg === 5) {
						if (jump === 1) { stepLabel = 'EO-XCross'; skipTag = 'EO-XCross'; }
						else if (jump === 2) { stepLabel = 'EO-XXCross'; skipTag = 'EO-XXCross'; }
						else if (jump === 3) { stepLabel = 'EO-XXXCross'; skipTag = 'EO-XXXCross'; }
						else if (jump >= 4) { stepLabel = 'EO-F2L Skip'; skipTag = 'F2L Skip'; }
					}
				}

				var endMs = mv.ts >= 0 ? mv.ts : curStartMs;
				var stepIsSkip = !!(pendingCase && pendingCase.isSkip && (targetProg === 0 || (mKey === 'cfop' && targetProg === 1) || (mKey === 'roux' && targetProg === 1)));
				var stepObj = {
					id: info.id,
					label: stepLabel,
					skipTag: skipTag,
					isSkip: stepIsSkip,
					caseSet: pendingCase ? pendingCase.set : null,
					caseId: pendingCase ? pendingCase.id : -1,
					caseName: pendingCase ? pendingCase.name : null,
					collCase: pendingColl,
					moves: curMoves,
					stm: curStm,
					etm: curEtm,
					startMs: curStartMs,
					firstMoveMs: curFirstMs !== null ? curFirstMs : curStartMs,
					endMs: endMs,
					isInspection: false
				};
				steps.push(stepObj);

				// Handle any skipped intermediate stages (OLL Skip, PLL Skip, CMLL Skip, LSE Skip, ZBLL Skip)
				progress--;
				while (progress > curProg) {
					progress--;
					if (mKey === 'cfop' && progress === 1) {
						steps.push({ id: 'oll', label: 'OLL Skip', isSkip: true, moves: [], stm: 0, etm: 0, startMs: endMs, firstMoveMs: endMs, endMs: endMs, isInspection: false });
					} else if (mKey === 'cfop' && progress === 0) {
						steps.push({ id: 'pll', label: 'PLL Skip', isSkip: true, moves: [], stm: 0, etm: 0, startMs: endMs, firstMoveMs: endMs, endMs: endMs, isInspection: false });
					} else if (mKey === 'roux' && progress === 1) {
						steps.push({ id: 'cmll', label: 'CMLL Skip', isSkip: true, moves: [], stm: 0, etm: 0, startMs: endMs, firstMoveMs: endMs, endMs: endMs, isInspection: false });
					} else if (mKey === 'roux' && progress === 0) {
						steps.push({ id: 'lse', label: 'LSE Skip', isSkip: true, moves: [], stm: 0, etm: 0, startMs: endMs, firstMoveMs: endMs, endMs: endMs, isInspection: false });
					} else if (mKey === 'zb' && progress === 0) {
						steps.push({ id: 'zbll', label: 'ZBLL Skip', isSkip: true, moves: [], stm: 0, etm: 0, startMs: endMs, firstMoveMs: endMs, endMs: endMs, isInspection: false });
					} else if (mKey === 'zz' && progress === 0) {
						steps.push({ id: 'll', label: 'LL Skip', isSkip: true, moves: [], stm: 0, etm: 0, startMs: endMs, firstMoveMs: endMs, endMs: endMs, isInspection: false });
					}
				}

				curMoves = [];
				curStartMs = endMs;
				curFirstMs = null;
				curStm = 0;
				curEtm = 0;

				capturePendingCase(progress);
			}
		}

		// Trailing moves (e.g. AUF after PLL/LSE/ZBLL, +2 Stackmat drop 1 HTM from solved, or incomplete/Cross-only solve)
		if (curMoves.length > 0) {
			var lastTs = curMoves[curMoves.length - 1].move.ts;
			var lastStep = steps.length > 0 ? steps[steps.length - 1] : null;
			if (progress === 0 && lastStep && lastStep.id === spec.finalStepId && !lastStep.isSkip) {
				for (var t = 0; t < curMoves.length; t++) lastStep.moves.push(curMoves[t]);
				lastStep.stm += curStm;
				lastStep.etm += curEtm;
				lastStep.endMs = Math.max(lastStep.endMs, lastTs);
			} else if (progress === 1 && isCubieOneHtmFromSolved(cc) && spec.labels[0]) {
				// Stackmat Sim +2 solve ended 1 HTM off solved: keep proper final step label (e.g. "PLL (Ua) (+2)")!
				var finInfo = spec.labels[0];
				var finLbl = (pendingCase ? pendingCase.label : finInfo.label) + ' (+2)';
				steps.push({
					id: finInfo.id,
					label: finLbl,
					skipTag: null,
					isSkip: false,
					caseSet: pendingCase ? pendingCase.set : null,
					caseId: pendingCase ? pendingCase.id : -1,
					caseName: pendingCase ? pendingCase.name : null,
					collCase: pendingColl,
					moves: curMoves,
					stm: curStm,
					etm: curEtm,
					startMs: curStartMs,
					firstMoveMs: curFirstMs !== null ? curFirstMs : curStartMs,
					endMs: Math.max(lastTs, totalTimeMs || lastTs),
					isInspection: false
				});
			} else {
				steps.push({
					id: progress === spec.maxProg - 1 ? (spec.labels[spec.maxProg - 1] ? spec.labels[spec.maxProg - 1].id : 'solve') : 'solve',
					label: progress === 0 ? 'AUF' : 'solve',
					isSkip: false,
					moves: curMoves,
					stm: curStm,
					etm: curEtm,
					startMs: curStartMs,
					firstMoveMs: curFirstMs !== null ? curFirstMs : curStartMs,
					endMs: Math.max(lastTs, totalTimeMs || lastTs),
					isInspection: false
				});
			}
		}

		// Ensure final step end time matches total solve time if available
		var lastExec = null;
		for (var k = steps.length - 1; k >= 0; k--) {
			if (!steps[k].isInspection && steps[k].moves.length > 0) { lastExec = steps[k]; break; }
		}
		if (lastExec && totalTimeMs > lastExec.endMs) {
			lastExec.endMs = totalTimeMs;
		}

		for (var f = 0; f < steps.length; f++) {
			if (!steps[f].isInspection && steps[f].moves && steps[f].moves.length > 0) {
				steps[f].stm = countCanonicalStm(steps[f].moves);
			}
			steps[f].inspMs = Math.max(0, (steps[f].firstMoveMs || steps[f].startMs || 0) - (steps[f].startMs || 0));
			steps[f].execMs = Math.max(0, (steps[f].endMs || 0) - (steps[f].firstMoveMs || steps[f].startMs || 0));
			computeStepFluency(steps[f]);
		}

		return steps;
	}

	/**
	 * Compute active turning time (t_turning) and Fluency (t_turning / t_step * 100%) for a step.
	 * Subtracts both pre-step recognition pause (firstMoveMs - startMs) and any mid-step freeze (>400ms).
	 */
	function computeStepFluency(step) {
		var stepMs = Math.max(0, step.endMs - step.startMs);
		if (step.isInspection || stepMs <= 0 || !step.moves || step.moves.length === 0) {
			step.turnMs = 0;
			step.fluency = null;
			return;
		}
		var pauseMs = Math.max(0, (step.firstMoveMs - step.startMs));
		var prevTs = step.firstMoveMs;
		for (var i = 1; i < step.moves.length; i++) {
			var ts = step.moves[i].move.ts;
			if (ts > prevTs) {
				var gap = ts - prevTs;
				if (gap > 400) pauseMs += (gap - 400);
				prevTs = ts;
			}
		}
		var turnMs = Math.max(0, stepMs - pauseMs);
		// Single-move step credit so a 1-move step doesn't show 0% when firstMoveMs === endMs
		if (step.moves.length === 1 && turnMs === 0 && stepMs > 0) {
			turnMs = Math.min(stepMs, 100);
		}
		step.turnMs = turnMs;
		step.fluency = Math.min(100, Math.max(0, (turnMs / stepMs) * 100));
	}

	function fmtSec(ms) {
		return (Math.max(0, ms) / 1000).toFixed(2);
	}

	function buildCubeDbText(scrambleStr, steps, totalMs, totalStm, totalEtm) {
		var lines = [];
		for (var i = 0; i < steps.length; i++) {
			var st = steps[i];
			var mvStr = st.moves.map(function (x) { return x.move.str; }).join(' ');
			if (st.isInspection) {
				lines.push(mvStr + ' // inspection');
			} else if (st.moves.length === 0) {
				lines.push('// ' + st.label);
			} else {
				var durMs = Math.max(0, st.endMs - st.startMs);
				var tps = durMs > 0 ? (st.stm / (durMs / 1000)).toFixed(2) : '0.00';
				lines.push(mvStr + ' // ' + st.label + ' (' + st.stm + ' | ' + fmtSec(durMs) + 's | ' + tps + ' TPS)');
			}
		}
		var totTps = totalMs > 0 ? (totalStm / (totalMs / 1000)).toFixed(2) : '0.00';
		lines.push('');
		lines.push('// Scramble: ' + (scrambleStr || ''));
		lines.push('// Total: ' + fmtSec(totalMs) + 's | ' + totalStm + ' STM / ' + totalEtm + ' ETM | ' + totTps + ' TPS');
		return lines.join('\n');
	}

	function buildCubeDbAlgOnly(steps) {
		var lines = [];
		for (var i = 0; i < steps.length; i++) {
			var st = steps[i];
			var mvStr = st.moves.map(function (x) { return x.move.str; }).join(' ');
			if (st.isInspection) {
				lines.push(mvStr + ' // inspection');
			} else if (st.moves.length === 0) {
				lines.push('// ' + st.label);
			} else {
				lines.push(mvStr + ' // ' + st.label);
			}
		}
		return lines.join('\n');
	}

	function encodeCubeDbParam(str) {
		return encodeURIComponent(String(str || '').replace(/'/g, '-').replace(/ /g, '_'));
	}

	function buildCubeDbUrl(scrambleStr, steps, totalMs) {
		var alg = buildCubeDbAlgOnly(steps);
		return 'https://cubedb.net/?puzzle=3' +
			'&time=' + encodeURIComponent(fmtSec(totalMs)) +
			'&scramble=' + encodeCubeDbParam(scrambleStr || '') +
			'&alg=' + encodeCubeDbParam(alg);
	}

	function encodeAo1kParam(str) {
		return encodeURIComponent(
			String(str || '')
				.replace(/-/g, '~-')
				.replace(/'/g, '-')
				.replace(/ /g, '_')
		);
	}

	function toAo1kWideNotation(str) {
		return String(str || '').split('\n').map(function (line) {
			var cmtIdx = line.indexOf('//');
			var body = cmtIdx >= 0 ? line.slice(0, cmtIdx) : line;
			var cmt = cmtIdx >= 0 ? line.slice(cmtIdx) : '';
			body = body.replace(/\b([URFDLB])w(?=['2]?(?:\s|$))/g, function (_, face) {
				return face.toLowerCase();
			});
			return body + cmt;
		}).join('\n');
	}

	function buildAo1kUrl(scrambleStr, steps, totalMs, totalStm, tps) {
		var alg = toAo1kWideNotation(buildCubeDbAlgOnly(steps));
		var scr = toAo1kWideNotation(scrambleStr || '');
		var url = 'https://ao1k.com/recon?scramble=' + encodeAo1kParam(scr) +
			'&solution=' + encodeAo1kParam(alg);
		if (typeof totalMs === 'number' && totalMs > 0) {
			url += '&time=' + encodeURIComponent(fmtSec(totalMs));
		}
		if (typeof totalStm === 'number' && totalStm > 0) {
			url += '&stm=' + encodeURIComponent(String(totalStm));
		}
		if (typeof tps === 'number' && isFinite(tps) && tps > 0) {
			url += '&tps=' + encodeURIComponent(tps.toFixed(2));
		}
		return url;
	}

	function countNonInspRotations(seq) {
		var n = 0;
		for (var i = 0; i < seq.length; i++) if (seq[i].isRot && !seq[i].isInspection) n++;
		return n;
	}

	var stmCache = {};
	var stmCacheSize = 0;
	var metricsCache = {};
	var metricsCacheSize = 0;

	function clearStmCache() {
		stmCache = {};
		stmCacheSize = 0;
		metricsCache = {};
		metricsCacheSize = 0;
	}

	function countGenericStm(rawTokens) {
		var stack = [];
		for (var i = 0; i < rawTokens.length; i++) {
			var mv = rawTokens[i].move || rawTokens[i].raw || '';
			if (!mv) continue;
			if (/^([xyz]|\[[urfdlb]\])(['2]?)$/i.test(mv)) {
				stack.push({ base: null, pow: 0 }); // rotation barrier
				continue;
			}
			var m = /^(.+?)(['2]?)$/.exec(mv);
			var base = m ? m[1] : mv;
			var pow = m ? parsePow(m[2]) : 1;
			if (stack.length > 0 && stack[stack.length - 1].base === base) {
				var sum = (stack[stack.length - 1].pow + pow) % 4;
				if (sum === 0) stack.pop();
				else stack[stack.length - 1].pow = sum;
			} else {
				stack.push({ base: base, pow: pow });
			}
		}
		var count = 0;
		for (var k = 0; k < stack.length; k++) if (stack[k].base !== null) count++;
		return count > 0 ? count : -1;
	}

	var BRACKET_ROT_TO_XYZ = {
		'[u]': 'y', '[r]': 'x', '[f]': 'z',
		'[d]': "y'", '[l]': "x'", '[b]': "z'"
	};

	function invertMoveSuffix(suf) {
		if (suf === '2') return '2';
		return suf === "'" ? '' : "'";
	}

	/**
	 * Normalize a single user-entered move token for the Recon Editor.
	 * Enforces canonical Rw/Lw/Uw/Dw/Fw/Bw wide notation (normalizing lowercase r/l/u/d/f/b).
	 */
	function normalizeEditedMoveToken(rawTok) {
		if (!rawTok || typeof rawTok !== 'string') return null;
		var tok = rawTok.trim().replace(/[\u2018\u2019`]/g, "'");
		if (!tok) return null;

		// Bracket rotations [u] [r] [f] [d] [l] [b]
		var bm = /^(\[[urfdlb]\])(['2]|2')?$/i.exec(tok);
		if (bm) {
			var bKey = bm[1].toLowerCase();
			var mapped = BRACKET_ROT_TO_XYZ[bKey];
			if (!mapped) return null;
			var bSuf = bm[2] === "2'" ? '2' : (bm[2] || '');
			var baseR = mapped.charAt(0);
			var baseInv = mapped.length > 1;
			var finalSuf = bSuf;
			if (baseInv) {
				finalSuf = bSuf === '2' ? '2' : invertMoveSuffix(bSuf);
			}
			return { str: baseR + finalSuf, isRot: true };
		}

		// Standard rotations x / y / z
		var rm = /^([xyz])(['2]|2')?$/i.exec(tok);
		if (rm) {
			var rSuf = rm[2] === "2'" ? '2' : (rm[2] || '');
			return { str: rm[1].toLowerCase() + rSuf, isRot: true };
		}

		// Slices M / E / S
		var sm = /^([MES])(['2]|2')?$/.exec(tok);
		if (sm) {
			var sSuf = sm[2] === "2'" ? '2' : (sm[2] || '');
			return { str: sm[1] + sSuf, isRot: false };
		}

		// Wide moves Rw/Lw/Uw/Dw/Fw/Bw OR lowercase r/l/u/d/f/b -> canonical Rw/Lw/Uw/Dw/Fw/Bw
		var wm = /^([URFDLB])w(['2]|2')?$/.exec(tok) || /^([urfdlb])(['2]|2')?$/.exec(tok);
		if (wm) {
			var wSuf = wm[2] === "2'" ? '2' : (wm[2] || '');
			return { str: wm[1].toUpperCase() + 'w' + wSuf, isRot: false };
		}

		// Outer face moves U / R / F / D / L / B
		var om = /^([URFDLB])(['2]|2')?$/.exec(tok);
		if (om) {
			var oSuf = om[2] === "2'" ? '2' : (om[2] || '');
			return { str: om[1] + oSuf, isRot: false };
		}

		return null;
	}

	function parseEditedMovesText(text) {
		var lines = String(text || '').split(/\r?\n/);
		var tokens = [];
		for (var li = 0; li < lines.length; li++) {
			var rawLine = lines[li];
			var cmtIdx = rawLine.indexOf('//');
			var comment = cmtIdx >= 0 ? rawLine.slice(cmtIdx + 2).trim().toLowerCase() : '';
			var body = (cmtIdx >= 0 ? rawLine.slice(0, cmtIdx) : rawLine).trim();
			if (!body) continue;
			var isInspLine = /^inspection\b/.test(comment);
			var parts = body.split(/\s+/);
			for (var pi = 0; pi < parts.length; pi++) {
				var p = parts[pi];
				if (!p) continue;
				var norm = normalizeEditedMoveToken(p);
				if (!norm) {
					return { ok: false, invalidToken: p, tokens: [] };
				}
				tokens.push({ str: norm.str, isRot: norm.isRot, isInspHint: isInspLine });
			}
		}
		return { ok: true, tokens: tokens, invalidToken: null };
	}

	function assignTimestampsToEditedRange(newTokens, origSlice, fallbackStartTs, fallbackEndTs, forceInspection) {
		var n = newTokens.length;
		if (n === 0) return [];
		var m = origSlice ? origSlice.length : 0;
		var t0 = m > 0 ? Math.max(0, origSlice[0].ts || 0) : Math.max(0, fallbackStartTs || 0);
		var t1 = m > 0 ? Math.max(t0, origSlice[m - 1].ts || 0) : Math.max(t0, fallbackEndTs || t0);
		var out = new Array(n);
		for (var i = 0; i < n; i++) {
			var ts;
			if (forceInspection) {
				ts = 0;
			} else if (m === n) {
				ts = Math.max(0, origSlice[i].ts || 0);
			} else if (n === 1) {
				ts = t1;
			} else {
				ts = Math.round(t0 + (i / (n - 1)) * (t1 - t0));
			}
			out[i] = {
				str: newTokens[i].str,
				isRot: !!newTokens[i].isRot,
				ts: ts,
				isInspection: !!forceInspection
			};
		}
		return out;
	}

	// --- Exact 24 x 54 Move Conjugation Table (built lazily from mathlib.CubieCube) ---
	var _conjTableCache = null;
	var _rotInvCache = null;

	function getRotInvTable() {
		if (_rotInvCache) return _rotInvCache;
		if (typeof mathlib === 'undefined' || !mathlib.CubieCube || !mathlib.CubieCube.rotMult) return null;
		var rm = mathlib.CubieCube.rotMult;
		var inv = new Array(24);
		for (var a = 0; a < 24; a++) {
			for (var b = 0; b < 24; b++) {
				if (rm[a][b] === 0) { inv[a] = b; break; }
			}
		}
		_rotInvCache = inv;
		return inv;
	}

	function getMoveConjTable() {
		if (_conjTableCache) return _conjTableCache;
		if (typeof mathlib === 'undefined' || !mathlib.CubieCube || !mathlib.CubieCube.rot2str) return null;
		var CC = mathlib.CubieCube;
		var allMoves = [];
		var sufList = ['', "'", '2'];
		var groups = [
			{ cls: 'outer', bases: ['U', 'R', 'F', 'D', 'L', 'B'] },
			{ cls: 'wide', bases: ['Rw', 'Lw', 'Uw', 'Dw', 'Fw', 'Bw'] },
			{ cls: 'slice', bases: ['M', 'E', 'S'] },
			{ cls: 'rot', bases: ['x', 'y', 'z'] }
		];
		var mClass = {};
		for (var g = 0; g < groups.length; g++) {
			for (var bi = 0; bi < groups[g].bases.length; bi++) {
				for (var si = 0; si < sufList.length; si++) {
					var mv = groups[g].bases[bi] + sufList[si];
					allMoves.push(mv);
					mClass[mv] = groups[g].cls;
				}
			}
		}

		var baseC = new CC();
		baseC.ori = 0;
		var seedScr = ['R', 'U', "F'", 'D2', 'L', "B'", 'U2', "R'"];
		for (var s = 0; s < seedScr.length; s++) baseC.selfMoveStr(seedScr[s], false);

		var mInfo = {};
		for (var i = 0; i < allMoves.length; i++) {
			var m = allMoves[i];
			var c = new CC();
			c.init(baseC.ca, baseC.ea);
			c.ori = 0;
			c.selfMoveStr(m, false);
			mInfo[m] = { c: c, ori: c.ori, cls: mClass[m] };
		}

		var table = new Array(24);
		for (var d = 0; d < 24; d++) {
			var rStr = CC.rot2str[d] || '';
			var rParts = rStr ? rStr.trim().split(/\s+/) : [];
			var map = {};
			for (var mi = 0; mi < allMoves.length; mi++) {
				var mv0 = allMoves[mi];
				var target = new CC();
				target.init(baseC.ca, baseC.ea);
				target.ori = d;
				target.selfMoveStr(mv0, false);
				var found = mv0;
				for (var ci = 0; ci < allMoves.length; ci++) {
					var cand = allMoves[ci];
					if (mInfo[cand].cls !== mInfo[mv0].cls) continue;
					if (!mInfo[cand].c.isEqual(target)) continue;
					var cChk = new CC();
					cChk.ori = mInfo[cand].ori;
					for (var rp = 0; rp < rParts.length; rp++) {
						if (rParts[rp]) cChk.selfMoveStr(rParts[rp], false);
					}
					if (cChk.ori === target.ori) {
						found = cand;
						break;
					}
				}
				map[mv0] = found;
			}
			table[d] = map;
		}
		_conjTableCache = table;
		return table;
	}

	function conjugateMoveByOriDelta(moveStr, oriOld, oriNew) {
		if (!moveStr || oriOld === oriNew) return moveStr;
		var tbl = getMoveConjTable();
		var inv = getRotInvTable();
		if (!tbl || !inv || !mathlib.CubieCube || !mathlib.CubieCube.rotMult) return moveStr;
		var d = mathlib.CubieCube.rotMult[oriOld][inv[oriNew]];
		var norm = normalizeEditedMoveToken(moveStr);
		var key = norm ? norm.str : moveStr;
		return (tbl[d] && tbl[d][key]) ? tbl[d][key] : key;
	}

	function conjugateMoveSliceByOriDelta(movesSlice, oriOld, oriNew) {
		if (!movesSlice || !movesSlice.length) return [];
		if (oriOld === oriNew) {
			return movesSlice.map(function (m) {
				return { str: m.str, isRot: !!m.isRot, ts: m.ts, isInspection: !!m.isInspection };
			});
		}
		var tbl = getMoveConjTable();
		var inv = getRotInvTable();
		var d = (tbl && inv && mathlib.CubieCube && mathlib.CubieCube.rotMult)
			? mathlib.CubieCube.rotMult[oriOld][inv[oriNew]] : 0;
		var map = (tbl && tbl[d]) ? tbl[d] : null;
		return movesSlice.map(function (m) {
			var norm = normalizeEditedMoveToken(m.str);
			var key = norm ? norm.str : m.str;
			var nextStr = (map && map[key]) ? map[key] : key;
			return {
				str: nextStr,
				isRot: isRotationMove(nextStr),
				ts: m.ts,
				isInspection: !!m.isInspection
			};
		});
	}

	function evalMovesCubieAndOri(scrambleStr, moveList) {
		var CC = mathlib.CubieCube;
		var c = new CC();
		c.ori = 0;
		var sp = String(scrambleStr || '').trim().split(/\s+/);
		for (var s = 0; s < sp.length; s++) {
			if (sp[s]) c.selfMoveStr(toCubieMoveStr(sp[s]), false);
		}
		for (var i = 0; i < (moveList || []).length; i++) {
			var tok = typeof moveList[i] === 'string' ? moveList[i] : moveList[i].str;
			if (tok) c.selfMoveStr(toCubieMoveStr(tok), false);
		}
		return { c: c, ori: c.ori };
	}

	/**
	 * Replace a single rotation move at `moveGlobalIdx` with `newRotStr` (or remove it when `newRotStr === ''`)
	 * and automatically conjugate ALL following moves so the physical solve stays 100% identical!
	 * Example: changing `y` -> `y'` automatically turns subsequent `R` -> `L`, `Rw` -> `Lw`, `M'` -> `M`, etc.
	 */
	function replaceRotationAndConjugateTail(rec, moveGlobalIdx, newRotStr) {
		if (!rec || !Array.isArray(rec.moves) || moveGlobalIdx < 0 || moveGlobalIdx >= rec.moves.length) {
			return { ok: false, error: 'invalid_index', moves: null };
		}
		var targetMv = rec.moves[moveGlobalIdx];
		if (!targetMv || !targetMv.isRot) {
			return { ok: false, error: 'not_rotation', moves: null };
		}
		var cleanRot = String(newRotStr || '').trim();
		var newRotObj = null;
		if (cleanRot) {
			var norm = normalizeEditedMoveToken(cleanRot);
			if (!norm || !norm.isRot) {
				return { ok: false, error: 'invalid_token', invalidToken: cleanRot, moves: null };
			}
			newRotObj = {
				str: norm.str,
				isRot: true,
				ts: targetMv.ts,
				isInspection: !!targetMv.isInspection
			};
		}

		var prefix = rec.moves.slice(0, moveGlobalIdx);
		var tail = rec.moves.slice(moveGlobalIdx + 1);
		var stOld = evalMovesCubieAndOri(rec.scramble, prefix.concat([targetMv]));
		var stNew = evalMovesCubieAndOri(rec.scramble, newRotObj ? prefix.concat([newRotObj]) : prefix);
		var conjTail = conjugateMoveSliceByOriDelta(tail, stOld.ori, stNew.ori);

		var nextMoves = prefix.map(function (m) {
			return { str: m.str, isRot: !!m.isRot, ts: m.ts, isInspection: !!m.isInspection };
		});
		if (newRotObj) nextMoves.push(newRotObj);
		for (var i = 0; i < conjTail.length; i++) nextMoves.push(conjTail[i]);

		if (!nextMoves.length || !verifyEquivalence(rec.scramble, rec.rawTokens, nextMoves)) {
			return { ok: false, error: 'mismatch', moves: nextMoves };
		}
		return { ok: true, error: null, moves: nextMoves };
	}

	function buildEditedMovesForStepReplace(rec, stepIndex, newLineText) {
		if (!rec || !rec.steps || stepIndex < 0 || stepIndex >= rec.steps.length) {
			return { ok: false, error: 'invalid_step', moves: null };
		}
		var parsed = parseEditedMovesText(newLineText);
		if (!parsed.ok) {
			return { ok: false, error: 'invalid_token', invalidToken: parsed.invalidToken, moves: null };
		}
		var step = rec.steps[stepIndex];
		var isInspStep = !!step.isInspection;
		if (isInspStep) {
			for (var k = 0; k < parsed.tokens.length; k++) {
				if (!parsed.tokens[k].isRot) {
					return { ok: false, error: 'invalid_token', invalidToken: parsed.tokens[k].str, moves: null };
				}
			}
		}

		// Locate exact slice in rec.moves belonging to this step
		var origMoves = rec.moves || [];
		var startIdx = origMoves.length;
		var endIdx = -1;
		if (step.moves && step.moves.length > 0) {
			startIdx = step.moves[0].globalIdx;
			endIdx = step.moves[step.moves.length - 1].globalIdx;
		} else {
			// Empty step (e.g. skipped step or empty inspection): find insertion boundary from neighboring steps
			var insertAt = 0;
			for (var s = 0; s < stepIndex; s++) {
				var prevSt = rec.steps[s];
				if (prevSt && prevSt.moves && prevSt.moves.length > 0) {
					insertAt = prevSt.moves[prevSt.moves.length - 1].globalIdx + 1;
				}
			}
			startIdx = insertAt;
			endIdx = insertAt - 1;
		}

		var prefix = origMoves.slice(0, startIdx);
		var origSlice = endIdx >= startIdx ? origMoves.slice(startIdx, endIdx + 1) : [];
		var tail = origMoves.slice(endIdx + 1);
		var fbStart = startIdx > 0 ? (origMoves[startIdx - 1].ts || 0) : (step.startMs || 0);
		var fbEnd = (endIdx + 1 < origMoves.length) ? (origMoves[endIdx + 1].ts || fbStart) : (step.endMs || rec.totalMs || fbStart);
		var replaced = assignTimestampsToEditedRange(parsed.tokens, origSlice, fbStart, fbEnd, isInspStep);

		// If the edited step reaches the same cubie state with a different ending orientation
		// (e.g. user added/changed/removed a rotation inside this step or inspection),
		// automatically conjugate all subsequent steps so they stay aligned!
		var adjTail = tail;
		var stOrigAfter = evalMovesCubieAndOri(rec.scramble, prefix.concat(origSlice));
		var stNewAfter = evalMovesCubieAndOri(rec.scramble, prefix.concat(replaced));
		if (stOrigAfter.c.isEqual(stNewAfter.c) && stOrigAfter.ori !== stNewAfter.ori) {
			adjTail = conjugateMoveSliceByOriDelta(tail, stOrigAfter.ori, stNewAfter.ori);
		}

		var candidate = prefix.concat(replaced, adjTail);
		if (!candidate.length) {
			return { ok: false, error: 'mismatch', moves: null };
		}
		var valid = verifyEquivalence(rec.scramble, rec.rawTokens, candidate);
		if (!valid) {
			return { ok: false, error: 'mismatch', moves: candidate };
		}
		return { ok: true, error: null, moves: candidate, autoConjugated: stOrigAfter.ori !== stNewAfter.ori };
	}

	function buildEditedMovesFromFullText(rec, fullText) {
		if (!rec) return { ok: false, error: 'invalid_rec', moves: null };
		var parsed = parseEditedMovesText(fullText);
		if (!parsed.ok) {
			return { ok: false, error: 'invalid_token', invalidToken: parsed.invalidToken, moves: null };
		}
		var toks = parsed.tokens;
		if (!toks.length) {
			return { ok: false, error: 'mismatch', moves: null };
		}
		var orig = rec.moves || [];
		var hadInsp = orig.length > 0 && !!orig[0].isInspection;

		// Preserve leading inspection rotations when tagged with // inspection or originally present
		var inspEnd = 0;
		while (inspEnd < toks.length && toks[inspEnd].isRot && (toks[inspEnd].isInspHint || hadInsp)) {
			inspEnd++;
		}
		var origInspEnd = 0;
		while (origInspEnd < orig.length && orig[origInspEnd].isInspection) origInspEnd++;

		var outInsp = [];
		for (var ii = 0; ii < inspEnd; ii++) {
			outInsp.push({ str: toks[ii].str, isRot: true, ts: 0, isInspection: true });
		}

		var bodyToks = toks.slice(inspEnd);
		var origBody = orig.slice(origInspEnd);

		// Longest common prefix & suffix match to keep exact original timestamps outside edited chunks
		var pfx = 0;
		while (pfx < bodyToks.length && pfx < origBody.length && bodyToks[pfx].str === origBody[pfx].str) pfx++;
		var sfx = 0;
		while (sfx < (bodyToks.length - pfx) && sfx < (origBody.length - pfx) &&
			bodyToks[bodyToks.length - 1 - sfx].str === origBody[origBody.length - 1 - sfx].str) {
			sfx++;
		}

		var outBody = [];
		for (var a = 0; a < pfx; a++) {
			outBody.push({ str: bodyToks[a].str, isRot: bodyToks[a].isRot, ts: origBody[a].ts, isInspection: false });
		}
		var midNew = bodyToks.slice(pfx, bodyToks.length - sfx);
		var midOrig = origBody.slice(pfx, origBody.length - sfx);
		var fbT0 = pfx > 0 ? origBody[pfx - 1].ts : 0;
		var fbT1 = sfx > 0 ? origBody[origBody.length - sfx].ts : (rec.totalMs || fbT0);
		var outMid = assignTimestampsToEditedRange(midNew, midOrig, fbT0, fbT1, false);
		for (var b = 0; b < outMid.length; b++) outBody.push(outMid[b]);
		for (var c = origBody.length - sfx; c < origBody.length; c++) {
			var bIdx = bodyToks.length - (origBody.length - c);
			outBody.push({ str: bodyToks[bIdx].str, isRot: bodyToks[bIdx].isRot, ts: origBody[c].ts, isInspection: false });
		}

		var candidate = outInsp.concat(outBody);
		var valid = verifyEquivalence(rec.scramble, rec.rawTokens, candidate);
		if (!valid) {
			return { ok: false, error: 'mismatch', moves: candidate };
		}
		return { ok: true, error: null, moves: candidate };
	}

	// =========================================================================
	// Smart Auto-Fix / "Did you mean...?" Engine for Recon Edit Mode
	// =========================================================================
	var SMART_CANDIDATE_MOVES = [
		'U', "U'", 'U2', 'R', "R'", 'R2', 'F', "F'", 'F2',
		'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2',
		'Rw', "Rw'", 'Rw2', 'Lw', "Lw'", 'Lw2', 'Uw', "Uw'", 'Uw2',
		'Dw', "Dw'", 'Fw', "Fw'", 'Bw', "Bw'",
		'M', "M'", 'M2', 'S', "S'", 'E', "E'",
		'y', "y'", 'y2', 'x', "x'", 'x2', 'z', "z'", 'z2'
	];
	var SMART_ROTS = ['y', "y'", 'y2', 'x', "x'", 'x2', 'z', "z'", 'z2'];

	function autoCleanReconLine(line) {
		var cIdx = line.indexOf('//');
		var code = cIdx >= 0 ? line.slice(0, cIdx) : line;
		var cmt = cIdx >= 0 ? line.slice(cIdx) : '';
		code = code.replace(/[’‘′`´]/g, "'").replace(/''/g, '2');
		var parts = code.trim().split(/\s+/).filter(Boolean);
		var out = [];
		for (var i = 0; i < parts.length; i++) {
			var norm = normalizeEditedMoveToken(parts[i]);
			if (norm) {
				out.push(norm.str);
			} else {
				// Try splitting glued tokens like RUR'U' or rUR'U'r' or y2RU'R'
				var matches = parts[i].match(/[RLUDFBrludfb][wW]?[2']?|[MESmes][2']?|[xyzXYZ][2']?/g);
				if (matches && matches.join('') === parts[i]) {
					for (var m = 0; m < matches.length; m++) {
						var nm = normalizeEditedMoveToken(matches[m]);
						if (nm) out.push(nm.str);
					}
				} else {
					return null;
				}
			}
		}
		var cleanedCode = out.join(' ');
		return cmt ? (cleanedCode ? (cleanedCode + ' ' + cmt) : cmt) : cleanedCode;
	}

	function autoCleanReconText(rawText) {
		var lines = String(rawText || '').split(/\r?\n/);
		var outLines = [];
		for (var i = 0; i < lines.length; i++) {
			var cl = autoCleanReconLine(lines[i]);
			if (cl === null) return null;
			outLines.push(cl);
		}
		return outLines.join('\n');
	}

	function getSameFaceVariants(mvStr) {
		var m = /^([RLUDFB])(w)?([2']?)$/.exec(mvStr);
		if (m) {
			var f = m[1];
			var sufs = ['', "'", '2'];
			var out = [];
			for (var i = 0; i < sufs.length; i++) {
				var a = f + sufs[i];
				var b = f + 'w' + sufs[i];
				if (a !== mvStr) out.push(a);
				if (b !== mvStr) out.push(b);
			}
			return out;
		}
		var ms = /^([MESxyz])([2']?)$/.exec(mvStr);
		if (ms) {
			var base = ms[1];
			var sufs2 = ['', "'", '2'];
			var out2 = [];
			for (var j = 0; j < sufs2.length; j++) {
				var v = base + sufs2[j];
				if (v !== mvStr) out2.push(v);
			}
			return out2;
		}
		return [];
	}

	function evalFromCubieState(startC, startOri, moveStrs) {
		var CC = mathlib.CubieCube;
		var c = new CC();
		c.init(startC.ca, startC.ea);
		c.ori = startOri;
		for (var i = 0; i < moveStrs.length; i++) {
			if (moveStrs[i]) c.selfMoveStr(toCubieMoveStr(moveStrs[i]), false);
		}
		return c;
	}

	function suggestReconEditFixForStep(rec, stepIndex, rawText) {
		if (!rec || !rec.steps || stepIndex < 0 || stepIndex >= rec.steps.length) return null;
		var step = rec.steps[stepIndex];
		var isInspStep = !!step.isInspection;

		// 1) Try cleaning glued spacing / apostrophes / notation first
		var cleaned = autoCleanReconLine(String(rawText || ''));
		if (cleaned !== null && cleaned.trim() !== String(rawText || '').trim()) {
			var resClean = buildEditedMovesForStepReplace(rec, stepIndex, cleaned);
			if (resClean.ok) {
				return { suggestedText: cleaned, moves: resClean.moves, reasonKey: 'format', detail: '' };
			}
		}
		var workingText = cleaned !== null ? cleaned : String(rawText || '');
		var parsed = parseEditedMovesText(workingText);
		if (!parsed.ok) return null;
		var toks = parsed.tokens.map(function (t) { return t.str; });
		if (isInspStep) return null;

		var origMoves = rec.moves || [];
		var startIdx = origMoves.length;
		var endIdx = -1;
		if (step.moves && step.moves.length > 0) {
			startIdx = step.moves[0].globalIdx;
			endIdx = step.moves[step.moves.length - 1].globalIdx;
		} else {
			var insertAt = 0;
			for (var s = 0; s < stepIndex; s++) {
				var prevSt = rec.steps[s];
				if (prevSt && prevSt.moves && prevSt.moves.length > 0) {
					insertAt = prevSt.moves[prevSt.moves.length - 1].globalIdx + 1;
				}
			}
			startIdx = insertAt;
			endIdx = insertAt - 1;
		}
		var prefix = origMoves.slice(0, startIdx);
		var origSlice = endIdx >= startIdx ? origMoves.slice(startIdx, endIdx + 1) : [];
		var stStart = evalMovesCubieAndOri(rec.scramble, prefix);
		var stTarget = evalMovesCubieAndOri(rec.scramble, prefix.concat(origSlice));

		function checkCand(candToks, reasonKey, detail) {
			var c = evalFromCubieState(stStart.c, stStart.ori, candToks);
			if (!c.isEqual(stTarget.c)) return null;
			var candText = candToks.join(' ');
			var res = buildEditedMovesForStepReplace(rec, stepIndex, candText);
			if (!res.ok) return null;
			return {
				suggestedText: candText,
				moves: res.moves,
				reasonKey: reasonKey,
				detail: detail || '',
				autoConjugated: !!res.autoConjugated
			};
		}

		var hit = null;
		// 2) Missing leading rotation (e.g. user wrote R U R' instead of y' R U R' / F U F')
		if (toks.length > 0) {
			for (var ri = 0; ri < SMART_ROTS.length; ri++) {
				hit = checkCand([SMART_ROTS[ri]].concat(toks), 'leading_rot', SMART_ROTS[ri]);
				if (hit) return hit;
			}
		}
		// 3) Single same-face modifier / wide typo (e.g. R -> R', U -> U2, R -> Rw)
		for (var i = 0; i < toks.length; i++) {
			var vars = getSameFaceVariants(toks[i]);
			for (var vi = 0; vi < vars.length; vi++) {
				var c1 = toks.slice();
				c1[i] = vars[vi];
				hit = checkCand(c1, 'modifier', toks[i] + ' → ' + vars[vi]);
				if (hit) return hit;
			}
		}
		// 4) Adjacent transposition (swapped two neighboring moves)
		for (var ti = 0; ti + 1 < toks.length; ti++) {
			if (toks[ti] === toks[ti + 1]) continue;
			var c2 = toks.slice();
			c2[ti] = toks[ti + 1];
			c2[ti + 1] = toks[ti];
			hit = checkCand(c2, 'swap', toks[ti] + ' ' + toks[ti + 1] + ' → ' + toks[ti + 1] + ' ' + toks[ti]);
			if (hit) return hit;
		}
		// 5) Delete 1 extra move (from end first)
		if (toks.length > 1) {
			for (var di = toks.length - 1; di >= 0; di--) {
				var c3 = toks.slice(0, di).concat(toks.slice(di + 1));
				hit = checkCand(c3, 'delete', toks[di]);
				if (hit) return hit;
			}
		}
		// 6) Insert 1 missing move (check end first, then backwards; cap for long lines to keep <5ms)
		if (toks.length <= 22) {
			for (var pos = toks.length; pos >= 0; pos--) {
				for (var ci = 0; ci < SMART_CANDIDATE_MOVES.length; ci++) {
					var ins = SMART_CANDIDATE_MOVES[ci];
					var c4 = toks.slice(0, pos).concat([ins], toks.slice(pos));
					hit = checkCand(c4, 'insert', ins);
					if (hit) return hit;
				}
			}
		}
		// 7) Substitute any 1 wrong move with another move
		if (toks.length <= 22) {
			for (var si = 0; si < toks.length; si++) {
				for (var sci = 0; sci < SMART_CANDIDATE_MOVES.length; sci++) {
					var rep = SMART_CANDIDATE_MOVES[sci];
					if (rep === toks[si]) continue;
					var c5 = toks.slice();
					c5[si] = rep;
					hit = checkCand(c5, 'replace', toks[si] + ' → ' + rep);
					if (hit) return hit;
				}
			}
		}
		// 8) Leading rotation + 1 trailing AUF
		if (toks.length > 0 && toks.length <= 16) {
			var aufList = ['U', "U'", 'U2'];
			for (var r2 = 0; r2 < SMART_ROTS.length; r2++) {
				for (var a2 = 0; a2 < aufList.length; a2++) {
					hit = checkCand([SMART_ROTS[r2]].concat(toks, [aufList[a2]]), 'leading_rot', SMART_ROTS[r2] + ' … ' + aufList[a2]);
					if (hit) return hit;
				}
			}
		}
		return null;
	}

	function rebuildFullTextWithTokens(origFullText, newTokenStrs) {
		var lines = String(origFullText || '').split(/\r?\n/);
		var lineMeta = [];
		var totalOrig = 0;
		for (var i = 0; i < lines.length; i++) {
			var ln = lines[i];
			var cIdx = ln.indexOf('//');
			var code = cIdx >= 0 ? ln.slice(0, cIdx) : ln;
			var cmt = cIdx >= 0 ? ln.slice(cIdx) : '';
			var p = parseEditedMovesText(code);
			var cnt = p.ok ? p.tokens.length : 0;
			lineMeta.push({ cnt: cnt, cmt: cmt, raw: ln });
			totalOrig += cnt;
		}
		if (lineMeta.length === 0) return newTokenStrs.join(' ');
		// Distribute tokens back across original lines preserving comments
		var out = [];
		var cursor = 0;
		var delta = newTokenStrs.length - totalOrig;
		for (var li = 0; li < lineMeta.length; li++) {
			var take = lineMeta[li].cnt;
			if (li === lineMeta.length - 1) {
				take = Math.max(0, newTokenStrs.length - cursor);
			} else if (delta !== 0 && take > 0 && li === lineMeta.length - 1) {
				take = Math.max(0, take + delta);
			}
			var slice = newTokenStrs.slice(cursor, cursor + take);
			cursor += take;
			var txt = slice.join(' ');
			if (lineMeta[li].cmt) {
				out.push(txt ? (txt + ' ' + lineMeta[li].cmt) : lineMeta[li].cmt);
			} else if (txt) {
				out.push(txt);
			}
		}
		if (cursor < newTokenStrs.length) {
			var rem = newTokenStrs.slice(cursor).join(' ');
			if (out.length > 0) out[out.length - 1] = out[out.length - 1] + ' ' + rem;
			else out.push(rem);
		}
		return out.join('\n');
	}

	function suggestReconEditFixForFullText(rec, rawText) {
		if (!rec) return null;
		// 1) Try cleaning glued tokens / apostrophes / notation first
		var cleaned = autoCleanReconText(rawText);
		if (cleaned !== null && cleaned.trim() !== String(rawText || '').trim()) {
			var resClean = buildEditedMovesFromFullText(rec, cleaned);
			if (resClean.ok) {
				return { suggestedText: cleaned, moves: resClean.moves, reasonKey: 'format', detail: '' };
			}
		}
		var workingText = cleaned !== null ? cleaned : String(rawText || '');
		var parsed = parseEditedMovesText(workingText);
		if (!parsed.ok || !parsed.tokens.length) return null;

		var toks = parsed.tokens.map(function (t) { return t.str; });
		var origStrs = (rec.moves || []).map(function (m) { return m.str; });
		var targetEnd = evalMovesCubieAndOri(rec.scramble, rec.moves || []);
		var scrState = evalMovesCubieAndOri(rec.scramble, []);

		// Find diff window between user's edited full text and original rec.moves
		var pfx = 0;
		while (pfx < toks.length && pfx < origStrs.length && toks[pfx] === origStrs[pfx]) pfx++;
		var sfx = 0;
		while (sfx < (toks.length - pfx) && sfx < (origStrs.length - pfx) &&
			toks[toks.length - 1 - sfx] === origStrs[origStrs.length - 1 - sfx]) {
			sfx++;
		}

		function verifyFullCand(candToks, reasonKey, detail) {
			var c = evalFromCubieState(scrState.c, scrState.ori, candToks);
			if (!c.isEqual(targetEnd.c)) return null;
			var rebuilt = rebuildFullTextWithTokens(workingText, candToks);
			var res = buildEditedMovesFromFullText(rec, rebuilt);
			if (!res.ok) return null;
			return { suggestedText: rebuilt, moves: res.moves, reasonKey: reasonKey, detail: detail || '' };
		}

		// 2) Auto-conjugate tail after an orientation change (e.g. user changed/deleted a y/x/z rotation or wide move in Text mode!)
		var tbl = getMoveConjTable();
		if (tbl && pfx < toks.length) {
			var splitMax = Math.min(toks.length - 1, pfx + 5);
			var splitMin = Math.max(0, pfx - 1);
			for (var sp = splitMin; sp <= splitMax; sp++) {
				var prefToks = toks.slice(0, sp + 1);
				var tailToks = toks.slice(sp + 1);
				if (!tailToks.length) continue;
				var prefState = evalFromCubieState(scrState.c, scrState.ori, prefToks);
				for (var d = 1; d < 24; d++) {
					var map = tbl[d];
					if (!map) continue;
					var conjTail = new Array(tailToks.length);
					for (var ti = 0; ti < tailToks.length; ti++) {
						conjTail[ti] = map[tailToks[ti]] || tailToks[ti];
					}
					var cEnd = evalFromCubieState(prefState, prefState.ori, conjTail);
					if (cEnd.isEqual(targetEnd.c)) {
						var hitConj = verifyFullCand(prefToks.concat(conjTail), 'conjugate_tail', '');
						if (hitConj) return hitConj;
					}
				}
			}
		}

		// 3) Single-edit repair focused around the user's edited region
		var winLo = Math.max(0, pfx - 2);
		var winHi = Math.min(toks.length, toks.length - sfx + 2);
		var hit = null;

		// 3a) Same-face modifier / wide typo in edited window
		for (var i = winLo; i < winHi; i++) {
			var vars = getSameFaceVariants(toks[i]);
			for (var vi = 0; vi < vars.length; vi++) {
				var c1 = toks.slice();
				c1[i] = vars[vi];
				hit = verifyFullCand(c1, 'modifier', toks[i] + ' → ' + vars[vi]);
				if (hit) return hit;
			}
		}
		// 3b) Adjacent swap in edited window
		for (var sw = winLo; sw + 1 < winHi; sw++) {
			if (toks[sw] === toks[sw + 1]) continue;
			var c2 = toks.slice();
			c2[sw] = toks[sw + 1];
			c2[sw + 1] = toks[sw];
			hit = verifyFullCand(c2, 'swap', toks[sw] + ' ' + toks[sw + 1] + ' → ' + toks[sw + 1] + ' ' + toks[sw]);
			if (hit) return hit;
		}
		// 3c) Delete 1 extra move in edited window
		if (toks.length > 1) {
			for (var di = winHi - 1; di >= winLo; di--) {
				var c3 = toks.slice(0, di).concat(toks.slice(di + 1));
				hit = verifyFullCand(c3, 'delete', toks[di]);
				if (hit) return hit;
			}
		}
		// 3d) Insert 1 missing move in edited window (bounded to <=10 positions for speed)
		if (winHi - winLo <= 10) {
			for (var pos = winHi; pos >= winLo; pos--) {
				for (var ci = 0; ci < SMART_CANDIDATE_MOVES.length; ci++) {
					var ins = SMART_CANDIDATE_MOVES[ci];
					var c4 = toks.slice(0, pos).concat([ins], toks.slice(pos));
					hit = verifyFullCand(c4, 'insert', ins);
					if (hit) return hit;
				}
			}
			// 3e) Replace 1 wrong move in edited window
			for (var si = winLo; si < winHi; si++) {
				for (var sci = 0; sci < SMART_CANDIDATE_MOVES.length; sci++) {
					var rep = SMART_CANDIDATE_MOVES[sci];
					if (rep === toks[si]) continue;
					var c5 = toks.slice();
					c5[si] = rep;
					hit = verifyFullCand(c5, 'replace', toks[si] + ' → ' + rep);
					if (hit) return hit;
				}
			}
		}
		return null;
	}

	function loadSavedEditedMoves(scrambleStr, rawSolStr, rawTokens) {
		if (!CSTPP.getReconEdit || !rawSolStr) return null;
		var saved = CSTPP.getReconEdit(scrambleStr, rawSolStr);
		if (!saved || !Array.isArray(saved.moves) || !saved.moves.length) return null;
		var out = [];
		for (var i = 0; i < saved.moves.length; i++) {
			var m = saved.moves[i];
			if (!m || !m.s) continue;
			var norm = normalizeEditedMoveToken(m.s);
			if (!norm) return null;
			out.push({
				str: norm.str,
				isRot: norm.isRot,
				ts: Math.max(0, Math.round(m.t || 0)),
				isInspection: !!m.i
			});
		}
		if (!out.length) return null;
		if (rawTokens && rawTokens.length && !verifyEquivalence(scrambleStr, rawTokens, out)) return null;
		return out;
	}

	function getReconEditCacheSig(scrambleStr, rawSolStr) {
		if (!CSTPP.getReconEdit || !rawSolStr) return '';
		var saved = CSTPP.getReconEdit(scrambleStr, rawSolStr);
		if (!saved || !Array.isArray(saved.moves) || !saved.moves.length) return '';
		var s = '';
		for (var i = 0; i < saved.moves.length; i++) s += saved.moves[i].s;
		return '|e' + saved.moves.length + '_' + s.length;
	}

	function resolveReconMoves(scrambleStr, rawTokens, gyroLog, rawSolStr) {
		var savedEdited = loadSavedEditedMoves(scrambleStr, rawSolStr, rawTokens);
		if (savedEdited) {
			return { reconMoves: savedEdited, sourceMode: 'edited' };
		}
		var hasNonOuter = false;
		for (var t = 0; t < rawTokens.length; t++) {
			if (parseOuterMoveIdx(rawTokens[t].move) < 0) { hasNonOuter = true; break; }
		}
		var reconMoves = null;
		var sourceMode = 'auto';
		if (hasNonOuter) {
			reconMoves = optimizeReconRotations(buildPreservedMoves(rawTokens));
			sourceMode = 'vcube';
		} else if (gyroLog && gyroLog.oris && gyroLog.oris.length > 0) {
			var gyroCand = buildGyroMoves(rawTokens, gyroLog);
			if (gyroCand && verifyEquivalence(scrambleStr, rawTokens, gyroCand)) {
				var rotCnt = countNonInspRotations(gyroCand);
				if (!(rotCnt > 10 && rotCnt > rawTokens.length * 0.25)) {
					reconMoves = gyroCand;
					sourceMode = 'gyro';
				}
			}
		}
		if (!reconMoves) {
			var infCand = buildInferredMoves(scrambleStr, rawTokens);
			if (infCand && verifyEquivalence(scrambleStr, rawTokens, infCand)) {
				reconMoves = infCand;
				sourceMode = 'auto';
			}
		}
		if (!reconMoves) {
			reconMoves = buildPreservedMoves(rawTokens);
			sourceMode = 'raw';
		}
		return { reconMoves: reconMoves, sourceMode: sourceMode };
	}

	function resolveReconExecMs(rawSolStr, solveMs, timeObj, scrambleStr) {
		if (!(typeof solveMs === 'number' && solveMs > 0) || !CSTPP.getSolveInsp) return solveMs;
		var lookupRow = timeObj || (rawSolStr ? [[0, solveMs], scrambleStr || '', '', 0, [rawSolStr]] : null);
		if (!lookupRow) return solveMs;
		var savedInsp = CSTPP.getSolveInsp(lookupRow);
		if (savedInsp > 0 && solveMs > savedInsp + 50) {
			var rawToksChk = parseRawTimedMoves(rawSolStr);
			var lastRawTsChk = rawToksChk.length > 0 ? Math.max(0, rawToksChk[rawToksChk.length - 1].ts || 0) : 0;
			var inspInTimeOn = !!(CSTPP.isInspInSolveTimeEnabled && CSTPP.isInspInSolveTimeEnabled());
			var minExcess = inspInTimeOn ? Math.max(0, savedInsp - 100) : Math.max(savedInsp - 100, 800);
			if (lastRawTsChk > 0 && (solveMs - lastRawTsChk) >= minExcess && (solveMs - savedInsp) >= lastRawTsChk - 50) {
				return Math.max(lastRawTsChk, solveMs - savedInsp);
			}
		}
		return solveMs;
	}

	/**
	 * Lightweight STM move counter for csTimer's stats selector (replaces HTM).
	 * Runs the exact same move/slice/wide pipeline as reconstructSolve(), but skips
	 * 60fps quaternion frame unpacking, CFOP step splitting, and CubeDB text/URL formatting.
	 */
	function countSolveStm(scrambleStr, rawSolStr, puzzleType, explicitGyroLog) {
		if (!rawSolStr || typeof rawSolStr !== 'string') return -1;
		var puz = (typeof puzzleType === 'string' && puzzleType) ? puzzleType : '333';
		if (typeof tools !== 'undefined' && tools.puzzleType) {
			var pt = tools.puzzleType(puz);
			if (pt) puz = pt;
		}

		var gyroLog = explicitGyroLog || null;
		if (!gyroLog && puz === '333') {
			if (CSTPP.getSolveGyro) gyroLog = CSTPP.getSolveGyro(scrambleStr, rawSolStr, true);
			if (!gyroLog && CSTPP.smartCube && typeof CSTPP.smartCube.getPendingGyroLog === 'function') {
				gyroLog = CSTPP.smartCube.getPendingGyroLog(scrambleStr);
			}
		} else if (gyroLog && CSTPP.unpackGyroRecord) {
			gyroLog = CSTPP.unpackGyroRecord(gyroLog, true);
		}

		var gyroSig = (gyroLog && gyroLog.oris && gyroLog.oris.length) ? ('g' + gyroLog.oris.length + '_' + (gyroLog.initOri || 0)) : 'n';
		var editSig = getReconEditCacheSig(scrambleStr, rawSolStr);
		var cacheKey = null;
		if (!explicitGyroLog) {
			cacheKey = puz + '\x00' + (scrambleStr || '') + '\x00' + rawSolStr + '\x00' + gyroSig + editSig;
			if (Object.prototype.hasOwnProperty.call(stmCache, cacheKey)) {
				return stmCache[cacheKey];
			}
		}

		var rawTokens = parseRawTimedMoves(rawSolStr);
		if (!rawTokens.length) return -1;

		var res = -1;
		if (puz !== '333') {
			res = countGenericStm(rawTokens);
		} else {
			var resolved = resolveReconMoves(scrambleStr, rawTokens, gyroLog, rawSolStr);
			var stm = countCanonicalStm(resolved.reconMoves);
			res = stm > 0 ? stm : -1;
		}

		if (cacheKey) {
			if (stmCacheSize >= 10000) clearStmCache();
			stmCache[cacheKey] = res;
			stmCacheSize++;
		}
		return res;
	}

	function computeReconMovesFast(scrambleStr, rawSolStr, explicitGyroLog) {
		var rawTokens = parseRawTimedMoves(rawSolStr);
		if (!rawTokens.length) return null;
		var gyroLog = explicitGyroLog || null;
		if (!gyroLog) {
			if (CSTPP.getSolveGyro) gyroLog = CSTPP.getSolveGyro(scrambleStr, rawSolStr, true);
			if (!gyroLog && CSTPP.smartCube && typeof CSTPP.smartCube.getPendingGyroLog === 'function') {
				gyroLog = CSTPP.smartCube.getPendingGyroLog(scrambleStr);
			}
		} else if (CSTPP.unpackGyroRecord) {
			gyroLog = CSTPP.unpackGyroRecord(gyroLog, true);
		}
		var resolved = resolveReconMoves(scrambleStr, rawTokens, gyroLog, rawSolStr);
		return { rawTokens: rawTokens, reconMoves: resolved.reconMoves, sourceMode: resolved.sourceMode, gyroLog: gyroLog };
	}

	/**
	 * Lightweight cached solve metrics for left stats (Fluency %, method step times),
	 * Algorithm Statistics (OLL/PLL/CMLL/COLL/ZBLL & Steps), and Skip/X-Cross auto-tagging.
	 */
	function computeSolveMetricsFast(scrambleStr, rawSolStr, solveTimeMs, method, puzzleType, timeObj) {
		if (!rawSolStr || typeof rawSolStr !== 'string') return null;
		var puz = (typeof puzzleType === 'string' && puzzleType) ? puzzleType : '333';
		if (typeof tools !== 'undefined' && tools.puzzleType) {
			var ptM = tools.puzzleType(puz);
			if (ptM) puz = ptM;
		}
		if (puz !== '333') return null;

		var execTimeMs = resolveReconExecMs(rawSolStr, solveTimeMs, timeObj, scrambleStr);
		var mKey = (method && METHOD_STEP_SPECS[method]) ? method : (CSTPP.getSolvingMethod ? CSTPP.getSolvingMethod() : 'cfop');
		var gyroRaw = CSTPP.getSolveGyro ? CSTPP.getSolveGyro(scrambleStr, rawSolStr, true) : null;
		var gyroSig = (gyroRaw && gyroRaw.oris && gyroRaw.oris.length) ? ('g' + gyroRaw.oris.length + '_' + (gyroRaw.initOri || 0)) : 'n';
		var editSigM = getReconEditCacheSig(scrambleStr, rawSolStr);
		var cKey = mKey + '\x00' + (scrambleStr || '') + '\x00' + rawSolStr + '\x00' + (execTimeMs || 0) + '\x00' + gyroSig + editSigM;
		if (Object.prototype.hasOwnProperty.call(metricsCache, cKey)) {
			return metricsCache[cKey];
		}

		var core = computeReconMovesFast(scrambleStr, rawSolStr, gyroRaw);
		if (!core) return null;
		var reconMoves = core.reconMoves;
		var lastMoveTs = 0;
		for (var i = 0; i < reconMoves.length; i++) {
			if (reconMoves[i].ts > lastMoveTs) lastMoveTs = reconMoves[i].ts;
		}
		var totalMs = (typeof execTimeMs === 'number' && execTimeMs > 0) ? execTimeMs : lastMoveTs;
		var totalStm = countCanonicalStm(reconMoves);
		var steps = splitIntoMethodSteps(scrambleStr, reconMoves, totalMs, mKey);
		var totalTurnMs = 0;
		var totalInspMs = 0;
		var totalExecMs = 0;
		for (var sf = 0; sf < steps.length; sf++) {
			if (!steps[sf].isInspection) {
				totalTurnMs += (steps[sf].turnMs || 0);
				totalInspMs += (steps[sf].inspMs || 0);
				totalExecMs += (steps[sf].execMs || 0);
			}
		}
		var totalFluency = totalMs > 0 ? Math.min(100, Math.max(0, (totalTurnMs / totalMs) * 100)) : 0;
		var skipTags = extractSkipTagsFromSteps(steps, mKey);

		var result = {
			method: mKey,
			totalMs: totalMs,
			totalStm: totalStm,
			totalTurnMs: totalTurnMs,
			totalFluency: totalFluency,
			totalInspMs: totalInspMs,
			totalExecMs: totalExecMs,
			steps: steps,
			skipTags: skipTags
		};
		if (metricsCacheSize >= 6000) { metricsCache = {}; metricsCacheSize = 0; }
		metricsCache[cKey] = result;
		metricsCacheSize++;
		return result;
	}

	/**
	 * Extract a specific LL algorithm case ('OLL' | 'PLL' | 'CMLL' | 'COLL' | 'ZBLL') from a solve.
	 */
	function extractSolveLlCase(scrambleStr, rawSolStr, solveTimeMs, caseSet, timeObj) {
		var targetMethod = (caseSet === 'CMLL') ? 'roux' : ((caseSet === 'ZBLL' || caseSet === 'COLL') ? 'zb' : 'cfop');
		var met = computeSolveMetricsFast(scrambleStr, rawSolStr, solveTimeMs, targetMethod, '333', timeObj);
		if (!met || !met.steps) return null;
		for (var i = 0; i < met.steps.length; i++) {
			var st = met.steps[i];
			if (!st || st.isInspection || st.isSkip || !st.moves || !st.moves.length) continue;
			if (caseSet === 'COLL' && st.collCase && !st.collCase.isSkip && st.collCase.id >= 0) {
				return {
					set: 'COLL',
					id: st.collCase.id,
					name: st.collCase.name,
					inspMs: st.inspMs || 0,
					execMs: st.execMs || 0,
					totalMs: Math.max(0, st.endMs - st.startMs),
					stm: st.stm || 0,
					fluency: st.fluency
				};
			}
			if (st.caseSet === caseSet && st.caseId >= 0) {
				return {
					set: caseSet,
					id: st.caseId,
					name: st.caseName || st.label,
					inspMs: st.inspMs || 0,
					execMs: st.execMs || 0,
					totalMs: Math.max(0, st.endMs - st.startMs),
					stm: st.stm || 0,
					fluency: st.fluency
				};
			}
		}
		return null;
	}

	/**
	 * Main reconstruction pipeline entry point.
	 */
	function reconstructSolve(scrambleStr, rawSolStr, solveTimeMs, explicitGyroLog, explicitMethod) {
		var mKey = (explicitMethod && METHOD_STEP_SPECS[explicitMethod])
			? explicitMethod : (CSTPP.getSolvingMethod ? CSTPP.getSolvingMethod() : 'cfop');
		var rawTokens = parseRawTimedMoves(rawSolStr);
		var gyroLog = explicitGyroLog || (CSTPP.getSolveGyro ? CSTPP.getSolveGyro(scrambleStr, rawSolStr) : null);
		if (!gyroLog && CSTPP.smartCube && typeof CSTPP.smartCube.getPendingGyroLog === 'function') {
			gyroLog = CSTPP.smartCube.getPendingGyroLog(scrambleStr);
		}
		if (gyroLog && CSTPP.unpackGyroRecord) gyroLog = CSTPP.unpackGyroRecord(gyroLog);

		var resolved = resolveReconMoves(scrambleStr, rawTokens, gyroLog, rawSolStr);
		var reconMoves = resolved.reconMoves;
		var sourceMode = resolved.sourceMode;

		var lastMoveTs = 0;
		var totalEtm = 0;
		for (var i = 0; i < reconMoves.length; i++) {
			if (reconMoves[i].ts > lastMoveTs) lastMoveTs = reconMoves[i].ts;
			if (!reconMoves[i].isInspection) {
				totalEtm++;
			}
		}
		var totalStm = countCanonicalStm(reconMoves);
		var totalMs = (typeof solveTimeMs === 'number' && solveTimeMs > 0) ? solveTimeMs : lastMoveTs;
		var zzVariant = mKey === 'zz' ? detectZzVariant(scrambleStr, reconMoves) : null;
		var effectiveStepMethod = (mKey === 'zz' && zzVariant === 'eoline') ? 'zzline' : mKey;
		var steps = splitIntoMethodSteps(scrambleStr, reconMoves, totalMs, effectiveStepMethod);
		var totalTurnMs = 0;
		for (var sf = 0; sf < steps.length; sf++) {
			if (!steps[sf].isInspection) totalTurnMs += (steps[sf].turnMs || 0);
		}
		var totalFluency = totalMs > 0 ? Math.min(100, Math.max(0, (totalTurnMs / totalMs) * 100)) : 0;
		var skipTags = extractSkipTagsFromSteps(steps, mKey);
		var extraMoves = analyzeExtraMoves(reconMoves, steps, totalStm, totalEtm);
		var optAdvisor = null;
		var crossFace = detectSolvedCrossFace(scrambleStr, rawTokens);
		if (scrambleStr) {
			if (mKey === 'cfop' || mKey === 'zb' || mKey === 'beginner') {
				optAdvisor = solveOptimalCross(scrambleStr, crossFace);
			} else if (mKey === 'roux') {
				optAdvisor = solveOptimalRouxFB(scrambleStr);
			} else if (mKey === 'zz') {
				optAdvisor = solveOptimalZZ(scrambleStr, zzVariant !== 'eoline');
			}
		}

		var gyroFrames = (gyroLog && Array.isArray(gyroLog.frames) && gyroLog.frames.length >= 10)
			? gyroLog.frames : null;
		var gyroInspMs = (gyroFrames && gyroLog && typeof gyroLog.inspMs === 'number' && gyroLog.inspMs > 0)
			? Math.round(gyroLog.inspMs) : 0;

		return {
			method: mKey,
			zzVariant: zzVariant,
			crossFace: crossFace,
			scramble: scrambleStr || '',
			rawSol: rawSolStr || '',
			rawTokens: rawTokens,
			gyroFrames: gyroFrames,
			gyroInspMs: gyroInspMs,
			gyroCenterOri: (gyroLog && typeof gyroLog.centerOri === 'number') ? gyroLog.centerOri : 0,
			sourceMode: sourceMode,
			moves: reconMoves,
			steps: steps,
			skipTags: skipTags,
			extraMoves: extraMoves,
			optCross: optAdvisor,
			optAdvisor: optAdvisor,
			totalMs: totalMs,
			totalTurnMs: totalTurnMs,
			totalFluency: totalFluency,
			totalStm: totalStm,
			totalEtm: totalEtm,
			tps: totalMs > 0 ? totalStm / (totalMs / 1000) : 0,
			cubeDbText: buildCubeDbText(scrambleStr, steps, totalMs, totalStm, totalEtm),
			cubeDbUrl: buildCubeDbUrl(scrambleStr, steps, totalMs),
			ao1kUrl: buildAo1kUrl(scrambleStr, steps, totalMs, totalStm, totalMs > 0 ? totalStm / (totalMs / 1000) : 0)
		};
	}

	/**
	 * Smoothly interpolate recorded 30Hz gyro keyframes [t, x*1000, y*1000, z*1000, w*1000, ...]
	 * at arbitrary playback timestamp timeMs using binary search + shortest-arc slerp.
	 */
	function sampleGyroPlaybackQuat(frames, timeMs, T, outQ, tmpA, tmpB) {
		var count = frames ? Math.floor(frames.length / 5) : 0;
		if (count <= 0) return outQ.set(0, 0, 0, 1);
		if (count === 1 || timeMs <= frames[0]) {
			return outQ.set(frames[1] / 1000, frames[2] / 1000, frames[3] / 1000, frames[4] / 1000).normalize();
		}
		var lastBase = (count - 1) * 5;
		if (timeMs >= frames[lastBase]) {
			return outQ.set(frames[lastBase + 1] / 1000, frames[lastBase + 2] / 1000, frames[lastBase + 3] / 1000, frames[lastBase + 4] / 1000).normalize();
		}
		var lo = 0, hi = count - 1;
		while (lo + 1 < hi) {
			var mid = (lo + hi) >> 1;
			if (frames[mid * 5] <= timeMs) lo = mid;
			else hi = mid;
		}
		var b0 = lo * 5, b1 = hi * 5;
		var t0 = frames[b0], t1 = frames[b1];
		var alpha = t1 > t0 ? Math.max(0, Math.min(1, (timeMs - t0) / (t1 - t0))) : 0;
		var qA = (tmpA || new T.Quaternion()).set(frames[b0 + 1] / 1000, frames[b0 + 2] / 1000, frames[b0 + 3] / 1000, frames[b0 + 4] / 1000).normalize();
		var qB = (tmpB || new T.Quaternion()).set(frames[b1 + 1] / 1000, frames[b1 + 2] / 1000, frames[b1 + 3] / 1000, frames[b1 + 4] / 1000).normalize();
		if (qA.dot(qB) < 0) qB.set(-qB.x, -qB.y, -qB.z, -qB.w);
		return outQ.copy(qA).slerp(qB, alpha).normalize();
	}

	// --- CubeDB-Style Interactive 3D Reconstruction Modal ---
	var activePlayer = null;

	function findMatchingSolveMeta(scrambleStr, solStr) {
		try {
			if (typeof stats === 'undefined' || !stats.getTimesStatsTable || !stats.timesAt) return null;
			var len = stats.getTimesStatsTable().timesLen;
			for (var i = len - 1; i >= 0; i--) {
				var t = stats.timesAt(i);
				if (t && t[1] === scrambleStr && t[4] && t[4][0] === solStr) {
					return { timeObj: t, idx: i };
				}
			}
		} catch (e) {}
		return null;
	}

	function cleanupActivePlayer() {
		if (!activePlayer) return;
		var p = activePlayer;
		activePlayer = null;
		if (p.rafId) cancelAnimationFrame(p.rafId);
		if (p.keyHandler) document.removeEventListener('keydown', p.keyHandler, true);
		if (p.scene && p.scene.dispose) {
			try { p.scene.dispose(); } catch (e) {}
		}
	}

	// 1 distinct soft harmonious color per step: inspection = cool slate, cross = softened cross face color
	var STEP_TIMELINE_COLORS = {
		inspection: '#8c96a6',
		daisy: '#e2bf5e',
		cross: '#cbd5e1', eocross: '#cbd5e1', eoline: '#cbd5e1',
		fb: '#56b4c8', flayer: '#56b4c8', f2l1: '#56b4c8', block1: '#56b4c8',
		sb: '#5ec28b', slayer: '#5ec28b', f2l2: '#5ec28b', block2: '#5ec28b',
		f2l3: '#6898e5',
		f2l4: '#8588e2', zbls: '#8588e2',
		oll: '#e2965e', cmll: '#e2965e', lledges: '#e2965e',
		pll: '#b185db', lse: '#b185db', zbll: '#b185db', ll: '#b185db', llcorners: '#b185db',
		solve: '#7e8fa3'
	};

	function getCrossFaceColorHex(crossFaceIdx, darkTheme) {
		var f = (typeof crossFaceIdx === 'number' && crossFaceIdx >= 0 && crossFaceIdx < 6) ? crossFaceIdx : 3;
		// csTimer colcube string order: [D, L, B, U, R, F] -> URFDLB index f maps to (f + 3) % 6
		var defaults = ['#dde4ee', '#d97171', '#5ec28b', '#e2c15d', '#e2945a', '#6898e5'];
		var hex = defaults[f] || '#e2c15d';
		try {
			var colcube = (typeof kernel !== 'undefined' && kernel.getProp) ? String(kernel.getProp('colcube', '') || '') : '';
			var cols = colcube.match(/#[0-9a-fA-F]{3,6}/g);
			if (cols && cols.length >= 6) {
				var rawHex = cols[(f + 3) % 6];
				var rgb = parseCssColorRgb(rawHex, null);
				if (rgb) {
					var lum = rgbLum(rgb);
					if (lum > 225) {
						hex = darkTheme ? '#dde4ee' : '#94a3b8';
					} else {
						// Soften saturated sticker RGB gently so it harmonizes with the soft timeline palette
						var anchor = darkTheme ? [210, 220, 235] : [115, 130, 150];
						hex = rgbToHex(mixRgb(rgb, anchor, 0.22));
					}
				}
			}
		} catch (e) {}
		if (hex === '#dde4ee' && !darkTheme) hex = '#94a3b8';
		return hex;
	}

	function getTimelineStepColor(stepId, rec, darkTheme) {
		if (stepId === 'inspection') return STEP_TIMELINE_COLORS.inspection;
		if (stepId === 'cross' || stepId === 'eocross' || stepId === 'eoline') {
			return getCrossFaceColorHex(rec && typeof rec.crossFace === 'number' ? rec.crossFace : 3, darkTheme);
		}
		return STEP_TIMELINE_COLORS[stepId] || '#64748b';
	}

	function getTimelineInspMs(rec) {
		if (!rec) return 0;
		if (typeof rec.gyroInspMs === 'number' && rec.gyroInspMs > 0) return rec.gyroInspMs;
		var st0 = rec.steps && rec.steps[0];
		if (st0 && st0.isInspection && st0.moves && st0.moves.length > 0) {
			var base = Math.max(160, Math.min(800, st0.moves.length * 180));
			return rec.totalMs > 0 ? Math.min(Math.round(rec.totalMs * 0.12), base) : base;
		}
		return 0;
	}

	function computeTimelineRecogExecTotals(rec) {
		var recogMs = 0;
		var execMs = 0;
		var stepsCount = 0;
		var steps = (rec && rec.steps) || [];
		for (var i = 0; i < steps.length; i++) {
			var st = steps[i];
			if (!st || st.isInspection || st.isSkip) continue;
			var stStart = Math.max(0, st.startMs || 0);
			var stEnd = Math.max(stStart, st.endMs || 0);
			var dur = stEnd - stStart;
			if (dur <= 0) continue;
			var rMs = (typeof st.inspMs === 'number')
				? Math.max(0, Math.min(dur, st.inspMs))
				: Math.max(0, Math.min(dur, (typeof st.firstMoveMs === 'number' ? st.firstMoveMs : stStart) - stStart));
			var eMs = Math.max(0, dur - rMs);
			recogMs += rMs;
			execMs += eMs;
			stepsCount++;
		}
		var sum = recogMs + execMs;
		var recogPct = sum > 0 ? Math.round((recogMs / sum) * 100) : 0;
		var execPct = sum > 0 ? (100 - recogPct) : 0;
		return {
			recogMs: recogMs,
			execMs: execMs,
			recogPct: recogPct,
			execPct: execPct,
			stepsCount: stepsCount
		};
	}

	function drawTimelineToCtx(ctx, w, h, rec, playMs, darkTheme, skipClear) {
		if (!skipClear) ctx.clearRect(0, 0, w, h);
		var inspMs = getTimelineInspMs(rec);
		var solveMs = Math.max(1, rec.totalMs || 1);
		var spanMs = inspMs + solveMs;
		var barTop = 3;
		var barH = Math.max(16, h - 17);
		var accentH = 2;

		function rgbaStr(rgb, alpha) {
			return 'rgba(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ',' + alpha + ')';
		}

		function makeVertFill(y0, y1, topCol, botCol) {
			if (typeof ctx.createLinearGradient === 'function') {
				var g = ctx.createLinearGradient(0, y0, 0, y1);
				g.addColorStop(0, topCol);
				g.addColorStop(1, botCol);
				return g;
			}
			return botCol;
		}

		// Soft rectangular background track (no rounded corners)
		ctx.fillStyle = darkTheme ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.045)';
		ctx.fillRect(0, barTop, w, barH);

		// 1a) Pre-solve Inspection band (soft muted slate gradient)
		if (inspMs > 0) {
			var ix1 = Math.max(2, Math.min(w, (inspMs / spanMs) * w));
			var inspRgb = parseCssColorRgb(getTimelineStepColor('inspection', rec, darkTheme), [140, 150, 166]);
			ctx.fillStyle = makeVertFill(barTop, barTop + barH, rgbaStr(inspRgb, darkTheme ? 0.16 : 0.14), rgbaStr(inspRgb, darkTheme ? 0.28 : 0.24));
			ctx.fillRect(0, barTop, ix1, barH);
			ctx.fillStyle = rgbaStr(inspRgb, 0.58);
			ctx.fillRect(0, barTop + barH - accentH, ix1, accentH);
		}

		// 1b) Step color bands (crisp rectangular segments, soft harmonious gradients):
		//     split into 2 sub-segments per step: Recognition [startMs..firstMoveMs] + Execution [firstMoveMs..endMs]
		var drewAnyStep = inspMs > 0;
		for (var i = 0; i < rec.steps.length; i++) {
			var st = rec.steps[i];
			if (!st || st.isInspection || st.isSkip) continue;
			var stStart = Math.max(0, st.startMs || 0);
			var stEnd = Math.max(stStart, st.endMs || 0);
			var stSplit = (typeof st.firstMoveMs === 'number')
				? Math.max(stStart, Math.min(stEnd, st.firstMoveMs))
				: stStart;
			var x0 = Math.max(0, Math.min(w, ((inspMs + stStart) / spanMs) * w));
			var xm = Math.max(x0, Math.min(w, ((inspMs + stSplit) / spanMs) * w));
			var x1 = Math.max(xm, Math.min(w, ((inspMs + stEnd) / spanMs) * w));
			if (x1 - x0 < 0.75) continue;

			var col = getTimelineStepColor(st.id, rec, darkTheme);
			var colRgb = parseCssColorRgb(col, [126, 143, 163]);
			var recogRgb = mixRgb(colRgb, darkTheme ? [20, 26, 38] : [90, 102, 120], darkTheme ? 0.34 : 0.22);
			var recogW = xm - x0;
			var execW = x1 - xm;

			// Sub-split 1: Recognition (calm translucent darker shade of the step's color)
			if (recogW >= 0.5) {
				ctx.fillStyle = makeVertFill(barTop, barTop + barH, rgbaStr(recogRgb, darkTheme ? 0.16 : 0.15), rgbaStr(recogRgb, darkTheme ? 0.30 : 0.27));
				ctx.fillRect(x0, barTop, recogW, barH);
				ctx.fillStyle = rgbaStr(recogRgb, darkTheme ? 0.52 : 0.48);
				ctx.fillRect(x0, barTop + barH - accentH, recogW, accentH);
			}

			// Sub-split 2: Execution (soft warm vertical gradient + clean subtle bottom accent)
			if (execW >= 0.5) {
				ctx.fillStyle = makeVertFill(barTop, barTop + barH, rgbaStr(colRgb, darkTheme ? 0.24 : 0.22), rgbaStr(colRgb, darkTheme ? 0.44 : 0.38));
				ctx.fillRect(xm, barTop, execW, barH);
				ctx.fillStyle = rgbaStr(colRgb, darkTheme ? 0.80 : 0.78);
				ctx.fillRect(xm, barTop + barH - accentH, execW, accentH);
			}

			// Whisper-thin divider between Recognition -> Execution
			if (recogW >= 1.2 && execW >= 1.2) {
				ctx.fillStyle = darkTheme ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.11)';
				ctx.fillRect(Math.round(xm) - 0.5, barTop + 2, 1, barH - accentH - 2);
			}

			// Soft subtle separator between adjacent steps
			if (drewAnyStep && x0 >= 1) {
				ctx.fillStyle = darkTheme ? 'rgba(15,23,42,0.34)' : 'rgba(255,255,255,0.62)';
				ctx.fillRect(Math.round(x0) - 0.5, barTop, 1, barH);
			}
			drewAnyStep = true;
		}

		// Subtle 1px outer frame around the track
		if (typeof ctx.strokeRect === 'function') {
			ctx.strokeStyle = darkTheme ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.10)';
			ctx.lineWidth = 1;
			ctx.strokeRect(0.5, barTop + 0.5, Math.max(0, w - 1), Math.max(0, barH - 1));
		}

		// 2) Smoothed rolling local TPS curve (450ms sliding window + quadratic Bézier smoothing + soft area glow)
		var solveX0 = (inspMs / spanMs) * w;
		var solveW = Math.max(1, w - solveX0);
		var samples = Math.min(72, Math.max(20, Math.floor(solveW / 5)));
		var curve = rec._tlCurveCache && rec._tlCurveCache.samples === samples && rec._tlCurveCache.solveMs === solveMs
			? rec._tlCurveCache : null;
		if (!curve) {
			var moveTimes = [];
			for (var m = 0; m < rec.moves.length; m++) {
				var mv = rec.moves[m];
				if (mv && !mv.isInspection && !mv.isRot) moveTimes.push(Math.max(0, mv.ts || 0));
			}
			if (moveTimes.length >= 2) {
				moveTimes.sort(function (a, b) { return a - b; });
				var halfWin = 225;
				var rawVals = new Array(samples);
				var maxTps = 4;
				var leftPtr = 0, rightPtr = 0, mLen = moveTimes.length;
				for (var s = 0; s < samples; s++) {
					var tMid = (s / (samples - 1)) * solveMs;
					var loT = tMid - halfWin, hiT = tMid + halfWin;
					while (leftPtr < mLen && moveTimes[leftPtr] < loT) leftPtr++;
					while (rightPtr < mLen && moveTimes[rightPtr] <= hiT) rightPtr++;
					var localTps = (rightPtr - leftPtr) / (halfWin * 2 / 1000);
					rawVals[s] = localTps;
					if (localTps > maxTps) maxTps = localTps;
				}
				// Soft 3-point Gaussian-like smoothing (0.25, 0.5, 0.25) so the TPS line flows gently
				var vals = new Array(samples);
				for (var sm = 0; sm < samples; sm++) {
					var prevV = rawVals[sm > 0 ? sm - 1 : sm];
					var nextV = rawVals[sm < samples - 1 ? sm + 1 : sm];
					vals[sm] = prevV * 0.25 + rawVals[sm] * 0.5 + nextV * 0.25;
				}
				curve = { samples: samples, solveMs: solveMs, vals: vals, maxTps: maxTps };
			} else {
				curve = { samples: samples, solveMs: solveMs, vals: null, maxTps: 4 };
			}
			rec._tlCurveCache = curve;
		}
		if (curve.vals) {
			var pts = new Array(samples);
			var curveBottom = barTop + barH - accentH - 1;
			var curveSpanH = Math.max(4, barH - accentH - 6);
			for (var p = 0; p < samples; p++) {
				pts[p] = [
					solveX0 + (p / (samples - 1)) * solveW,
					curveBottom - (curve.vals[p] / curve.maxTps) * curveSpanH
				];
			}

			// Soft translucent area under the curve
			if (typeof ctx.save === 'function') ctx.save();
			var hasQuad = (typeof ctx.quadraticCurveTo === 'function');
			ctx.beginPath();
			ctx.moveTo(pts[0][0], curveBottom);
			ctx.lineTo(pts[0][0], pts[0][1]);
			for (var pa = 1; pa < samples - 1; pa++) {
				if (hasQuad) {
					var mxA = (pts[pa][0] + pts[pa + 1][0]) * 0.5;
					var myA = (pts[pa][1] + pts[pa + 1][1]) * 0.5;
					ctx.quadraticCurveTo(pts[pa][0], pts[pa][1], mxA, myA);
				} else {
					ctx.lineTo(pts[pa][0], pts[pa][1]);
				}
			}
			ctx.lineTo(pts[samples - 1][0], pts[samples - 1][1]);
			ctx.lineTo(pts[samples - 1][0], curveBottom);
			if (typeof ctx.closePath === 'function') ctx.closePath();
			ctx.fillStyle = makeVertFill(barTop, curveBottom, darkTheme ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.09)', darkTheme ? 'rgba(255,255,255,0.01)' : 'rgba(15,23,42,0.01)');
			if (typeof ctx.fill === 'function') ctx.fill();

			// Smooth quadratic Bézier stroke
			ctx.beginPath();
			ctx.moveTo(pts[0][0], pts[0][1]);
			for (var pb = 1; pb < samples - 1; pb++) {
				if (hasQuad) {
					var mxB = (pts[pb][0] + pts[pb + 1][0]) * 0.5;
					var myB = (pts[pb][1] + pts[pb + 1][1]) * 0.5;
					ctx.quadraticCurveTo(pts[pb][0], pts[pb][1], mxB, myB);
				} else {
					ctx.lineTo(pts[pb][0], pts[pb][1]);
				}
			}
			ctx.lineTo(pts[samples - 1][0], pts[samples - 1][1]);
			ctx.strokeStyle = darkTheme ? 'rgba(241,245,249,0.68)' : 'rgba(30,41,59,0.56)';
			ctx.lineWidth = 1.35;
			ctx.lineJoin = 'round';
			ctx.stroke();
			if (typeof ctx.restore === 'function') ctx.restore();
		}

		// 3) Clean step labels underneath with tiny crisp square swatch (ALWAYS shows every stage, never drops half!)
		ctx.textBaseline = 'top';
		var lblColor = darkTheme ? 'rgba(203,213,225,0.78)' : 'rgba(51,65,85,0.80)';
		var lblY = barTop + barH + 3;
		var CROSS_FACE_LETTERS = ['W', 'R', 'G', 'Y', 'O', 'B']; // URFDLB: 0=White(U),1=Red(R),2=Green(F),3=Yellow(D),4=Orange(L),5=Blue(B)
		var crossIdx = (rec && typeof rec.crossFace === 'number' && rec.crossFace >= 0 && rec.crossFace < 6) ? rec.crossFace : 3;
		var crossLetter = CROSS_FACE_LETTERS[crossIdx] || 'Y';

		var FULL_STEP_LABELS = {
			daisy: 'Daisy', flayer: 'FL', slayer: 'SL', lledges: 'LLE', llcorners: 'LLC',
			eocross: 'EOC', eoline: 'EOL', block1: 'FB', block2: 'SB'
		};
		var COMPACT_STEP_LABELS = {
			daisy: 'Dsy', flayer: 'FL', slayer: 'SL', lledges: 'LLE', llcorners: 'LLC',
			eocross: 'EOC', eoline: 'EOL', block1: 'B1', block2: 'B2',
			f2l1: 'F1', f2l2: 'F2', f2l3: 'F3', f2l4: 'F4'
		};

		function resolveStepLegendLabel(lst, compact) {
			if (lst.id === 'cross') {
				var lb = String(lst.label || '').toLowerCase();
				if (lb.indexOf('xxcross') !== -1) return crossLetter + (compact ? ' XXC' : ' XXCross');
				if (lb.indexOf('xcross') !== -1) return crossLetter + (compact ? ' XC' : ' XCross');
				return crossLetter + ' Cross';
			}
			if (compact && COMPACT_STEP_LABELS[lst.id]) return COMPACT_STEP_LABELS[lst.id];
			if (FULL_STEP_LABELS[lst.id]) return FULL_STEP_LABELS[lst.id];
			return String(lst.id || '').toUpperCase();
		}

		var rawLegendItems = [];
		if (inspMs > 0) {
			rawLegendItems.push({
				color: getTimelineStepColor('inspection', rec, darkTheme),
				fullLbl: 'INSP',
				compactLbl: 'In',
				anchorX: 1
			});
		}
		for (var li = 0; li < rec.steps.length; li++) {
			var lst = rec.steps[li];
			if (!lst || lst.isInspection || lst.isSkip) continue;
			var lx0 = ((inspMs + (lst.startMs || 0)) / spanMs) * w;
			rawLegendItems.push({
				color: getTimelineStepColor(lst.id, rec, darkTheme),
				fullLbl: resolveStepLegendLabel(lst, false),
				compactLbl: resolveStepLegendLabel(lst, true),
				anchorX: Math.max(1, lx0)
			});
		}

		if (rawLegendItems.length > 0) {
			// Pick the crispest font + label tier where ALL stages fit cleanly inside width w with zero overlap
			var tiers = [
				{ fontPx: 9.5, compact: false, swatch: 4, swGap: 2.5, gap: 6 },
				{ fontPx: 8.5, compact: false, swatch: 4, swGap: 2, gap: 4.5 },
				{ fontPx: 8.5, compact: true, swatch: 3.5, swGap: 2, gap: 4 },
				{ fontPx: 7.5, compact: true, swatch: 3, swGap: 1.5, gap: 3 }
			];
			var chosen = tiers[tiers.length - 1];
			var measured = null;
			for (var ti = 0; ti < tiers.length; ti++) {
				var tr = tiers[ti];
				ctx.font = '600 ' + tr.fontPx + 'px system-ui, -apple-system, sans-serif';
				var totW = 0;
				var widths = [];
				for (var wi = 0; wi < rawLegendItems.length; wi++) {
					var txt = tr.compact ? rawLegendItems[wi].compactLbl : rawLegendItems[wi].fullLbl;
					var tw = (typeof ctx.measureText === 'function') ? ctx.measureText(txt).width : (txt.length * tr.fontPx * 0.6);
					var iwItem = tr.swatch + tr.swGap + tw;
					widths.push({ txt: txt, w: iwItem });
					totW += iwItem + (wi > 0 ? tr.gap : 0);
				}
				if (totW <= w - 2 || ti === tiers.length - 1) {
					chosen = tr;
					measured = widths;
					break;
				}
			}
			ctx.font = '600 ' + chosen.fontPx + 'px system-ui, -apple-system, sans-serif';

			// Forward push + backward pull layout: anchors each label near its segment with zero overlap & zero drops
			var xs = new Array(rawLegendItems.length);
			for (var xi = 0; xi < rawLegendItems.length; xi++) {
				xs[xi] = rawLegendItems[xi].anchorX;
				if (xi > 0) {
					var minX = xs[xi - 1] + measured[xi - 1].w + chosen.gap;
					if (xs[xi] < minX) xs[xi] = minX;
				}
			}
			var lastIdx = rawLegendItems.length - 1;
			var maxLastX = w - 1 - measured[lastIdx].w;
			if (xs[lastIdx] > maxLastX) {
				xs[lastIdx] = maxLastX;
				for (var bi = lastIdx - 1; bi >= 0; bi--) {
					var maxX = xs[bi + 1] - chosen.gap - measured[bi].w;
					if (xs[bi] > maxX) xs[bi] = maxX;
				}
			}
			if (xs[0] < 1) {
				var shift = 1 - xs[0];
				for (var si2 = 0; si2 < xs.length; si2++) xs[si2] += shift;
			}

			var swY = lblY + Math.max(1, Math.round((chosen.fontPx - chosen.swatch) * 0.5));
			for (var di = 0; di < rawLegendItems.length; di++) {
				var drawX = xs[di];
				if (drawX + measured[di].w > w + 2) break;
				ctx.fillStyle = rawLegendItems[di].color;
				ctx.fillRect(drawX, swY, chosen.swatch, chosen.swatch);
				ctx.fillStyle = lblColor;
				ctx.fillText(measured[di].txt, drawX + chosen.swatch + chosen.swGap, lblY);
			}
		}

		// 5) Refined crisp rectangular playhead cursor (soft halo + clean 1.5px line + tiny square tick)
		if (typeof playMs === 'number' && playMs >= 0) {
			var cx = Math.max(1.5, Math.min(w - 1.5, (playMs / spanMs) * w));
			ctx.fillStyle = darkTheme ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.16)';
			ctx.fillRect(cx - 2, barTop - 1, 4, barH + 2);
			ctx.fillStyle = darkTheme ? '#f8fafc' : '#0f172a';
			ctx.fillRect(cx - 0.75, barTop - 2, 1.5, barH + 4);
			ctx.fillRect(cx - 2.5, barTop - 3, 5, 2);
		}
	}

	// --- Shared csTimer Theme & Color Utilities (from core.js) ---
	var parseCssColorRgb = CSTPP.colorUtils.parseRgb;
	var rgbToHex = CSTPP.colorUtils.rgbToHex;
	var mixRgb = CSTPP.colorUtils.mixRgb;
	var rgbLum = CSTPP.colorUtils.rgbLum;

	function getCsTimerThemeColors() {
		return CSTPP.getCsTimerThemeColors();
	}

	var FACE_NAMES_ES = { White: 'Blanco', Yellow: 'Amarillo', Green: 'Verde', Blue: 'Azul', Red: 'Rojo', Orange: 'Naranja' };
	var FACE_NAMES_JA = { White: '白', Yellow: '黄', Green: '緑', Blue: '青', Red: '赤', Orange: '橙' };

	function localizeFaceName(adv, locHint) {
		var loc = getLocale(locHint);
		if (loc === 'ru' && adv.faceNameRu) return adv.faceNameRu;
		if (loc === 'es' && adv.faceNameEn && FACE_NAMES_ES[adv.faceNameEn]) return FACE_NAMES_ES[adv.faceNameEn];
		if (loc === 'ja' && adv.faceNameEn && FACE_NAMES_JA[adv.faceNameEn]) return FACE_NAMES_JA[adv.faceNameEn];
		return adv.faceNameEn || '';
	}

	function formatAdvisorText(adv, rec, locHint) {
		if (!adv) return '';
		var targetId = adv.kind === 'fb' ? 'fb'
			: (adv.kind === 'eoline' ? 'eoline'
				: (adv.kind === 'eocross' ? 'eocross' : 'cross'));
		var userStep = null;
		if (rec && rec.steps) {
			for (var i = 0; i < rec.steps.length; i++) {
				if (rec.steps[i].id === targetId) { userStep = rec.steps[i]; break; }
			}
		}
		var cmpTxt = '';
		if (userStep && adv.kind !== 'xcross') {
			if (userStep.stm <= adv.len) cmpTxt = L(' ✓ optimal!', ' ✓ оптимум!', ' ✓ ¡óptimo!', ' ✓ 最適！', locHint);
			else cmpTxt = L(' (yours ' + userStep.stm + ')', ' (у тебя ' + userStep.stm + ')', ' (tuyo ' + userStep.stm + ')', ' (自分 ' + userStep.stm + ')', locHint);
		}
		var faceTxt = localizeFaceName(adv, locHint);
		var title = '';
		if (adv.kind === 'xcross') {
			title = L('Optimal X-Cross [' + faceTxt, 'Опт. X-Cross [' + faceTxt, 'X-Cross óptimo [' + faceTxt, '最適 X-Cross [' + faceTxt, locHint) + ']';
		} else if (adv.kind === 'fb') {
			title = L('Optimal FB [', 'Опт. FB [', 'FB óptimo [', '最適 FB [', locHint) + adv.faceNameEn + ']';
		} else if (adv.kind === 'eoline') {
			title = L('Optimal EOLine [', 'Опт. EOLine [', 'EOLine óptimo [', '最適 EOLine [', locHint) + adv.faceNameEn + ']';
		} else if (adv.kind === 'eocross') {
			title = L('Optimal EOCross [', 'Опт. EOCross [', 'EOCross óptimo [', '最適 EOCross [', locHint) + adv.faceNameEn + ']';
		} else {
			title = L('Optimal Cross [' + faceTxt, 'Опт. крест [' + faceTxt, 'Cruz óptima [' + faceTxt, '最適クロス [' + faceTxt, locHint) + ']';
		}
		return title + ': ' + adv.len + ' STM' + cmpTxt + ' — ' + adv.movesStr;
	}

	/**
	 * Mini-Coach Solve Insights: derives 1–3 concise, actionable tips from the reconstruction.
	 */
	function computeSolveInsights(rec, locHint) {
		if (!rec || !rec.steps || !rec.steps.length) return [];
		var items = [];
		var steps = rec.steps;

		// 1) Cross / opening step efficiency vs optimal
		var adv = rec.optAdvisor || rec.optCross;
		if (adv && adv.kind !== 'xcross' && adv.len > 0) {
			var openId = adv.kind === 'fb' ? 'fb' : (adv.kind === 'eoline' ? 'eoline' : (adv.kind === 'eocross' ? 'eocross' : 'cross'));
			for (var i = 0; i < steps.length; i++) {
				var st = steps[i];
				if (st && st.id === openId && !st.isInspection && !st.isSkip && st.stm > 0) {
					var diff = st.stm - adv.len;
					if (diff >= 2) {
						items.push({
							kind: 'warn',
							text: L(
								st.label + ' took ' + st.stm + ' STM (optimal ' + adv.len + ', +' + diff + ' extra)',
								st.label + ': ' + st.stm + ' STM (оптимум ' + adv.len + ', +' + diff + ' лишн.)',
								st.label + ' tomó ' + st.stm + ' STM (óptimo ' + adv.len + ', +' + diff + ' extra)',
								st.label + ' は ' + st.stm + ' STM（最適 ' + adv.len + '、+' + diff + ' 手多い）',
								locHint
							)
						});
					} else if (diff <= 0) {
						items.push({
							kind: 'good',
							text: L(
								'Optimal ' + st.label + ' (' + st.stm + ' STM) ✓',
								'Оптимальный ' + st.label + ' (' + st.stm + ' STM) ✓',
								st.label + ' óptimo (' + st.stm + ' STM) ✓',
								'最適 ' + st.label + ' (' + st.stm + ' STM) ✓',
								locHint
							)
						});
					}
					break;
				}
			}
		}

		// 2) Biggest recognition bottleneck across non-inspection steps
		var worstRecogStep = null;
		var worstRecogMs = 0;
		for (var r = 0; r < steps.length; r++) {
			var sr = steps[r];
			if (!sr || sr.isInspection || sr.isSkip) continue;
			var dur = Math.max(0, (sr.endMs || 0) - (sr.startMs || 0));
			var rMs = (typeof sr.inspMs === 'number')
				? Math.max(0, Math.min(dur, sr.inspMs))
				: Math.max(0, Math.min(dur, (typeof sr.firstMoveMs === 'number' ? sr.firstMoveMs : (sr.startMs || 0)) - (sr.startMs || 0)));
			if (rMs > worstRecogMs) {
				worstRecogMs = rMs;
				worstRecogStep = sr;
			}
		}
		if (worstRecogStep && worstRecogMs >= 450 && (rec.totalMs <= 0 || worstRecogMs >= 650 || (worstRecogMs / rec.totalMs) >= 0.14)) {
			items.push({
				kind: 'warn',
				text: L(
					'Longest recog on ' + worstRecogStep.label + ' (' + fmtSec(worstRecogMs) + 's)',
					'Долгий реког на ' + worstRecogStep.label + ' (' + fmtSec(worstRecogMs) + 's)',
					'Reconocimiento más largo en ' + worstRecogStep.label + ' (' + fmtSec(worstRecogMs) + 's)',
					worstRecogStep.label + ' の判断時間が最長 (' + fmtSec(worstRecogMs) + 's)',
					locHint
				)
			});
		}

		// 3) Mid-solve cube rotations count
		var rots = countNonInspRotations(rec.moves || []);
		if (rots >= 4) {
			items.push({
				kind: 'warn',
				text: L(
					rots + ' mid-solve rotations — try back-slot inserts to reduce regrips',
					rots + ' перехватов за сборку — попробуй больше вставок в задние слоты',
					rots + ' rotaciones en la resolución — prueba insertar en ranuras traseras',
					'ソルブ中の持ち替えが ' + rots + ' 回 — 背面スロット挿入で持ち替えを減らせます',
					locHint
				)
			});
		}

		// 4) Extra moves / cancels / AUF waste
		var em = rec.extraMoves;
		var waste = em ? ((em.cancels || 0) + (em.extraAuf || 0)) : 0;
		if (waste >= 2 && items.length < 3) {
			items.push({
				kind: 'warn',
				text: L(
					'+' + waste + ' extra moves (cancels/AUF) — cleaner transitions save time',
					'+' + waste + ' лишних ходов (отмены/AUF) — более чистые стыки ускорят сборку',
					'+' + waste + ' giros extra (cancelaciones/AUF) — transiciones más limpias ahorran tiempo',
					'余分な手が +' + waste + ' 手（キャンセル/AUF）— 繋ぎを滑らかにすると時短できます',
					locHint
				)
			});
		}

		// 5) Positive fluency highlight if room remains
		if (items.length < 3 && rec.totalMs > 0 && rec.totalFluency >= 82) {
			items.push({
				kind: 'good',
				text: L(
					'Smooth lookahead: ' + Math.round(rec.totalFluency) + '% fluency ✓',
					'Плавный lookahead: ' + Math.round(rec.totalFluency) + '% fluency ✓',
					'Lookahead fluido: ' + Math.round(rec.totalFluency) + '% de fluidez ✓',
					'滑らかな先読み: Fluency ' + Math.round(rec.totalFluency) + '% ✓',
					locHint
				)
			});
		}

		return items.slice(0, 3);
	}

	function formatReconShareText(rec, locHint, timeText) {
		if (!rec) return '';
		var lines = [];
		var tStr = timeText || fmtSec(rec.totalMs);
		var tpsStr = (typeof rec.tps === 'number' && isFinite(rec.tps)) ? rec.tps.toFixed(2) : '0.00';
		if (rec.scramble) {
			lines.push('    ' + rec.scramble);
			lines.push('');
			lines.push('');
		}
		var steps = rec.steps || [];
		for (var i = 0; i < steps.length; i++) {
			var st = steps[i];
			if (!st) continue;
			var mvStr = (st.moves || []).map(function (m) { return m.move.str; }).join(' ');
			if (st.isInspection) {
				lines.push('    ' + (mvStr ? (mvStr + ' ') : '') + '// inspection');
			} else if (!mvStr) {
				lines.push('    // ' + st.label);
			} else {
				lines.push('    ' + mvStr + ' // ' + st.label);
			}
		}
		lines.push('');
		lines.push('');
		lines.push('    ' + rec.totalStm + 'STM  / ' + tStr + 'sec =' + tpsStr + 'TPS');
		var links = [];
		if (rec.cubeDbUrl) links.push('[view at CubeDB.net](' + rec.cubeDbUrl + ')');
		if (rec.ao1kUrl) links.push('[view at Ao1K.com](' + rec.ao1kUrl + ')');
		if (links.length) {
			lines.push('');
			lines.push('');
			lines.push(links.join(' | '));
		}
		return lines.join('\n');
	}

	function formatExtraMovesText(em, locHint) {
		if (!em) return '';
		var parts = [];
		if (em.cancels > 0) parts.push(L('cancels: ', 'отмены: ', 'cancelaciones: ', 'キャンセル: ', locHint) + em.cancels);
		if (em.extraAuf > 0) parts.push(L('extra AUF: ', 'лишн. AUF: ', 'AUF extra: ', '余分AUF: ', locHint) + em.extraAuf);
		var dispExtra = (em.cancels || 0) + (em.extraAuf || 0);
		if (dispExtra === 0 && parts.length === 0) {
			return L('Extra moves: 0 — clean execution ✓', 'Лишние ходы: 0 — чистое исполнение ✓', 'Giros extra: 0 — ejecución limpia ✓', '余分な手: 0 — クリーンな実行 ✓', locHint);
		}
		return L('Extra moves: +', 'Лишние ходы: +', 'Giros extra: +', '余分な手: +', locHint) + dispExtra +
			(parts.length ? (' (' + parts.join(' · ') + ')') : '');
	}

	function wrapTokensLines(ctx, tokens, maxWidth) {
		var lines = [];
		var cur = [];
		var curW = 0;
		var spaceW = ctx.measureText(' ').width;
		for (var i = 0; i < tokens.length; i++) {
			var tk = tokens[i];
			var txt = typeof tk === 'string' ? tk : tk.text;
			var tw = ctx.measureText(txt).width;
			if (cur.length > 0 && curW + spaceW + tw > maxWidth) {
				lines.push(cur);
				cur = [tk];
				curW = tw;
			} else {
				cur.push(tk);
				curW = cur.length === 1 ? tw : (curW + spaceW + tw);
			}
		}
		if (cur.length > 0) lines.push(cur);
		return lines;
	}

	function drawCsWindow(ctx, x, y, w, h, theme, radius) {
		var r = typeof radius === 'number' ? radius : 4;
		function rr() {
			ctx.beginPath();
			ctx.moveTo(x + r, y);
			ctx.arcTo(x + w, y, x + w, y + h, r);
			ctx.arcTo(x + w, y + h, x, y + h, r);
			ctx.arcTo(x, y + h, x, y, r);
			ctx.arcTo(x, y, x + w, y, r);
			ctx.closePath();
		}
		ctx.save();
		if (!theme.flatUi) {
			ctx.shadowColor = theme.isDark ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.18)';
			ctx.shadowBlur = 10;
			ctx.shadowOffsetX = 0;
			ctx.shadowOffsetY = 2;
		}
		rr();
		ctx.fillStyle = theme.board;
		ctx.fill();
		ctx.restore();
		rr();
		ctx.strokeStyle = theme.border;
		ctx.lineWidth = 1.2;
		ctx.stroke();
	}

	function formatMethodBadge(rec) {
		var m = String((rec && rec.method) || 'cfop').toUpperCase();
		if (m === 'BEGINNER') return "Beginner's";
		if (m === 'ZZ' && rec && rec.zzVariant) {
			return rec.zzVariant === 'eoline' ? 'ZZ · EOLine' : 'ZZ · EOCross';
		}
		return m;
	}

	/**
	 * Render a crisp csTimer-styled Share Card PNG using the user's active csTimer theme colors
	 * and showcasing the FULL step-by-step reconstruction moves (dynamic height, 100% offline).
	 */
	function buildShareCardCanvas(rec, glCanvas, isRu, timeText) {
		var theme = getCsTimerThemeColors();
		var W = 1080;
		var padOuter = 24;
		var leftX = padOuter, leftW = 318;
		var rightX = leftX + leftW + 18, rightW = W - rightX - padOuter;
		var headerH = 74;

		var cv = document.createElement('canvas');
		cv.width = W;
		cv.height = 640;
		var ctx = cv.getContext('2d');
		if (!ctx) return cv;

		var activeAdv = rec.activeAdvisor || rec.optAdvisor || rec.optCross || null;
		var advText = activeAdv ? formatAdvisorText(activeAdv, rec, isRu) : '';
		var extraText = formatExtraMovesText(rec.extraMoves, isRu);

		// --- Pass 1: Measure wrapped scramble, advisor, and full reconstruction move lines ---
		var scrFont = '600 13px Consolas, "Courier New", monospace';
		var mvFont = '600 15px Consolas, "Courier New", monospace';
		var cmtFont = '500 13px Consolas, "Courier New", monospace';

		ctx.font = scrFont;
		var scrTokens = (L('Scramble: ', 'Скрамбл: ', 'Mezcla: ', 'スクランブル: ', isRu) + (rec.scramble || '')).trim().split(/\s+/);
		var scrLines = wrapTokensLines(ctx, scrTokens, rightW - 28);
		var advLines = advText ? wrapTokensLines(ctx, advText.split(/\s+/), rightW - 28) : [];
		var topInfoH = 22 + scrLines.length * 19 + (advLines.length ? (8 + advLines.length * 18) : 0);

		// Layout each reconstruction step (moves + CubeDB comment)
		var reconInnerW = rightW - 36;
		var stepBlocks = [];
		var reconTotalContentH = 0;
		var lineH = 22;

		for (var si = 0; si < rec.steps.length; si++) {
			var st = rec.steps[si];
			if (!st) continue;
			var mvToks = [];
			for (var mi = 0; mi < (st.moves || []).length; mi++) {
				mvToks.push({ text: st.moves[mi].move.str, isRot: !!st.moves[mi].move.isRot });
			}
			var cmtStr = '';
			if (st.isInspection) {
				cmtStr = '// inspection';
			} else if (!mvToks.length) {
				cmtStr = '// ' + st.label;
			} else {
				var durMs = Math.max(0, st.endMs - st.startMs);
				var sTps = durMs > 0 ? (st.stm / (durMs / 1000)).toFixed(2) : '0.00';
				cmtStr = '// ' + st.label + ' (' + st.stm + ' STM · ' + fmtSec(durMs) + 's · ' + sTps + ' TPS)';
			}
			ctx.font = mvFont;
			var wrappedMvs = mvToks.length ? wrapTokensLines(ctx, mvToks, reconInnerW - 14) : [[]];
			ctx.font = cmtFont;
			var cmtW = ctx.measureText(cmtStr).width;
			ctx.font = mvFont;
			var lastLineText = wrappedMvs[wrappedMvs.length - 1].map(function (t) { return t.text; }).join(' ');
			var lastLineW = lastLineText ? ctx.measureText(lastLineText).width : 0;
			var inlineCmt = (lastLineW === 0) || (lastLineW + 14 + cmtW <= reconInnerW - 10);
			var totalLines = wrappedMvs.length + (inlineCmt ? 0 : 1);
			var blockH = totalLines * lineH + 8;
			stepBlocks.push({
				step: st,
				wrappedMvs: wrappedMvs,
				cmtStr: cmtStr,
				inlineCmt: inlineCmt,
				blockH: blockH
			});
			reconTotalContentH += blockH;
		}

		// Left column heights: 3D Cube (286) + gap (14) + Timeline (116) + gap (14) + Splits & Extra Moves (~156)
		var visibleSteps = [];
		for (var vs = 0; vs < rec.steps.length; vs++) {
			if (rec.steps[vs] && !rec.steps[vs].isInspection) visibleSteps.push(rec.steps[vs]);
		}
		var cubeWinH = 286;
		var tlWinH = 114;
		var splitWinH = 60 + Math.min(8, visibleSteps.length) * 20 + (extraText ? 40 : 12);
		var leftTotalH = cubeWinH + 14 + tlWinH + 14 + splitWinH;

		var reconWinY = padOuter + headerH + 14 + topInfoH + 14;
		var reconWinH = Math.max(leftTotalH - topInfoH - 14, 46 + reconTotalContentH + 16);
		var H = Math.max(620, Math.max(padOuter + headerH + 14 + leftTotalH, reconWinY + reconWinH) + padOuter);

		cv.height = H;
		ctx = cv.getContext('2d');
		if (!ctx) return cv;

		// --- Pass 2: Draw csTimer-styled card ---
		ctx.fillStyle = theme.bg;
		ctx.fillRect(0, 0, W, H);

		// Header Window (csTimer toolbar feel)
		drawCsWindow(ctx, padOuter, padOuter, W - padOuter * 2, headerH, theme, 5);

		// Classic csTimer #logo box
		var logoX = padOuter + 14, logoY = padOuter + 14, logoH = 46;
		ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
		var logoTxt = 'csTimer++';
		var logoW = ctx.measureText(logoTxt).width + 24;
		ctx.fillStyle = theme.logoBg;
		ctx.fillRect(logoX, logoY, logoW, logoH);
		ctx.strokeStyle = theme.logoFg;
		ctx.lineWidth = 2;
		ctx.strokeRect(logoX, logoY, logoW, logoH);
		ctx.fillStyle = theme.logoFg;
		ctx.textBaseline = 'middle';
		ctx.fillText(logoTxt, logoX + 12, logoY + logoH / 2 + 1);

		// Big Solve Time
		var timeX = logoX + logoW + 18;
		var dispTime = timeText || fmtSec(rec.totalMs);
		ctx.fillStyle = theme.fg;
		ctx.font = 'bold 42px Consolas, "Courier New", monospace';
		ctx.textBaseline = 'middle';
		ctx.fillText(dispTime, timeX, padOuter + headerH / 2 + 2);
		var timeW = ctx.measureText(dispTime).width;

		// Method & Skip badges
		var bx = timeX + timeW + 16;
		var badges = [formatMethodBadge(rec)].concat(rec.skipTags || []);
		ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
		for (var bi = 0; bi < badges.length; bi++) {
			var bt = badges[bi];
			var bw = ctx.measureText(bt).width + 18;
			if (bx + bw > W - padOuter - 260) break;
			ctx.fillStyle = bi === 0 ? theme.button : theme.pb;
			ctx.fillRect(bx, padOuter + 24, bw, 26);
			ctx.strokeStyle = theme.border;
			ctx.lineWidth = 1;
			ctx.strokeRect(bx, padOuter + 24, bw, 26);
			ctx.fillStyle = bi === 0 ? theme.buttonText : '#ffffff';
			ctx.textBaseline = 'middle';
			ctx.fillText(bt, bx + 9, padOuter + 37);
			bx += bw + 8;
		}

		// Right-aligned core metrics
		ctx.textAlign = 'right';
		ctx.textBaseline = 'top';
		ctx.fillStyle = theme.fg;
		ctx.font = 'bold 17px Consolas, "Courier New", monospace';
		ctx.fillText(
			rec.totalStm + ' STM  ·  ' + rec.tps.toFixed(2) + ' TPS  ·  ' + Math.round(rec.totalFluency) + '%',
			W - padOuter - 16, padOuter + 17
		);
		ctx.fillStyle = theme.muted;
		ctx.font = '600 12px system-ui, -apple-system, sans-serif';
		var etmDiff = rec.extraMoves ? (rec.extraMoves.cleanExtra != null ? rec.extraMoves.cleanExtra : ((rec.extraMoves.cancels || 0) + (rec.extraMoves.extraAuf || 0))) : 0;
		ctx.fillText(
			rec.totalEtm + ' ETM (' + (etmDiff > 0 ? ('+' + etmDiff) : '0') + L(' extra)  ·  Fluency', ' лишн.)  ·  Fluency', ' extra)  ·  Fluidez', ' 余分)  ·  Fluency', isRu),
			W - padOuter - 16, padOuter + 43
		);
		ctx.textAlign = 'left';

		// --- LEFT COLUMN ---
		var colTopY = padOuter + headerH + 14;

		// 1) 3D Cube Window
		drawCsWindow(ctx, leftX, colTopY, leftW, cubeWinH, theme, 5);
		ctx.fillStyle = theme.button;
		ctx.fillRect(leftX + 1, colTopY + 1, leftW - 2, 26);
		ctx.fillStyle = theme.buttonText;
		ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
		ctx.textBaseline = 'middle';
		ctx.fillText(L('3D Cube', '3D Куб', 'Cubo 3D', '3D キューブ', isRu), leftX + 12, colTopY + 14);
		ctx.fillStyle = theme.reconBg;
		ctx.fillRect(leftX + 10, colTopY + 34, leftW - 20, cubeWinH - 44);
		drawCroppedCube(ctx, glCanvas, leftX + 10, colTopY + 34, leftW - 20, cubeWinH - 44);

		// 2) Recog / Exec Split Timeline Window
		var tlY = colTopY + cubeWinH + 14;
		drawCsWindow(ctx, leftX, tlY, leftW, tlWinH, theme, 5);
		ctx.fillStyle = theme.button;
		ctx.fillRect(leftX + 1, tlY + 1, leftW - 2, 26);
		ctx.fillStyle = theme.buttonText;
		ctx.font = 'bold 11.5px system-ui, -apple-system, sans-serif';
		ctx.textBaseline = 'middle';
		var reTotCard = computeTimelineRecogExecTotals(rec);
		ctx.fillText(
			L(
				'Timeline · Recog ' + fmtSec(reTotCard.recogMs) + 's · Exec ' + fmtSec(reTotCard.execMs) + 's',
				'Таймлайн · Реког ' + fmtSec(reTotCard.recogMs) + 's · Экзек ' + fmtSec(reTotCard.execMs) + 's',
				'Línea · Recog ' + fmtSec(reTotCard.recogMs) + 's · Ejec ' + fmtSec(reTotCard.execMs) + 's',
				'タイムライン · 判断 ' + fmtSec(reTotCard.recogMs) + 's · 実行 ' + fmtSec(reTotCard.execMs) + 's',
				isRu
			),
			leftX + 12, tlY + 14
		);
		ctx.save();
		ctx.translate(leftX + 12, tlY + 36);
		drawTimelineToCtx(ctx, leftW - 24, 68, rec, -1, theme.isDark, true);
		ctx.restore();

		// 3) Compact Stage Splits + Extra Moves Window
		var spY = tlY + tlWinH + 14;
		drawCsWindow(ctx, leftX, spY, leftW, splitWinH, theme, 5);
		ctx.fillStyle = theme.button;
		ctx.fillRect(leftX + 1, spY + 1, leftW - 2, 26);
		ctx.fillStyle = theme.buttonText;
		ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
		ctx.textBaseline = 'middle';
		ctx.fillText(L('Splits & Analysis', 'Разбивка и анализ', 'Parciales y análisis', 'ステージ分析', isRu), leftX + 12, spY + 14);

		var sy = spY + 36;
		ctx.textBaseline = 'top';
		ctx.font = '600 12px Consolas, "Courier New", monospace';
		for (var rIdx = 0; rIdx < visibleSteps.length && rIdx < 8; rIdx++) {
			var sRow = visibleSteps[rIdx];
			var sDur = Math.max(0, sRow.endMs - sRow.startMs);
			var sPct = rec.totalMs > 0 ? Math.min(100, Math.round((sDur / rec.totalMs) * 100)) : 0;
			var sCol = getTimelineStepColor(sRow.id, rec, theme.isDark);
			ctx.fillStyle = sCol;
			ctx.fillRect(leftX + 12, sy + 2, 4, 12);
			ctx.fillStyle = theme.fg;
			var sLbl = String(sRow.label || '');
			if (sLbl.length > 15) sLbl = sLbl.slice(0, 14) + '…';
			ctx.fillText(sLbl, leftX + 21, sy);
			ctx.textAlign = 'right';
			ctx.fillStyle = theme.muted;
			ctx.fillText(fmtSec(sDur) + 's · ' + sRow.stm + ' · ' + sPct + '%', leftX + leftW - 12, sy);
			ctx.textAlign = 'left';
			sy += 20;
		}
		if (extraText) {
			ctx.strokeStyle = theme.border;
			ctx.beginPath();
			ctx.moveTo(leftX + 10, sy + 4);
			ctx.lineTo(leftX + leftW - 10, sy + 4);
			ctx.stroke();
			ctx.font = '600 11px system-ui, -apple-system, sans-serif';
			ctx.fillStyle = theme.link;
			var exLines = wrapTokensLines(ctx, extraText.split(/\s+/), leftW - 24);
			var ey = sy + 10;
			for (var el = 0; el < exLines.length && el < 2; el++) {
				ctx.fillText(exLines[el].join(' '), leftX + 12, ey);
				ey += 15;
			}
		}

		// --- RIGHT COLUMN ---
		// 1) Scramble + Optimal Advisor Window
		drawCsWindow(ctx, rightX, colTopY, rightW, topInfoH, theme, 5);
		ctx.font = scrFont;
		ctx.textBaseline = 'top';
		ctx.fillStyle = theme.fg;
		var infoY = colTopY + 12;
		for (var sl = 0; sl < scrLines.length; sl++) {
			ctx.fillText(scrLines[sl].join(' '), rightX + 14, infoY);
			infoY += 19;
		}
		if (advLines.length) {
			infoY += 6;
			ctx.fillStyle = theme.link;
			for (var al = 0; al < advLines.length; al++) {
				ctx.fillText(advLines[al].join(' '), rightX + 14, infoY);
				infoY += 18;
			}
		}

		// 2) FULL RECONSTRUCTION MOVES WINDOW
		drawCsWindow(ctx, rightX, reconWinY, rightW, reconWinH, theme, 5);
		ctx.fillStyle = theme.button;
		ctx.fillRect(rightX + 1, reconWinY + 1, rightW - 2, 28);
		ctx.fillStyle = theme.buttonText;
		ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
		ctx.textBaseline = 'middle';
		ctx.fillText(
			L('Reconstruction (', 'Реконструкция (', 'Reconstrucción (', 'リコンストラクション (', isRu) + formatMethodBadge(rec) + ')',
			rightX + 14, reconWinY + 15
		);
		ctx.textAlign = 'right';
		ctx.font = '600 12px Consolas, "Courier New", monospace';
		ctx.fillText(rec.totalStm + ' STM / ' + rec.totalEtm + ' ETM', rightX + rightW - 14, reconWinY + 15);
		ctx.textAlign = 'left';

		// Inner monospace recon box
		var innerX = rightX + 12, innerY = reconWinY + 38;
		var innerW = rightW - 24, innerH = reconWinH - 50;
		ctx.fillStyle = theme.reconBg;
		ctx.fillRect(innerX, innerY, innerW, innerH);
		ctx.strokeStyle = theme.border;
		ctx.lineWidth = 1;
		ctx.strokeRect(innerX, innerY, innerW, innerH);

		var drawY = innerY + 10;
		ctx.textBaseline = 'top';
		for (var bi2 = 0; bi2 < stepBlocks.length; bi2++) {
			var blk = stepBlocks[bi2];
			var stCol = blk.step.isInspection ? getTimelineStepColor('inspection', rec, theme.isDark) : getTimelineStepColor(blk.step.id, rec, theme.isDark);
			ctx.fillStyle = stCol;
			ctx.fillRect(innerX + 8, drawY + 2, 3, blk.blockH - 10);

			var lineY = drawY;
			for (var wl = 0; wl < blk.wrappedMvs.length; wl++) {
				var rowToks = blk.wrappedMvs[wl];
				var curX = innerX + 18;
				ctx.font = mvFont;
				var spW = ctx.measureText(' ').width;
				for (var ti2 = 0; ti2 < rowToks.length; ti2++) {
					var tkObj = rowToks[ti2];
					ctx.fillStyle = tkObj.isRot ? theme.muted : theme.fg;
					ctx.fillText(tkObj.text, curX, lineY);
					curX += ctx.measureText(tkObj.text).width + spW;
				}
				if (wl === blk.wrappedMvs.length - 1 && blk.inlineCmt) {
					ctx.font = cmtFont;
					ctx.fillStyle = theme.link;
					ctx.fillText(blk.cmtStr, rowToks.length ? (curX + 8) : (innerX + 18), lineY + 1);
				}
				lineY += lineH;
			}
			if (!blk.inlineCmt) {
				ctx.font = cmtFont;
				ctx.fillStyle = theme.link;
				ctx.fillText(blk.cmtStr, innerX + 18, lineY + 1);
			}
			drawY += blk.blockH;
		}

		return cv;
	}

	function drawCroppedCube(ctx, glCanvas, boxX, boxY, boxW, boxH) {
		if (!glCanvas || !glCanvas.width || !glCanvas.height) return;
		try {
			// Crop center square from wide WebGL stage so the 3D cube fills the panel cleanly without shrinking!
			var side = Math.min(glCanvas.width, glCanvas.height);
			var sx = Math.floor((glCanvas.width - side) / 2);
			var sy = Math.floor((glCanvas.height - side) / 2);
			var dSize = Math.max(20, Math.min(boxW - 6, boxH - 6));
			ctx.drawImage(
				glCanvas,
				sx, sy, side, side,
				boxX + (boxW - dSize) / 2,
				boxY + (boxH - dSize) / 2,
				dSize, dSize
			);
		} catch (e) {}
	}

	/**
	 * Draw a single crisp 720x380 csTimer-styled frame for the low-FPS animated GIF Share Card.
	 */
	function drawGifCardFrame(ctx, w, h, rec, glCanvas, theme, isRu, timeText, curMs, curStepIdx, isFinalFrame, isGyro) {
		ctx.fillStyle = theme.bg;
		ctx.fillRect(0, 0, w, h);

		// Top header strip (authentic csTimer toolbar style)
		var pad = 12;
		var hdrH = 44;
		drawCsWindow(ctx, pad, pad, w - pad * 2, hdrH, theme, 4);

		// csTimer #logo badge
		ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
		var lTxt = 'csTimer++';
		var lW = ctx.measureText(lTxt).width + 16;
		ctx.fillStyle = theme.logoBg;
		ctx.fillRect(pad + 8, pad + 8, lW, 28);
		ctx.strokeStyle = theme.logoFg;
		ctx.lineWidth = 1.5;
		ctx.strokeRect(pad + 8, pad + 8, lW, 28);
		ctx.fillStyle = theme.logoFg;
		ctx.textBaseline = 'middle';
		ctx.fillText(lTxt, pad + 16, pad + 22);

		// Running / Final clock
		var clockTxt = isFinalFrame ? (timeText || fmtSec(rec.totalMs)) : fmtSec(Math.min(curMs, rec.totalMs));
		ctx.fillStyle = theme.fg;
		ctx.font = 'bold 26px Consolas, "Courier New", monospace';
		ctx.fillText(clockTxt, pad + 8 + lW + 14, pad + 23);
		var clkW = ctx.measureText(clockTxt).width;

		// Method & Gyro badges
		var mx = pad + 8 + lW + 14 + clkW + 10;
		var hdrBadges = [formatMethodBadge(rec)];
		if (isGyro) hdrBadges.push('Gyro');
		ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
		for (var hb = 0; hb < hdrBadges.length; hb++) {
			var bt = hdrBadges[hb];
			var bw = ctx.measureText(bt).width + 12;
			if (mx + bw > w - pad - 185) break;
			ctx.fillStyle = hb === 0 ? theme.button : theme.reconBg;
			ctx.fillRect(mx, pad + 12, bw, 20);
			ctx.strokeStyle = hb === 0 ? theme.border : theme.link;
			ctx.lineWidth = 1;
			ctx.strokeRect(mx, pad + 12, bw, 20);
			ctx.fillStyle = hb === 0 ? theme.buttonText : theme.link;
			ctx.fillText(bt, mx + 6, pad + 22);
			mx += bw + 6;
		}

		// Right metrics
		ctx.textAlign = 'right';
		ctx.fillStyle = theme.fg;
		ctx.font = 'bold 13px Consolas, "Courier New", monospace';
		ctx.fillText(rec.totalStm + ' STM · ' + rec.tps.toFixed(2) + ' TPS', w - pad - 10, pad + 22);
		ctx.textAlign = 'left';

		// Left panel: Large cropped 3D Cube + Live TPS/Pause Timeline
		var bodyY = pad + hdrH + 10;
		var bodyH = h - bodyY - pad;
		var leftW = 252;
		drawCsWindow(ctx, pad, bodyY, leftW, bodyH, theme, 4);

		var cubeBoxX = pad + 8, cubeBoxY = bodyY + 8, cubeBoxW = leftW - 16, cubeBoxH = bodyH - 72;
		ctx.fillStyle = theme.reconBg;
		ctx.fillRect(cubeBoxX, cubeBoxY, cubeBoxW, cubeBoxH);
		ctx.strokeStyle = theme.border;
		ctx.lineWidth = 1;
		ctx.strokeRect(cubeBoxX, cubeBoxY, cubeBoxW, cubeBoxH);
		drawCroppedCube(ctx, glCanvas, cubeBoxX, cubeBoxY, cubeBoxW, cubeBoxH);

		ctx.save();
		ctx.translate(pad + 10, bodyY + bodyH - 56);
		var gifInspOff = getTimelineInspMs(rec);
		drawTimelineToCtx(ctx, leftW - 20, 48, rec, gifInspOff + (isFinalFrame ? rec.totalMs : curMs), theme.isDark, true);
		ctx.restore();

		// Right panel: Scramble + Optimal Advisor + Highlighted Reconstruction Moves + Stage Footer
		var rx = pad + leftW + 10, rw = w - rx - pad;
		drawCsWindow(ctx, rx, bodyY, rw, bodyH, theme, 4);

		// Scramble title strip
		ctx.fillStyle = theme.button;
		ctx.fillRect(rx + 1, bodyY + 1, rw - 2, 24);
		ctx.fillStyle = theme.buttonText;
		ctx.font = '600 11px Consolas, "Courier New", monospace';
		ctx.textBaseline = 'middle';
		var scrShort = (rec.scramble || '').trim();
		if (scrShort.length > 56) scrShort = scrShort.slice(0, 55) + '…';
		ctx.fillText(scrShort, rx + 8, bodyY + 13);

		// Optional compact advisor line directly under scramble
		var adv = rec.activeAdvisor || rec.optAdvisor || rec.optCross || null;
		var advH = 0;
		if (adv) {
			var advStr = formatAdvisorText(adv, rec, isRu);
			if (advStr.length > 60) advStr = advStr.slice(0, 59) + '…';
			ctx.font = '600 11px Consolas, "Courier New", monospace';
			ctx.fillStyle = theme.link;
			ctx.fillText(advStr, rx + 9, bodyY + 35);
			advH = 20;
		}

		var boxX = rx + 8, boxY = bodyY + 30 + advH, boxW = rw - 16, boxH = bodyH - 62 - advH;
		ctx.fillStyle = theme.reconBg;
		ctx.fillRect(boxX, boxY, boxW, boxH);
		ctx.strokeStyle = theme.border;
		ctx.lineWidth = 1;
		ctx.strokeRect(boxX, boxY, boxW, boxH);

		// Build visual lines of reconstruction with active-move tracking (NEVER drop // stage comments!)
		var mvFont = '600 13px Consolas, "Courier New", monospace';
		var cmtFont = '600 11px Consolas, "Courier New", monospace';
		ctx.font = mvFont;
		var spW = ctx.measureText(' ').width;
		var flatLines = [];
		var activeLineIdx = 0;
		var activeStageLabel = '';

		for (var si = 0; si < rec.steps.length; si++) {
			var st = rec.steps[si];
			if (!st) continue;
			var toks = [];
			for (var mi = 0; mi < (st.moves || []).length; mi++) {
				var it = st.moves[mi];
				if (it.globalIdx === curStepIdx - 1) activeStageLabel = st.label;
				toks.push({ text: it.move.str, gIdx: it.globalIdx, isRot: !!it.move.isRot });
			}
			var stColor = getTimelineStepColor(st.isInspection ? 'inspection' : st.id, rec, theme.isDark);
			var cmtText = st.isInspection ? '// inspection' : ('// ' + st.label);
			ctx.font = mvFont;
			var wrapped = toks.length ? wrapTokensLines(ctx, toks, boxW - 24) : [[]];
			for (var wl = 0; wl < wrapped.length; wl++) {
				var row = wrapped[wl];
				for (var rt = 0; rt < row.length; rt++) {
					if (row[rt].gIdx === curStepIdx - 1) activeLineIdx = flatLines.length;
				}
				var isLastWrapped = (wl === wrapped.length - 1);
				var rowW = 0;
				ctx.font = mvFont;
				for (var rw2 = 0; rw2 < row.length; rw2++) rowW += ctx.measureText(row[rw2].text).width + spW;
				ctx.font = cmtFont;
				var cmtW = ctx.measureText(cmtText).width;
				var fitsInline = isLastWrapped && (row.length === 0 || (14 + rowW + 6 + cmtW <= boxW - 8));
				flatLines.push({
					tokens: row,
					color: stColor,
					cmt: fitsInline ? cmtText : ''
				});
				if (isLastWrapped && !fitsInline) {
					flatLines.push({
						tokens: [],
						color: stColor,
						cmt: cmtText
					});
				}
			}
		}

		// Auto-scroll window around activeLineIdx so the active executing move stays visible
		var rowH = 20;
		var maxVis = Math.max(1, Math.floor((boxH - 8) / rowH));
		var startLine = Math.max(0, Math.min(Math.max(0, flatLines.length - maxVis), activeLineIdx - Math.floor(maxVis / 2)));

		ctx.save();
		ctx.beginPath();
		ctx.rect(boxX + 1, boxY + 1, boxW - 2, boxH - 2);
		ctx.clip();
		ctx.textBaseline = 'top';
		for (var li = 0; li < maxVis && (startLine + li) < flatLines.length; li++) {
			var fl = flatLines[startLine + li];
			var ly = boxY + 6 + li * rowH;
			ctx.fillStyle = fl.color;
			ctx.fillRect(boxX + 6, ly + 2, 3, rowH - 5);
			var cx = boxX + 15;
			ctx.font = mvFont;
			for (var t = 0; t < fl.tokens.length; t++) {
				var tk = fl.tokens[t];
				var tw = ctx.measureText(tk.text).width;
				if (!isFinalFrame && tk.gIdx === curStepIdx - 1) {
					ctx.fillStyle = theme.link;
					ctx.fillRect(cx - 2, ly, tw + 4, rowH - 2);
					ctx.fillStyle = rgbLum(theme.linkRgb) < 130 ? '#ffffff' : '#0f172a';
				} else if (isFinalFrame || tk.gIdx < curStepIdx - 1) {
					ctx.fillStyle = tk.isRot ? theme.muted : theme.fg;
				} else {
					ctx.fillStyle = theme.muted;
				}
				ctx.fillText(tk.text, cx, ly + 1);
				cx += tw + spW;
			}
			if (fl.cmt) {
				ctx.font = cmtFont;
				ctx.fillStyle = theme.link;
				ctx.fillText(fl.cmt, fl.tokens.length ? (cx + 4) : (boxX + 15), ly + 2);
			}
		}
		ctx.restore();

		// Footer strip inside right panel
		var footY = bodyY + bodyH - 27;
		ctx.textBaseline = 'middle';
		ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
		ctx.fillStyle = theme.link;
		var stageTxt = isFinalFrame
			? ((rec.skipTags && rec.skipTags.length) ? rec.skipTags.join(' · ') : L('Solved ✓', 'Собрано ✓', 'Resuelto ✓', '完成 ✓', isRu))
			: (activeStageLabel || L('Start', 'Старт', 'Inicio', '開始', isRu));
		ctx.fillText(stageTxt, rx + 10, footY + 13);
		ctx.textAlign = 'right';
		ctx.fillStyle = theme.muted;
		ctx.font = '600 11px Consolas, "Courier New", monospace';
		ctx.fillText(rec.totalEtm + ' ETM · Fluency ' + Math.round(rec.totalFluency) + '%', rx + rw - 10, footY + 13);
		ctx.textAlign = 'left';
	}

	function triggerBlobDownload(blob, fname) {
		if (!blob) return;
		var url = URL.createObjectURL(blob);
		var a = document.createElement('a');
		a.href = url;
		a.download = fname;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
	}

	function saveBlobWithPicker(blob, fname, desc, mime, ext) {
		if (!blob) return Promise.resolve(false);
		if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
			var acceptObj = {};
			acceptObj[mime] = [ext];
			return window.showSaveFilePicker({
				suggestedName: fname,
				types: [{ description: desc, accept: acceptObj }]
			}).then(function (handle) {
				return handle.createWritable().then(function (writable) {
					return writable.write(blob).then(function () { return writable.close(); });
				}).then(function () { return true; });
			}, function (err) {
				if (err && err.name === 'AbortError') return false;
				triggerBlobDownload(blob, fname);
				return true;
			});
		}
		triggerBlobDownload(blob, fname);
		return Promise.resolve(true);
	}

	/**
	 * Build deterministic per-move animation intervals for smooth GIF export
	 * (animates outer face turns, wide moves, slices, AND whole-cube x/y/z rotations!).
	 */
	function buildGifAnimationTimeline(rec, parsedMoves, parsedRawMoves, rawMoveTimes, discretePlayTimes, timelineInspMs, gyroActiveGif) {
		var startStepIdx = 0;
		var moves = (rec && rec.moves) ? rec.moves : [];
		while (startStepIdx < moves.length && moves[startStepIdx].isInspection) startStepIdx++;
		var items = [];
		var prevEnd = 0;

		if (gyroActiveGif) {
			for (var r = 0; r < (parsedRawMoves || []).length; r++) {
				var rm = parsedRawMoves[r];
				if (!rm) continue;
				var rawRel = Math.max(0, (rawMoveTimes[r] || 0) - (timelineInspMs || 0));
				var isDblR = Math.abs(rm[3]) === 2;
				var durR = isDblR ? 110 : 75;
				var stR = Math.max(prevEnd, rawRel - Math.round(durR * 0.65));
				var enR = stR + durR;
				items.push({ move: rm, startMs: stR, endMs: enR, isRot: false, rawIdx: r });
				prevEnd = enR;
			}
		} else {
			for (var i = startStepIdx; i < moves.length; i++) {
				var pm = parsedMoves ? parsedMoves[i] : null;
				if (!pm) continue;
				var mvObj = moves[i];
				var isRot = !!mvObj.isRot;
				var isDbl = Math.abs(pm[3]) === 2;
				var baseStart = (discretePlayTimes && typeof discretePlayTimes[i] === 'number')
					? Math.max(0, discretePlayTimes[i] - (timelineInspMs || 0))
					: Math.max(0, mvObj.ts || 0);
				var nextStart = Infinity;
				if (i + 1 < moves.length) {
					nextStart = (discretePlayTimes && typeof discretePlayTimes[i + 1] === 'number')
						? Math.max(0, discretePlayTimes[i + 1] - (timelineInspMs || 0))
						: Math.max(0, moves[i + 1].ts || 0);
				}
				var nomDur = isRot ? (isDbl ? 180 : 130) : (isDbl ? 125 : 85);
				var st = Math.max(prevEnd, baseStart);
				var avail = nextStart > st ? (nextStart - st) : nomDur;
				var dur = Math.max(48, Math.min(nomDur, Math.max(48, avail)));
				var en = st + dur;
				items.push({ move: pm, startMs: st, endMs: en, isRot: isRot, stepIdx: i + 1 });
				prevEnd = en;
			}
		}

		return {
			startStepIdx: startStepIdx,
			items: items,
			endMs: prevEnd
		};
	}

	function openCubeDbModal(scrambleStr, rawSolStr, solveMeta) {
		cleanupActivePlayer();

		var timeObj = solveMeta && solveMeta.timeObj;
		var solveIdx = solveMeta && typeof solveMeta.idx === 'number' ? solveMeta.idx : null;
		var solveMs = (timeObj && timeObj[0] && timeObj[0][1] > 0) ? timeObj[0][1] : 0;
		var penalty = (timeObj && timeObj[0]) ? timeObj[0][0] : 0;
		var loc = getLocale();
		var isRu = (loc === 'ru');
		var activeMethod = CSTPP.getSolvingMethod ? CSTPP.getSolvingMethod() : 'cfop';

		// If inspection time was added into solveMs (cstppInspInTime), keep step execution timing / TPS / Fluency accurate
		// by passing execution duration to reconstructSolve while still showing the full final time in the header & cards.
		var reconExecMs = resolveReconExecMs(rawSolStr, solveMs, timeObj, scrambleStr);

		var rec = reconstructSolve(scrambleStr, rawSolStr, reconExecMs, null, activeMethod);

		var root = document.createElement('div');
		root.className = 'cstpp-recons-modal';

		// Left pane: 3D Cube Player + Interactive TPS/Pause Timeline + Controls
		var left = document.createElement('div');
		left.className = 'cstpp-recons-left';

		var cubeStage = document.createElement('div');
		cubeStage.className = 'cstpp-recons-stage';
		left.appendChild(cubeStage);

		// Interactive Recog / Exec Split Timeline directly under 3D cube
		var timelineWrap = document.createElement('div');
		timelineWrap.className = 'cstpp-timeline-wrap';
		var timelineCv = document.createElement('canvas');
		timelineCv.className = 'cstpp-timeline-cv';
		timelineCv.height = 46;
		timelineCv.title = L(
			'Click or drag to scrub (muted = recog, vivid = exec)',
			'Кликните или тяните для перемотки (темнее = реког, ярче = экзек)',
			'Haz clic o arrastra para mover (tenue = recog, vivo = ejec)',
			'クリックまたはドラッグでシーク（淡色 = 判断、濃色 = 実行）'
		);
		var timelineMeta = document.createElement('div');
		timelineMeta.className = 'cstpp-timeline-meta';
		timelineWrap.appendChild(timelineCv);
		timelineWrap.appendChild(timelineMeta);
		left.appendChild(timelineWrap);

		var modalDarkTheme = (function () {
			try {
				var cs = window.getComputedStyle(document.body);
				var rgb = parseCssColorRgb(cs && cs.backgroundColor, null);
				if (rgb) return rgbLum(rgb) < 130;
			} catch (e) {}
			return true;
		})();

		function updateTimelineMeta() {
			var reTot = computeTimelineRecogExecTotals(rec);
			var recogLbl = L('Recog ', 'Реког ', 'Recog ', '判断 ') + fmtSec(reTot.recogMs) + 's (' + reTot.recogPct + '%)';
			var execLbl = L('Exec ', 'Экзек ', 'Ejec ', '実行 ') + fmtSec(reTot.execMs) + 's (' + reTot.execPct + '%)';
			timelineMeta.innerHTML =
				'<span class="cstpp-tl-swatch cstpp-tl-swatch-recog" aria-hidden="true"></span>' + recogLbl +
				' · ' +
				'<span class="cstpp-tl-swatch cstpp-tl-swatch-exec" aria-hidden="true"></span>' + execLbl;
		}

		function renderTimeline(playMs) {
			var rect = timelineCv.getBoundingClientRect ? timelineCv.getBoundingClientRect() : null;
			var cssW = Math.max(180, Math.round((rect && rect.width) || 280));
			var cssH = 46;
			var dpr = Math.min(2, window.devicePixelRatio || 1);
			if (timelineCv.width !== Math.round(cssW * dpr) || timelineCv.height !== Math.round(cssH * dpr)) {
				timelineCv.width = Math.round(cssW * dpr);
				timelineCv.height = Math.round(cssH * dpr);
			}
			var ctx = timelineCv.getContext ? timelineCv.getContext('2d') : null;
			if (!ctx) return;
			ctx.save();
			ctx.scale(dpr, dpr);
			drawTimelineToCtx(ctx, cssW, cssH, rec, playMs, modalDarkTheme);
			ctx.restore();
		}
		updateTimelineMeta();

		var controls = document.createElement('div');
		controls.className = 'cstpp-recons-controls';

		var sliderRow = document.createElement('div');
		sliderRow.className = 'cstpp-recons-slider-row';
		var timeReadout = document.createElement('span');
		timeReadout.className = 'cstpp-recons-clock';
		timeReadout.textContent = '0.00 / ' + fmtSec(rec.totalMs);
		var slider = document.createElement('input');
		slider.type = 'range';
		slider.className = 'cstpp-recons-range';
		slider.min = '0';
		slider.max = String(rec.moves.length);
		slider.value = '0';
		sliderRow.appendChild(slider);
		sliderRow.appendChild(timeReadout);
		controls.appendChild(sliderRow);

		var btnRow = document.createElement('div');
		btnRow.className = 'cstpp-recons-btn-row';
		function makeBtn(label, title) {
			var b = document.createElement('input');
			b.type = 'button';
			b.value = label;
			b.title = title || '';
			b.className = 'cstpp-recons-ctl';
			return b;
		}
		var btnStart = makeBtn('⏮', L('Start', 'В начало', 'Inicio', '最初へ'));
		var btnPrev = makeBtn('◀', L('Prev (←)', 'Шаг назад (←)', 'Anterior (←)', '1手戻る (←)'));
		var btnPlay = makeBtn('▶', L('Play / Pause (Space)', 'Воспроизвести (Space)', 'Reproducir / Pausar (Space)', '再生 / 一時停止 (Space)'));
		var btnNext = makeBtn('▶|', L('Next (→)', 'Шаг вперёд (→)', 'Siguiente (→)', '1手進む (→)'));
		var btnEnd = makeBtn('⏭', L('End', 'В конец', 'Fin', '最後へ'));

		var playSpeed = 1.0;
		var speedRow = document.createElement('div');
		speedRow.className = 'cstpp-recons-speed-row';
		var speedLbl = document.createElement('span');
		speedLbl.className = 'cstpp-recons-speed-lbl';
		speedLbl.textContent = L('Speed', 'Скорость', 'Velocidad', '速度');
		var speedSlider = document.createElement('input');
		speedSlider.type = 'range';
		speedSlider.className = 'cstpp-recons-speed-range';
		speedSlider.min = '0.25';
		speedSlider.max = '3';
		speedSlider.step = '0.05';
		speedSlider.value = '1';
		speedSlider.title = L('Playback speed (0.25x – 3.00x)', 'Скорость воспроизведения (0.25x – 3.00x)', 'Velocidad de reproducción (0.25x – 3.00x)', '再生速度 (0.25x – 3.00x)');
		var btnSpeed = makeBtn('1.00x', L('Click to reset speed to 1.00x', 'Нажмите для сброса на 1.00x', 'Clic para restablecer a 1.00x', 'クリックで1.00xにリセット'));
		btnSpeed.className = 'cstpp-recons-ctl cstpp-recons-speed-val';
		speedRow.appendChild(speedLbl);
		speedRow.appendChild(speedSlider);
		speedRow.appendChild(btnSpeed);

		var hasGyroFrames = !!(rec.gyroFrames && rec.gyroFrames.length >= 10);
		var useGyroReplay = hasGyroFrames;
		var btnGyroReplay = null;
		if (hasGyroFrames) {
			btnGyroReplay = makeBtn(
				L('Gyro: ON', 'Гиро: ВКЛ', 'Giro: ON', 'ジャイロ: ON'),
				L('Replay real continuous gyroscope rotations', 'Воспроизводить реальные повороты с гироскопа', 'Reproducir rotaciones reales del giroscopio', '記録された実際のジャイロ回転を再生')
			);
		}

		btnRow.appendChild(btnStart);
		btnRow.appendChild(btnPrev);
		btnRow.appendChild(btnPlay);
		btnRow.appendChild(btnNext);
		btnRow.appendChild(btnEnd);
		if (btnGyroReplay) btnRow.appendChild(btnGyroReplay);
		controls.appendChild(btnRow);
		controls.appendChild(speedRow);
		left.appendChild(controls);

		// Right pane: CubeDB Header + Scramble + Cross Advisor + Annotated Moves + Breakdown Table + Actions
		var right = document.createElement('div');
		right.className = 'cstpp-recons-right';

		var header = document.createElement('div');
		header.className = 'cstpp-recons-header';
		var timeText = penalty === -1 ? 'DNF' : (fmtSec((solveMs || rec.totalMs) + (penalty > 0 ? penalty : 0)) + (penalty > 0 ? '+' : ''));
		var methodSel = document.createElement('select');
		methodSel.className = 'cstpp-recons-method-sel';
		[['cfop', 'CFOP'], ['roux', 'Roux'], ['zz', 'ZZ'], ['zb', 'ZB'], ['beginner', L("Beginner's", 'Новичковый', 'Principiante', '初心者法')]].forEach(function (pair) {
			var o = document.createElement('option');
			o.value = pair[0];
			o.textContent = pair[1];
			methodSel.appendChild(o);
		});
		methodSel.value = activeMethod;

		function renderHeader() {
			header.innerHTML = '';
			var tSp = document.createElement('span');
			tSp.className = 'cstpp-recons-time';
			tSp.textContent = timeText;
			var mSp = document.createElement('span');
			mSp.className = 'cstpp-recons-meta';
			mSp.textContent = rec.totalStm + ' STM / ' + rec.totalEtm + ' ETM · ' + rec.tps.toFixed(2) + ' TPS';
			var bSp = document.createElement('span');
			bSp.className = 'cstpp-recons-badge' + (rec.sourceMode === 'edited' ? ' is-edited' : '');
			bSp.textContent = rec.sourceMode === 'edited'
				? L('Edited', 'Изм.', 'Editado', '編集済')
				: (rec.sourceMode === 'gyro' ? 'Gyro' : (rec.sourceMode === 'vcube' ? 'VCube' : 'Auto'));
			header.appendChild(tSp);
			header.appendChild(mSp);
			header.appendChild(methodSel);
			header.appendChild(bSp);
			if (rec.skipTags && rec.skipTags.length) {
				for (var ti = 0; ti < rec.skipTags.length; ti++) {
					var sk = document.createElement('span');
					sk.className = 'cstpp-recons-badge is-skip';
					sk.textContent = rec.skipTags[ti];
					header.appendChild(sk);
				}
			}
		}
		renderHeader();
		right.appendChild(header);

		var scrBox = document.createElement('div');
		scrBox.className = 'cstpp-recons-scramble';
		scrBox.textContent = L('Scramble: ', 'Скрамбл: ', 'Mezcla: ', 'スクランブル: ') + rec.scramble;
		right.appendChild(scrBox);

		// Optimal Advisor line (all 4 methods: Cross/X-Cross for CFOP & ZB, FB for Roux, EOLine/EOCross for ZZ)
		var crossAdvBox = document.createElement('div');
		crossAdvBox.className = 'cstpp-cross-advisor';
		var xcrossMode = false;
		rec.activeAdvisor = rec.optAdvisor || rec.optCross || null;

		function renderCrossAdvisor() {
			var adv = rec.activeAdvisor || rec.optAdvisor || rec.optCross || null;
			crossAdvBox.innerHTML = '';
			if (!adv) {
				crossAdvBox.style.display = 'none';
				return;
			}
			crossAdvBox.style.display = '';
			var txtSpan = document.createElement('span');
			txtSpan.className = 'cstpp-adv-text';
			txtSpan.textContent = formatAdvisorText(adv, rec, isRu);
			crossAdvBox.appendChild(txtSpan);

			if ((activeMethod === 'cfop' || activeMethod === 'zb') && rec.scramble) {
				var toggleBtn = document.createElement('input');
				toggleBtn.type = 'button';
				toggleBtn.className = 'cstpp-adv-toggle';
				toggleBtn.value = xcrossMode ? L('Cross', 'Крест', 'Cruz', 'クロス') : 'X-Cross';
				toggleBtn.title = xcrossMode
					? L('Show optimal Cross', 'Показать оптимальный крест', 'Mostrar cruz óptima', '最適クロスを表示')
					: L('Compute optimal X-Cross on this face', 'Посчитать оптимальный X-Cross на этой грани', 'Calcular X-Cross óptimo en esta cara', 'この面の最適X-Crossを計算');
				toggleBtn.addEventListener('click', function () {
					xcrossMode = !xcrossMode;
					if (xcrossMode) {
						toggleBtn.disabled = true;
						toggleBtn.value = '…';
						setTimeout(function () {
							var xc = solveOptimalXCross(rec.scramble, rec.crossFace);
							if (xc) {
								rec.activeAdvisor = xc;
							} else {
								xcrossMode = false;
								rec.activeAdvisor = rec.optAdvisor || rec.optCross || null;
							}
							renderCrossAdvisor();
						}, 0);
					} else {
						rec.activeAdvisor = rec.optAdvisor || rec.optCross || null;
						renderCrossAdvisor();
					}
				});
				crossAdvBox.appendChild(toggleBtn);
			}
		}
		renderCrossAdvisor();
		right.appendChild(crossAdvBox);

		var modeBar = document.createElement('div');
		modeBar.className = 'cstpp-recons-modebar';
		var showRaw = false;
		var editMode = 'off'; // 'off' | 'interactive' | 'text'
		var activeRotEditIdx = -1;
		var inlineEditStepIdx = -1;
		var editUndoStack = [];
		var editRedoStack = [];

		function cloneMoveArr(arr) {
			return (arr || []).map(function (m) {
				return { str: m.str, isRot: !!m.isRot, ts: m.ts, isInspection: !!m.isInspection };
			});
		}

		function formatSmartFixReason(sug) {
			if (!sug) return '';
			var det = sug.detail || '';
			if (sug.reasonKey === 'format') return L('fixed spacing / notation', 'исправлены пробелы / нотация', 'espacios / notación corregidos', '表記・スペースを修正');
			if (sug.reasonKey === 'leading_rot') return L('added rotation ' + det, 'добавлен поворот ' + det, 'rotación añadida ' + det, '持ち替え ' + det + ' を追加');
			if (sug.reasonKey === 'modifier') return L('changed ' + det, 'заменено ' + det, 'cambiado ' + det, det + ' に修正');
			if (sug.reasonKey === 'swap') return L('swapped ' + det, 'переставлено ' + det, 'intercambiado ' + det, det + ' を入替');
			if (sug.reasonKey === 'delete') return L('removed extra ' + det, 'удалён лишний ход ' + det, 'eliminado giro extra ' + det, '余分な ' + det + ' を削除');
			if (sug.reasonKey === 'insert') return L('added missing ' + det, 'добавлен пропущенный ход ' + det, 'añadido giro faltante ' + det, '不足していた ' + det + ' を追加');
			if (sug.reasonKey === 'replace') return L('changed ' + det, 'заменено ' + det, 'cambiado ' + det, det + ' に変更');
			if (sug.reasonKey === 'conjugate_tail') return L('auto-adjusted following moves', 'подстроены ходы после смены ориентации', 'giros siguientes ajustados automáticamente', '後続手順を自動調整');
			return det;
		}
		var btnMode = document.createElement('input');
		btnMode.type = 'button';
		btnMode.value = L('View: CubeDB (', 'Вид: CubeDB (', 'Vista: CubeDB (', '表示: CubeDB (') + formatMethodBadge(rec) + ')';
		var btnEdit = document.createElement('input');
		btnEdit.type = 'button';
		btnEdit.className = 'cstpp-recons-edit-btn';
		btnEdit.value = L('Edit', 'Редактор', 'Editar', '編集');
		btnEdit.title = L(
			'Edit reconstruction moves (click rotations or ✎ per step)',
			'Редактировать ходы реконструкции (клик по повороту или ✎ у этапа)',
			'Editar los giros de la reconstrucción (clic en rotaciones o ✎ por paso)',
			'リコンストラクションを編集（持ち替えをクリックまたは各行の✎）'
		);
		var btnResetEdit = document.createElement('input');
		btnResetEdit.type = 'button';
		btnResetEdit.className = 'cstpp-recons-reset-btn';
		btnResetEdit.value = L('Reset', 'Сброс', 'Restablecer', 'リセット');
		btnResetEdit.title = L(
			'Revert manual edits back to automatic reconstruction',
			'Сбросить ручные правки и вернуть автореконструкцию',
			'Revertir ediciones manuales a la reconstrucción automática',
			'手動編集を取り消して自動リコンストラクションに戻す'
		);
		btnResetEdit.style.display = rec.sourceMode === 'edited' ? '' : 'none';
		var btnCopy = document.createElement('input');
		btnCopy.type = 'button';
		btnCopy.value = L('Copy CubeDB', 'Копировать рекон', 'Copiar recon', 'リコンをコピー');
		var btnCopyShare = document.createElement('input');
		btnCopyShare.type = 'button';
		btnCopyShare.value = L('Copy Text', 'Текст (Discord/TG)', 'Texto (Discord/TG)', 'テキスト (Discord/TG)');
		var btnSharePng = document.createElement('input');
		btnSharePng.type = 'button';
		btnSharePng.value = L('Share PNG', 'PNG карточка', 'Tarjeta PNG', 'PNGカード');
		var btnShareGif = document.createElement('input');
		btnShareGif.type = 'button';
		btnShareGif.value = L('Share GIF', 'GIF карточка', 'Tarjeta GIF', 'GIFカード');
		var linkCubeDb = document.createElement('a');
		linkCubeDb.href = rec.cubeDbUrl;
		linkCubeDb.target = '_blank';
		linkCubeDb.rel = 'noopener noreferrer';
		linkCubeDb.className = 'cstpp-recons-link click';
		linkCubeDb.textContent = L('Open in CubeDB ↗', 'Открыть в CubeDB ↗', 'Abrir en CubeDB ↗', 'CubeDBで開く ↗');

		var linkAo1k = document.createElement('a');
		linkAo1k.href = rec.ao1kUrl;
		linkAo1k.target = '_blank';
		linkAo1k.rel = 'noopener noreferrer';
		linkAo1k.className = 'cstpp-recons-link click';
		linkAo1k.textContent = L('Open in Ao1K ↗', 'Открыть в Ao1K ↗', 'Abrir en Ao1K ↗', 'Ao1Kで開く ↗');

		modeBar.appendChild(btnMode);
		modeBar.appendChild(btnEdit);
		modeBar.appendChild(btnResetEdit);
		modeBar.appendChild(btnCopy);
		modeBar.appendChild(btnCopyShare);
		modeBar.appendChild(btnSharePng);
		modeBar.appendChild(btnShareGif);
		modeBar.appendChild(linkCubeDb);
		modeBar.appendChild(linkAo1k);
		right.appendChild(modeBar);

		var algBox = document.createElement('div');
		algBox.className = 'cstpp-recons-alg';
		right.appendChild(algBox);

		var moveSpans = [];
		var lastHighlightedStep = -1;

		function formatEditError(res) {
			if (!res || res.ok) return '';
			if (res.error === 'invalid_token') {
				return L(
					'Invalid move: "' + res.invalidToken + '"',
					'Неизвестный ход: «' + res.invalidToken + '»',
					'Giro inválido: "' + res.invalidToken + '"',
					'無効な手順: "' + res.invalidToken + '"'
				);
			}
			return L(
				'Cube state does not match this solve',
				'Состояние куба не совпадает со сборкой',
				'El estado del cubo no coincide con la resolución',
				'キューブの状態がこのソルブと一致しません'
			);
		}

		function formatFullEditorSeed() {
			var lines = [];
			for (var i = 0; i < rec.steps.length; i++) {
				var st = rec.steps[i];
				var mvs = (st.moves || []).map(function (m) { return m.move.str; }).join(' ');
				if (st.isInspection) {
					lines.push((mvs ? (mvs + ' ') : '') + '// inspection');
				} else {
					lines.push((mvs ? (mvs + ' ') : '') + '// ' + st.label);
				}
			}
			return lines.join('\n');
		}

		function applyUpdatedReconMoves(nextMoves, isManualEdit, keepEditMode, historyOp) {
			stopPlayback();
			activeRotEditIdx = -1;
			inlineEditStepIdx = -1;
			if (historyOp !== 'undo' && historyOp !== 'redo') {
				editUndoStack.push({ moves: cloneMoveArr(rec.moves), sourceMode: rec.sourceMode });
				if (editUndoStack.length > 50) editUndoStack.shift();
				editRedoStack = [];
			}
			if (!keepEditMode) {
				editMode = 'off';
				btnEdit.classList.remove('is-active');
			}

			if (isManualEdit) {
				if (CSTPP.saveReconEdit) {
					CSTPP.saveReconEdit(rec.scramble, rec.rawSol, { moves: nextMoves });
				}
				rec.moves = nextMoves;
				rec.sourceMode = 'edited';
			} else {
				if (CSTPP.deleteReconEdit) {
					CSTPP.deleteReconEdit(rec.scramble, rec.rawSol);
				}
				if (nextMoves && Array.isArray(nextMoves) && (historyOp === 'undo' || historyOp === 'redo')) {
					rec.moves = nextMoves;
					rec.sourceMode = (hasGyroFrames ? 'gyro' : 'auto');
				} else {
					var fresh = reconstructSolve(scrambleStr, rawSolStr, reconExecMs, null, activeMethod);
					rec.moves = fresh.moves;
					rec.sourceMode = fresh.sourceMode;
				}
			}
			clearStmCache();

			var totEtm = 0;
			for (var mi = 0; mi < rec.moves.length; mi++) {
				if (!rec.moves[mi].isInspection) totEtm++;
			}
			rec.totalEtm = totEtm;
			rec.totalStm = countCanonicalStm(rec.moves);
			rec.tps = rec.totalMs > 0 ? rec.totalStm / (rec.totalMs / 1000) : 0;
			rec.zzVariant = activeMethod === 'zz' ? detectZzVariant(rec.scramble, rec.moves) : null;
			var effM = (activeMethod === 'zz' && rec.zzVariant === 'eoline') ? 'zzline' : activeMethod;
			rec.steps = splitIntoMethodSteps(rec.scramble, rec.moves, rec.totalMs, effM);
			var totTurn = 0;
			for (var sf = 0; sf < rec.steps.length; sf++) {
				if (!rec.steps[sf].isInspection) totTurn += (rec.steps[sf].turnMs || 0);
			}
			rec.totalTurnMs = totTurn;
			rec.totalFluency = rec.totalMs > 0 ? Math.min(100, Math.max(0, (totTurn / rec.totalMs) * 100)) : 0;
			rec.skipTags = extractSkipTagsFromSteps(rec.steps, activeMethod);
			rec.extraMoves = analyzeExtraMoves(rec.moves, rec.steps, rec.totalStm, rec.totalEtm);
			rec._tlCurveCache = null;
			rec.cubeDbText = buildCubeDbText(rec.scramble, rec.steps, rec.totalMs, rec.totalStm, rec.totalEtm);
			rec.cubeDbUrl = buildCubeDbUrl(rec.scramble, rec.steps, rec.totalMs);
			rec.ao1kUrl = buildAo1kUrl(rec.scramble, rec.steps, rec.totalMs, rec.totalStm, rec.tps);
			linkCubeDb.href = rec.cubeDbUrl;
			linkAo1k.href = rec.ao1kUrl;
			btnResetEdit.style.display = rec.sourceMode === 'edited' ? '' : 'none';

			if (scene) {
				parsedMoves = [];
				for (var pi = 0; pi < rec.moves.length; pi++) {
					var pm = scene.parseScramble(rec.moves[pi].str, false);
					parsedMoves.push(pm.length > 0 ? pm[0] : null);
				}
			}
			rebuildDiscretePlayTimes();
			slider.max = String(rec.moves.length);
			curStep = Math.min(curStep, rec.moves.length);

			renderHeader();
			renderCrossAdvisor();
			renderAlgBox();
			renderTable();
			renderExtraMoves();
			renderInsights();
			updateTimelineMeta();
			if (scene) rebuildCubeToCurrent(curStep);
			highlightMove(curStep);
		}

		function performEditUndo() {
			if (!editUndoStack.length) return false;
			editRedoStack.push({ moves: cloneMoveArr(rec.moves), sourceMode: rec.sourceMode });
			var prev = editUndoStack.pop();
			applyUpdatedReconMoves(prev.moves, prev.sourceMode === 'edited', editMode === 'interactive', 'undo');
			return true;
		}

		function performEditRedo() {
			if (!editRedoStack.length) return false;
			editUndoStack.push({ moves: cloneMoveArr(rec.moves), sourceMode: rec.sourceMode });
			var nxt = editRedoStack.pop();
			applyUpdatedReconMoves(nxt.moves, nxt.sourceMode === 'edited', editMode === 'interactive', 'redo');
			return true;
		}

		var ROT_PICKER_OPTS = ['y', "y'", 'y2', 'x', "x'", 'x2', 'z', "z'", 'z2'];

		function renderAlgBox() {
			algBox.innerHTML = '';
			moveSpans = new Array(rec.moves.length);
			lastHighlightedStep = -1;

			if (editMode === 'text') {
				var edWrap = document.createElement('div');
				edWrap.className = 'cstpp-recons-editor';

				var ta = document.createElement('textarea');
				ta.className = 'cstpp-recons-editor-ta';
				ta.spellcheck = false;
				ta.value = formatFullEditorSeed();
				ta.rows = Math.max(5, Math.min(11, rec.steps.length + 1));

				var bar = document.createElement('div');
				bar.className = 'cstpp-recons-editor-bar';

				var stMsg = document.createElement('span');
				stMsg.className = 'cstpp-recons-editor-status is-ok';

				var btnBackInt = document.createElement('input');
				btnBackInt.type = 'button';
				btnBackInt.className = 'cstpp-recons-editor-cancel';
				btnBackInt.value = L('Rotations', 'Повороты', 'Rotaciones', '持ち替え');

				var btnSaveEd = document.createElement('input');
				btnSaveEd.type = 'button';
				btnSaveEd.className = 'cstpp-recons-editor-save';
				btnSaveEd.value = L('Save', 'Сохранить', 'Guardar', '保存');

				var btnCancelEd = document.createElement('input');
				btnCancelEd.type = 'button';
				btnCancelEd.className = 'cstpp-recons-editor-cancel';
				btnCancelEd.value = L('Cancel', 'Отмена', 'Cancelar', 'キャンセル');

				var lastValidMoves = null;
				var sugRow = document.createElement('div');
				sugRow.className = 'cstpp-recons-sug-row';
				sugRow.style.display = 'none';
				var lastSug = null;
				function validateFull() {
					var res = buildEditedMovesFromFullText(rec, ta.value);
					if (res.ok) {
						lastValidMoves = res.moves;
						lastSug = null;
						sugRow.style.display = 'none';
						sugRow.innerHTML = '';
						var cStm = countCanonicalStm(res.moves);
						stMsg.className = 'cstpp-recons-editor-status is-ok';
						stMsg.textContent = L('✓ Valid (' + cStm + ' STM)', '✓ Корректно (' + cStm + ' STM)', '✓ Válido (' + cStm + ' STM)', '✓ 有効 (' + cStm + ' STM)');
						btnSaveEd.disabled = false;
					} else {
						lastValidMoves = null;
						stMsg.className = 'cstpp-recons-editor-status is-err';
						stMsg.textContent = '✗ ' + formatEditError(res);
						btnSaveEd.disabled = true;
						lastSug = suggestReconEditFixForFullText(rec, ta.value);
						sugRow.innerHTML = '';
						if (lastSug) {
							var spLbl = document.createElement('span');
							spLbl.className = 'cstpp-recons-sug-txt';
							spLbl.textContent = L('Smart fix: ', 'Умная подсказка: ', 'Sugerencia: ', '自動修正候補: ') + formatSmartFixReason(lastSug);
							var bApply = document.createElement('input');
							bApply.type = 'button';
							bApply.className = 'cstpp-recons-sug-btn';
							bApply.value = L('Apply fix', 'Применить', 'Aplicar', '適用');
							bApply.addEventListener('click', function () {
								if (!lastSug) return;
								ta.value = lastSug.suggestedText;
								validateFull();
								try { ta.focus(); } catch (e) {}
							});
							sugRow.appendChild(spLbl);
							sugRow.appendChild(bApply);
							sugRow.style.display = '';
						} else {
							sugRow.style.display = 'none';
						}
					}
				}
				ta.addEventListener('input', validateFull);
				ta.addEventListener('keydown', function (ev) {
					if (ev.key === 'Escape') {
						ev.preventDefault();
						ev.stopPropagation();
						editMode = 'off';
						btnEdit.classList.remove('is-active');
						renderAlgBox();
						highlightMove(curStep);
					} else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && lastValidMoves) {
						ev.preventDefault();
						ev.stopPropagation();
						applyUpdatedReconMoves(lastValidMoves, true, false);
					}
				});
				btnBackInt.addEventListener('click', function () {
					editMode = 'interactive';
					activeRotEditIdx = -1;
					renderAlgBox();
				});
				btnSaveEd.addEventListener('click', function () {
					if (lastValidMoves) applyUpdatedReconMoves(lastValidMoves, true, false);
				});
				btnCancelEd.addEventListener('click', function () {
					editMode = 'off';
					btnEdit.classList.remove('is-active');
					renderAlgBox();
					highlightMove(curStep);
				});

				bar.appendChild(stMsg);
				bar.appendChild(btnBackInt);
				bar.appendChild(btnSaveEd);
				bar.appendChild(btnCancelEd);
				edWrap.appendChild(ta);
				edWrap.appendChild(bar);
				edWrap.appendChild(sugRow);
				algBox.appendChild(edWrap);
				validateFull();
				setTimeout(function () { try { ta.focus(); } catch (e) {} }, 0);
				return;
			}

			var isIntEdit = (editMode === 'interactive');
			if (isIntEdit) {
				var eBanner = document.createElement('div');
				eBanner.className = 'cstpp-recons-edit-banner';
				var eHint = document.createElement('span');
				eHint.className = 'cstpp-recons-edit-hint';
				eHint.textContent = L(
					'Click any rotation (x/y/z) to change it & auto-adjust following moves · ✎ to edit step',
					'Нажмите на поворот (x/y/z) — поменяется он, а ходы после него подстроятся сами · ✎ для строки',
					'Haz clic en cualquier rotación (x/y/z) para cambiarla y ajustar los giros siguientes · ✎ para editar',
					'回転 (x/y/z) をクリックすると変更し後続手順を自動調整 · ✎ で行編集'
				);
				var btnUndoEd = document.createElement('input');
				btnUndoEd.type = 'button';
				btnUndoEd.className = 'cstpp-recons-inline-btn';
				btnUndoEd.value = '↶';
				btnUndoEd.disabled = !editUndoStack.length;
				btnUndoEd.title = L('Undo (Ctrl+Z)', 'Отменить (Ctrl+Z)', 'Deshacer (Ctrl+Z)', '元に戻す (Ctrl+Z)');
				btnUndoEd.addEventListener('click', function () { performEditUndo(); });

				var btnRedoEd = document.createElement('input');
				btnRedoEd.type = 'button';
				btnRedoEd.className = 'cstpp-recons-inline-btn';
				btnRedoEd.value = '↷';
				btnRedoEd.disabled = !editRedoStack.length;
				btnRedoEd.title = L('Redo (Ctrl+Shift+Z)', 'Повторить (Ctrl+Shift+Z)', 'Rehacer (Ctrl+Shift+Z)', 'やり直す (Ctrl+Shift+Z)');
				btnRedoEd.addEventListener('click', function () { performEditRedo(); });

				var btnSwitchText = document.createElement('input');
				btnSwitchText.type = 'button';
				btnSwitchText.className = 'cstpp-recons-inline-btn';
				btnSwitchText.value = L('Text', 'Текст', 'Texto', 'テキスト');
				btnSwitchText.addEventListener('click', function () {
					editMode = 'text';
					activeRotEditIdx = -1;
					inlineEditStepIdx = -1;
					renderAlgBox();
				});
				var btnDoneEdit = document.createElement('input');
				btnDoneEdit.type = 'button';
				btnDoneEdit.className = 'cstpp-recons-inline-btn';
				btnDoneEdit.value = L('Done', 'Готово', 'Listo', '完了');
				btnDoneEdit.addEventListener('click', function () {
					editMode = 'off';
					activeRotEditIdx = -1;
					inlineEditStepIdx = -1;
					btnEdit.classList.remove('is-active');
					renderAlgBox();
					highlightMove(curStep);
				});
				eBanner.appendChild(eHint);
				eBanner.appendChild(btnUndoEd);
				eBanner.appendChild(btnRedoEd);
				eBanner.appendChild(btnSwitchText);
				eBanner.appendChild(btnDoneEdit);
				algBox.appendChild(eBanner);
			}

			if (showRaw && !isIntEdit) {
				var pre = document.createElement('div');
				pre.className = 'cstpp-recons-line';
				for (var i = 0; i < rec.moves.length; i++) {
					var sp = document.createElement('span');
					sp.className = 'cstpp-recons-mv' + (rec.moves[i].isRot ? ' is-rot' : '');
					sp.textContent = rec.moves[i].str;
					sp.setAttribute('data-idx', String(i + 1));
					moveSpans[i] = sp;
					pre.appendChild(sp);
					pre.appendChild(document.createTextNode(' '));
				}
				algBox.appendChild(pre);
				return;
			}

			var rotChipTitle = L(
				'Click to change rotation & auto-adjust following moves',
				'Нажмите, чтобы изменить поворот и автоматически подстроить следующие ходы',
				'Clic para cambiar la rotación y ajustar los giros siguientes',
				'クリックして持ち替えを変更し後続の手順を自動調整'
			);
			for (var s = 0; s < rec.steps.length; s++) {
				var st = rec.steps[s];
				var line = document.createElement('div');
				line.className = 'cstpp-recons-line' + (isIntEdit ? ' is-editable' : '');
				line.setAttribute('data-step-idx', String(s));

				if (inlineEditStepIdx === s) {
					line.classList.add('is-inline-editing');
					(function (stepIdx, stepObj) {
						var initMvs = (stepObj.moves || []).map(function (it) { return it.move.str; }).join(' ');
						var inp = document.createElement('input');
						inp.type = 'text';
						inp.className = 'cstpp-recons-inline-input';
						inp.spellcheck = false;
						inp.value = initMvs;
						inp.placeholder = stepObj.isInspection ? "y x'" : "M' U R U'";

						var ind = document.createElement('span');
						ind.className = 'cstpp-recons-inline-ind is-ok';
						ind.textContent = '✓';

						var bOk = document.createElement('input');
						bOk.type = 'button';
						bOk.className = 'cstpp-recons-inline-btn is-ok';
						bOk.value = '✓';
						bOk.title = L('Save (Enter)', 'Сохранить (Enter)', 'Guardar (Enter)', '保存 (Enter)');

						var bNo = document.createElement('input');
						bNo.type = 'button';
						bNo.className = 'cstpp-recons-inline-btn';
						bNo.value = '✕';
						bNo.title = L('Cancel (Esc)', 'Отмена (Esc)', 'Cancelar (Esc)', 'キャンセル (Esc)');

						var cmtLbl = document.createElement('span');
						cmtLbl.className = 'cstpp-recons-cmt';
						cmtLbl.textContent = stepObj.isInspection ? '// inspection' : ('// ' + stepObj.label);

						var errRow = document.createElement('div');
						errRow.className = 'cstpp-recons-inline-err';

						var validMoves = null;
						var inlineSug = null;
						function validateInline() {
							var res = buildEditedMovesForStepReplace(rec, stepIdx, inp.value);
							if (res.ok) {
								validMoves = res.moves;
								inlineSug = null;
								ind.className = 'cstpp-recons-inline-ind is-ok';
								ind.textContent = '✓';
								bOk.disabled = false;
								errRow.innerHTML = '';
								errRow.style.display = 'none';
							} else {
								validMoves = null;
								ind.className = 'cstpp-recons-inline-ind is-err';
								ind.textContent = '✗';
								bOk.disabled = true;
								errRow.innerHTML = '';
								var eTxt = document.createElement('span');
								eTxt.textContent = formatEditError(res);
								errRow.appendChild(eTxt);
								inlineSug = suggestReconEditFixForStep(rec, stepIdx, inp.value);
								if (inlineSug) {
									var sWrap = document.createElement('div');
									sWrap.className = 'cstpp-recons-sug-row';
									var sSpan = document.createElement('span');
									sSpan.className = 'cstpp-recons-sug-txt';
									var sCode = document.createElement('code');
									sCode.className = 'cstpp-recons-sug-code';
									sCode.textContent = inlineSug.suggestedText;
									sSpan.appendChild(document.createTextNode(L('Did you mean: ', 'Возможно, вы имели в виду: ', '¿Quisiste decir: ', 'もしかして: ')));
									sSpan.appendChild(sCode);
									var rTxt = formatSmartFixReason(inlineSug);
									if (rTxt) sSpan.appendChild(document.createTextNode(' (' + rTxt + ')'));
									var bApplyIn = document.createElement('input');
									bApplyIn.type = 'button';
									bApplyIn.className = 'cstpp-recons-sug-btn';
									bApplyIn.value = L('Apply', 'Применить', 'Aplicar', '適用');
									bApplyIn.addEventListener('click', function (ev) {
										ev.stopPropagation();
										if (inlineSug && inlineSug.moves) {
											applyUpdatedReconMoves(inlineSug.moves, true, isIntEdit);
										}
									});
									sWrap.appendChild(sSpan);
									sWrap.appendChild(bApplyIn);
									errRow.appendChild(sWrap);
								}
								errRow.style.display = '';
							}
						}
						inp.addEventListener('input', validateInline);
						inp.addEventListener('keydown', function (ev) {
							if (ev.key === 'Enter') {
								ev.preventDefault();
								ev.stopPropagation();
								if (validMoves) applyUpdatedReconMoves(validMoves, true, isIntEdit);
							} else if (ev.key === 'Escape') {
								ev.preventDefault();
								ev.stopPropagation();
								inlineEditStepIdx = -1;
								renderAlgBox();
								highlightMove(curStep);
							}
						});
						bOk.addEventListener('click', function (ev) {
							ev.stopPropagation();
							if (validMoves) applyUpdatedReconMoves(validMoves, true, isIntEdit);
						});
						bNo.addEventListener('click', function (ev) {
							ev.stopPropagation();
							inlineEditStepIdx = -1;
							renderAlgBox();
							highlightMove(curStep);
						});

						var rowTop = document.createElement('div');
						rowTop.className = 'cstpp-recons-inline-row';
						rowTop.appendChild(inp);
						rowTop.appendChild(ind);
						rowTop.appendChild(bOk);
						rowTop.appendChild(bNo);
						rowTop.appendChild(cmtLbl);
						line.appendChild(rowTop);
						line.appendChild(errRow);
						validateInline();
						setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) {} }, 0);
					})(s, st);
					algBox.appendChild(line);
					continue;
				}

				var movesPart = document.createElement('span');
				movesPart.className = 'cstpp-recons-moves';
				for (var m = 0; m < st.moves.length; m++) {
					var item = st.moves[m];
					if (isIntEdit && item.move.isRot && activeRotEditIdx === item.globalIdx) {
						(function (gIdx, curRotStr) {
							var picker = document.createElement('span');
							picker.className = 'cstpp-recons-rot-picker';
							for (var ri = 0; ri < ROT_PICKER_OPTS.length; ri++) {
								(function (optStr) {
									var rb = document.createElement('button');
									rb.type = 'button';
									rb.className = 'cstpp-recons-rot-opt' + (optStr === curRotStr ? ' is-cur-opt' : '');
									rb.textContent = optStr;
									rb.addEventListener('click', function (ev) {
										ev.stopPropagation();
										if (optStr === curRotStr) {
											activeRotEditIdx = -1;
											renderAlgBox();
											return;
										}
										var rRes = replaceRotationAndConjugateTail(rec, gIdx, optStr);
										if (rRes.ok) applyUpdatedReconMoves(rRes.moves, true, true);
									});
									picker.appendChild(rb);
								})(ROT_PICKER_OPTS[ri]);
							}
							var rbDel = document.createElement('button');
							rbDel.type = 'button';
							rbDel.className = 'cstpp-recons-rot-opt is-del';
							rbDel.textContent = '✕';
							rbDel.title = L('Remove rotation & adjust following moves', 'Удалить поворот и подстроить следующие ходы', 'Eliminar rotación y ajustar giros siguientes', '持ち替えを削除して後続手順を調整');
							rbDel.addEventListener('click', function (ev) {
								ev.stopPropagation();
								var dRes = replaceRotationAndConjugateTail(rec, gIdx, '');
								if (dRes.ok) applyUpdatedReconMoves(dRes.moves, true, true);
							});
							var rbCls = document.createElement('button');
							rbCls.type = 'button';
							rbCls.className = 'cstpp-recons-rot-opt';
							rbCls.textContent = '↩';
							rbCls.title = L('Cancel', 'Отмена', 'Cancelar', 'キャンセル');
							rbCls.addEventListener('click', function (ev) {
								ev.stopPropagation();
								activeRotEditIdx = -1;
								renderAlgBox();
							});
							picker.appendChild(rbDel);
							picker.appendChild(rbCls);
							movesPart.appendChild(picker);
						})(item.globalIdx, item.move.str);
						movesPart.appendChild(document.createTextNode(' '));
						continue;
					}

					var msp = document.createElement('span');
					msp.className = 'cstpp-recons-mv' + (item.move.isRot ? ' is-rot' : '') + (isIntEdit && item.move.isRot ? ' is-rot-editable' : '');
					msp.textContent = item.move.str;
					msp.setAttribute('data-idx', String(item.globalIdx + 1));
					if (isIntEdit && item.move.isRot) {
						msp.setAttribute('data-rot-gidx', String(item.globalIdx));
						msp.title = rotChipTitle;
					}
					moveSpans[item.globalIdx] = msp;
					movesPart.appendChild(msp);
					movesPart.appendChild(document.createTextNode(' '));
				}
				var cmt = document.createElement('span');
				cmt.className = 'cstpp-recons-cmt';
				if (st.isInspection) {
					cmt.textContent = '// inspection';
				} else if (st.moves.length === 0) {
					cmt.textContent = '// ' + st.label;
				} else {
					var dur = Math.max(0, st.endMs - st.startMs);
					var stTps = dur > 0 ? (st.stm / (dur / 1000)).toFixed(2) : '0.00';
					cmt.textContent = '// ' + st.label + ' (' + st.stm + ' · ' + fmtSec(dur) + 's · ' + stTps + ' TPS)';
				}
				line.appendChild(movesPart);
				line.appendChild(cmt);
				if (isIntEdit) {
					(function (stepIdxBtn) {
						var bStepEd = document.createElement('button');
						bStepEd.type = 'button';
						bStepEd.className = 'cstpp-recons-step-edit-ico';
						bStepEd.textContent = '✎';
						bStepEd.title = L('Edit this step moves', 'Редактировать ходы этого этапа', 'Editar giros de este paso', 'このステップの手順を編集');
						bStepEd.addEventListener('click', function (ev) {
							ev.stopPropagation();
							activeRotEditIdx = -1;
							inlineEditStepIdx = stepIdxBtn;
							renderAlgBox();
						});
						line.appendChild(bStepEd);
					})(s);
				}
				algBox.appendChild(line);
			}
		}
		renderAlgBox();

		// CubeDB Breakdown Table (with Fluency = t_turning / t_step * 100% + opt cross badge)
		var tbl = document.createElement('table');
		tbl.className = 'cstpp-recons-table';
		function renderTable() {
			tbl.innerHTML = '';
			var thead = document.createElement('tr');
			thead.innerHTML = L(
				'<th>Step</th><th>Time</th><th>STM</th><th>TPS</th><th title="t turning / t step × 100%">Fluency</th><th>%</th>',
				'<th>Этап</th><th>Время</th><th>STM</th><th>TPS</th><th title="t кручения / t этапа × 100%">Fluency</th><th>%</th>',
				'<th>Paso</th><th>Tiempo</th><th>STM</th><th>TPS</th><th title="t giro / t paso × 100%">Fluidez</th><th>%</th>',
				'<th>ステップ</th><th>時間</th><th>STM</th><th>TPS</th><th title="回転時間 / ステップ時間 × 100%">Fluency</th><th>%</th>'
			);
			tbl.appendChild(thead);

			for (var si = 0; si < rec.steps.length; si++) {
				var step = rec.steps[si];
				if (step.isInspection) continue;
				var durMs = Math.max(0, step.endMs - step.startMs);
				var pct = rec.totalMs > 0 ? Math.min(100, Math.round((durMs / rec.totalMs) * 100)) : 0;
				var sTps = durMs > 0 && step.stm > 0 ? (step.stm / (durMs / 1000)).toFixed(2) : '-';
				var fluTxt = step.fluency != null ? Math.round(step.fluency) + '%' : '-';
				var fluTitle = step.fluency != null ? (fmtSec(step.turnMs) + 's / ' + fmtSec(durMs) + 's') : '';
				var stmCell = String(step.stm);
				var optRef = rec.optAdvisor || rec.optCross;
				if (optRef && (
					(step.id === 'cross' && optRef.kind === 'cross') ||
					(step.id === 'fb' && optRef.kind === 'fb') ||
					(step.id === 'eoline' && optRef.kind === 'eoline') ||
					(step.id === 'eocross' && optRef.kind === 'eocross')
				)) {
					stmCell += ' <span class="cstpp-opt-hint">' + (step.stm <= optRef.len ? '✓' : ('opt ' + optRef.len)) + '</span>';
				}
				var tr = document.createElement('tr');
				tr.innerHTML =
					'<td>' + step.label + '</td>' +
					'<td>' + fmtSec(durMs) + 's</td>' +
					'<td>' + stmCell + '</td>' +
					'<td>' + sTps + '</td>' +
					'<td title="' + fluTitle + '">' + fluTxt + '</td>' +
					'<td><span class="cstpp-recons-pct">' + pct + '%</span><span class="cstpp-recons-bar"><i style="width:' + pct + '%"></i></span></td>';
				tbl.appendChild(tr);
			}
			var trTot = document.createElement('tr');
			trTot.className = 'cstpp-recons-total';
			var totFluTitle = fmtSec(rec.totalTurnMs) + 's / ' + fmtSec(rec.totalMs) + 's';
			trTot.innerHTML =
				'<td>' + L('Total', 'Итого', 'Total', '合計') + '</td>' +
				'<td>' + fmtSec(rec.totalMs) + 's</td>' +
				'<td>' + rec.totalStm + '</td>' +
				'<td>' + rec.tps.toFixed(2) + '</td>' +
				'<td title="' + totFluTitle + '">' + (rec.totalMs > 0 ? Math.round(rec.totalFluency) + '%' : '-') + '</td>' +
				'<td>100%</td>';
			tbl.appendChild(trTot);
		}
		renderTable();
		var tblWrap = document.createElement('div');
		tblWrap.className = 'cstpp-recons-table-wrap';
		tblWrap.appendChild(tbl);
		right.appendChild(tblWrap);

		// Extra Moves & AUF Execution Analysis bar
		var extraMovesBox = document.createElement('div');
		extraMovesBox.className = 'cstpp-extra-moves';
		function renderExtraMoves() {
			if (!rec.extraMoves) {
				extraMovesBox.style.display = 'none';
				extraMovesBox.textContent = '';
				return;
			}
			extraMovesBox.style.display = '';
			extraMovesBox.textContent = formatExtraMovesText(rec.extraMoves, loc);
		}
		renderExtraMoves();
		right.appendChild(extraMovesBox);

		// Mini-Coach Solve Insights (1–3 actionable hints)
		var insightsBox = document.createElement('div');
		insightsBox.className = 'cstpp-recons-insights';
		function renderInsights() {
			var list = computeSolveInsights(rec, loc);
			insightsBox.innerHTML = '';
			if (!list.length) {
				insightsBox.style.display = 'none';
				return;
			}
			insightsBox.style.display = '';
			for (var ii = 0; ii < list.length; ii++) {
				var row = document.createElement('div');
				row.className = 'cstpp-recons-insight-item is-' + list[ii].kind;
				row.textContent = (list[ii].kind === 'good' ? '✦ ' : '• ') + list[ii].text;
				insightsBox.appendChild(row);
			}
		}
		renderInsights();
		right.appendChild(insightsBox);

		root.appendChild(left);
		root.appendChild(right);

		// Playback state (supports BOTH continuous 60fps recorded GAN Gyro replay & discrete CubeDB replay!)
		var T = window.THREE_GL;
		var _pbQ = T ? new T.Quaternion() : null;
		var _pbQa = T ? new T.Quaternion() : null;
		var _pbQb = T ? new T.Quaternion() : null;
		var scene = null;
		var parsedScramble = [];
		var parsedCenterOriMoves = [];
		var parsedScrambleGyro = [];
		var parsedMoves = [];
		var discretePlayTimes = [];
		var parsedRawMoves = [];
		var rawMoveTimes = [];
		var curStep = 0;
		var curRawIdx = 0;
		var curPlayMs = 0;
		var playing = false;
		var playOriginWall = 0;
		var playOriginSolveMs = 0;
		var timelineInspMs = getTimelineInspMs(rec);
		var lastGyroFrameMs = hasGyroFrames ? rec.gyroFrames[rec.gyroFrames.length - 5] : 0;
		var effectiveDurationMs = Math.max(timelineInspMs + rec.totalMs, lastGyroFrameMs);

		function rebuildDiscretePlayTimes() {
			timelineInspMs = getTimelineInspMs(rec);
			effectiveDurationMs = Math.max(timelineInspMs + rec.totalMs, lastGyroFrameMs);
			discretePlayTimes = new Array(rec.moves.length);
			var inspCnt = 0;
			for (var ic = 0; ic < rec.moves.length && rec.moves[ic].isInspection; ic++) inspCnt++;
			var prevT = 0;
			for (var mi = 0; mi < rec.moves.length; mi++) {
				var mv = rec.moves[mi];
				if (mv.isInspection) {
					var it = inspCnt > 0 ? Math.round((mi / Math.max(1, inspCnt)) * Math.max(0, timelineInspMs - 40)) : 0;
					discretePlayTimes[mi] = it;
					prevT = it;
				} else {
					var baseT = timelineInspMs + Math.max(0, mv.ts || 0);
					// Give mid-solve inferred rotations a smooth lead-in timestamp BEFORE the next turn
					// so non-gyro 3D playback visibly animates every inferred x/y/z rotation instead of colliding!
					if (mv.isRot) {
						var leadT = Math.max(prevT + 35, baseT - 115);
						if (leadT > baseT) leadT = baseT;
						discretePlayTimes[mi] = leadT;
						prevT = leadT;
					} else {
						var tExec = Math.max(prevT, baseT);
						discretePlayTimes[mi] = tExec;
						prevT = tExec;
					}
				}
			}
		}
		rebuildDiscretePlayTimes();

		var playerState = { scene: null, rafId: null, keyHandler: null };
		activePlayer = playerState;

		function getFaceColors() {
			var faceColors = [0xffffff, 0xff0000, 0x00dd00, 0xffff00, 0xffaa00, 0x0000ff];
			try {
				if (typeof $ !== 'undefined' && $.col2std) {
					faceColors = $.col2std(kernel.getProp('colcube'), [3, 4, 5, 0, 1, 2]);
				}
			} catch (e) {}
			return faceColors;
		}

		function applyGyroAtMs(ms) {
			if (!useGyroReplay || !hasGyroFrames || !scene || !scene.setPlaybackQuaternion || !T) return;
			// Gyro frames start at 0 (inspection start if gyroInspMs > 0, else solve start)
			var gMs = rec.gyroInspMs > 0 ? Math.max(0, ms) : Math.max(0, ms - timelineInspMs);
			sampleGyroPlaybackQuat(rec.gyroFrames, gMs, T, _pbQ, _pbQa, _pbQb);
			scene.setPlaybackQuaternion(_pbQ);
		}

		function getRawCountForStep(stepIdx) {
			if (stepIdx <= 0) return 0;
			if (stepIdx >= rec.moves.length) return parsedRawMoves.length;
			var mv = rec.moves[stepIdx - 1];
			if (mv.isInspection) return 0;
			var ts = timelineInspMs + Math.max(0, mv.ts || 0);
			var count = 0;
			if (mv.isRot) {
				while (count < rawMoveTimes.length && rawMoveTimes[count] < ts) count++;
			} else {
				while (count < rawMoveTimes.length && rawMoveTimes[count] <= ts) count++;
			}
			return count;
		}

		function stepToPlayMs(stepIdx) {
			if (stepIdx <= 0) return 0;
			var idx = Math.min(rec.moves.length - 1, stepIdx - 1);
			if (idx < discretePlayTimes.length && typeof discretePlayTimes[idx] === 'number') {
				return discretePlayTimes[idx];
			}
			var mv = rec.moves[idx];
			return mv ? (mv.isInspection ? 0 : (timelineInspMs + Math.max(0, mv.ts || 0))) : 0;
		}

		function formatClockReadout(dispPlayMs) {
			if (timelineInspMs > 0 && dispPlayMs < timelineInspMs) {
				return L('INSP ', 'ИНСП ', 'INSP ', '確認 ') + fmtSec(dispPlayMs) + ' / ' + fmtSec(rec.totalMs);
			}
			var solveRel = Math.max(0, dispPlayMs - timelineInspMs);
			return fmtSec(Math.min(solveRel, rec.totalMs)) + ' / ' + fmtSec(rec.totalMs);
		}

		function highlightMove(stepIdx, overrideMs) {
			if (stepIdx !== lastHighlightedStep) {
				for (var i = 0; i < moveSpans.length; i++) {
					var el = moveSpans[i];
					if (!el) continue;
					if (i < stepIdx - 1) {
						el.classList.add('is-done');
						el.classList.remove('is-cur');
					} else if (i === stepIdx - 1) {
						el.classList.remove('is-done');
						el.classList.add('is-cur');
					} else {
						el.classList.remove('is-done');
						el.classList.remove('is-cur');
					}
				}
				slider.value = String(stepIdx);
				lastHighlightedStep = stepIdx;
			}
			var dispMs = typeof overrideMs === 'number' ? overrideMs : stepToPlayMs(stepIdx);
			curPlayMs = dispMs;
			timeReadout.textContent = formatClockReadout(dispMs);
			renderTimeline(Math.min(dispMs, timelineInspMs + rec.totalMs));
		}

		function stopPlayback() {
			playing = false;
			btnPlay.value = '▶';
			if (playerState.rafId) {
				cancelAnimationFrame(playerState.rafId);
				playerState.rafId = null;
			}
		}

		function rebuildCubeToCurrent(targetStep) {
			if (!scene) return;
			scene.initializeTwisty({ dimension: 3, faceColors: getFaceColors() });
			if (scene.setReconPlaybackMode) scene.setReconPlaybackMode(true, playSpeed);
			if (useGyroReplay && hasGyroFrames) {
				if (parsedCenterOriMoves.length) scene.applyMoves(parsedCenterOriMoves);
				if (parsedScrambleGyro.length) scene.applyMoves(parsedScrambleGyro);
				var targetRaw = getRawCountForStep(targetStep);
				var batch = [];
				for (var r = 0; r < targetRaw; r++) if (parsedRawMoves[r]) batch.push(parsedRawMoves[r]);
				if (batch.length) scene.applyMoves(batch);
				curRawIdx = targetRaw;
				applyGyroAtMs(stepToPlayMs(targetStep));
			} else {
				if (parsedScramble.length) scene.applyMoves(parsedScramble);
				if (scene.resetPlaybackQuaternion) scene.resetPlaybackQuaternion();
				var sliceMoves = [];
				for (var i = 0; i < targetStep; i++) if (parsedMoves[i]) sliceMoves.push(parsedMoves[i]);
				if (sliceMoves.length) scene.applyMoves(sliceMoves);
			}
		}

		function goToStep(targetStep, animateSingle, force) {
			targetStep = Math.max(0, Math.min(parsedMoves.length, targetStep));
			if (!scene) {
				curStep = targetStep;
				highlightMove(curStep);
				return;
			}
			if (targetStep === curStep && !force) {
				var sameMs = stepToPlayMs(targetStep);
				if (useGyroReplay && hasGyroFrames) {
					applyGyroAtMs(sameMs);
				}
				highlightMove(curStep, sameMs);
				return;
			}
			if (useGyroReplay && hasGyroFrames) {
				var targetRaw = getRawCountForStep(targetStep);
				var targetMs = stepToPlayMs(targetStep);
				if (animateSingle && Math.abs(targetRaw - curRawIdx) <= 3) {
					if (targetRaw > curRawIdx) {
						for (var rf = curRawIdx; rf < targetRaw; rf++) {
							if (parsedRawMoves[rf]) scene.addMoves([parsedRawMoves[rf]]);
						}
					} else if (targetRaw < curRawIdx) {
						for (var rb = curRawIdx - 1; rb >= targetRaw; rb--) {
							if (parsedRawMoves[rb]) scene.addMoves([scene.moveInv(parsedRawMoves[rb])]);
						}
					}
					curRawIdx = targetRaw;
					applyGyroAtMs(targetMs);
				} else {
					rebuildCubeToCurrent(targetStep);
				}
				curStep = targetStep;
				highlightMove(curStep, targetMs);
				return;
			}

			if (animateSingle && Math.abs(targetStep - curStep) <= 2) {
				if (targetStep > curStep) {
					for (var f = curStep; f < targetStep; f++) {
						if (parsedMoves[f]) scene.addMoves([parsedMoves[f]]);
					}
				} else {
					for (var b = curStep - 1; b >= targetStep; b--) {
						if (parsedMoves[b]) scene.addMoves([scene.moveInv(parsedMoves[b])]);
					}
				}
			} else {
				rebuildCubeToCurrent(targetStep);
			}
			curStep = targetStep;
			highlightMove(curStep);
		}

		function playLoop() {
			if (!playing || activePlayer !== playerState) return;
			var speed = playSpeed;
			var elapsedMs = playOriginSolveMs + (performance.now() - playOriginWall) * speed;

			if (useGyroReplay && hasGyroFrames) {
				// Silky 60fps real recorded gyroscope orientation (including inspection if recorded!) + synchronized turns
				applyGyroAtMs(elapsedMs);
				while (curRawIdx < parsedRawMoves.length && rawMoveTimes[curRawIdx] <= elapsedMs) {
					if (parsedRawMoves[curRawIdx] && scene) scene.addMoves([parsedRawMoves[curRawIdx]]);
					curRawIdx++;
				}
				while (curStep < rec.moves.length) {
					var mvTsG = discretePlayTimes[curStep];
					if (mvTsG <= elapsedMs) {
						curStep++;
					} else {
						break;
					}
				}
				highlightMove(curStep, elapsedMs);
				if (curRawIdx >= parsedRawMoves.length && curStep >= rec.moves.length && elapsedMs >= effectiveDurationMs) {
					stopPlayback();
					return;
				}
				playerState.rafId = requestAnimationFrame(playLoop);
				return;
			}

			while (curStep < parsedMoves.length) {
				var mvTs = discretePlayTimes[curStep];
				if (mvTs <= elapsedMs) {
					if (parsedMoves[curStep] && scene) scene.addMoves([parsedMoves[curStep]]);
					curStep++;
					highlightMove(curStep, elapsedMs);
				} else {
					break;
				}
			}
			curPlayMs = elapsedMs;
			timeReadout.textContent = formatClockReadout(elapsedMs);
			renderTimeline(Math.min(elapsedMs, timelineInspMs + rec.totalMs));
			if (curStep >= parsedMoves.length && elapsedMs >= timelineInspMs + rec.totalMs) {
				stopPlayback();
				return;
			}
			playerState.rafId = requestAnimationFrame(playLoop);
		}

		function togglePlay() {
			if (playing) {
				stopPlayback();
				return;
			}
			if (curStep >= parsedMoves.length && (!useGyroReplay || curRawIdx >= parsedRawMoves.length)) {
				goToStep(0, false, true);
			}
			if (scene && scene.setReconPlaybackMode) scene.setReconPlaybackMode(true, playSpeed);
			// Play smoothly from curStep (including animating inspection rotations from step 0 when gyro is OFF
			// OR playing recorded inspection gyro when gyroInspMs > 0!)
			if (useGyroReplay && hasGyroFrames && rec.gyroInspMs <= 0) {
				while (curStep < rec.moves.length && rec.moves[curStep].isInspection) curStep++;
				if (curPlayMs < timelineInspMs) curPlayMs = timelineInspMs;
			}
			highlightMove(curStep, curPlayMs);
			playing = true;
			btnPlay.value = '⏸';
			playOriginWall = performance.now();
			playOriginSolveMs = curPlayMs;
			playerState.rafId = requestAnimationFrame(playLoop);
		}

		btnStart.addEventListener('click', function () { stopPlayback(); goToStep(0, false, true); });
		btnPrev.addEventListener('click', function () { stopPlayback(); goToStep(curStep - 1, true); });
		btnPlay.addEventListener('click', togglePlay);
		btnNext.addEventListener('click', function () { stopPlayback(); goToStep(curStep + 1, true); });
		btnEnd.addEventListener('click', function () { stopPlayback(); goToStep(parsedMoves.length, false); });
		function applyPlaySpeed(nextVal) {
			var v = parseFloat(nextVal);
			if (!isFinite(v)) v = 1;
			playSpeed = Math.max(0.25, Math.min(3, Math.round(v * 20) / 20));
			speedSlider.value = String(playSpeed);
			btnSpeed.value = playSpeed.toFixed(2) + 'x';
			if (scene && scene.setReconPlaybackMode) scene.setReconPlaybackMode(true, playSpeed);
			if (playing) {
				playOriginSolveMs = curPlayMs;
				playOriginWall = performance.now();
			}
		}
		speedSlider.addEventListener('input', function () {
			applyPlaySpeed(speedSlider.value);
		});
		btnSpeed.addEventListener('click', function () {
			applyPlaySpeed(1.0);
		});
		if (btnGyroReplay) {
			btnGyroReplay.addEventListener('click', function () {
				stopPlayback();
				useGyroReplay = !useGyroReplay;
				btnGyroReplay.value = useGyroReplay
					? L('Gyro: ON', 'Гиро: ВКЛ', 'Giro: ON', 'ジャイロ: ON')
					: L('Gyro: OFF', 'Гиро: ВЫКЛ', 'Giro: OFF', 'ジャイロ: OFF');
				rebuildCubeToCurrent(curStep);
				highlightMove(curStep);
			});
		}
		slider.addEventListener('input', function () {
			stopPlayback();
			goToStep(parseInt(slider.value, 10) || 0, false);
		});
		algBox.addEventListener('click', function (e) {
			if (editMode === 'text') return;
			var target = e.target;
			if (target && target.closest && (target.closest('.is-inline-editing') || target.closest('.cstpp-recons-rot-picker'))) return;
			if (editMode === 'interactive' && target && target.classList && target.classList.contains('is-rot-editable')) {
				var rotGIdx = parseInt(target.getAttribute('data-rot-gidx'), 10);
				if (!isNaN(rotGIdx)) {
					stopPlayback();
					inlineEditStepIdx = -1;
					activeRotEditIdx = rotGIdx;
					renderAlgBox();
					return;
				}
			}
			if (target && target.classList && target.classList.contains('cstpp-recons-mv')) {
				var idxAttr = parseInt(target.getAttribute('data-idx'), 10);
				if (!isNaN(idxAttr)) {
					stopPlayback();
					goToStep(idxAttr, Math.abs(idxAttr - curStep) <= 2);
				}
			}
		});

		btnEdit.addEventListener('click', function () {
			stopPlayback();
			inlineEditStepIdx = -1;
			activeRotEditIdx = -1;
			if (editMode === 'off') {
				editMode = 'interactive';
				btnEdit.classList.add('is-active');
			} else {
				editMode = 'off';
				btnEdit.classList.remove('is-active');
			}
			renderAlgBox();
			if (editMode === 'off') highlightMove(curStep);
		});
		btnResetEdit.addEventListener('click', function () {
			applyUpdatedReconMoves(null, false, false);
		});
		btnMode.addEventListener('click', function () {
			editMode = 'off';
			activeRotEditIdx = -1;
			inlineEditStepIdx = -1;
			btnEdit.classList.remove('is-active');
			showRaw = !showRaw;
			btnMode.value = showRaw
				? L('View: Flat moves', 'Вид: По ходам', 'Vista: Giros planos', '表示: フラット手順')
				: (L('View: CubeDB (', 'Вид: CubeDB (', 'Vista: CubeDB (', '表示: CubeDB (') + formatMethodBadge(rec) + ')');
			renderAlgBox();
			highlightMove(curStep);
		});
		methodSel.addEventListener('change', function () {
			inlineEditStepIdx = -1;
			activeRotEditIdx = -1;
			activeMethod = methodSel.value || 'cfop';
			rec.method = activeMethod;
			rec.zzVariant = activeMethod === 'zz' ? detectZzVariant(rec.scramble, rec.moves) : null;
			var effMethod = (activeMethod === 'zz' && rec.zzVariant === 'eoline') ? 'zzline' : activeMethod;
			rec.steps = splitIntoMethodSteps(rec.scramble, rec.moves, rec.totalMs, effMethod);
			var totTurn = 0;
			for (var sf = 0; sf < rec.steps.length; sf++) {
				if (!rec.steps[sf].isInspection) totTurn += (rec.steps[sf].turnMs || 0);
			}
			rec.totalTurnMs = totTurn;
			rec.totalFluency = rec.totalMs > 0 ? Math.min(100, Math.max(0, (totTurn / rec.totalMs) * 100)) : 0;
			rec.skipTags = extractSkipTagsFromSteps(rec.steps, activeMethod);
			rec.extraMoves = analyzeExtraMoves(rec.moves, rec.steps, rec.totalStm, rec.totalEtm);
			xcrossMode = false;
			rec.crossFace = detectSolvedCrossFace(rec.scramble, rec.rawTokens);
			var nextAdv = null;
			if (rec.scramble) {
				if (activeMethod === 'cfop' || activeMethod === 'zb' || activeMethod === 'beginner') {
					nextAdv = solveOptimalCross(rec.scramble, rec.crossFace);
				} else if (activeMethod === 'roux') {
					nextAdv = solveOptimalRouxFB(rec.scramble);
				} else if (activeMethod === 'zz') {
					nextAdv = solveOptimalZZ(rec.scramble, rec.zzVariant !== 'eoline');
				}
			}
			rec.optAdvisor = nextAdv;
			rec.optCross = nextAdv;
			rec.activeAdvisor = nextAdv;
			rec.cubeDbText = buildCubeDbText(rec.scramble, rec.steps, rec.totalMs, rec.totalStm, rec.totalEtm);
			rec.cubeDbUrl = buildCubeDbUrl(rec.scramble, rec.steps, rec.totalMs);
			rec.ao1kUrl = buildAo1kUrl(rec.scramble, rec.steps, rec.totalMs, rec.totalStm, rec.tps);
			linkCubeDb.href = rec.cubeDbUrl;
			linkAo1k.href = rec.ao1kUrl;
			if (!showRaw) {
				btnMode.value = L('View: CubeDB (', 'Вид: CubeDB (', 'Vista: CubeDB (', '表示: CubeDB (') + formatMethodBadge(rec) + ')';
			}
			renderHeader();
			renderCrossAdvisor();
			renderAlgBox();
			renderTable();
			renderExtraMoves();
			renderInsights();
			updateTimelineMeta();
			highlightMove(curStep, curPlayMs);
		});
		btnSharePng.addEventListener('click', function () {
			try {
				if (scene && scene.renderNow) scene.renderNow();
				var glCv = scene && scene.getCanvas ? scene.getCanvas() : cubeStage.querySelector('canvas');
				var cardCv = buildShareCardCanvas(rec, glCv, loc, timeText);
				var fname = 'cstimer++_' + timeText.replace(/[^0-9a-zA-Z._-]/g, '') + '.png';
				var origLabel = btnSharePng.value;

				var notifyPng = function (copied, saved) {
					if (copied && saved) {
						btnSharePng.value = L('✓ Copied & saved', '✓ Скопировано и сохранено', '✓ Copiado y guardado', '✓ コピー＆保存完了');
						if (typeof logohint !== 'undefined' && logohint.push) {
							logohint.push(L('PNG copied to clipboard & saved', 'PNG скопирована в буфер и сохранена', 'PNG copiada al portapapeles y guardada', 'PNGをクリップボードにコピーして保存しました'));
						}
					} else if (copied) {
						btnSharePng.value = L('✓ Copied to clipboard', '✓ Скопировано в буфер', '✓ Copiado', '✓ コピーしました');
						if (typeof logohint !== 'undefined' && logohint.push) {
							logohint.push(L('PNG card copied to clipboard', 'PNG карточка скопирована в буфер обмена', 'Tarjeta PNG copiada al portapapeles', 'PNGカードをクリップボードにコピーしました'));
						}
					} else if (saved) {
						btnSharePng.value = L('✓ PNG saved', '✓ PNG сохранён', '✓ PNG guardado', '✓ PNG保存完了');
						if (typeof logohint !== 'undefined' && logohint.push) {
							logohint.push(L('PNG card saved', 'PNG карточка сохранена', 'Tarjeta PNG guardada', 'PNGカードを保存しました'));
						}
					}
					setTimeout(function () { btnSharePng.value = origLabel; }, 1800);
				};

				var blobPromise = new Promise(function (resolve) {
					if (cardCv.toBlob) {
						cardCv.toBlob(function (b) { resolve(b); }, 'image/png');
					} else {
						resolve(null);
					}
				});

				// Step 1: Copy PNG to clipboard FIRST while document still has focus!
				blobPromise.then(function (blob) {
					if (!blob) return;
					var copyTask = Promise.resolve(false);
					if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && navigator.clipboard.write) {
						copyTask = navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
							function () { return true; },
							function () { return false; }
						);
					}
					copyTask.then(function (copied) {
						if (copied) {
							btnSharePng.value = L('✓ Copied…', '✓ В буфере…', '✓ Copiado…', '✓ コピー済…');
						}
						// Step 2: Open OS File Explorer Save dialog (user can Save or Cancel while keeping clipboard copy!)
						saveBlobWithPicker(blob, fname, 'PNG Image', 'image/png', '.png').then(function (saved) {
							notifyPng(copied, saved);
						});
					});
				});
			} catch (e) {
				console.error('[csTimer++] Share PNG error:', e);
			}
		});

		btnShareGif.addEventListener('click', function () {
			if (!CSTPP.gifEncoder || typeof CSTPP.gifEncoder.encodeGif !== 'function') return;
			try {
				stopPlayback();
				var origLabel = btnShareGif.value;
				btnShareGif.disabled = true;
				btnShareGif.value = isRu ? 'GIF…' : 'GIF…';

				var savedStep = curStep;
				var savedPlayMs = curPlayMs;
				var savedOrbit = (scene && scene.getCameraOrbit) ? scene.getCameraOrbit() : null;
				var theme = getCsTimerThemeColors();
				var gifW = 720, gifH = 380;
				var offCv = document.createElement('canvas');
				offCv.width = gifW;
				offCv.height = gifH;
				var offCtx = offCv.getContext('2d', { willReadFrequently: true });
				if (!offCtx) {
					btnShareGif.disabled = false;
					btnShareGif.value = origLabel;
					return;
				}

				setTimeout(function () {
					try {
						var gyroActiveGif = !!(useGyroReplay && hasGyroFrames);
						var animPlan = buildGifAnimationTimeline(rec, parsedMoves, parsedRawMoves, rawMoveTimes, discretePlayTimes, timelineInspMs, gyroActiveGif);
						var totalMs = Math.max(400, rec.totalMs || effectiveDurationMs || 1000, animPlan.endMs);
						// Smooth ~16-18 fps GIF so every turn, slice, wide move & x/y/z rotation animates fluidly!
						var targetFrames = Math.max(24, Math.min(130, Math.round(totalMs / 60)));
						var delayCs = Math.max(4, Math.min(10, Math.round((totalMs / targetFrames) / 10)));
						var frames = [];
						var glCv = scene && scene.getCanvas ? scene.getCanvas() : cubeStage.querySelector('canvas');

						// Prepare incremental 3D state at start of solve (after inspection)
						var startStepIdx = animPlan.startStepIdx;
						var animItems = animPlan.items;
						var committedAnimIdx = 0;
						var simStepIdx = startStepIdx;
						if (scene) {
							scene.initializeTwisty({ dimension: 3, faceColors: getFaceColors() });
							if (gyroActiveGif) {
								// Exact calibrated camera for real continuous GAN gyroscope replay!
								if (scene.setCameraOrbit) scene.setCameraOrbit(0, (CSTPP.smartCube && CSTPP.smartCube.DEFAULT_PITCH) || 0.5585);
								if (parsedCenterOriMoves.length) scene.applyMoves(parsedCenterOriMoves);
								if (parsedScrambleGyro.length) scene.applyMoves(parsedScrambleGyro);
							} else {
								// Crisp 3-face perspective angle (Top + Front + Right) for non-gyro solves
								if (scene.setCameraOrbit && (!savedOrbit || Math.abs(savedOrbit.yaw) < 0.08)) {
									scene.setCameraOrbit(0.38, 0.48);
								}
								if (parsedScramble.length) scene.applyMoves(parsedScramble);
								if (scene.resetPlaybackQuaternion) scene.resetPlaybackQuaternion();
								var inspBatch = [];
								for (var ii = 0; ii < startStepIdx; ii++) if (parsedMoves[ii]) inspBatch.push(parsedMoves[ii]);
								if (inspBatch.length) scene.applyMoves(inspBatch);
							}
						}

						for (var fi = 0; fi <= targetFrames; fi++) {
							var isLast = (fi === targetFrames);
							var tMs = isLast ? totalMs : Math.round((fi / targetFrames) * totalMs);

							if (scene) {
								if (scene.clearMovePreview) scene.clearMovePreview();
								var commitBatch = [];
								while (committedAnimIdx < animItems.length && (isLast || animItems[committedAnimIdx].endMs <= tMs)) {
									commitBatch.push(animItems[committedAnimIdx].move);
									committedAnimIdx++;
								}
								if (commitBatch.length) scene.applyMoves(commitBatch);

								// Smoothly animate any turn or whole-cube rotation currently in progress at tMs!
								if (!isLast && committedAnimIdx < animItems.length && scene.setMovePreview) {
									var activeIt = animItems[committedAnimIdx];
									if (tMs > activeIt.startMs && tMs < activeIt.endMs) {
										var frac = (tMs - activeIt.startMs) / Math.max(1, activeIt.endMs - activeIt.startMs);
										scene.setMovePreview(activeIt.move, frac);
									}
								}

								if (gyroActiveGif) {
									var tGifTimeline = timelineInspMs + tMs;
									applyGyroAtMs(tGifTimeline);
									while (simStepIdx < rec.moves.length && (isLast || Math.max(0, rec.moves[simStepIdx].ts || 0) <= tMs)) {
										simStepIdx++;
									}
								} else {
									if (isLast) {
										simStepIdx = rec.moves.length;
									} else if (committedAnimIdx < animItems.length && tMs > animItems[committedAnimIdx].startMs) {
										simStepIdx = animItems[committedAnimIdx].stepIdx || simStepIdx;
									} else if (committedAnimIdx > 0) {
										simStepIdx = animItems[committedAnimIdx - 1].stepIdx || simStepIdx;
									}
								}
								if (scene.renderNow) scene.renderNow();
							} else {
								while (simStepIdx < rec.moves.length && (isLast || Math.max(0, rec.moves[simStepIdx].ts || 0) <= tMs)) {
									simStepIdx++;
								}
							}

							drawGifCardFrame(offCtx, gifW, gifH, rec, glCv, theme, loc, timeText, Math.min(tMs, rec.totalMs || totalMs), simStepIdx, isLast, gyroActiveGif);
							var imgData = offCtx.getImageData(0, 0, gifW, gifH).data;
							frames.push({
								rgba: new Uint8Array(imgData),
								delayCs: isLast ? 200 : (fi === 0 ? Math.max(delayCs, 25) : delayCs)
							});
						}
						if (scene && scene.clearMovePreview) scene.clearMovePreview();

						// Restore interactive 3D player camera & step back to where user was
						if (scene && scene.setCameraOrbit && savedOrbit) {
							scene.setCameraOrbit(savedOrbit.yaw, savedOrbit.pitch);
						}
						rebuildCubeToCurrent(savedStep);
						curStep = savedStep;
						highlightMove(curStep, savedPlayMs);

						// Seed GIF palette with exact csTimer theme + anti-aliased text blends + 6 cube sticker colors + stage colors
						var faceCols = getFaceColors();
						var aaFg1 = rgbToHex(mixRgb(theme.fgRgb, theme.reconBgRgb, 0.35));
						var aaFg2 = rgbToHex(mixRgb(theme.fgRgb, theme.reconBgRgb, 0.65));
						var aaLink = rgbToHex(mixRgb(theme.linkRgb, theme.reconBgRgb, 0.45));
						var seedColors = [
							theme.bg, theme.board, theme.reconBg, theme.fg, theme.muted, theme.border,
							theme.button, theme.buttonText, theme.link, theme.logoBg, theme.logoFg, theme.pb,
							aaFg1, aaFg2, aaLink,
							'#8c96a6', '#56b4c8', '#5ec28b', '#6898e5', '#8588e2', '#e2965e', '#b185db'
						].concat(faceCols);
						var gifBytes = CSTPP.gifEncoder.encodeGif(gifW, gifH, frames, seedColors);
						var gifBlob = new Blob([gifBytes], { type: 'image/gif' });
						var fname = 'cstimer++_' + timeText.replace(/[^0-9a-zA-Z._-]/g, '') + '.gif';

						saveBlobWithPicker(gifBlob, fname, 'GIF Animation', 'image/gif', '.gif').then(function (saved) {
							btnShareGif.disabled = false;
							if (saved) {
								btnShareGif.value = L('✓ GIF saved', '✓ GIF сохранён', '✓ GIF guardado', '✓ GIF保存完了');
								if (typeof logohint !== 'undefined' && logohint.push) {
									logohint.push(L('GIF card saved', 'GIF карточка сохранена', 'Tarjeta GIF guardada', 'GIFカードを保存しました'));
								}
								setTimeout(function () { btnShareGif.value = origLabel; }, 1800);
							} else {
								btnShareGif.value = origLabel;
							}
						});
					} catch (innerErr) {
						console.error('[csTimer++] Share GIF error:', innerErr);
						if (scene && scene.setCameraOrbit && savedOrbit) {
							scene.setCameraOrbit(savedOrbit.yaw, savedOrbit.pitch);
						}
						rebuildCubeToCurrent(savedStep);
						curStep = savedStep;
						highlightMove(curStep, savedPlayMs);
						btnShareGif.disabled = false;
						btnShareGif.value = origLabel;
					}
				}, 16);
			} catch (e) {
				console.error('[csTimer++] Share GIF error:', e);
				btnShareGif.disabled = false;
			}
		});

		// Interactive scrubbing on TPS/Pause timeline (click or drag jumps 3D replay straight to that timestamp!)
		var tlScrubbing = false;
		function scrubTimelineAtClientX(clientX) {
			var rect = timelineCv.getBoundingClientRect ? timelineCv.getBoundingClientRect() : null;
			if (!rect || rect.width <= 0) return;
			var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
			var targetMs = ratio * Math.max(1, timelineInspMs + rec.totalMs);
			stopPlayback();
			var targetStep = 0;
			for (var i = 0; i < rec.moves.length; i++) {
				if (discretePlayTimes[i] <= targetMs) {
					targetStep = i + 1;
				} else {
					break;
				}
			}
			goToStep(targetStep, false, true);
			if (useGyroReplay && hasGyroFrames) applyGyroAtMs(targetMs);
			highlightMove(curStep, targetMs);
		}
		timelineCv.addEventListener('pointerdown', function (e) {
			tlScrubbing = true;
			if (timelineCv.setPointerCapture && e.pointerId != null) {
				try { timelineCv.setPointerCapture(e.pointerId); } catch (err) {}
			}
			scrubTimelineAtClientX(e.clientX);
		});
		timelineCv.addEventListener('pointermove', function (e) {
			if (!tlScrubbing) return;
			scrubTimelineAtClientX(e.clientX);
		});
		timelineCv.addEventListener('pointerup', function () { tlScrubbing = false; });
		timelineCv.addEventListener('pointercancel', function () { tlScrubbing = false; });
		btnCopy.addEventListener('click', function () {
			var txt = rec.cubeDbText;
			var okMsg = L('CubeDB reconstruction copied', 'Реконструкция скопирована', 'Reconstrucción copiada', 'リコンストラクションをコピーしました');
			if (typeof $ !== 'undefined' && $.clipboardCopy) {
				$.clipboardCopy(txt).then(function () {
					if (typeof logohint !== 'undefined' && logohint.push) logohint.push(okMsg);
				});
			} else if (navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(txt).then(function () {
					if (typeof logohint !== 'undefined' && logohint.push) logohint.push(okMsg);
				}, function () {});
			}
		});
		btnCopyShare.addEventListener('click', function () {
			var txt = formatReconShareText(rec, loc, timeText);
			var origVal = btnCopyShare.value;
			var okMsg = L('Formatted reconstruction copied', 'Текст для Discord/TG скопирован', 'Texto formateado copiado', 'Discord/TG用テキストをコピーしました');
			var done = function () {
				btnCopyShare.value = L('✓ Copied', '✓ Скопировано', '✓ Copiado', '✓ コピー済');
				if (typeof logohint !== 'undefined' && logohint.push) logohint.push(okMsg);
				setTimeout(function () { btnCopyShare.value = origVal; }, 1400);
			};
			if (typeof $ !== 'undefined' && $.clipboardCopy) {
				$.clipboardCopy(txt).then(done);
			} else if (navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(txt).then(done, function () {});
			}
		});

		playerState.keyHandler = function (e) {
			if (!activePlayer || activePlayer !== playerState) return;
			var tgt = e.target;
			if (tgt && (/^(TEXTAREA|SELECT)$/.test(tgt.tagName || '') ||
				(tgt.tagName === 'INPUT' && tgt !== slider && !/^(button|submit|reset|range)$/i.test(tgt.type || '')))) {
				return;
			}
			if (tgt === speedSlider && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
				return;
			}
			if (e.code === 'Escape' && activeRotEditIdx >= 0) {
				e.preventDefault();
				e.stopImmediatePropagation();
				activeRotEditIdx = -1;
				renderAlgBox();
				return;
			}
			if ((e.ctrlKey || e.metaKey) && !e.altKey && (editMode !== 'off' || editUndoStack.length > 0 || editRedoStack.length > 0)) {
				if (e.code === 'KeyZ' || String(e.key || '').toLowerCase() === 'z') {
					e.preventDefault();
					e.stopImmediatePropagation();
					if (e.shiftKey) performEditRedo();
					else performEditUndo();
					return;
				}
				if (e.code === 'KeyY' || String(e.key || '').toLowerCase() === 'y') {
					e.preventDefault();
					e.stopImmediatePropagation();
					performEditRedo();
					return;
				}
			}
			if (e.code === 'Space') {
				e.preventDefault();
				e.stopImmediatePropagation();
				togglePlay();
			} else if (e.code === 'ArrowLeft') {
				e.preventDefault();
				e.stopImmediatePropagation();
				stopPlayback();
				goToStep(curStep - 1, true);
			} else if (e.code === 'ArrowRight') {
				e.preventDefault();
				e.stopImmediatePropagation();
				stopPlayback();
				goToStep(curStep + 1, true);
			}
		};
		document.addEventListener('keydown', playerState.keyHandler, true);

		var title = L('CubeDB Reconstruction', 'Реконструкция (CubeDB)', 'Reconstrucción (CubeDB)', 'リコンストラクション (CubeDB)') +
			(solveIdx !== null ? ' — #' + (solveIdx + 1) : '');

		kernel.showDialog(
			[$(root), cleanupActivePlayer, undefined, cleanupActivePlayer],
			'cstpp-recons',
			title,
			function () {
				if (!CSTPP.smartCube || !CSTPP.smartCube.createScene) return;
				try {
					scene = CSTPP.smartCube.createScene();
					playerState.scene = scene;
					cubeStage.innerHTML = '';
					cubeStage.appendChild(scene.getDomElement());

					scene.initializeTwisty({ dimension: 3, faceColors: getFaceColors() });
					scene.resize();

					parsedScramble = scene.parseScramble(rec.scramble, false);
					parsedCenterOriMoves = [];
					parsedScrambleGyro = parsedScramble;
					if (rec.gyroCenterOri && typeof mathlib !== 'undefined' && mathlib.CubieCube &&
						typeof cubeutil !== 'undefined' && cubeutil.getConjMoves) {
						var cRotStr = mathlib.CubieCube.rot2str[rec.gyroCenterOri] || '';
						if (cRotStr) parsedCenterOriMoves = scene.parseScramble(cRotStr, false);
						parsedScrambleGyro = scene.parseScramble(cubeutil.getConjMoves(rec.scramble, true, rec.gyroCenterOri), false);
					}
					parsedMoves = [];
					for (var i = 0; i < rec.moves.length; i++) {
						var pm = scene.parseScramble(rec.moves[i].str, false);
						parsedMoves.push(pm.length > 0 ? pm[0] : null);
					}
					parsedRawMoves = [];
					rawMoveTimes = [];
					for (var r = 0; r < rec.rawTokens.length; r++) {
						var rStr = rec.rawTokens[r].move;
						if (rec.gyroCenterOri && typeof cubeutil !== 'undefined' && cubeutil.getConjMoves) {
							rStr = cubeutil.getConjMoves(rStr, true, rec.gyroCenterOri);
						}
						var prm = scene.parseScramble(rStr, false);
						if (prm.length > 0) {
							parsedRawMoves.push(prm[0]);
							rawMoveTimes.push(timelineInspMs + Math.max(0, rec.rawTokens[r].ts || 0));
						}
					}
					if (scene.setReconPlaybackMode) scene.setReconPlaybackMode(true, playSpeed);
					var startStep = 0;
					if (!(useGyroReplay && rec.gyroInspMs > 0)) {
						while (startStep < rec.moves.length && rec.moves[startStep].isInspection) startStep++;
					}
					curStep = startStep;
					rebuildCubeToCurrent(curStep);
					highlightMove(curStep, curStep === 0 ? 0 : timelineInspMs);
				} catch (err) {
					console.error('[csTimer++] 3D reconstruction player error:', err);
				}
			}
		);
	}

	function installCubeDbRecons() {
		if (CSTPP._reconsInstalled) return;
		CSTPP._reconsInstalled = true;

		// 1) Hook "Review" click inside Solves No. X modal (calls replay.popupReplay)
		if (typeof replay !== 'undefined' && typeof replay.popupReplay === 'function') {
			var origPopupReplay = replay.popupReplay;
			replay.popupReplay = function (scrambleStr, reconsStr, puzzle) {
				var pType = puzzle || (typeof tools !== 'undefined' && tools.getCurPuzzle && tools.getCurPuzzle()) || '333';
				if (typeof tools !== 'undefined' && tools.puzzleType && tools.puzzleType(pType)) {
					pType = tools.puzzleType(pType);
				}
				if (pType === '333' && reconsStr && scrambleStr !== '~') {
					var meta = findMatchingSolveMeta(scrambleStr, reconsStr);
					openCubeDbModal(scrambleStr, reconsStr, meta);
					return;
				}
				return origPopupReplay.apply(this, arguments);
			};
		}

		// Ensure WebGL scene & Spacebar/Arrow keyHandler always clean up when dialog closes via Esc or replacement
		kernel.regListener('cstppReconsDlg', 'dialog', function (sig, diagclass) {
			if (diagclass === null || (diagclass && diagclass !== 'cstpp-recons')) {
				cleanupActivePlayer();
			}
		});

		// 2) Hook "Reconstruct" button inside Solves No. X modal (pushes 'reqrec' signal)
		kernel.regListener('cstppRecons', 'reqrec', function (sig, val) {
			if (!val || !val[0] || !val[0][4] || !val[0][4][0]) return;
			var timeObj = val[0];
			var idx = val[1];
			var puz = (typeof timeObj[4][1] === 'string' && timeObj[4][1]) || '333';
			if (typeof tools !== 'undefined' && tools.puzzleType && tools.puzzleType(puz)) {
				puz = tools.puzzleType(puz);
			}
			if (puz !== '333') return;
			setTimeout(function () {
				openCubeDbModal(timeObj[1] || '', timeObj[4][0], { timeObj: timeObj, idx: idx });
			}, 0);
		});

		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppReconsDlgClose', 'dialog', function (sig, val) {
				if (activePlayer && val !== 'cstpp-recons') {
					cleanupActivePlayer();
				}
			});
		}

		if (CSTPP.on) {
			CSTPP.on('gyroStoreUpdated', clearStmCache);
			CSTPP.on('reconEditUpdated', clearStmCache);
		}

		CSTPP.recons = {
			reconstructSolve: reconstructSolve,
			resolveReconExecMs: resolveReconExecMs,
			countSolveStm: countSolveStm,
			clearStmCache: clearStmCache,
			computeSolveMetricsFast: computeSolveMetricsFast,
			extractSolveLlCase: extractSolveLlCase,
			identCMLL: identCMLL,
			solveOptimalCross: solveOptimalCross,
			isOptimalCrossSolve: function (scrambleStr, rawSolStr, crossStepStm) {
				if (!scrambleStr || !rawSolStr || !(crossStepStm > 0)) return false;
				var rawTokens = parseRawTimedMoves(rawSolStr);
				if (!rawTokens || !rawTokens.length) return false;
				var face = detectSolvedCrossFace(scrambleStr, rawTokens);
				var opt = solveOptimalCross(scrambleStr, face);
				return !!(opt && opt.len > 0 && crossStepStm <= opt.len);
			},
			solveOptimalXCross: solveOptimalXCross,
			solveOptimalZZ: solveOptimalZZ,
			solveOptimalRouxFB: solveOptimalRouxFB,
			polishAdvisorCandidate: polishAdvisorCandidate,
			detectZzVariant: detectZzVariant,
			analyzeExtraMoves: analyzeExtraMoves,
			formatExtraMovesText: formatExtraMovesText,
			getTimelineStepColor: getTimelineStepColor,
			getTimelineInspMs: getTimelineInspMs,
			computeTimelineRecogExecTotals: computeTimelineRecogExecTotals,
			drawTimelineToCtx: drawTimelineToCtx,
			formatReconShareText: formatReconShareText,
			getCsTimerThemeColors: getCsTimerThemeColors,
			splitIntoMethodSteps: splitIntoMethodSteps,
			optimizeReconRotations: optimizeReconRotations,
			buildShareCardCanvas: buildShareCardCanvas,
			drawGifCardFrame: drawGifCardFrame,
			buildGifAnimationTimeline: buildGifAnimationTimeline,
			normalizeEditedMoveToken: normalizeEditedMoveToken,
			parseEditedMovesText: parseEditedMovesText,
			conjugateMoveByOriDelta: conjugateMoveByOriDelta,
			replaceRotationAndConjugateTail: replaceRotationAndConjugateTail,
			buildEditedMovesForStepReplace: buildEditedMovesForStepReplace,
			buildEditedMovesFromFullText: buildEditedMovesFromFullText,
			suggestReconEditFixForStep: suggestReconEditFixForStep,
			suggestReconEditFixForFullText: suggestReconEditFixForFullText,
			openCubeDbModal: openCubeDbModal,
			buildCubeDbUrl: buildCubeDbUrl,
			buildAo1kUrl: buildAo1kUrl,
			computeSolveInsights: computeSolveInsights,
			verifyEquivalence: verifyEquivalence,
			sampleGyroPlaybackQuat: sampleGyroPlaybackQuat
		};
	}

	CSTPP.onReady(installCubeDbRecons);
})();
