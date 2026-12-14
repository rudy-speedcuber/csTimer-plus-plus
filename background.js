"use strict";

/**
 * csTimer++ MV3 Service Worker
 *
 * Enables the csTimer-themed toolbar popup on open csTimer tabs (both with and
 * without a connected SmartCube), and disables/hides it on all non-csTimer tabs.
 */
(function () {
	var POPUP_PATH = 'popup/battery.html';
	var SESSION_PREFIX = 'cstpp_tab_';
	var memState = {};

	function sessionKey(tabId) {
		return SESSION_PREFIX + tabId;
	}

	function disableDefaultAction() {
		try {
			if (chrome.action && chrome.action.setPopup) {
				chrome.action.setPopup({ popup: '' }, function () { void chrome.runtime.lastError; });
			}
			if (chrome.action && chrome.action.disable) {
				chrome.action.disable(undefined, function () { void chrome.runtime.lastError; });
			}
		} catch (e) {}
	}

	function saveTabState(tabId, state) {
		if (state && state.onCsTimer) {
			memState[tabId] = state;
			if (chrome.storage && chrome.storage.session) {
				var obj = {};
				obj[sessionKey(tabId)] = state;
				try { chrome.storage.session.set(obj); } catch (e) {}
			}
		} else {
			delete memState[tabId];
			if (chrome.storage && chrome.storage.session) {
				try { chrome.storage.session.remove(sessionKey(tabId)); } catch (e) {}
			}
		}
	}

	function loadTabState(tabId, cb) {
		if (memState[tabId]) {
			cb(memState[tabId]);
			return;
		}
		if (chrome.storage && chrome.storage.session) {
			var k = sessionKey(tabId);
			try {
				chrome.storage.session.get(k, function (res) {
					void chrome.runtime.lastError;
					var st = (res && res[k]) || null;
					if (st && st.onCsTimer) memState[tabId] = st;
					cb(st);
				});
				return;
			} catch (e) {}
		}
		cb(null);
	}

	function applyTabActionState(tabId, state) {
		if (typeof tabId !== 'number' || tabId < 0) return;
		var onCsTimer = !!(state && state.onCsTimer);
		var connected = onCsTimer && !!state.connected;
		var normalized = onCsTimer ? {
			onCsTimer: true,
			connected: connected,
			level: connected ? state.level : null,
			name: connected ? (state.name || '') : '',
			isRu: !!state.isRu,
			locale: state.locale || (memState[tabId] && memState[tabId].locale) || (state.isRu ? 'ru' : 'en'),
			version: state.version || '',
			theme: state.theme || (memState[tabId] && memState[tabId].theme) || null
		} : null;
		saveTabState(tabId, normalized);

		try {
			if (chrome.action) {
				if (onCsTimer && chrome.action.enable) {
					chrome.action.enable(tabId, function () { void chrome.runtime.lastError; });
				} else if (!onCsTimer && chrome.action.disable) {
					chrome.action.disable(tabId, function () { void chrome.runtime.lastError; });
				}
				chrome.action.setPopup({ tabId: tabId, popup: onCsTimer ? POPUP_PATH : '' }, function () {
					void chrome.runtime.lastError;
				});
			}
		} catch (e) {}

		var title = 'csTimer++';
		if (connected) {
			var nm = state.name || 'SmartCube';
			title = (typeof state.level === 'number' && state.level > 0)
				? (nm + ' — ' + state.level + '%')
				: nm;
		}
		try {
			if (chrome.action && chrome.action.setTitle) {
				chrome.action.setTitle({ tabId: tabId, title: title }, function () {
					void chrome.runtime.lastError;
				});
			}
		} catch (e) {}
	}

	disableDefaultAction();
	if (chrome.runtime && chrome.runtime.onInstalled) {
		chrome.runtime.onInstalled.addListener(disableDefaultAction);
	}
	if (chrome.runtime && chrome.runtime.onStartup) {
		chrome.runtime.onStartup.addListener(disableDefaultAction);
	}

	chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
		if (!msg || typeof msg !== 'object') return;

		if ((msg.type === 'cube_battery_state' || msg.type === 'cstimer_tab_ready') &&
			sender && sender.tab && typeof sender.tab.id === 'number') {
			var incoming = Object.assign({}, msg.data || {});
			if (incoming.onCsTimer === undefined) incoming.onCsTimer = true;
			applyTabActionState(sender.tab.id, incoming);
			return;
		}

		if (msg.type === 'get_active_battery') {
			chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
				void chrome.runtime.lastError;
				var tab = tabs && tabs[0];
				if (!tab || typeof tab.id !== 'number') {
					sendResponse({ onCsTimer: false, connected: false, level: null, name: '' });
					return;
				}
				var tabId = tab.id;
				function withTab(st) {
					var onCs = !!(st && st.onCsTimer);
					var conn = onCs && !!st.connected;
					return {
						tabId: tabId,
						onCsTimer: onCs,
						connected: conn,
						level: conn ? st.level : null,
						name: conn ? (st.name || '') : '',
						isRu: !!(st && st.isRu),
						locale: (st && st.locale) || (st && st.isRu ? 'ru' : 'en'),
						version: (st && st.version) || '',
						theme: (st && st.theme) || null
					};
				}
				loadTabState(tabId, function (cached) {
					try {
						chrome.tabs.sendMessage(tabId, { type: 'query_cube_battery' }, function (live) {
							if (chrome.runtime.lastError || !live) {
								if (!cached || !cached.onCsTimer) {
									applyTabActionState(tabId, { onCsTimer: false, connected: false });
									sendResponse(withTab(null));
									return;
								}
								sendResponse(withTab(cached));
								return;
							}
							var liveState = Object.assign({ onCsTimer: true }, live);
							applyTabActionState(tabId, liveState);
							sendResponse(withTab(liveState));
						});
					} catch (e) {
						sendResponse(withTab(cached));
					}
				});
			});
			return true;
		}

		if (msg.type === 'cube_action' && msg.action) {
			chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
				void chrome.runtime.lastError;
				var tab = tabs && tabs[0];
				if (!tab || typeof tab.id !== 'number') {
					sendResponse({ ok: false, action: msg.action });
					return;
				}
				try {
					chrome.tabs.sendMessage(tab.id, { type: 'cube_action', action: msg.action }, function (res) {
						if (chrome.runtime.lastError || !res) {
							sendResponse({ ok: false, action: msg.action });
							return;
						}
						sendResponse(res);
					});
				} catch (e) {
					sendResponse({ ok: false, action: msg.action });
				}
			});
			return true;
		}
	});

	if (chrome.tabs && chrome.tabs.onRemoved) {
		chrome.tabs.onRemoved.addListener(function (tabId) {
			saveTabState(tabId, null);
		});
	}

	if (chrome.tabs && chrome.tabs.onUpdated) {
		chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
			if (changeInfo && changeInfo.status === 'loading') {
				applyTabActionState(tabId, { onCsTimer: false, connected: false });
			}
		});
	}
})();
