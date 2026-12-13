"use strict";

/**
 * csTimer++ — Virtual Cube & qCube Keybind Customizer (Native csTimer UI)
 *
 * - Physical KeyboardEvent.code mapping (100% independent of EN/RU keyboard layout)
 * - Adds a native button at the bottom of csTimer's Options -> Virtual & Bluetooth section
 * - Opens csTimer's native kernel.showDialog inheriting the active csTimer theme
 */
(function () {
	var CSTPP = window.__CSTIMER_PP__;
	if (!CSTPP) return;

	var MOVE_TO_CANONICAL = {
		"R":    { keyCode: 73,  code: 'KeyI'      },
		"R'":   { keyCode: 75,  code: 'KeyK'      },
		"U":    { keyCode: 74,  code: 'KeyJ'      },
		"U'":   { keyCode: 70,  code: 'KeyF'      },
		"F":    { keyCode: 72,  code: 'KeyH'      },
		"F'":   { keyCode: 71,  code: 'KeyG'      },
		"L":    { keyCode: 68,  code: 'KeyD'      },
		"L'":   { keyCode: 69,  code: 'KeyE'      },
		"D":    { keyCode: 83,  code: 'KeyS'      },
		"D'":   { keyCode: 76,  code: 'KeyL'      },
		"B":    { keyCode: 87,  code: 'KeyW'      },
		"B'":   { keyCode: 79,  code: 'KeyO'      },
		"Rw":   { keyCode: 85,  code: 'KeyU'      },
		"Rw'":  { keyCode: 77,  code: 'KeyM'      },
		"Lw":   { keyCode: 86,  code: 'KeyV'      },
		"Lw'":  { keyCode: 82,  code: 'KeyR'      },
		"Uw":   { keyCode: 188, code: 'Comma'     },
		"Uw'":  { keyCode: 67,  code: 'KeyC'      },
		"Dw":   { keyCode: 90,  code: 'KeyZ'      },
		"Dw'":  { keyCode: 191, code: 'Slash'     },
		"Fw":   { directMove: [1, 2, 'F', 1]      },
		"Fw'":  { directMove: [1, 2, 'F', -1]     },
		"M":    { keyCode: 53,  code: 'Digit5'    },
		"M'":   { keyCode: 190, code: 'Period'    },
		"E":    { keyCode: 50,  code: 'Digit2'    },
		"E'":   { keyCode: 57,  code: 'Digit9'    },
		"S":    { keyCode: 48,  code: 'Digit0'    },
		"S'":   { keyCode: 49,  code: 'Digit1'    },
		"x":    { keyCode: 89,  code: 'KeyY'      },
		"x'":   { keyCode: 78,  code: 'KeyN'      },
		"y":    { keyCode: 186, code: 'Semicolon' },
		"y'":   { keyCode: 65,  code: 'KeyA'      },
		"z":    { keyCode: 80,  code: 'KeyP'      },
		"z'":   { keyCode: 81,  code: 'KeyQ'      },
		"oSl-": { keyCode: 51,  code: 'Digit3'    },
		"oSl+": { keyCode: 52,  code: 'Digit4'    },
		"oSr+": { keyCode: 55,  code: 'Digit7'    },
		"oSr-": { keyCode: 56,  code: 'Digit8'    }
	};

	var MOVE_LIST = [
		"R", "R'", "U", "U'", "F", "F'", "L", "L'", "D", "D'", "B", "B'",
		"Rw", "Rw'", "Lw", "Lw'", "Uw", "Uw'", "Dw", "Dw'", "Fw", "Fw'",
		"M", "M'", "E", "E'", "S", "S'",
		"x", "x'", "y", "y'", "z", "z'"
	];

	var PRESETS = {
		cstimer: Object.assign({}, CSTPP.DEFAULT_VCUBE_BINDINGS),
		jperm: {
			KeyI: "R", KeyK: "R'", KeyJ: "U", KeyF: "U'",
			KeyH: "F", KeyG: "F'", KeyD: "L", KeyE: "L'",
			KeyS: "D", KeyL: "D'", KeyW: "B", KeyO: "B'",
			KeyU: "Rw", KeyM: "Rw'", KeyV: "Lw", KeyR: "Lw'",
			Comma: "Uw", KeyC: "Uw'", KeyZ: "Dw", Slash: "Dw'",
			Digit5: "M", Digit6: "M", KeyX: "M'", Period: "M'",
			Digit2: "E", Digit9: "E'", BracketRight: "S", BracketLeft: "S'",
			KeyT: "x", KeyY: "x", KeyB: "x'", KeyN: "x'",
			Semicolon: "y", KeyA: "y'", KeyP: "z", KeyQ: "z'"
		},
		compact: {
			KeyI: "R", KeyK: "R'", KeyJ: "U", KeyF: "U'",
			KeyH: "F", KeyG: "F'", KeyD: "L", KeyE: "L'",
			KeyS: "D", KeyL: "D'", KeyW: "B", KeyO: "B'",
			KeyU: "Rw", KeyM: "Rw'", KeyV: "Lw", KeyR: "Lw'",
			Comma: "Uw", KeyC: "Uw'", KeyZ: "Dw", Slash: "Dw'",
			KeyB: "M", KeyX: "M'", Period: "M'",
			Quote: "y", Semicolon: "y", KeyA: "y'",
			KeyT: "x", KeyY: "x", KeyN: "x'",
			KeyP: "z", KeyQ: "z'", Digit0: "S", Digit1: "S'", Digit2: "E", Digit9: "E'"
		}
	};

	var KEYBOARD_ROWS = [
		['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'],
		['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight'],
		['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'],
		['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
		['Space']
	];

	var SPECIAL_KEY_LABELS = {
		Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
		BracketLeft: '[', BracketRight: ']', Backslash: '\\',
		Minus: '-', Equal: '=', Backquote: '`', Space: 'Space'
	};

	function L(en, ru, es, ja) {
		return CSTPP.L ? CSTPP.L(en, ru, es, ja) : en;
	}

	function formatKeyCode(code) {
		if (!code) return '?';
		if (code.indexOf('Key') === 0) return code.slice(3);
		if (code.indexOf('Digit') === 0) return code.slice(5);
		return SPECIAL_KEY_LABELS[code] || code;
	}

	function normalizeMove(mv) {
		return CSTPP.normalizeVcubeMoveName ? CSTPP.normalizeVcubeMoveName(mv) : mv;
	}

	function resolveCodeToCanonical(code, bindings) {
		if (!code || !bindings) return null;
		var move = normalizeMove(bindings[code]);
		var canon = move && MOVE_TO_CANONICAL[move];
		if (!canon) return null;
		if (canon.directMove) {
			return { move: move, directMove: canon.directMove.slice() };
		}
		return { move: move, keyCode: canon.keyCode, code: canon.code };
	}

	function installVcubeKeybinds() {
		if (CSTPP._vcubeInstalled || typeof timer === 'undefined' || !timer.virtual || typeof timer.virtual.onkeydown !== 'function') {
			return;
		}
		CSTPP._vcubeInstalled = true;

		var activeVirtualPuzzle = null;
		var activeVirtualPuzzleType = '';

		// Capture active Virtual Cube / qCube puzzle instance so direct moves (Fw / Fw') work cleanly on NxNxN cubes
		if (typeof puzzleFactory !== 'undefined' && typeof puzzleFactory.init === 'function' && !puzzleFactory._cstppVcubeWrapped) {
			puzzleFactory._cstppVcubeWrapped = true;
			var origPfInit = puzzleFactory.init;
			puzzleFactory.init = function (options, moveListener, container, callback) {
				var style = options && options.style;
				var puz = options && options.puzzle ? String(options.puzzle) : '';
				var isVirtual = !!(options && options.allowDragging) ||
					style === 'v' || style === 'vc' || style === 'q' ||
					(typeof kernel !== 'undefined' && kernel.getProp && /^(?:v|vc|q)$/.test(String(kernel.getProp('input', ''))));
				if (isVirtual) {
					var wrappedCb = function (ret, isInit) {
						if (ret && typeof ret.addMoves === 'function') {
							activeVirtualPuzzle = ret;
							activeVirtualPuzzleType = puz;
						}
						return callback ? callback.apply(this, arguments) : undefined;
					};
					return origPfInit.call(this, options, moveListener, container, wrappedCb);
				}
				return origPfInit.apply(this, arguments);
			};
			// If csTimer booted directly into Virtual Cube mode before document_idle, softly re-init while idle to capture puzzleObj
			try {
				var curInp = (typeof kernel !== 'undefined' && kernel.getProp) ? String(kernel.getProp('input', '')) : '';
				var curSt = (timer.status && timer.status()) || -1;
				if (/^(?:v|vc|q)$/.test(curInp) && curSt === -1 &&
					typeof timer.virtual.setEnable === 'function' && typeof timer.virtual.reset === 'function') {
					timer.virtual.setEnable(false);
					timer.virtual.setEnable(true);
					timer.virtual.reset(true);
				}
			} catch (e) {}
		}

		var bypassHelpMap = false;
		if (typeof help !== 'undefined' && typeof help.getMappedCode === 'function') {
			var origGetMapped = help.getMappedCode;
			help.getMappedCode = function (kc) {
				return bypassHelpMap ? kc : origGetMapped.apply(this, arguments);
			};
		}

		var origVirtualKeydown = timer.virtual.onkeydown;

		timer.virtual.onkeydown = function (keyCode, e) {
			var cfg = CSTPP.getConfig().vcube;
			if (!cfg || !cfg.enabled) return origVirtualKeydown.call(this, keyCode, e);

			var st = timer.status ? timer.status() : -1;
			if (!(st === -3 || st === -2 || st >= 1) || keyCode === 27 || keyCode === 28 || (keyCode >= 37 && keyCode <= 40)) {
				return origVirtualKeydown.call(this, keyCode, e);
			}

			var origEv = e && (e.originalEvent || e);
			var physCode = (origEv && origEv.code) || (keyCode === 32 ? 'Space' : '');
			if (!physCode) return origVirtualKeydown.call(this, keyCode, e);

			var resolved = resolveCodeToCanonical(physCode, cfg.bindings);
			// Unbound Space / big-cube layer selectors (3/4/7/8) keep native csTimer behavior
			if (!resolved && (physCode === 'Space' || physCode === 'Digit3' || physCode === 'Digit4' || physCode === 'Digit7' || physCode === 'Digit8')) {
				return origVirtualKeydown.call(this, keyCode, e);
			}
			if (!resolved) return;

			if (resolved.directMove) {
				if (activeVirtualPuzzle && typeof activeVirtualPuzzle.addMoves === 'function' &&
					(!activeVirtualPuzzleType || /^cube/.test(activeVirtualPuzzleType))) {
					activeVirtualPuzzle.addMoves([resolved.directMove.slice()]);
					if (kernel.clrKey) kernel.clrKey();
				}
				return;
			}

			var syntheticEv = {
				originalEvent: { code: resolved.code },
				code: resolved.code,
				which: resolved.keyCode,
				keyCode: resolved.keyCode,
				altKey: false,
				ctrlKey: false
			};

			bypassHelpMap = true;
			try {
				origVirtualKeydown.call(this, resolved.keyCode, syntheticEv);
			} finally {
				bypassHelpMap = false;
			}
			if (kernel.clrKey) kernel.clrKey();
		};

		var editorDiv = document.createElement('div');
		editorDiv.className = 'cstpp-kb-dialog';
		var dialogOpen = false;
		var captureState = null;
		var savePresetMode = false;

		function getSavedPresets() {
			var cfgV = CSTPP.getConfig().vcube;
			return (cfgV && cfgV.savedPresets && typeof cfgV.savedPresets === 'object') ? cfgV.savedPresets : {};
		}

		function saveUserPreset(rawName, customBindings) {
			var cleanName = String(rawName || '').trim().slice(0, 32);
			if (!cleanName) return false;
			var cfgV = CSTPP.getConfig().vcube;
			var nextSaved = Object.assign({}, getSavedPresets());
			var srcB = customBindings || (cfgV && cfgV.bindings) || {};
			nextSaved[cleanName] = Object.assign({}, srcB);
			CSTPP.updateConfig('vcube', {
				preset: 'user:' + cleanName,
				bindings: Object.assign({}, srcB),
				savedPresets: nextSaved
			});
			if (typeof logohint !== 'undefined' && logohint.push) {
				logohint.push(L('Preset saved: ', 'Пресет сохранён: ', 'Ajuste guardado: ', 'プリセット保存: ') + cleanName);
			}
			return true;
		}

		function deleteUserPreset(rawName) {
			var cleanName = String(rawName || '').trim();
			var nextSaved = Object.assign({}, getSavedPresets());
			if (!cleanName || !Object.prototype.hasOwnProperty.call(nextSaved, cleanName)) return false;
			delete nextSaved[cleanName];
			var curPre = CSTPP.getConfig().vcube.preset;
			CSTPP.updateConfig('vcube', {
				preset: curPre === ('user:' + cleanName) ? 'custom' : curPre,
				savedPresets: nextSaved
			});
			if (typeof logohint !== 'undefined' && logohint.push) {
				logohint.push(L('Preset deleted: ', 'Пресет удалён: ', 'Ajuste eliminado: ', 'プリセット削除: ') + cleanName);
			}
			return true;
		}

		document.addEventListener('keydown', function (e) {
			if (!dialogOpen || !captureState) return;
			e.preventDefault();
			e.stopPropagation();
			if (e.stopImmediatePropagation) e.stopImmediatePropagation();

			if (e.code === 'Escape') {
				captureState = null;
				renderEditor();
				return;
			}
			if (e.code === 'Delete' || e.code === 'Backspace') {
				var curB = Object.assign({}, CSTPP.getConfig().vcube.bindings);
				if (captureState.mode === 'key') delete curB[captureState.code];
				else for (var k in curB) if (curB[k] === captureState.move) delete curB[k];
				captureState = null;
				CSTPP.updateConfig('vcube', { preset: 'custom', bindings: curB });
				renderEditor();
				return;
			}
			if (/^(Shift|Control|Alt|Meta)(Left|Right)$/.test(e.code)) return;

			if (captureState.mode === 'move') {
				var nextB = Object.assign({}, CSTPP.getConfig().vcube.bindings);
				if (!e.shiftKey) {
					for (var k2 in nextB) if (nextB[k2] === captureState.move) delete nextB[k2];
				}
				nextB[e.code] = captureState.move;
				captureState = null;
				CSTPP.updateConfig('vcube', { preset: 'custom', bindings: nextB });
				renderEditor();
			}
		}, true);

		function renderEditor() {
			var cfg = CSTPP.getConfig().vcube;
			var bindings = cfg.bindings || {};
			editorDiv.innerHTML = '';

			var tb = document.createElement('div');
			tb.className = 'cstpp-kb-toolbar';

			var lblEn = document.createElement('label');
			var chkEn = document.createElement('input');
			chkEn.type = 'checkbox';
			chkEn.checked = !!cfg.enabled;
			chkEn.addEventListener('change', function () { CSTPP.updateConfig('vcube', { enabled: chkEn.checked }); });
			lblEn.appendChild(chkEn);
			lblEn.appendChild(document.createTextNode(L(
				'Enable custom keybinds (layout-independent)',
				'Включить свои клавиши (EN/RU)',
				'Activar teclas personalizadas (sin importar idioma)',
				'カスタムキー配置を有効化（配列非依存）'
			)));
			tb.appendChild(lblEn);

			var lblPre = document.createElement('label');
			lblPre.appendChild(document.createTextNode(L('Preset: ', 'Пресет: ', 'Preajuste: ', 'プリセット: ')));
			var sel = document.createElement('select');
			sel.className = 'cstpp-kb-preset-sel';
			var savedPresets = getSavedPresets();
			var savedNames = Object.keys(savedPresets);
			[['cstimer', 'csTimer'], ['jperm', 'JPerm'], ['compact', 'Compact'], ['custom', L('Custom', 'Своя', 'Personalizado', 'カスタム')]].forEach(function (pair) {
				var o = document.createElement('option');
				o.value = pair[0];
				o.textContent = pair[1];
				if (cfg.preset === pair[0]) o.selected = true;
				sel.appendChild(o);
			});
			if (savedNames.length > 0) {
				var grp = document.createElement('optgroup');
				grp.label = L('Saved', 'Сохранённые', 'Guardados', '保存済み');
				for (var sn = 0; sn < savedNames.length; sn++) {
					var uName = savedNames[sn];
					var uOpt = document.createElement('option');
					uOpt.value = 'user:' + uName;
					uOpt.textContent = uName;
					if (cfg.preset === ('user:' + uName)) uOpt.selected = true;
					grp.appendChild(uOpt);
				}
				sel.appendChild(grp);
			}
			sel.addEventListener('change', function () {
				var v = sel.value;
				savePresetMode = false;
				if (PRESETS[v]) {
					captureState = null;
					CSTPP.updateConfig('vcube', { preset: v, bindings: Object.assign({}, PRESETS[v]) });
					renderEditor();
				} else if (v.indexOf('user:') === 0) {
					var uname = v.slice(5);
					var sp = getSavedPresets()[uname];
					if (sp) {
						captureState = null;
						CSTPP.updateConfig('vcube', { preset: v, bindings: Object.assign({}, sp) });
						renderEditor();
					}
				}
			});
			lblPre.appendChild(sel);
			tb.appendChild(lblPre);

			var presetBtns = document.createElement('span');
			presetBtns.className = 'cstpp-kb-preset-btns';
			var btnSavePre = document.createElement('input');
			btnSavePre.type = 'button';
			btnSavePre.className = 'cstpp-kb-save-preset';
			btnSavePre.value = L('Save preset', 'Сохранить пресет', 'Guardar preajuste', 'プリセット保存');
			btnSavePre.addEventListener('click', function () {
				captureState = null;
				savePresetMode = !savePresetMode;
				renderEditor();
			});
			presetBtns.appendChild(btnSavePre);

			var activeUserPreset = (typeof cfg.preset === 'string' && cfg.preset.indexOf('user:') === 0) ? cfg.preset.slice(5) : '';
			if (activeUserPreset && Object.prototype.hasOwnProperty.call(savedPresets, activeUserPreset)) {
				var btnDelPre = document.createElement('input');
				btnDelPre.type = 'button';
				btnDelPre.className = 'cstpp-kb-del-preset';
				btnDelPre.value = '✕';
				btnDelPre.title = L('Delete preset "' + activeUserPreset + '"', 'Удалить пресет "' + activeUserPreset + '"', 'Eliminar preajuste "' + activeUserPreset + '"', 'プリセット「' + activeUserPreset + '」を削除');
				btnDelPre.addEventListener('click', function () {
					savePresetMode = false;
					deleteUserPreset(activeUserPreset);
					renderEditor();
				});
				presetBtns.appendChild(btnDelPre);
			}
			tb.appendChild(presetBtns);
			editorDiv.appendChild(tb);

			var statusEl = document.createElement('div');
			statusEl.className = 'cstpp-kb-status' + ((captureState || savePresetMode) ? ' show' : '');
			if (savePresetMode) {
				var pInput = document.createElement('input');
				pInput.type = 'text';
				pInput.className = 'cstpp-kb-preset-input';
				pInput.maxLength = 32;
				pInput.placeholder = L('Preset name...', 'Название пресета...', 'Nombre del preajuste...', 'プリセット名...');
				pInput.value = activeUserPreset || '';
				var commitPresetSave = function () {
					var val = pInput.value.trim();
					if (!val) {
						if (pInput.focus) pInput.focus();
						return;
					}
					savePresetMode = false;
					saveUserPreset(val);
					renderEditor();
				};
				pInput.addEventListener('keydown', function (e) {
					if (e.stopPropagation) e.stopPropagation();
					if (e.key === 'Enter' || e.code === 'Enter') {
						if (e.preventDefault) e.preventDefault();
						commitPresetSave();
					} else if (e.key === 'Escape' || e.code === 'Escape') {
						if (e.preventDefault) e.preventDefault();
						savePresetMode = false;
						renderEditor();
					}
				});
				var pConfirm = document.createElement('input');
				pConfirm.type = 'button';
				pConfirm.className = 'cstpp-kb-preset-confirm';
				pConfirm.value = L('Save', 'Сохранить', 'Guardar', '保存');
				pConfirm.addEventListener('click', commitPresetSave);
				var pCancel = document.createElement('input');
				pCancel.type = 'button';
				pCancel.className = 'cstpp-kb-status-cancel';
				pCancel.value = L('Cancel', 'Отмена', 'Cancelar', 'キャンセル');
				pCancel.addEventListener('click', function () { savePresetMode = false; renderEditor(); });
				statusEl.appendChild(pInput);
				statusEl.appendChild(pConfirm);
				statusEl.appendChild(pCancel);
				setTimeout(function () { try { pInput.focus(); pInput.select(); } catch (e) {} }, 0);
			} else {
				var txt = document.createElement('span');
				txt.className = 'cstpp-kb-status-txt';
				if (captureState) {
					txt.textContent = captureState.mode === 'move'
						? L(
							'Press a key for "' + captureState.move + '" (Shift+key = 2nd, Backspace = clear, Esc = cancel)',
							'Нажмите клавишу для "' + captureState.move + '" (Shift — 2-я, Backspace — очистить, Esc — отмена)',
							'Pulsa una tecla para "' + captureState.move + '" (Shift = 2ª, Retroceso = borrar, Esc = cancelar)',
							'「' + captureState.move + '」のキーを押してください（Shift=2つ目、Backspace=解除、Esc=中止）'
						)
						: L(
							'Key "' + formatKeyCode(captureState.code) + '": click a move below (Backspace to clear)',
							'Клавиша "' + formatKeyCode(captureState.code) + '": выберите ход ниже (Backspace — очистить)',
							'Tecla "' + formatKeyCode(captureState.code) + '": elige un giro abajo (Retroceso para borrar)',
							'キー「' + formatKeyCode(captureState.code) + '」: 下から手を選択（Backspaceで解除）'
						);
				} else {
					txt.textContent = L(
						'Click any key or move below to rebind (Space supported).',
						'Выберите клавишу или ход ниже для назначения (Space поддерживается).',
						'Haz clic en una tecla o giro abajo para asignar (admite Espacio).',
						'下のキーまたは手をクリックして割り当て（Space対応）。'
					);
				}
				var cancelBtn = document.createElement('input');
				cancelBtn.type = 'button';
				cancelBtn.className = 'cstpp-kb-status-cancel';
				cancelBtn.value = L('Cancel', 'Отмена', 'Cancelar', 'キャンセル');
				if (!captureState) {
					cancelBtn.style.visibility = 'hidden';
					cancelBtn.style.pointerEvents = 'none';
					cancelBtn.tabIndex = -1;
				} else {
					cancelBtn.addEventListener('click', function () { captureState = null; renderEditor(); });
				}
				statusEl.appendChild(txt);
				statusEl.appendChild(cancelBtn);
			}
			editorDiv.appendChild(statusEl);

			var board = document.createElement('div');
			board.className = 'cstpp-kb-board';
			for (var r = 0; r < KEYBOARD_ROWS.length; r++) {
				var rowEl = document.createElement('div');
				rowEl.className = 'cstpp-kb-row';
				for (var c = 0; c < KEYBOARD_ROWS[r].length; c++) {
					(function (code) {
						var mv = normalizeMove(bindings[code] || '');
						var btn = document.createElement('button');
						btn.type = 'button';
						var isList = captureState && ((captureState.mode === 'key' && captureState.code === code) || (captureState.mode === 'move' && mv === captureState.move));
						var isHome = (code === 'KeyF' || code === 'KeyJ');
						btn.className = 'cstpp-kb-key' + (code === 'Space' ? ' is-space' : '') + (isHome ? ' is-home' : '') + (mv ? ' bound' : '') + (isList ? ' listening' : '');
						btn.setAttribute('data-code', code);
						var capEl = document.createElement('span');
						capEl.className = 'k-cap';
						capEl.textContent = formatKeyCode(code);
						var mvEl = document.createElement('span');
						mvEl.className = 'k-mv';
						mvEl.textContent = mv || '\u00a0';
						btn.appendChild(capEl);
						btn.appendChild(mvEl);
						btn.addEventListener('click', function () {
							savePresetMode = false;
							if (captureState && captureState.mode === 'move') {
								var nextB = Object.assign({}, CSTPP.getConfig().vcube.bindings);
								for (var k in nextB) if (nextB[k] === captureState.move) delete nextB[k];
								nextB[code] = captureState.move;
								captureState = null;
								CSTPP.updateConfig('vcube', { preset: 'custom', bindings: nextB });
								renderEditor();
							} else {
								captureState = { mode: 'key', code: code };
								renderEditor();
							}
						});
						rowEl.appendChild(btn);
					})(KEYBOARD_ROWS[r][c]);
				}
				board.appendChild(rowEl);
			}
			editorDiv.appendChild(board);

			var moveToCodes = {};
			for (var bk in bindings) {
				var mn = normalizeMove(bindings[bk]);
				(moveToCodes[mn] || (moveToCodes[mn] = [])).push(bk);
			}

			var tbl = document.createElement('table');
			tbl.className = 'cstpp-kb-table';
			for (var i = 0; i < MOVE_LIST.length; i += 4) {
				var tr = document.createElement('tr');
				for (var j = 0; j < 4; j++) {
					var mvName = MOVE_LIST[i + j];
					var td = document.createElement('td');
					if (mvName) {
						(function (mv, cell) {
							if (captureState && captureState.mode === 'move' && captureState.move === mv) cell.className = 'listening';
							cell.setAttribute('data-move', mv);
							var inner = document.createElement('div');
							inner.className = 'cstpp-kb-cell';
							var spName = document.createElement('span');
							spName.textContent = mv;
							var spKeys = document.createElement('span');
							var codes = moveToCodes[mv] || [];
							if (!codes.length) {
								var b0 = document.createElement('span'); b0.className = 'cstpp-kb-badge'; b0.textContent = '-';
								spKeys.appendChild(b0);
							} else {
								for (var ci = 0; ci < codes.length; ci++) {
									var b1 = document.createElement('span'); b1.className = 'cstpp-kb-badge'; b1.textContent = formatKeyCode(codes[ci]);
									if (ci > 0) spKeys.appendChild(document.createTextNode(' '));
									spKeys.appendChild(b1);
								}
							}
							inner.appendChild(spName);
							inner.appendChild(spKeys);
							cell.appendChild(inner);
							cell.addEventListener('click', function () {
								savePresetMode = false;
								if (captureState && captureState.mode === 'key') {
									var nextB = Object.assign({}, CSTPP.getConfig().vcube.bindings);
									nextB[captureState.code] = mv;
									captureState = null;
									CSTPP.updateConfig('vcube', { preset: 'custom', bindings: nextB });
									renderEditor();
								} else {
									captureState = { mode: 'move', move: mv };
									renderEditor();
								}
							});
						})(mvName, td);
					}
					tr.appendChild(td);
				}
				tbl.appendChild(tr);
			}
			editorDiv.appendChild(tbl);

			var foot = document.createElement('div');
			foot.className = 'cstpp-kb-foot';
			var hint = document.createElement('span');
			hint.style.opacity = '0.75';
			hint.textContent = L(
				'Click any move and press a key to bind.',
				'Кликните по ходу и нажмите нужную клавишу.',
				'Haz clic en un giro y pulsa una tecla para asignarla.',
				'手をクリックして割り当てるキーを押してください。'
			);
			var btnWrap = document.createElement('span');
			btnWrap.style.display = 'inline-flex';
			btnWrap.style.gap = '6px';

			var btnExp = document.createElement('input');
			btnExp.type = 'button';
			btnExp.value = L('Export JSON', 'Экспорт JSON', 'Exportar JSON', 'JSON出力');
			btnExp.addEventListener('click', function () {
				var s = JSON.stringify(CSTPP.getConfig().vcube.bindings);
				if (navigator.clipboard && navigator.clipboard.writeText) {
					navigator.clipboard.writeText(s).then(function () {
						if (typeof logohint !== 'undefined' && logohint.push) logohint.push(L('Copied JSON', 'JSON скопирован', 'JSON copiado', 'JSONをコピーしました'));
					}, function () {
						prompt('Keybinds JSON:', s);
					});
				} else prompt('Keybinds JSON:', s);
			});

			var btnImp = document.createElement('input');
			btnImp.type = 'button';
			btnImp.value = L('Import JSON', 'Импорт JSON', 'Importar JSON', 'JSON読込');
			btnImp.addEventListener('click', function () {
				var raw = prompt(L('Paste keybinds JSON:', 'Вставьте JSON раскладки:', 'Pega el JSON de teclas:', 'キー配置JSONを貼り付け:'));
				if (!raw) return;
				try {
					var parsed = JSON.parse(raw);
					if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
						var cleanB = {};
						for (var pk in parsed) {
							if (Object.prototype.hasOwnProperty.call(parsed, pk) &&
								typeof pk === 'string' && /^[A-Za-z0-9]+$/.test(pk) &&
								typeof parsed[pk] === 'string') {
								var normMv = normalizeMove(parsed[pk]);
								if (normMv in MOVE_TO_CANONICAL) {
									cleanB[pk] = normMv;
								}
							}
						}
						CSTPP.updateConfig('vcube', { preset: 'custom', bindings: cleanB });
						renderEditor();
					} else {
						alert(L('Invalid JSON', 'Неверный JSON', 'JSON no válido', '無効なJSONです'));
					}
				} catch (err) {
					alert(L('Invalid JSON', 'Неверный JSON', 'JSON no válido', '無効なJSONです'));
				}
			});

			btnWrap.appendChild(btnExp);
			btnWrap.appendChild(btnImp);
			foot.appendChild(hint);
			foot.appendChild(btnWrap);
			editorDiv.appendChild(foot);
		}

		function openKeybindsDialog() {
			captureState = null;
			savePresetMode = false;
			dialogOpen = true;
			renderEditor();
			var title = L('Virtual Cube Keybinds', 'Настройка клавиш Virtual Cube', 'Teclas del Cubo Virtual', 'バーチャルキューブ キー配置');
			var resetTxt = typeof RESET_LANG !== 'undefined' ? RESET_LANG : L('Reset', 'Сброс', 'Restablecer', 'リセット');
			var onClose = function () { dialogOpen = false; captureState = null; savePresetMode = false; };
			var onReset = function () {
				captureState = null;
				savePresetMode = false;
				CSTPP.updateConfig('vcube', { preset: 'cstimer', bindings: Object.assign({}, PRESETS.cstimer) });
				renderEditor();
				return false;
			};
			kernel.showDialog([$(editorDiv), onClose, undefined, onClose, [resetTxt, onReset]], 'option', title);
		}

		if (CSTPP.registerOptionHelp) {
			CSTPP.registerOptionHelp(
				'cstppVcubeKeybinds',
				L('Virtual cube keybinds', 'Клавиши виртуального куба', 'Teclas del cubo virtual', 'バーチャルキューブ キー配置'),
				L(
					'Opens the Virtual Cube keybind editor with presets, custom move/rotation bindings, and JSON export/import.',
					'Открывает редактор раскладки клавиш виртуального куба с пресетами, переназначением ходов/перехватов и экспортом/импортом JSON.',
					'Abre el editor de teclas del cubo virtual con preajustes, asignación personalizada de giros/rotaciones y exportación/importación JSON.',
					'プリセット、カスタム手・持ち替え割り当て、JSON出力/読込を備えたバーチャルキューブのキー配置エディタを開きます。'
				)
			);
		}

		function injectButtonIntoOptionsDialog() {
			var optTable = document.querySelector('table.opttable');
			if (!optTable || optTable.querySelector('.cstpp-vcube-opt-row')) return;

			var vrcControls = optTable.querySelectorAll('[name^="vrc"], [name^="gii"]');
			var anchorRow = null;
			for (var i = vrcControls.length - 1; i >= 0; i--) {
				var tr = vrcControls[i].closest ? vrcControls[i].closest('tr') : null;
				if (tr && tr.parentNode) { anchorRow = tr; break; }
			}
			if (!anchorRow) return;

			var newTr = document.createElement('tr');
			newTr.className = 'cstpp-vcube-opt-row';
			var tdMain = document.createElement('td');
			tdMain.colSpan = 2;
			tdMain.appendChild(document.createTextNode(L('Virtual cube keybinds: ', 'Клавиши виртуального куба: ', 'Teclas del cubo virtual: ', 'バーチャルキューブ キー配置: ')));

			var btn = document.createElement('input');
			btn.type = 'button';
			btn.id = 'cstpp-vcube-opt-btn';
			btn.value = L('Configure keybinds...', 'Настроить клавиши...', 'Configurar teclas...', 'キーを設定...');
			btn.addEventListener('click', function (e) {
				e.preventDefault();
				e.stopPropagation();
				openKeybindsDialog();
			});
			tdMain.appendChild(btn);

			var helpSpan = document.createElement('span');
			helpSpan.className = 'click opthelp';
			helpSpan.setAttribute('data', 'cstppVcubeKeybinds');
			helpSpan.textContent = ' [?] ';
			helpSpan.addEventListener('click', function (e) {
				e.preventDefault();
				e.stopPropagation();
				var defTxt = ' [?] ';
				if (helpSpan.innerHTML === defTxt) {
					var strongEl = document.querySelector('strong[data="opt_cstppVcubeKeybinds"]');
					var parts = strongEl && strongEl.parentNode ? strongEl.parentNode.innerHTML.split('</strong>. ') : null;
					if (parts && parts[1]) helpSpan.innerHTML = '<br>' + defTxt + parts[1];
				} else {
					helpSpan.innerHTML = defTxt;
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

		kernel.regListener('cstppVcubeOpt', 'dialog', function (sig, diagclass) {
			if (diagclass === 'option') setTimeout(injectButtonIntoOptionsDialog, 0);
			else if (diagclass === null) { dialogOpen = false; captureState = null; savePresetMode = false; }
		});

		if (typeof kernel.showDialog === 'function') {
			var origShowDialog = kernel.showDialog;
			kernel.showDialog = function (values, diagclass) {
				var res = origShowDialog.apply(this, arguments);
				if (diagclass === 'option' && values && values[0] && values[0][0] !== editorDiv) {
					setTimeout(injectButtonIntoOptionsDialog, 0);
				}
				return res;
			};
		}

		var vrckeyTable = document.getElementById('vrckey');
		if (vrckeyTable && !document.getElementById('cstpp-vrckey-link')) {
			var trH = document.createElement('tr');
			var tdH = document.createElement('td');
			tdH.colSpan = 10;
			tdH.style.textAlign = 'center';
			var btnH = document.createElement('input');
			btnH.id = 'cstpp-vrckey-link';
			btnH.type = 'button';
			btnH.value = L(
				'Configure Virtual Cube keybinds...',
				'Настроить клавиши виртуального куба...',
				'Configurar teclas del cubo virtual...',
				'バーチャルキューブのキー設定...'
			);
			btnH.addEventListener('click', openKeybindsDialog);
			tdH.appendChild(btnH);
			trH.appendChild(tdH);
			vrckeyTable.appendChild(trH);
		}

		CSTPP.vcubeKeybinds = {
			MOVE_LIST: MOVE_LIST,
			MOVE_TO_CANONICAL: MOVE_TO_CANONICAL,
			KEYBOARD_ROWS: KEYBOARD_ROWS,
			resolveCodeToCanonical: resolveCodeToCanonical,
			openKeybindsDialog: openKeybindsDialog,
			savePreset: saveUserPreset,
			deletePreset: deleteUserPreset,
			getSavedPresets: getSavedPresets,
			getActiveVirtualPuzzle: function () { return activeVirtualPuzzle; }
		};
	}

	CSTPP.onReady(installVcubeKeybinds);
})();
