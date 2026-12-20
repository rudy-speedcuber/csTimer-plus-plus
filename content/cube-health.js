"use strict";

/**
 * csTimer++ — Cube Health / Diagnostics
 *
 * 100% offline. Tracks Bluetooth SmartCube connection history, battery level
 * history, packet/move rates and gyroscope sample health, then renders a
 * native csTimer dialog with Refresh / Reset actions. No network calls.
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var HEALTH_BTN_KEY = 'cstppCubeHealthBtn';
	var MAX_BATTERY_HISTORY = 50;

	function L(en, ru, es, ja) {
		return CSTPP.L ? CSTPP.L(en, ru, es, ja) : en;
	}

	var state = createInitialState();

	function createInitialState() {
		return {
			startTs: Date.now(),
			connected: false,
			connects: 0,
			disconnects: 0,
			lastConnectTs: 0,
			lastDisconnectTs: 0,
			lastEvent: '',
			batteryLevel: null,
			batteryName: '',
			batteryReadings: 0,
			lastBatteryTs: 0,
			batteryHistory: [],
			packets: 0,
			moves: 0,
			lastPacketTs: 0,
			maxPacketGapMs: 0,
			packetGapsOver2s: 0,
			lastHardware: '',
			lastPuzzle: '',
			gyroSamples: 0,
			lastGyroTs: 0,
			gyroMaxGapMs: 0,
			gyroGapsOver500ms: 0,
			gyroIntervals: []
		};
	}

	function cleanCubeName(name) {
		return name ? String(name).replace(/\*+$/, '').trim().slice(0, 64) : '';
	}

	function parseBattery(val) {
		var level = null;
		var name = '';
		if (Array.isArray(val)) {
			if (typeof val[0] === 'number' && isFinite(val[0]) && val[0] > 0 && val[0] <= 100) {
				level = Math.round(val[0]);
			}
			if (val[1]) name = cleanCubeName(val[1]);
		} else if (typeof val === 'number' && isFinite(val) && val > 0 && val <= 100) {
			level = Math.round(val);
		} else if (val && typeof val === 'object' && typeof val.level === 'number' && val.level > 0 && val.level <= 100) {
			level = Math.round(val.level);
			if (val.name) name = cleanCubeName(val.name);
		}
		return { level: level, name: name };
	}

	function markConnected(reason) {
		if (state.connected) return;
		state.connected = true;
		state.connects++;
		state.lastConnectTs = Date.now();
		state.lastEvent = reason || 'connected';
	}

	function markDisconnected(reason) {
		if (state.connected) state.disconnects++;
		state.connected = false;
		state.lastDisconnectTs = Date.now();
		state.lastPacketTs = 0;
		state.lastGyroTs = 0;
		state.lastEvent = reason || 'disconnected';
	}

	function syncConnectionFromCore() {
		if (typeof CSTPP.getCubeBatteryState !== 'function') return;
		try {
			var st = CSTPP.getCubeBatteryState();
			if (st && st.connected) {
				if (st.name) state.batteryName = cleanCubeName(st.name);
				if (typeof st.level === 'number' && st.level > 0 && st.level <= 100) state.batteryLevel = st.level;
				markConnected('core');
			} else if (state.connected) {
				markDisconnected('core');
			}
		} catch (e) {}
	}

	function recordPacket(hardware, puzzle, prevMoves, ts) {
		var now = typeof ts === 'number' && isFinite(ts) ? ts : Date.now();
		markConnected('packet');
		if (state.lastPacketTs > 0) {
			var gap = Math.max(0, now - state.lastPacketTs);
			if (gap > state.maxPacketGapMs) state.maxPacketGapMs = gap;
			if (gap > 2000) state.packetGapsOver2s++;
		}
		state.lastPacketTs = now;
		state.packets++;
		// csTimer passes a rolling move-history array in prevMoves where prevMoves[0] is the single newest move
		if (Array.isArray(prevMoves) && prevMoves.length > 0) {
			state.moves += 1;
		}
		if (hardware) state.lastHardware = cleanCubeName(hardware);
		if (puzzle) state.lastPuzzle = String(puzzle);
	}

	function recordBattery(val, ts) {
		var parsed = parseBattery(val);
		var now = typeof ts === 'number' && isFinite(ts) ? ts : Date.now();
		if (parsed.name) state.batteryName = parsed.name;
		if (parsed.level !== null) {
			state.batteryReadings++;
			state.batteryLevel = parsed.level;
			state.lastBatteryTs = now;
			var hist = state.batteryHistory;
			var last = hist.length ? hist[hist.length - 1] : null;
			if (!last || last.level !== parsed.level || (now - last.ts) >= 30000) {
				hist.push({ ts: now, level: parsed.level, name: state.batteryName || '' });
				if (hist.length > MAX_BATTERY_HISTORY) hist.splice(0, hist.length - MAX_BATTERY_HISTORY);
			}
			markConnected('battery');
		}
	}

	function recordGyro(quat, ts) {
		var now = typeof ts === 'number' && isFinite(ts) ? ts : Date.now();
		state.gyroSamples++;
		if (state.lastGyroTs > 0) {
			var gap = Math.max(0, now - state.lastGyroTs);
			if (gap > state.gyroMaxGapMs) state.gyroMaxGapMs = gap;
			if (gap > 500) state.gyroGapsOver500ms++;
			if (gap > 0 && gap < 5000) {
				state.gyroIntervals.push(gap);
				if (state.gyroIntervals.length > 40) state.gyroIntervals.shift();
			}
		}
		state.lastGyroTs = now;
	}

	function recordDisconnect() {
		markDisconnected('event');
	}

	function resetMetrics() {
		var start = Date.now();
		state = createInitialState();
		state.startTs = start;
	}

	function getGyroHz() {
		var arr = state.gyroIntervals;
		if (!arr.length) return 0;
		var sum = 0;
		for (var i = 0; i < arr.length; i++) sum += arr[i];
		var avg = sum / arr.length;
		return avg > 0 ? 1000 / avg : 0;
	}

	function getBatteryMinMax() {
		var min = null;
		var max = null;
		for (var i = 0; i < state.batteryHistory.length; i++) {
			var lv = state.batteryHistory[i].level;
			if (min === null || lv < min) min = lv;
			if (max === null || lv > max) max = lv;
		}
		return { min: min, max: max };
	}

	function getEnvironment() {
		var ua = '';
		var dpr = 1;
		var screenW = 0;
		var screenH = 0;
		var winW = 0;
		var winH = 0;
		var touch = false;
		try { ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? String(navigator.userAgent) : ''; } catch (e) {}
		try { dpr = (typeof window !== 'undefined' && window.devicePixelRatio) ? Number(window.devicePixelRatio) : 1; } catch (e) {}
		try {
			if (typeof screen !== 'undefined' && screen) {
				screenW = screen.width || 0;
				screenH = screen.height || 0;
			}
		} catch (e) {}
		try {
			if (typeof window !== 'undefined') {
				winW = window.innerWidth || 0;
				winH = window.innerHeight || 0;
			}
		} catch (e) {}
		try { touch = (typeof window !== 'undefined' && ('ontouchstart' in window)) || false; } catch (e) {}
		return { ua: ua, dpr: dpr, screenW: screenW, screenH: screenH, winW: winW, winH: winH, touch: touch };
	}

	function readKernelProp(key, def) {
		try {
			if (typeof kernel !== 'undefined' && kernel.getProp) return kernel.getProp(key, def);
		} catch (e) {}
		return def;
	}

	function getSnapshot() {
		syncConnectionFromCore();
		var now = Date.now();
		var uptimeMs = Math.max(0, now - state.startTs);
		var bm = getBatteryMinMax();
		return {
			now: now,
			uptimeMs: uptimeMs,
			connected: state.connected,
			connects: state.connects,
			disconnects: state.disconnects,
			lastConnectTs: state.lastConnectTs,
			lastDisconnectTs: state.lastDisconnectTs,
			lastEvent: state.lastEvent,
			deviceName: state.batteryName || '',
			batteryLevel: state.batteryLevel,
			batteryReadings: state.batteryReadings,
			lastBatteryTs: state.lastBatteryTs,
			batteryMin: bm.min,
			batteryMax: bm.max,
			batteryHistory: state.batteryHistory.slice(),
			packets: state.packets,
			moves: state.moves,
			packetRate: uptimeMs > 0 ? state.packets / (uptimeMs / 1000) : 0,
			lastPacketAgeMs: state.lastPacketTs > 0 ? Math.max(0, now - state.lastPacketTs) : -1,
			maxPacketGapMs: state.maxPacketGapMs,
			packetGapsOver2s: state.packetGapsOver2s,
			lastHardware: state.lastHardware,
			lastPuzzle: state.lastPuzzle,
			gyroSamples: state.gyroSamples,
			gyroHz: getGyroHz(),
			gyroMaxGapMs: state.gyroMaxGapMs,
			gyroGapsOver500ms: state.gyroGapsOver500ms,
			lastGyroAgeMs: state.lastGyroTs > 0 ? Math.max(0, now - state.lastGyroTs) : -1,
			gyroMode: String(readKernelProp('giiGyroMode', 'on')),
			gyroDriftComp: !!readKernelProp('giiGyroDriftComp', true),
			stackmatSim: String(readKernelProp('giiStackmatSim', 'never')),
			version: CSTPP.version || '',
			locale: CSTPP.getLocale ? CSTPP.getLocale() : 'en',
			env: getEnvironment()
		};
	}

	function fmtDur(ms) {
		if (ms < 0) return '—';
		if (ms < 1000) return Math.round(ms) + ' ms';
		if (ms < 60000) return (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + ' s';
		var m = Math.floor(ms / 60000);
		var s = Math.round((ms % 60000) / 1000);
		return m + 'm ' + s + 's';
	}

	function formatReport(snap) {
		var s = snap || getSnapshot();
		var lines = [];
		lines.push('csTimer++ v' + s.version + ' — ' + L('Cube Health', 'Диагностика куба', 'Salud del cubo', 'キューブ診断'));
		lines.push(L('Uptime: ', 'Время работы: ', 'Tiempo activo: ', '稼働時間: ') + fmtDur(s.uptimeMs));
		lines.push(L('Connection: ', 'Подключение: ', 'Conexión: ', '接続: ') +
			(s.connected ? L('connected', 'подключён', 'conectado', '接続中') : L('disconnected', 'отключён', 'desconectado', '未接続')) +
			(s.deviceName ? ' (' + s.deviceName + ')' : '') +
			' · ' + L('connects', 'подключений', 'conexiones', '接続回数') + ': ' + s.connects +
			' · ' + L('disconnects', 'отключений', 'desconexiones', '切断回数') + ': ' + s.disconnects);
		lines.push(L('Battery: ', 'Батарея: ', 'Batería: ', 'バッテリー: ') +
			(s.batteryLevel !== null ? s.batteryLevel + '%' : '—') +
			' · ' + L('readings', 'измерений', 'lecturas', '読取') + ': ' + s.batteryReadings +
			(s.batteryMin !== null ? ' · min ' + s.batteryMin + '% / max ' + s.batteryMax + '%' : ''));
		lines.push(L('Packets: ', 'Пакеты: ', 'Paquetes: ', 'パケット: ') + s.packets +
			' · ' + L('moves', 'ходов', 'giros', '手数') + ': ' + s.moves +
			' · ' + L('rate', 'скорость', 'tasa', 'レート') + ': ' + s.packetRate.toFixed(2) + '/s' +
			' · ' + L('max gap', 'макс. пауза', 'pausa máx.', '最大間隔') + ': ' + fmtDur(s.maxPacketGapMs) +
			' · >2s: ' + s.packetGapsOver2s);
		lines.push(L('Gyroscope: ', 'Гироскоп: ', 'Giroscopio: ', 'ジャイロ: ') + s.gyroSamples +
			' · ' + s.gyroHz.toFixed(1) + ' Hz' +
			' · ' + L('max gap', 'макс. пауза', 'pausa máx.', '最大間隔') + ': ' + fmtDur(s.gyroMaxGapMs) +
			' · >500ms: ' + s.gyroGapsOver500ms);
		lines.push(L('Settings: ', 'Настройки: ', 'Ajustes: ', '設定: ') +
			'gyro=' + s.gyroMode + ', driftComp=' + (s.gyroDriftComp ? 'on' : 'off') + ', stackmatSim=' + s.stackmatSim);
		lines.push(L('Hardware: ', 'Железо: ', 'Hardware: ', 'ハードウェア: ') +
			(s.lastHardware || '—') + (s.lastPuzzle ? ' / ' + s.lastPuzzle : '') +
			' · locale=' + s.locale);
		var e = s.env;
		lines.push('Browser: ' + (e.ua || '—'));
		lines.push('Screen: ' + e.screenW + 'x' + e.screenH + ' · viewport ' + e.winW + 'x' + e.winH +
			' · DPR ' + e.dpr + ' · touch=' + (e.touch ? 'yes' : 'no'));
		return lines.join('\n');
	}

	function openHealthDialog() {
		if (typeof document === 'undefined' || !document.createElement) return;
		refreshConnection();
		var box = document.createElement('div');
		box.className = 'cstpp-health-dlg';

		var topBar = document.createElement('div');
		topBar.className = 'cstpp-health-bar';
		var btnRefresh = document.createElement('button');
		btnRefresh.type = 'button';
		btnRefresh.textContent = L('Refresh', 'Обновить', 'Actualizar', '更新');
		topBar.appendChild(btnRefresh);
		var btnReset = document.createElement('button');
		btnReset.type = 'button';
		btnReset.textContent = L('Reset metrics', 'Сбросить метрики', 'Restablecer métricas', '計測をリセット');
		topBar.appendChild(btnReset);
		box.appendChild(topBar);

		var body = document.createElement('div');
		body.className = 'cstpp-health-body';
		box.appendChild(body);

		function addSection(title) {
			var sec = document.createElement('div');
			sec.className = 'cstpp-health-section';
			var h = document.createElement('div');
			h.className = 'cstpp-health-title';
			h.textContent = title;
			sec.appendChild(h);
			body.appendChild(sec);
			return sec;
		}

		function addRow(parent, label, value, tone) {
			var row = document.createElement('div');
			row.className = 'cstpp-health-row' + (tone ? ' is-' + tone : '');
			var lb = document.createElement('span');
			lb.className = 'cstpp-health-label';
			lb.textContent = label;
			var val = document.createElement('span');
			val.className = 'cstpp-health-val';
			val.textContent = String(value);
			row.appendChild(lb);
			row.appendChild(val);
			parent.appendChild(row);
		}

		function render() {
			body.innerHTML = '';
			if (body.children && body.children.length) body.children.length = 0;
			var s = getSnapshot();
			var env = s.env;

			var secConn = addSection(L('Connection & Battery', 'Подключение и батарея', 'Conexión y batería', '接続とバッテリー'));
			addRow(secConn, L('Status', 'Статус', 'Estado', '状態'),
				s.connected ? L('Connected', 'Подключён', 'Conectado', '接続中') : L('Disconnected', 'Отключён', 'Desconectado', '未接続'),
				s.connected ? 'good' : 'warn');
			addRow(secConn, L('Device', 'Устройство', 'Dispositivo', 'デバイス'), s.deviceName || '—');
			addRow(secConn, L('Connections / disconnects', 'Подключений / отключений', 'Conexiones / desconexiones', '接続 / 切断'), s.connects + ' / ' + s.disconnects);
			addRow(secConn, L('Last event', 'Последнее событие', 'Último evento', '最後のイベント'), s.lastEvent || '—');
			addRow(secConn, L('Battery', 'Батарея', 'Batería', 'バッテリー'),
				s.batteryLevel !== null ? s.batteryLevel + '%' : '—',
				s.batteryLevel !== null && s.batteryLevel <= 15 ? 'warn' : '');
			addRow(secConn, L('Battery range', 'Диапазон батареи', 'Rango de batería', 'バッテリー範囲'),
				s.batteryMin !== null ? (s.batteryMin + '% – ' + s.batteryMax + '%') : '—');
			addRow(secConn, L('Battery readings', 'Измерений батареи', 'Lecturas de batería', 'バッテリー読取'), s.batteryReadings);
			if (s.batteryHistory.length) {
				var recent = s.batteryHistory.slice(-6).map(function (h) {
					return h.level + '%';
				}).join(' → ');
				addRow(secConn, L('Battery trend', 'Динамика батареи', 'Tendencia de batería', 'バッテリー推移'), recent);
			}

			var secPkt = addSection(L('SmartCube Packets', 'Пакеты SmartCube', 'Paquetes SmartCube', 'SmartCube パケット'));
			addRow(secPkt, L('Packets / moves', 'Пакетов / ходов', 'Paquetes / giros', 'パケット / 手数'), s.packets + ' / ' + s.moves);
			addRow(secPkt, L('Packet rate', 'Скорость пакетов', 'Tasa de paquetes', 'パケットレート'), s.packetRate.toFixed(2) + ' /s');
			addRow(secPkt, L('Max packet gap', 'Макс. пауза пакетов', 'Pausa máx. de paquetes', 'パケット最大間隔'), fmtDur(s.maxPacketGapMs));
			addRow(secPkt, L('Gaps > 2 s', 'Паузы > 2 с', 'Pausas > 2 s', '2秒超の間隔'), s.packetGapsOver2s,
				s.packetGapsOver2s > 0 ? 'warn' : '');
			addRow(secPkt, L('Hardware / puzzle', 'Железо / головоломка', 'Hardware / puzzle', 'ハードウェア / パズル'),
				(s.lastHardware || '—') + (s.lastPuzzle ? ' / ' + s.lastPuzzle : ''));

			var secGyro = addSection(L('Gyroscope', 'Гироскоп', 'Giroscopio', 'ジャイロスコープ'));
			addRow(secGyro, L('Samples', 'Сэмплов', 'Muestras', 'サンプル'), s.gyroSamples);
			addRow(secGyro, L('Sample rate', 'Частота', 'Frecuencia', 'サンプルレート'), s.gyroHz.toFixed(1) + ' Hz',
				s.gyroSamples > 10 && s.gyroHz < 20 ? 'warn' : '');
			addRow(secGyro, L('Max gyro gap', 'Макс. пауза гироскопа', 'Pausa máx. del giroscopio', 'ジャイロ最大間隔'), fmtDur(s.gyroMaxGapMs));
			addRow(secGyro, L('Gaps > 500 ms', 'Паузы > 500 мс', 'Pausas > 500 ms', '500ms超の間隔'), s.gyroGapsOver500ms,
				s.gyroGapsOver500ms > 0 ? 'warn' : '');
			addRow(secGyro, L('Mode / drift comp', 'Режим / компенсация дрейфа', 'Modo / compensación de deriva', 'モード / ドリフト補正'),
				s.gyroMode + ' / ' + (s.gyroDriftComp ? 'on' : 'off'));

			var secEnv = addSection(L('Environment', 'Окружение', 'Entorno', '環境'));
			addRow(secEnv, L('Extension version', 'Версия расширения', 'Versión de la extensión', '拡張機能バージョン'), 'v' + s.version);
			addRow(secEnv, L('Uptime', 'Время работы', 'Tiempo activo', '稼働時間'), fmtDur(s.uptimeMs));
			addRow(secEnv, L('Locale', 'Язык', 'Idioma', 'ロケール'), s.locale);
			addRow(secEnv, L('Screen', 'Экран', 'Pantalla', '画面'), env.screenW + '×' + env.screenH + ' · ' + env.winW + '×' + env.winH + ' · DPR ' + env.dpr);
			addRow(secEnv, L('Touch', 'Сенсор', 'Táctil', 'タッチ'), env.touch ? 'yes' : 'no');
			addRow(secEnv, 'User-Agent', env.ua || '—');
		}

		btnRefresh.addEventListener('click', function () { render(); });
		btnReset.addEventListener('click', function () {
			resetMetrics();
			render();
		});
		render();

		if (typeof kernel !== 'undefined' && typeof kernel.showDialog === 'function') {
			var $c = (typeof $ === 'function') ? $(box) : box;
			kernel.showDialog([$c, $.noop, undefined, $.noop], 'cstpp_cube_health', L('Cube Health / Diagnostics', 'Диагностика куба', 'Salud del cubo / Diagnóstico', 'キューブ診断'));
		}
	}

	function refreshConnection() {
		syncConnectionFromCore();
	}

	function injectHealthOptionRow() {
		var optTable = document.querySelector && document.querySelector('table.opttable');
		if (!optTable) return;
		if (optTable.querySelector && optTable.querySelector('.cstpp-health-opt-row')) return;
		if (!optTable.querySelectorAll) return;
		var controls = optTable.querySelectorAll('[name^="vrc"], [name^="gii"]');
		var anchorRow = null;
		for (var i = controls.length - 1; i >= 0; i--) {
			var tr = controls[i].closest ? controls[i].closest('tr') : null;
			if (tr && tr.parentNode) { anchorRow = tr; break; }
		}
		if (!anchorRow) return;

		var newTr = document.createElement('tr');
		newTr.className = 'cstpp-health-opt-row';
		var tdMain = document.createElement('td');
		tdMain.colSpan = 2;
		tdMain.appendChild(document.createTextNode(L('Cube health: ', 'Диагностика куба: ', 'Salud del cubo: ', 'キューブ診断: ')));

		var btn = document.createElement('input');
		btn.type = 'button';
		btn.className = 'cstpp-health-opt-btn';
		btn.value = L('Open diagnostics…', 'Открыть диагностику…', 'Abrir diagnóstico…', '診断を開く…');
		btn.addEventListener('click', function (e) {
			if (e && e.preventDefault) e.preventDefault();
			if (e && e.stopPropagation) e.stopPropagation();
			openHealthDialog();
		});
		tdMain.appendChild(btn);

		var helpSpan = document.createElement('span');
		helpSpan.className = 'click opthelp';
		helpSpan.setAttribute('data', HEALTH_BTN_KEY);
		helpSpan.textContent = ' [?] ';
		helpSpan.addEventListener('click', function (e) {
			if (e && e.preventDefault) e.preventDefault();
			if (e && e.stopPropagation) e.stopPropagation();
			if (helpSpan.textContent.trim() === '[?]') {
				var reg = CSTPP.getOptionHelpRegistry && CSTPP.getOptionHelpRegistry()['cstppCubeHealthBtn'];
				if (reg) helpSpan.innerHTML = '<br> [?] ' + reg.text;
			} else {
				helpSpan.textContent = ' [?] ';
			}
		});
		tdMain.appendChild(helpSpan);

		var tdSr = document.createElement('td');
		tdSr.className = 'sr';
		newTr.appendChild(tdMain);
		newTr.appendChild(tdSr);
		if (anchorRow.nextSibling) anchorRow.parentNode.insertBefore(newTr, anchorRow.nextSibling);
		else anchorRow.parentNode.appendChild(newTr);
	}

	function installCubeHealth() {
		if (CSTPP._cubeHealthInstalled) return;
		CSTPP._cubeHealthInstalled = true;

		if (typeof giikerutil !== 'undefined' && typeof giikerutil.updateBattery === 'function' && !giikerutil._cstppHealthWrapped) {
			var origUpdBat = giikerutil.updateBattery;
			giikerutil._cstppHealthWrapped = true;
			giikerutil.updateBattery = function (val) {
				try { recordBattery(val); } catch (e) {}
				return origUpdBat.apply(this, arguments);
			};
		}
		if (typeof GiikerCube !== 'undefined' && typeof GiikerCube.callback === 'function' && !GiikerCube._cstppHealthWrapped) {
			var origCb = GiikerCube.callback;
			GiikerCube._cstppHealthWrapped = true;
			GiikerCube.callback = function (facelet, prevMoves, lastTs, hardware, puzzle) {
				try { recordPacket(hardware, puzzle, prevMoves); } catch (e) {}
				return origCb.apply(this, arguments);
			};
		}
		if (typeof GiikerCube !== 'undefined' && typeof GiikerCube.stop === 'function' && !GiikerCube._cstppHealthStopWrapped) {
			var origStop = GiikerCube.stop;
			GiikerCube._cstppHealthStopWrapped = true;
			GiikerCube.stop = function () {
				try { recordDisconnect(); } catch (e) {}
				return origStop.apply(this, arguments);
			};
		}
		if (typeof GiikerCube !== 'undefined' && typeof GiikerCube.onDisconnect === 'function' && !GiikerCube._cstppHealthOnDiscWrapped) {
			var origOnDisc = GiikerCube.onDisconnect;
			GiikerCube._cstppHealthOnDiscWrapped = true;
			GiikerCube.onDisconnect = function () {
				try { recordDisconnect(); } catch (e) {}
				return origOnDisc.apply(this, arguments);
			};
		}
		if (CSTPP.on) {
			CSTPP.on('gyro', function () {
				try { recordGyro(); } catch (e) {}
			});
			CSTPP.on('deviceDisconnected', function () {
				try { recordDisconnect(); } catch (e) {}
			});
		}

		if (CSTPP.registerOptionHelp) {
			CSTPP.registerOptionHelp(
				HEALTH_BTN_KEY,
				L('Cube Health / Diagnostics', 'Диагностика куба', 'Salud del cubo / Diagnóstico', 'キューブ診断'),
				L(
					'Opens an offline diagnostics panel: battery history, SmartCube connection/packet statistics, gyroscope sample rate and browser environment.',
					'Открывает офлайн-панель диагностики: история батареи, статистика подключений и пакетов SmartCube, частота гироскопа и окружение браузера.',
					'Abre un panel de diagnóstico sin conexión: historial de batería, estadísticas de conexión/paquetes del SmartCube, frecuencia del giroscopio y entorno del navegador.',
					'オフライン診断パネルを開きます：バッテリー履歴、SmartCubeの接続・パケット統計、ジャイロのサンプルレート、ブラウザ環境を表示します。'
				)
			);
		}
		if (typeof kernel !== 'undefined' && typeof kernel.regListener === 'function') {
			kernel.regListener('cstppCubeHealthDlg', 'dialog', function (sig, val) {
				if (val === 'option') {
					injectHealthOptionRow();
					setTimeout(injectHealthOptionRow, 0);
				}
			});
		}
	}

	CSTPP.cubeHealth = {
		getSnapshot: getSnapshot,
		reset: resetMetrics,
		openDialog: openHealthDialog,
		formatReport: formatReport,
		recordPacket: recordPacket,
		recordBattery: recordBattery,
		recordGyro: recordGyro,
		recordDisconnect: recordDisconnect,
		injectOptionRow: injectHealthOptionRow,
		formatDuration: fmtDur
	};

	CSTPP.onReady(installCubeHealth);
})();
