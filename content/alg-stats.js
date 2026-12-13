"use strict";

/**
 * csTimer++ — Algorithm Statistics Tool & Clean Tools Menu
 *
 * - Adds "Algorithm Statistics" to csTimer Tools covering ALL LL sets (OLL, PLL, CMLL, COLL, ZBLL)
 *   plus a method-aware "Steps (STM)" breakdown tab (CFOP / Roux / ZZ / ZB with canonical STM, TPS, Fluency %)
 * - Cleanly filters the Tools dropdown to keep ONLY:
 *     1. Draw Scramble
 *     2. Time Trend
 *     3. Solvers
 *     4. Algorithm Statistics
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var TOOL_ID = 'cstpp_algstat';
	var TOOL_NAME = 'Algorithm Statistics';
	var MINIMAL_TOOL_KEYS = ['image', 'trend', 'solvers', TOOL_ID];
	var allToolsCatalog = [];
	var toolMenuInstances = [];

	function getToolEntryKey(entry) {
		if (!entry) return '';
		if (isSolversGroup(entry)) return 'solvers';
		if (typeof entry[1] === 'string') return entry[1];
		if (Array.isArray(entry[1]) && entry[1][0] && entry[1][0][1]) return 'grp:' + entry[1][0][1];
		return String(entry[0] || '');
	}

	function getEnabledToolKeys() {
		var cfg = CSTPP.getConfig ? CSTPP.getConfig() : null;
		if (cfg && cfg.tools && Array.isArray(cfg.tools.enabled) && cfg.tools.enabled.length > 0) {
			return cfg.tools.enabled;
		}
		return null; // null = ALL tools enabled by default
	}

	function captureFullCatalog(data) {
		if (!isToolsMenuData(data)) return;
		var seen = {};
		for (var i = 0; i < allToolsCatalog.length; i++) {
			seen[getToolEntryKey(allToolsCatalog[i])] = i;
		}
		for (var j = 0; j < data.length; j++) {
			var k = getToolEntryKey(data[j]);
			if (!k) continue;
			if (seen[k] === undefined) {
				seen[k] = allToolsCatalog.length;
				allToolsCatalog.push(data[j]);
			} else {
				allToolsCatalog[seen[k]] = data[j];
			}
		}
	}

	function fmtSec(ms) {
		if (!isFinite(ms) || ms < 0) return '-';
		return (ms / 1000).toFixed(2);
	}

	function isSolversGroup(entry) {
		if (!entry || !Array.isArray(entry[1])) return false;
		for (var i = 0; i < entry[1].length; i++) {
			var sub = entry[1][i];
			if (sub && (sub[1] === 'cross' || sub[1] === 'eoline' || sub[1] === '333cf' || sub[1] === 'roux1')) {
				return true;
			}
		}
		return false;
	}

	var KNOWN_TOOL_IDS = {
		image: 1, trend: 1, stats: 1, distribution: 1, scrgen: 1,
		confirm: 1, cross: 1, eoline: 1, roux1: 1, giiker: 1,
		metronome: 1, stackmat: 1, cstpp_algstat: 1
	};

	function isToolsMenuData(data) {
		if (!Array.isArray(data) || data.length === 0) return false;
		// Check if already tracked as a tools menu data array
		for (var m = 0; m < toolMenuInstances.length; m++) {
			if (toolMenuInstances[m] && toolMenuInstances[m].data === data) return true;
		}
		var hits = 0;
		for (var i = 0; i < data.length; i++) {
			var v = data[i] && data[i][1];
			if (typeof v === 'string' && KNOWN_TOOL_IDS[v]) hits++;
			else if (Array.isArray(v) && isSolversGroup(data[i])) hits++;
		}
		return hits >= 2;
	}

	function isValueAllowedInTools(data, val) {
		if (!val || !Array.isArray(data)) return false;
		for (var i = 0; i < data.length; i++) {
			var entry = data[i];
			if (!entry) continue;
			if (entry[1] === val) return true;
			if (Array.isArray(entry[1])) {
				for (var j = 0; j < entry[1].length; j++) {
					if (entry[1][j] && entry[1][j][1] === val) return true;
				}
			}
		}
		return false;
	}

	function filterToolsDataInPlace(data) {
		if (!isToolsMenuData(data)) return false;
		captureFullCatalog(data);
		var source = allToolsCatalog.length ? allToolsCatalog : data.slice();
		var enabledKeys = getEnabledToolKeys();
		var next = [];
		if (!enabledKeys) {
			next = source.slice();
		} else {
			var allowMap = {};
			for (var a = 0; a < enabledKeys.length; a++) allowMap[enabledKeys[a]] = 1;
			for (var i = 0; i < source.length; i++) {
				var k = getToolEntryKey(source[i]);
				if (allowMap[k]) next.push(source[i]);
			}
		}
		if (!next.length && source.length) next.push(source[0]);
		data.splice(0, data.length);
		for (var m = 0; m < next.length; m++) data.push(next[m]);
		return true;
	}

	function drawCaseSvg(caseSet, caseId, imgEl) {
		if (!imgEl || typeof scramble_333 === 'undefined') return;
		try {
			var $img = (typeof $ === 'function') ? $(imgEl) : imgEl;
			if (caseSet === 'OLL' && scramble_333.getOLLImage) {
				scramble_333.getOLLImage(caseId, $img);
			} else if (caseSet === 'PLL' && scramble_333.getPLLImage) {
				scramble_333.getPLLImage(caseId, $img);
			} else if (caseSet === 'CMLL' && scramble_333.getCOLLImage) {
				scramble_333.getCOLLImage('G', caseId, $img);
			} else if (caseSet === 'COLL' && scramble_333.getCOLLImage) {
				scramble_333.getCOLLImage('D', caseId, $img);
			} else if (caseSet === 'ZBLL' && scramble_333.getZBLLImage) {
				scramble_333.getZBLLImage(caseId, $img);
			}
		} catch (e) {}
	}

	function getDefaultModeForMethod(method) {
		if (method === 'roux') return 'CMLL';
		if (method === 'zb' || method === 'zz') return 'ZBLL';
		if (method === 'beginner') return 'STEPS';
		return 'PLL';
	}

	function aggregateLlStats(caseSet, limitCount) {
		if (typeof stats === 'undefined' || !stats.getTimesStatsTable || !stats.timesAt ||
			!CSTPP.recons || typeof CSTPP.recons.extractSolveLlCase !== 'function') {
			return { rows: [], scanned: 0 };
		}
		var tbl = stats.getTimesStatsTable();
		var len = tbl ? (tbl.timesLen || 0) : 0;
		var startIdx = (limitCount > 0 && len > limitCount) ? (len - limitCount) : 0;
		var byId = {};
		var scanned = 0;

		for (var i = len - 1; i >= startIdx; i--) {
			var row = stats.timesAt(i);
			if (!row || !row[0] || row[0][0] < 0 || !row[4] || !row[4][0]) continue;
			var puz = row[4][1] || '333';
			if (typeof tools !== 'undefined' && tools.puzzleType) {
				var pt = tools.puzzleType(puz);
				if (pt) puz = pt;
			}
			if (puz !== '333') continue;
			scanned++;
			var hit = CSTPP.recons.extractSolveLlCase(row[1] || '', row[4][0], row[0][1] || 0, caseSet, row);
			if (!hit || hit.id < 0) continue;

			var bucket = byId[hit.id];
			if (!bucket) {
				bucket = {
					set: caseSet,
					id: hit.id,
					name: hit.name,
					count: 0,
					inspSum: 0,
					execSum: 0,
					totalSum: 0,
					stmSum: 0,
					fluSum: 0,
					fluCnt: 0,
					slowestMs: -1,
					slowestSolveIdx: i
				};
				byId[hit.id] = bucket;
			}
			bucket.count++;
			bucket.inspSum += hit.inspMs;
			bucket.execSum += hit.execMs;
			bucket.totalSum += hit.totalMs;
			bucket.stmSum += hit.stm;
			if (hit.fluency != null) {
				bucket.fluSum += hit.fluency;
				bucket.fluCnt++;
			}
			if (hit.totalMs > bucket.slowestMs) {
				bucket.slowestMs = hit.totalMs;
				bucket.slowestSolveIdx = i;
			}
		}

		var rows = [];
		for (var k in byId) {
			if (!Object.prototype.hasOwnProperty.call(byId, k)) continue;
			var b = byId[k];
			var avgInsp = b.inspSum / b.count;
			var avgExec = b.execSum / b.count;
			var avgTotal = b.totalSum / b.count;
			var avgStm = b.stmSum / b.count;
			var avgTps = avgTotal > 0 ? (avgStm / (avgTotal / 1000)) : 0;
			var avgFlu = b.fluCnt > 0 ? (b.fluSum / b.fluCnt) : null;
			rows.push({
				set: b.set,
				id: b.id,
				name: b.name,
				count: b.count,
				avgInsp: avgInsp,
				avgExec: avgExec,
				avgTotal: avgTotal,
				avgStm: avgStm,
				avgTps: avgTps,
				avgFlu: avgFlu,
				sampleSolveIdx: b.slowestSolveIdx
			});
		}
		return { rows: rows, scanned: scanned };
	}

	function aggregateMethodSteps(method, limitCount) {
		if (typeof stats === 'undefined' || !stats.getTimesStatsTable || !stats.timesAt ||
			!CSTPP.recons || typeof CSTPP.recons.computeSolveMetricsFast !== 'function') {
			return { steps: [], valid: 0, total: null };
		}
		var tbl = stats.getTimesStatsTable();
		var len = tbl ? (tbl.timesLen || 0) : 0;
		var startIdx = (limitCount > 0 && len > limitCount) ? (len - limitCount) : 0;
		var stepOrder = [];
		var byId = {};
		var valid = 0;
		var totInsp = 0, totExec = 0, totMs = 0, totStm = 0, totTurn = 0;
		var latestSolveIdx = -1;

		var STEP_DISPLAY = {
			daisy: 'Daisy',
			cross: method === 'beginner' ? 'White Cross' : 'Cross',
			flayer: 'First Layer', slayer: 'Second Layer',
			lledges: 'LL Edges', llcorners: 'LL Corners',
			eocross: 'EOCross', eoline: 'EOLine', block1: 'Block 1', block2: 'Block 2',
			fb: 'FB', sb: 'SB',
			f2l1: 'F2L-1', f2l2: 'F2L-2', f2l3: 'F2L-3', f2l4: 'F2L-4', zbls: 'ZBLS',
			oll: 'OLL', pll: 'PLL', cmll: 'CMLL', lse: 'LSE', zbll: 'ZBLL', ll: 'LL'
		};

		for (var i = len - 1; i >= startIdx; i--) {
			var row = stats.timesAt(i);
			if (!row || !row[0] || row[0][0] < 0 || !row[4] || !row[4][0]) continue;
			var puz = row[4][1] || '333';
			if (typeof tools !== 'undefined' && tools.puzzleType) {
				var ptS = tools.puzzleType(puz);
				if (ptS) puz = ptS;
			}
			if (puz !== '333') continue;
			var met = CSTPP.recons.computeSolveMetricsFast(row[1] || '', row[4][0], row[0][1] || 0, method, '333', row);
			if (!met || !met.steps || !met.steps.length) continue;
			if (latestSolveIdx === -1) latestSolveIdx = i;
			valid++;
			totInsp += met.totalInspMs;
			totExec += met.totalExecMs;
			totMs += met.totalMs;
			totStm += met.totalStm;
			totTurn += met.totalTurnMs;

			for (var s = 0; s < met.steps.length; s++) {
				var st = met.steps[s];
				if (!st || st.isInspection || st.id === 'solve') continue;
				if (!byId[st.id]) {
					byId[st.id] = {
						id: st.id,
						label: STEP_DISPLAY[st.id] || st.label,
						inspSum: 0,
						execSum: 0,
						durSum: 0,
						stmSum: 0,
						turnSum: 0
					};
					stepOrder.push(st.id);
				}
				var b = byId[st.id];
				b.inspSum += st.inspMs || 0;
				b.execSum += st.execMs || 0;
				b.durSum += Math.max(0, (st.endMs || 0) - (st.startMs || 0));
				b.stmSum += st.stm || 0;
				b.turnSum += st.turnMs || 0;
			}
		}

		if (!valid) return { steps: [], valid: 0, total: null };
		var out = [];
		for (var k = 0; k < stepOrder.length; k++) {
			var item = byId[stepOrder[k]];
			var avgInsp = item.inspSum / valid;
			var avgExec = item.execSum / valid;
			var avgDur = item.durSum / valid;
			var avgStm = item.stmSum / valid;
			var tps = avgDur > 0 ? (avgStm / (avgDur / 1000)) : 0;
			var flu = avgDur > 0 ? Math.min(100, Math.max(0, (item.turnSum / Math.max(1, item.durSum)) * 100)) : 0;
			out.push({
				id: item.id,
				label: item.label,
				avgInsp: avgInsp,
				avgExec: avgExec,
				avgDur: avgDur,
				avgStm: avgStm,
				avgTps: tps,
				avgFlu: flu
			});
		}
		var avgTotMs = totMs / valid;
		var avgTotStm = totStm / valid;
		return {
			steps: out,
			valid: valid,
			latestSolveIdx: latestSolveIdx,
			total: {
				avgInsp: totInsp / valid,
				avgExec: totExec / valid,
				avgDur: avgTotMs,
				avgStm: avgTotStm,
				avgTps: avgTotMs > 0 ? (avgTotStm / (avgTotMs / 1000)) : 0,
				avgFlu: totMs > 0 ? Math.min(100, Math.max(0, (totTurn / totMs) * 100)) : 0
			}
		};
	}

	function installAlgorithmStatisticsTool() {
		if (CSTPP._algStatsInstalled || typeof tools === 'undefined' || typeof tools.regTool !== 'function') return;
		CSTPP._algStatsInstalled = true;

		// 1) Wrap kernel.TwoLvMenu.prototype.reset & loadVal so csTimer's Tools dropdown
		//    respects user's Options -> Tools visibility settings (ALL tools enabled by default)
		if (typeof kernel !== 'undefined' && kernel.TwoLvMenu && kernel.TwoLvMenu.prototype && !kernel.TwoLvMenu.prototype._cstppWrapped) {
			kernel.TwoLvMenu.prototype._cstppWrapped = true;
			var origReset = kernel.TwoLvMenu.prototype.reset;
			kernel.TwoLvMenu.prototype.reset = function (val) {
				if (isToolsMenuData(this.data)) {
					if (toolMenuInstances.indexOf(this) === -1) toolMenuInstances.push(this);
					filterToolsDataInPlace(this.data);
					if (val && !isValueAllowedInTools(this.data, val)) {
						val = isValueAllowedInTools(this.data, TOOL_ID) ? TOOL_ID : (this.data[0] && (Array.isArray(this.data[0][1]) ? this.data[0][1][0][1] : this.data[0][1]));
					}
				}
				return origReset.call(this, val);
			};
			var origLoadVal = kernel.TwoLvMenu.prototype.loadVal;
			if (typeof origLoadVal === 'function') {
				kernel.TwoLvMenu.prototype.loadVal = function (val) {
					if (isToolsMenuData(this.data)) {
						if (toolMenuInstances.indexOf(this) === -1) toolMenuInstances.push(this);
						filterToolsDataInPlace(this.data);
						if (val && !isValueAllowedInTools(this.data, val)) {
							val = isValueAllowedInTools(this.data, TOOL_ID) ? TOOL_ID : (this.data[0] && (Array.isArray(this.data[0][1]) ? this.data[0][1][0][1] : this.data[0][1]));
						}
					}
					return origLoadVal.call(this, val);
				};
			}
		}

		function refreshToolMenus() {
			for (var i = 0; i < toolMenuInstances.length; i++) {
				var inst = toolMenuInstances[i];
				if (inst && Array.isArray(inst.data) && typeof inst.reset === 'function') {
					var curVal = null;
					if (inst.select2 && inst.select2.val && inst.select2.is && inst.select2.is(':visible')) {
						curVal = inst.select2.val();
					} else if (inst.select1 && inst.select1.val) {
						var v1 = inst.select1.val();
						if (v1 != null && !/^\d+$/.test(String(v1))) curVal = v1;
					}
					inst.reset(curVal);
				}
			}
		}

		var L = CSTPP.L || function (en) { return en; };

		function openToolsManagerDialog() {
			// Fallback catalog hydration if opened before toolreset ran
			if (!allToolsCatalog.length) {
				if (toolMenuInstances.length && toolMenuInstances[0] && Array.isArray(toolMenuInstances[0].data)) {
					captureFullCatalog(toolMenuInstances[0].data);
				} else if (typeof document !== 'undefined' && document.querySelector) {
					var selFb = document.querySelector('#toolsDiv select');
					if (selFb && selFb.options) {
						for (var fi = 0; fi < selFb.options.length; fi++) {
							var optFb = selFb.options[fi];
							if (optFb && optFb.value) allToolsCatalog.push([optFb.textContent || optFb.value, optFb.value]);
						}
					}
				}
			}
			var box = document.createElement('div');
			box.className = 'cstpp-tools-mgr';

			var bar = document.createElement('div');
			bar.className = 'cstpp-tools-mgr-bar';
			var btnAll = document.createElement('button');
			btnAll.type = 'button';
			btnAll.textContent = L('Enable all', 'Включить все', 'Activar todas', 'すべて有効');
			var btnMin = document.createElement('button');
			btnMin.type = 'button';
			btnMin.textContent = L('Minimal (4)', 'Минимум (4)', 'Mínimo (4)', '最小限 (4)');
			bar.appendChild(btnAll);
			bar.appendChild(btnMin);
			box.appendChild(bar);

			var listDiv = document.createElement('div');
			listDiv.className = 'cstpp-tools-mgr-list';
			box.appendChild(listDiv);

			var curKeys = getEnabledToolKeys();
			var checkedMap = {};
			for (var i = 0; i < allToolsCatalog.length; i++) {
				var k = getToolEntryKey(allToolsCatalog[i]);
				checkedMap[k] = !curKeys || curKeys.indexOf(k) !== -1;
			}

			function renderChecks() {
				listDiv.innerHTML = '';
				for (var j = 0; j < allToolsCatalog.length; j++) {
					(function (entry) {
						var k = getToolEntryKey(entry);
						var lbl = document.createElement('label');
						lbl.className = 'cstpp-tools-mgr-item';
						var cb = document.createElement('input');
						cb.type = 'checkbox';
						cb.checked = !!checkedMap[k];
						cb.addEventListener('change', function () {
							checkedMap[k] = cb.checked;
						});
						lbl.appendChild(cb);
						lbl.appendChild(document.createTextNode(' ' + String(entry[0] || k)));
						listDiv.appendChild(lbl);
					})(allToolsCatalog[j]);
				}
			}

			btnAll.addEventListener('click', function () {
				for (var k in checkedMap) checkedMap[k] = true;
				renderChecks();
			});
			btnMin.addEventListener('click', function () {
				for (var k in checkedMap) checkedMap[k] = (MINIMAL_TOOL_KEYS.indexOf(k) !== -1);
				renderChecks();
			});
			renderChecks();

			var onOk = function () {
				var picked = [];
				var allChecked = true;
				for (var j = 0; j < allToolsCatalog.length; j++) {
					var k = getToolEntryKey(allToolsCatalog[j]);
					if (checkedMap[k]) picked.push(k);
					else allChecked = false;
				}
				if (!picked.length && allToolsCatalog.length) {
					picked.push(getToolEntryKey(allToolsCatalog[0]));
				}
				if (CSTPP.updateConfig) {
					CSTPP.updateConfig('tools', { enabled: allChecked ? null : picked });
				}
				refreshToolMenus();
			};

			if (typeof kernel !== 'undefined' && typeof kernel.showDialog === 'function') {
				var $c = (typeof $ === 'function') ? $(box) : box;
				kernel.showDialog([$c, onOk, $.noop, $.noop], 'cstpp_tools_mgr', L('Manage Tools', 'Инструменты csTimer++', 'Gestionar herramientas', 'ツール管理'));
			}
		}

		function injectToolsManagerOptionRow() {
			var optTable = document.querySelector && document.querySelector('table.opttable');
			if (!optTable) return;
			if (optTable.querySelector && optTable.querySelector('.cstpp-tools-opt-row')) return;
			var anchor = optTable.querySelector && (
				optTable.querySelector('[name="NTools"]') ||
				optTable.querySelector('[name="imgSize"]') ||
				optTable.querySelector('[name="useDraw"]')
			);
			var anchorRow = anchor && anchor.closest ? anchor.closest('tr') : null;
			if (!anchorRow || !anchorRow.parentNode) return;
			var tr = document.createElement('tr');
			tr.className = 'cstpp-tools-opt-row';
			var td1 = document.createElement('td');
			td1.colSpan = 2;
			var btn = document.createElement('input');
			btn.type = 'button';
			btn.value = L('Enable / disable tools…', 'Включить / выключить инструменты…', 'Activar / desactivar herramientas…', 'ツールの有効/無効を設定…');
			btn.addEventListener('click', openToolsManagerDialog);
			td1.appendChild(btn);
			var helpSpan = document.createElement('span');
			helpSpan.className = 'click opthelp';
			helpSpan.setAttribute('data', 'cstppToolsManage');
			helpSpan.textContent = ' [?] ';
			helpSpan.addEventListener('click', function () {
				var reg = CSTPP.getOptionHelpRegistry && CSTPP.getOptionHelpRegistry()['cstppToolsManage'];
				if (!reg) return;
				if (helpSpan.textContent.trim() === '[?]') helpSpan.innerHTML = '<br> [?] ' + reg.text;
				else helpSpan.textContent = ' [?] ';
			});
			td1.appendChild(helpSpan);
			var td2 = document.createElement('td');
			td2.className = 'sr';
			tr.appendChild(td1);
			tr.appendChild(td2);
			anchorRow.parentNode.insertBefore(tr, anchorRow.nextSibling);
		}

		if (CSTPP.registerOptionHelp) {
			CSTPP.registerOptionHelp(
				'cstppToolsManage',
				L('Manage Tools', 'Управление инструментами', 'Gestionar herramientas', 'ツール管理'),
				L(
					'Enables or disables individual tools in csTimer\'s Tools dropdown menu. All tools are enabled by default.',
					'Позволяет включать и выключать отдельные инструменты в выпадающем меню Tools. По умолчанию включены все инструменты.',
					'Activa o desactiva herramientas individuales en el menú desplegable Tools de csTimer. Todas están activadas por defecto.',
					'csTimerのツール選択メニューに表示するツールを個別に有効/無効にします。初期状態ではすべて有効です。'
				)
			);
		}
		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppToolsOptDlg', 'dialog', function (sig, val) {
				if (val === 'option') {
					injectToolsManagerOptionRow();
					setTimeout(injectToolsManagerOptionRow, 0);
				}
			});
		}
		CSTPP.on('config', function (cfg, section) {
			if (!section || section === 'tools') refreshToolMenus();
		});

		var isEnabled = false;
		var sortCol = 'avgTotal';
		var sortDir = 'desc';
		var userPickedMode = null;

		var wrap = document.createElement('div');
		wrap.className = 'cstpp-algstat';

		var toolbar = document.createElement('div');
		toolbar.className = 'cstpp-algstat-bar';

		var modeSel = document.createElement('select');
		modeSel.className = 'cstpp-algstat-sel';
		[
			['OLL', 'OLL'],
			['PLL', 'PLL'],
			['CMLL', 'CMLL'],
			['COLL', 'COLL'],
			['ZBLL', 'ZBLL'],
			['STEPS', L('Steps (STM)', 'Этапы (STM)', 'Pasos (STM)', 'ステップ (STM)')]
		].forEach(function (pair) {
			var opt = document.createElement('option');
			opt.value = pair[0];
			opt.textContent = pair[1];
			modeSel.appendChild(opt);
		});

		var rangeSel = document.createElement('select');
		rangeSel.className = 'cstpp-algstat-sel';
		[
			['0', L('All', 'Все', 'Todas', 'すべて')],
			['100', '100'],
			['50', '50'],
			['25', '25'],
			['12', '12'],
			['5', '5'],
			['1', '1']
		].forEach(function (pair) {
			var opt = document.createElement('option');
			opt.value = pair[0];
			opt.textContent = pair[1];
			rangeSel.appendChild(opt);
		});

		var summarySpan = document.createElement('span');
		summarySpan.className = 'cstpp-algstat-sum';

		toolbar.appendChild(modeSel);
		toolbar.appendChild(rangeSel);
		toolbar.appendChild(summarySpan);

		var tableWrap = document.createElement('div');
		tableWrap.className = 'cstpp-algstat-tblwrap';
		var tbl = document.createElement('table');
		tbl.className = 'table cstpp-algstat-tbl';
		tableWrap.appendChild(tbl);

		wrap.appendChild(toolbar);
		wrap.appendChild(tableWrap);

		function openSolveInCubeDb(solveIdx) {
			if (typeof stats === 'undefined' || !stats.timesAt || !CSTPP.recons || !CSTPP.recons.openCubeDbModal) return;
			var row = stats.timesAt(solveIdx);
			if (!row || !row[4] || !row[4][0]) return;
			CSTPP.recons.openCubeDbModal(row[1] || '', row[4][0], { timeObj: row, idx: solveIdx });
		}

		function render() {
			if (!isEnabled) return;
			var activeMethod = CSTPP.getSolvingMethod ? CSTPP.getSolvingMethod() : 'cfop';
			var mode = userPickedMode || getDefaultModeForMethod(activeMethod);
			if (modeSel.value !== mode) modeSel.value = mode;
			var limit = parseInt(rangeSel.value, 10) || 0;

			tbl.innerHTML = '';

			if (mode === 'STEPS') {
				var stRes = aggregateMethodSteps(activeMethod, limit);
				summarySpan.textContent = activeMethod.toUpperCase() + ' · ' + stRes.valid + L(' solves', ' сб.', ' resol.', ' ソルブ');

				var thS = document.createElement('tr');
				thS.innerHTML = L(
					'<th>Step</th><th>Insp</th><th>Exec</th><th>STM</th><th>TPS</th><th>Flu%</th>',
					'<th>Этап</th><th>Реког</th><th>Экзек</th><th>STM</th><th>TPS</th><th>Flu%</th>',
					'<th>Paso</th><th>Recog</th><th>Ejec</th><th>STM</th><th>TPS</th><th>Flu%</th>',
					'<th>ステップ</th><th>判断</th><th>実行</th><th>STM</th><th>TPS</th><th>Flu%</th>'
				);
				tbl.appendChild(thS);

				if (!stRes.valid) {
					var trEmptyS = document.createElement('tr');
					trEmptyS.innerHTML = '<td colspan="6" class="cstpp-algstat-empty">' + L(
						'No 3x3 SmartCube/VCube solves yet',
						'Пока нет 3x3 сборок SmartCube/VCube',
						'Aún no hay resoluciones 3x3 de SmartCube/VCube',
						'3x3スマートキューブ/VCubeのソルブがまだありません'
					) + '</td>';
					tbl.appendChild(trEmptyS);
					return;
				}
				var maxDur = 1;
				for (var m = 0; m < stRes.steps.length; m++) {
					if (stRes.steps[m].avgDur > maxDur) maxDur = stRes.steps[m].avgDur;
				}
				var fragS = document.createDocumentFragment ? document.createDocumentFragment() : null;
				var tgtS = fragS || tbl;
				for (var i = 0; i < stRes.steps.length; i++) {
					var s = stRes.steps[i];
					var iPct = Math.max(0, Math.min(100, Math.round((s.avgInsp / maxDur) * 100)));
					var ePct = Math.max(0, Math.min(100 - iPct, Math.round((s.avgExec / maxDur) * 100)));
					var trBar = document.createElement('tr');
					trBar.innerHTML =
						'<td rowspan="2" class="cstpp-algstat-step">' + s.label + '</td>' +
						'<td colspan="5" class="cstpp-algstat-barcell">' +
						'<span class="cstpp-as-bar-insp" style="width:' + iPct + '%"></span>' +
						'<span class="cstpp-as-bar-exec" style="width:' + ePct + '%"></span></td>';
					var trVal = document.createElement('tr');
					trVal.innerHTML =
						'<td>' + fmtSec(s.avgInsp) + '</td>' +
						'<td>' + fmtSec(s.avgExec) + '</td>' +
						'<td>' + s.avgStm.toFixed(1) + '</td>' +
						'<td>' + (s.avgTps > 0 ? s.avgTps.toFixed(2) : '-') + '</td>' +
						'<td>' + Math.round(s.avgFlu) + '%</td>';
					tgtS.appendChild(trBar);
					tgtS.appendChild(trVal);
				}
				if (stRes.total) {
					var trTot = document.createElement('tr');
					trTot.className = 'cstpp-algstat-total';
					trTot.innerHTML =
						'<td class="click">' + L('Total', 'Итого', 'Total', '合計') + '</td>' +
						'<td>' + fmtSec(stRes.total.avgInsp) + '</td>' +
						'<td>' + fmtSec(stRes.total.avgExec) + '</td>' +
						'<td>' + stRes.total.avgStm.toFixed(1) + '</td>' +
						'<td>' + stRes.total.avgTps.toFixed(2) + '</td>' +
						'<td>' + Math.round(stRes.total.avgFlu) + '%</td>';
					if (stRes.latestSolveIdx >= 0) {
						trTot.title = L('Open latest solve in CubeDB', 'Открыть последнюю сборку в CubeDB', 'Abrir última resolución en CubeDB', '最新のソルブをCubeDBで開く');
						trTot.addEventListener('click', function () { openSolveInCubeDb(stRes.latestSolveIdx); });
					}
					tgtS.appendChild(trTot);
				}
				if (fragS) tbl.appendChild(fragS);
				return;
			}

			// LL Case Statistics (OLL / PLL / CMLL / COLL / ZBLL)
			var res = aggregateLlStats(mode, limit);
			summarySpan.textContent = res.rows.length + L(' cases · ', ' кейс. · ', ' casos · ', ' ケース · ') + res.scanned + L(' solves', ' сб.', ' resol.', ' ソルブ');

			var cols = [
				{ key: 'name', lbl: L('Case', 'Кейс', 'Caso', 'ケース') },
				{ key: 'count', lbl: 'N' },
				{ key: 'avgInsp', lbl: L('Insp', 'Реког', 'Recog', '判断') },
				{ key: 'avgExec', lbl: L('Exec', 'Экзек', 'Ejec', '実行') },
				{ key: 'avgTotal', lbl: L('Total', 'Всего', 'Total', '合計') },
				{ key: 'avgStm', lbl: 'STM' },
				{ key: 'avgTps', lbl: 'TPS' },
				{ key: 'avgFlu', lbl: 'Flu%' }
			];
			var trHead = document.createElement('tr');
			for (var c = 0; c < cols.length; c++) {
				var colDef = cols[c];
				var th = document.createElement('th');
				th.className = 'click';
				if (c === 0) th.colSpan = 2;
				var arrow = (sortCol === colDef.key) ? (sortDir === 'desc' ? ' ▼' : ' ▲') : '';
				th.textContent = colDef.lbl + arrow;
				th.setAttribute('data-sort', colDef.key);
				trHead.appendChild(th);
			}
			tbl.appendChild(trHead);

			if (!res.rows.length) {
				var trEmpty = document.createElement('tr');
				trEmpty.innerHTML = '<td colspan="9" class="cstpp-algstat-empty">' + L(
					'No ' + mode + ' cases recorded in this session yet',
					'В этой сессии пока нет кейсов ' + mode,
					'Aún no hay casos de ' + mode + ' en esta sesión',
					'このセッションにはまだ ' + mode + ' の記録がありません'
				) + '</td>';
				tbl.appendChild(trEmpty);
				return;
			}

			var sorted = res.rows.slice().sort(function (a, b) {
				var va = a[sortCol], vb = b[sortCol];
				if (sortCol === 'name') {
					var cmp = String(va).localeCompare(String(vb));
					return sortDir === 'desc' ? -cmp : cmp;
				}
				va = (va == null) ? -1 : va;
				vb = (vb == null) ? -1 : vb;
				return sortDir === 'desc' ? (vb - va) : (va - vb);
			});

			var maxTot = 1;
			for (var r = 0; r < sorted.length; r++) {
				if (sorted[r].avgTotal > maxTot) maxTot = sorted[r].avgTotal;
			}

			var fragL = document.createDocumentFragment ? document.createDocumentFragment() : null;
			var tgtL = fragL || tbl;
			for (var ri = 0; ri < sorted.length; ri++) {
				var item = sorted[ri];
				var inspW = Math.max(0, Math.min(100, Math.round((item.avgInsp / maxTot) * 100)));
				var execW = Math.max(0, Math.min(100 - inspW, Math.round((item.avgExec / maxTot) * 100)));

				var tr1 = document.createElement('tr');
				tr1.className = 'cstpp-algstat-row click';
				tr1.setAttribute('data-sidx', String(item.sampleSolveIdx));
				tr1.title = L(
					'Click to open slowest ' + item.name + ' solve in CubeDB',
					'Открыть самую медленную сборку ' + item.name + ' в CubeDB',
					'Abrir la resolución más lenta de ' + item.name + ' en CubeDB',
					'最遅の ' + item.name + ' ソルブをCubeDBで開く'
				);

				var tdName = document.createElement('td');
				tdName.rowSpan = 2;
				tdName.className = 'cstpp-algstat-name';
				tdName.textContent = item.name;

				var tdImg = document.createElement('td');
				tdImg.rowSpan = 2;
				tdImg.className = 'cstpp-algstat-imgcell';
				var img = document.createElement('img');
				img.className = 'cstpp-algstat-img';
				drawCaseSvg(item.set, item.id, img);
				tdImg.appendChild(img);

				var tdBar = document.createElement('td');
				tdBar.colSpan = 7;
				tdBar.className = 'cstpp-algstat-barcell';
				tdBar.innerHTML =
					'<span class="cstpp-as-bar-insp" style="width:' + inspW + '%"></span>' +
					'<span class="cstpp-as-bar-exec" style="width:' + execW + '%"></span>';

				tr1.appendChild(tdName);
				tr1.appendChild(tdImg);
				tr1.appendChild(tdBar);

				var tr2 = document.createElement('tr');
				tr2.className = 'cstpp-algstat-row click';
				tr2.setAttribute('data-sidx', String(item.sampleSolveIdx));
				tr2.innerHTML =
					'<td>' + item.count + '</td>' +
					'<td>' + fmtSec(item.avgInsp) + '</td>' +
					'<td>' + fmtSec(item.avgExec) + '</td>' +
					'<td><b>' + fmtSec(item.avgTotal) + '</b></td>' +
					'<td>' + item.avgStm.toFixed(1) + '</td>' +
					'<td>' + (item.avgTps > 0 ? item.avgTps.toFixed(2) : '-') + '</td>' +
					'<td>' + (item.avgFlu != null ? Math.round(item.avgFlu) + '%' : '-') + '</td>';

				tgtL.appendChild(tr1);
				tgtL.appendChild(tr2);
			}
			if (fragL) tbl.appendChild(fragL);
		}

		modeSel.addEventListener('change', function () {
			userPickedMode = modeSel.value;
			render();
		});
		rangeSel.addEventListener('change', render);
		tbl.addEventListener('click', function (e) {
			var t = e && e.target;
			var th = (t && t.closest) ? t.closest('th[data-sort]') : null;
			if (th) {
				var col = th.getAttribute('data-sort');
				if (sortCol === col) sortDir = (sortDir === 'desc') ? 'asc' : 'desc';
				else { sortCol = col; sortDir = 'desc'; }
				render();
				return;
			}
			var tr = (t && t.closest) ? t.closest('tr[data-sidx]') : null;
			if (tr) {
				var sidx = parseInt(tr.getAttribute('data-sidx'), 10);
				if (!isNaN(sidx)) openSolveInCubeDb(sidx);
			}
		});

		function execFunc(fdiv, signal) {
			isEnabled = (fdiv !== undefined && fdiv !== null);
			if (!isEnabled) return;
			var fdivEl = (fdiv && fdiv[0]) ? fdiv[0] : fdiv;
			var alreadyMounted = !!(fdivEl && wrap.parentNode === fdivEl);
			if (signal && /^scr/.test(String(signal)) && alreadyMounted && tbl.childNodes.length > 0) return;
			if (!alreadyMounted) {
				if (typeof fdiv.empty === 'function') {
					fdiv.empty().append(wrap);
				} else if (fdiv.appendChild) {
					fdiv.innerHTML = '';
					fdiv.appendChild(wrap);
				}
			}
			try {
				render();
			} catch (err) {
				console.error('[csTimer++] Algorithm Statistics render error:', err);
			}
		}

		// Register tool -> triggers tools.js delayExec('toolreset') which invokes TwoLvMenu.reset
		tools.regTool(TOOL_ID, TOOL_NAME, execFunc);

		// Hydrate immediately if Algorithm Statistics was already saved in toolsfunc across reload
		// (TwoLvMenu.reset calls loadVal with callback disabled, leaving fdiv empty until manually switched!)
		setTimeout(function () {
			try {
				if (typeof kernel === 'undefined' || !kernel.getProp) return;
				var rawFuncs = kernel.getProp('toolsfunc', '');
				var arr = (typeof rawFuncs === 'string' && rawFuncs.charAt(0) === '[') ? JSON.parse(rawFuncs) : [];
				var nTools = Math.max(1, ~~kernel.getProp('NTools', 1));
				var toolsDivEl = document.getElementById && document.getElementById('toolsDiv');
				if (!toolsDivEl) return;
				var slotDivs = [];
				for (var ci = 0; ci < toolsDivEl.children.length; ci++) {
					var ch = toolsDivEl.children[ci];
					if (ch && ch.tagName === 'DIV') slotDivs.push(ch);
				}
				for (var si = 0; si < nTools && si < arr.length && si < slotDivs.length; si++) {
					if (arr[si] === TOOL_ID) {
						var slotFdiv = slotDivs[si].firstElementChild;
						if (slotFdiv && !slotFdiv.querySelector('.cstpp-algstat')) {
							execFunc(typeof $ === 'function' ? $(slotFdiv) : slotFdiv, 'init');
						}
					}
				}
			} catch (e) {}
		}, 80);

		if (typeof stats !== 'undefined' && typeof stats.regUtil === 'function') {
			stats.regUtil(TOOL_ID, function () { if (isEnabled) render(); });
		}
		CSTPP.on('solvingMethodChanged', function () {
			userPickedMode = null;
			if (isEnabled) render();
		});
		CSTPP.on('gyroStoreUpdated', function () {
			if (isEnabled) render();
		});

		CSTPP.algStats = {
			TOOL_ID: TOOL_ID,
			TOOL_NAME: TOOL_NAME,
			MINIMAL_TOOL_KEYS: MINIMAL_TOOL_KEYS,
			filterToolsDataInPlace: filterToolsDataInPlace,
			getEnabledToolKeys: getEnabledToolKeys,
			openToolsManagerDialog: openToolsManagerDialog,
			refreshToolMenus: refreshToolMenus,
			aggregateLlStats: aggregateLlStats,
			aggregateMethodSteps: aggregateMethodSteps,
			render: render,
			execFunc: execFunc
		};
	}

	CSTPP.onReady(installAlgorithmStatisticsTool);
})();
