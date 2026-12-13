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
	var ALLOWED_TOP_IDS = { image: 1, trend: 1, cstpp_algstat: 1 };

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

	function isToolsMenuData(data) {
		if (!Array.isArray(data) || data.length < 2) return false;
		var hasImage = false;
		var hasAlgOrTrend = false;
		for (var i = 0; i < data.length; i++) {
			var v = data[i] && data[i][1];
			if (v === 'image') hasImage = true;
			if (v === 'trend' || v === TOOL_ID) hasAlgOrTrend = true;
		}
		return hasImage && hasAlgOrTrend;
	}

	function isValueAllowedInTools(data, val) {
		if (!val) return false;
		if (ALLOWED_TOP_IDS[val]) return true;
		for (var i = 0; i < data.length; i++) {
			if (isSolversGroup(data[i])) {
				for (var j = 0; j < data[i][1].length; j++) {
					if (data[i][1][j] && data[i][1][j][1] === val) return true;
				}
			}
		}
		return false;
	}

	function filterToolsDataInPlace(data) {
		if (!isToolsMenuData(data)) return false;
		var imageEntry = null;
		var trendEntry = null;
		var solversEntry = null;
		var algEntry = null;
		for (var i = 0; i < data.length; i++) {
			var entry = data[i];
			if (!entry) continue;
			if (entry[1] === 'image') imageEntry = entry;
			else if (entry[1] === 'trend') trendEntry = entry;
			else if (entry[1] === TOOL_ID) algEntry = entry;
			else if (isSolversGroup(entry)) solversEntry = entry;
		}
		var next = [];
		if (imageEntry) next.push(imageEntry);
		if (trendEntry) next.push(trendEntry);
		if (solversEntry) next.push(solversEntry);
		if (algEntry) next.push(algEntry);
		if (!next.length) return false;
		data.splice(0, data.length);
		for (var k = 0; k < next.length; k++) data.push(next[k]);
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
		//    cleanly keeps ONLY: Draw Scramble, Time Trend, Solvers, Algorithm Statistics!
		if (typeof kernel !== 'undefined' && kernel.TwoLvMenu && kernel.TwoLvMenu.prototype && !kernel.TwoLvMenu.prototype._cstppWrapped) {
			kernel.TwoLvMenu.prototype._cstppWrapped = true;
			var origReset = kernel.TwoLvMenu.prototype.reset;
			kernel.TwoLvMenu.prototype.reset = function (val) {
				if (isToolsMenuData(this.data)) {
					filterToolsDataInPlace(this.data);
					if (val && !isValueAllowedInTools(this.data, val)) {
						val = TOOL_ID;
					}
				}
				return origReset.call(this, val);
			};
			var origLoadVal = kernel.TwoLvMenu.prototype.loadVal;
			if (typeof origLoadVal === 'function') {
				kernel.TwoLvMenu.prototype.loadVal = function (val) {
					if (isToolsMenuData(this.data)) {
						filterToolsDataInPlace(this.data);
						if (val && !isValueAllowedInTools(this.data, val)) {
							val = TOOL_ID;
						}
					}
					return origLoadVal.call(this, val);
				};
			}
		}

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
			['STEPS', 'Steps (STM)']
		].forEach(function (pair) {
			var opt = document.createElement('option');
			opt.value = pair[0];
			opt.textContent = pair[1];
			modeSel.appendChild(opt);
		});

		var rangeSel = document.createElement('select');
		rangeSel.className = 'cstpp-algstat-sel';
		[
			['0', 'All'],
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
				summarySpan.textContent = activeMethod.toUpperCase() + ' · ' + stRes.valid + ' solves';

				var thS = document.createElement('tr');
				thS.innerHTML = '<th>Step</th><th>Insp</th><th>Exec</th><th>STM</th><th>TPS</th><th>Flu%</th>';
				tbl.appendChild(thS);

				if (!stRes.valid) {
					var trEmptyS = document.createElement('tr');
					trEmptyS.innerHTML = '<td colspan="6" class="cstpp-algstat-empty">No 3x3 SmartCube/VCube solves yet</td>';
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
						'<td class="click">Total</td>' +
						'<td>' + fmtSec(stRes.total.avgInsp) + '</td>' +
						'<td>' + fmtSec(stRes.total.avgExec) + '</td>' +
						'<td>' + stRes.total.avgStm.toFixed(1) + '</td>' +
						'<td>' + stRes.total.avgTps.toFixed(2) + '</td>' +
						'<td>' + Math.round(stRes.total.avgFlu) + '%</td>';
					if (stRes.latestSolveIdx >= 0) {
						trTot.title = 'Open latest solve in CubeDB';
						trTot.addEventListener('click', function () { openSolveInCubeDb(stRes.latestSolveIdx); });
					}
					tgtS.appendChild(trTot);
				}
				if (fragS) tbl.appendChild(fragS);
				return;
			}

			// LL Case Statistics (OLL / PLL / CMLL / COLL / ZBLL)
			var res = aggregateLlStats(mode, limit);
			summarySpan.textContent = res.rows.length + ' cases · ' + res.scanned + ' solves';

			var cols = [
				{ key: 'name', lbl: 'Case' },
				{ key: 'count', lbl: 'N' },
				{ key: 'avgInsp', lbl: 'Insp' },
				{ key: 'avgExec', lbl: 'Exec' },
				{ key: 'avgTotal', lbl: 'Total' },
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
				trEmpty.innerHTML = '<td colspan="9" class="cstpp-algstat-empty">No ' + mode + ' cases recorded in this session yet</td>';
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
				tr1.title = 'Click to open slowest ' + item.name + ' solve in CubeDB';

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
			if (signal && /^scr/.test(String(signal))) return;
			if (typeof fdiv.empty === 'function') {
				fdiv.empty().append(wrap);
			} else if (fdiv.appendChild) {
				fdiv.innerHTML = '';
				fdiv.appendChild(wrap);
			}
			render();
		}

		// Register tool -> triggers tools.js delayExec('toolreset') which invokes TwoLvMenu.reset -> cleans menu!
		tools.regTool(TOOL_ID, TOOL_NAME, execFunc);

		// Also sanitize saved 'toolsfunc' if any slot pointed to a now-hidden tool
		try {
			var curTf = kernel.getProp('toolsfunc', '');
			if (curTf && curTf.indexOf('[') !== -1) {
				var arr = JSON.parse(curTf);
				var changed = false;
				var fallbackOrder = ['image', TOOL_ID, 'trend', 'cross'];
				var allowedQuick = { image: 1, trend: 1, cstpp_algstat: 1, cross: 1, eoline: 1, eocross: 1, '222face': 1, '333cf': 1, '333roux': 1, '333petrus': 1, '333zz': 1, '333222': 1, '333eodr': 1, sq1cs: 1, pyrv: 1, pyrt: 1, skbl1: 1, '333udf': 1, '333koc': 1, pat3x3: 1, roux1: 1, '333thistle': 1 };
				for (var fi = 0; fi < arr.length; fi++) {
					if (!allowedQuick[arr[fi]]) {
						arr[fi] = fallbackOrder[fi] || TOOL_ID;
						changed = true;
					}
				}
				if (changed) kernel.setProp('toolsfunc', JSON.stringify(arr));
			}
		} catch (e) {}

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
			filterToolsDataInPlace: filterToolsDataInPlace,
			aggregateLlStats: aggregateLlStats,
			aggregateMethodSteps: aggregateMethodSteps,
			render: render,
			execFunc: execFunc
		};
	}

	CSTPP.onReady(installAlgorithmStatisticsTool);
})();
