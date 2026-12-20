"use strict";

/**
 * csTimer++ — Trash / Undo deleted solves
 *
 * 100% offline, native csTimer UI. Watches csTimer's full-session saves and
 * remembers rows removed by single/multi delete or "Clear session", allowing
 * one-click restore from a native dialog opened via the "Trash (N)" link in
 * the stats panel. Works alongside vanilla csTimer without altering storage
 * formats.
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var TRASH_KEY = 'cstpp_trash_v1';
	var MAX_ENTRIES = 100;
	var trashEntries = [];
	var mirror = {}; // sid -> { rows: [], sigs: [] }
	var mirrorGen = {}; // sid -> int generation counter (prevents stale async get overwrites)
	var restoringSessions = {};
	var restoreInFlight = {}; // sid -> Promise (serializes async restores per session)
	var idSeq = 0;
	var dialogRender = null;

	function L(en, ru, es, ja) {
		return CSTPP.L ? CSTPP.L(en, ru, es, ja) : en;
	}

	function cloneRow(row) {
		try {
			return JSON.parse(JSON.stringify(row));
		} catch (e) {
			return row;
		}
	}

	function rowSig(row) {
		try {
			return JSON.stringify(row);
		} catch (e) {
			return String(row);
		}
	}

	function nextEntryId() {
		idSeq++;
		return 't' + Date.now().toString(36) + '_' + idSeq.toString(36) + '_' + Math.floor(Math.random() * 1e6).toString(36);
	}

	function loadTrash() {
		trashEntries = [];
		try {
			var raw = typeof localStorage !== 'undefined' ? localStorage[TRASH_KEY] : '';
			if (!raw || typeof raw !== 'string') return;
			var arr = JSON.parse(raw);
			if (!Array.isArray(arr)) return;
			for (var i = 0; i < arr.length; i++) {
				var e = arr[i];
				if (!e || typeof e !== 'object') continue;
				if (!e.id || !Array.isArray(e.row)) continue;
				var sid = parseInt(e.session, 10);
				var idx = parseInt(e.index, 10);
				var tie = parseInt(e.tie, 10);
				if (!isFinite(sid) || sid < 1) continue;
				trashEntries.push({
					id: String(e.id),
					session: sid,
					index: isFinite(idx) && idx >= 0 ? idx : 0,
					tie: isFinite(tie) ? tie : 0,
					row: cloneRow(e.row),
					ts: typeof e.ts === 'number' && isFinite(e.ts) ? e.ts : 0
				});
			}
			if (trashEntries.length > MAX_ENTRIES) {
				trashEntries = trashEntries.slice(trashEntries.length - MAX_ENTRIES);
			}
		} catch (err) {
			trashEntries = [];
		}
	}

	function saveTrash() {
		try {
			if (typeof localStorage === 'undefined') return;
			localStorage[TRASH_KEY] = JSON.stringify(trashEntries);
		} catch (e) {}
	}

	function bumpMirrorGen(sid) {
		var key = String(sid);
		mirrorGen[key] = (mirrorGen[key] || 0) + 1;
		return mirrorGen[key];
	}

	function setMirror(sid, times) {
		if (!Array.isArray(times)) return;
		var key = String(sid);
		bumpMirrorGen(sid);
		var rows = [];
		var sigs = [];
		for (var i = 0; i < times.length; i++) {
			rows.push(cloneRow(times[i]));
			sigs.push(rowSig(times[i]));
		}
		mirror[key] = { rows: rows, sigs: sigs };
	}

	function getMirror(sid) {
		return mirror[String(sid)] || null;
	}

	function pushTrashEntry(entry) {
		trashEntries.push(entry);
		if (trashEntries.length > MAX_ENTRIES) {
			trashEntries.splice(0, trashEntries.length - MAX_ENTRIES);
		}
	}

	function renumberTiesAt(sidNum, targetIdx, orderedItems) {
		for (var i = 0; i < orderedItems.length; i++) {
			orderedItems[i].index = targetIdx;
			orderedItems[i].tie = i;
		}
	}

	function recordRemovals(sid, oldMirror, newTimes) {
		if (!oldMirror || !Array.isArray(newTimes)) return 0;
		var oldSigs = oldMirror.sigs;
		var newSigs = [];
		for (var i = 0; i < newTimes.length; i++) newSigs.push(rowSig(newTimes[i]));
		var maxP = Math.min(oldSigs.length, newSigs.length);
		var p = 0;
		while (p < maxP && oldSigs[p] === newSigs[p]) p++;
		var s = 0;
		while (s < oldSigs.length - p && s < newSigs.length - p &&
			oldSigs[oldSigs.length - 1 - s] === newSigs[newSigs.length - 1 - s]) {
			s++;
		}
		var sidNum = parseInt(sid, 10) || 1;
		// Handle pure mid-session insertions so existing trash indices stay aligned
		if (newSigs.length > oldSigs.length && oldSigs.length === p + s && p < oldSigs.length) {
			var added = newSigs.length - oldSigs.length;
			var shiftedIns = false;
			for (var ii = 0; ii < trashEntries.length; ii++) {
				if (trashEntries[ii].session === sidNum && trashEntries[ii].index > p) {
					trashEntries[ii].index += added;
					shiftedIns = true;
				}
			}
			if (shiftedIns) saveTrash();
			return 0;
		}
		if (newSigs.length >= oldSigs.length || newSigs.length !== p + s) return 0;
		var removedCount = oldSigs.length - newSigs.length;
		var ts = Date.now();
		// Compute exact relative order of existing entries collapsing into gap p and the newly removed rows
		var mergedAtP = [];
		for (var ei = 0; ei < trashEntries.length; ei++) {
			var existing = trashEntries[ei];
			if (existing.session !== sidNum) continue;
			if (existing.index > p + removedCount) {
				existing.index -= removedCount;
			} else if (existing.index >= p) {
				// Gap before old index `existing.index` sits before removed row `r = existing.index - p`
				mergedAtP.push({ sortKey: existing.index, oldTie: existing.tie || 0, entry: existing });
			}
		}
		var newEntries = [];
		for (var r = 0; r < removedCount; r++) {
			var ent = {
				id: nextEntryId(),
				session: sidNum,
				index: p,
				tie: 0,
				row: cloneRow(oldMirror.rows[p + r]),
				ts: ts
			};
			newEntries.push(ent);
			mergedAtP.push({ sortKey: p + r + 0.5, oldTie: 0, entry: ent });
		}
		mergedAtP.sort(function (a, b) {
			if (a.sortKey !== b.sortKey) return a.sortKey - b.sortKey;
			return a.oldTie - b.oldTie;
		});
		var orderedAtP = [];
		for (var mi = 0; mi < mergedAtP.length; mi++) orderedAtP.push(mergedAtP[mi].entry);
		renumberTiesAt(sidNum, p, orderedAtP);
		for (var ni = 0; ni < newEntries.length; ni++) {
			pushTrashEntry(newEntries[ni]);
		}
		saveTrash();
		updateTrashLink();
		return removedCount;
	}

	function handleSessionDeleted(ssidx, sessionIdxMax) {
		var delId = parseInt(ssidx, 10);
		var maxId = parseInt(sessionIdxMax, 10);
		if (!isFinite(delId) || delId < 1) return;
		var hasMax = isFinite(maxId) && maxId >= 1;
		// Update session mirrors to match csTimer's swap-with-last storage.del semantics
		if (hasMax && delId !== maxId) {
			if (mirror[String(maxId)]) {
				mirror[String(delId)] = mirror[String(maxId)];
			} else {
				delete mirror[String(delId)];
			}
			delete mirror[String(maxId)];
			bumpMirrorGen(delId);
			bumpMirrorGen(maxId);
		} else {
			delete mirror[String(delId)];
			bumpMirrorGen(delId);
		}
		// Remove trash entries belonging to deleted session; remap swapped sessionIdxMax -> delId
		var changed = false;
		for (var i = trashEntries.length - 1; i >= 0; i--) {
			if (trashEntries[i].session === delId) {
				trashEntries.splice(i, 1);
				changed = true;
			} else if (hasMax && delId !== maxId && trashEntries[i].session === maxId) {
				trashEntries[i].session = delId;
				changed = true;
			}
		}
		if (changed) {
			saveTrash();
			updateTrashLink();
			if (dialogRender) {
				try { dialogRender(); } catch (e) {}
			}
		}
	}

	function captureSet(sid, times) {
		if (!Array.isArray(times)) return 0;
		var oldMirror = getMirror(sid);
		var count = 0;
		if (oldMirror && !(restoringSessions[String(sid)] > 0)) {
			try {
				count = recordRemovals(sid, oldMirror, times);
			} catch (e) {
				count = 0;
			}
		}
		setMirror(sid, times);
		return count;
	}

	function getTrashList() {
		var out = [];
		for (var i = trashEntries.length - 1; i >= 0; i--) {
			out.push({
				id: trashEntries[i].id,
				session: trashEntries[i].session,
				index: trashEntries[i].index,
				row: cloneRow(trashEntries[i].row),
				ts: trashEntries[i].ts
			});
		}
		return out;
	}

	function findEntry(id) {
		for (var i = 0; i < trashEntries.length; i++) {
			if (trashEntries[i].id === id) return trashEntries[i];
		}
		return null;
	}

	function removeEntry(id) {
		for (var i = 0; i < trashEntries.length; i++) {
			if (trashEntries[i].id === id) {
				trashEntries.splice(i, 1);
				saveTrash();
				updateTrashLink();
				return true;
			}
		}
		return false;
	}

	function clearAllEntries() {
		var n = trashEntries.length;
		trashEntries = [];
		saveTrash();
		updateTrashLink();
		return n;
	}

	function getActiveSessionId() {
		try {
			if (typeof kernel !== 'undefined' && kernel.getProp) {
				return parseInt(kernel.getProp('session', 1), 10) || 1;
			}
		} catch (e) {}
		return 1;
	}

	function refreshSessionIfActive(sid) {
		if (String(getActiveSessionId()) !== String(sid)) return;
		try {
			if (typeof stats === 'undefined' || !stats.getSessionManager) return;
			var sm = stats.getSessionManager();
			if (sm && typeof sm.load === 'function') {
				var p = sm.load();
				if (p && typeof p.catch === 'function') p.catch(function () {});
			}
		} catch (e) {}
	}

	function finishRestore(entry, times, setResult) {
		var afterSet = function () {
			delete mirror[String(entry.session)];
			setMirror(entry.session, times);
			var entryTie = entry.tie || 0;
			for (var i = trashEntries.length - 1; i >= 0; i--) {
				var other = trashEntries[i];
				if (other.id === entry.id) {
					trashEntries.splice(i, 1);
				} else if (other.session === entry.session &&
					(other.index > entry.index || (other.index === entry.index && (other.tie || 0) > entryTie))) {
					other.index++;
				}
			}
			saveTrash();
			updateTrashLink();
			refreshSessionIfActive(entry.session);
			if (dialogRender) {
				try { dialogRender(); } catch (e) {}
			}
			return true;
		};
		if (setResult && typeof setResult.then === 'function') {
			return setResult.then(function () {
				restoringSessions[String(entry.session)] = Math.max(0, (restoringSessions[String(entry.session)] || 1) - 1);
				return afterSet();
			}, function () {
				restoringSessions[String(entry.session)] = Math.max(0, (restoringSessions[String(entry.session)] || 1) - 1);
				return false;
			});
		}
		restoringSessions[String(entry.session)] = Math.max(0, (restoringSessions[String(entry.session)] || 1) - 1);
		return Promise.resolve(afterSet());
	}

	function runRestoreNow(id) {
		var entry = findEntry(id);
		if (!entry) return { promise: Promise.resolve(false), sync: true };
		if (typeof storage === 'undefined' || typeof storage.get !== 'function' || typeof storage.set !== 'function') {
			return { promise: Promise.resolve(false), sync: true };
		}
		var sid = entry.session;
		var getRes;
		try {
			getRes = storage.get(sid);
		} catch (e) {
			return { promise: Promise.resolve(false), sync: true };
		}
		var applyWithTimes = function (times, wasAsyncGet) {
			// Re-verify entry still exists in case it was removed while storage.get was pending
			var curEntry = findEntry(id);
			if (!curEntry) return { promise: Promise.resolve(false), sync: !wasAsyncGet };
			var arr = Array.isArray(times) ? times : [];
			var idx = Math.max(0, Math.min(arr.length, curEntry.index | 0));
			var next = arr.slice();
			next.splice(idx, 0, cloneRow(curEntry.row));
			restoringSessions[String(sid)] = (restoringSessions[String(sid)] || 0) + 1;
			var setRes;
			try {
				setRes = storage.set(sid, next, 0);
			} catch (e) {
				restoringSessions[String(sid)] = Math.max(0, (restoringSessions[String(sid)] || 1) - 1);
				return { promise: Promise.resolve(false), sync: !wasAsyncGet };
			}
			var isAsyncSet = !!(setRes && typeof setRes.then === 'function');
			return { promise: finishRestore(curEntry, next, setRes), sync: !wasAsyncGet && !isAsyncSet };
		};
		if (getRes && typeof getRes.then === 'function') {
			return {
				promise: getRes.then(function (times) { return applyWithTimes(times, true).promise; }, function () { return false; }),
				sync: false
			};
		}
		return applyWithTimes(getRes, false);
	}

	function restoreEntry(id) {
		var entry = findEntry(id);
		if (!entry) return Promise.resolve(false);
		var key = String(entry.session);
		if (restoreInFlight[key]) {
			var chained = restoreInFlight[key].then(function () {
				return runRestoreNow(id).promise;
			}, function () {
				return runRestoreNow(id).promise;
			});
			var wrapped;
			wrapped = chained.then(function () {
				if (restoreInFlight[key] === wrapped) delete restoreInFlight[key];
			}, function () {
				if (restoreInFlight[key] === wrapped) delete restoreInFlight[key];
			});
			restoreInFlight[key] = wrapped;
			return chained;
		}
		var res = runRestoreNow(id);
		if (!res.sync) {
			var guard;
			guard = res.promise.then(function (ok) {
				if (restoreInFlight[key] === guard) delete restoreInFlight[key];
				return ok;
			}, function () {
				if (restoreInFlight[key] === guard) delete restoreInFlight[key];
				return false;
			});
			restoreInFlight[key] = guard;
			return guard;
		}
		return res.promise;
	}

	function seedMirror(sid, times) {
		setMirror(sid, times);
	}

	function seedActiveSessionSync() {
		try {
			if (typeof stats === 'undefined' || !stats.getTimesStatsTable || !stats.timesAt) return;
			var sid = getActiveSessionId();
			if (getMirror(sid)) return;
			var tbl = stats.getTimesStatsTable();
			var len = tbl ? tbl.timesLen : 0;
			if (typeof len !== 'number' || len < 0) return;
			var rows = [];
			for (var i = 0; i < len; i++) {
				var r = stats.timesAt(i);
				if (r) rows.push(r);
			}
			if (rows.length === len) setMirror(sid, rows);
		} catch (e) {}
	}

	function seedAllMirrors() {
		if (typeof storage === 'undefined' || typeof storage.get !== 'function') return Promise.resolve();
		var maxSid = 1;
		try {
			if (typeof kernel !== 'undefined' && kernel.getProp) {
				maxSid = parseInt(kernel.getProp('sessionN', 1), 10) || 1;
			}
		} catch (e) {}
		if (maxSid < 1) maxSid = 1;
		var jobs = [];
		for (var sid = 1; sid <= maxSid; sid++) {
			(function (s) {
				try {
					var p = storage.get(s);
					if (p && typeof p.then === 'function') {
						jobs.push(p.then(function () {}, function () {}));
					}
				} catch (e) {}
			})(sid);
		}
		return Promise.all(jobs);
	}

	function installStorageHooks() {
		if (typeof storage === 'undefined') return;
		if (storage._cstppTrashHooked) return;
		storage._cstppTrashHooked = true;

		if (typeof storage.get === 'function') {
			var origGet = storage.get;
			storage.get = function (sid, startIdx, endIdx) {
				var key = String(sid);
				var genAtStart = mirrorGen[key] || 0;
				var res = origGet.apply(this, arguments);
				var isFullRead = (arguments.length <= 1) || (startIdx === undefined && endIdx === undefined);
				if (isFullRead && res && typeof res.then === 'function') {
					return res.then(function (times) {
						if (Array.isArray(times) && (mirrorGen[key] || 0) === genAtStart) {
							setMirror(sid, times);
						}
						return times;
					});
				}
				if (isFullRead && Array.isArray(res) && (mirrorGen[key] || 0) === genAtStart) {
					setMirror(sid, res);
				}
				return res;
			};
		}
		if (typeof storage.set === 'function') {
			var origSet = storage.set;
			storage.set = function (sid, times, startIdx) {
				captureSet(sid, times);
				return origSet.apply(this, arguments);
			};
		}
		if (typeof storage.del === 'function') {
			var origDel = storage.del;
			storage.del = function (ssidx, sessionIdxMax) {
				handleSessionDeleted(ssidx, sessionIdxMax);
				return origDel.apply(this, arguments);
			};
		}
		if (typeof storage.importAll === 'function') {
			var origImportAll = storage.importAll;
			storage.importAll = function () {
				mirror = {};
				mirrorGen = {};
				var res = origImportAll.apply(this, arguments);
				if (res && typeof res.then === 'function') {
					return res.then(function (v) {
						seedAllMirrors();
						return v;
					});
				}
				seedAllMirrors();
				return res;
			};
		}
	}

	function formatTrashTime(row) {
		if (!Array.isArray(row) || !row.length) return '—';
		var t0 = Array.isArray(row[0]) ? row[0] : row;
		var pen = typeof t0[0] === 'number' ? t0[0] : 0;
		var ms = typeof t0[1] === 'number' ? t0[1] : null;
		if (pen < 0) return 'DNF';
		if (ms !== null) return ((ms + (pen > 0 ? pen : 0)) / 1000).toFixed(2) + (pen > 0 ? '+' : '');
		return String(t0[0]);
	}

	function formatTrashDate(ts) {
		try {
			var d = new Date(ts || 0);
			if (isNaN(d.getTime())) return '';
			return d.toLocaleString();
		} catch (e) {
			return '';
		}
	}

	function confirmAction(msg) {
		try {
			if (typeof $ !== 'undefined' && typeof $.confirm === 'function') return !!$.confirm(msg);
		} catch (e) {}
		try {
			if (typeof window !== 'undefined' && typeof window.confirm === 'function') return !!window.confirm(msg);
		} catch (e) {}
		return true;
	}

	function openTrashDialog() {
		if (typeof document === 'undefined' || !document.createElement) return;
		var box = document.createElement('div');
		box.className = 'cstpp-trash-dlg';

		var topBar = document.createElement('div');
		topBar.className = 'cstpp-trash-bar';
		var statusSp = document.createElement('span');
		statusSp.className = 'cstpp-trash-status';
		topBar.appendChild(statusSp);
		var btnClear = document.createElement('button');
		btnClear.type = 'button';
		btnClear.className = 'cstpp-trash-clear';
		btnClear.textContent = L('Clear all', 'Очистить всё', 'Vaciar todo', 'すべて削除');
		topBar.appendChild(btnClear);
		box.appendChild(topBar);

		var listDiv = document.createElement('div');
		listDiv.className = 'cstpp-trash-list';
		box.appendChild(listDiv);

		function render() {
			if (listDiv.innerHTML !== undefined) listDiv.innerHTML = '';
			if (listDiv.children && listDiv.children.length) listDiv.children.length = 0;
			var list = getTrashList();
			statusSp.textContent = L(
				list.length + ' deleted solve(s)',
				'Удалённых сборок: ' + list.length,
				'Soluciones eliminadas: ' + list.length,
				'削除されたソルブ: ' + list.length
			);
			if (!list.length) {
				var emp = document.createElement('div');
				emp.className = 'cstpp-trash-empty';
				emp.textContent = L('Trash is empty.', 'Корзина пуста.', 'La papelera está vacía.', 'ゴミ箱は空です。');
				listDiv.appendChild(emp);
				return;
			}
			for (var i = 0; i < list.length; i++) {
				(function (item) {
					var rowEl = document.createElement('div');
					rowEl.className = 'cstpp-trash-row';
					var meta = document.createElement('span');
					meta.className = 'cstpp-trash-meta';
					var scr = Array.isArray(item.row) && item.row[1] ? String(item.row[1]) : '';
					if (scr.length > 36) scr = scr.slice(0, 36) + '…';
					var dateStr = formatTrashDate(item.ts);
					var cmt = Array.isArray(item.row) && item.row[2] ? ' · ' + String(item.row[2]) : '';
					meta.textContent = formatTrashTime(item.row) + ' · ' +
						L('session ', 'сессия ', 'sesión ', 'セッション ') + item.session + ' #' + ((item.index | 0) + 1) +
						(scr ? ' · ' + scr : '') + (cmt || '') + (dateStr ? ' · ' + dateStr : '');
					rowEl.appendChild(meta);

					var bRest = document.createElement('button');
					bRest.type = 'button';
					bRest.textContent = L('Restore', 'Восстановить', 'Restaurar', '復元');
					bRest.addEventListener('click', function () {
						bRest.disabled = true;
						Promise.resolve(restoreEntry(item.id)).then(function (ok) {
							if (!ok) {
								bRest.disabled = false;
								statusSp.textContent = L('Restore failed', 'Ошибка восстановления', 'Error al restaurar', '復元に失敗しました');
								return;
							}
							render();
							updateTrashLink();
						});
					});
					var bDel = document.createElement('button');
					bDel.type = 'button';
					bDel.textContent = '✕';
					bDel.title = L('Delete forever', 'Удалить навсегда', 'Eliminar para siempre', '完全に削除');
					bDel.addEventListener('click', function () {
						var msg = L(
							'Delete this entry from Trash forever?',
							'Удалить эту запись из корзины навсегда?',
							'¿Eliminar esta entrada de la papelera para siempre?',
							'この項目をゴミ箱から完全に削除しますか？'
						);
						if (!confirmAction(msg)) return;
						removeEntry(item.id);
						render();
					});
					rowEl.appendChild(bRest);
					rowEl.appendChild(bDel);
					listDiv.appendChild(rowEl);
				})(list[i]);
			}
		}

		btnClear.addEventListener('click', function () {
			if (!trashEntries.length) return;
			var msg = L(
				'Clear all deleted solves from Trash? This cannot be undone.',
				'Очистить все удалённые сборки из корзины? Это действие необратимо.',
				'¿Vaciar todas las soluciones eliminadas de la papelera? No se puede deshacer.',
				'ゴミ箱の削除済みソルブをすべて消去しますか？元に戻せません。'
			);
			if (!confirmAction(msg)) return;
			clearAllEntries();
			render();
		});

		dialogRender = render;
		render();

		var onClose = function () {
			if (dialogRender === render) dialogRender = null;
		};
		if (typeof kernel !== 'undefined' && typeof kernel.showDialog === 'function') {
			var $c = (typeof $ === 'function') ? $(box) : box;
			kernel.showDialog([$c, onClose, undefined, onClose], 'cstpp_trash', L('Trash — deleted solves', 'Корзина — удалённые сборки', 'Papelera — soluciones eliminadas', 'ゴミ箱 — 削除されたソルブ'));
		}
	}

	function updateTrashLink() {
		if (typeof document === 'undefined' || !document.getElementById) return;
		var host = null;
		try {
			var statsDiv = document.getElementById('stats');
			if (statsDiv) host = statsDiv.firstElementChild || statsDiv;
		} catch (e) {}
		if (!host || !host.querySelector) return;
		var link = host.querySelector('.cstpp-trash-link');
		if (!link) return;
		var n = trashEntries.length;
		link.textContent = ' ' + L('Trash', 'Корзина', 'Papelera', 'ゴミ箱') + ' (' + n + ')';
		link.title = L('Restore deleted solves', 'Восстановить удалённые сборки', 'Restaurar soluciones eliminadas', '削除したソルブを復元');
	}

	function mountTrashLink() {
		if (typeof document === 'undefined' || !document.getElementById || !document.createElement) return false;
		var statsDiv = null;
		try { statsDiv = document.getElementById('stats'); } catch (e) {}
		if (!statsDiv) return false;
		var host = statsDiv.firstElementChild || statsDiv;
		if (!host || !host.querySelector) return false;
		if (host.querySelector('.cstpp-trash-link')) {
			updateTrashLink();
			return true;
		}
		var link = document.createElement('span');
		link.className = 'click cstpp-trash-link';
		link.textContent = ' ' + L('Trash', 'Корзина', 'Papelera', 'ゴミ箱') + ' (' + trashEntries.length + ')';
		link.title = L('Restore deleted solves', 'Восстановить удалённые сборки', 'Restaurar soluciones eliminadas', '削除したソルブを復元');
		link.addEventListener('click', function (e) {
			if (e && e.preventDefault) e.preventDefault();
			if (e && e.stopPropagation) e.stopPropagation();
			openTrashDialog();
		});
		host.appendChild(link);
		return true;
	}

	function installTrash() {
		if (CSTPP._trashInstalled) return;
		CSTPP._trashInstalled = true;
		loadTrash();
		installStorageHooks();
		seedActiveSessionSync();
		seedAllMirrors();

		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			var refreshUi = function () {
				mountTrashLink();
				updateTrashLink();
			};
			kernel.regListener('cstppTrashUiT', 'time', function () { setTimeout(refreshUi, 0); });
			kernel.regListener('cstppTrashUiTd', 'timestd', function () { setTimeout(refreshUi, 0); });
			kernel.regListener('cstppTrashUiS', 'session', function () { setTimeout(refreshUi, 0); });
			kernel.regListener('cstppTrashUiC', 'ctrl', function () { setTimeout(refreshUi, 0); });
			kernel.regListener('cstppTrashUiB', 'button', function () { setTimeout(refreshUi, 0); });
			kernel.regListener('cstppTrashUiDlg', 'dialog', function (sig, val) {
				if (val === 'option' || !val) setTimeout(refreshUi, 0);
			});
		}
		setTimeout(function () { mountTrashLink(); updateTrashLink(); }, 0);
	}

	CSTPP.trash = {
		list: getTrashList,
		count: function () { return trashEntries.length; },
		capture: captureSet,
		restore: restoreEntry,
		remove: removeEntry,
		clear: clearAllEntries,
		seedMirror: seedMirror,
		seedAllMirrors: seedAllMirrors,
		getMirror: getMirror,
		mountLink: mountTrashLink,
		updateLink: updateTrashLink,
		openDialog: openTrashDialog,
		formatTime: formatTrashTime,
		hasStorageHooks: function () {
			return !!(typeof storage !== 'undefined' && storage._cstppTrashHooked);
		},
		_resetForTest: function () {
			trashEntries = [];
			mirror = {};
			mirrorGen = {};
			restoringSessions = {};
			restoreInFlight = {};
			dialogRender = null;
			if (typeof localStorage !== 'undefined') {
				try { delete localStorage[TRASH_KEY]; } catch (e) {}
			}
		}
	};

	CSTPP.onReady(installTrash);
})();
