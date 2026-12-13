"use strict";

(function () {
	var verEl = document.getElementById('ext-ver');
	var dotEl = document.getElementById('status-dot');
	var nameEl = document.getElementById('cube-name');
	var batRowEl = document.getElementById('bat-row');
	var fillEl = document.getElementById('bat-fill');
	var pctEl = document.getElementById('bat-pct');
	var subEl = document.getElementById('bat-sub');
	var actionsConnEl = document.getElementById('actions-connected');
	var actionsIdleEl = document.getElementById('actions-idle');
	var btnGyro = document.getElementById('btn-reset-gyro');
	var btnState = document.getElementById('btn-reset-state');
	var btnConnect = document.getElementById('btn-connect');
	var btnOptions = document.getElementById('btn-options');

	var activeTabId = null;
	var retryTimer = null;
	var isRuMode = false;

	function applyTheme(theme) {
		if (!theme || typeof theme !== 'object') return;
		var rootStyle = document.documentElement && document.documentElement.style;
		if (!rootStyle) return;
		if (theme.bg) rootStyle.setProperty('--bg', theme.bg);
		if (theme.board) rootStyle.setProperty('--board', theme.board);
		if (theme.fg) rootStyle.setProperty('--fg', theme.fg);
		if (theme.muted) rootStyle.setProperty('--muted', theme.muted);
		if (theme.border) rootStyle.setProperty('--border', theme.border);
		if (theme.button) rootStyle.setProperty('--btn-bg', theme.button);
		if (theme.buttonText) rootStyle.setProperty('--btn-fg', theme.buttonText);
		if (theme.logoFg) rootStyle.setProperty('--logo-fg', theme.logoFg);
		if (theme.logoBg) rootStyle.setProperty('--logo-bg', theme.logoBg);
		if (theme.fontFamily) rootStyle.setProperty('--font', theme.fontFamily);
		if (document.body && document.body.classList) {
			if (theme.flatUi) document.body.classList.add('flat');
			else document.body.classList.remove('flat');
		}
	}

	function syncButtonLabels() {
		if (btnGyro && !btnGyro.classList.contains('done')) {
			btnGyro.textContent = isRuMode ? 'Сброс гиро' : 'Reset Gyro';
		}
		if (btnState && !btnState.classList.contains('done')) {
			btnState.textContent = isRuMode ? 'Сброс стейта' : 'Reset State';
		}
		if (btnConnect && !btnConnect.classList.contains('done')) {
			btnConnect.textContent = isRuMode ? 'Подключить куб' : 'Connect Cube';
		}
		if (btnOptions && !btnOptions.classList.contains('done')) {
			btnOptions.textContent = isRuMode ? 'Настройки' : 'Options';
		}
	}

	function render(state) {
		if (!state || state.onCsTimer === false) {
			if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
			window.close();
			return;
		}
		isRuMode = !!state.isRu;
		if (state.theme) applyTheme(state.theme);
		if (verEl && state.version) verEl.textContent = 'v' + state.version;
		syncButtonLabels();

		if (!state.connected) {
			if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
			if (dotEl) dotEl.classList.add('off');
			if (batRowEl) batRowEl.classList.add('hidden');
			if (actionsConnEl) actionsConnEl.classList.add('hidden');
			if (actionsIdleEl) actionsIdleEl.classList.remove('hidden');
			nameEl.textContent = isRuMode ? 'Смарткуб не подключён' : 'SmartCube not connected';
			subEl.textContent = isRuMode
				? 'Подключите Bluetooth-куб или откройте настройки csTimer.'
				: 'Connect a Bluetooth SmartCube or open csTimer Options.';
			return;
		}

		if (dotEl) dotEl.classList.remove('off');
		if (batRowEl) batRowEl.classList.remove('hidden');
		if (actionsConnEl) actionsConnEl.classList.remove('hidden');
		if (actionsIdleEl) actionsIdleEl.classList.add('hidden');
		nameEl.textContent = state.name || (isRuMode ? 'Умный кубик' : 'SmartCube');

		if (typeof state.level === 'number' && isFinite(state.level) && state.level > 0) {
			if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
			var pct = Math.max(1, Math.min(100, Math.round(state.level)));
			pctEl.textContent = pct + '%';
			fillEl.style.width = pct + '%';
			fillEl.style.backgroundColor = pct < 20 ? 'var(--low)' : (pct < 40 ? 'var(--mid)' : 'var(--ok)');
			subEl.textContent = pct < 20
				? (isRuMode ? 'Низкий заряд — пора зарядить' : 'Low battery — charge soon')
				: (isRuMode ? 'Заряд умного кубика' : 'SmartCube battery');
		} else {
			pctEl.textContent = '…';
			fillEl.style.width = '0%';
			subEl.textContent = isRuMode ? 'Чтение заряда…' : 'Reading battery…';
		}
	}

	function triggerAction(btn, actionName, closeAfter) {
		if (!btn || typeof chrome === 'undefined' || !chrome.runtime) return;
		chrome.runtime.sendMessage({ type: 'cube_action', action: actionName }, function (res) {
			void chrome.runtime.lastError;
			if (res && res.ok) {
				if (closeAfter) {
					window.close();
					return;
				}
				btn.classList.add('done');
				btn.textContent = isRuMode ? '✓ Готово' : '✓ Done';
				setTimeout(function () {
					btn.classList.remove('done');
					syncButtonLabels();
				}, 750);
			}
		});
	}

	if (btnGyro) {
		btnGyro.addEventListener('click', function () { triggerAction(btnGyro, 'reset_gyro', false); });
	}
	if (btnState) {
		btnState.addEventListener('click', function () { triggerAction(btnState, 'reset_state', false); });
	}
	if (btnConnect) {
		btnConnect.addEventListener('click', function () { triggerAction(btnConnect, 'connect_cube', true); });
	}
	if (btnOptions) {
		btnOptions.addEventListener('click', function () { triggerAction(btnOptions, 'open_options', true); });
	}

	function fetchBattery(allowRetry) {
		chrome.runtime.sendMessage({ type: 'get_active_battery' }, function (res) {
			if (chrome.runtime.lastError) {
				window.close();
				return;
			}
			if (res && typeof res.tabId === 'number') activeTabId = res.tabId;
			render(res);
			if (allowRetry && res && res.connected && !(typeof res.level === 'number' && res.level > 0)) {
				retryTimer = setTimeout(function () {
					retryTimer = null;
					fetchBattery(false);
				}, 1000);
			}
		});
	}

	if (typeof chrome !== 'undefined' && chrome.runtime) {
		fetchBattery(true);

		if (chrome.runtime.onMessage) {
			chrome.runtime.onMessage.addListener(function (msg, sender) {
				if (msg && msg.type === 'cube_battery_state' && msg.data) {
					if (sender && sender.tab && (activeTabId === null || sender.tab.id !== activeTabId)) return;
					render(msg.data);
				}
			});
		}
	}
})();
