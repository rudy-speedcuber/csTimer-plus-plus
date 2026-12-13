"use strict";

/**
 * csTimer++ — Custom Scramble Group ("csTimer++" right below "Input")
 *
 * Includes ALL extension scrambles in one clean category:
 *  1. Cross (CN)   — 6-face color-neutral Cross auto-stop trainer
 *  2. X-Cross (CN) — 6-face color-neutral X-Cross auto-stop trainer
 *  3. F2L (CN)     — 6-face color-neutral Full F2L auto-stop trainer
 *  4. Weakest Alg  — Smart trainer picking your slowest OLL/PLL/CMLL/COLL/ZBLL cases from Algorithm Statistics
 *  5. Alg Drill    — Focused algorithm drill for SmartCube & VCube (case subsets or custom algorithms + clean % / TPS)
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var SCR_TYPE = 'crossprac';
	var XCROSS_TYPE = 'xcrossprac';
	var F2L_TYPE = 'f2lprac';
	var WEAK_ALG_TYPE = 'weakalg';
	var ALG_DRILL_TYPE = 'algdrill';

	var AUTO_STOP_TYPES = {
		crossprac: { label: 'Cross (CN)', targetProg: 6 },
		xcrossprac: { label: 'X-Cross (CN)', targetProg: 5 },
		f2lprac: { label: 'F2L (CN)', targetProg: 2 }
	};
	var ALL_CUSTOM_TYPES = {
		crossprac: 1,
		xcrossprac: 1,
		f2lprac: 1,
		weakalg: 1,
		algdrill: 1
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

	var drillSessionStats = {
		attempts: 0,
		cleanCount: 0,
		totalMs: 0,
		recogMs: 0,
		execMs: 0,
		tpsSum: 0,
		tpsCnt: 0,
		lastCase: ''
	};
	var lastGeneratedCaseLabel = '';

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

	function getDrillConfig() {
		var cfg = CSTPP.getConfig ? CSTPP.getConfig() : null;
		var d = (cfg && cfg.drill && typeof cfg.drill === 'object') ? cfg.drill : {};
		return {
			mode: d.mode === 'custom' ? 'custom' : 'set',
			set: /^(OLL|PLL|CMLL|COLL|ZBLL)$/.test(d.set || '') ? d.set : 'PLL',
			selectedIds: Array.isArray(d.selectedIds) ? d.selectedIds.slice() : [],
			customAlg: typeof d.customAlg === 'string' ? d.customAlg : "R U R' U' R' F R2 U' R' U' R U R' F'",
			weakSet: /^(AUTO|OLL|PLL|CMLL|COLL|ZBLL)$/.test(d.weakSet || '') ? d.weakSet : 'AUTO'
		};
	}

	function saveDrillConfig(patch) {
		var cur = getDrillConfig();
		var next = Object.assign({}, cur, patch || {});
		if (CSTPP.updateConfig) {
			CSTPP.updateConfig('drill', next);
		}
		return next;
	}

	function getSetScramblerInfo(caseSet) {
		var key = String(caseSet || 'PLL').toLowerCase();
		if (typeof scrMgr !== 'undefined') {
			var entry = scrMgr.scramblers ? scrMgr.scramblers[key] : null;
			var fn = Array.isArray(entry) ? entry[0] : (typeof entry === 'function' ? entry : null);
			var names = null;
			if (typeof scrMgr.getExtra === 'function') {
				var ex = scrMgr.getExtra(key, 0);
				if (Array.isArray(ex) && ex.length > 0) names = ex;
			}
			if (!names && Array.isArray(entry) && Array.isArray(entry[1]) && Array.isArray(entry[1][0])) {
				names = entry[1][0];
			}
			return { key: key, fn: fn, names: names };
		}
		return { key: key, fn: null, names: null };
	}

	function generateCaseScrambleById(caseSet, caseId) {
		var info = getSetScramblerInfo(caseSet);
		if (info.fn) {
			try {
				var scr = info.fn(info.key, 0, typeof caseId === 'number' && caseId >= 0 ? caseId : undefined);
				if (scr && typeof scr === 'string' && scr.trim()) return scr.trim();
			} catch (e) {}
		}
		if (typeof scramble_333 !== 'undefined') {
			if (caseSet === 'CMLL' && scramble_333.getCMLLScramble) return scramble_333.getCMLLScramble('cmll', 0, caseId);
			if (caseSet === 'COLL' && scramble_333.getCOLLScramble) return scramble_333.getCOLLScramble('coll', 0, caseId);
			if (caseSet === 'ZBLL' && scramble_333.getZBLLScramble) return scramble_333.getZBLLScramble('zbll', 0, caseId);
			if (scramble_333.getLLScramble) return scramble_333.getLLScramble('ll', 0);
			if (scramble_333.getRandomScramble) return scramble_333.getRandomScramble();
		}
		return "R U R' U'";
	}

	function invertAlgToScramble(algStr) {
		if (!algStr || typeof algStr !== 'string') return null;
		if (typeof mathlib === 'undefined' || !mathlib.CubieCube || typeof scramble_333 === 'undefined' || !scramble_333.genFacelet) {
			return null;
		}
		var clean = algStr.replace(/[\(\)\[\],]/g, ' ').trim();
		if (!clean) return null;
		var cc = new mathlib.CubieCube();
		var tokens = clean.split(/\s+/);
		var valid = 0;
		for (var i = 0; i < tokens.length; i++) {
			var tok = tokens[i];
			var lowWide = /^([rludfb])([2']?)$/.exec(tok);
			if (lowWide) {
				tok = lowWide[1].toUpperCase() + 'w' + lowWide[2];
			}
			if (/^(?:[URFDLB]w?|[MESxyz])[2']?$/.test(tok)) {
				cc.selfMoveStr(tok, false);
				valid++;
			}
		}
		if (valid === 0) return null;
		var inv = new mathlib.CubieCube();
		inv.invFrom(cc);
		var fl = inv.toFaceCube();
		var scr = scramble_333.genFacelet(fl);
		return scr && scr.trim() ? scr.trim() : null;
	}

	function pickWeakestCases(preferredSet) {
		if (!CSTPP.algStats || typeof CSTPP.algStats.aggregateLlStats !== 'function') {
			return { set: 'PLL', cases: [] };
		}
		var order = [];
		if (preferredSet && preferredSet !== 'AUTO') {
			order = [preferredSet];
		} else {
			var method = CSTPP.getSolvingMethod ? CSTPP.getSolvingMethod() : 'cfop';
			if (method === 'roux') order = ['CMLL', 'PLL', 'OLL', 'COLL', 'ZBLL'];
			else if (method === 'zz' || method === 'zb') order = ['ZBLL', 'COLL', 'PLL', 'OLL', 'CMLL'];
			else order = ['PLL', 'OLL', 'COLL', 'CMLL', 'ZBLL'];
		}
		for (var i = 0; i < order.length; i++) {
			var s = order[i];
			var agg = CSTPP.algStats.aggregateLlStats(s, 0);
			if (agg && agg.rows && agg.rows.length > 0) {
				var sorted = agg.rows.slice().sort(function (a, b) {
					return (b.avgTotal || 0) - (a.avgTotal || 0);
				});
				return { set: s, cases: sorted.slice(0, 5) };
			}
		}
		return { set: (preferredSet && preferredSet !== 'AUTO') ? preferredSet : 'PLL', cases: [] };
	}

	function generateWeakestAlgScramble() {
		var dcfg = getDrillConfig();
		var picked = pickWeakestCases(dcfg.weakSet);
		if (picked.cases.length > 0) {
			// Weight toward slowest case (index 0 has highest weight)
			var totalW = 0;
			for (var i = 0; i < picked.cases.length; i++) totalW += (picked.cases.length - i);
			var r = Math.random() * totalW;
			var chosen = picked.cases[0];
			for (var j = 0; j < picked.cases.length; j++) {
				r -= (picked.cases.length - j);
				if (r <= 0) { chosen = picked.cases[j]; break; }
			}
			lastGeneratedCaseLabel = picked.set + ' ' + chosen.name;
			drillSessionStats.lastCase = lastGeneratedCaseLabel;
			return generateCaseScrambleById(picked.set, chosen.id);
		}
		lastGeneratedCaseLabel = picked.set + ' (random)';
		drillSessionStats.lastCase = lastGeneratedCaseLabel;
		return generateCaseScrambleById(picked.set, -1);
	}

	function generateAlgDrillScramble() {
		var dcfg = getDrillConfig();
		if (dcfg.mode === 'custom') {
			var lines = String(dcfg.customAlg || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
			if (lines.length > 0) {
				var line = lines[Math.floor(Math.random() * lines.length)];
				var setup = invertAlgToScramble(line);
				if (setup) {
					lastGeneratedCaseLabel = 'Custom: ' + (line.length > 26 ? line.slice(0, 26) + '…' : line);
					drillSessionStats.lastCase = lastGeneratedCaseLabel;
					return setup;
				}
			}
		}
		var info = getSetScramblerInfo(dcfg.set);
		var pool = dcfg.selectedIds.filter(function (id) {
			return typeof id === 'number' && id >= 0 && (!info.names || id < info.names.length);
		});
		var chosenId = -1;
		if (pool.length > 0) {
			chosenId = pool[Math.floor(Math.random() * pool.length)];
		} else if (info.names && info.names.length > 0) {
			chosenId = Math.floor(Math.random() * info.names.length);
		}
		var nm = (info.names && chosenId >= 0 && info.names[chosenId]) ? info.names[chosenId] : ('#' + chosenId);
		lastGeneratedCaseLabel = dcfg.set + ' ' + nm;
		drillSessionStats.lastCase = lastGeneratedCaseLabel;
		return generateCaseScrambleById(dcfg.set, chosenId);
	}

	function generateCrossPracticeScramble() {
		return scramble_333.getRandomScramble();
	}

	function generateForType(scrType) {
		if (scrType === WEAK_ALG_TYPE) return generateWeakestAlgScramble();
		if (scrType === ALG_DRILL_TYPE) return generateAlgDrillScramble();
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

		var groupItems = [
			['Cross (CN)', SCR_TYPE, 0],
			['X-Cross (CN)', XCROSS_TYPE, 0],
			['F2L (CN)', F2L_TYPE, 0],
			['Weakest Alg', WEAK_ALG_TYPE, 0],
			['Alg Drill', ALG_DRILL_TYPE, 0]
		];
		var insertIdx = inputIdx !== -1 ? (inputIdx + 1) : scrdata.length;
		scrdata.splice(insertIdx, 0, ['csTimer++', groupItems]);

		var selects = document.querySelectorAll('#scrambleDiv select');
		if (selects.length >= 1 && selects[0]) {
			var sel1 = selects[0];
			var prevSelIdx = sel1.selectedIndex;
			var prevSubVal = (selects.length >= 2 && selects[1]) ? selects[1].value : '';
			sel1.innerHTML = '';
			for (var k = 0; k < scrdata.length; k++) {
				var opt = document.createElement('option');
				opt.value = Array.isArray(scrdata[k][1]) ? String(k) : String(scrdata[k][1]);
				opt.textContent = scrdata[k][0];
				if (/===/.test(String(scrdata[k][0]))) opt.disabled = true;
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

	function openDrillSettingsDialog(activeType) {
		var isRu = CSTPP.isRuLocale ? CSTPP.isRuLocale() : false;
		var dcfg = getDrillConfig();
		var isWeak = (activeType === WEAK_ALG_TYPE);

		var box = document.createElement('div');
		box.className = 'cstpp-drill-dlg';

		if (isWeak) {
			var desc = document.createElement('div');
			desc.className = 'cstpp-drill-note';
			desc.textContent = isRu
				? 'Подбирает скрамблы для топ-5 самых медленных кейсов из Algorithm Statistics.'
				: 'Generates scrambles for your top-5 slowest cases from Algorithm Statistics.';
			box.appendChild(desc);

			var row = document.createElement('div');
			row.className = 'cstpp-drill-row';
			var lbl = document.createElement('label');
			lbl.textContent = isRu ? 'Набор алгоритмов: ' : 'Algorithm set: ';
			var sel = document.createElement('select');
			[['AUTO', isRu ? 'Авто (по методу)' : 'Auto (by method)'], ['PLL', 'PLL'], ['OLL', 'OLL'], ['CMLL', 'CMLL'], ['COLL', 'COLL'], ['ZBLL', 'ZBLL']].forEach(function (pair) {
				var o = document.createElement('option');
				o.value = pair[0];
				o.textContent = pair[1];
				sel.appendChild(o);
			});
			sel.value = dcfg.weakSet;
			sel.addEventListener('change', function () {
				saveDrillConfig({ weakSet: sel.value });
				renderWeakPreview();
			});
			row.appendChild(lbl);
			row.appendChild(sel);
			box.appendChild(row);

			var prevList = document.createElement('div');
			prevList.className = 'cstpp-drill-weak-list';
			box.appendChild(prevList);

			function renderWeakPreview() {
				var p = pickWeakestCases(sel.value);
				if (!p.cases.length) {
					prevList.textContent = isRu
						? 'Пока нет статистики по ' + p.set + ' в текущей сессии — будут выпадать случайные кейсы.'
						: 'No ' + p.set + ' stats in current session yet — random cases will be used.';
					return;
				}
				prevList.innerHTML = '<b>' + (isRu ? 'Топ слабых (' : 'Weakest (') + p.set + '):</b> ' +
					p.cases.map(function (c) {
						return c.name + ' (' + (c.avgTotal / 1000).toFixed(2) + 's)';
					}).join(', ');
			}
			renderWeakPreview();
		} else {
			// Alg Drill dialog: Set Cases vs Custom Alg + live drill stats
			var statsBar = document.createElement('div');
			statsBar.className = 'cstpp-drill-stats';
			function renderStatsBar() {
				var s = drillSessionStats;
				if (s.attempts <= 0) {
					statsBar.textContent = isRu ? 'Сессия дрилла: 0 попыток' : 'Drill session: 0 attempts';
					return;
				}
				var avgS = (s.totalMs / s.attempts / 1000).toFixed(2);
				var avgR = (s.recogMs / s.attempts / 1000).toFixed(2);
				var avgE = (s.execMs / s.attempts / 1000).toFixed(2);
				var avgT = s.tpsCnt > 0 ? (s.tpsSum / s.tpsCnt).toFixed(2) : '-';
				var clPct = Math.round((s.cleanCount / s.attempts) * 100);
				statsBar.textContent = (isRu ? 'Попыток: ' : 'Attempts: ') + s.attempts +
					' · ' + avgS + 's (' + (isRu ? 'реког ' : 'recog ') + avgR + 's / ' + (isRu ? 'экзек ' : 'exec ') + avgE + 's)' +
					' · ' + avgT + ' TPS · ' + (isRu ? 'чистых ' : 'clean ') + clPct + '%';
			}
			renderStatsBar();
			box.appendChild(statsBar);

			var modeRow = document.createElement('div');
			modeRow.className = 'cstpp-drill-row';
			var modeSel = document.createElement('select');
			modeSel.innerHTML =
				'<option value="set">' + (isRu ? 'Кейсы из набора (PLL/OLL/CMLL/COLL/ZBLL)' : 'Set cases (PLL/OLL/CMLL/COLL/ZBLL)') + '</option>' +
				'<option value="custom">' + (isRu ? 'Свои алгоритмы' : 'Custom algorithm(s)') + '</option>';
			modeSel.value = dcfg.mode;
			modeRow.appendChild(modeSel);

			var setSel = document.createElement('select');
			['PLL', 'OLL', 'CMLL', 'COLL', 'ZBLL'].forEach(function (sn) {
				var o = document.createElement('option');
				o.value = sn;
				o.textContent = sn;
				setSel.appendChild(o);
			});
			setSel.value = dcfg.set;
			modeRow.appendChild(setSel);
			box.appendChild(modeRow);

			var setPanel = document.createElement('div');
			setPanel.className = 'cstpp-drill-set-panel';
			var customPanel = document.createElement('div');
			customPanel.className = 'cstpp-drill-custom-panel';
			var ta = document.createElement('textarea');
			ta.className = 'cstpp-drill-ta';
			ta.rows = 4;
			ta.placeholder = isRu ? 'По одному алгоритму на строку, например:\nR U R\' U\' R\' F R2 U\' R\' U\' R U R\' F\'' : 'One algorithm per line, e.g.:\nR U R\' U\' R\' F R2 U\' R\' U\' R U R\' F\'';
			ta.value = dcfg.customAlg;
			customPanel.appendChild(ta);

			box.appendChild(setPanel);
			box.appendChild(customPanel);

			var curSelected = {};
			dcfg.selectedIds.forEach(function (id) { curSelected[id] = 1; });

			function renderSetCases() {
				setPanel.innerHTML = '';
				var info = getSetScramblerInfo(setSel.value);
				var names = info.names || [];
				var bar = document.createElement('div');
				bar.className = 'cstpp-drill-btns';
				var btnAll = document.createElement('button');
				btnAll.type = 'button';
				btnAll.textContent = isRu ? 'Все' : 'All';
				btnAll.addEventListener('click', function () {
					curSelected = {};
					renderSetCases();
				});
				var btnNone = document.createElement('button');
				btnNone.type = 'button';
				btnNone.textContent = isRu ? 'Очистить' : 'None';
				btnNone.addEventListener('click', function () {
					curSelected = {};
					if (names.length > 0) curSelected[0] = 1;
					renderSetCases();
				});
				var btnResetStats = document.createElement('button');
				btnResetStats.type = 'button';
				btnResetStats.textContent = isRu ? 'Сброс стат.' : 'Reset stats';
				btnResetStats.addEventListener('click', function () {
					drillSessionStats.attempts = 0;
					drillSessionStats.cleanCount = 0;
					drillSessionStats.totalMs = 0;
					drillSessionStats.recogMs = 0;
					drillSessionStats.execMs = 0;
					drillSessionStats.tpsSum = 0;
					drillSessionStats.tpsCnt = 0;
					renderStatsBar();
				});
				bar.appendChild(btnAll);
				bar.appendChild(btnNone);
				bar.appendChild(btnResetStats);
				setPanel.appendChild(bar);

				var grid = document.createElement('div');
				grid.className = 'cstpp-drill-grid';
				var hasExplicit = Object.keys(curSelected).length > 0;
				for (var i = 0; i < names.length; i++) {
					(function (idx, nm) {
						var chip = document.createElement('button');
						chip.type = 'button';
						chip.className = 'cstpp-drill-chip' + ((!hasExplicit || curSelected[idx]) ? ' is-on' : '');
						chip.textContent = nm;
						chip.addEventListener('click', function () {
							if (!hasExplicit) {
								curSelected = {};
								curSelected[idx] = 1;
							} else if (curSelected[idx]) {
								delete curSelected[idx];
							} else {
								curSelected[idx] = 1;
							}
							renderSetCases();
						});
						grid.appendChild(chip);
					})(i, names[i]);
				}
				setPanel.appendChild(grid);
			}

			function syncPanels() {
				var isCust = modeSel.value === 'custom';
				setSel.style.display = isCust ? 'none' : '';
				setPanel.style.display = isCust ? 'none' : '';
				customPanel.style.display = isCust ? '' : 'none';
				if (!isCust) renderSetCases();
			}
			modeSel.addEventListener('change', syncPanels);
			setSel.addEventListener('change', function () {
				curSelected = {};
				renderSetCases();
			});
			syncPanels();
		}

		var onOk = function () {
			if (!isWeak) {
				var ids = Object.keys(curSelected).map(function (k) { return parseInt(k, 10); }).filter(function (n) { return !isNaN(n); });
				saveDrillConfig({
					mode: modeSel.value,
					set: setSel.value,
					selectedIds: ids,
					customAlg: ta.value
				});
			}
			// Generate a fresh scramble immediately with updated settings via csTimer's native ctrl signal
			if (typeof kernel !== 'undefined' && kernel.pushSignal) {
				kernel.pushSignal('ctrl', ['scramble', 'next']);
			}
		};

		if (typeof kernel !== 'undefined' && typeof kernel.showDialog === 'function') {
			var $content = (typeof $ === 'function') ? $(box) : box;
			kernel.showDialog(
				[$content, onOk, $.noop],
				'cstpp_drill',
				isWeak ? (isRu ? 'Weakest Alg — Настройки' : 'Weakest Alg Settings') : (isRu ? 'Alg Drill — Настройки' : 'Alg Drill Settings')
			);
		}
	}

	var drillCfgBtn = null;
	function syncDrillButtonVisibility() {
		var curType = getActiveScrambleType();
		var show = (curType === WEAK_ALG_TYPE || curType === ALG_DRILL_TYPE);
		var scrDiv = document.getElementById('scrambleDiv');
		if (!scrDiv) return;
		if (!drillCfgBtn) {
			drillCfgBtn = document.createElement('button');
			drillCfgBtn.type = 'button';
			drillCfgBtn.className = 'cstpp-drill-cfg-btn';
			drillCfgBtn.textContent = '⚙';
			drillCfgBtn.addEventListener('click', function (e) {
				e.stopPropagation();
				openDrillSettingsDialog(getActiveScrambleType());
			});
			var titleBar = scrDiv.querySelector('.title');
			if (titleBar) titleBar.appendChild(drillCfgBtn);
			else scrDiv.insertBefore(drillCfgBtn, scrDiv.firstChild);
		}
		var isRu = CSTPP.isRuLocale ? CSTPP.isRuLocale() : false;
		drillCfgBtn.title = (curType === WEAK_ALG_TYPE)
			? (isRu ? 'Настройки Weakest Alg' : 'Weakest Alg Settings')
			: (isRu ? 'Настройки Alg Drill' : 'Alg Drill Settings');
		drillCfgBtn.style.display = show ? 'inline-block' : 'none';
	}

	function recordDrillSolveMetrics(timeObj) {
		var curType = getActiveScrambleType();
		if (curType !== ALG_DRILL_TYPE && curType !== WEAK_ALG_TYPE) return;
		if (!timeObj || !timeObj[0] || timeObj[0][0] < 0) return;
		var ms = timeObj[0][1] || 0;
		if (ms <= 0) return;
		drillSessionStats.attempts++;
		drillSessionStats.totalMs += ms;
		if (timeObj[4] && timeObj[4][0] && CSTPP.recons && typeof CSTPP.recons.reconstructSolve === 'function') {
			try {
				var rec = CSTPP.recons.reconstructSolve(timeObj[1] || '', timeObj[4][0], ms, null, 'cfop');
				if (rec) {
					var re = CSTPP.recons.computeTimelineRecogExecTotals ? CSTPP.recons.computeTimelineRecogExecTotals(rec) : null;
					if (re) {
						drillSessionStats.recogMs += re.recogMs;
						drillSessionStats.execMs += re.execMs;
					}
					if (rec.tps > 0) {
						drillSessionStats.tpsSum += rec.tps;
						drillSessionStats.tpsCnt++;
					}
					var em = rec.extraMoves;
					var extraCnt = em ? ((em.cancels || 0) + (em.extraAuf || 0)) : 0;
					if (extraCnt === 0) drillSessionStats.cleanCount++;
				}
			} catch (e) {}
		}
	}

	function installCrossPractice() {
		if (CSTPP._crossInstalled) return;
		CSTPP._crossInstalled = true;

		var typeKeys = [SCR_TYPE, XCROSS_TYPE, F2L_TYPE, WEAK_ALG_TYPE, ALG_DRILL_TYPE];
		for (var tk = 0; tk < typeKeys.length; tk++) {
			(function (key) {
				scrMgr.reg(key, function () { return generateForType(key); });
			})(typeKeys[tk]);
		}

		if (typeof csTimerWorker !== 'undefined' && csTimerWorker && typeof csTimerWorker.getScramble === 'function') {
			var origWorkerGet = csTimerWorker.getScramble;
			csTimerWorker.getScramble = function (args, callback) {
				if (args && (args[0] in ALL_CUSTOM_TYPES)) {
					var scr = generateForType(args[0]);
					setTimeout(function () { if (typeof callback === 'function') callback(scr); }, 0);
					return 0;
				}
				return origWorkerGet.apply(this, arguments);
			};
		}

		var origPuzzleType = tools.puzzleType;
		tools.puzzleType = function (scrType) {
			return (scrType in ALL_CUSTOM_TYPES) ? '333' : origPuzzleType.apply(this, arguments);
		};
		var origGetCurPuzzle = tools.getCurPuzzle;
		tools.getCurPuzzle = function () {
			var cur = tools.getCurScramble && tools.getCurScramble();
			return (cur && (cur[0] in ALL_CUSTOM_TYPES)) ? '333' : origGetCurPuzzle.apply(this, arguments);
		};
		var origIsPuzzle = tools.isPuzzle;
		tools.isPuzzle = function (puzzle, scr) {
			var cur = scr || (tools.getCurScramble && tools.getCurScramble());
			return (cur && (cur[0] in ALL_CUSTOM_TYPES)) ? (puzzle === '333') : origIsPuzzle.apply(this, arguments);
		};

		injectIntoScrData();

		var origGetProgress = (typeof cubeutil.getProgress === 'function') ? cubeutil.getProgress : null;

		function isPracticeStageSolved(facelet, mode) {
			if (!mode || !(mode in AUTO_STOP_TYPES)) return false;
			if (mode === SCR_TYPE) return !!findSolvedCrossColor(facelet);
			if (!hasValidDistinctCenters(facelet)) return false;
			if (!findSolvedCrossColor(facelet)) return false;
			if (origGetProgress) {
				var prog = origGetProgress.call(cubeutil, facelet, 'cf4op');
				return prog <= AUTO_STOP_TYPES[mode].targetProg;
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

		if (typeof kernel !== 'undefined' && kernel.regListener) {
			kernel.regListener('cstppDrillScr', 'scramble', syncDrillButtonVisibility);
			kernel.regListener('cstppDrillScrX', 'scrambleX', syncDrillButtonVisibility);
			kernel.regListener('cstppDrillProp', 'property', syncDrillButtonVisibility, /^scrType$/);
			kernel.regListener('cstppDrillTime', 'timestd', function (sig, val) {
				recordDrillSolveMetrics(val);
			});
		}

		var savedCustomScr = kernel.getProp ? kernel.getProp('cstppScrType', '') : '';
		var selEls = document.querySelectorAll('#scrambleDiv select');
		if (savedCustomScr && (savedCustomScr in ALL_CUSTOM_TYPES)) {
			kernel.setProp('scrType', savedCustomScr);
		} else if (selEls.length >= 2 && selEls[1] && selEls[1].value && !(selEls[1].value in ALL_CUSTOM_TYPES) && (kernel.getProp('scrType') in ALL_CUSTOM_TYPES)) {
			kernel.setProp('scrType', selEls[1].value);
		}
		syncDrillButtonVisibility();

		CSTPP.crossPractice = {
			SCR_TYPE: SCR_TYPE,
			XCROSS_TYPE: XCROSS_TYPE,
			F2L_TYPE: F2L_TYPE,
			WEAK_ALG_TYPE: WEAK_ALG_TYPE,
			ALG_DRILL_TYPE: ALG_DRILL_TYPE,
			findSolvedCrossColor: findSolvedCrossColor,
			isPracticeStageSolved: isPracticeStageSolved,
			generateScramble: generateCrossPracticeScramble,
			generateWeakestAlgScramble: generateWeakestAlgScramble,
			generateAlgDrillScramble: generateAlgDrillScramble,
			invertAlgToScramble: invertAlgToScramble,
			getDrillConfig: getDrillConfig,
			saveDrillConfig: saveDrillConfig,
			getDrillStats: function () { return Object.assign({}, drillSessionStats); },
			getLastCaseLabel: function () { return lastGeneratedCaseLabel; },
			openDrillSettingsDialog: openDrillSettingsDialog,
			isCrossPracticeActive: isCrossPracticeActive,
			getActivePracticeMode: getActivePracticeMode
		};
	}

	CSTPP.onReady(installCrossPractice);
})();
