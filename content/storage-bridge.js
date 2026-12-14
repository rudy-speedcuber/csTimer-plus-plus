"use strict";

/**
 * Isolated-world storage bridge for csTimer++.
 * - Enables the toolbar popup immediately on csTimer tabs (even without a SmartCube)
 * - Syncs persistent settings, gyro logs, and inspection times with chrome.storage.local
 * - Provides async save acknowledgments so Export/Import never races with location.reload()
 */
(function () {
	var STORAGE_KEY = 'cstimer_pp_cfg_v1';
	var GYRO_LOG_KEY = 'cstimer_pp_gyro_solves_v1';
	var GYRO_ITEM_PREFIX = 'cstpp_g_';
	var INSP_ITEM_PREFIX = 'cstpp_i_';
	var RECON_ITEM_PREFIX = 'cstpp_r_';
	var BACKUPS_KEY = 'cstpp_backups_v1';
	var BACKUP_PAYLOAD_PREFIX = 'cstpp_bk_';
	var MAX_BACKUPS = 5;
	var BATCH_CHUNK_SIZE = 40;

	function stripBackupMeta(s) {
		return {
			id: s.id,
			ts: s.ts,
			reason: s.reason || 'auto',
			solves: s.solves || 0,
			sessions: s.sessions || 0,
			compressed: !!s.compressed
		};
	}

	function classifyBridgeErr(err) {
		var msg = err ? String(err.message || err) : '';
		if (/invalidated/i.test(msg)) return 'context_invalidated';
		return msg || 'storage_error';
	}

	function setStorageInChunks(fullObj, onDone) {
		var keys = Object.keys(fullObj);
		if (!keys.length) {
			if (onDone) onDone(true);
			return;
		}
		var idx = 0;
		var allOk = true;
		function nextChunk() {
			if (idx >= keys.length) {
				if (onDone) onDone(allOk);
				return;
			}
			var chunk = {};
			var end = Math.min(keys.length, idx + BATCH_CHUNK_SIZE);
			for (var i = idx; i < end; i++) {
				chunk[keys[i]] = fullObj[keys[i]];
			}
			idx = end;
			try {
				chrome.storage.local.set(chunk, function () {
					if (chrome.runtime && chrome.runtime.lastError) {
						allOk = false;
					}
					nextChunk();
				});
			} catch (e) {
				allOk = false;
				nextChunk();
			}
		}
		nextChunk();
	}

	function pushToPage(type, data) {
		try {
			window.postMessage({
				__cstppBridge: true,
				type: type,
				data: data || null
			}, '*');
		} catch (e) {}
	}

	function readAndPush() {
		if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
			return;
		}
		try {
			chrome.storage.local.get(null, function (res) {
				if (chrome.runtime && chrome.runtime.lastError) {
					return;
				}
				res = res || {};
				pushToPage('config_loaded', res[STORAGE_KEY] || res['cstimer_pro_cfg_v1'] || null);

				var mergedMap = {};
				var legacy = res[GYRO_LOG_KEY] || res['cstimer_pro_gyro_solves_v1'];
				if (legacy && legacy.map && typeof legacy.map === 'object') {
					for (var lk in legacy.map) {
						if (Object.prototype.hasOwnProperty.call(legacy.map, lk)) {
							mergedMap[lk] = legacy.map[lk];
						}
					}
				}
				var inspMap = {};
				var reconMap = {};
				var LEGACY_GYRO_PFX = 'cstpro_g_';
				var LEGACY_INSP_PFX = 'cstpro_i_';
				for (var k in res) {
					if (k.indexOf(LEGACY_GYRO_PFX) === 0 && res[k]) {
						mergedMap[k.slice(LEGACY_GYRO_PFX.length)] = res[k];
					} else if (k.indexOf(LEGACY_INSP_PFX) === 0 && typeof res[k] === 'number') {
						inspMap[k.slice(LEGACY_INSP_PFX.length)] = res[k];
					}
				}
				for (var k2 in res) {
					if (k2.indexOf(GYRO_ITEM_PREFIX) === 0 && res[k2]) {
						mergedMap[k2.slice(GYRO_ITEM_PREFIX.length)] = res[k2];
					} else if (k2.indexOf(INSP_ITEM_PREFIX) === 0 && typeof res[k2] === 'number') {
						inspMap[k2.slice(INSP_ITEM_PREFIX.length)] = res[k2];
					} else if (k2.indexOf(RECON_ITEM_PREFIX) === 0 && res[k2]) {
						reconMap[k2.slice(RECON_ITEM_PREFIX.length)] = res[k2];
					}
				}
				pushToPage('gyro_solves_loaded', { map: mergedMap });
				pushToPage('insp_solves_loaded', { map: inspMap });
				pushToPage('recon_edits_loaded', { map: reconMap });
			});
		} catch (e) {}
	}

	var batQuerySeq = 0;
	var pendingBatQueries = {};

	function sendToBg(msg) {
		if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
		try {
			chrome.runtime.sendMessage(msg, function () {
				void (chrome.runtime && chrome.runtime.lastError);
			});
		} catch (e) {}
	}

	window.addEventListener('message', function (ev) {
		if (ev.source !== window || !ev.data || !ev.data.__cstppBridge) return;
		if (ev.data.type === 'request_config') {
			readAndPush();
		} else if (ev.data.type === 'cube_battery_state' && ev.data.data) {
			sendToBg({ type: 'cube_battery_state', data: ev.data.data });
		} else if (ev.data.type === 'cube_battery_reply' && ev.data.data && ev.data.data.reqId) {
			var cb = pendingBatQueries[ev.data.data.reqId];
			if (cb) cb(ev.data.data);
		} else if (ev.data.type === 'cube_action_reply' && ev.data.data && ev.data.data.reqId) {
			var acb = pendingBatQueries[ev.data.data.reqId];
			if (acb) acb(ev.data.data);
		} else if (ev.data.type === 'save_config' && ev.data.data && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			var cfgReqId = ev.data.data.__reqId || null;
			var cfgPayload = ev.data.data;
			if (cfgReqId) {
				cfgPayload = Object.assign({}, ev.data.data);
				delete cfgPayload.__reqId;
			}
			var obj = {};
			obj[STORAGE_KEY] = cfgPayload;
			try {
				chrome.storage.local.set(obj, function () {
					if (cfgReqId) pushToPage('config_saved', { reqId: cfgReqId });
				});
			} catch (e) {
				if (cfgReqId) pushToPage('config_saved', { reqId: cfgReqId });
			}
		} else if (ev.data.type === 'save_gyro_solve' && ev.data.data && ev.data.data.key && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			var itemObj = {};
			itemObj[GYRO_ITEM_PREFIX + ev.data.data.key] = ev.data.data.data;
			try { chrome.storage.local.set(itemObj); } catch (e) {}
		} else if (ev.data.type === 'save_insp_solve' && ev.data.data && ev.data.data.key && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			var inspObj = {};
			inspObj[INSP_ITEM_PREFIX + ev.data.data.key] = ev.data.data.ms;
			try { chrome.storage.local.set(inspObj); } catch (e) {}
		} else if (ev.data.type === 'save_insp_batch' && ev.data.data && ev.data.data.map && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			var iReqId = ev.data.data.reqId || null;
			var iBatch = ev.data.data.map;
			var iObj = {};
			var hasI = false;
			for (var ik in iBatch) {
				if (Object.prototype.hasOwnProperty.call(iBatch, ik) && typeof iBatch[ik] === 'number') {
					iObj[INSP_ITEM_PREFIX + ik] = iBatch[ik];
					hasI = true;
				}
			}
			if (hasI) {
				setStorageInChunks(iObj, function (ok) {
					if (iReqId) pushToPage('insp_batch_saved', { reqId: iReqId, ok: ok });
				});
			} else if (iReqId) {
				pushToPage('insp_batch_saved', { reqId: iReqId, ok: true });
			}
		} else if (ev.data.type === 'save_gyro_batch' && ev.data.data && ev.data.data.map && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			var reqId = ev.data.data.reqId;
			var batchMap = ev.data.data.map;
			var batchObj = {};
			var hasAny = false;
			for (var bk in batchMap) {
				if (Object.prototype.hasOwnProperty.call(batchMap, bk) && batchMap[bk]) {
					batchObj[GYRO_ITEM_PREFIX + bk] = batchMap[bk];
					hasAny = true;
				}
			}
			if (hasAny) {
				setStorageInChunks(batchObj, function (ok) {
					pushToPage('gyro_batch_saved', { reqId: reqId, ok: ok });
				});
			} else {
				pushToPage('gyro_batch_saved', { reqId: reqId, ok: true });
			}
		} else if (ev.data.type === 'save_recon_edit' && ev.data.data && ev.data.data.key && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			var rItem = {};
			rItem[RECON_ITEM_PREFIX + ev.data.data.key] = ev.data.data.data;
			try { chrome.storage.local.set(rItem); } catch (e) {}
		} else if (ev.data.type === 'delete_recon_edit' && ev.data.data && ev.data.data.key && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			try { chrome.storage.local.remove(RECON_ITEM_PREFIX + ev.data.data.key); } catch (e) {}
		} else if (ev.data.type === 'save_recon_edit_batch' && ev.data.data && ev.data.data.map && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
			var rReqId = ev.data.data.reqId || null;
			var rBatch = ev.data.data.map;
			var rObj = {};
			var hasR = false;
			for (var rk in rBatch) {
				if (Object.prototype.hasOwnProperty.call(rBatch, rk) && rBatch[rk]) {
					rObj[RECON_ITEM_PREFIX + rk] = rBatch[rk];
					hasR = true;
				}
			}
			if (hasR) {
				setStorageInChunks(rObj, function (ok) {
					if (rReqId) pushToPage('recon_batch_saved', { reqId: rReqId, ok: ok });
				});
			} else if (rReqId) {
				pushToPage('recon_batch_saved', { reqId: rReqId, ok: true });
			}
		} else if (ev.data.type === 'save_backup_snapshot' && ev.data.data) {
			var bReqId = ev.data.data.reqId || null;
			var snap = ev.data.data.snapshot;
			if (!snap || !snap.id || typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
				if (bReqId) pushToPage('backup_saved', { reqId: bReqId, ok: false, error: 'unavailable' });
				return;
			}
			try {
				chrome.storage.local.get(BACKUPS_KEY, function (res) {
					if (chrome.runtime && chrome.runtime.lastError) {
						if (bReqId) pushToPage('backup_saved', { reqId: bReqId, ok: false, error: classifyBridgeErr(chrome.runtime.lastError) });
						return;
					}
					var rawList = (res && Array.isArray(res[BACKUPS_KEY])) ? res[BACKUPS_KEY] : [];
					var metaList = [];
					for (var mi = 0; mi < rawList.length; mi++) {
						if (rawList[mi] && rawList[mi].id) metaList.push(rawList[mi]);
					}
					var newMeta = stripBackupMeta(snap);
					metaList.unshift(newMeta);
					var evictedKeys = [];
					while (metaList.length > MAX_BACKUPS) {
						var oldItem = metaList.pop();
						if (oldItem && oldItem.id) evictedKeys.push(BACKUP_PAYLOAD_PREFIX + oldItem.id);
					}
					var writeObj = {};
					if (typeof snap.payload === 'string') {
						writeObj[BACKUP_PAYLOAD_PREFIX + snap.id] = snap.payload;
					}
					// Migrate any legacy inline payloads out of BACKUPS_KEY so listing stays tiny & instant
					var cleanList = [];
					for (var ci = 0; ci < metaList.length; ci++) {
						var it = metaList[ci];
						if (it && typeof it.payload === 'string') {
							writeObj[BACKUP_PAYLOAD_PREFIX + it.id] = it.payload;
						}
						cleanList.push(stripBackupMeta(it));
					}
					writeObj[BACKUPS_KEY] = cleanList;
					try {
						chrome.storage.local.set(writeObj, function () {
							var err = chrome.runtime && chrome.runtime.lastError;
							if (!err && evictedKeys.length) {
								try { chrome.storage.local.remove(evictedKeys, function () { void (chrome.runtime && chrome.runtime.lastError); }); } catch (eRm) {}
							}
							if (bReqId) {
								pushToPage('backup_saved', {
									reqId: bReqId,
									ok: !err,
									error: err ? classifyBridgeErr(err) : null,
									count: cleanList.length,
									list: cleanList
								});
							}
						});
					} catch (eSet) {
						if (bReqId) pushToPage('backup_saved', { reqId: bReqId, ok: false, error: classifyBridgeErr(eSet) });
					}
				});
			} catch (eGet) {
				if (bReqId) pushToPage('backup_saved', { reqId: bReqId, ok: false, error: classifyBridgeErr(eGet) });
			}
		} else if (ev.data.type === 'request_backups' && ev.data.data) {
			var lbReqId = ev.data.data.reqId || null;
			if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
				pushToPage('backups_loaded', { reqId: lbReqId, list: [], error: 'unavailable' });
				return;
			}
			try {
				chrome.storage.local.get(BACKUPS_KEY, function (res) {
					if (chrome.runtime && chrome.runtime.lastError) {
						pushToPage('backups_loaded', { reqId: lbReqId, list: [], error: classifyBridgeErr(chrome.runtime.lastError) });
						return;
					}
					var raw = (res && Array.isArray(res[BACKUPS_KEY])) ? res[BACKUPS_KEY] : [];
					var list = [];
					for (var ri = 0; ri < raw.length; ri++) {
						if (raw[ri] && raw[ri].id) list.push(stripBackupMeta(raw[ri]));
					}
					pushToPage('backups_loaded', { reqId: lbReqId, list: list });
				});
			} catch (eList) {
				pushToPage('backups_loaded', { reqId: lbReqId, list: [], error: classifyBridgeErr(eList) });
			}
		} else if (ev.data.type === 'request_backup_payload' && ev.data.data) {
			var pReqId = ev.data.data.reqId || null;
			var pId = ev.data.data.id;
			if (!pId || typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
				if (pReqId) pushToPage('backup_payload_loaded', { reqId: pReqId, id: pId || '', payload: null, ok: false });
				return;
			}
			var pKey = BACKUP_PAYLOAD_PREFIX + pId;
			try {
				chrome.storage.local.get([pKey, BACKUPS_KEY], function (res) {
					if (chrome.runtime && chrome.runtime.lastError) {
						if (pReqId) pushToPage('backup_payload_loaded', { reqId: pReqId, id: pId, payload: null, ok: false, error: classifyBridgeErr(chrome.runtime.lastError) });
						return;
					}
					var pl = (res && typeof res[pKey] === 'string') ? res[pKey] : null;
					if (!pl && res && Array.isArray(res[BACKUPS_KEY])) {
						for (var fi = 0; fi < res[BACKUPS_KEY].length; fi++) {
							if (res[BACKUPS_KEY][fi] && res[BACKUPS_KEY][fi].id === pId && typeof res[BACKUPS_KEY][fi].payload === 'string') {
								pl = res[BACKUPS_KEY][fi].payload;
								break;
							}
						}
					}
					if (pReqId) pushToPage('backup_payload_loaded', { reqId: pReqId, id: pId, payload: pl, ok: !!pl });
				});
			} catch (ePl) {
				if (pReqId) pushToPage('backup_payload_loaded', { reqId: pReqId, id: pId, payload: null, ok: false, error: classifyBridgeErr(ePl) });
			}
		} else if (ev.data.type === 'delete_backup_snapshot' && ev.data.data) {
			var dReqId = ev.data.data.reqId || null;
			var delId = ev.data.data.id;
			if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
				if (dReqId) pushToPage('backups_loaded', { reqId: dReqId, list: [], error: 'unavailable' });
				return;
			}
			try {
				chrome.storage.local.get(BACKUPS_KEY, function (res) {
					var rawD = (res && Array.isArray(res[BACKUPS_KEY])) ? res[BACKUPS_KEY] : [];
					var list = [];
					for (var di = 0; di < rawD.length; di++) {
						if (rawD[di] && rawD[di].id && rawD[di].id !== delId) list.push(stripBackupMeta(rawD[di]));
					}
					var o = {};
					o[BACKUPS_KEY] = list;
					try {
						chrome.storage.local.set(o, function () {
							if (delId) {
								try { chrome.storage.local.remove(BACKUP_PAYLOAD_PREFIX + delId, function () { void (chrome.runtime && chrome.runtime.lastError); }); } catch (eRm2) {}
							}
							if (dReqId) pushToPage('backups_loaded', { reqId: dReqId, list: list });
						});
					} catch (eDelSet) {
						if (dReqId) pushToPage('backups_loaded', { reqId: dReqId, list: list, error: classifyBridgeErr(eDelSet) });
					}
				});
			} catch (eDel) {
				if (dReqId) pushToPage('backups_loaded', { reqId: dReqId, list: [], error: classifyBridgeErr(eDel) });
			}
		}
	});

	if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
		chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
			if (!msg) return;
			if (msg.type === 'query_cube_battery') {
				var reqId = ++batQuerySeq;
				var done = false;
				var finish = function (res) {
					if (done) return;
					done = true;
					delete pendingBatQueries[reqId];
					sendResponse(res || { onCsTimer: true, connected: false, level: null, name: '' });
				};
				pendingBatQueries[reqId] = finish;
				setTimeout(function () { finish(null); }, 1350);
				pushToPage('query_cube_battery', { reqId: reqId });
				return true;
			}
			if (msg.type === 'cube_action' && msg.action) {
				var actReqId = ++batQuerySeq;
				var actDone = false;
				var actFinish = function (res) {
					if (actDone) return;
					actDone = true;
					delete pendingBatQueries[actReqId];
					sendResponse(res || { ok: false, action: msg.action });
				};
				pendingBatQueries[actReqId] = actFinish;
				setTimeout(function () { actFinish(null); }, 800);
				pushToPage('cube_action', { reqId: actReqId, action: msg.action });
				return true;
			}
		});
	}

	// Mark this csTimer tab as active immediately so the toolbar popup works even without a connected SmartCube.
	// Storage read waits for core.js ('request_config' at document_idle) to avoid a redundant full-storage read.
	try {
		if (typeof document !== 'undefined' && document.documentElement && document.documentElement.setAttribute) {
			document.documentElement.setAttribute('data-cstpp-bridge', '1');
		}
	} catch (e) {}
	sendToBg({ type: 'cstimer_tab_ready', data: { onCsTimer: true, connected: false, level: null, name: '' } });
})();
