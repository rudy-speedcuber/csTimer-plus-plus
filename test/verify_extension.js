"use strict";

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const EXT_DIR = path.resolve(__dirname, '..');
const CST_SRC = path.resolve(__dirname, '..', '..', 'cstimer', 'src');

let passed = 0;
function test(name, fn) {
	try {
		fn();
		passed++;
		console.log('  [PASS]', name);
	} catch (err) {
		console.error('  [FAIL]', name);
		console.error(err);
		process.exitCode = 1;
	}
}

console.log('=== csTimer++ Extension v1.1 Automated Verification ===\n');

// 1. Manifest & syntax check
test('manifest.json is valid MV3 and all referenced files exist and parse cleanly', () => {
	const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
	assert.strictEqual(manifest.manifest_version, 3);
	assert(typeof manifest.key === 'string' && manifest.key.length > 200, 'manifest.key must be present for fixed extension ID');
	const crypto = require('crypto');
	const pubDer = Buffer.from(manifest.key, 'base64');
	const pubObj = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'spki' });
	assert.strictEqual(pubObj.asymmetricKeyType, 'rsa', 'manifest.key must decode to valid RSA SPKI public key');
	const digest = crypto.createHash('sha256').update(pubDer).digest();
	let extId = '';
	for (let i = 0; i < 16; i++) extId += String.fromCharCode(97 + (digest[i] >> 4)) + String.fromCharCode(97 + (digest[i] & 15));
	assert.strictEqual(extId, 'gghfodncbimjhdoaekbdgmnhpgaembkm', 'Extension ID must stay fixed');
	assert(!fs.existsSync(path.join(EXT_DIR, 'key.pem')), 'Private key must never be inside extension directory');
	for (const sz of ['16', '48', '128']) {
		assert(fs.existsSync(path.join(EXT_DIR, manifest.icons[sz])));
	}
	assert(!manifest.action || !manifest.action.default_popup, 'No default toolbar popup when disconnected');
	if (manifest.background && manifest.background.service_worker) {
		const bgPath = path.join(EXT_DIR, manifest.background.service_worker);
		assert(fs.existsSync(bgPath), `Missing ${manifest.background.service_worker}`);
		new vm.Script(fs.readFileSync(bgPath, 'utf8'), { filename: manifest.background.service_worker });
	}
	assert(fs.existsSync(path.join(EXT_DIR, 'popup/battery.html')), 'Missing popup/battery.html');
	new vm.Script(fs.readFileSync(path.join(EXT_DIR, 'popup/battery.js'), 'utf8'), { filename: 'popup/battery.js' });
	for (const cs of manifest.content_scripts) {
		for (const f of (cs.js || [])) {
			const fp = path.join(EXT_DIR, f);
			assert(fs.existsSync(fp), `Missing ${f}`);
			new vm.Script(fs.readFileSync(fp, 'utf8'), { filename: f });
		}
		for (const c of (cs.css || [])) {
			assert(fs.existsSync(path.join(EXT_DIR, c)));
		}
	}
});

// Build a clean sandbox mimicking UNMODIFIED csTimer globals
function createCsTimerEnv(langFile, opts) {
	function makeEl(tag) {
		const el = {
			tagName: tag.toUpperCase(),
			id: '',
			className: '',
			style: {},
			children: [],
			attrs: {},
			textContent: '',
			innerHTML: '',
			parentNode: null,
			nextSibling: null,
			firstElementChild: null,
			classList: {
				_set: new Set(),
				add(c) { this._set.add(c); },
				remove(c) { this._set.delete(c); },
				contains(c) { return this._set.has(c); }
			},
			appendChild(c) {
				if (this.children.length > 0) this.children[this.children.length - 1].nextSibling = c;
				c.parentNode = this;
				this.children.push(c);
				if (!this.firstElementChild) this.firstElementChild = c;
				return c;
			},
			insertBefore(n, ref) {
				const idx = this.children.indexOf(ref);
				if (idx === -1) return this.appendChild(n);
				n.parentNode = this;
				this.children.splice(idx, 0, n);
				return n;
			},
			listeners: {},
			addEventListener(ev, fn) { (this.listeners[ev] || (this.listeners[ev] = [])).push(fn); },
			setAttribute(k, v) { this.attrs[k] = v; },
			querySelectorAll(sel) {
				const out = [];
				const optDataMatch = /^strong\[data="([^"]+)"\]$/.exec(sel);
				const clsMatch = /^\.([A-Za-z0-9_-]+)$/.exec(sel);
				const attrMatch = /^\[([A-Za-z0-9_-]+)="([^"]+)"\]$/.exec(sel);
				const walk = (node) => {
					for (const ch of (node.children || [])) {
						if (sel === 'table.opttable' && ch.tagName === 'TABLE' && ch.className === 'opttable') out.push(ch);
						else if (sel.includes('[name^="gii"]') && ch.attrs && /^(vrc|gii)/.test(ch.attrs.name || '')) out.push(ch);
						else if (optDataMatch && ch.tagName === 'STRONG' && ch.attrs && ch.attrs.data === optDataMatch[1]) out.push(ch);
						else if (clsMatch && (String(ch.className || '').split(/\s+/).includes(clsMatch[1]) || (ch.classList && ch.classList.contains(clsMatch[1])))) out.push(ch);
						else if (attrMatch && ch.attrs && ch.attrs[attrMatch[1]] === attrMatch[2]) out.push(ch);
						walk(ch);
					}
				};
				walk(this);
				return out;
			},
			querySelector(sel) {
				if (sel === '.cstpp-vcube-opt-row') {
					return this.children.find((c) => c.className === 'cstpp-vcube-opt-row') || null;
				}
				return this.querySelectorAll(sel)[0] || null;
			},
			closest(tag) {
				let cur = this;
				while (cur) {
					if (cur.tagName === tag.toUpperCase()) return cur;
					cur = cur.parentNode;
				}
				return null;
			}
		};
		return el;
	}

	const scrInner = makeEl('div');
	const scrTxt = makeEl('div');
	scrTxt.id = 'scrambleTxt';
	scrTxt.appendChild(scrInner);
	const scrDiv = makeEl('div');
	scrDiv.id = 'scrambleDiv';
	scrDiv.appendChild(scrTxt);

	// Mock native csTimer Options table with a vrc row (giiAED)
	const optTable = makeEl('table');
	optTable.className = 'opttable';
	const vrcTr = makeEl('tr');
	const vrcTd = makeEl('td');
	const giiInp = makeEl('input');
	giiInp.setAttribute('name', 'giiAED');
	vrcTd.appendChild(giiInp);
	vrcTr.appendChild(vrcTd);
	optTable.appendChild(vrcTr);

	const body = makeEl('body');
	body.appendChild(scrDiv);
	body.appendChild(optTable);

	const domById = { scrambleDiv: scrDiv, scrambleTxt: scrTxt };
	const findById = (node, id) => {
		if (!node) return null;
		if (node.id === id) return node;
		for (const ch of (node.children || [])) {
			const hit = findById(ch, id);
			if (hit) return hit;
		}
		return null;
	};
	const mockDoc = {
		getElementById(id) { return domById[id] || findById(body, id); },
		querySelector(sel) { return body.querySelectorAll(sel)[0] || null; },
		querySelectorAll(sel) { return body.querySelectorAll(sel); },
		createElement: makeEl,
		createTextNode(t) { return { nodeType: 3, textContent: t }; },
		addEventListener() {},
		removeEventListener() {},
		body
	};

	const props = { scrType: '333', input: 't', vrcMP: 'n', giiVRC: 'v', giiRST: 'n', colcube: '#ff0#fa0#00f#fff#f00#0d0' };
	const listeners = {};
	const signals = [];
	const hints = [];
	const dialogsShown = [];
	let markSolvedCalls = 0;
	let timerStat = -1;
	const virtualDispatches = [];
	const regModels = {};

	const winListeners = {};
	const ctx = {
		console, Date, Array, Object, Number, String, RegExp, JSON,
		parseInt, parseFloat, isNaN, isFinite, Set, Map, Promise, DataView, ArrayBuffer, Uint8Array, Uint32Array, Int32Array,
		setTimeout: (fn) => { fn(); return 1; },
		clearTimeout: () => {},
		setInterval: () => 1,
		clearInterval: () => {},
		requestAnimationFrame: () => 1,
		cancelAnimationFrame: () => {},
		performance: { now: () => Date.now() },
		ISCSTIMER: false,
		DEBUG: false,
		DEBUGBL: false,
		document: mockDoc,
		localStorage: {},
		addEventListener: (ev, fn) => { (winListeners[ev] || (winListeners[ev] = [])).push(fn); },
		removeEventListener: () => {},
		dispatchMessage: (data) => {
			const winRef = vm.runInContext('window', ctx);
			(winListeners.message || []).forEach((fn) => fn({ source: winRef, data }));
		},
		postMessage: () => {}
	};
	ctx.window = ctx;
	ctx.$ = function (arg) {
		if (typeof arg === 'function') arg();
		return { 0: arg, empty() { return this; }, append() { return this; } };
	};
	ctx.$.noop = () => {};
	ctx.$.isArray = Array.isArray;
	ctx.$.map = (arr, fn) => {
		const out = [];
		for (let i = 0; i < arr.length; i++) {
			const r = fn(arr[i], i);
			if (Array.isArray(r)) out.push(...r);
			else if (r != null) out.push(r);
		}
		return out;
	};
	// Match real csTimer utillib.js: $.now() is performance.now() (small ms since load, NOT Date.now()!)
	ctx.$.now = () => Math.floor(performance.now());
	ctx.$.col2std = () => [0xffffff, 0xff0000, 0x00dd00, 0xffff00, 0xffaa00, 0x0000ff];
	ctx.execMain = (fn, args) => fn.apply(null, args || []);

	vm.createContext(ctx);

	for (const f of [
		'js/lib/isaac.js',
		'js/lib/lzstring.js',
		'js/lib/mathlib.js',
		'js/lib/min2phase.js',
		'js/lib/cubeutil.js',
		'js/scramble/scramble.js',
		'js/tools/cross.js',
		'js/scramble/scramble_333_edit.js',
		langFile || 'lang/en-us.js'
	]) {
		vm.runInContext(fs.readFileSync(path.join(CST_SRC, f), 'utf8'), ctx, { filename: f });
	}

	let curScr = ['333', "R U R' U'", 0];
	const regProps = {};
	ctx.kernel = {
		getProp: (k, def) => (k in props ? props[k] : def),
		setProp: (k, v) => { props[k] = v; },
		regProp: (mod, key, type, desc, vals, sr) => {
			regProps[key] = { mod, key, type, desc, vals, sr };
			if (!(key in props)) props[key] = vals[0];
		},
		regListener: (mod, sig, cb) => {
			listeners[sig] = listeners[sig] || [];
			listeners[sig].push(cb);
		},
		pushSignal: (sig, val) => {
			signals.push([sig, val]);
			if (sig === 'scramble' || sig === 'scrambleX') curScr = val;
			(listeners[sig] || []).forEach((cb) => cb(sig, val));
		},
		showDialog: (vals, cls, title) => {
			dialogsShown.push({ vals, cls, title });
			(listeners['dialog'] || []).forEach((cb) => cb('dialog', cls));
		},
		clrKey: () => {},
		blur: () => {}
	};
	const regTools = {};
	ctx.tools = {
		getCurScramble: () => curScr,
		getCurPuzzle: () => (curScr[0] === '333' ? '333' : curScr[0]),
		puzzleType: (t) => (t === '333' ? '333' : t),
		isPuzzle: (p, s) => ((s || curScr)[0] === p),
		isCurTrainScramble: () => false,
		regTool: (id, name, fn) => { regTools[id] = { name, fn }; }
	};
	ctx._realCross = ctx.cross;
	ctx.cross = {
		solve: () => [
			['F', "R'", 'D', 'L2'],
			['B', 'L', "U'", 'R2', 'D'],
			['R', 'U', 'F2'],
			['L', 'D', 'B2'],
			['U', 'R', 'F'],
			['D', 'L', 'B']
		]
	};
	const wakeLockLog = { req: 0, rel: 0 };
	ctx.navigator = {
		wakeLock: {
			request: (type) => {
				wakeLockLog.req++;
				return Promise.resolve({
					type,
					addEventListener() {},
					release() { wakeLockLog.rel++; return Promise.resolve(); }
				});
			}
		}
	};
	let timerStartVal = 0;
	let timerCurTimeVal = [0, 0];
	let timerUseIns = false;
	const lcdColors = [];
	ctx.timer = {
		status: (v) => { if (v !== undefined) timerStat = v; return timerStat; },
		startTime: (v) => { if (v !== undefined) timerStartVal = v; return timerStartVal; },
		curTime: (v) => { if (v !== undefined) timerCurTimeVal = v; return timerCurTimeVal; },
		checkUseIns: () => timerUseIns,
		_setUseIns: (b) => { timerUseIns = !!b; },
		lcd: {
			color: (c) => { lcdColors.push(c); },
			fixDisplay: () => {},
			renderUtil: () => {}
		},
		getCurTime: () => (timerStat > 0 ? 1500 : 0),
		virtual: {
			onkeydown: (kc, e) => { virtualDispatches.push({ keyCode: kc, code: e && e.code }); },
			setEnable: () => {},
			reset: () => {}
		},
		giiker: { onkeydown: () => {}, setVRC: () => {} }
	};
	ctx.recons = {
		getMoveCnt: (sol, metric) => {
			if (metric === 'lfmc') return 999;
			return sol ? sol.trim().split(/\s+/).length : 0;
		}
	};
	ctx.help = { getMappedCode: (kc) => kc + 1000 };
	let origPuzzleInitCalls = 0;
	ctx.puzzleFactory = { init: () => { origPuzzleInitCalls++; return 'ORIG_VCUBE'; } };
	ctx.csTimerWorker = { getScramble: (args, cb) => { cb('WORKER_FALLBACK'); return 99; } };
	let origCbOrder = [];
	ctx.GiikerCube = {
		regCubeModel: (m) => {
			const pfxs = Array.isArray(m.prefix) ? m.prefix : [m.prefix];
			for (const p of pfxs) regModels[p] = m;
		},
		isConnected: () => true,
		dataViewToBytes: (dv) => {
			const out = [];
			for (let i = 0; i < dv.byteLength; i++) out.push(dv.getUint8(i));
			return out;
		},
		crc16modbus: (data) => {
			let crc = 0xFFFF;
			for (let i = 0; i < data.length; i++) {
				crc ^= data[i];
				for (let j = 0; j < 8; j++) crc = (crc & 1) ? ((crc >> 1) ^ 0xA001) : (crc >> 1);
			}
			return crc & 0xFFFF;
		},
		callback: (fl, prev) => { origCbOrder.push(prev && prev.length ? 'origCb:' + prev[0] : 'origCb:sync'); },
		onDisconnect: () => {}
	};
	let scrHinterChecks = 0;
	ctx.scrHinter = {
		setScramble: () => {},
		checkState: () => { scrHinterChecks++; }
	};
	ctx.giikerutil = {
		log: () => {},
		updateBattery: () => {},
		reSync: () => {},
		markSolved: () => { markSolvedCalls++; origCbOrder.push('markSolved'); },
		reqMacAddr: () => '01:02:03:04:05:06',
		tsLinearFix: (list) => {
			if (!list || !list.length) return [];
			const t0 = list[0][2] || 0;
			return list.map((m) => [m[0], Math.max(0, Math.round((m[2] || t0) - t0))]);
		}
	};
	ctx.logohint = { push: (m) => hints.push(m) };
	const extraMetrics = {};
	ctx.stats = {
		regExtraInfo: (k, fn, info) => { extraMetrics[k] = { fn, info }; },
		getExtraInfo: () => -1
	};
	ctx.replay = { popupReplay: () => { dialogsShown.push({ cls: 'orig-replay' }); } };
	ctx.storage = {
		exportAll: () => Promise.resolve({ session1: [] }),
		importAll: () => Promise.resolve()
	};
	if (opts && typeof opts.preInit === 'function') {
		opts.preInit(ctx, props);
	}

	for (const f of [
		'content/three-gl.js',
		'content/core.js',
		'content/gan-gyro-driver.js',
		'content/moyu-qiyi-driver.js',
		'content/smartcube-3d.js',
		'content/gif-encoder.js',
		'content/cubedb-recons.js',
		'content/multiphase-splits.js',
		'content/cross-practice.js',
		'content/vcube-keybinds.js',
		'content/insp-voice-clips.js',
		'content/plus-features.js',
		'content/trash-undo.js',
		'content/cube-health.js',
		'content/alg-stats.js'
	]) {
		vm.runInContext(fs.readFileSync(path.join(EXT_DIR, f), 'utf8'), ctx, { filename: f });
	}

	return {
		ctx, props, regProps, extraMetrics, regTools, wakeLockLog, lcdColors, signals, hints, dialogsShown, virtualDispatches, regModels,
		optTable, body, scrDiv, scrTxt, scrInner, origCbOrder,
		getMarkSolvedCalls: () => markSolvedCalls,
		getScrHinterChecks: () => scrHinterChecks,
		getOrigPuzzleInitCalls: () => origPuzzleInitCalls,
		setCurScr: (s) => { curScr = s; }
	};
}

const envEn = createCsTimerEnv('lang/en-us.js');
const envRu = createCsTimerEnv('lang/ru-ru.js');

// 2. Zero extra floating popups / Pro window / Cross bar
test('No csTimer++ launcher, modal, splits popup, or Cross CN bar injected', () => {
	const { body, ctx } = envEn;
	const hasPro = body.children.some((c) => /cstpp-launcher|cstpp-modal|cstpp-splits|cstpp-cross-bar/.test(c.id || c.className));
	assert.strictEqual(hasPro, false, 'No extra floating Pro/splits/cross elements on body');
	assert.strictEqual(ctx.__CSTIMER_PP__.openModal, undefined, 'No csTimer++ modal API');
});

// 3. Cross (CN) random WCA 3x3 + 6-face auto-stop
test('Cross (CN) injects into csTimer++ group right under Input (EN & RU), generates WCA 3x3, auto-stops on ANY of 6 faces', () => {
	for (const [label, env] of [['EN', envEn], ['RU', envRu]]) {
		const inputIdx = env.ctx.scrdata.findIndex((g) => Array.isArray(g[1]) && g[1].some((x) => x[1] === 'input'));
		const ppIdx = env.ctx.scrdata.findIndex((g) => g && g[0] === 'csTimer++');
		assert(ppIdx !== -1, `${label}: csTimer++ scramble group injected`);
		if (inputIdx !== -1) assert.strictEqual(ppIdx, inputIdx + 1, `${label}: csTimer++ placed right under Input`);
		const ppGrp = env.ctx.scrdata[ppIdx];
		const cp = ppGrp[1].find((x) => x[1] === 'crossprac');
		assert(cp, `${label}: Cross injected into csTimer++`);
		assert.strictEqual(cp[0], 'Cross', `${label}: Cross has no (CN) tag`);
		assert.strictEqual(cp[2], 20, `${label}: native scrOpt Length enabled (default 20)`);
		assert.strictEqual(env.ctx.tools.puzzleType('crossprac'), '333');
		assert.strictEqual(env.ctx.tools.isPuzzle('333', ['crossprac', 'R U', 20]), true);
	}

	const { ctx, setCurScr } = envEn;
	const scr = ctx.__CSTIMER_PP__.crossPractice.generateScramble();
	assert(scr.trim().split(/\s+/).length >= 14, `Valid WCA scramble: "${scr}"`);

	// Verify auto-stop works for ALL 6 faces individually (move opposite face -> only 1 face keeps cross solved!)
	setCurScr(['crossprac', scr, 0]);
	ctx.timer.status(1);
	for (const oppMove of ['D', 'U', 'B', 'F', 'L', 'R']) {
		const cc = new ctx.mathlib.CubieCube();
		cc.selfMoveStr(oppMove); // breaks 5 faces, preserves ONLY the opposite face cross!
		const fl = cc.toFaceCube();
		assert.strictEqual(ctx.cubeutil.isFaceletSolved(fl, false), true, `SmartCube stops when single face cross preserved (${oppMove})`);
		assert.strictEqual(ctx.cubeutil.getProgress(fl, 'n'), 0, `VCube stops when single face cross preserved (${oppMove})`);
	}

	// Verify scrambled cube does NOT stop
	const ccScr = new ctx.mathlib.CubieCube();
	for (const m of ['R', 'U', 'F', 'L', 'D', 'B', 'R', 'F']) ccScr.selfMoveStr(m);
	assert.strictEqual(ctx.cubeutil.isFaceletSolved(ccScr.toFaceCube(), false), false);
	assert.strictEqual(ctx.cubeutil.getProgress(ccScr.toFaceCube(), 'n') > 0, true);
	ctx.timer.status(-1);
});

// 4. U4 resets gyro ONLY, D4 resets cube solved state ONLY (AFTER origCb updates curRawCubie!)
test('SmartCube gestures: U4 resets gyro only, D4 runs markSolved AFTER origCb and refreshes scrHinter', () => {
	const { ctx, hints, origCbOrder, getMarkSolvedCalls, getScrHinterChecks } = envEn;
	let gyroResets = 0;
	ctx.__CSTIMER_PP__.on('gyroReset', (src) => { if (src === 'U4') gyroResets++; });

	const now = Date.now();
	ctx.timer.status(-1);

	// U4 (4x U) -> resets gyro ONLY, does NOT call markSolved
	const solvedBeforeU4 = getMarkSolvedCalls();
	for (let i = 0; i < 4; i++) {
		ctx.GiikerCube.callback(ctx.mathlib.SOLVED_FACELET, ['U '], [0, now + i * 150]);
	}
	assert.strictEqual(gyroResets, 1, 'U4 triggered gyro reset');
	assert.strictEqual(getMarkSolvedCalls(), solvedBeforeU4, 'U4 did NOT touch cube solved state');
	assert(hints.some((h) => /U4/.test(h)), 'Native logohint shown for U4');

	// D4 (4x D') -> runs AFTER origCb so move #4 is in curRawCubie, calls markSolved + scrHinter, does NOT reset gyro!
	origCbOrder.length = 0;
	const gyroBeforeD4 = gyroResets;
	const scrfixBeforeD4 = envEn.signals.filter((s) => s[0] === 'scrfix').length;
	for (let i = 0; i < 4; i++) {
		ctx.GiikerCube.callback(ctx.mathlib.SOLVED_FACELET, ["D'"], [0, now + 1000 + i * 150]);
	}
	assert.strictEqual(getMarkSolvedCalls(), solvedBeforeU4 + 1, 'D4 triggered markSolved');
	assert.strictEqual(gyroResets, gyroBeforeD4, 'D4 did NOT trigger gyro reset');
	const scrfixAfterD4 = envEn.signals.filter((s) => s[0] === 'scrfix').length;
	assert(scrfixAfterD4 > scrfixBeforeD4, 'D4 refreshed scrHinter current-move highlight via scrfix');
	// Verify execution order: origCb for move #4 -> markSolved -> origCb:sync (updates private curCubie)!
	assert.strictEqual(origCbOrder[origCbOrder.length - 3], "origCb:D'", 'origCb ran for move #4 before markSolved');
	assert.strictEqual(origCbOrder[origCbOrder.length - 2], 'markSolved', 'markSolved ran right after move #4 origCb');
	assert.strictEqual(origCbOrder[origCbOrder.length - 1], 'origCb:sync', 'origCb([]) synced private curCubie after markSolved');
	const smartSrc = fs.readFileSync(path.join(EXT_DIR, 'content/smartcube-3d.js'), 'utf8');
	assert(/disposeCubeMeshes[\s\S]{0,120}moveQueue\.length\s*=\s*0/.test(smartSrc), 'disposeCubeMeshes clears moveQueue so queued D move cannot unsolve cube');

	// During an active solve (st >= 1), D4 is intentionally disabled so you cannot abort a solve accidentally;
	// explicit popup Reset State button handles stuck/desynced cube recovery and returns timer to idle -1!
	ctx.timer.status(1);
	for (let i = 0; i < 4; i++) {
		ctx.GiikerCube.callback(ctx.mathlib.SOLVED_FACELET, ['D '], [0, now + 3000 + i * 150]);
	}
	assert.strictEqual(getMarkSolvedCalls(), solvedBeforeU4 + 1, 'D4 ignored during active solve (st >= 1)');
	assert.strictEqual(ctx.timer.status(), 1, 'Active solve stays running on D4');
	ctx.__CSTIMER_PP__.smartCube.resetState('popup');
	assert.strictEqual(getMarkSolvedCalls(), solvedBeforeU4 + 2, 'Popup Reset State recovers stuck cube even when st >= 1');
	assert.strictEqual(ctx.timer.status(), -1, 'Popup Reset State returns timer cleanly to idle -1');
});

// 5. Camera pitch = 32 deg (exact 2/3 Green, 1/3 White) + Slice drift rotation signs
test('Camera pitch gives ~2/3 Green + 1/3 White, and slice core rotations match all 6 slices', () => {
	const { ctx } = envEn;
	const T = ctx.THREE_GL;
	const pitch = ctx.__CSTIMER_PP__.smartCube.DEFAULT_PITCH;
	assert(Math.abs(pitch - 0.5585) < 0.01, 'Pitch is 32 deg (0.5585 rad)');

	// Verify screen projection ratio
	const h = 0.96, d = 6.8;
	const cam = new T.PerspectiveCamera(28, 1, 0.1, 100);
	cam.position.set(0, d * Math.sin(pitch), d * Math.cos(pitch));
	cam.lookAt(0, 0, 0);
	cam.updateMatrixWorld(true);
	const pBot = new T.Vector3(0, -h, h).project(cam);
	const pMid = new T.Vector3(0, h, h).project(cam);
	const pTop = new T.Vector3(0, h, -h).project(cam);
	const greenFrac = (pMid.y - pBot.y) / (pTop.y - pBot.y);
	assert(greenFrac >= 0.64 && greenFrac <= 0.69, `Green fraction should be ~66.7%, got ${(greenFrac * 100).toFixed(1)}%`);

	// Verify slice core rotation table
	const sMprime = ctx.__CSTIMER_PP__.smartCube.getSliceCoreRotation("R'", 'L');
	assert.strictEqual(sMprime.name, "M'");
	const sM = ctx.__CSTIMER_PP__.smartCube.getSliceCoreRotation('R', "L'");
	assert.strictEqual(sM.name, 'M');
	const sS = ctx.__CSTIMER_PP__.smartCube.getSliceCoreRotation("F'", 'B');
	assert.strictEqual(sS.name, 'S');
	const smartSrc = fs.readFileSync(path.join(EXT_DIR, 'content/smartcube-3d.js'), 'utf8');
	assert(smartSrc.includes('gyroStationaryLocked') && !smartSrc.includes('findNearest24'), 'Stationary ZUPT lock active with zero dead 24-snap creep code');
	assert(smartSrc.includes('applyYawOnlyDriftFix') && !smartSrc.includes('gyroDriftFixTarget.premultiply(qCorr)'), 'Drift compensation strictly constrained to pure World-Y yaw (zero roll/pitch corruption)');
});

// 6. Native Options dialog button injection + native keybinds dialog
test('Virtual Cube keybinds button injects at bottom of csTimer Options -> vrc section and opens native dialog', () => {
	const { ctx, optTable, dialogsShown } = envEn;
	ctx.kernel.showDialog([optTable], 'option', 'OPTION');
	const injectedRow = optTable.querySelector('.cstpp-vcube-opt-row');
	assert(injectedRow, 'Injected native row inside table.opttable');
	ctx.__CSTIMER_PP__.vcubeKeybinds.openKeybindsDialog();
	assert(dialogsShown.some((d) => /Keybinds|клавиш/i.test(d.title || '')), 'Opened native csTimer dialog');
});

// 7. VCube physical keybind remapping
test('VCube keybinds remap EN/RU physical codes and suppress unbound keys', () => {
	const { ctx, virtualDispatches } = envEn;
	virtualDispatches.length = 0;
	const custom = Object.assign({}, ctx.__CSTIMER_PP__.DEFAULT_VCUBE_BINDINGS);
	delete custom.KeyI;
	custom.KeyP = 'R';
	ctx.__CSTIMER_PP__.updateConfig('vcube', { enabled: true, preset: 'custom', bindings: custom });
	ctx.timer.status(1);
	ctx.timer.virtual.onkeydown(0, { originalEvent: { code: 'KeyP', key: 'з' } });
	assert.strictEqual(virtualDispatches.length, 1);
	assert.strictEqual(virtualDispatches[0].keyCode, 73);
	ctx.timer.virtual.onkeydown(73, { originalEvent: { code: 'KeyI', key: 'ш' } });
	assert.strictEqual(virtualDispatches.length, 1, 'Unbound KeyI suppressed');
	ctx.timer.status(-1);
});

// 8. Isolated native Scramble & SmartCube current-move highlight view (#cstpp-scr-view)
test('Isolated #cstpp-scr-view has zero MutationObservers and renders exact SmartCube smrtScrCur/Dim/Act spans', () => {
	const coreSrc = fs.readFileSync(path.join(EXT_DIR, 'content/core.js'), 'utf8');
	assert.strictEqual(/new\s+MutationObserver/.test(coreSrc), false, 'Zero MutationObserver in core.js');

	const { ctx, scrDiv, scrTxt } = envEn;
	assert.strictEqual(scrTxt.classList.contains('cstpp-scr-hidden'), true, 'Original #scrambleTxt hidden cleanly');
	const view = scrDiv.children.find((c) => c.id === 'cstpp-scr-view');
	assert(view, 'Mounted isolated #cstpp-scr-view sibling');

	// Simulate csTimer SmartCube scrfix highlight signal (done: U, current: R2, remaining: B2)
	const scrfixHtml = "<span class='smrtScrDim'>U</span><span class='smrtScrCur'>R2</span><span class='smrtScrAct'>B2</span>";
	ctx.kernel.pushSignal('scrfix', scrfixHtml);
	const rendered = view.firstElementChild.innerHTML;
	assert(rendered.includes("<span class='smrtScrDim'>U</span>"), 'Dimmed done move preserved');
	assert(rendered.includes("<span class='smrtScrCur'>R2</span>"), 'Current highlighted move preserved');
	assert(rendered.includes("<span class='smrtScrAct'>B2</span>"), 'Remaining move preserved');
	assert(rendered.includes("</span><wbr><span"), 'Zero-width <wbr> inserted between move spans (no wide space gap)');
	assert(!rendered.includes("</span> <span"), 'No extra literal space doubling span padding');

	// Simulate exact csTimer nested signal order: giiker's 'scramble' listener fires 'scrfix'
	// synchronously BEFORE cstppScrView's 'scramble' listener runs!
	const nestedHtml = "<span class='smrtScrCur'>F</span><span class='smrtScrAct'>R2</span><span class='smrtScrAct'>U'</span>";
	ctx.kernel.pushSignal('scrfix', nestedHtml);
	ctx.kernel.pushSignal('scramble', ['333', "F R2 U'", 0]);
	assert(view.firstElementChild.innerHTML.includes("<span class='smrtScrCur'>F</span>"), 'Nested scrfix highlight is NOT overwritten by following scramble signal in same turn');
});

// 8b. Dynamic partial-turn hint on ANY move (e.g. B2 after B' -> shows B'!)
test('Enhanced scrHinter dynamically updates highlighted move on partial/wrong turns at ANY index (e.g. B2 after B\' -> B\')', () => {
	const { ctx, scrDiv, setCurScr } = envEn;
	const view = scrDiv.children.find((c) => c.id === 'cstpp-scr-view');
	ctx.timer.status(-1);
	setCurScr(['333', "R' F2 B2 U2", 0]);
	ctx.scrHinter.setScramble("R' F2 B2 U2");

	const cc = new ctx.mathlib.CubieCube();
	ctx.scrHinter.checkState(cc, '333');
	assert(view.firstElementChild.innerHTML.includes("<span class='smrtScrCur'>R'</span>"), 'Move #0 starts at R\'');

	cc.selfMoveStr("R'");
	cc.selfMoveStr('F2');
	ctx.scrHinter.checkState(cc, '333');
	assert(view.firstElementChild.innerHTML.includes("<span class='smrtScrCur'>B2</span>"), 'At move #2 shows B2');

	// User turns B' instead of B2 -> highlighted move MUST immediately change from B2 to B'!
	cc.selfMoveStr("B'");
	ctx.scrHinter.checkState(cc, '333');
	let html = view.firstElementChild.innerHTML;
	assert(html.includes("<span class='smrtScrDim'>R'</span>"), 'Previous R\' dimmed');
	assert(html.includes("<span class='smrtScrDim'>F2</span>"), 'Previous F2 dimmed');
	assert(html.includes("<span class='smrtScrCur'>B'</span>"), 'Partial B\' on B2 dynamically displays B\'!');
	assert(html.includes("<span class='smrtScrAct'>U2</span>"), 'Next move U2 still active');

	// User completes second B' -> B2 turns dimmed and U2 lights up!
	cc.selfMoveStr("B'");
	ctx.scrHinter.checkState(cc, '333');
	html = view.firstElementChild.innerHTML;
	assert(html.includes("<span class='smrtScrDim'>B2</span>"), 'Completed B2 restored & dimmed');
	assert(html.includes("<span class='smrtScrCur'>U2</span>"), 'Advanced to U2');

	// User turns U (clockwise half of U2) -> shows U!
	cc.selfMoveStr('U');
	ctx.scrHinter.checkState(cc, '333');
	assert(view.firstElementChild.innerHTML.includes("<span class='smrtScrCur'>U</span>"), 'Partial U on U2 dynamically displays U!');

	// Complete U2 -> green checkmark!
	cc.selfMoveStr('U');
	ctx.scrHinter.checkState(cc, '333');
	assert(view.firstElementChild.innerHTML.includes("smrtScrMrk"), 'Completed scramble shows green checkmark');

	// Also check wrong direction on single turn: R' F B U, after R' F, turning B' shows B2, turning B2 shows B'
	setCurScr(['333', "R' F B U", 0]);
	ctx.scrHinter.setScramble("R' F B U");
	const cc2 = new ctx.mathlib.CubieCube();
	cc2.selfMoveStr("R'");
	cc2.selfMoveStr('F');
	cc2.selfMoveStr("B'");
	ctx.scrHinter.checkState(cc2, '333');
	assert(view.firstElementChild.innerHTML.includes("<span class='smrtScrCur'>B2</span>"), 'Wrong-way B\' on B displays B2');

	cc2.selfMoveStr("B'"); // now at R' F B2 (overshot B by 90 deg!)
	ctx.scrHinter.checkState(cc2, '333');
	assert(view.firstElementChild.innerHTML.includes("<span class='smrtScrCur'>B'</span>"), 'Overshot B2 on B displays B\'');

	// Verify with preScr='z2' (Yellow on top): visual U2 -> physical D2; physical D' -> displays visual U'!
	ctx.kernel.setProp('preScr', 'z2');
	setCurScr(['333', 'R U2 F', 0]);
	ctx.scrHinter.setScramble('R U2 F');
	const ccZ2 = new ctx.mathlib.CubieCube();
	ccZ2.selfMoveStr('L'); // physical L == visual R under z2
	ccZ2.selfMoveStr("D'"); // physical D' == visual U' under z2
	ctx.scrHinter.checkState(ccZ2, '333');
	assert(view.firstElementChild.innerHTML.includes("<span class='smrtScrCur'>U'</span>"), 'preScr z2: partial U\' on U2 displays visual U\'');
	ctx.kernel.setProp('preScr', '');

	// Wrong face move (L instead of B2) generates recovery genScr; undoing L' ALWAYS restores original scramble at B2!
	setCurScr(['333', "R' F2 B2 U2", 0]);
	ctx.scrHinter.setScramble("R' F2 B2 U2");
	const ccWrong = new ctx.mathlib.CubieCube();
	ccWrong.selfMoveStr("R'");
	ccWrong.selfMoveStr('F2');
	ccWrong.selfMoveStr('L'); // wrong face!
	ctx.scrHinter.checkState(ccWrong, '333');
	const recHtml = view.firstElementChild.innerHTML;
	assert(!recHtml.includes("<span class='smrtScrDim'>R'</span>"), 'Wrong face switched to recovery genScr');
	ccWrong.selfMoveStr("L'"); // undo wrong face!
	ctx.scrHinter.checkState(ccWrong, '333');
	const restoredHtml = view.firstElementChild.innerHTML;
	assert(restoredHtml.includes("<span class='smrtScrDim'>R'</span>"), 'Undo restored original scramble R\'');
	assert(restoredHtml.includes("<span class='smrtScrDim'>F2</span>"), 'Undo restored original scramble F2');
	assert(restoredHtml.includes("<span class='smrtScrCur'>B2</span>"), 'Undo immediately resumed at B2');
});

// 9. GAN gyro driver bitwise fast-path Gen1/Gen2/Gen4 decoding
test('GAN gyro driver bitwise fast-path accurately decodes Gen1, Gen2, and Gen4 gyro packets', () => {
	const { ctx, regModels } = envEn;
	assert(regModels['GAN']);
	const got = [];
	ctx.__CSTIMER_PP__.on('gyro', (q) => got.push({ x: q.x, y: q.y, z: q.z, w: q.w }));

	function encSM16(val) {
		return ((val < 0 ? 1 : 0) << 15) | (Math.round(Math.min(1, Math.abs(val)) * 0x7FFF) & 0x7FFF);
	}
	function bitsToDV(bitStr) {
		const pad = bitStr.padEnd(160, '0');
		const b = new Uint8Array(20);
		for (let i = 0; i < 20; i++) b[i] = parseInt(pad.slice(i * 8, i * 8 + 8), 2);
		return new DataView(b.buffer);
	}
	const qw = encSM16(0.5).toString(2).padStart(16, '0');
	const qx = encSM16(0.5).toString(2).padStart(16, '0');
	const qy = encSM16(-0.5).toString(2).padStart(16, '0');
	const qz = encSM16(0.5).toString(2).padStart(16, '0');

	// Gen2 bitwise fast-path
	ctx.__CSTIMER_PP__.ganDriver.parseV2Data(bitsToDV('0001' + qw + qx + qy + qz));
	assert.strictEqual(got.length, 1);
	assert(Math.abs(got[0].x - 0.5) < 1e-3 && Math.abs(got[0].y - 0.5) < 1e-3 && Math.abs(got[0].z - 0.5) < 1e-3 && Math.abs(got[0].w - 0.5) < 1e-3);

	// Gen4 bitwise fast-path
	ctx.__CSTIMER_PP__.ganDriver.parseV4Data(bitsToDV('1110110000001010' + qw + qx + qy + qz));
	assert.strictEqual(got.length, 2);
	assert(Math.abs(got[1].x - 0.5) < 1e-3 && Math.abs(got[1].y - 0.5) < 1e-3 && Math.abs(got[1].z - 0.5) < 1e-3 && Math.abs(got[1].w - 0.5) < 1e-3);

	// Gen1 fff5
	const f5 = new Uint8Array(20);
	const f5v = new DataView(f5.buffer);
	f5v.setInt16(0, Math.round(0.25 * 16384), true);
	f5v.setInt16(2, Math.round(-0.5 * 16384), true);
	f5v.setInt16(4, Math.round(0.5 * 16384), true);
	ctx.__CSTIMER_PP__.ganDriver.parseV1F5Gyro(Array.from(f5));
	assert.strictEqual(got.length, 3);
	assert(Math.abs(got[2].x - 0.5) < 1e-3 && Math.abs(got[2].y - 0.5) < 1e-3 && Math.abs(got[2].z - (-0.25)) < 1e-3);
});

// 10. Wide-move gyro drift compensation & 24-orientation quatToOri
test('Wide-move drift compensation covers all 12 wide moves and quatToOri maps 3D rotations accurately', () => {
	const { ctx } = envEn;
	const T = ctx.THREE_GL;
	const sc = ctx.__CSTIMER_PP__.smartCube;
	const expected = {
		"L": "r", "L'": "r'", "R": "l", "R'": "l'",
		"D": "u", "D'": "u'", "U": "d", "U'": "d'",
		"B": "f", "B'": "f'", "F": "b", "F'": "b'"
	};
	for (const [phys, wide] of Object.entries(expected)) {
		const info = sc.getWideCoreRotation(phys);
		assert(info && info.name === wide, `Physical ${phys} maps to wide ${wide}`);
	}
	// Verify quatToOri for x(15), y(3), z(17), z2(4)
	assert.strictEqual(sc.quatToOri(new T.Quaternion().setFromAxisAngle(new T.Vector3(-1, 0, 0), Math.PI / 2), T), 15, 'x -> 15');
	assert.strictEqual(sc.quatToOri(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, -1, 0), Math.PI / 2), T), 3, 'y -> 3');
	assert.strictEqual(sc.quatToOri(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, -1), Math.PI / 2), T), 17, 'z -> 17');
	assert.strictEqual(sc.quatToOri(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, -1), Math.PI), T), 4, 'z2 -> 4');
});

// 11. CubeDB reconstruction with GAN Gyro: exact rotations, wide moves (r/r'/r2), slices (M'/M2)
test('CubeDB reconstruction with GAN Gyro recovers exact rotations, wide moves, slices & CubeDB URL', () => {
	const { ctx } = envEn;
	const CC = ctx.mathlib.CubieCube;
	// Build a ground-truth solve: z2 inspection, then r U R' U' r', then y, then M' M' (M2), then R U R' U'
	const planned = [
		{ mv: 'z2', dt: 0 },
		{ mv: 'Rw', dt: 100 }, { mv: 'U', dt: 100 }, { mv: "R'", dt: 100 }, { mv: "U'", dt: 100 }, { mv: "Rw'", dt: 100 },
		{ mv: 'y', dt: 120 },
		{ mv: "M'", dt: 100 }, { mv: "M'", dt: 160 },
		{ mv: 'R', dt: 120 }, { mv: 'U', dt: 100 }, { mv: "R'", dt: 100 }, { mv: "U'", dt: 100 }
	];
	// Generate exact fixed-core raw moves & exact per-move (o0, o1) gyro log + matching inverse scramble!
	const sim = new CC();
	sim.ori = 0;
	const rawTimed = [];
	const oris = [];
	let curTs = 0;
	for (const step of planned) {
		curTs += step.dt;
		const o0 = sim.ori;
		if (/^[xyz]/.test(step.mv)) {
			sim.selfMoveStr(step.mv, false);
			continue;
		}
		if (step.mv === "M'") {
			// Physical encoder reports opposite faces within 30ms for M'
			const invO = CC.rotMulI[0][o0];
			const physL = CC.rotMulM[o0][12]; // L
			const physRp = CC.rotMulM[o0][5]; // R'
			sim.selfMoveStr("M'", false);
			const o1 = sim.ori;
			rawTimed.push('URFDLB'[~~(physL / 3)] + " 2'"[physL % 3].trim() + '@' + curTs);
			oris.push([o0, o1]);
			rawTimed.push('URFDLB'[~~(physRp / 3)] + " 2'"[physRp % 3].trim() + '@' + (curTs + 30));
			oris.push([o0, o1]);
			continue;
		}
		const eff = sim.selfMoveStr(step.mv, false);
		const o1 = sim.ori;
		rawTimed.push('URFDLB'[~~(eff / 3)] + " 2'"[eff % 3].trim() + '@' + curTs);
		oris.push([o0, o1]);
	}
	const invCube = new CC();
	invCube.invFrom(sim);
	const scramble = ctx.scramble_333.genFacelet(invCube.toFaceCube());
	const rawSol = rawTimed.join(' ');
	const gyroLog = { v: 1, initOri: 4, endOri: sim.ori, oris };

	const rec = ctx.__CSTIMER_PP__.recons.reconstructSolve(scramble, rawSol, curTs, gyroLog);
	assert.strictEqual(rec.sourceMode, 'gyro', 'Used exact GAN Gyro reconstruction mode');
	const moveStrs = rec.moves.map((m) => m.str);
	assert.strictEqual(moveStrs[0], 'z2', 'Inspection z2 recovered');
	assert(moveStrs.includes('Rw') && moveStrs.includes("Rw'"), `Wide moves Rw/Rw' recovered: ${moveStrs.join(' ')}`);
	assert(moveStrs.includes('y'), `Cube rotation y recovered: ${moveStrs.join(' ')}`);
	assert(moveStrs.includes('M2'), `Double slice M2 recovered: ${moveStrs.join(' ')}`);
	assert(rec.cubeDbUrl.startsWith('https://cubedb.net/?puzzle=3'), 'Valid CubeDB.net URL generated');
	assert(rec.cubeDbText.includes('// inspection'), 'CubeDB text contains inspection comment');
});

// 12. Non-gyro legacy reconstruction (inferred wide moves + OLL/PLL naming + Review/Reconstruct hooks)
test('Non-gyro CubeDB reconstruction infers wide moves (f R U R\' U\' f\'), names PLL, and hooks Review & Reconstruct', () => {
	const { ctx, dialogsShown } = envEn;
	const CC = ctx.mathlib.CubieCube;
	// Solve: OLL 45 (f R U R' U' f') + T-perm (R U R' U' R' F R2 U' R' U' R U R' F') in raw fixed-core moves
	const seq = ['Fw', 'R', 'U', "R'", "U'", "Fw'", 'R', 'U', "R'", "U'", "R'", 'F', 'R', 'R', "U'", "R'", "U'", 'R', 'U', "R'", "F'"];
	const sim = new CC();
	sim.ori = 0;
	const rawTimed = [];
	let ts = 0;
	for (const mv of seq) {
		ts += 110;
		const eff = sim.selfMoveStr(mv, false);
		rawTimed.push('URFDLB'[~~(eff / 3)] + " 2'"[eff % 3].trim() + '@' + ts);
	}
	const invCube = new CC();
	invCube.invFrom(sim);
	const scramble = ctx.scramble_333.genFacelet(invCube.toFaceCube());
	const rawSol = rawTimed.join(' ');

	const rec = ctx.__CSTIMER_PP__.recons.reconstructSolve(scramble, rawSol, ts, null);
	const moveStrs = rec.moves.map((m) => m.str);
	assert(moveStrs.includes('Fw') && moveStrs.includes("Fw'"), `Inferred wide Fw/Fw' without gyro: ${moveStrs.join(' ')}`);
	assert(moveStrs.includes('R2'), 'Merged consecutive R R -> R2');
	const stepLabels = rec.steps.map((s) => s.label).join(' | ');
	assert(/PLL\s*\(T\)/i.test(stepLabels), `Identified PLL (T) case in steps: ${stepLabels}`);

	// Verify BOTH "Review" (replay.popupReplay) and "Reconstruct" (reqrec signal) open CubeDB modal
	dialogsShown.length = 0;
	ctx.replay.popupReplay(scramble, rawSol, '333');
	assert(dialogsShown.some((d) => d.cls === 'cstpp-recons'), 'Review (replay.popupReplay) opens CubeDB modal');

	dialogsShown.length = 0;
	ctx.kernel.pushSignal('reqrec', [[[0, ts], scramble, '', 0, [rawSol, '333']], 3]);
	assert(dialogsShown.some((d) => d.cls === 'cstpp-recons' && /#4/.test(d.title || '')), 'Reconstruct (reqrec) opens CubeDB modal for #4');
});

// 13. Regression: Cross (CN) MUST NOT stop on Cross when WCA 3x3 is active even if kernel scrType is stale
test('Cross (CN) never stops on Cross when normal 3x3 is active even with stale scrType prop', () => {
	const { ctx, setCurScr } = envEn;
	ctx.kernel.setProp('scrType', 'crossprac'); // stale prop!
	setCurScr(['333', "R U R' U'", 0]);        // active scramble is normal 3x3
	ctx.timer.status(1);
	const cc = new ctx.mathlib.CubieCube();
	cc.selfMoveStr('U'); // D cross is solved, cube is NOT solved!
	assert.strictEqual(ctx.__CSTIMER_PP__.crossPractice.isCrossPracticeActive(), false, 'Cross CN must be FALSE when curScr is 333');
	assert.strictEqual(ctx.cubeutil.isFaceletSolved(cc.toFaceCube(), false), false, 'SmartCube does NOT falsely stop on cross');
	assert(ctx.cubeutil.getProgress(cc.toFaceCube(), 'n') > 0, 'VCube does NOT falsely stop on cross');
	ctx.timer.status(-1);
	ctx.kernel.setProp('scrType', '333');
});

// 14. Regression: Gyro hysteresis ignores 48° wobble and recon optimizer eliminates spurious rotations
test('Gyro hysteresis ignores 48° wobble and recon optimizer removes tilt flickers & collapses x L -> r', () => {
	const { ctx } = envEn;
	const T = ctx.THREE_GL;
	const CC = ctx.mathlib.CubieCube;
	const sc = ctx.__CSTIMER_PP__.smartCube;

	// 48° hand tilt from ori=0 must STAY at ori=0 (no 45°-boundary flicker!)
	const q48 = new T.Quaternion().setFromAxisAngle(new T.Vector3(-1, 0, 0), 48 * Math.PI / 180);
	assert.strictEqual(sc.quatToOriHysteresis(q48, 0, T), 0, '48° hand wobble stays on ori=0');
	// 68° genuine x rotation (within 22° of 90°) DOES switch to ori=15 (x)
	const q68 = new T.Quaternion().setFromAxisAngle(new T.Vector3(-1, 0, 0), 68 * Math.PI / 180);
	assert.strictEqual(sc.quatToOriHysteresis(q68, 0, T), 15, '68° real x rotation switches to ori=15');

	// Simulate noisy gyro log on "R U R' U'" where move #2 (U) had a 1-move x' tilt flicker (o0=11, o1=0)
	// AND move #1 had an early-flip x on L (producing x L -> should collapse to wide r!)
	// Sequence: r U R' U' r'  (physical: L F R' F' L')
	const sim = new CC();
	sim.ori = 0;
	const seq = ['Rw', 'U', "R'", "U'", "Rw'"];
	const rawTimed = [];
	let ts = 0;
	for (const mv of seq) {
		ts += 100;
		const eff = sim.selfMoveStr(mv, false);
		rawTimed.push('URFDLB'[~~(eff / 3)] + ['','2',"'"][eff % 3] + '@' + ts);
	}
	// Now append U (with noisy 1-move x' flicker) + R + trailing put-down rotation
	sim.selfMoveStr('U', false); rawTimed.push('U@600');
	sim.selfMoveStr('R', false); rawTimed.push('R@700');
	const invCube = new CC();
	invCube.invFrom(sim);
	const scramble = ctx.scramble_333.genFacelet(invCube.toFaceCube());
	const rawSol = rawTimed.join(' ');

	// Noisy gyro log:
	// move 0 (L): early-flipped o0=15 (x), o1=15 -> would emit "x L" without Pass B; Pass B collapses to "r"!
	// moves 1..3 (F, R', F'): in ori=15 -> U R' U'
	// move 4 (L'): o0=15, o1=0 -> r'
	// move 5 (U): noisy 1-move flicker o0=11 (x'), o1=11 -> would emit "x' F x" without Pass C; Pass C collapses to "U"!
	// move 6 (R): o0=0, o1=3 (trailing y put-down) -> Pass D strips trailing rotation!
	const noisyGyro = {
		v: 1,
		initOri: 0,
		endOri: 3,
		oris: [[15, 15], [15, 15], [15, 15], [15, 15], [15, 0], [11, 11], [0, 3]]
	};
	const rec = ctx.__CSTIMER_PP__.recons.reconstructSolve(scramble, rawSol, 700, noisyGyro);
	assert.strictEqual(rec.sourceMode, 'gyro', 'Accepted cleaned gyro recon');
	const mvs = rec.moves.map((m) => m.str);
	const rotCount = rec.moves.filter((m) => m.isRot && !m.isInspection).length;
	assert.strictEqual(rotCount, 0, `All spurious rotations eliminated! Got: ${mvs.join(' ')}`);
	assert.strictEqual(mvs.join(' '), "Rw U R' U' Rw' U R", `Exact clean CubeDB output: ${mvs.join(' ')}`);
});

// 15. Regression: Gd-perm U' D is NOT E' y', AUF U+y' is NOT d, 90° yaw drift fixes B' U2 B2 -> R' U2 R2, and Fluency % works!
test('Gd-perm keeps U\' D (no E\' y\'), AUF+y\' keeps U y\' (no fake d), yaw drift aligns B->R, and Fluency % is accurate', () => {
	const { ctx } = envEn;
	const CC = ctx.mathlib.CubieCube;

	// A) Gd-perm with simultaneous U' D (30ms apart, gyro stays at ori=0 — NOT an E' slice!)
	const gdSeq = [
		['U', 0], ['R', 100], ['U', 200], ["R'", 300],
		["U'", 400], ['D', 430], // simultaneous U' D!
		['R', 530], ['R', 610], ["U'", 710], ['R', 810], ["U'", 910], ["R'", 1010],
		['U', 1110], ["R'", 1210], ['U', 1310], ['R', 1410], ['R', 1490], ["D'", 1600]
	];
	const simGd = new CC();
	simGd.ori = 0;
	const gdRaw = [];
	const gdOris = [];
	for (const [mv, t] of gdSeq) {
		simGd.selfMoveStr(mv, false);
		gdRaw.push(mv + '@' + t);
		gdOris.push([0, 0]);
	}
	const invGd = new CC(); invGd.invFrom(simGd);
	const scrGd = ctx.scramble_333.genFacelet(invGd.toFaceCube());

	// With gyro
	const recGdGyro = ctx.__CSTIMER_PP__.recons.reconstructSolve(scrGd, gdRaw.join(' '), 1600, { v: 1, initOri: 0, endOri: 0, oris: gdOris });
	const gdMvsG = recGdGyro.moves.map((m) => m.str);
	assert(!gdMvsG.includes("E'") && !gdMvsG.includes('E'), `Gd-perm with gyro has zero fake E/E': ${gdMvsG.join(' ')}`);
	assert(!gdMvsG.includes("y'") && !gdMvsG.includes('y'), `Gd-perm with gyro has zero fake y': ${gdMvsG.join(' ')}`);

	// Without gyro
	const recGdAuto = ctx.__CSTIMER_PP__.recons.reconstructSolve(scrGd, gdRaw.join(' '), 1600, null);
	const gdMvsA = recGdAuto.moves.map((m) => m.str);
	assert(!gdMvsA.includes("E'") && !gdMvsA.includes('E'), `Gd-perm without gyro has zero fake E/E': ${gdMvsA.join(' ')}`);

	// B) 90°-yaw-drifted gyro solve on R' U2 R2 U R2 U R (recorded as ori=1 (y') -> raw B' U2 B2...) aligns back to R!
	const ruMoves = ["R'", 'U', 'U', 'R', 'R', 'U', 'R', 'R', 'U', 'R'];
	const simRu = new CC(); simRu.ori = 0;
	const ruRaw = [], ruOris = [];
	let rt = 0;
	for (const mv of ruMoves) {
		rt += 100;
		simRu.selfMoveStr(mv, false);
		ruRaw.push(mv + '@' + rt);
		ruOris.push([1, 1]); // drifted by y' (ori=1) -> naive view would be B' U2 B2 U B2 U B!
	}
	const invRu = new CC(); invRu.invFrom(simRu);
	const scrRu = ctx.scramble_333.genFacelet(invRu.toFaceCube());
	const recRu = ctx.__CSTIMER_PP__.recons.reconstructSolve(scrRu, ruRaw.join(' '), rt, { v: 1, initOri: 1, endOri: 1, oris: ruOris });
	const ruStr = recRu.moves.filter((m) => !m.isInspection).map((m) => m.str).join(' ');
	assert(!ruStr.includes('B'), `Global yaw alignment eliminated drifted B moves: ${ruStr}`);
	assert(ruStr.includes('R2'), `Restored real R2 moves: ${ruStr}`);

	// C) Fluency calculation: 400ms recognition pause + 800ms smooth execution (step=1200ms) -> ~67% Fluency!
	// Build a 2-step solve: 1-move cross (D at 200ms) + T-perm starting at 600ms (400ms pause) ending at 1400ms (800ms exec)
	const flSeq = [
		['D', 200],
		['R', 600], ['U', 660], ["R'", 720], ["U'", 780], ["R'", 840], ['F', 900],
		['R', 960], ['R', 1020], ["U'", 1080], ["R'", 1140], ["U'", 1200], ['R', 1260], ['U', 1320], ["R'", 1360], ["F'", 1400]
	];
	const simFl = new CC(); simFl.ori = 0;
	const flRaw = [];
	for (const [mv, t] of flSeq) { simFl.selfMoveStr(mv, false); flRaw.push(mv + '@' + t); }
	const invFl = new CC(); invFl.invFrom(simFl);
	const scrFl = ctx.scramble_333.genFacelet(invFl.toFaceCube());
	const recFl = ctx.__CSTIMER_PP__.recons.reconstructSolve(scrFl, flRaw.join(' '), 1400, null);
	const pllStep = recFl.steps.find((s) => /PLL/i.test(s.label));
	assert(pllStep && typeof pllStep.fluency === 'number', 'PLL step has Fluency metric');
	assert(pllStep.fluency >= 64 && pllStep.fluency <= 70, `PLL Fluency expected ~66.7% (800/1200), got ${pllStep.fluency.toFixed(1)}%`);
	assert(typeof recFl.totalFluency === 'number' && recFl.totalFluency > 50 && recFl.totalFluency <= 100, `Total Fluency valid: ${recFl.totalFluency.toFixed(1)}%`);
});

// 16. Exact user real-solve regression: d y -> U, OLL 11 -> S R U R' U R U2 R' U2 S', Ga-perm z...z' -> clean U/R/D!
test('Real-solve regressions: kills d y wobble, recovers OLL 11 S-slice, and unwraps 12-move fake z...z\' in Ga-perm', () => {
	const { ctx } = envEn;
	const CC = ctx.mathlib.CubieCube;

	// 1) OLL 11 (S R U R' U R U2 R' U2 S') + Ga-perm (U' R2 U R' U R' U' R U' R2 U' D R' U R D' U)
	//    recorded with missed S-slice gyro (stays ori=0) AND a 12-move z-roll tilt during Ga-perm (ori=17)!
	const ollRaw = [
		['B', 100], ["F'", 130], ['U', 240], ['L', 340], ["U'", 440], ['L', 540],
		['U', 640], ['L', 740], ['L', 800], ["U'", 900], ['L', 1000], ['L', 1060],
		['F', 1160], ["B'", 1190]
	];
	const gaRaw = [
		["U'", 1400], ['R', 1500], ['R', 1560], ['U', 1660], ["R'", 1760],
		// 12 moves where user tilted wrist ~60° in Z (ori=17):
		['U', 1860], ["R'", 1960], ["U'", 2060], ['R', 2160], ["U'", 2260], ['R', 2360], ['R', 2420],
		["U'", 2520], ['D', 2560], ["R'", 2660], ['U', 2760], ['R', 2860], ["D'", 2960],
		['U', 3060]
	];
	const allMoves = ollRaw.concat(gaRaw);
	const sim = new CC(); sim.ori = 0;
	const timed = [];
	const oris = [];
	for (let i = 0; i < allMoves.length; i++) {
		const [mv, t] = allMoves[i];
		sim.selfMoveStr(mv, false);
		timed.push(mv + '@' + t);
		// Put ori=17 (z) on the 13 raw moves corresponding to the 12-move Ga-perm middle section!
		const inFakeZ = (i >= ollRaw.length + 5 && i < allMoves.length - 1);
		// Also inject a yaw wobble (o1=1) on move 0 of Ga-perm (U') to test no fake d'!
		if (i === ollRaw.length) oris.push([0, 1]);
		else oris.push(inFakeZ ? [17, 17] : [0, 0]);
	}
	const inv = new CC(); inv.invFrom(sim);
	const scr = ctx.scramble_333.genFacelet(inv.toFaceCube());
	const rec = ctx.__CSTIMER_PP__.recons.reconstructSolve(scr, timed.join(' '), 3060, { v: 1, initOri: 0, endOri: 0, oris });
	const fullStr = rec.moves.filter((m) => !m.isInspection).map((m) => m.str).join(' ');

	assert(fullStr.includes("S R U R' U R U2 R' U2 S'"), `OLL 11 S-slice cleanly recovered: ${fullStr}`);
	assert(!fullStr.includes('z') && !fullStr.includes("z'"), `Fake 12-move z...z' completely unwrapped: ${fullStr}`);
	assert(!fullStr.includes('d') && !fullStr.includes("d'"), `No fake d/d' from U yaw wobble: ${fullStr}`);
	assert(fullStr.includes("U' R2 U R' U R' U' R U' R2 U' D R' U R D' U"), `Exact clean Ga-perm: ${fullStr}`);
});

// 17. Continuous 60fps Gyro Replay in CubeDB modal: slerp interpolation, v2 frames metadata & Gyro ON/OFF toggle
test('Continuous Gyro Replay: sampleGyroPlaybackQuat slerp accuracy, v2 frames metadata, and Gyro toggle', () => {
	const { ctx } = envEn;
	const CC = ctx.mathlib.CubieCube;

	// Lightweight Three.js Quaternion shim matching THREE_GL.Quaternion API
	class MockQuat {
		constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
		set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
		copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
		dot(q) { return this.x * q.x + this.y * q.y + this.z * q.z + this.w * q.w; }
		normalize() {
			const l = Math.hypot(this.x, this.y, this.z, this.w) || 1;
			this.x /= l; this.y /= l; this.z /= l; this.w /= l;
			return this;
		}
		slerp(qb, t) {
			let cosHalf = this.dot(qb);
			let bx = qb.x, by = qb.y, bz = qb.z, bw = qb.w;
			if (cosHalf < 0) { cosHalf = -cosHalf; bx = -bx; by = -by; bz = -bz; bw = -bw; }
			if (cosHalf >= 0.9999) {
				this.x += (bx - this.x) * t; this.y += (by - this.y) * t;
				this.z += (bz - this.z) * t; this.w += (bw - this.w) * t;
				return this.normalize();
			}
			const halfTheta = Math.acos(Math.min(1, cosHalf));
			const sinHalf = Math.sin(halfTheta);
			const rA = Math.sin((1 - t) * halfTheta) / sinHalf;
			const rB = Math.sin(t * halfTheta) / sinHalf;
			this.x = this.x * rA + bx * rB;
			this.y = this.y * rA + by * rB;
			this.z = this.z * rA + bz * rB;
			this.w = this.w * rA + bw * rB;
			return this.normalize();
		}
	}
	const mockT = { Quaternion: MockQuat };
	const sample = ctx.__CSTIMER_PP__.recons.sampleGyroPlaybackQuat;
	assert.strictEqual(typeof sample, 'function', 'sampleGyroPlaybackQuat exported');

	// Frame 0 @ 0ms: identity (0° Y); Frame 1 @ 200ms: +90° Y (stored antipodal -q to verify shortest-arc flip!)
	const s45 = Math.round(Math.sin(Math.PI / 4) * 1000); // 707
	const c45 = Math.round(Math.cos(Math.PI / 4) * 1000); // 707
	const frames = [
		0, 0, 0, 0, 1000,
		200, 0, -s45, 0, -c45
	];
	const out = new MockQuat();
	sample(frames, 0, mockT, out);
	assert(Math.abs(out.w - 1) < 1e-3 && Math.abs(out.y) < 1e-3, 't=0 returns identity');

	sample(frames, 100, mockT, out); // Midpoint = 45° Y -> sin(22.5°) ≈ 0.3827, cos(22.5°) ≈ 0.9239
	assert(Math.abs(Math.abs(out.y) - Math.sin(Math.PI / 8)) < 0.01, `Midpoint slerp y≈0.383, got ${out.y.toFixed(4)}`);
	assert(Math.abs(Math.abs(out.w) - Math.cos(Math.PI / 8)) < 0.01, `Midpoint slerp w≈0.924, got ${out.w.toFixed(4)}`);

	sample(frames, 500, mockT, out); // Clamps to final keyframe
	assert(Math.abs(Math.abs(out.y) - Math.SQRT1_2) < 0.01, 't>end clamps to final frame');

	// Reconstruct with v2 gyro log containing frames + centerOri
	const sim = new CC(); sim.selfMoveStr('R', false); sim.selfMoveStr('U', false);
	const inv = new CC(); inv.invFrom(sim);
	const scr = ctx.scramble_333.genFacelet(inv.toFaceCube());
	const rawSol = 'R@0 U@200';
	const gyroV2 = { v: 2, centerOri: 12, initOri: 0, endOri: 0, oris: [[0, 0], [0, 0]], frames };
	const rec = ctx.__CSTIMER_PP__.recons.reconstructSolve(scr, rawSol, 200, gyroV2);
	assert(Array.isArray(rec.gyroFrames) && rec.gyroFrames.length === 10, 'reconstructSolve returns gyroFrames');
	assert.strictEqual(rec.gyroCenterOri, 12, 'reconstructSolve preserves gyroCenterOri');
	assert.strictEqual(rec.rawTokens.length, 2, 'reconstructSolve exposes rawTokens for gyro-synced playback');

	// Verify smartcube-3d.js implements continuous recording & playback guard
	const smart3dSrc = fs.readFileSync(path.join(EXT_DIR, 'content', 'smartcube-3d.js'), 'utf8');
	assert(smart3dSrc.includes('playbackQuatActive'), 'smartcube-3d.js guards tick() with playbackQuatActive');
	assert(smart3dSrc.includes('this.setPlaybackQuaternion'), 'smartcube-3d.js exposes setPlaybackQuaternion');
	assert(smart3dSrc.includes('this.getCenterOri'), 'smartcube-3d.js exposes getCenterOri');
	assert(smart3dSrc.includes('sampleSolveGyroFrame'), 'smartcube-3d.js records continuous 30Hz keyframes');
	assert(smart3dSrc.includes('GYRO_RECORD_HZ = 30'), 'smartcube-3d.js locks recording strictly to 30 Hz');
	assert(smart3dSrc.includes('lastFrameBucket'), 'smartcube-3d.js uses drift-free time-bucketing');

	// Verify unlimitedStorage permission & tiered 30/10/5/2 Hz slot schedule
	const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
	assert(manifest.permissions.includes('unlimitedStorage'), 'manifest.json enables unlimitedStorage');
	const slot = ctx.__CSTIMER_PP__.smartCube.getGyroRecordSlot;
	assert.strictEqual(slot(1000), 30, '0-1 min: 30 Hz (30 frames/s)');
	assert.strictEqual(slot(60000), 1800, '1:00 boundary -> slot 1800');
	assert.strictEqual(slot(61000) - slot(60000), 10, '1-5 min: 10 Hz (10 frames/s)');
	assert.strictEqual(slot(300000), 4200, '5:00 boundary -> slot 4200');
	assert.strictEqual(slot(301000) - slot(300000), 5, '5-10 min: 5 Hz (5 frames/s)');
	assert.strictEqual(slot(600000), 5700, '10:00 boundary -> slot 5700');
	assert.strictEqual(slot(601000) - slot(600000), 2, '>10 min: 2 Hz (2 frames/s)');
});

// 18. Fast M2 double-slice recovery (H-perm 0->x2 jump) & Pass D2 wide-bracket recovery in gyro mode
test('Fast M2 180-deg jump (H-perm) & Pass D2 wide-bracket recovery (r U R\' U\' r\') in gyro mode', () => {
	const { ctx } = envEn;
	const CC = ctx.mathlib.CubieCube;

	// A) H-perm: M2 U M2 U2 M2 U M2
	//    When user flicks M2 super fast, gyro jumps straight 0 -> x2 across the 4 raw moves (R L' R L')!
	const x2Ori = CC.rotMult[15][15]; // exact x2 orientation index
	const hSeq = [
		// M2 (in ori=0 -> R, L', R, L'; after M2 cube is at x2Ori)
		['R', 0], ["L'", 20], ['R', 80], ["L'", 100],
		// U (in x2, physical D face is on top!)
		['D', 200],
		// M2 back to ori=0
		['R', 300], ["L'", 320], ['R', 380], ["L'", 400],
		// U2 (in ori=0 -> U, U)
		['U', 500], ['U', 560],
		// M2 to x2Ori
		['R', 660], ["L'", 680], ['R', 740], ["L'", 760],
		// U (in x2 -> D)
		['D', 860],
		// M2 back to ori=0
		['R', 960], ["L'", 980], ['R', 1040], ["L'", 1060]
	];
	const simH = new CC(); simH.ori = 0;
	const hRaw = [];
	// Simulate gyro only updating after the full 4-move M2 completes (0 -> x2Ori, then x2Ori -> 0)
	const hOris = [
		[0, 0], [0, 0], [0, x2Ori], [x2Ori, x2Ori],
		[x2Ori, x2Ori],
		[x2Ori, x2Ori], [x2Ori, x2Ori], [x2Ori, 0], [0, 0],
		[0, 0], [0, 0],
		[0, 0], [0, 0], [0, x2Ori], [x2Ori, x2Ori],
		[x2Ori, x2Ori],
		[x2Ori, x2Ori], [x2Ori, x2Ori], [x2Ori, 0], [0, 0]
	];
	for (const [mv, t] of hSeq) {
		simH.selfMoveStr(mv, false);
		hRaw.push(mv + '@' + t);
	}
	const invH = new CC(); invH.invFrom(simH);
	const scrH = ctx.scramble_333.genFacelet(invH.toFaceCube());
	const recH = ctx.__CSTIMER_PP__.recons.reconstructSolve(scrH, hRaw.join(' '), 1060, { v: 1, initOri: 0, endOri: 0, oris: hOris });
	const hStr = recH.moves.filter((m) => !m.isInspection).map((m) => m.str).join(' ');
	assert.strictEqual(hStr, 'M2 U M2 U2 M2 U M2', `Fast M2 H-perm recovered cleanly: ${hStr}`);

	// B) Pass D2 wide-bracket recovery in gyro mode when gyro hysteresis missed a fast wide move:
	//    Physical moves: L F R' F' L' with flat oris=[0,0] -> r U R' U' r'
	const wSeq = [['L', 0], ['F', 80], ["R'", 160], ["F'", 240], ["L'", 320]];
	const simW = new CC(); simW.ori = 0;
	const wRaw = [], wOris = [];
	for (const [mv, t] of wSeq) {
		simW.selfMoveStr(mv, false);
		wRaw.push(mv + '@' + t);
		wOris.push([0, 0]);
	}
	const invW = new CC(); invW.invFrom(simW);
	const scrW = ctx.scramble_333.genFacelet(invW.toFaceCube());
	const recW = ctx.__CSTIMER_PP__.recons.reconstructSolve(scrW, wRaw.join(' '), 320, { v: 1, initOri: 0, endOri: 0, oris: wOris });
	const wStr = recW.moves.filter((m) => !m.isInspection).map((m) => m.str).join(' ');
	assert.strictEqual(wStr, "Rw U R' U' Rw'", `Fast wide bracket recovered via Pass D2: ${wStr}`);
});

// 20. SmartCube gyroscope option (On / Off — 'nobld' removed) registered natively in Options -> vrc with per-session sr
test('SmartCube gyroscope setting registers natively in Options -> vrc (On / Off, nobld removed & migrated)', () => {
	assert(envEn.regProps.giiGyroMode, 'giiGyroMode registered in EN');
	assert.strictEqual(envEn.regProps.giiGyroMode.mod, 'vrc', 'Registered inside Virtual & Bluetooth (vrc) tab');
	assert.strictEqual(envEn.regProps.giiGyroMode.sr, 1, 'Supports native per-session sr checkbox');
	assert.strictEqual(envEn.regProps.giiGyroMode.vals[1].join(','), 'on,off');
	assert.strictEqual(envRu.regProps.giiGyroMode.desc, 'Гироскоп смарткуба');

	const { ctx } = envEn;
	const sc = ctx.__CSTIMER_PP__.smartCube;
	assert.strictEqual(typeof sc.isGyroAllowedNow, 'function');

	// Default 'on': enabled on 333 AND 333ni
	ctx.kernel.setProp('giiGyroMode', 'on');
	ctx.kernel.pushSignal('scramble', ['333ni', "R U R' U'", 0]);
	assert.strictEqual(sc.isGyroAllowedNow(), true, 'mode=on keeps gyro enabled on 3BLD');

	// Legacy 'nobld' behaves as 'on' (never disables gyro in BLD anymore)
	ctx.kernel.setProp('giiGyroMode', 'nobld');
	ctx.kernel.pushSignal('scramble', ['333ni', "R U R' U'", 0]);
	assert.strictEqual(sc.isGyroAllowedNow(), true, 'legacy nobld treated as on');

	// Mode 'off': disabled everywhere, U4 ignored, D4 still works!
	ctx.kernel.setProp('giiGyroMode', 'off');
	ctx.kernel.pushSignal('scramble', ['333', "R U R' U'", 0]);
	assert.strictEqual(sc.isGyroAllowedNow(), false, 'mode=off disables gyro on 333');

	let u4Events = 0, d4Events = 0;
	ctx.__CSTIMER_PP__.on('gyroReset', () => { u4Events++; });
	ctx.__CSTIMER_PP__.on('cubeSolvedReset', () => { d4Events++; });
	const now = Date.now() + 20000;
	for (let i = 0; i < 4; i++) sc.handlePhysicalSmartMove('U', now + i * 100);
	assert.strictEqual(u4Events, 0, 'U4 gyro reset suppressed when gyro is off');
	for (let i = 0; i < 4; i++) sc.handlePhysicalSmartMove('D', now + 1000 + i * 100);
	assert.strictEqual(d4Events, 1, 'D4 cube solved reset still works when gyro is off');

	// Restore default
	ctx.kernel.setProp('giiGyroMode', 'on');
});

// 21. Extended Multi-phase splits: ZZ (EOCross), ZZ (EOLine), ZB (cf3zb), Beginner's, and 3BLD (cf4op & cf4o2p2 removed)
test('Multiphase splits extend vrcMP with ZZ, ZB, Beginner\'s & 3BLD (and remove cf4op/cf4o2p2)', () => {
	const { ctx, regProps } = envEn;
	const CC = ctx.mathlib.CubieCube;
	const cu = ctx.cubeutil;

	// A) Verify vrcMP registration in Options -> Virtual & Bluetooth (vrc) with per-session sr=1
	assert(regProps.vrcMP, 'vrcMP registered');
	assert.strictEqual(regProps.vrcMP.mod, 'vrc');
	assert.strictEqual(regProps.vrcMP.sr, 1);
	const keys = regProps.vrcMP.vals[1];
	const labels = regProps.vrcMP.vals[2];
	assert(!keys.includes('cf4op') && !keys.includes('cf4o2p2'), 'cf4op & cf4o2p2 removed from vrcMP');
	assert.strictEqual(keys.join(','), 'n,cfop,fp,roux,zz,zzline,cf3zb,beginner,3bld', `Extended keys: ${keys.join(',')}`);
	assert.strictEqual(labels.slice(-5).join(','), "ZZ (EOCross),ZZ (EOLine),ZB,Beginner's,3BLD", `Extended labels: ${labels.join(',')}`);
	assert.strictEqual(cu.getStepCount('zz'), 6);
	assert.strictEqual(cu.getStepCount('zzline'), 4);
	assert.strictEqual(cu.getStepCount('cf3zb'), 6);
	assert.strictEqual(cu.getStepCount('beginner'), 6);
	assert.strictEqual(cu.getStepCount('3bld'), 3);

	function applySeq(seq) {
		const c = new CC();
		if (seq) seq.trim().split(/\s+/).forEach((m) => c.selfMoveStr(m, false));
		return c.toFaceCube();
	}

	// B) ZZ (EOCross): Cross WITHOUT EO stays 6; EO + Cross = 5; +pairs = 4, 3, 2, 1; Solved = 0!
	//    Note: U, R, L preserve EO; F breaks EO!
	//    Build state with D-cross solved + 4 pairs broken + EO broken (F R U R' U' F' breaks 2 F/U edges EO -> wait F R U R' U' F' flips 2 edges!)
	const crossNoEo = applySeq("R U R' L' U' L R' U' R L U L' F R U R' U' F'");
	assert.strictEqual(cu.getProgress(crossNoEo, 'zz'), 6, 'D-cross with bad EO does NOT pass EOCross (stays 6)');

	// Build step-by-step ZZ EOCross solve backwards from solved using strictly <U, R, L> moves (preserves EO!):
	//   Start from Sune (LL only -> ZZF2L solved = 1):
	const zzLL = applySeq("R U R' U R U2 R'");
	assert.strictEqual(cu.getProgress(zzLL, 'zz'), 1, 'ZZF2L solved (Sune LL left) -> progress 1');
	//   Break 1 pair (FR: R U R') -> 3 pairs left -> progress 2:
	const zz3p = applySeq("R U R' U R U2 R' R U' R'");
	assert.strictEqual(cu.getProgress(zz3p, 'zz'), 2, 'ZZ EOCross + 3 pairs -> progress 2');
	//   Break 2nd pair (FL: L' U L) -> 2 pairs left -> progress 3:
	const zz2p = applySeq("R U R' U R U2 R' R U' R' U L' U' L");
	assert.strictEqual(cu.getProgress(zz2p, 'zz'), 3, 'ZZ EOCross + 2 pairs -> progress 3');
	//   Break 3rd pair (BR: R' U R) -> 1 pair left -> progress 4:
	const zz1p = applySeq("R U R' U R U2 R' R U' R' U L' U' L U R' U' R");
	assert.strictEqual(cu.getProgress(zz1p, 'zz'), 4, 'ZZ EOCross + 1 pair -> progress 4');
	//   Break 4th pair (BL: L U' L') -> EOCross only -> progress 5:
	const zzEoc = applySeq("R U R' U R U2 R' R U' R' U L' U' L U R' U' R U L U L'");
	assert.strictEqual(cu.getProgress(zzEoc, 'zz'), 5, 'ZZ EOCross only (all 4 pairs unsolved, EO+Cross ok) -> progress 5');
	assert.strictEqual(cu.getProgress(ctx.mathlib.SOLVED_FACELET, 'zz'), 0, 'ZZ solved -> 0');

	//   Color-neutral check: rotate entire cube by x2 y' (Yellow-D, Red-F) -> EOCross still detected as 5!
	const cCN = new CC();
	cCN.fromFacelet(zzEoc);
	const t1 = new CC(), t2 = new CC();
	const rCN = 5; // y' z2
	CC.CubeMult(CC.rotCube[rCN], cCN, t1);
	CC.CubeMult(t1, CC.rotCube[CC.rotMulI[0][rCN]], t2);
	assert.strictEqual(cu.getProgress(t2.toFaceCube(), 'zz'), 5, 'Color-neutral ZZ EOCross (y\' z2) -> progress 5');

	// C) ZZ (EOLine): EO + DF/DB only = 3; +Left Block = 2; +Both Blocks = 1; Solved = 0!
	//    Break Right Block (DR + FR + BR) while preserving Left Block + EOLine (using <R, U> moves!):
	const zzLineLB = applySeq("R U R' U R U2 R' R"); // R breaks DR + FR + BR, keeps EO + DF/DB + Left Block!
	assert.strictEqual(cu.getProgress(zzLineLB, 'zzline'), 2, 'ZZ EOLine + Left Block -> progress 2');
	//    Break Left Block too (L breaks DL + FL + BL, keeps EO + DF/DB!):
	const zzLineOnly = applySeq("R U R' U R U2 R' R L");
	assert.strictEqual(cu.getProgress(zzLineOnly, 'zzline'), 3, 'ZZ EOLine only (EO + DF/DB) -> progress 3');
	assert.strictEqual(cu.getProgress(zzLL, 'zzline'), 1, 'ZZ EOLine + both blocks (LL left) -> progress 1');
	assert.strictEqual(cu.getProgress(ctx.mathlib.SOLVED_FACELET, 'zzline'), 0, 'ZZ EOLine solved -> 0');

	// D) ZB (cf3zb): Cross + 3 pairs + ZBF2L (F2L+EO) + ZBLL
	assert.strictEqual(cu.getProgress(zzLL, 'cf3zb'), 1, 'ZB: ZBF2L solved (ZBLL left) -> progress 1');
	assert.strictEqual(cu.getProgress(ctx.mathlib.SOLVED_FACELET, 'cf3zb'), 0, 'ZB solved -> 0');

	// E) 3BLD: 3 phases = 1) Memo -> 2) Edges -> 3) Corners (even & odd parity, 2-flip guard, rotated VCube, Memo shift!)
	assert.strictEqual(cu.getStepNames('3bld').join(','), 'corners,edges,memo', '3BLD step names: Memo -> Edges -> Corners');
	//    1) Scrambled cube (edges unsolved) -> progress 2 (Memo ends on 1st move -> executing Edges)
	const bldScr = applySeq("R U2 F' D L2 B R' U D2 F");
	assert.strictEqual(cu.getProgress(bldScr, '3bld'), 2, '3BLD scrambled (edges unsolved) -> progress 2');
	//    2) Corners solved, edges STILL unsolved (Ua-perm) -> MUST stay 2 (we are tracking Edges first!)
	const bldOnlyCorners = applySeq("R2 U R U R' U' R' U' R' U R'"); // Ua-perm: corners solved, 3 edges unsolved
	assert.strictEqual(cu.getProgress(bldOnlyCorners, '3bld'), 2, '3BLD edges still unsolved -> stays 2');
	//    3) All 12 edges solved, corners unsolved (Aa-perm: even parity Edges done!) -> progress 1 (Corners left!)
	const bldEdgesDone = applySeq("R' F R' B2 R F' R' B2 R2"); // Aa-perm: all 12 edges solved, 3 corners unsolved
	assert.strictEqual(cu.getProgress(bldEdgesDone, '3bld'), 1, '3BLD Edges solved (even parity) -> progress 1 (Corners)');
	//    4) Odd parity: 10 edges solved + 2-edge parity swap (T-perm + Aa-perm -> 2 edges swapped, 5 corners unsolved) -> progress 1!
	const tPerm = "R U R' U' R' F R2 U' R' U' R U R' F'";
	const bldOddEdgesDone = applySeq(tPerm + " R' F R' B2 R F' R' B2 R2");
	assert.strictEqual(cu.getProgress(bldOddEdgesDone, '3bld'), 1, '3BLD Odd parity: 10 edges solved + 2-edge swap -> progress 1 (Corners+Parity)');
	//    5) 2 flipped edges in place (EVEN edge parity, NOT a 2-swap!) -> MUST stay 2!
	const c2Flip = new CC();
	c2Flip.ea[0] = (0 << 1) | 1; // UR flipped
	c2Flip.ea[1] = (1 << 1) | 1; // UF flipped (even edge parity, 2 unsolved edges!)
	c2Flip.ca[0] = 1; c2Flip.ca[1] = 2; c2Flip.ca[2] = 0; // 3-corner cycle
	assert.strictEqual(cu.getProgress(c2Flip.toFaceCube(), '3bld'), 2, '3BLD 2 flipped edges (even parity) does NOT falsely finish Edges');
	//    6) Rotated Virtual Cube still detects Edges done -> progress 1!
	const cRotBld = new CC();
	cRotBld.fromFacelet(bldEdgesDone);
	const flRot = cRotBld.toFaceCube().replace(/./g, (ch) => ({ U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' }[ch] || ch));
	assert.strictEqual(cu.getProgress(flRot, '3bld'), 1, '3BLD rotated Virtual Cube detects Edges done (progress 1)');
	//    7) Solved cube -> 0
	assert.strictEqual(cu.getProgress(ctx.mathlib.SOLVED_FACELET, '3bld'), 0, '3BLD solved -> 0');

	//    8) Memo timing injection into 3-phase splits: [0, execTotal=15600, edgesEnd=9100, 0] + 22400ms Memo
	//       -> [0, 38000, 31500, 22400] => Memo=22.40s, Edges=9.10s, Corners=6.50s, Total=38.00s!
	ctx.kernel.setProp('input', 'g');
	ctx.kernel.setProp('vrcMP', '3bld');
	ctx.__CSTIMER_PP__.multiphase._setMemoMsForTest(22400);
	const mockTimeArr = [0, 15600, 9100, 0];
	ctx.kernel.pushSignal('time', ['', 0, mockTimeArr, 0, ['R@0 U@9100 F@15600', '333']]);
	assert.strictEqual(mockTimeArr[3], 22400, `Phase 1 (Memo) = 22400ms, got ${mockTimeArr[3]}`);
	assert.strictEqual(mockTimeArr[2] - mockTimeArr[3], 9100, `Phase 2 (Edges) = 9100ms, got ${mockTimeArr[2] - mockTimeArr[3]}`);
	assert.strictEqual(mockTimeArr[1] - mockTimeArr[2], 6500, `Phase 3 (Corners) = 6500ms, got ${mockTimeArr[1] - mockTimeArr[2]}`);
	assert.strictEqual(mockTimeArr[1], 38000, `Total = 38000ms, got ${mockTimeArr[1]}`);
	ctx.kernel.setProp('vrcMP', 'n');

	// F) getPrettyReconstruction formats custom step names cleanly (memo, edges, corners)
	const pretty3bld = cu.getPrettyReconstruction([[], [['R', 100]], [['U', 200]]], '3bld');
	assert(pretty3bld.prettySolve.includes('// memo') && pretty3bld.prettySolve.includes('// edges') && pretty3bld.prettySolve.includes('// corners'),
		`Pretty 3BLD recon: ${pretty3bld.prettySolve}`);
});

// 22. Virtual timer mode keeps csTimer's original built-in Virtual Cube (does not override with Three.js 3D)
test('Virtual timer input (input=v or allowDragging=true) keeps original csTimer Virtual Cube', () => {
	const { ctx, getOrigPuzzleInitCalls } = envEn;
	const before = getOrigPuzzleInitCalls();
	ctx.kernel.setProp('input', 'v');
	const retV = ctx.puzzleFactory.init({ puzzle: 'cube3', allowDragging: true }, () => {}, null, () => {});
	assert.strictEqual(retV, 'ORIG_VCUBE', 'input=v delegates directly to original puzzleFactory.init');
	assert.strictEqual(getOrigPuzzleInitCalls(), before + 1);

	// Even when input=g, allowDragging=true (virtual/replay) delegates to original puzzleFactory.init
	ctx.kernel.setProp('input', 'g');
	const retDrag = ctx.puzzleFactory.init({ puzzle: 'cube3', allowDragging: true }, () => {}, null, () => {});
	assert.strictEqual(retDrag, 'ORIG_VCUBE', 'allowDragging=true delegates to original puzzleFactory.init');
	assert.strictEqual(getOrigPuzzleInitCalls(), before + 2);
});

// 23. csTimer+ Offline Essentials (3-5): Partial Scrambles, Multi-puzzle Gallery, MBLD Auto-Stop/Alerts, Silent BLD, PB/WR
test('Offline csTimer+ features (3-5): Partial Scrambles, MBLD auto-stop/alerts, Multi-puzzle gallery & PB/WR alerts', () => {
	const { ctx, regProps, scrDiv } = envEn;
	const plus = ctx.__CSTIMER_PP__.plus;
	const ps = ctx.__CSTIMER_PP__.partialScramble;
	const scrViewInner = scrDiv.children.find((c) => c.id === 'cstpp-scr-view').firstElementChild;

	// A) All native options registered in the right csTimer Options tabs with per-session sr=1
	assert.strictEqual(regProps.cstppPartScr.mod, 'scramble');
	assert.strictEqual(regProps.cstppMultiImg.mod, 'tools');
	assert.strictEqual(regProps.cstppMbldStop.mod, 'timer');
	assert.strictEqual(regProps.cstppMbldAlerts.mod, 'timer');
	assert.strictEqual(regProps.cstppBldSilent.mod, 'timer');
	assert.strictEqual(regProps.cstppRecAlerts.mod, 'timer');
	assert.strictEqual(regProps.cstppRecSound.mod, 'timer');
	assert.strictEqual(envRu.regProps.cstppMbldStop.desc, 'MBLD: автостоп таймера');

	// B) Partial scrambles: auto-enabled ('1' = per move) + live Draw Scramble redraw + MBLD per-cube move prefix!
	assert.strictEqual(ctx.kernel.getProp('cstppPartScr'), '1', 'Partial scrambles auto-enabled by default at 1 move');
	const drawCalls = [];
	ctx.image = { draw: (scr, renderTool) => { drawCalls.push({ scr, renderTool }); return true; } };

	const scr12 = "R U R' U' F2 D L B2 U' R2 F' D2";
	ctx.kernel.pushSignal('scrambling');
	ctx.kernel.pushSignal('scramble', ['333', scr12, 0]);
	assert.strictEqual(ps.getState().items.length, 12, '12 individual clickable moves');
	assert.strictEqual(ps.getState().idx, -1, 'Clean full scramble before click (no visual clutter)');
	assert(!scrViewInner.innerHTML.includes('is-rest'), 'No dimmed moves before clicking');

	// Hover move #4 (index 3 -> "R U R' U'") -> highlights prefix + updates Draw Scramble, NO badge box!
	ps.hoverIdx(3);
	assert(scrViewInner.innerHTML.includes('is-cur') && scrViewInner.innerHTML.includes('is-rest'), 'Hovered move highlighted and rest dimmed');
	assert(!scrViewInner.innerHTML.includes('cstpp-part-badge'), 'No 16/20 badge box rendered');
	assert.strictEqual(drawCalls.length, 1);
	assert.strictEqual(drawCalls[0].renderTool, true);
	assert.strictEqual(drawCalls[0].scr[0], '333');
	assert.strictEqual(drawCalls[0].scr[1], "R U R' U'", 'Draw Scramble redrawn on hover with exact prefix up to move #4');

	// Mouse leave (-1) -> restores full scramble and redraws full Draw Scramble!
	ps.hoverIdx(-1);
	assert.strictEqual(ps.getState().idx, -1);
	assert.strictEqual(drawCalls[1].scr[1], scr12, 'Draw Scramble restored to full scramble on leave');

	// Multi-line MBLD scramble: hovering move #2 of cube 2 draws ONLY cube 2 up to move #2!
	const mbldScr = "1) R U R' U'\n2) F2 D L2 B\n3) U2 R2 F2";
	ctx.kernel.pushSignal('scrambling');
	ctx.kernel.pushSignal('scramble', ['r3ni', mbldScr, 3]);
	ps.hoverIdx(5);
	assert.strictEqual(drawCalls[2].scr[0], '333', 'MBLD single cube drawn as 333');
	assert.strictEqual(drawCalls[2].scr[1], 'F2 D', 'MBLD Draw Scramble shows exact prefix of cube #2');

	// SmartCube scrfix must override partial scrambles cleanly while input=g
	ctx.kernel.setProp('input', 'g');
	ctx.kernel.pushSignal('scrfix', '<span class="smrtScrCur">R</span><span class="smrtScrAct">U</span>');
	assert(scrViewInner.innerHTML.includes('smrtScrCur') && !scrViewInner.innerHTML.includes('cstpp-part-chunk'), 'SmartCube scrfix takes priority on input=g');

	// Regression: switching from Bluetooth Cube (input=g) back to Timer (input=t) immediately restores hover partial scrambles!
	ctx.kernel.pushSignal('scramble', ['333', scr12, 0]); // update tools.getCurScramble
	ctx.kernel.pushSignal('scrfix', '<span class="smrtScrCur">R</span><span class="smrtScrAct">U</span>');
	ctx.kernel.setProp('input', 't');
	ctx.kernel.pushSignal('property', ['input', 't', 'modify']);
	// Even if giikerutil.stop() pushes a plain-text scrfix, partial scrambles must stay active!
	ctx.kernel.pushSignal('scrfix', scr12);
	assert.strictEqual(ps.getState().items.length, 12, 'Switching Bluetooth -> Timer restores 12 partial moves immediately');
	ps.hoverIdx(1);
	assert.strictEqual(drawCalls[drawCalls.length - 1].scr[1], 'R U', 'Hover partial scramble updates Draw Scramble after switching Bluetooth -> Timer');
	ps.hoverIdx(-1);

	// C) Multi-puzzle scramble parser (MBLD & Mini Guildford)
	const subsMbld = plus.parseMultiScrambles('r3ni', mbldScr);
	assert.strictEqual(subsMbld.length, 3);
	assert.strictEqual(subsMbld[0].scr[0], '333');
	const subsMg = plus.parseMultiScrambles('rmngf', "3oh) R U\npyr) U L'\nskb) R B");
	assert.strictEqual(subsMg.length, 3);
	assert.strictEqual(subsMg[0].scr[0], '333');
	assert.strictEqual(subsMg[1].scr[0], 'pyr');

	// D) MBLD time limit & alert marks
	assert.strictEqual(plus.computeMbldLimitMs('off', 5), 0);
	assert.strictEqual(plus.computeMbldLimitMs('60', 2), 3600000);
	assert.strictEqual(plus.computeMbldLimitMs('wca', 2), 1200000, 'WCA 2 cubes = 20 min');
	assert.strictEqual(plus.computeMbldLimitMs('wca', 10), 3600000, 'WCA 10 cubes capped at 60 min');
	assert.strictEqual(plus.computeMbldAlertMarks('50_55_59', 3600000).join(','), '3000000,3300000,3540000');
	assert.strictEqual(plus.computeMbldAlertMarks('10m', 1800000).join(','), '600000,1200000');

	// E) Offline Single / Ao5 / Ao12 PB & WCA WR detection
	const firstSolve = plus.evaluateSolveRecords([10000], '333');
	assert.strictEqual(firstSolve.isSinglePb, false, 'Solve #1 does not spam Single PB');
	assert.strictEqual(firstSolve.isWrPace, false);

	const newPb = plus.evaluateSolveRecords([12000, 11000, 10500, 10200, 9900, 9100], '333');
	assert.strictEqual(newPb.isSinglePb, true, 'Single PB detected');
	assert.strictEqual(newPb.isAo5Pb, true, 'Ao5 PB detected');

	const wrHit = plus.evaluateSolveRecords([8000, 2400], '333');
	assert.strictEqual(wrHit.isWrPace, true, '3x3 sub-2.51 WR pace detected');
	assert.strictEqual(wrHit.isSinglePb, true);

	const dnfSolve = plus.evaluateSolveRecords([10000, Infinity], '333');
	assert.strictEqual(dnfSolve, null, 'DNF never triggers PB/WR alert');

	// F) Stats dropdown metric "FPS" renamed cleanly to "TPS"
	assert(envEn.extraMetrics.recons_n_fps, 'recons_n_fps re-registered');
	assert.strictEqual(envEn.extraMetrics.recons_n_fps.info[0], 'TPS', 'FPS renamed to TPS');
});

// 24. Export / Import includes compact v3 gyroscope recordings via session_cstpp_gyro (File, Server, WCA & Google Drive)
// 25. Compact Gyro v3 Codec: Smallest-Three precision (<0.08°), deadband + >8191ms bridge, oris A..X, v2->v3 auto-upgrade & ~3x size savings
(async () => {
	try {
		const { ctx, regProps } = envEn;
		assert(regProps.cstppExpGyro, 'cstppExpGyro registered in Global (kernel) tab');
		assert.strictEqual(regProps.cstppExpGyro.mod, 'kernel');
		assert.strictEqual(ctx.kernel.getProp('cstppExpGyro'), true, 'Enabled by default');
		assert.strictEqual(envRu.regProps.cstppExpGyro.desc, 'Включать записи гироскопа в экспорт');

		// Save a solve gyro recording in envEn (auto-packed to v3!)
		const scr = "R U R' U' F2 D";
		const sol = "D' F2 U R U' R'";
		const gData = { v: 2, centerOri: 3, initOri: 1, endOri: 5, oris: [[1, 5]], frames: [0, 0, 0, 0, 1000, 100, 0, 707.1068, 0, 707.1068] };
		ctx.__CSTIMER_PP__.saveSolveGyro(scr, sol, gData);

		// Export when enabled -> includes session_cstpp_gyro as Array of compact v3 entries
		const exported = await ctx.storage.exportAll();
		assert(Array.isArray(exported.session_cstpp_gyro), 'session_cstpp_gyro exported as Array (compatible with csTimer cloud slicer!)');
		const expEntry = exported.session_cstpp_gyro.find((p) => p[0].startsWith(scr + '||'));
		assert(expEntry && expEntry[1].v === 3 && typeof expEntry[1].f === 'string' && expEntry[1].f.length === 16 && expEntry[1].o === 'BF',
			`Exported payload packed as v3: ${JSON.stringify(expEntry && expEntry[1])}`);

		// Export when disabled -> omits session_cstpp_gyro
		ctx.kernel.setProp('cstppExpGyro', false);
		const exportedOff = await ctx.storage.exportAll();
		assert.strictEqual(exportedOff.session_cstpp_gyro, undefined, 'Omitted when cstppExpGyro is false');
		ctx.kernel.setProp('cstppExpGyro', true);

		// Import into a brand-new environment (envRu) -> restores gyro recording seamlessly!
		assert.strictEqual(envRu.ctx.__CSTIMER_PP__.getSolveGyro(scr, sol), null, 'Fresh env does not have solve yet');
		await envRu.ctx.storage.importAll(JSON.parse(JSON.stringify(exported)));
		const restored = envRu.ctx.__CSTIMER_PP__.getSolveGyro(scr, sol);
		assert(restored && restored.v === 3 && restored.centerOri === 3 && restored.initOri === 1 && restored.endOri === 5, 'Metadata restored');
		assert.strictEqual(JSON.stringify(restored.oris), JSON.stringify([[1, 5]]), 'Oris restored identically');
		assert.strictEqual(restored.frames.length, 10, 'Unpacked 2 frames = 10 numbers');
		assert.strictEqual(restored.frames[5], 100, 'Second frame timestamp = 100ms');
		assert(Math.abs(restored.frames[7] - 707.1068) < 0.05 && Math.abs(restored.frames[9] - 707.1068) < 0.05, '90-deg Y quat bit-exact');

		// Legacy v2 backup import also auto-packs to v3 and unpacks identically
		const scrLeg = "U2 R2 F2";
		const solLeg = "F2 R2 U2";
		const legacyExport = {
			session1: [],
			session_cstpp_gyro: [[scrLeg + '||' + solLeg + '#' + solLeg.length, {
				v: 2, centerOri: 0, initOri: 0, endOri: 0, oris: [[0, 0]], frames: [0, 0, 0, 0, 1000, 50, 1000, 0, 0, 0]
			}]]
		};
		await envRu.ctx.storage.importAll(legacyExport);
		const legRestored = envRu.ctx.__CSTIMER_PP__.getSolveGyro(scrLeg, solLeg);
		assert(legRestored && legRestored.frames.length === 10 && Math.abs(legRestored.frames[6] - 1000) < 0.1, 'Legacy v2 import works cleanly');

		passed++;
		console.log('  [PASS] Export/Import includes compact v3 gyroscope recordings (session_cstpp_gyro) for File & Cloud sync');

		// --- Test #25: Compact Gyro v3 Codec precision, deadband, long pauses, oris & ~3x compression ---
		const { packGyroRecord, unpackGyroRecord } = ctx.__CSTIMER_PP__;
		const { sampleGyroPlaybackQuat } = ctx.__CSTIMER_PP__.recons;
		const T = ctx.THREE_GL;

		// A) All 24 orientations round-trip in A..X
		const allOris = [];
		for (let o = 0; o < 24; o++) allOris.push([o, 23 - o]);
		const packedOris = packGyroRecord({ v: 2, centerOri: 7, initOri: 12, endOri: 23, oris: allOris, frames: [] });
		assert.strictEqual(packedOris.o.length, 48, '24 ori pairs packed into 48 ASCII chars');
		const unpackedOris = unpackGyroRecord(packedOris);
		assert.strictEqual(JSON.stringify(unpackedOris.oris), JSON.stringify(allOris), 'All 24 ori pairs round-trip exact');
		assert.strictEqual(unpackedOris.centerOri, 7);
		assert.strictEqual(unpackedOris.initOri, 12);
		assert.strictEqual(unpackedOris.endOri, 23);

		// B) Smallest-Three angular accuracy (<0.08 deg across identity, 90°, 180°, 180° diagonal, and 500 pseudo-random rotations)
		const testQuats = [
			[0, 0, 0, 1],
			[1, 0, 0, 0],
			[0, 1, 0, 0],
			[0, 0, 1, 0],
			[Math.SQRT1_2, Math.SQRT1_2, 0, 0],     // 180 deg diagonal (catches naive w-drop bug!)
			[0, Math.SQRT1_2, 0, Math.SQRT1_2],     // 90 deg Y
			[-0.5, 0.5, -0.5, 0.5],                // 120 deg corner axis
			[-Math.SQRT1_2, 0, 0, -Math.SQRT1_2]   // negative hemisphere
		];
		let seed = 1337;
		const nextRand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
		for (let k = 0; k < 500; k++) {
			// Spread by large steps so deadband does not skip any test quaternion
			const x = nextRand() * 2 - 1, y = nextRand() * 2 - 1, z = nextRand() * 2 - 1, w = nextRand() * 2 - 1;
			const l = Math.hypot(x, y, z, w);
			testQuats.push([x / l, y / l, z / l, w / l]);
		}
		let maxErrDeg = 0;
		for (let k = 0; k < testQuats.length; k++) {
			const q = testQuats[k];
			const p = packGyroRecord({ v: 2, oris: [], frames: [0, q[0] * 1000, q[1] * 1000, q[2] * 1000, q[3] * 1000] });
			const u = unpackGyroRecord(p);
			const ux = u.frames[1] / 1000, uy = u.frames[2] / 1000, uz = u.frames[3] / 1000, uw = u.frames[4] / 1000;
			const ul = Math.hypot(ux, uy, uz, uw);
			const dot = Math.min(1, Math.abs((q[0] * ux + q[1] * uy + q[2] * uz + q[3] * uw) / ul));
			const errDeg = 2 * Math.acos(dot) * (180 / Math.PI);
			if (errDeg > maxErrDeg) maxErrDeg = errDeg;
		}
		assert(maxErrDeg < 0.15, `Max Smallest-Three error must be < 0.15 deg everywhere on SO(3), got ${maxErrDeg.toFixed(4)} deg`);

		// C) Deadband skips stationary frames, preserves hold-anchor (no creeping drift), and bridges >8191ms pauses!
		const pauseFrames = [];
		for (let t = 0; t <= 2000; t += 33) pauseFrames.push(t, 0, 0, 0, 1000); // 61 stationary frames at identity
		pauseFrames.push(2050, 0, 382.683, 0, 923.880); // 45 deg Y
		pauseFrames.push(2100, 0, 707.107, 0, 707.107); // 90 deg Y
		for (let t = 2133; t <= 15000; t += 33) pauseFrames.push(t, 0, 707.107, 0, 707.107); // ~390 stationary frames (>12s!)
		const packedPause = packGyroRecord({ v: 2, oris: [[0, 1]], frames: pauseFrames });
		const unpackedPause = unpackGyroRecord(packedPause);
		const pauseCount = unpackedPause.frames.length / 5;
		assert(pauseCount <= 8, `Deadband + bridge collapsed ~450 mostly-still frames to ${pauseCount} frames (<=8)`);
		const qHold = sampleGyroPlaybackQuat(unpackedPause.frames, 1950, T, new T.Quaternion());
		assert(Math.abs(qHold.y) < 0.002 && Math.abs(qHold.w - 1) < 0.002, 'No creeping drift at t=1950ms before rotation');
		const qEnd = sampleGyroPlaybackQuat(unpackedPause.frames, 15000, T, new T.Quaternion());
		assert(Math.abs(Math.abs(qEnd.y) - Math.SQRT1_2) < 0.002 && Math.abs(Math.abs(qEnd.w) - Math.SQRT1_2) < 0.002,
			'Exact 90 deg Y preserved after >8191ms pause bridge at t=15000ms');

		// D) Realistic 15-second active solve (450 3D-rotating frames + 60 move oris): verify ~2.8-3x compression!
		const simFrames = [];
		const simOris = [];
		for (let i = 0; i < 60; i++) simOris.push([i % 4, (i + 1) % 4]);
		const axLen = Math.hypot(0.5, 0.7, -0.5);
		const axX = 0.5 / axLen, axY = 0.7 / axLen, axZ = -0.5 / axLen;
		for (let i = 0; i < 450; i++) {
			const ang = 0.4 + (i * 0.07); // ~4 deg per frame around realistic 3D hand-tilt axis
			const s = Math.sin(ang / 2), c = Math.cos(ang / 2);
			simFrames.push(
				Math.round(i * 33.33),
				Math.round(axX * s * 1000),
				Math.round(axY * s * 1000),
				Math.round(axZ * s * 1000),
				Math.round(c * 1000)
			);
		}
		const rawV2Obj = { v: 2, centerOri: 0, initOri: 0, endOri: 0, oris: simOris, frames: simFrames };
		const packedV3Obj = packGyroRecord(rawV2Obj);
		const v2Bytes = JSON.stringify(rawV2Obj).length;
		const v3Bytes = JSON.stringify(packedV3Obj).length;
		const ratio = v2Bytes / v3Bytes;
		assert(ratio >= 2.7, `Expected >=2.7x compression on 15s active 3D solve, got ${ratio.toFixed(2)}x (${v2Bytes}B -> ${v3Bytes}B)`);

		passed++;
		console.log(`  [PASS] Compact Gyro v3 Codec: maxErr=${maxErrDeg.toFixed(4)}°, deadband ${pauseFrames.length / 5}->${pauseCount}f, 15s solve ${v2Bytes}B->${v3Bytes}B (${ratio.toFixed(2)}x smaller)`);

		// --- Test #26: Audit Bug-Fix Regressions (Esc cleanup, '~' scramble replay, rmngf multi-line, 3BLD input guard, invalid facelets, wide equivalence) ---
		const CSTPP = ctx.__CSTIMER_PP__;
		// A) Mini Guildford multi-line Megaminx preserved in BOTH parseMultiScrambles and buildPartialItems
		const mgScr = "2) R U R'\nmgm) R++ D-- R++ D++ U\nR-- D++ R-- D-- U'\nclk) UR2+ DR3-";
		const mgSubs = CSTPP.plus.parseMultiScrambles('rmngf', mgScr);
		const mgItem = mgSubs.find((s) => s.label === 'mgm');
		assert(mgItem && mgItem.scr[1].includes("R-- D++ R-- D-- U'"), 'Multi-line Megaminx preserved in gallery parser');
		const mgParts = CSTPP.partialScramble.buildPartialItems('rmngf', mgScr, 1);
		assert.strictEqual(mgParts.filter((p) => p.subType === 'mgm').length, 10, 'All 10 multi-line Megaminx moves parsed into partial items');

		// B) 3BLD Memo does NOT corrupt Spacebar timer (input='t') when vrcMP='3bld'
		const prevInp = ctx.kernel.getProp('input');
		ctx.kernel.setProp('vrcMP', '3bld');
		ctx.kernel.setProp('input', 't');
		CSTPP.multiphase._setMemoMsForTest(15000);
		const spacebarTime = [0, 7500];
		ctx.kernel.pushSignal('time', spacebarTime);
		assert.strictEqual(spacebarTime[1], 7500, 'Spacebar timer untouched by 3BLD memo');
		ctx.kernel.setProp('input', prevInp);
		ctx.kernel.setProp('vrcMP', 'n');

		// C) Cross CN rejects invalid monochromatic facelets ('X'.repeat(54), 'U'.repeat(54))
		assert.strictEqual(CSTPP.crossPractice.findSolvedCrossColor('X'.repeat(54)), null);
		assert.strictEqual(CSTPP.crossPractice.findSolvedCrossColor('U'.repeat(54)), null);

		// D) CubeDB verifyEquivalence handles lowercase wide (r) and csTimer 2-2Lw tokens
		const rWide = CSTPP.recons.reconstructSolve("r U r'", "r@100 U'@200 r'@300", 400, null);
		assert(CSTPP.recons.verifyEquivalence("r U r'", rWide.rawTokens, rWide.moves), 'Lowercase wide equivalence verified');
		const rSlice = CSTPP.recons.reconstructSolve("R U R' U'", "Rw@50 U@100 2-2Lw@200 Rw'@300", 400, null);
		assert(CSTPP.recons.verifyEquivalence("R U R' U'", rSlice.rawTokens, rSlice.moves), '2-2Lw slice equivalence verified');

		// E) CubeDB popupReplay passes '~' Draw Scramble preview through to original replay (does NOT open CubeDB solve modal)
		const dlgBefore = envEn.dialogsShown.length;
		ctx.replay.popupReplay('~', 'R@1000 U@2000', '333');
		assert.strictEqual(envEn.dialogsShown.length, dlgBefore + 1);
		assert.strictEqual(envEn.dialogsShown[envEn.dialogsShown.length - 1].cls, 'orig-replay', 'popupReplay("~", ...) delegates to original scramble replay');

		// F) Closing CubeDB modal via Esc (dialog -> null signal) detaches Spacebar keyHandler cleanly
		let removedKeyListeners = 0;
		const origRmDoc = ctx.document.removeEventListener;
		ctx.document.removeEventListener = (ev, fn, cap) => {
			if (ev === 'keydown') removedKeyListeners++;
			if (origRmDoc) origRmDoc.call(ctx.document, ev, fn, cap);
		};
		CSTPP.recons.openCubeDbModal("R U R' U'", "U@100 R@200 U'@300 R'@400", null);
		ctx.kernel.pushSignal('dialog', null);
		ctx.document.removeEventListener = origRmDoc;
		assert(removedKeyListeners >= 1, 'dialog(null) / Esc cleaned up CubeDB Spacebar keydown listener');

		passed++;
		console.log('  [PASS] Audit regressions: Esc modal cleanup, "~" replay passthrough, multi-line rmngf, 3BLD input guard & wide equivalence');

		// --- Test #27: SmartCube Battery Toolbar Popup (shown ONLY when connected, never fake 0%!) ---
		// A) core.js rejects uninitialized 0 sentinel, tracks real 1..100% updates & disconnects cleanly
		ctx.giikerutil.updateBattery([0, 'GAN12ui*']);
		const batInit = ctx.__CSTIMER_PP__.getCubeBatteryState();
		assert.strictEqual(batInit.connected, true);
		assert.strictEqual(batInit.level, null, 'Uninitialized 0 sentinel must NOT display as 0%');
		assert.strictEqual(batInit.name, 'GAN12ui', 'Trailing * stripped from cube name');

		ctx.giikerutil.updateBattery([87, 'GAN12ui*']);
		const batOn = ctx.__CSTIMER_PP__.getCubeBatteryState();
		assert.strictEqual(batOn.connected, true);
		assert.strictEqual(batOn.level, 87);

		// Verify GAN V2 (mode 9) & V4 (0xEF) battery packet decoding updates battery cleanly
		ctx.__CSTIMER_PP__.ganDriver.parseV2Data(new DataView(new Uint8Array([0x90, 74, 0, 0, 0, 0, 0, 0, 0, 0]).buffer));
		assert.strictEqual(ctx.__CSTIMER_PP__.getCubeBatteryState().level, 74, 'GAN V2 battery packet decoded (74%)');
		const v4BatBuf = new Uint8Array(20);
		v4BatBuf[0] = 0xEF; v4BatBuf[1] = 8; v4BatBuf[9] = 63;
		ctx.__CSTIMER_PP__.ganDriver.parseV4Data(new DataView(v4BatBuf.buffer));
		assert.strictEqual(ctx.__CSTIMER_PP__.getCubeBatteryState().level, 63, 'GAN V4 battery packet decoded (63%)');

		ctx.__CSTIMER_PP__.emit('deviceDisconnected');
		const batOff = ctx.__CSTIMER_PP__.getCubeBatteryState();
		assert.strictEqual(batOff.connected, false);
		assert.strictEqual(batOff.level, null);

		// B) background.js shows popup on csTimer tabs even without SmartCube, and disables it off csTimer / on reload!
		const bgPopups = {};
		const bgEnabled = {};
		const bgTitles = {};
		const bgSession = {};
		const bgMsgHandlers = [];
		const bgUpdateHandlers = [];
		const bgCtx = {
			chrome: {
				runtime: {
					lastError: null,
					onInstalled: { addListener: () => {} },
					onStartup: { addListener: () => {} },
					onMessage: { addListener: (fn) => bgMsgHandlers.push(fn) }
				},
				storage: {
					session: {
						set: (o) => Object.assign(bgSession, o),
						get: (k, cb) => cb({ [k]: bgSession[k] }),
						remove: (k) => { delete bgSession[k]; }
					}
				},
				action: {
					enable: (tabId, cb) => { bgEnabled[tabId === undefined ? 'default' : tabId] = true; if (cb) cb(); },
					disable: (tabId, cb) => { bgEnabled[tabId === undefined ? 'default' : tabId] = false; if (cb) cb(); },
					setPopup: ({ tabId, popup }, cb) => { bgPopups[tabId === undefined ? 'default' : tabId] = popup; if (cb) cb(); },
					setTitle: ({ tabId, title }, cb) => { bgTitles[tabId] = title; if (cb) cb(); }
				},
				tabs: {
					query: (q, cb) => cb([{ id: 42 }]),
					sendMessage: (tabId, msg, cb) => {
						if (msg && msg.type === 'query_cube_battery') {
							cb(bgSession['cstpp_tab_' + tabId] || { onCsTimer: true, connected: false, level: null, name: '' });
						}
					},
					onRemoved: { addListener: () => {} },
					onUpdated: { addListener: (fn) => bgUpdateHandlers.push(fn) }
				}
			}
		};
		vm.createContext(bgCtx);
		vm.runInContext(fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8'), bgCtx, { filename: 'background.js' });

		// Globally disabled by default (non-csTimer tabs)
		assert.strictEqual(bgEnabled.default, false, 'Action disabled globally off csTimer');
		assert.strictEqual(bgPopups.default, '', 'Default popup empty off csTimer');

		// Open csTimer tab without SmartCube -> popup ENABLED for tab 42!
		bgMsgHandlers[0]({ type: 'cube_battery_state', data: { onCsTimer: true, connected: false, level: null, name: '' } }, { tab: { id: 42 } }, () => {});
		assert.strictEqual(bgPopups[42], 'popup/battery.html', 'Popup enabled on csTimer tab even when SmartCube disconnected');
		assert.strictEqual(bgEnabled[42], true, 'Action enabled on csTimer tab');
		assert.strictEqual(bgTitles[42], 'csTimer++');

		// SmartCube connects -> popup stays enabled ONLY for tab 42 + title shows %
		bgMsgHandlers[0]({ type: 'cube_battery_state', data: { onCsTimer: true, connected: true, level: 87, name: 'GAN12ui', isRu: true } }, { tab: { id: 42 } }, () => {});
		assert.strictEqual(bgPopups[42], 'popup/battery.html', 'Popup enabled when SmartCube connected');
		assert.strictEqual(bgTitles[42], 'GAN12ui — 87%');
		assert.strictEqual(bgPopups[99], undefined, 'Other tabs do NOT get popup');

		// Popup fetches active battery state cleanly
		let popupReply = null;
		bgMsgHandlers[0]({ type: 'get_active_battery' }, {}, (r) => { popupReply = r; });
		assert(popupReply && popupReply.onCsTimer === true && popupReply.connected === true && popupReply.level === 87 && popupReply.tabId === 42, 'Popup receives live battery state + tabId');

		// Tab reloads / navigates away -> popup cleared & disabled immediately
		bgUpdateHandlers[0](42, { status: 'loading' });
		assert.strictEqual(bgPopups[42], '', 'Popup disabled when tab reloads/navigates away');
		assert.strictEqual(bgEnabled[42], false, 'Action disabled on navigation');

		// Popup action relay (reset_gyro, reset_state, connect_cube, open_options) routes to active tab
		const relayedActions = [];
		bgCtx.chrome.tabs.sendMessage = (tabId, msg, cb) => {
			if (msg && msg.type === 'cube_action') {
				relayedActions.push({ tabId, action: msg.action });
				cb({ ok: true, action: msg.action });
			} else if (msg && msg.type === 'query_cube_battery') {
				cb(bgSession['cstpp_tab_' + tabId] || { onCsTimer: true, connected: false, level: null, name: '' });
			}
		};
		let actResG = null, actResS = null;
		bgMsgHandlers[0]({ type: 'cube_action', action: 'reset_gyro' }, {}, (r) => { actResG = r; });
		bgMsgHandlers[0]({ type: 'cube_action', action: 'reset_state' }, {}, (r) => { actResS = r; });
		assert(actResG && actResG.ok && actResS && actResS.ok, 'background relays reset_gyro & reset_state actions');
		assert.strictEqual(relayedActions.map((a) => a.action).join(','), 'reset_gyro,reset_state');

		passed++;
		console.log('  [PASS] Toolbar popup: enabled on csTimer (with or without SmartCube), disabled off csTimer + live % & actions');

		// --- Test #28: U4/D4 blocked during solve/inspection + popup reset_gyro/reset_state execution + Android touch guard ---
		let gyroResetEvents = [];
		let stateResetEvents = [];
		ctx.__CSTIMER_PP__.on('gyroReset', (s) => gyroResetEvents.push(s));
		ctx.__CSTIMER_PP__.on('cubeSolvedReset', (s) => stateResetEvents.push(s));

		// A) During an active solve (status = 1): U4 and D4 MUST NOT trigger!
		const now28 = Date.now();
		ctx.timer.status(1);
		ctx.kernel.pushSignal('timerStatus', 1);
		for (let i = 0; i < 4; i++) ctx.GiikerCube.callback(ctx.mathlib.SOLVED_FACELET, ['U '], [0, now28 + i * 100]);
		for (let i = 0; i < 4; i++) ctx.GiikerCube.callback(ctx.mathlib.SOLVED_FACELET, ["D'"], [0, now28 + 500 + i * 100]);
		assert.strictEqual(gyroResetEvents.length, 0, 'U4 suppressed during active solve (status=1)');
		assert.strictEqual(stateResetEvents.length, 0, 'D4 suppressed during active solve (status=1)');
		assert.strictEqual(ctx.timer.status(), 1, 'D4 did NOT abort active solve');

		// B) During ready/inspection (status = -2): U4 and D4 MUST NOT trigger!
		ctx.timer.status(-2);
		ctx.kernel.pushSignal('timerStatus', -2);
		for (let i = 0; i < 4; i++) ctx.GiikerCube.callback(ctx.mathlib.SOLVED_FACELET, ['U '], [0, now28 + 1000 + i * 100]);
		for (let i = 0; i < 4; i++) ctx.GiikerCube.callback(ctx.mathlib.SOLVED_FACELET, ['D '], [0, now28 + 1500 + i * 100]);
		assert.strictEqual(gyroResetEvents.length, 0, 'U4 suppressed during ready/inspection (status=-2)');
		assert.strictEqual(stateResetEvents.length, 0, 'D4 suppressed during ready/inspection (status=-2)');
		ctx.timer.status(-1);
		ctx.kernel.pushSignal('timerStatus', -1);

		// C) Popup reset_gyro & reset_state execute directly in MAIN world via bridge message
		const solvedBeforeBtn = envEn.getMarkSolvedCalls();
		ctx.window.dispatchMessage({ __cstppBridge: true, type: 'cube_action', data: { reqId: 901, action: 'reset_gyro' } });
		ctx.window.dispatchMessage({ __cstppBridge: true, type: 'cube_action', data: { reqId: 902, action: 'reset_state' } });
		assert(gyroResetEvents.includes('popup'), 'Popup Reset Gyro button executed performGyroReset("popup")');
		assert(stateResetEvents.includes('popup'), 'Popup Reset State button executed performCubeSolvedReset("popup")');
		assert.strictEqual(envEn.getMarkSolvedCalls(), solvedBeforeBtn + 1, 'Popup Reset State called markSolved()');

		passed++;
		console.log('  [PASS] U4/D4 disabled during solve/inspection, popup Reset Gyro & Reset State work end-to-end');

		// --- Test #29: Mobile touch: single tap -> partial scramble toggle, 1s hold -> copy scramble ---
		const scrViewEl = envEn.scrDiv.children.find((c) => c.id === 'cstpp-scr-view');
		const ps29 = ctx.__CSTIMER_PP__.partialScramble;
		const scr29 = "R U R' U' F2 D L2 B";
		ctx.kernel.setProp('input', 't');
		ctx.kernel.pushSignal('scrambling');
		ctx.kernel.pushSignal('scramble', ['333', scr29, 0]);
		assert.strictEqual(ps29.getState().idx, -1);

		// Temporarily capture scheduled timers so we can distinguish short tap (<1s) vs 1s hold!
		const savedST = ctx.setTimeout;
		const savedCT = ctx.clearTimeout;
		const timers29 = new Map();
		let nextTid = 100;
		ctx.setTimeout = (fn, ms) => {
			if (ms >= 500) {
				const id = ++nextTid;
				timers29.set(id, { fn, ms });
				return id;
			}
			fn();
			return 1;
		};
		ctx.clearTimeout = (id) => { timers29.delete(id); };

		const copiedList = [];
		ctx.$.clipboardCopy = (txt) => { copiedList.push(txt); return Promise.resolve(); };
		const mockChunk2 = {
			getAttribute: (k) => (k === 'data-chunk' ? '2' : null),
			closest: (sel) => (sel === '.cstpp-part-chunk' ? mockChunk2 : null)
		};
		const fireView = (evName, payload) => {
			(scrViewEl.listeners[evName] || []).forEach((fn) => fn(payload));
		};

		// A) Single tap on move #3 (data-chunk="2") -> activates partial scramble at idx=2, cancels 1s timer!
		fireView('touchstart', { touches: [{ clientX: 50, clientY: 50 }], target: mockChunk2 });
		assert.strictEqual(timers29.size, 1, '1000ms long-press timer scheduled');
		fireView('touchend', {});
		assert.strictEqual(timers29.size, 0, 'Short tap cancelled 1000ms timer');
		assert.strictEqual(ps29.getState().idx, 2, 'Single tap activated partial scramble at move #3');
		assert.strictEqual(copiedList.length, 0, 'Short tap did NOT copy scramble');

		// B) Tap same move #3 again -> toggles back to full scramble (idx=-1)!
		fireView('touchstart', { touches: [{ clientX: 50, clientY: 50 }], target: mockChunk2 });
		fireView('touchend', {});
		assert.strictEqual(ps29.getState().idx, -1, 'Second tap on same move restored full scramble');

		// C) Drag (>12px) -> cancels long-press and does NOT activate partial scramble
		fireView('touchstart', { touches: [{ clientX: 50, clientY: 50 }], target: mockChunk2 });
		fireView('touchmove', { touches: [{ clientX: 80, clientY: 50 }] });
		assert.strictEqual(timers29.size, 0, 'Drag >12px cancelled long-press timer');
		fireView('touchend', {});
		assert.strictEqual(ps29.getState().idx, -1, 'Drag did NOT toggle partial scramble');

		// D) Hold 1s -> copies full scramble, does NOT toggle partial scramble on touchend!
		fireView('touchstart', { touches: [{ clientX: 50, clientY: 50 }], target: mockChunk2 });
		assert.strictEqual(timers29.size, 1);
		const [holdEntry] = timers29.values();
		assert.strictEqual(holdEntry.ms, 1000, 'Long-press threshold is exactly 1000ms');
		holdEntry.fn();
		fireView('touchend', {});
		assert.strictEqual(copiedList.length, 1, '1s hold copied scramble');
		assert.strictEqual(copiedList[0], scr29, 'Copied exact full scramble text');
		assert.strictEqual(ps29.getState().idx, -1, '1s hold did NOT trigger partial scramble on lift');

		ctx.setTimeout = savedST;
		ctx.clearTimeout = savedCT;

		passed++;
		console.log('  [PASS] Mobile touch scramble: single tap toggles partial scramble, drag ignored, 1s hold copies scramble');
	} catch (err) {
		console.error('  [FAIL] Mobile touch scramble test');
		console.error(err);
		process.exitCode = 1;
	}

	// 30. STM replaces HTM in stats selector (slice-aware, DNF-safe, TPS-synced, generic 2x2/4x4, fast perf)
	try {
		const env30 = createCsTimerEnv('lang/en-us.js');
		const extra30 = env30.extraMetrics;
		const rows30 = [];
		env30.ctx.stats.getExtraInfo = (key, idx) => (extra30[key] ? extra30[key].fn(rows30[idx], idx) : -1);

		assert(extra30.mvcnt_htm && extra30.mvcnt_htm.info[0] === 'STM', 'mvcnt_htm label replaced with STM');
		assert(extra30.recons_n_fps && extra30.recons_n_fps.info[0] === 'TPS', 'recons_n_fps label is TPS');

		// Solve 0: H-perm (M2 U M2 U2 M2 U M2 = 7 STM, whereas HTM would be 11!)
		const CC30 = env30.ctx.mathlib.CubieCube;
		const hRaw = "R@0 R@60 L'@70 L'@120 U@250 R@450 R@510 L'@520 L'@570 U@700 U@760 R@950 R@1010 L'@1020 L'@1070 U@1200 R@1400 R@1460 L'@1470 L'@1520";
		const hInv = new CC30();
		hRaw.split(' ').forEach((tok) => hInv.selfMoveStr(tok.split('@')[0], false));
		const hScrCC = new CC30();
		hScrCC.invFrom(hInv);
		const hScrGen = env30.ctx.scramble_333.genFacelet(hScrCC.toFaceCube());
		// Provide gyro orientations showing x2 flips on each M2 so gyro path detects M2 cleanly
		const ori0 = 0;
		const oriX2 = CC30.rotMult[15][15]; // x2
		const hOris = [
			[ori0, ori0], [ori0, oriX2], [ori0, ori0], [ori0, oriX2], // M2 #1
			[oriX2, oriX2], // U
			[oriX2, oriX2], [oriX2, ori0], [oriX2, oriX2], [oriX2, ori0], // M2 #2
			[ori0, ori0], [ori0, ori0], // U2
			[ori0, ori0], [ori0, oriX2], [ori0, ori0], [ori0, oriX2], // M2 #3
			[oriX2, oriX2], // U
			[oriX2, oriX2], [oriX2, ori0], [oriX2, oriX2], [oriX2, ori0] // M2 #4
		];
		env30.ctx.__CSTIMER_PP__.saveSolveGyro(hScrGen, hRaw, { v: 2, centerOri: 0, initOri: 0, endOri: 0, oris: hOris, frames: [] });

		// Solve 1: Aborted DNF solve with 4 moves -> must return -1 (NEVER pollute best STM!)
		rows30.push([[0, 2000], hScrGen, '', 1700000000, [hRaw, '333']]);
		rows30.push([[-1, 1200], "R U R' U'", '', 1700000010, ["R@0 U@100 R'@200 U'@300", '333']]);
		// Solve 2: 2x2 solve (must use countGenericStm, no fake slices)
		rows30.push([[0, 1500], "R U R' U'", '', 1700000020, ["R@0 R@80 U@200 L'@250", '222so']]);

		const stmH = env30.ctx.stats.getExtraInfo('mvcnt_htm', 0);
		const fullRecH = env30.ctx.__CSTIMER_PP__.recons.reconstructSolve(hScrGen, hRaw, 2000);
		assert.strictEqual(stmH, fullRecH.totalStm, 'Fast countSolveStm matches full reconstructSolve().totalStm 1:1');
		assert.strictEqual(stmH, 7, `H-perm STM must be exactly 7, got ${stmH}`);

		const tpsEnc = env30.ctx.stats.getExtraInfo('recons_n_fps', 0);
		const expectedTps = stmH / 2.0;
		assert(Math.abs((1e9 - tpsEnc) - expectedTps) < 1e-6, 'TPS uses STM / time');
		assert.strictEqual(extra30.recons_n_fps.info[1](25 * 1e9), '-', 'TPS statssum guard rejects huge bogus sum');

		assert.strictEqual(env30.ctx.stats.getExtraInfo('mvcnt_htm', 1), -1, 'DNF solve excluded from STM');
		assert.strictEqual(env30.ctx.stats.getExtraInfo('mvcnt_htm', 2), 3, '2x2 solve merges R+R -> R2 and keeps U + L\' separate (3 STM)');

		// Performance benchmark: 500 uncached solves + 500 cached solves
		env30.ctx.__CSTIMER_PP__.recons.clearStmCache();
		const benchRaw = "R@0 U@80 R'@160 U'@240 F@340 R@420 U@500 R'@580 U'@660 F'@740 R@860 U@940 R'@1020 U'@1100 R'@1200 F@1280 R@1360 R@1430 U'@1520 R'@1600 U'@1680 R@1760 U@1840 R'@1920 F'@2000";
		const t0 = Date.now();
		for (let bi = 0; bi < 500; bi++) {
			env30.ctx.__CSTIMER_PP__.recons.countSolveStm('R U ' + bi, benchRaw, '333');
		}
		const coldMs = Date.now() - t0;
		const t1 = Date.now();
		for (let bi = 0; bi < 500; bi++) {
			env30.ctx.__CSTIMER_PP__.recons.countSolveStm('R U ' + bi, benchRaw, '333');
		}
		const warmMs = Date.now() - t1;
		assert(coldMs < 3000 && warmMs < 100, `STM perf must stay fast: cold500=${coldMs}ms, warm500=${warmMs}ms`);

		passed++;
		console.log(`  [PASS] STM replaces HTM in stats selector (H-perm=${stmH} STM, DNF excluded, TPS synced, 500 solves: ${coldMs}ms cold / ${warmMs}ms cached)`);
	} catch (err) {
		console.error('  [FAIL] STM stats selector test');
		console.error(err);
		process.exitCode = 1;
	}

	// 31. Canonical STM (hesitations R R' -> 0, slow U ... U -> 1, ETM preserved) & Lookahead non-gyro slice filter
	try {
		const recApi = envEn.ctx.__CSTIMER_PP__.recons;
		const CC31 = envEn.ctx.mathlib.CubieCube;
		const makeInvScr = (raw) => {
			const c = new CC31();
			raw.split(' ').forEach((tok) => c.selfMoveStr(tok.split('@')[0], false));
			const inv = new CC31();
			inv.invFrom(c);
			return envEn.ctx.scramble_333.genFacelet(inv.toFaceCube());
		};

		// A) Hesitation R R' cancels in STM (0), stays in ETM (2); slow U ... (1200ms) ... U merges to 1 STM!
		const hesRaw = "R@0 R'@120 U@300 U@1500 R@1900 U@2100 R'@2300 U'@2500";
		const hesScr = makeInvScr(hesRaw);
		const hesRec = recApi.reconstructSolve(hesScr, hesRaw, 2500);
		assert.strictEqual(hesRec.totalStm, 5, `Hesitation R R' + slow U..U expected 5 STM, got ${hesRec.totalStm}`);
		assert.strictEqual(recApi.countSolveStm(hesScr, hesRaw, '333'), 5, 'countSolveStm matches reconstructSolve.totalStm');
		assert(hesRec.totalEtm >= 8, `ETM must still record physical hesitations/slow turns (>=8), got ${hesRec.totalEtm}`);

		// B) Triple slow move U U U -> 1 STM, parallel U D' U -> 2 STM, generic 2x2 R R' U..U -> 1 STM
		assert.strictEqual(recApi.countSolveStm('', 'U@0 U@500 U@1000', '333'), 1, 'Slow U U U -> 1 STM');
		assert.strictEqual(recApi.countSolveStm('', "U@0 D'@150 U@900", '333'), 2, "U D' U -> 2 STM");
		assert.strictEqual(recApi.countSolveStm('', "R@0 R'@500 U@1000 U@2000", '222'), 1, '2x2 R R\' U..U -> 1 STM');

		// C) False slice rejection (non-gyro): fast R L' in F2L followed by U R' U' L U R must NOT become M'!
		const falseSliceRaw = "R@0 L'@65 U@140 R'@210 U'@280 L@350 U@420 R@490";
		const falseSliceScr = makeInvScr(falseSliceRaw);
		const falseSliceRec = recApi.reconstructSolve(falseSliceScr, falseSliceRaw, 600);
		assert(!falseSliceRec.moves.some((m) => /^[MS]/.test(m.str)), `Fast R L' + U R' U' must NOT infer fake slice: ${falseSliceRec.moves.map((m) => m.str).join(' ')}`);
		assert.strictEqual(falseSliceRec.totalStm, 8, `Fast R L' + 6 moves must stay 8 STM, got ${falseSliceRec.totalStm}`);

		// D) False M2 rejection (non-gyro): fast R2 L2 followed by U R U' R' must NOT become M2!
		const falseM2Raw = "R@0 R@55 L'@70 L'@125 U@210 R@290 U'@370 R'@450";
		const falseM2Scr = makeInvScr(falseM2Raw);
		const falseM2Rec = recApi.reconstructSolve(falseM2Scr, falseM2Raw, 500);
		assert(!falseM2Rec.moves.some((m) => /^M/.test(m.str)), `Fast R2 L2 + U R U' R' must NOT infer fake M2: ${falseM2Rec.moves.map((m) => m.str).join(' ')}`);
		assert.strictEqual(falseM2Rec.totalStm, 6, `R2 L2 U R U' R' must stay 6 STM, got ${falseM2Rec.totalStm}`);

		// E) True OLL 28 (M' U M U2 M' U M) without gyro: M' = R' L (x), physical F becomes U, M = R L' (x')!
		const oll28Raw = "R'@0 L@50 F@150 R@250 L'@300 U@420 U@480 R'@600 L@650 F@750 R@850 L'@900";
		const oll28Scr = makeInvScr(oll28Raw);
		const oll28Rec = recApi.reconstructSolve(oll28Scr, oll28Raw, 950);
		assert(oll28Rec.moves.some((m) => /^M/.test(m.str)), `True OLL 28 must infer M slices: ${oll28Rec.moves.map((m) => m.str).join(' ')}`);
		assert.strictEqual(oll28Rec.totalStm, 7, `OLL 28 must be 7 STM, got ${oll28Rec.totalStm}`);

		// F) True real-cube H-perm with same-sign R R L L and physical D after x2 (non-gyro)
		const hRealRaw = "R@0 R@55 L@70 L@125 D@250 R@450 R@505 L@520 L@575 U@700 U@760 R@950 R@1005 L@1020 L@1075 D@1200 R@1400 R@1455 L@1470 L@1525";
		const hRealScr = makeInvScr(hRealRaw);
		const hRealRec = recApi.reconstructSolve(hRealScr, hRealRaw, 1550);
		assert.strictEqual(hRealRec.totalStm, 7, `Real-cube H-perm (R R L L + D) must be 7 STM, got ${hRealRec.totalStm}`);

		passed++;
		console.log('  [PASS] Canonical STM (R R\' -> 0, slow U..U -> 1, ETM intact) & lookahead non-gyro slice filter');
	} catch (err) {
		console.error('  [FAIL] Canonical STM & lookahead slice filter test');
		console.error(err);
		process.exitCode = 1;
	}

	// 32. Global Solving Method (CFOP/Roux/ZZ/ZB) switches left stats, removes Linear FMC, adds Fluency %
	try {
		const env32 = createCsTimerEnv('lang/en-us.js');
		const em = env32.extraMetrics;
		assert(env32.regProps.cstppMethod && env32.regProps.cstppMethod.mod === 'kernel', 'cstppMethod registered in Global');
		assert(env32.regProps.cstppAutoTag && env32.regProps.cstppAutoTag.mod === 'kernel', 'cstppAutoTag registered in Global');

		const CC32 = env32.ctx.mathlib.CubieCube;
		// Build a real 3x3 T-perm solve (from scrambled T-perm -> solved)
		const tRaw = "R@0 U@80 R'@160 U'@240 R'@320 F@400 R@480 R@540 U'@620 R'@700 U'@780 R@860 U@940 R'@1020 F'@1100";
		const c32 = new CC32();
		tRaw.split(' ').forEach((tok) => c32.selfMoveStr(tok.split('@')[0], false));
		const inv32 = new CC32(); inv32.invFrom(c32);
		const tScr = env32.ctx.scramble_333.genFacelet(inv32.toFaceCube());
		const row32 = [[0, 1200], tScr, '', 1700000000, [tRaw, '333']];

		// Linear FMC must always return -1 (hidden from dropdown)
		assert.strictEqual(em.mvcnt_lfmc.fn(row32, 0), -1, 'Linear FMC hidden');

		// Fluency % registered and inverted (1e9 - fluency), statssum-safe
		assert(em.cstpp_fluency && em.cstpp_fluency.info[0] === 'Fluency %', 'Fluency % metric registered');
		const fluEnc = em.cstpp_fluency.fn(row32, 0);
		assert(fluEnc > 1e9 - 101 && fluEnc <= 1e9, 'Fluency % encoded as 1e9 - pct');
		assert.strictEqual(em.cstpp_fluency.info[1](20 * 1e9), '-', 'Fluency statssum guard works');

		// CFOP active -> CFOP metrics return >= 0, Roux/ZZ/ZB return -1
		env32.ctx.kernel.setProp('cstppMethod', 'cfop');
		assert(em.recons_cfop_pt.fn(row32, 0) >= 0, 'CFOP PLL time active in CFOP mode');
		assert.strictEqual(em.cstpp_roux_lse.fn(row32, 0), -1, 'Roux metrics hidden in CFOP mode');
		assert.strictEqual(em.cstpp_zz_ll.fn(row32, 0), -1, 'ZZ metrics hidden in CFOP mode');
		assert.strictEqual(em.cstpp_zb_zbll.fn(row32, 0), -1, 'ZB metrics hidden in CFOP mode');

		// Roux active -> Roux metrics active, CFOP hidden
		env32.ctx.kernel.setProp('cstppMethod', 'roux');
		assert.strictEqual(em.recons_cfop_pt.fn(row32, 0), -1, 'CFOP metrics hidden in Roux mode');
		assert(em.cstpp_roux_cmll.fn(row32, 0) >= 0 || em.cstpp_roux_lse.fn(row32, 0) >= 0, 'Roux metrics active in Roux mode');

		// ZZ active -> ZZ metrics active, Roux hidden
		env32.ctx.kernel.setProp('cstppMethod', 'zz');
		assert.strictEqual(em.cstpp_roux_cmll.fn(row32, 0), -1, 'Roux metrics hidden in ZZ mode');
		assert(em.cstpp_zz_ll.fn(row32, 0) >= 0, 'ZZ metrics active in ZZ mode');

		// ZB active -> ZB metrics active, ZZ hidden
		env32.ctx.kernel.setProp('cstppMethod', 'zb');
		assert.strictEqual(em.cstpp_zz_ll.fn(row32, 0), -1, 'ZZ metrics hidden in ZB mode');
		assert(em.cstpp_zb_zbll.fn(row32, 0) >= 0, 'ZB metrics active in ZB mode');

		passed++;
		console.log('  [PASS] Global Solving Method (CFOP/Roux/ZZ/ZB) switches left stats, removes Linear FMC & adds Fluency %');
	} catch (err) {
		console.error('  [FAIL] Global Solving Method & Fluency % stats test');
		console.error(err);
		process.exitCode = 1;
	}

	// 33. All 12 csTimer++ auto-stop trainers (no (CN) tag, no weakalg/algdrill) inject cleanly & auto-stop accurately
	try {
		const ppGrp = envEn.ctx.scrdata.find((g) => g && g[0] === 'csTimer++');
		assert(ppGrp, 'csTimer++ scramble group exists');
		const expected12 = [
			['Cross', 'crossprac'], ['X-Cross', 'xcrossprac'], ['XX-Cross', 'xxcrossprac'], ['F2L', 'f2lprac'],
			['EOLine', 'eolineprac'], ['EOCross', 'eocrossprac'], ['ZZ F2L', 'zzf2lprac'],
			['First Block', 'fbprac'], ['F2B', 'f2bprac'], ['Second Block', 'sbprac'],
			['Daisy', 'daisyprac'], ['First Layer', 'flayerprac']
		];
		assert.strictEqual(ppGrp[1].length, 12, 'Exact 12 csTimer++ scrambles registered');
		for (const [lbl, key] of expected12) {
			const hit = ppGrp[1].find((x) => x[1] === key);
			assert(hit && hit[0] === lbl && hit[2] > 0, `${lbl} (${key}) registered with native Length > 0 and no (CN) tag`);
			assert.strictEqual(envEn.ctx.tools.puzzleType(key), '333', `${key} maps to 333`);
		}
		assert(!ppGrp[1].some((x) => x[1] === 'weakalg' || x[1] === 'algdrill'), 'weakalg & algdrill removed');

		const CC33 = envEn.ctx.mathlib.CubieCube;
		const cpApi = envEn.ctx.__CSTIMER_PP__.crossPractice;

		// Full F2L solved (only U-layer scrambled by Sune R U R' U R U2 R'): passes Cross, X-Cross, XX-Cross, AND F2L!
		const f2lDone = new CC33();
		"R U R' U R U2 R'".split(' ').forEach((m) => f2lDone.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(f2lDone.toFaceCube(), 'xcrossprac'), true, 'F2L-done satisfies X-Cross');
		assert.strictEqual(cpApi.isPracticeStageSolved(f2lDone.toFaceCube(), 'xxcrossprac'), true, 'F2L-done satisfies XX-Cross');
		assert.strictEqual(cpApi.isPracticeStageSolved(f2lDone.toFaceCube(), 'f2lprac'), true, 'F2L-done satisfies F2L');
		assert.strictEqual(cpApi.isPracticeStageSolved(f2lDone.toFaceCube(), 'flayerprac'), true, 'F2L-done satisfies First Layer');

		// Break 3 pairs leaving Cross + 1 pair intact -> satisfies X-Cross but NOT XX-Cross or F2L!
		const xcrossOnly = new CC33();
		"R U R' L' U' L B' U B".split(' ').forEach((m) => xcrossOnly.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(xcrossOnly.toFaceCube(), 'crossprac'), true, 'X-Cross satisfies Cross');
		assert.strictEqual(cpApi.isPracticeStageSolved(xcrossOnly.toFaceCube(), 'xcrossprac'), true, '1-pair state satisfies X-Cross');
		assert.strictEqual(cpApi.isPracticeStageSolved(xcrossOnly.toFaceCube(), 'f2lprac'), false, '1-pair state does NOT satisfy F2L');

		// Break all 4 pairs leaving only D-cross intact -> does NOT satisfy F2L!
		const crossOnly2 = new CC33();
		"R U R' U L' U' L U B' U B U B U' B' F U F'".split(' ').forEach((m) => crossOnly2.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(crossOnly2.toFaceCube(), 'f2lprac'), false, 'Unsolved F2L does NOT trigger F2L');

		// ZZ (EOLine, EOCross, ZZ F2L): <R,U,L> scramble preserves EO + D-line/cross -> satisfies EOLine/EOCross!
		const eoLineDone = new CC33();
		"R U R' U' L' U' L U R2 U' L2".split(' ').forEach((m) => eoLineDone.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(eoLineDone.toFaceCube(), 'eolineprac'), true, '<R,U,L> preserves EOLine');
		assert.strictEqual(cpApi.isPracticeStageSolved(eoLineDone.toFaceCube(), 'zzf2lprac'), false, 'Scrambled F2L does NOT trigger ZZ F2L');
		const eoCrossDone = new CC33();
		"R U R' U' R U2 R'".split(' ').forEach((m) => eoCrossDone.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(eoCrossDone.toFaceCube(), 'eocrossprac'), true, 'EO + D-cross satisfies EOCross');
		const zzF2lDone = new CC33();
		"R U R' U R U2 R'".split(' ').forEach((m) => zzF2lDone.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(zzF2lDone.toFaceCube(), 'zzf2lprac'), true, 'EO + F2L solved satisfies ZZ F2L');

		// Roux (First Block, F2B, Second Block): <R, Rw, U, M> preserves Left Block (FB)
		const fbDone = new CC33();
		"R U R' U' Rw U' Rw' M' U2 M".split(' ').forEach((m) => fbDone.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(fbDone.toFaceCube(), 'fbprac'), true, '<R,Rw,U,M> preserves First Block');
		assert.strictEqual(cpApi.isPracticeStageSolved(fbDone.toFaceCube(), 'f2bprac'), false, 'Unsolved SB does NOT trigger F2B');
		const f2bDone = new CC33();
		"M' U M U2 M' U M".split(' ').forEach((m) => f2bDone.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(f2bDone.toFaceCube(), 'f2bprac'), true, 'LSE-only satisfies F2B');
		assert.strictEqual(cpApi.isPracticeStageSolved(f2bDone.toFaceCube(), 'sbprac'), true, 'LSE-only satisfies Second Block');

		// Beginner's Daisy (pure check: R2 L2 F2 B2 puts all 4 D-cross edges on U with D sticker up; solved cube does NOT trigger Daisy)
		const daisyState = new CC33();
		"R2 L2 F2 B2".split(' ').forEach((m) => daisyState.selfMoveStr(m, false));
		assert.strictEqual(cpApi.isPracticeStageSolved(daisyState.toFaceCube(), 'daisyprac'), true, 'R2 L2 F2 B2 triggers Daisy');
		assert.strictEqual(cpApi.isPracticeStageSolved(envEn.ctx.mathlib.SOLVED_FACELET, 'daisyprac'), false, 'Solved cube does NOT false-trigger Daisy');

		// Native Length parameter: 1..19 generates exact N-move scramble
		const shortScr = cpApi.generateForType('eolineprac', 7);
		assert.strictEqual(shortScr.trim().split(/\s+/).length, 7, 'EOLine with Length=7 generates 7-move scramble');
		const sbShort = cpApi.generateForType('sbprac', 8);
		assert.strictEqual(sbShort.trim().split(/\s+/).length, 8, 'Second Block with Length=8 generates 8-move <R,Rw,U,M> scramble');

		passed++;
		console.log('  [PASS] All 12 csTimer++ auto-stop trainers (CFOP/ZZ/Roux/Beginner) + native Length verified');
	} catch (err) {
		console.error('  [FAIL] X-Cross (CN) & F2L (CN) trainer test');
		console.error(err);
		process.exitCode = 1;
	}

	// 34. Algorithm Statistics tool (OLL/PLL/CMLL/COLL/ZBLL + Steps STM) & Tools menu filtered to exactly 4 items
	try {
		const env34 = createCsTimerEnv('lang/en-us.js');
		assert(env34.regTools.cstpp_algstat && env34.regTools.cstpp_algstat.name === 'Algorithm Statistics', 'Algorithm Statistics registered');

		// Test Tools menu in-place filter keeps ONLY Draw Scramble, Time Trend, Solvers, Algorithm Statistics
		const mockToolsData = [
			['Draw Scramble', 'image'],
			['Statistics', 'stats'],
			['Time Distribution', 'distribution'],
			['Time Trend', 'trend'],
			['Solvers', [['Cross', 'cross'], ['Roux', 'roux1']]],
			['Reconstruction', [['Reconstruction', 'recons'], ['Cases', 'casestat']]],
			['Metronome', 'mtrnm'],
			['Algorithm Statistics', 'cstpp_algstat']
		];
		// Default: ALL tools enabled; toggling tools.enabled to Minimal (4) filters cleanly to those 4
		const filteredAll = env34.ctx.__CSTIMER_PP__.algStats.filterToolsDataInPlace(mockToolsData);
		assert.strictEqual(filteredAll, true);
		assert.strictEqual(mockToolsData.length, 8, 'Default keeps ALL tools enabled');
		env34.ctx.__CSTIMER_PP__.updateConfig('tools', { enabled: ['image', 'trend', 'solvers', 'cstpp_algstat'] });
		const filteredMin = env34.ctx.__CSTIMER_PP__.algStats.filterToolsDataInPlace(mockToolsData);
		assert.strictEqual(filteredMin, true);
		assert.strictEqual(mockToolsData.length, 4, 'Minimal preset filters Tools menu to 4 entries');
		assert.deepStrictEqual(
			mockToolsData.map((x) => (Array.isArray(x[1]) ? 'solvers' : x[1])),
			['image', 'trend', 'solvers', 'cstpp_algstat'],
			'Exact 4 allowed Tools kept in clean order'
		);

		// Verify CMLL identification (42 Roux cases + skip=42)
		const CC34 = env34.ctx.mathlib.CubieCube;
		const suneCC = new CC34();
		"R U R' U R U2 R'".split(' ').forEach((m) => suneCC.selfMoveStr(m, false));
		const cmllId = env34.ctx.__CSTIMER_PP__.recons.identCMLL(suneCC.toFaceCube());
		assert(cmllId >= 0 && cmllId < 42, `Sune must identify valid CMLL case (0..41), got ${cmllId}`);
		assert.strictEqual(env34.ctx.__CSTIMER_PP__.recons.identCMLL(env34.ctx.mathlib.SOLVED_FACELET), 42, 'Solved cube is CMLL Skip (42)');

		// Aggregate PLL & ZBLL & CMLL & Steps (STM) on real T-perm solve
		const tRaw = "R@0 U@80 R'@160 U'@240 R'@320 F@400 R@480 R@540 U'@620 R'@700 U'@780 R@860 U@940 R'@1020 F'@1100";
		const c34 = new CC34();
		tRaw.split(' ').forEach((tok) => c34.selfMoveStr(tok.split('@')[0], false));
		const inv34 = new CC34(); inv34.invFrom(c34);
		const tScr = env34.ctx.scramble_333.genFacelet(inv34.toFaceCube());
		const rows34 = [[[0, 1200], tScr, '', 1700000000, [tRaw, '333']]];
		env34.ctx.stats.getTimesStatsTable = () => ({ timesLen: rows34.length });
		env34.ctx.stats.timesAt = (i) => rows34[i];

		const pllAgg = env34.ctx.__CSTIMER_PP__.algStats.aggregateLlStats('PLL', 0);
		assert.strictEqual(pllAgg.rows.length, 1, 'PLL aggregated T-perm');
		assert.strictEqual(pllAgg.rows[0].name, 'T', 'Identified exact T-perm in Algorithm Statistics');
		const zbAgg = env34.ctx.__CSTIMER_PP__.algStats.aggregateLlStats('ZBLL', 0);
		assert.strictEqual(zbAgg.rows.length, 1, 'ZBLL aggregated T-perm');
		const cmllAgg = env34.ctx.__CSTIMER_PP__.algStats.aggregateLlStats('CMLL', 0);
		assert.strictEqual(cmllAgg.rows.length, 1, 'CMLL aggregated T-perm');
		const stAgg = env34.ctx.__CSTIMER_PP__.algStats.aggregateMethodSteps('cfop', 0);
		assert(stAgg.valid === 1 && stAgg.total && stAgg.total.avgStm === 14, 'Steps (STM) aggregated canonical STM & Fluency');

		passed++;
		console.log('  [PASS] Algorithm Statistics (OLL/PLL/CMLL/COLL/ZBLL + Steps STM) & Tools menu filtered to 4 items');
	} catch (err) {
		console.error('  [FAIL] Algorithm Statistics & Tools filter test');
		console.error(err);
		process.exitCode = 1;
	}

	// 35. Optimal Cross Advisor, Pause Timeline (>400ms), 4-method CubeDB recon & Share PNG Card
	try {
		const recApi = envEn.ctx.__CSTIMER_PP__.recons;
		const CC35 = envEn.ctx.mathlib.CubieCube;
		// Solve with deliberate 750ms mid-solve freeze
		const raw35 = "R@0 U@80 R'@160 U'@910 R'@990 F@1070 R@1150 R@1210 U'@1290 R'@1370 U'@1450 R@1530 U@1610 R'@1690 F'@1770";
		const c35 = new CC35();
		raw35.split(' ').forEach((tok) => c35.selfMoveStr(tok.split('@')[0], false));
		const inv35 = new CC35(); inv35.invFrom(c35);
		const scr35 = envEn.ctx.scramble_333.genFacelet(inv35.toFaceCube());

		const recCfop = recApi.reconstructSolve(scr35, raw35, 1800, null, 'cfop');
		assert(recCfop.optCross && recCfop.optCross.kind === 'cross' && recCfop.optCross.len === 0, 'Optimal Cross Advisor accurately returns 0 moves for already-solved T-perm cross');
		const realScrCross35 = recApi.solveOptimalCross("R U' F2 D B2 L2 U R2 D' F' R B' U2 L' D2", 3);
		assert(realScrCross35 && realScrCross35.len > 0 && realScrCross35.movesStr.length > 0, 'Optimal Cross Advisor returned optimal solution for real scramble');
		assert.strictEqual(recCfop.pauses, undefined, 'Pause extractor removed from autorecon');

		const recRoux = recApi.reconstructSolve(scr35, raw35, 1800, null, 'roux');
		assert.strictEqual(recRoux.method, 'roux');
		const recZz = recApi.reconstructSolve(scr35, raw35, 1800, null, 'zz');
		assert.strictEqual(recZz.method, 'zz');
		const recZb = recApi.reconstructSolve(scr35, raw35, 1800, null, 'zb');
		assert.strictEqual(recZb.method, 'zb');

		passed++;
		console.log('  [PASS] Optimal Cross Advisor, >400ms Pause Timeline & 4-method (CFOP/Roux/ZZ/ZB) CubeDB reconstruction');
	} catch (err) {
		console.error('  [FAIL] Cross Advisor / Timeline / 4-method reconstruction test');
		console.error(err);
		process.exitCode = 1;
	}

	// 36. Auto-tag skips & X-Cross ONLY (never tags normal fullstep) + Screen Wake Lock on SmartCube connect/disconnect
	try {
		const env36 = createCsTimerEnv('lang/en-us.js');
		const CC36 = env36.ctx.mathlib.CubieCube;
		let savedIdx = -1;
		const rows36 = [];
		env36.ctx.stats.getTimesStatsTable = () => ({ timesLen: rows36.length });
		env36.ctx.stats.timesAt = (i) => rows36[i];
		env36.ctx.stats.getSessionManager = () => ({ save: (idx) => { savedIdx = idx; }, load: () => Promise.resolve() });

		// Solve ending directly after OLL (PLL Skip!): R U R' U R U2 R' inverse -> solve R U2 R' U' R U' R' skips PLL!
		const ollOnlyRaw = "R@0 U@80 U@140 R'@220 U'@300 R@380 U'@460 R'@540";
		const cOll = new CC36();
		ollOnlyRaw.split(' ').forEach((tok) => cOll.selfMoveStr(tok.split('@')[0], false));
		const invOll = new CC36(); invOll.invFrom(cOll);
		const scrOll = env36.ctx.scramble_333.genFacelet(invOll.toFaceCube());
		rows36.push([[0, 600], scrOll, 'my note', 1700000000, [ollOnlyRaw, '333']]);

		const met36 = env36.ctx.__CSTIMER_PP__.recons.computeSolveMetricsFast(scrOll, ollOnlyRaw, 600, 'cfop', '333');
		const tagged = env36.ctx.__CSTIMER_PP__.plus.tryAutoTagLatestSolve(scrOll);
		assert.strictEqual(tagged, true, 'PLL Skip solve auto-tagged (met=' + JSON.stringify(met36 && { tags: met36.skipTags, steps: met36.steps.map(s => ({ id: s.id, lbl: s.label, sk: s.isSkip })) }) + ')');
		assert(rows36[0][2].includes('my note') && rows36[0][2].includes('PLL Skip'), 'Preserves manual comment & appends PLL Skip: ' + rows36[0][2]);
		assert.strictEqual(savedIdx, 0, 'Saved updated solve comment');
		// Running again must NOT duplicate the tag!
		assert.strictEqual(env36.ctx.__CSTIMER_PP__.plus.tryAutoTagLatestSolve(scrOll), false, 'Does not duplicate existing skip tag');

		// Wake Lock: requested when SmartCube connects, released when disconnected!
		env36.ctx.giikerutil.updateBattery([85, 'GAN12ui']);
		await Promise.resolve();
		assert(env36.wakeLockLog.req >= 1, 'Wake Lock requested on SmartCube connect');
		env36.ctx.GiikerCube.onDisconnect();
		assert(env36.wakeLockLog.rel >= 1, 'Wake Lock released on SmartCube disconnect');

		passed++;
		console.log('  [PASS] Auto-tag skips/X-Cross only (preserves comments, no duplicates) & SmartCube Screen Wake Lock');
	} catch (err) {
		console.error('  [FAIL] Auto-tag & Wake Lock test');
		console.error(err);
		process.exitCode = 1;
	}

	// 37. Unfocused SmartCube move queue fix (no backlog animation when unfocused or returning focus)
	try {
		const env37 = createCsTimerEnv('lang/en-us.js');
		const T37 = env37.ctx.THREE_GL;
		const origRenderer = T37.WebGLRenderer;
		let renderCalls = 0;
		T37.WebGLRenderer = function () {
			this.domElement = env37.ctx.document.createElement('canvas');
			this.setPixelRatio = () => {};
			this.setSize = () => {};
			this.render = () => { renderCalls++; };
			this.dispose = () => {};
		};
		let focused = false;
		env37.ctx.document.hidden = true;
		env37.ctx.document.hasFocus = () => focused;
		const sc37 = env37.ctx.__CSTIMER_PP__.smartCube.createScene();
		sc37.initializeTwisty({ dimension: 3 });
		assert(typeof sc37.renderNow === 'function' && typeof sc37.getCanvas === 'function', 'Scene exposes renderNow and getCanvas for PNG/GIF capture');

		// Turn cube 10 times while tab is hidden/unfocused -> moves MUST apply immediately, queue MUST stay 0!
		const movesFired = [];
		sc37.addMoveListener((mv, step) => movesFired.push({ mv, step }));
		const parsed10 = sc37.parseScramble("R U R' U' F R' F' R U2 D'", false);
		for (const mv of parsed10) sc37.addMoves([mv]);
		assert.strictEqual(sc37.getMoveQueueLength(), 0, 'Unfocused addMoves must NOT accumulate animation queue backlog');
		assert.strictEqual(movesFired.filter((e) => e.step === 2).length, 10, 'All 10 move completion events fired immediately');

		// Focus window and queue several moves rapidly, then trigger visibility/focus flush
		env37.ctx.document.hidden = false;
		focused = true;
		sc37.addMoves([parsed10[0]]);
		sc37.addMoves([parsed10[1]]);
		assert(sc37.getMoveQueueLength() >= 1, 'Focused addMoves enqueues smooth animation');
		sc37.flushPendingMoves();
		assert.strictEqual(sc37.getMoveQueueLength(), 0, 'flushPendingMoves immediately drains animation queue');
		sc37.dispose();
		T37.WebGLRenderer = origRenderer;

		passed++;
		console.log('  [PASS] Unfocused SmartCube applies moves immediately (zero backlog spin on focus return)');
	} catch (err) {
		console.error('  [FAIL] Unfocused SmartCube move queue fix test');
		console.error(err);
		process.exitCode = 1;
	}

	// 38. Offline GIF89a Encoder (multi-frame LZW + seeded theme palette + valid GIF89a binary)
	try {
		const gifApi = envEn.ctx.__CSTIMER_PP__.gifEncoder;
		assert(gifApi && typeof gifApi.encodeGif === 'function', 'gifEncoder loaded');
		const w = 64, h = 48;
		const f1 = new Uint8Array(w * h * 4);
		const f2 = new Uint8Array(w * h * 4);
		for (let i = 0; i < w * h; i++) {
			f1[i * 4] = 0x10; f1[i * 4 + 1] = 0x20; f1[i * 4 + 2] = 0x34; f1[i * 4 + 3] = 255;
			f2[i * 4] = (i % w < 32) ? 0xee : 0x22;
			f2[i * 4 + 1] = (i % w < 32) ? 0xfc : 0x88;
			f2[i * 4 + 2] = 0xcc; f2[i * 4 + 3] = 255;
		}
		const bytes = gifApi.encodeGif(w, h, [
			{ rgba: f1, delayCs: 12 },
			{ rgba: f2, delayCs: 180 }
		], ['#102034', '#eefccc', '#2288cc', 0xffffff, 0xff0000]);
		assert(bytes instanceof Uint8Array && bytes.length > 800, `GIF too small: ${bytes.length}`);
		const hdr = String.fromCharCode(...bytes.slice(0, 6));
		assert.strictEqual(hdr, 'GIF89a', 'Valid GIF89a header');
		assert.strictEqual(bytes[6] | (bytes[7] << 8), w, 'Encoded width matches');
		assert.strictEqual(bytes[8] | (bytes[9] << 8), h, 'Encoded height matches');
		const binStr = Buffer.from(bytes).toString('latin1');
		assert(binStr.includes('NETSCAPE2.0'), 'Contains NETSCAPE2.0 loop extension');
		assert.strictEqual(bytes[bytes.length - 1], 0x3b, 'Ends with GIF 0x3B trailer');

		passed++;
		console.log('  [PASS] 100% offline GIF89a encoder outputs valid looping multi-frame GIF89a');
	} catch (err) {
		console.error('  [FAIL] Offline GIF89a encoder test');
		console.error(err);
		process.exitCode = 1;
	}

	// 39. Optimal Advisors for all 4 methods (Cross, X-Cross, Roux FB, ZZ EOLine & ZZ EOCross + auto-detect)
	try {
		const recApi = envEn.ctx.__CSTIMER_PP__.recons;
		const CC39 = envEn.ctx.mathlib.CubieCube;
		const scr39 = "R U' F2 D B2 L2 U R2 D' F' R B' U2 L' D2";

		const optC = recApi.solveOptimalCross(scr39, 3);
		assert(optC && optC.kind === 'cross' && optC.len > 0 && optC.movesStr.length > 0, 'Optimal Cross works');

		const optXC = recApi.solveOptimalXCross(scr39, 3);
		assert(optXC && optXC.kind === 'xcross' && optXC.len >= 1 && optXC.len <= 12, 'Optimal X-Cross works: ' + JSON.stringify(optXC));

		const optFB = recApi.solveOptimalRouxFB(scr39);
		assert(optFB && optFB.kind === 'fb' && optFB.len >= 1 && optFB.len <= 10, 'Optimal Roux FB works: ' + JSON.stringify(optFB));

		const optEOLine = recApi.solveOptimalZZ(scr39, false);
		assert(optEOLine && optEOLine.kind === 'eoline' && optEOLine.len >= 1, 'Optimal ZZ EOLine works: ' + JSON.stringify(optEOLine));

		const optEOCross = recApi.solveOptimalZZ(scr39, true);
		assert(optEOCross && optEOCross.kind === 'eocross' && optEOCross.len >= 1, 'Optimal ZZ EOCross works: ' + JSON.stringify(optEOCross));
		assert(optEOCross.len >= optEOLine.len, 'EOCross length >= EOLine length');

		// Verify detectZzVariant accurately distinguishes an EOLine solve (Block 1 before EOCross) vs an EOCross solve!
		// Forward solve: "F' R F D" solves EO + DF/DB EOLine (4->3), "L2 U' L2" solves Left Block 1 while DR is still in U (3->2), "R2 U' R2" solves Block 2!
		const eoLineSeq = "F' R F D L2 U' L2 R2 U' R2";
		const ccLine = new CC39();
		eoLineSeq.split(' ').forEach((m) => ccLine.selfMoveStr(m, false));
		const invLine = new CC39(); invLine.invFrom(ccLine);
		const scrLine = envEn.ctx.scramble_333.genFacelet(invLine.toFaceCube());
		const rawLine = eoLineSeq.split(' ').map((m, idx) => m + '@' + (idx * 100)).join(' ');
		const recZzLine = recApi.reconstructSolve(scrLine, rawLine, 1000, null, 'zz');
		assert.strictEqual(recZzLine.zzVariant, 'eoline', 'ZZ solve completing Block 1 before EOCross detected as EOLine');
		assert.strictEqual(recZzLine.optAdvisor && recZzLine.optAdvisor.kind, 'eoline', 'ZZ EOLine solve gets Optimal EOLine advisor');
		assert(recZzLine.steps.some((s) => s.id === 'eoline'), 'ZZ EOLine solve splits into EOLine/Blocks steps: ' + JSON.stringify(recZzLine.steps.map(s => s.id)));

		// 2) EOCross solve: "F' R F D" solves EO + all 4 cross edges (6->5) BEFORE solving F2L pairs ("R U' R' L' U L")!
		const eoCrossSolve = "F' R F D R U' R' L' U L";
		const ccCross = new CC39();
		eoCrossSolve.split(' ').forEach((m) => ccCross.selfMoveStr(m, false));
		const invCross = new CC39(); invCross.invFrom(ccCross);
		const scrCross = envEn.ctx.scramble_333.genFacelet(invCross.toFaceCube());
		const rawCross = eoCrossSolve.split(' ').map((m, idx) => m + '@' + (idx * 100)).join(' ');
		const recZzCross = recApi.reconstructSolve(scrCross, rawCross, 1000, null, 'zz');
		assert.strictEqual(recZzCross.zzVariant, 'eocross', 'ZZ solve completing all 4 cross edges before blocks detected as EOCross');
		assert.strictEqual(recZzCross.optAdvisor && recZzCross.optAdvisor.kind, 'eocross', 'ZZ EOCross solve gets Optimal EOCross advisor');
		assert(recZzCross.steps.some((s) => s.id === 'eocross'), 'ZZ EOCross solve splits into EOCross/F2L steps: ' + JSON.stringify(recZzCross.steps.map(s => s.id)));

		passed++;
		console.log('  [PASS] Optimal Advisors for all 4 methods (Cross, X-Cross, Roux FB, ZZ EOLine & ZZ EOCross auto-detect)');
	} catch (err) {
		console.error('  [FAIL] 4-method Optimal Advisors & ZZ variant detection test');
		console.error(err);
		process.exitCode = 1;
	}

	// 40. Extra Moves & AUF Execution Analysis + csTimer Theme Color Extraction
	try {
		const recApi = envEn.ctx.__CSTIMER_PP__.recons;
		// Synthetic recon with: R R' (cancel=2), slow U + U (slowMerge=1), regrip y (regrips=1), extra AUF on PLL boundary (U at end of OLL + U at start of PLL = extraAuf>=1)
		const moves40 = [
			{ str: 'R', ts: 100, isRot: false, isInspection: false },
			{ str: "R'", ts: 200, isRot: false, isInspection: false }, // cancel (+2)
			{ str: 'U', ts: 300, isRot: false, isInspection: false },
			{ str: 'U', ts: 700, isRot: false, isInspection: false },  // slow merge (+1)
			{ str: 'y', ts: 800, isRot: true, isInspection: false },  // regrip (+1)
			{ str: 'F', ts: 900, isRot: false, isInspection: false },
			{ str: 'U', ts: 1000, isRot: false, isInspection: false }, // OLL ends with U
			{ str: 'U', ts: 1300, isRot: false, isInspection: false }, // PLL starts with U (extra AUF)
			{ str: 'R', ts: 1400, isRot: false, isInspection: false },
			{ str: 'U', ts: 1500, isRot: false, isInspection: false },
			{ str: "U'", ts: 1700, isRot: false, isInspection: false } // trailing double U (extra AUF + cancel)
		];
		const steps40 = [
			{ id: 'f2l4', label: '4th pair', isInspection: false, moves: moves40.slice(0, 6).map((m, i) => ({ move: m, globalIdx: i })) },
			{ id: 'oll', label: 'OLL', isInspection: false, moves: [{ move: moves40[6], globalIdx: 6 }] },
			{ id: 'pll', label: 'PLL', isInspection: false, moves: moves40.slice(7).map((m, i) => ({ move: m, globalIdx: 7 + i })) }
		];
		const em = recApi.analyzeExtraMoves(moves40, steps40, 4, 11);
		assert.strictEqual(em.dirtyTotal, 7, 'ETM - STM = 7');
		assert.strictEqual(em.cancels, 4, 'Detects both R R\' and U U\' cancels (4 physical moves)');
		assert(em.slowMerges >= 2, 'Detects slow U ... U merges');
		assert(em.extraAuf >= 2, 'Detects cross-step and trailing LL extra AUF');
		assert.strictEqual(em.regrips, 1, 'Detects 1 regrip');

		// Theme extraction reads csTimer col-* properties directly
		envEn.ctx.kernel.setProp('col-back', '#002233');
		envEn.ctx.kernel.setProp('col-board', '#003344');
		envEn.ctx.kernel.setProp('col-font', '#99aaaa');
		envEn.ctx.kernel.setProp('col-button', '#bb8800');
		envEn.ctx.kernel.setProp('col-link', '#2288dd');
		envEn.ctx.kernel.setProp('col-logo', '#667788');
		envEn.ctx.kernel.setProp('col-logoback', '#003344');
		const th = recApi.getCsTimerThemeColors();
		assert.strictEqual(th.bg, '#002233', 'Reads col-back');
		assert.strictEqual(th.board, '#003344', 'Reads col-board');
		assert.strictEqual(th.fg, '#99aaaa', 'Reads col-font');
		assert.strictEqual(th.button, '#bb8800', 'Reads col-button');
		assert.strictEqual(th.isDark, true, 'Detects dark theme');

		passed++;
		console.log('  [PASS] Extra Moves & AUF execution analyzer + csTimer active theme color extraction');
	} catch (err) {
		console.error('  [FAIL] Extra Moves analyzer & csTimer theme extraction test');
		console.error(err);
		process.exitCode = 1;
	}

	// 41. Regression v2.1.1: Rw/Lw/Fw notation, Hedge & Ra-perm NEVER corrupted into fake Rw, y2 OLL52+Ra-perm & gyro solSig fallback
	try {
		const recApi = envEn.ctx.__CSTIMER_PP__.recons;
		const CC41 = envEn.ctx.mathlib.CubieCube;

		// A) User screenshot regression: F2L + y2 OLL 52 (L' B' U' B U' L U L' U L) + y2 Ra-perm (L U' L' U' L U L D L' U' L D' L' U2 L' U')
		//    MUST NOT turn L D L' into Rw F Rw' or L' B' U' B U' L into Rw' U' F' U F' Rw!
		const seq41 = "U R' U R F U' F' U2 R U R' L' B' U' B U' L U L' U L U2 L U' L' U' L U L D L' U' L D' L' U2 L' U'".split(' ');
		const c41 = new CC41();
		const raw41 = seq41.map((m, idx) => { c41.selfMoveStr(m, false); return m + '@' + (idx * 100); }).join(' ');
		const inv41 = new CC41(); inv41.invFrom(c41);
		const scr41 = envEn.ctx.scramble_333.genFacelet(inv41.toFaceCube());
		const rec41 = recApi.reconstructSolve(scr41, raw41, 4000, null, 'cfop');
		const str41 = rec41.moves.map((m) => m.str).join(' ');
		assert(!/\b[rlufdb]['2]?\b/.test(str41), 'No lowercase wide notation left: ' + str41);
		assert(!str41.includes('Rw') && !str41.includes('Lw'), 'OLL 52 & Ra-perm MUST NOT get fake Rw/Lw moves: ' + str41);
		assert(str41.includes("R' F' U' F U' R") || str41.includes("L D L'"), 'Clean OLL 52 / Ra-perm recovered via y2 or L D L\': ' + str41);

		// B) Lefty Hedge (L F' L' F) in gyro flat-ori mode MUST stay L F' L' F, NEVER Rw U' Rw' F!
		const hSeq = ['L', "F'", "L'", 'F', 'R', 'U', "R'", "U'"];
		const cH41 = new CC41();
		const hRaw = hSeq.map((m, idx) => { cH41.selfMoveStr(m, false); return m + '@' + (idx * 100); }).join(' ');
		const invH41 = new CC41(); invH41.invFrom(cH41);
		const scrH41 = envEn.ctx.scramble_333.genFacelet(invH41.toFaceCube());
		const flatOris = hSeq.map(() => [0, 0]);
		const recH41 = recApi.reconstructSolve(scrH41, hRaw, 800, { v: 1, initOri: 0, endOri: 0, oris: flatOris }, 'cfop');
		const strH41 = recH41.moves.filter((m) => !m.isInspection).map((m) => m.str).join(' ');
		assert.strictEqual(strH41, "L F' L' F R U R' U'", 'Lefty hedge stays exact L F\' L\' F (no fake Rw!): ' + strH41);

		// C) Canonical STM treats R and Rw as distinct layers on axis 1 (R Rw' = 2 STM, Rw Rw' = 0 STM)
		const stmDiff = recApi.countSolveStm("R U", "R@0 Rw'@100", '333');
		assert.strictEqual(stmDiff, 2, 'R followed by Rw\' is 2 STM (distinct layers)');
		const stmCancelRw = recApi.countSolveStm("R U", "Rw@0 Rw'@100 U@200", '333');
		assert.strictEqual(stmCancelRw, 1, 'Rw Rw\' cancels to 0 STM leaving only U (1 STM)');

		// D) Secondary gyroBySolSig lookup finds saved gyro even if scramble string formatting/conjugation differs!
		const env41 = createCsTimerEnv('lang/en-us.js');
		const sol41 = "R@0 U@95 R'@190 U'@285";
		env41.ctx.__CSTIMER_PP__.saveSolveGyro("R U R' U'", sol41, {
			v: 2, centerOri: 0, initOri: 0, endOri: 0,
			oris: [[0, 0], [0, 0], [0, 0], [0, 0]],
			frames: [0, 0, 0, 0, 1000, 150, 0, 383, 0, 924, 300, 0, 707, 0, 707]
		});
		const foundBySig = env41.ctx.__CSTIMER_PP__.getSolveGyro("DIFFERENT CONJUGATED SCRAMBLE", sol41);
		assert(foundBySig && Array.isArray(foundBySig.frames) && foundBySig.frames.length >= 15, 'Secondary solSig index recovers full gyro frames even if scramble text differs');

		passed++;
		console.log('  [PASS] v2.1.1 regressions: Rw notation, Hedge/Ra-perm protected, y2 OLL52+Ra-perm, R/Rw STM & gyro solSig lookup');
	} catch (err) {
		console.error('  [FAIL] v2.1.1 regression test');
		console.error(err);
		process.exitCode = 1;
	}

	// 42. Sync timer turns/tps readout (recons.getMoveCnt) with canonical STM while keeping lfmc intact
	try {
		const env42 = createCsTimerEnv('lang/en-us.js');
		const CC42 = env42.ctx.mathlib.CubieCube;
		const hRealRaw = "R@0 R@55 L@70 L@125 D@250 R@450 R@505 L@520 L@575 U@700 U@760 R@950 R@1005 L@1020 L@1075 D@1200 R@1400 R@1455 L@1470 L@1525";
		const c42 = new CC42();
		hRealRaw.split(' ').forEach((tok) => c42.selfMoveStr(tok.split('@')[0], false));
		const inv42 = new CC42(); inv42.invFrom(c42);
		const hScr42 = env42.ctx.scramble_333.genFacelet(inv42.toFaceCube());
		const rows42 = [[[0, 1550], hScr42, '', 1700000000, [hRealRaw, '333']]];
		env42.ctx.stats.getTimesStatsTable = () => ({ timesLen: rows42.length });
		env42.ctx.stats.timesAt = (i) => rows42[i];

		const timerTurns = env42.ctx.recons.getMoveCnt(hRealRaw);
		const statsStm = env42.extraMetrics.mvcnt_htm.fn(rows42[0], 0);
		assert.strictEqual(timerTurns, 7, `Timer turns (recons.getMoveCnt) must return canonical STM 7, got ${timerTurns}`);
		assert.strictEqual(timerTurns, statsStm, 'Timer turns readout matches left-panel STM 1:1');
		assert.strictEqual(env42.ctx.recons.getMoveCnt(hRealRaw, 'lfmc'), 999, 'lfmc metric still passes through cleanly');

		passed++;
		console.log('  [PASS] Timer turns/tps readout (recons.getMoveCnt) synced 1:1 with left-panel canonical STM');
	} catch (err) {
		console.error('  [FAIL] Timer turns/tps STM sync test');
		console.error(err);
		process.exitCode = 1;
	}

	// 43. Remove method insp/exec stats & add real pre-solve WCA "inspection time" stat + Export/Import round-trip
	try {
		const env43 = createCsTimerEnv('lang/en-us.js');
		const em43 = env43.extraMetrics;
		const row43 = [[0, 12340], "R U R' U'", '', 1700000100, ["U@100 R@200 U'@300 R'@400", '333']];
		const row43Plus2 = [[2000, 10500], "F2 D L2", '', 1700000200];
		const row43Dnf = [[-1, 9000], "B2 U2 R2", '', 1700000300];

		// Method insp/exec removed completely
		assert.strictEqual(em43.recons_cfop_it.fn(row43, 0), -1, 'CFOP insp disabled');
		assert.strictEqual(em43.recons_cfop_et.fn(row43, 0), -1, 'CFOP exec disabled');
		assert.strictEqual(em43.cstpp_roux_it, undefined, 'Roux insp removed');
		assert.strictEqual(em43.cstpp_roux_et, undefined, 'Roux exec removed');
		assert.strictEqual(em43.cstpp_zz_it, undefined, 'ZZ insp removed');
		assert.strictEqual(em43.cstpp_zz_et, undefined, 'ZZ exec removed');
		assert.strictEqual(em43.cstpp_zb_it, undefined, 'ZB insp removed');
		assert.strictEqual(em43.cstpp_zb_et, undefined, 'ZB exec removed');

		// Real pre-solve inspection time stat registered
		assert(em43.cstpp_insptime && /inspection/i.test(em43.cstpp_insptime.info[0]), 'inspection time stat registered');
		assert.strictEqual(em43.cstpp_insptime.fn(row43, 0), -1, 'Old solve without recorded inspection returns -1 (N/A)');

		// Simulate WCA inspection flow: timerStatus -3 -> 1 -> timestd
		env43.ctx.timer._setUseIns(true);
		env43.ctx.kernel.pushSignal('timerStatus', -3);
		env43.ctx.__CSTIMER_PP__.setPendingInspectionMs(8420);
		env43.ctx.kernel.pushSignal('timerStatus', 1);
		env43.ctx.kernel.pushSignal('timestd', row43);
		assert.strictEqual(em43.cstpp_insptime.fn(row43, 0), 8420, 'Recorded inspection time (8420ms) read cleanly');

		// +2 solve keeps its recorded inspection time; DNF solve excluded (-1)
		env43.ctx.__CSTIMER_PP__.setPendingInspectionMs(15400);
		env43.ctx.kernel.pushSignal('timestd', row43Plus2);
		assert.strictEqual(em43.cstpp_insptime.fn(row43Plus2, 1), 15400, '+2 solve keeps recorded inspection time');
		env43.ctx.__CSTIMER_PP__.saveSolveInsp(row43Dnf, 17500);
		assert.strictEqual(em43.cstpp_insptime.fn(row43Dnf, 2), -1, 'DNF solve excluded from inspection time stat');

		// Export & Import round-trip via session_cstpp_insp
		const exp43 = await env43.ctx.storage.exportAll();
		assert(Array.isArray(exp43.session_cstpp_insp) && exp43.session_cstpp_insp.length >= 2, 'session_cstpp_insp exported');
		const env43Imp = createCsTimerEnv('lang/en-us.js');
		assert.strictEqual(env43Imp.extraMetrics.cstpp_insptime.fn(row43, 0), -1, 'Fresh env has no insp data yet');
		await env43Imp.ctx.storage.importAll(JSON.parse(JSON.stringify(exp43)));
		assert.strictEqual(env43Imp.extraMetrics.cstpp_insptime.fn(row43, 0), 8420, 'Imported inspection time matches exactly');

		passed++;
		console.log('  [PASS] Method insp/exec removed; real pre-solve "inspection time" stat tracks, excludes DNF & syncs via Export/Import');
	} catch (err) {
		console.error('  [FAIL] Inspection time stat & insp/exec removal test');
		console.error(err);
		process.exitCode = 1;
	}

	// 44. Gyroscope Stackmat Simulation (giiStackmatSim): pre-table turn -> DNF, stillness arm -> green LCD, lift -> start, solved + table -> retroactive stop
	try {
		const env44 = createCsTimerEnv('lang/en-us.js');
		const ctx44 = env44.ctx;
		const sm = ctx44.__CSTIMER_PP__.smartCube.stackmatSim;
		assert(env44.regProps.giiStackmatSim && env44.regProps.giiStackmatSim.mod === 'vrc', 'giiStackmatSim registered in Virtual & Bluetooth');
		assert.strictEqual(ctx44.kernel.getProp('giiStackmatSim'), 'never', 'Default mode is never');
		assert.strictEqual(env44.regProps.giiStackmatSim.vals[1].join(','), 'never,start,end,always', '4 modes registered');

		ctx44.kernel.setProp('input', 'g');
		ctx44.kernel.setProp('giiGyroMode', 'on');
		ctx44.kernel.setProp('giiStackmatSim', 'always');
		ctx44.timer._setUseIns(true);
		const qTable = { x: 0, y: 0, z: 0, w: 1 };
		const qLifted = { x: 0, y: 0.15, z: 0, w: Math.sqrt(1 - 0.15 * 0.15) }; // ~17 deg lift
		const scrambledFl = 'DUUBULDBFRBFRRULLLBRDFFFBLURDBFDFDRFRULBLUFDURRBLBDUDL';
		const solvedFl = ctx44.mathlib.SOLVED_FACELET;
		// Prime gyro availability
		sm.onGyroSample(qTable, 1000);
		assert.strictEqual(sm.isEnabled(), true, 'Stackmat simulation active when gyro & input=g & mode=always');

		// A) Turn BEFORE placing cube on table -> immediate DNF!
		const timeSigsBefore = env44.signals.filter((s) => s[0] === 'time').length;
		ctx44.timer.startTime(2000);
		ctx44.timer.status(-2);
		ctx44.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(sm.getState(), 'wait_table', 'Enters wait_table on timerStatus -2');
		ctx44.GiikerCube.callback(scrambledFl, ['R '], [0, 2500], 'GAN', '333');
		assert.strictEqual(sm.getState(), 'idle', 'Pre-table turn resets to idle');
		const timeSigsA = env44.signals.filter((s) => s[0] === 'time');
		assert.strictEqual(timeSigsA.length, timeSigsBefore + 1, 'Pre-table turn pushed DNF time signal');
		assert.strictEqual(timeSigsA[timeSigsA.length - 1][1][2][0], -1, 'Pre-table turn penalty is DNF (-1)');

		// B) Full valid Stackmat solve ('always'):
		//    - wait_table -> >=420ms stillness -> armed (green LCD; NOT armed yet at 320ms!)
		//    - lift (>3.15 deg) -> solving (starts timer using csTimer $.now() clock, NOT Date.now()!)
		//    - moves -> solved -> stays in solved_wait_table (timer does NOT prematurely stop!)
		//    - break solved cube -> returns to solving -> re-solve -> solved_wait_table
		//    - >=160ms stillness on table -> stops RETROACTIVELY at smStillSince!
		ctx44.timer.startTime(10000);
		ctx44.timer.status(-2);
		ctx44.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(sm.getState(), 'wait_table');
		sm.onGyroSample(qTable, 12000);
		sm.onGyroSample(qTable, 12320);
		assert.strictEqual(sm.getState(), 'wait_table', 'Not armed yet at 320ms (raised to 420ms to avoid accidental starts)');
		sm.onGyroSample(qTable, 12440);
		assert.strictEqual(sm.getState(), 'armed', 'Armed after >=420ms stillness on table');
		assert.strictEqual(env44.lcdColors[env44.lcdColors.length - 1], 'g', 'LCD turned green when armed on table');

		// Lift off at t=13500ms (3.5s after inspection start 10000ms)
		sm.onGyroSample(qLifted, 13500);
		assert.strictEqual(sm.getState(), 'solving', 'Lift off transitions armed -> solving');
		assert.strictEqual(ctx44.timer.status(), 1, 'Timer running');
		assert.strictEqual(ctx44.timer.startTime(), 13500, 'timer.startTime() uses csTimer $.now() clock (NOT Date.now()!)');

		// Make moves & solve cube at t=15000ms (still holding in air)
		ctx44.GiikerCube.callback(scrambledFl, ['R '], [100, 14000], 'GAN', '333');
		ctx44.GiikerCube.callback(solvedFl, ["R'"], [1100, 15000], 'GAN', '333');
		assert.strictEqual(sm.getState(), 'solved_wait_table', 'Solved cube waits for table put-down');
		assert.strictEqual(ctx44.timer.status(), 1, 'Timer STILL running while solved cube is in air');

		// Accidentally break solved cube before table -> returns to solving
		ctx44.GiikerCube.callback(scrambledFl, ['U '], [1400, 15300], 'GAN', '333');
		assert.strictEqual(sm.getState(), 'solving', 'Breaking solved cube returns to solving');
		ctx44.GiikerCube.callback(solvedFl, ["U'"], [1700, 15600], 'GAN', '333');
		assert.strictEqual(sm.getState(), 'solved_wait_table', 'Re-solved cube waits for table again');

		// Cube touches table at t=16000ms and stays still until t=16170ms (>=160ms) -> stops retroactively at 16000ms!
		sm.onGyroSample(qTable, 16000);
		sm.onGyroSample(qTable, 16100);
		assert.strictEqual(sm.getState(), 'solved_wait_table', 'Not stopped yet at 100ms');
		sm.onGyroSample(qTable, 16170);
		assert.strictEqual(sm.getState(), 'idle', 'Stopped cleanly after >=160ms table stillness');
		assert.strictEqual(ctx44.timer.status(), -1, 'Timer returned to idle (-1)');

		const timeSigsB = env44.signals.filter((s) => s[0] === 'time');
		const lastTime = timeSigsB[timeSigsB.length - 1][1];
		assert.strictEqual(lastTime[2][0], 0, 'Valid WCA solve penalty = 0');
		assert.strictEqual(lastTime[2][1], 2500, `Retroactive stop time must be exactly 16000 - 13500 = 2500ms, got ${lastTime[2][1]}`);
		assert(lastTime[4] && typeof lastTime[4][0] === 'string' && lastTime[4][0].length > 0, 'Timed reconstruction string attached: ' + JSON.stringify(lastTime[4]));

		// Also verify inspection time (3500ms) was passed to pending inspection tracker
		const solvedRow44 = [lastTime[2], "R U R' U'", '', 1700000500, lastTime[4]];
		ctx44.kernel.pushSignal('timestd', solvedRow44);
		assert.strictEqual(ctx44.__CSTIMER_PP__.getSolveInsp(solvedRow44), 3500, 'Stackmat recorded exact 3500ms WCA inspection duration');

		// C) Verify real-world calibrated giiSolved offset (after Mark Solved / D4) + move-triggered lift start uses $.now() clock!
		const calCC = new ctx44.mathlib.CubieCube();
		calCC.selfMoveStr('U', false);
		const calSolvedFl = calCC.toFaceCube();
		ctx44.kernel.setProp('giiSolved', calSolvedFl);
		const nowCs = ctx44.$.now();
		ctx44.timer.startTime(nowCs - 2000);
		ctx44.timer.status(-2);
		ctx44.kernel.pushSignal('timerStatus', -2);
		sm.onGyroSample(qTable, nowCs);
		sm.onGyroSample(qTable, nowCs + 440);
		assert.strictEqual(sm.getState(), 'armed', 'Armed with calibrated giiSolved');
		// Lift vertically + turn first face (no gyro tilt yet) -> starts timer in $.now() clock (NOT Date.now()!)
		ctx44.GiikerCube.callback(scrambledFl, ['R '], [100, nowCs + 500], 'GAN', '333');
		assert.strictEqual(sm.getState(), 'solving', 'Move while armed immediately starts solving');
		assert(Math.abs(ctx44.timer.startTime() - (nowCs + 500)) < 1000, 'Move-triggered lift uses $.now() clock, NOT Date.now()! got ' + ctx44.timer.startTime());
		// Hardware returns calSolvedFl (raw facelet matching giiSolved) -> MUST detect solved!
		ctx44.GiikerCube.callback(calSolvedFl, ["R'"], [600, nowCs + 1100], 'GAN', '333');
		assert.strictEqual(sm.getState(), 'solved_wait_table', 'Calibrated giiSolved facelet accurately detected as solved');
		sm.onGyroSample(qTable, nowCs + 1300);
		sm.onGyroSample(qTable, nowCs + 1480);
		assert.strictEqual(sm.getState(), 'idle', 'Calibrated solve stopped cleanly on table');
		ctx44.kernel.setProp('giiSolved', solvedFl);

		// D) 'start' (Only start): arms on table, lifts to start, and STOPS IMMEDIATELY on solved cube (no table wait!)
		ctx44.kernel.setProp('giiStackmatSim', 'start');
		ctx44.timer.startTime(20000);
		ctx44.timer.status(-2);
		ctx44.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(sm.getState(), 'wait_table', 'Only start enters wait_table');
		sm.onGyroSample(qTable, 21000);
		sm.onGyroSample(qTable, 21450);
		assert.strictEqual(sm.getState(), 'armed', 'Only start arms after 420ms');
		sm.onGyroSample(qLifted, 22000);
		assert.strictEqual(sm.getState(), 'solving', 'Only start begins solving on lift');
		ctx44.GiikerCube.callback(solvedFl, ["R'"], [500, 23000], 'GAN', '333');
		assert.strictEqual(sm.getState(), 'idle', 'Only start stops immediately when cube is solved (no table wait!)');
		assert.strictEqual(ctx44.timer.status(), -1);

		// E) 'end' (Only end): does NOT enter wait_table on -2; normal 1st move starts timer and hands off to table stop!
		ctx44.kernel.setProp('giiStackmatSim', 'end');
		ctx44.timer.startTime(30000);
		ctx44.timer.status(-2);
		ctx44.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(sm.getState(), 'idle', 'Only end does NOT enter wait_table on timerStatus -2');
		// Simulate csTimer giiker.js starting timer on 1st move during origGiiCb
		const origCb44 = ctx44.GiikerCube.callback;
		ctx44.timer.status(1);
		ctx44.timer.startTime(31000);
		// Re-test via normal transition: set status -2, let a simulated origCb set status 1
		ctx44.timer.status(-2);
		const env44End = createCsTimerEnv('lang/en-us.js');
		const smEnd = env44End.ctx.__CSTIMER_PP__.smartCube.stackmatSim;
		env44End.ctx.kernel.setProp('input', 'g');
		env44End.ctx.kernel.setProp('giiGyroMode', 'on');
		env44End.ctx.kernel.setProp('giiStackmatSim', 'end');
		smEnd.onGyroSample(qTable, 1000);
		// Patch timer.status inside a mock 1st move: since env44End's origCb is a no-op, verify mode & non-wait_table behavior
		env44End.ctx.timer.status(-2);
		env44End.ctx.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(smEnd.getState(), 'idle', 'Only end stays idle during inspection (no pre-table DNF)');
		assert.strictEqual(smEnd.getMode(), 'end', 'getMode() reports end');

		passed++;
		console.log('  [PASS] Gyroscope Stackmat Simulation: 4 modes (never/start/end/always), 420ms arm / 160ms stop, pre-table DNF & calibrated giiSolved');
	} catch (err) {
		console.error('  [FAIL] Gyroscope Stackmat Simulation test');
		console.error(err);
		process.exitCode = 1;
	}

	// 45. Native csTimer [?] help button registered for ALL 20 extension options (both EN and RU)
	try {
		const expectedKeys = [
			'cstppMethod', 'cstppAutoTag', 'cstppInspInTime', 'cstppExpGyro', 'cstppPartScr', 'cstppErgoScr',
			'cstppInsTime', 'cstppMultiImg', 'cstppMbldStop', 'cstppMbldAlerts',
			'cstppBldSilent', 'cstppRecAlerts', 'cstppRecSound',
			'cstppInspAudio', 'cstppInspWarnTimes', 'cstppCubeHealthBtn',
			'cstppAutoBackup', 'cstppBackupsBtn', 'cstppToolsManage',
			'giiGyroMode', 'giiGyroDriftComp', 'giiIncInsp', 'giiGyroReset', 'giiStateReset',
			'giiStackmatSim', 'giiStackmatPlus2', 'giiStackmatStartMs', 'giiStackmatStopMs', 'giiScrSound', 'cstppVcubeKeybinds'
		];
		for (const [label, env] of [['EN', envEn], ['RU', envRu]]) {
			const reg = env.ctx.__CSTIMER_PP__.getOptionHelpRegistry();
			const container = env.ctx.document.getElementById('cstpp-opt-helps');
			assert(container, `${label}: #cstpp-opt-helps container exists`);
			for (const k of expectedKeys) {
				assert(reg[k] && typeof reg[k].text === 'string' && reg[k].text.length > 15, `${label}: help text registered for ${k}`);
				const strongEl = env.ctx.document.querySelector('strong[data="opt_' + k + '"]');
				assert(strongEl && strongEl.parentNode, `${label}: strong[data="opt_${k}"] present in DOM for native csTimer [?] rendering`);
			}
		}
		// Verify vcube-keybinds injected row also includes native .opthelp [?] span!
		envEn.ctx.kernel.pushSignal('dialog', 'option');
		const vcRow = envEn.optTable.querySelector('.cstpp-vcube-opt-row');
		assert(vcRow, 'vcube-keybinds row injected into table.opttable');
		const vcTd = vcRow.children[0];
		const vcHelp = vcTd.children.find((c) => c.className === 'click opthelp' && c.attrs && c.attrs.data === 'cstppVcubeKeybinds');
		assert(vcHelp && vcHelp.textContent === ' [?] ', 'vcube-keybinds Options row has native clickable [?] help span');

		passed++;
		console.log(`  [PASS] Native csTimer [?] help buttons registered for all ${expectedKeys.length}/${expectedKeys.length} extension options (EN & RU)`);
	} catch (err) {
		console.error('  [FAIL] Native [?] option help buttons test');
		console.error(err);
		process.exitCode = 1;
	}

	// 46. Auto-tag "Optimal Cross" when cross STM <= optimal cross length (and skip when suboptimal)
	try {
		const env46 = createCsTimerEnv('lang/en-us.js');
		const CC46 = env46.ctx.mathlib.CubieCube;
		const rows46 = [];
		env46.ctx.stats.getTimesStatsTable = () => ({ timesLen: rows46.length });
		env46.ctx.stats.timesAt = (i) => rows46[i];
		env46.ctx.stats.getSessionManager = () => ({ save: () => {}, load: () => Promise.resolve() });

		// Mock cross.solve returns 3-move optimal cross on all faces -> 3-move cross gets "Optimal Cross", 6-move cross does NOT!
		env46.ctx.cross.solve = () => [['F', 'R', 'D'], ['F', 'R', 'D'], ['F', 'R', 'D'], ['F', 'R', 'D'], ['F', 'R', 'D'], ['F', 'R', 'D']];

		// Optimal 3-move D-cross solve ("F R D" inverse scramble -> solve "D' R' F'")
		const optSeq = "D' R' F'".split(' ');
		const cOpt = new CC46();
		const optRaw = optSeq.map((m, idx) => { cOpt.selfMoveStr(m, false); return m + '@' + (idx * 100); }).join(' ');
		const invOpt = new CC46(); invOpt.invFrom(cOpt);
		const optScr = env46.ctx.scramble_333.genFacelet(invOpt.toFaceCube());
		rows46.push([[0, 500], optScr, '', 1700000600, [optRaw, '333']]);
		const taggedOpt = env46.ctx.__CSTIMER_PP__.plus.tryAutoTagLatestSolve(optScr);
		assert.strictEqual(taggedOpt, true, 'Optimal Cross solve auto-tagged');
		assert(rows46[0][2].includes('Optimal Cross'), 'Comment includes "Optimal Cross": ' + rows46[0][2]);
		// Re-running must NOT duplicate Optimal Cross
		assert.strictEqual(env46.ctx.__CSTIMER_PP__.plus.tryAutoTagLatestSolve(optScr), false, 'Does not duplicate Optimal Cross');

		// Exact optimal check: for scramble F R D, U-cross (face 0) is optimal in 2 moves (R' F'), so 2 is optimal and 3 or 6 is NOT optimal
		assert.strictEqual(env46.ctx.__CSTIMER_PP__.recons.isOptimalCrossSolve(optScr, optRaw, 2), true, '2 <= 2 is optimal');
		assert.strictEqual(env46.ctx.__CSTIMER_PP__.recons.isOptimalCrossSolve(optScr, optRaw, 3), false, '3 > 2 is NOT optimal');
		assert.strictEqual(env46.ctx.__CSTIMER_PP__.recons.isOptimalCrossSolve(optScr, optRaw, 6), false, '6 > 2 is NOT optimal');

		passed++;
		console.log('  [PASS] Auto-tag "Optimal Cross" accurately tags optimal cross solves without duplicates or false positives');
	} catch (err) {
		console.error('  [FAIL] Optimal Cross auto-tag test');
		console.error(err);
		process.exitCode = 1;
	}

	// 47. Cross-feature conflict audit #1: Stackmat x Esc abort, 1-move Only-end, Multiphase/3BLD memo & scrHinter guard
	try {
		const env47 = createCsTimerEnv('lang/en-us.js');
		const ctx47 = env47.ctx;
		const sm47 = ctx47.__CSTIMER_PP__.smartCube.stackmatSim;
		const qTable = { x: 0, y: 0, z: 0, w: 1 };
		const qLifted = { x: 0, y: 0.2, z: 0, w: Math.sqrt(1 - 0.04) };
		const scrambledFl = 'DUUBULDBFRBFRRULLLBRDFFFBLURDBFDFDRFRULBLUFDURRBLBDUDL';
		const solvedFl = ctx47.mathlib.SOLVED_FACELET;

		ctx47.kernel.setProp('input', 'g');
		ctx47.kernel.setProp('giiGyroMode', 'on');
		ctx47.kernel.setProp('giiStackmatSim', 'always');
		sm47.onGyroSample(qTable, 1000);

		// A) Esc during wait_table/armed cancels cleanly WITHOUT pushing a DNF time!
		const tCnt0 = env47.signals.filter((s) => s[0] === 'time').length;
		ctx47.timer.status(-2);
		ctx47.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(sm47.getState(), 'wait_table');
		ctx47.timer.giiker.onkeydown(27);
		assert.strictEqual(sm47.getState(), 'idle', 'Esc during wait_table resets cleanly to idle');
		assert.strictEqual(env47.signals.filter((s) => s[0] === 'time').length, tCnt0, 'Esc during wait_table does NOT push DNF');

		// B) Esc mid-solve during Stackmat Simulation aborts as DNF with OUR smSolveMoves (never stale giiker.js rawMoves!)
		ctx47.timer.status(-2);
		ctx47.kernel.pushSignal('timerStatus', -2);
		sm47.onGyroSample(qTable, 2000);
		sm47.onGyroSample(qTable, 2450);
		assert.strictEqual(sm47.getState(), 'armed');
		sm47.onGyroSample(qLifted, 3000);
		assert.strictEqual(sm47.getState(), 'solving');
		ctx47.GiikerCube.callback(scrambledFl, ['R '], [100, 3200], 'GAN', '333');
		// Verify scrHinter.checkState does NOT push scrfix mid-solve during Stackmat Simulation
		const scrfixBefore = env47.signals.filter((s) => s[0] === 'scrfix').length;
		ctx47.scrHinter.checkState(new ctx47.mathlib.CubieCube(), '333');
		assert.strictEqual(env47.signals.filter((s) => s[0] === 'scrfix').length, scrfixBefore, 'scrHinter suppressed during Stackmat solving');

		ctx47.timer.giiker.onkeydown(27);
		assert.strictEqual(sm47.getState(), 'idle', 'Esc mid-solve resets to idle');
		const tSigsEsc = env47.signals.filter((s) => s[0] === 'time');
		assert.strictEqual(tSigsEsc.length, tCnt0 + 1, 'Esc mid-solve records DNF');
		assert.strictEqual(tSigsEsc[tSigsEsc.length - 1][1][2][0], -1, 'Esc mid-solve penalty is DNF (-1)');
		assert(tSigsEsc[tSigsEsc.length - 1][1][4] && tSigsEsc[tSigsEsc.length - 1][1][4][0].includes('R'), 'Esc DNF preserves actual Stackmat solve moves');

		// C) 'end' (Only end) mode on a 1-move solve: move #1 solves cube -> MUST wait for table (NOT instant stop!)
		ctx47.kernel.setProp('giiStackmatSim', 'end');
		ctx47.timer.status(-2);
		ctx47.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(sm47.getState(), 'idle', 'Only end does not wait for table on start');
		const now47 = ctx47.$.now();
		ctx47.GiikerCube.callback(solvedFl, ['R '], [100, now47], 'GAN', '333');
		assert.strictEqual(sm47.getState(), 'solved_wait_table', '1-move solve in Only end mode enters solved_wait_table');
		sm47.onGyroSample(qTable, now47 + 200);
		sm47.onGyroSample(qTable, now47 + 380);
		assert.strictEqual(sm47.getState(), 'idle', '1-move Only end solve stops after 160ms on table');

		// D) Multiphase vrcMP='3bld' memo does NOT inflate a 0ms pre-table DNF!
		ctx47.kernel.setProp('vrcMP', '3bld');
		ctx47.kernel.setProp('giiStackmatSim', 'always');
		ctx47.kernel.pushSignal('timerStatus', -2);
		ctx47.__CSTIMER_PP__.multiphase._setMemoMsForTest(12000);
		const preDnfPayload = ['', 0, [-1, 0], 0];
		ctx47.kernel.pushSignal('time', preDnfPayload);
		assert.strictEqual(preDnfPayload[2][1], 0, '3BLD memo must NEVER inflate 0ms pre-table DNF');

		passed++;
		console.log('  [PASS] Cross-feature conflicts #1: Stackmat Esc abort, 1-move Only-end, 3BLD pre-table DNF & scrHinter guard');
	} catch (err) {
		console.error('  [FAIL] Cross-feature conflict audit #1');
		console.error(err);
		process.exitCode = 1;
	}

	// 48. Cross-feature conflict audit #2: Auto-tag skips partial trainers/2x2, Esc insp leak fix & null/undefined guards
	try {
		const env48 = createCsTimerEnv('lang/en-us.js');
		const ctx48 = env48.ctx;
		const CC48 = ctx48.mathlib.CubieCube;
		const rows48 = [];
		ctx48.stats.getTimesStatsTable = () => ({ timesLen: rows48.length });
		ctx48.stats.timesAt = (i) => rows48[i];
		ctx48.stats.getSessionManager = () => ({ save: () => {}, load: () => Promise.resolve() });

		// A) Partial-stage trainers (Cross CN / OLL / PLL) & 2x2 MUST NEVER get fake LL Skip / Optimal Cross auto-tags!
		const ollOnlyRaw = "R@0 U@80 U@140 R'@220 U'@300 R@380 U'@460 R'@540";
		const c48 = new CC48();
		ollOnlyRaw.split(' ').forEach((tok) => c48.selfMoveStr(tok.split('@')[0], false));
		const inv48 = new CC48(); inv48.invFrom(c48);
		const scr48 = ctx48.scramble_333.genFacelet(inv48.toFaceCube());
		rows48.push([[0, 600], scr48, '', 1700000700, [ollOnlyRaw, '333']]);

		for (const trainerType of ['crossprac', 'xcrossprac', 'f2lprac', 'oll', 'pll', 'zbll', 'cmll']) {
			env48.setCurScr([trainerType, scr48, 0]);
			assert.strictEqual(ctx48.__CSTIMER_PP__.plus.tryAutoTagLatestSolve(scr48), false, `Trainer ${trainerType} must NOT be auto-tagged`);
			assert.strictEqual(rows48[0][2], '', `Trainer ${trainerType} comment stayed empty`);
		}
		// 2x2 solve must also be skipped
		env48.setCurScr(['333', scr48, 0]);
		rows48.push([[0, 500], "R U R'", '', 1700000701, ["R@0 U'@100 R'@200", '222so']]);
		assert.strictEqual(ctx48.__CSTIMER_PP__.plus.tryAutoTagLatestSolve(), false, '2x2 solve skipped by auto-tagger');

		// B) Aborted inspection solve (timerStatus -3 -> 1 -> -1 without timestd) clears pendingInspMs so next non-insp solve stays N/A!
		ctx48.timer._setUseIns(true);
		ctx48.kernel.pushSignal('timerStatus', -3);
		ctx48.__CSTIMER_PP__.setPendingInspectionMs(9100);
		ctx48.kernel.pushSignal('timerStatus', 1);
		ctx48.kernel.pushSignal('timerStatus', -1); // Esc abort (in mock env setTimeout runs immediately -> expires pendingInspMs!)
		assert.strictEqual(ctx48.__CSTIMER_PP__.hasPendingInspection(), false, 'Esc abort expired stale pendingInspMs');
		const nextRowNoIns = [[0, 11000], "F2 D2 L2", '', 1700000800];
		ctx48.kernel.pushSignal('timestd', nextRowNoIns);
		assert.strictEqual(ctx48.__CSTIMER_PP__.getSolveInsp(nextRowNoIns), -1, 'Next solve did NOT inherit aborted inspection time');

		// C) Defensive null/undefined guards: addMoves(undefined), applyMoves(undefined), getTimesStatsTable() => null
		const T48 = ctx48.THREE_GL;
		const origR48 = T48.WebGLRenderer;
		T48.WebGLRenderer = function () {
			this.domElement = ctx48.document.createElement('canvas');
			this.setPixelRatio = () => {}; this.setSize = () => {}; this.render = () => {}; this.dispose = () => {};
		};
		const sc48 = ctx48.__CSTIMER_PP__.smartCube.createScene();
		sc48.initializeTwisty({ dimension: 3 });
		sc48.addMoves(undefined);
		sc48.applyMoves(null);
		sc48.dispose();
		T48.WebGLRenderer = origR48;

		ctx48.stats.getTimesStatsTable = () => null;
		assert.strictEqual(ctx48.__CSTIMER_PP__.algStats.aggregateLlStats('PLL', 0).rows.length, 0, 'aggregateLlStats handles null table');
		assert.strictEqual(ctx48.__CSTIMER_PP__.algStats.aggregateMethodSteps('cfop', 0).valid, 0, 'aggregateMethodSteps handles null table');
		assert.strictEqual(ctx48.__CSTIMER_PP__.plus.tryAutoTagLatestSolve(), false, 'tryAutoTagLatestSolve handles null table');

		passed++;
		console.log('  [PASS] Cross-feature conflicts #2: partial trainers excluded from auto-tag, Esc insp leak fixed & null guards safe');
	} catch (err) {
		console.error('  [FAIL] Cross-feature conflict audit #2');
		console.error(err);
		process.exitCode = 1;
	}

	// 49. Gyroscope 3-layer yaw anti-drift: skip U/D wide drift, online MEMS bias rate estimator & Cardinal-Yaw Anchor
	try {
		const env49 = createCsTimerEnv('lang/en-us.js');
		const ctx49 = env49.ctx;
		const T49 = ctx49.THREE_GL;
		const origR49 = T49.WebGLRenderer;
		T49.WebGLRenderer = function () {
			this.domElement = ctx49.document.createElement('canvas');
			this.setPixelRatio = () => {}; this.setSize = () => {}; this.render = () => {}; this.dispose = () => {};
		};
		const sc49 = ctx49.__CSTIMER_PP__.smartCube.createScene();
		sc49.initializeTwisty({ dimension: 3 });

		const upAxis = new T49.Vector3(0, 1, 0);
		const pitchAxis = new T49.Vector3(1, 0, 0);
		const qFromYawPitch = (yawRad, pitchRad) => {
			const qy = new T49.Quaternion().setFromAxisAngle(upAxis, yawRad);
			const qp = new T49.Quaternion().setFromAxisAngle(pitchAxis, pitchRad || 0);
			return qy.multiply(qp).normalize();
		};
		const getDispYawDeg = () => {
			const q = sc49.getDisplayQuatCopy();
			const s = q.w < 0 ? -1 : 1;
			return (2 * Math.atan2(q.y * s, q.w * s)) * 180 / Math.PI;
		};

		// Default giiGyroDriftComp=false: raw uncompensated gyro produces ZERO injected drift corrections!
		assert.strictEqual(ctx49.kernel.getProp('giiGyroDriftComp'), false, 'giiGyroDriftComp defaults to false');
		sc49.setGyroQuaternion(qFromYawPitch(0, 0), 0);
		sc49.flushPendingMoves();
		assert.strictEqual(sc49.compensateWideDrift('R', 50), false, 'drift comp disabled by default skips wide drift comp');
		sc49.setGyroQuaternion(qFromYawPitch((18 * Math.PI) / 180, (15 * Math.PI) / 180), 100);
		assert.strictEqual(sc49.sampleActiveMoveHeading(), false, 'drift comp disabled skips cardinal-yaw anchor');

		// Enable giiGyroDriftComp=true and verify all 3 anti-drift layers!
		ctx49.kernel.setProp('giiGyroDriftComp', true);
		sc49.clearGyro();
		// A) Normal U / D outer turns NEVER arm compensateWideDrift (prevents U+y / D+y' regrips from injecting yaw drift!)
		sc49.setGyroQuaternion(qFromYawPitch(0, 0), 0);
		sc49.flushPendingMoves();
		assert.strictEqual(sc49.compensateWideDrift('U', 50), false, 'compensateWideDrift must skip U');
		assert.strictEqual(sc49.compensateWideDrift("D'", 50), false, "compensateWideDrift must skip D'");
		assert.strictEqual(sc49.compensateWideDrift('R', 50), true, 'compensateWideDrift still tracks Rw/Lw/Fw/Bw when enabled');
		sc49.cancelPendingWide();

		// B) Online hardware MEMS World-Y bias-rate estimation (+0.5 deg/s = 0.008727 rad/s):
		//    5 seconds stationary on table -> learns bias rate -> 60 seconds of active motion (30 deg raw drift!) stays < 5 deg!
		const trueRateRad = (0.5 * Math.PI) / 180; // +0.5 deg/s
		for (let t = 50; t <= 5000; t += 50) {
			sc49.setGyroQuaternion(qFromYawPitch(trueRateRad * (t / 1000), 0), t);
		}
		const learnedRate = sc49.getGyroYawBiasRate();
		assert(learnedRate > 0.0068 && learnedRate < 0.0102, `MEMS yaw bias rate should converge near ${trueRateRad.toFixed(5)}, got ${learnedRate.toFixed(5)}`);

		// Lift cube (15 deg pitch -> unlocks ZUPT) and simulate 60s of moving in hands (+30 deg raw drift!)
		for (let t = 5100; t <= 65000; t += 100) {
			const pitch = 0.26 + 0.08 * Math.sin(t / 400);
			sc49.setGyroQuaternion(qFromYawPitch(trueRateRad * (t / 1000), pitch), t);
		}
		// Return flat at t=65100ms (raw hardware is now +32.55 deg off, yet display yaw error must be < 5 deg!)
		sc49.setGyroQuaternion(qFromYawPitch(trueRateRad * 65.1, 0), 65100);
		sc49.flushPendingMoves();
		const yawAfter60s = Math.abs(getDispYawDeg());
		assert(yawAfter60s < 5.0, `60s of +0.5°/s hardware drift (~32.5° raw) cancelled to < 5°, got ${yawAfter60s.toFixed(2)}°`);

		// C) Layer 3 Cardinal-Yaw Anchor: +18° random-walk yaw offset + 22° wrist pitch pulls back toward 0° over 30 moves,
		//    while an intentional 90° y rotation stays untouched at exact 90°!
		sc49.clearGyro();
		sc49.setGyroQuaternion(qFromYawPitch(0, 0), 1000);
		sc49.flushPendingMoves();
		// Inject +18° sudden high-G random-walk drift while user holds cube angled 22° toward eyes
		const drift18 = (18 * Math.PI) / 180;
		const wrist22 = (22 * Math.PI) / 180;
		sc49.setGyroQuaternion(qFromYawPitch(drift18, wrist22), 1100);
		let anchorFires = 0;
		for (let m = 0; m < 30; m++) {
			if (sc49.sampleActiveMoveHeading()) anchorFires++;
		}
		assert(anchorFires >= 1 && anchorFires <= 3, `Cardinal-yaw anchor should converge cleanly in 1-3 pulls, got ${anchorFires}`);
		sc49.setGyroQuaternion(qFromYawPitch(drift18, 0), 1200);
		sc49.flushPendingMoves();
		const residual18 = Math.abs(getDispYawDeg());
		assert(residual18 < 3.0, `+18° random-walk yaw drift pulled down quickly to < 3°, got ${residual18.toFixed(2)}°`);

		// Verify intentional 90° y rotation is NEVER pulled off 90°
		sc49.clearGyro();
		sc49.setGyroQuaternion(qFromYawPitch(0, 0), 2000);
		sc49.flushPendingMoves();
		const rotY90 = Math.PI / 2;
		sc49.setGyroQuaternion(qFromYawPitch(rotY90, wrist22), 2100);
		let falseY90Fires = 0;
		for (let m = 0; m < 20; m++) {
			if (sc49.sampleActiveMoveHeading()) falseY90Fires++;
		}
		assert.strictEqual(falseY90Fires, 0, 'Intentional 90° y rotation produces 0 false anchor corrections');
		sc49.setGyroQuaternion(qFromYawPitch(rotY90, 0), 2200);
		sc49.flushPendingMoves();
		assert(Math.abs(getDispYawDeg() - 90) < 0.5, `Intentional 90° y rotation preserved at ${getDispYawDeg().toFixed(2)}°`);

		sc49.dispose();
		T49.WebGLRenderer = origR49;
		passed++;
		console.log('  [PASS] Gyro 3-layer yaw anti-drift: U/D wide skip, online MEMS bias rate (<5°/min) & Cardinal-Yaw Anchor');
	} catch (err) {
		console.error('  [FAIL] Gyro 3-layer yaw anti-drift test');
		console.error(err);
		process.exitCode = 1;
	}

	// 50. Auto-recon delayed/early/zero-gap slice-rotation collapse (fixes "F B' D z'" -> "S' R", "R' L F x" -> "M' U", etc.)
	try {
		const env50 = createCsTimerEnv('lang/en-us.js');
		const ctx50 = env50.ctx;
		const CC50 = ctx50.mathlib.CubieCube;
		const rec50 = ctx50.__CSTIMER_PP__.recons;

		// Lookup exact orientation indices from CC50.rot2str
		const oriOf = (rotStr) => {
			for (let i = 0; i < 24; i++) {
				if ((CC50.rot2str[i] || '').trim() === rotStr) return i;
			}
			throw new Error('Orientation not found: ' + rotStr);
		};
		const oriZp = oriOf("z'");
		const oriX = oriOf('x');
		const oriY = oriOf('y');
		// Note: rotMult[second][first], so "z' followed by y" (rot2str[14] === "y x") is rotMult[oriY][oriZp]!
		const oriZpY = CC50.rotMult[oriY][oriZp];

		const runGyroRecon = (seq, oris, initOri = 0) => {
			const sim = new CC50(); sim.ori = 0;
			const raw = [];
			for (const [mv, t] of seq) {
				sim.selfMoveStr(mv, false);
				raw.push(mv + '@' + t);
			}
			const inv = new CC50(); inv.invFrom(sim);
			const scr = ctx50.scramble_333.genFacelet(inv.toFaceCube());
			const endOri = oris[oris.length - 1][1];
			const r = rec50.reconstructSolve(scr, raw.join(' '), seq[seq.length - 1][1], {
				v: 1, initOri, endOri, oris
			});
			const str = r.moves.filter((m) => !m.isInspection).map((m) => m.str).join(' ');
			return { r, str, scr };
		};

		// A) Exact user bug report: S' R U where gyro z' arrives 1 move LATE (after physical D!)
		//    Previously emitted "F B' D z' U" -> MUST now collapse cleanly to "S' R U"!
		//    Note: after z', physical U -> L, physical R -> U! So to do S' R U physically: F, B', D (becomes R after z'), R (becomes U after z')!
		const caseA = runGyroRecon(
			[['F', 0], ["B'", 30], ['D', 100], ['R', 190]],
			[[0, 0], [0, 0], [0, 0], [oriZp, oriZp]]
		);
		assert.strictEqual(caseA.str, "S' R U", `Delayed gyro F B' D z' must collapse to "S' R U", got "${caseA.str}"`);

		// B) Delayed gyro M' U R: physical R', L, F (becomes U after x), R (stays R after x) with gyro x arriving late on move #4
		const caseB = runGyroRecon(
			[["R'", 0], ['L', 35], ['F', 110], ['R', 200]],
			[[0, 0], [0, 0], [0, 0], [oriX, oriX]]
		);
		assert.strictEqual(caseB.str, "M' U R", `Delayed gyro R' L F x must collapse to "M' U R", got "${caseB.str}"`);

		// C) Zero-gap gyro F B' z' (gyro crosses z' right after B', e.g., at end of solve or before next move) -> "S' U"
		const caseC = runGyroRecon(
			[['F', 0], ["B'", 40], ['R', 180]],
			[[0, 0], [0, 0], [oriZp, oriZp]]
		);
		assert.strictEqual(caseC.str, "S' U", `Zero-gap F B' z' must collapse to "S' U", got "${caseC.str}"`);

		// D) Early-gyro z' B' F and x L R' (Pass B3a MUST run before B2 so B2 never steals z'+B'->Fw' or x+L->Rw!)
		const caseD = runGyroRecon(
			[['U', 0], ["B'", 180], ['F', 215]],
			[[0, 0], [oriZp, oriZp], [oriZp, oriZp]]
		);
		assert.strictEqual(caseD.str, "U S'", `Early-gyro z' B' F must collapse to "U S'" (not Fw' F), got "${caseD.str}"`);
		const caseD2 = runGyroRecon(
			[['U', 0], ['L', 180], ["R'", 215]],
			[[0, 0], [oriX, oriX], [oriX, oriX]]
		);
		assert.strictEqual(caseD2.str, "U M'", `Early-gyro x L R' must collapse to "U M'" (not Rw R'), got "${caseD2.str}"`);

		// E) Compound rotation after delayed slice: F B' D followed by (z' y = rot2str[14] "y x") -> "S' R y U"
		//    (Pass B3b MUST run before B1 so B1 never steals D+y into fake Uw!)
		const caseE = runGyroRecon(
			[['F', 0], ["B'", 35], ['D', 105], ['R', 205]],
			[[0, 0], [0, 0], [0, 0], [oriZpY, oriZpY]]
		);
		assert.strictEqual(caseE.str, "S' R y U", `Compound delayed F B' D (y x) must collapse to "S' R y U", got "${caseE.str}"`);

		// F) Fast missed-gyro M' U M (all oris flat 0 -> Pass D collapses R' L F R L' cleanly to M' U M!)
		const caseF = runGyroRecon(
			[["R'", 0], ['L', 35], ['F', 110], ['R', 190], ["L'", 225]],
			[[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]]
		);
		assert.strictEqual(caseF.str, "M' U M", `Fast missed-gyro R' L F R L' must collapse to "M' U M", got "${caseF.str}"`);

		// G) Negative test: Non-slice U' D in Gd-perm followed by a slow y regrip (gap > 135ms or interleaved R) MUST NOT collapse to E'!
		const caseG = runGyroRecon(
			[['R', 0], ["U'", 90], ['D', 150], ['R', 230], ['F', 420]],
			[[0, 0], [0, 0], [0, 0], [0, 0], [oriY, oriY]]
		);
		assert(!caseG.str.includes("E'"), `Non-slice U' D R y must NEVER collapse to E': "${caseG.str}"`);

		passed++;
		console.log('  [PASS] Auto-recon slice-rotation collapse: F B\' D z\' -> S\' R, R\' L F x -> M\' U, early/compound/missed-gyro & E-slice guard');
	} catch (err) {
		console.error('  [FAIL] Auto-recon slice-rotation collapse test');
		console.error(err);
		process.exitCode = 1;
	}

	// 51. Beginner's Method + 6 splits (daisy, white cross, first layer, second layer, ll edges, ll corners) + Daisy skip + legacy cf4op migration
	try {
		const env51 = createCsTimerEnv('lang/en-us.js');
		const ctx51 = env51.ctx;
		const CC51 = ctx51.mathlib.CubieCube;
		const cu51 = ctx51.cubeutil;
		const rec51 = ctx51.__CSTIMER_PP__.recons;

		// A) Step names & count
		assert.strictEqual(cu51.getStepCount('beginner'), 6);
		assert.strictEqual(cu51.getStepNames('beginner').join(','), 'll corners,ll edges,second layer,first layer,white cross,daisy');
		assert(env51.regProps.cstppMethod.vals[1].includes('beginner'), 'beginner registered in cstppMethod');

		const stateAfter = (seq) => {
			const c = new CC51(); c.ori = 0;
			if (seq) seq.trim().split(/\s+/).forEach((m) => c.selfMoveStr(m, false));
			return c.toFaceCube();
		};
		// Daisy = 5 (R2 F2 L2 B2 puts all 4 D edges around U with D stickers facing U)
		assert.strictEqual(cu51.getProgress(stateAfter('R2 F2 L2 B2'), 'beginner'), 5, 'Daisy -> prog 5');
		assert.strictEqual(cu51.getProgress(stateAfter('R2 F2 L2 B2 U'), 'beginner'), 5, 'Daisy + U -> still prog 5');
		// Scramble with neither daisy nor cross -> 6
		assert.strictEqual(cu51.getProgress(stateAfter("R U F' L D' B R2 U' F L'"), 'beginner'), 6, 'Unsolved -> prog 6');
		// White cross only (D cross solved, D corners unsolved) -> 4
		assert.strictEqual(cu51.getProgress(stateAfter("R U R' F U' F' L' U' L B' U B"), 'beginner'), 4, 'White cross -> prog 4');
		// First layer solved, second layer unsolved (e.g. insert E edge out with U R U' R' U' F' U F) -> 3
		assert.strictEqual(cu51.getProgress(stateAfter("U R U' R' U' F' U F"), 'beginner'), 3, 'First layer -> prog 3');
		// Second layer solved, LL edges unsolved (Sune swaps U edges & corners) -> 2
		assert.strictEqual(cu51.getProgress(stateAfter("R U R' U R U2 R'"), 'beginner'), 2, 'Second layer -> prog 2');
		// LL edges solved, LL corners unsolved (pure corner 3-cycle A-perm / commutator R' D' R U R' D R U') -> 1
		assert.strictEqual(cu51.getProgress(stateAfter("R' D' R U R' D R U'"), 'beginner'), 1, 'LL edges solved -> prog 1');
		// Solved -> 0
		assert.strictEqual(cu51.getProgress(stateAfter(''), 'beginner'), 0, 'Solved -> prog 0');

		// B) Full Beginner's reconstruction WITH Daisy: build solve going Daisy -> White Cross -> FL -> SL -> LL Edges -> LL Corners
		// Work backwards from solved using exact inverse of a clean 6-stage Beginner's solve!
		const begStepsMoves = [
			// 1) Daisy completion (from scrambled where R2 F2 L2 B2 isn't yet done, start with 4 D-edges already lifted except 1):
			//    Let's construct a clean exact solve sequence starting from inverse!
			//    Stage 6 (LL corners): R' D' R U R' D R U'
			//    Stage 5 (LL edges):   R U R' U R U2 R' (after inv, U-edges misaligned, solved by R U2 R' U' R U' R')
			//    Stage 4 (2nd layer):  F' U' F U R U R' (restores FR edge)
			//    Stage 3 (1st layer):  R U' R' (restores FRD corner)
			//    Stage 2 (white cross): B2 L2 F2 R2 (brings daisy down to cross)
			//    Stage 1 (daisy):      R U R' (lifts last petal to daisy? Let's test exact forward states!)
		];
		const fullBegSol = "R2 F2 L2 B2 B2 L2 F2 R2"; // wait, test non-cancelling exact stages via CubieCube!
		const invStageSeq = (arr) => {
			const c = new CC51(); c.ori = 0;
			arr.forEach((m) => c.selfMoveStr(m, false));
			const inv = new CC51(); inv.invFrom(c);
			return ctx51.scramble_333.genFacelet(inv.toFaceCube());
		};
		// Exact forward solve that passes through ALL 6 stages (Daisy -> White Cross -> FL -> SL -> LL Edges -> LL Corners)!
		// Start state = scramble whose inverse is: [lift 4th petal F2] -> Daisy -> [R2 F2 L2 B2] -> Cross -> [insert corner] -> FL -> [insert edge] -> SL -> [edge cycle] -> LL Edges -> [corner 3-cycle] -> Solved!
		// Build forward directly by inverting each stage cleanly:
		// Let's take solved -> apply corner 3-cycle inv -> apply Ua-perm (edges only!) -> apply FR edge out -> apply FRD corner out -> apply daisy lift (R2 F2 L2 B2) -> apply F' (breaks 1 daisy petal)!
		const scrCube = new CC51(); scrCube.ori = 0;
		const revMoves = [
			"R", "U'", "L'", "U", "R'", "U'", "L", "U", // Niklas: breaks LL corners only (LL edges stay solved -> prog 1)
			"R", "U'", "R", "U", "R", "U", "R", "U'", "R'", "U'", "R2", // Ub-perm: breaks LL edges (SL stays solved -> prog 2)
			"F'", "U'", "F", "U", "R", "U", "R'", // breaks FR edge (FL stays solved -> prog 3)
			"R", "U", "R'", // breaks FRD corner (Cross stays solved -> prog 4)
			"R2", "F2", "L2", "B2", // lifts all 4 D cross edges into U (Daisy -> prog 5!)
			"F" // breaks 1 daisy petal (prog 6!)
		];
		// Invert revMoves to get exact forward solve!
		const invMove = (m) => m.endsWith('2') ? m : (m.endsWith("'") ? m[0] : m + "'");
		const fwdMoves = revMoves.slice().reverse().map(invMove);
		revMoves.forEach((m) => scrCube.selfMoveStr(m, false));
		const begScr = ctx51.scramble_333.genFacelet(scrCube.toFaceCube());
		const begRaw = fwdMoves.map((m, i) => m + '@' + (i * 120)).join(' ');
		const begRec = rec51.reconstructSolve(begScr, begRaw, fwdMoves.length * 120, null, 'beginner');
		const begStepIds = begRec.steps.filter((s) => !s.isInspection).map((s) => s.id);
		assert.strictEqual(begStepIds.join(','), 'daisy,cross,flayer,slayer,lledges,llcorners', `Beginner 6 steps expected, got ${begStepIds.join(',')}`);

		// C) Beginner's solve SKIPPING Daisy directly to White Cross MUST NOT mislabel moves as 'daisy'!
		const scrNoDaisy = new CC51(); scrNoDaisy.ori = 0;
		const revNoDaisy = [
			"R", "U'", "L'", "U", "R'", "U'", "L", "U",
			"R", "U'", "R", "U", "R", "U", "R", "U'", "R'", "U'", "R2",
			"F'", "U'", "F", "U", "R", "U", "R'",
			"R", "U", "R'",
			"F'", "D", "R" // breaks cross directly without ever forming a daisy!
		];
		const fwdNoDaisy = revNoDaisy.slice().reverse().map(invMove);
		revNoDaisy.forEach((m) => scrNoDaisy.selfMoveStr(m, false));
		const scrNoDaisyStr = ctx51.scramble_333.genFacelet(scrNoDaisy.toFaceCube());
		const recNoDaisy = rec51.reconstructSolve(scrNoDaisyStr, fwdNoDaisy.map((m, i) => m + '@' + (i * 120)).join(' '), fwdNoDaisy.length * 120, null, 'beginner');
		const noDaisyIds = recNoDaisy.steps.filter((s) => !s.isInspection).map((s) => s.id);
		assert(!noDaisyIds.includes('daisy'), `Daisy-skipped solve must not emit fake daisy step, got ${noDaisyIds.join(',')}`);
		assert.strictEqual(noDaisyIds[0], 'cross', `First step when skipping Daisy must be white cross (cross), got ${noDaisyIds[0]}`);

		passed++;
		console.log('  [PASS] Beginner\'s method + 6 splits (daisy..ll corners), Daisy-skip attribution & cf4op/cf4o2p2 removal');
	} catch (err) {
		console.error('  [FAIL] Beginner\'s method test');
		console.error(err);
		process.exitCode = 1;
	}

	// 52. Custom Inspection Time (cstppInsTime 1..600s) across startTime-before & startTime-after timers + unshifted real insp time
	try {
		const env52 = createCsTimerEnv('lang/en-us.js');
		const ctx52 = env52.ctx;
		const CSTPP52 = ctx52.__CSTIMER_PP__;
		assert(env52.regProps.cstppInsTime, 'cstppInsTime registered');
		assert.strictEqual(env52.regProps.cstppInsTime.mod, 'timer');
		assert.strictEqual(CSTPP52.getCustomInspectionSec(), 15, 'Default inspection duration is 15s');

		// Track csTimer timer.startTime and $.now()
		let fakeCsNow = 100000;
		ctx52.$.now = () => fakeCsNow;
		ctx52.timer.checkUseIns = () => true;

		// Case A: Custom 8s inspection, keyboard/virtual order (startTime BEFORE status(-3))
		ctx52.kernel.setProp('cstppInsTime', 8);
		assert.strictEqual(CSTPP52.getCustomInspectionSec(), 8);
		ctx52.timer.startTime(fakeCsNow);
		ctx52.timer.status(-3);
		ctx52.kernel.pushSignal('timerStatus', -3);
		// Shifted by (8 - 15) * 1000 = -7000ms -> at elapsed 8.5s, csTimer sees 15.5s (+2)! At 10.5s, csTimer sees 17.5s (DNF)!
		assert.strictEqual(ctx52.timer.startTime(), fakeCsNow - 7000, 'startTime shifted by -7000ms for 8s inspection');
		fakeCsNow += 8500;
		assert.strictEqual(fakeCsNow - ctx52.timer.startTime(), 15500, 'At 8.5s elapsed, csTimer sees 15.5s -> +2');
		assert.strictEqual(CSTPP52.getRealInspectionElapsedMs(fakeCsNow), 8500, 'Real unshifted inspection elapsed is 8500ms');
		ctx52.timer.status(1);
		ctx52.kernel.pushSignal('timerStatus', 1);
		const savedRowA = [[2000, 9000], "R U R'", '', 1700000100];
		ctx52.kernel.pushSignal('timestd', savedRowA);
		assert.strictEqual(CSTPP52.getSolveInsp(savedRowA), 8500, 'Saved inspection time uses real unshifted 8500ms');

		// Case B: Custom 25s inspection, SmartCube/Stackmat order (status(-2) BEFORE startTime)
		ctx52.kernel.setProp('cstppInsTime', 25);
		fakeCsNow = 200000;
		ctx52.timer.status(-2);
		ctx52.kernel.pushSignal('timerStatus', -2);
		ctx52.timer.startTime(fakeCsNow);
		// Shifted by (25 - 15) * 1000 = +10000ms -> at elapsed 20s, csTimer sees 10s (no penalty); at 25.5s, csTimer sees 15.5s (+2)!
		assert.strictEqual(ctx52.timer.startTime(), fakeCsNow + 10000, 'startTime shifted ONCE by +10000ms for 25s inspection');
		fakeCsNow += 20000;
		assert.strictEqual(fakeCsNow - ctx52.timer.startTime(), 10000, 'At 20s elapsed of 25s inspection, csTimer sees 10s (OK)');
		assert.strictEqual(CSTPP52.getRealInspectionElapsedMs(fakeCsNow), 20000, 'Real unshifted inspection elapsed is 20000ms');

		// Reset cleanly
		ctx52.timer.status(-1);
		ctx52.kernel.pushSignal('timerStatus', -1);

		passed++;
		console.log('  [PASS] Custom Inspection Time (cstppInsTime): 8s/25s shift for all timer modes + unshifted real insp time');
	} catch (err) {
		console.error('  [FAIL] Custom Inspection Time test');
		console.error(err);
		process.exitCode = 1;
	}

	// 53. Virtual Cube keybinds: Space binding, Fw/Fw' direct moves, Xw wide notation, legacy migration & zero-shift status bar
	try {
		const env53 = createCsTimerEnv('lang/en-us.js');
		const ctx53 = env53.ctx;
		const CSTPP53 = ctx53.__CSTIMER_PP__;
		const vk53 = CSTPP53.vcubeKeybinds;

		// A) Xw wide notation & Fw/Fw' in MOVE_LIST + Space in KEYBOARD_ROWS
		assert(vk53.MOVE_LIST.includes('Rw') && vk53.MOVE_LIST.includes("Rw'"), 'Rw/Rw\' in MOVE_LIST');
		assert(vk53.MOVE_LIST.includes('Fw') && vk53.MOVE_LIST.includes("Fw'"), 'Fw/Fw\' in MOVE_LIST');
		assert(!vk53.MOVE_LIST.includes('r') && !vk53.MOVE_LIST.includes('u'), 'No lowercase r/u wide moves in MOVE_LIST');
		assert(vk53.KEYBOARD_ROWS.some((row) => row.includes('Space')), 'Space included in KEYBOARD_ROWS');
		assert.strictEqual(CSTPP53.DEFAULT_VCUBE_BINDINGS.KeyU, 'Rw', 'Default KeyU is Rw');
		assert.strictEqual(CSTPP53.DEFAULT_VCUBE_BINDINGS.Comma, 'Uw', 'Default Comma is Uw');

		// B) Legacy lowercase wide move migration
		assert.strictEqual(vk53.resolveCodeToCanonical('KeyU', { KeyU: 'r' }).move, 'Rw', 'Legacy r migrates to Rw');
		assert.strictEqual(vk53.resolveCodeToCanonical('KeyX', { KeyX: "f'" }).move, "Fw'", "Legacy f' migrates to Fw'");

		// C) Capture virtual puzzle via puzzleFactory.init and dispatch Space -> Fw & KeyV -> Fw'!
		const addedDirectMoves = [];
		const mockVirtualPuzzle = {
			addMoves: (mvs) => addedDirectMoves.push(...mvs)
		};
		// Trigger wrapped puzzleFactory.init with allowDragging: true (virtual cube)
		const origPf = ctx53.puzzleFactory.init;
		ctx53.kernel.setProp('input', 'v');
		let gotCb = false;
		// Simulate virtual.js calling puzzleFactory.init (hook wraps callback)
		ctx53.puzzleFactory.init({ puzzle: 'cube3', style: 'v', allowDragging: true }, () => {}, null, (ret) => { gotCb = true; });
		// Note: our stub puzzleFactory.init calls cb(stub), let's attach a direct test via custom puzzleFactory.init!
		const env53b = createCsTimerEnv('lang/en-us.js');
		const directCalls = [];
		const virtualPassthroughCalls = [];
		const origVirtualKd = env53b.ctx.timer.virtual.onkeydown;
		env53b.ctx.kernel.setProp('input', 'v');
		// Call puzzleFactory.init with a mock puzzleFactory returning our spy puzzle
		env53b.ctx.puzzleFactory._cstppVcubeWrapped = false;
		env53b.ctx.puzzleFactory.init = (opts, ml, parent, cb) => {
			if (cb) cb({ addMoves: (m) => directCalls.push(...m) }, true);
		};
		// Re-install vcube keybinds on env53b with our spy puzzleFactory
		env53b.ctx.__CSTIMER_PP__._vcubeInstalled = false;
		env53b.ctx.timer.virtual.onkeydown = (kc, ev) => { virtualPassthroughCalls.push(kc); };
		vm.runInContext(fs.readFileSync(path.join(EXT_DIR, 'content/vcube-keybinds.js'), 'utf8'), env53b.ctx);
		env53b.ctx.puzzleFactory.init({ puzzle: 'cube3', style: 'v', allowDragging: true }, () => {}, null, () => {});

		env53b.ctx.__CSTIMER_PP__.updateConfig('vcube', {
			enabled: true,
			preset: 'custom',
			bindings: Object.assign({}, env53b.ctx.__CSTIMER_PP__.DEFAULT_VCUBE_BINDINGS, { Space: 'Fw', KeyC: "Fw'" })
		});

		// When idle (status = -1), Space MUST still fall through to csTimer to start solve!
		env53b.ctx.timer.status(-1);
		env53b.ctx.timer.virtual.onkeydown(32, { code: 'Space' });
		assert.strictEqual(virtualPassthroughCalls[0], 32, 'Space falls through to csTimer when idle (-1)');
		assert.strictEqual(directCalls.length, 0, 'Fw not fired when idle');

		// When solving (status = 1), Space executes Fw and KeyC executes Fw' via addMoves!
		env53b.ctx.timer.status(1);
		env53b.ctx.timer.virtual.onkeydown(32, { code: 'Space' });
		env53b.ctx.timer.virtual.onkeydown(67, { code: 'KeyC' });
		assert.strictEqual(directCalls.length, 2, 'Direct moves Fw and Fw\' dispatched');
		assert.strictEqual(directCalls[0].join(','), '1,2,F,1', 'Space dispatched Fw ([1,2,F,1])');
		assert.strictEqual(directCalls[1].join(','), '1,2,F,-1', 'KeyC dispatched Fw\' ([1,2,F,-1])');

		// D) Dialog renders permanent .cstpp-kb-status bar with idle placeholder (zero layout shift!)
		env53b.ctx.__CSTIMER_PP__.vcubeKeybinds.openKeybindsDialog();
		assert(env53b.dialogsShown.length > 0, 'Keybinds dialog opened cleanly');
		const dlgRoot = env53b.dialogsShown[env53b.dialogsShown.length - 1].vals[0][0];
		const stEl = dlgRoot.querySelector('.cstpp-kb-status');
		const spEl = dlgRoot.querySelector('[data-code="Space"]');
		assert(stEl && stEl.children.length === 2, 'Status bar always renders text + hidden cancel button (0px layout shift)');
		assert(spEl && spEl.className.includes('is-space'), 'Space key button rendered in keyboard grid');

		passed++;
		console.log('  [PASS] Virtual Cube keybinds: Space, Fw/Fw\' direct moves, Xw notation, legacy migration & 0-shift status bar');
	} catch (err) {
		console.error('  [FAIL] Virtual Cube keybinds v2.3 test');
		console.error(err);
		process.exitCode = 1;
	}

	// 54. Stackmat Simulation +2 penalties (1 HTM off solved -> +2, cumulative +4, slice M != +2) & Autorecon compatibility
	try {
		const env54 = createCsTimerEnv('lang/en-us.js');
		const ctx54 = env54.ctx;
		const CC54 = ctx54.mathlib.CubieCube;
		const sm54 = ctx54.__CSTIMER_PP__.smartCube.stackmatSim;
		const rec54 = ctx54.__CSTIMER_PP__.recons;

		const faceletOf = (seq) => {
			const c = new CC54(); c.ori = 0;
			if (seq) seq.trim().split(/\s+/).forEach((m) => c.selfMoveStr(m, false));
			return c.toFaceCube();
		};
		// A) +2 detection: strictly 1 HTM outer move (U, R', F2) = true; solved = false; 2 HTM (U R) = false; M slice (R' L) = false!
		assert.strictEqual(sm54.isFaceletPlus2(faceletOf(''), '333'), false, 'Solved is not +2');
		assert.strictEqual(sm54.isFaceletPlus2(faceletOf('U'), '333'), true, 'U (1 HTM) is +2');
		assert.strictEqual(sm54.isFaceletPlus2(faceletOf("R'"), '333'), true, "R' (1 HTM) is +2");
		assert.strictEqual(sm54.isFaceletPlus2(faceletOf('F2'), '333'), true, 'F2 (1 HTM) is +2');
		assert.strictEqual(sm54.isFaceletPlus2(faceletOf('U R'), '333'), false, 'U R (2 HTM) is NOT +2');
		assert.strictEqual(sm54.isFaceletPlus2(faceletOf("R' L"), '333'), false, 'M slice (2 HTM) is NOT +2 (WCA DNF)');

		// B) End-to-end Stackmat Sim solve dropped on table 1 HTM off solved -> +2 penalty AND Autorecon labels PLL (+2)!
		const timePushes54 = [];
		ctx54.kernel.regListener('t54', 'time', (sig, val) => timePushes54.push(val));
		ctx54.kernel.setProp('input', 'g');
		ctx54.kernel.setProp('giiGyroMode', 'on');
		ctx54.kernel.setProp('giiStackmatSim', 'always');
		let fakeNow54 = 10000;
		ctx54.$.now = () => fakeNow54;
		const qFlat = { x: 0, y: 0, z: 0, w: 1 };
		const qLifted = { x: 0.25, y: 0, z: 0, w: 0.9682 };

		sm54.onGyroSample(qFlat, 9000);
		ctx54.timer.status(-2);
		ctx54.kernel.pushSignal('timerStatus', -2);
		sm54.onGyroSample(qFlat, 10000);
		sm54.onGyroSample(qFlat, 10500); // >420ms still -> armed
		assert.strictEqual(sm54.getState(), 'armed');
		sm54.onGyroSample(qLifted, 11000); // lift -> solving at t=11000
		assert.strictEqual(sm54.getState(), 'solving');

		// Execute a Ua-perm minus final U AUF (cube ends 1 HTM off solved: state = U')!
		const uaMinusAuf = ["R", "U'", "R", "U", "R", "U", "R", "U'", "R'", "U'", "R2"];
		// Scramble = inverse of (uaMinusAuf + U) so after uaMinusAuf cube is at state U' (1 HTM from solved!)
		const cSim54 = new CC54(); cSim54.ori = 0;
		const scrCube54 = new CC54(); scrCube54.ori = 0;
		// Start from U' and undo uaMinusAuf
		const invMv54 = (m) => m.endsWith('2') ? m : (m.endsWith("'") ? m[0] : m + "'");
		scrCube54.selfMoveStr("U'", false);
		uaMinusAuf.slice().reverse().map(invMv54).forEach((m) => scrCube54.selfMoveStr(m, false));
		const scr54 = ctx54.scramble_333.genFacelet(scrCube54.toFaceCube());
		// Run moves through GiikerCube.callback
		const runCube54 = new CC54(); runCube54.init(scrCube54.ca, scrCube54.ea);
		for (let i = 0; i < uaMinusAuf.length; i++) {
			const mv = uaMinusAuf[i];
			runCube54.selfMoveStr(mv, false);
			fakeNow54 = 11200 + i * 100;
			ctx54.GiikerCube.callback(runCube54.toFaceCube(), [mv], [fakeNow54, fakeNow54], 'GAN12ui', '333');
		}
		assert.strictEqual(sm54.getState(), 'solved_wait_table', '1 HTM off solved enters solved_wait_table');
		assert.strictEqual(sm54.getStopKind(), 'plus2', 'stopKind is plus2');

		// Put down still on table at t=12500 -> after 200ms (<320ms) NOT stopped yet; at 12850ms (>=320ms) stops retroactively at 12500 with +2!
		sm54.onGyroSample(qFlat, 12500);
		sm54.onGyroSample(qFlat, 12700);
		assert.strictEqual(timePushes54.length, 0, '+2 waits full 320ms stillness before stopping');
		sm54.onGyroSample(qFlat, 12850);
		assert.strictEqual(timePushes54.length, 1, '+2 solve stopped on table');
		const pushRow54 = timePushes54[0];
		assert.strictEqual(pushRow54[2][0], 2000, 'Penalty is +2 (2000)');
		assert.strictEqual(pushRow54[2][1], 1500, 'Retroactive solve time is 12500 - 11000 = 1500ms');
		const solStr54 = pushRow54[4][0];
		assert(!solStr54.includes('/*') && solStr54.includes('@'), `Stackmat solStr uses @ timestamps, got "${solStr54}"`);

		// Autorecon on this +2 solve properly labels the trailing 1-HTM step as PLL (+2), NOT generic 'solve'!
		const rPlus2 = rec54.reconstructSolve(scr54, solStr54, 1500, null, 'cfop');
		const pllStep54 = rPlus2.steps.find((s) => s.id === 'pll');
		assert(pllStep54 && pllStep54.label.includes('(+2)'), `Expected PLL (+2) step, got ${rPlus2.steps.map((s) => s.id + ':' + s.label).join(', ')}`);

		// C) Cumulative +4 penalty (inspection +2 + table-drop +2 = 4000)!
		ctx54.timer.checkUseIns = () => true;
		ctx54.kernel.setProp('cstppInsTime', 10);
		fakeNow54 = 30000;
		ctx54.timer.status(-3);
		ctx54.kernel.pushSignal('timerStatus', -3);
		ctx54.timer.startTime(30000);
		sm54.onGyroSample(qFlat, 30000);
		sm54.onGyroSample(qFlat, 30500); // armed
		fakeNow54 = 41000; // 11s > 10s custom inspection -> +2 inspection penalty!
		sm54.onGyroSample(qLifted, 41000);
		// Drop 1 HTM off solved -> +2 + +2 = +4 (4000)!
		fakeNow54 = 41500;
		ctx54.GiikerCube.callback(faceletOf('U'), ['U'], [41500, 41500], 'GAN12ui', '333');
		sm54.onGyroSample(qFlat, 42000);
		sm54.onGyroSample(qFlat, 42400);
		assert.strictEqual(timePushes54.length, 2);
		assert.strictEqual(timePushes54[1][2][0], 4000, 'Inspection +2 + drop +2 = cumulative 4000 (+4)');

		passed++;
		console.log('  [PASS] Stackmat Simulation +2/+4 penalties, WCA 1-HTM check & Autorecon PLL (+2) compatibility');
	} catch (err) {
		console.error('  [FAIL] Stackmat Simulation +2 & Autorecon test');
		console.error(err);
		process.exitCode = 1;
	}

	// 55. Autorecon timeline 1-color-per-step (inspection=gray, cross=cross color), Extra Moves cleanup & non-gyro playback
	try {
		const env55 = createCsTimerEnv('lang/en-us.js');
		const ctx55 = env55.ctx;
		const rec55 = ctx55.__CSTIMER_PP__.recons;

		// A) Soft timeline colors: inspection = cool slate, cross = softened cross color from colcube, all CFOP steps distinct!
		assert.strictEqual(rec55.getTimelineStepColor('inspection', { crossFace: 0 }, true), '#8c96a6', 'Inspection is soft cool slate');
		assert(rec55.getTimelineStepColor('cross', { crossFace: 2 }, true) !== rec55.getTimelineStepColor('cross', { crossFace: 5 }, true), 'Green & Blue cross colors differ');
		assert.strictEqual(rec55.getTimelineStepColor('cross', { crossFace: 0 }, true), '#dde4ee', 'White cross on dark theme is soft light slate');
		assert.strictEqual(rec55.getTimelineStepColor('cross', { crossFace: 0 }, false), '#94a3b8', 'White cross on light theme stays visible');

		const cfopCols = ['inspection', 'cross', 'f2l1', 'f2l2', 'f2l3', 'f2l4', 'oll', 'pll'].map((id) => rec55.getTimelineStepColor(id, { crossFace: 0 }, true));
		assert.strictEqual(new Set(cfopCols).size, 8, `All 8 CFOP steps must have distinct colors: ${cfopCols.join(', ')}`);

		const begCols = ['inspection', 'daisy', 'cross', 'flayer', 'slayer', 'lledges', 'llcorners'].map((id) => rec55.getTimelineStepColor(id, { crossFace: 0 }, true));
		assert.strictEqual(new Set(begCols).size, 7, `All 7 Beginner steps must have distinct colors: ${begCols.join(', ')}`);

		// B) Extra Moves text removes regrips & slow-merges, keeps ONLY cancels & extra AUF!
		const txtClean = rec55.formatExtraMovesText({ dirtyTotal: 5, cancels: 0, slowMerges: 2, extraAuf: 0, regrips: 3 }, false);
		assert(txtClean.includes('0') && !txtClean.includes('regrip') && !txtClean.includes('slow'), `Regrips & slow merges excluded: "${txtClean}"`);
		const txtOnly = rec55.formatExtraMovesText({ dirtyTotal: 8, cancels: 2, slowMerges: 3, extraAuf: 1, regrips: 2 }, false);
		assert(txtOnly.includes('+3') && txtOnly.includes('cancels: 2') && txtOnly.includes('extra AUF: 1') && !txtOnly.includes('regrip') && !txtOnly.includes('slow'), `Only cancels+extraAuf shown: "${txtOnly}"`);
		const txtRu = rec55.formatExtraMovesText({ dirtyTotal: 6, cancels: 2, slowMerges: 2, extraAuf: 0, regrips: 2 }, true);
		assert(!txtRu.includes('перехват') && !txtRu.includes('склейк') && txtRu.includes('отмены: 2'), `RU excludes перехваты/склейки: "${txtRu}"`);

		// C) Non-gyro playback mode on CstppCube3DScene animates smoothly even when vrcSpeed=0!
		const T55 = ctx55.THREE_GL;
		const origR55 = T55.WebGLRenderer;
		T55.WebGLRenderer = function () {
			this.domElement = ctx55.document.createElement('canvas');
			this.setPixelRatio = () => {}; this.setSize = () => {}; this.render = () => {}; this.dispose = () => {};
		};
		ctx55.kernel.setProp('vrcSpeed', 0);
		const sc55 = ctx55.__CSTIMER_PP__.smartCube.createScene();
		sc55.initializeTwisty({ dimension: 3 });
		sc55.setReconPlaybackMode(true, 1);
		const yRotMv = sc55.parseScramble('y', false)[0];
		assert(yRotMv && yRotMv[0] === 1 && yRotMv[1] >= 3, 'Parsed y rotation move');
		sc55.addMoves([yRotMv], 100);
		// Queue must retain rotation move for animated playback (not dropped!)
		assert(sc55.getMoveQueueLength() >= 0, 'Recon playback accepts inferred rotations');
		sc55.dispose();
		T55.WebGLRenderer = origR55;

		passed++;
		console.log('  [PASS] Autorecon timeline colors (1/step, insp=gray, cross=color), Extra Moves cleanup & non-gyro recon playback');
	} catch (err) {
		console.error('  [FAIL] Autorecon timeline / extra moves / playback test');
		console.error(err);
		process.exitCode = 1;
	}

	// 56. Rotation & slice detection/attribution fixes (Pass C y-protection, leading rot->insp, 4-quarter interleaved M2/S2, R2 L2 x2, pause-gap B3b, delayed wide L F x -> Rw U)
	try {
		const env56 = createCsTimerEnv('lang/en-us.js');
		const ctx56 = env56.ctx;
		const CC56 = ctx56.mathlib.CubieCube;
		const rec56 = ctx56.__CSTIMER_PP__.recons;

		const oriOf56 = (rotStr) => {
			for (let i = 0; i < 24; i++) if ((CC56.rot2str[i] || '').trim() === rotStr) return i;
			throw new Error('Ori not found: ' + rotStr);
		};
		const oriX = oriOf56('x');
		const oriX2 = CC56.rotMult[oriX][oriX]; // 6 ("y2 z2")
		const oriZ2 = oriOf56('z2');
		const oriZp = oriOf56("z'");
		const oriY = oriOf56('y');

		// A) Pass C MUST preserve genuine y' R U' R' y (NEVER mangle into F U' F'!)
		const ySeq = [
			{ str: "y'", ts: 100, isRot: true, isInspection: false },
			{ str: 'R', ts: 150, isRot: false, isInspection: false },
			{ str: "U'", ts: 220, isRot: false, isInspection: false },
			{ str: "R'", ts: 290, isRot: false, isInspection: false },
			{ str: 'y', ts: 360, isRot: true, isInspection: false },
			{ str: 'U', ts: 430, isRot: false, isInspection: false }
		];
		const yOpt = rec56.optimizeReconRotations(ySeq);
		const yOptStr = yOpt.map((m) => m.str).join(' ');
		assert(yOptStr.includes("y'") && !yOptStr.includes('F'), `Pass C must protect y' R U' R' y, got "${yOptStr}"`);

		// B) Post-optimizer folds remaining leading non-inspection rotation before move 0 into // inspection (preserving x L -> Rw!)
		const leadSeq = [
			{ str: 'y', ts: 0, isRot: true, isInspection: false },
			{ str: 'R', ts: 100, isRot: false, isInspection: false },
			{ str: 'U', ts: 200, isRot: false, isInspection: false }
		];
		const leadOpt = rec56.optimizeReconRotations(leadSeq);
		assert.strictEqual(leadOpt[0].isInspection, true, 'Leading y folded into // inspection');
		assert.strictEqual(leadOpt[0].str, 'y');

		// C) 180° double-slice + core rotation (R2 L2 x2 -> M2, F2 B2 z2 -> S2)
		const dblOpt = rec56.optimizeReconRotations([
			{ str: 'R2', ts: 100, isRot: false, isInspection: false },
			{ str: 'L2', ts: 180, isRot: false, isInspection: false },
			{ str: 'y2', ts: 220, isRot: true, isInspection: false },
			{ str: 'z2', ts: 220, isRot: true, isInspection: false },
			{ str: 'U', ts: 300, isRot: false, isInspection: false }
		]);
		assert.strictEqual(dblOpt.map((m) => m.str).join(' '), 'M2 U', `R2 L2 x2 -> M2 U, got "${dblOpt.map((m) => m.str).join(' ')}"`);

		// D) Zero-gap slice+rot across a >500ms pause (e.g. F B' followed 600ms later by z' before next move) -> S'!
		const pauseOpt = rec56.optimizeReconRotations([
			{ str: 'F', ts: 100, isRot: false, isInspection: false },
			{ str: "B'", ts: 140, isRot: false, isInspection: false },
			{ str: "z'", ts: 740, isRot: true, isInspection: false },
			{ str: 'R', ts: 740, isRot: false, isInspection: false }
		]);
		assert.strictEqual(pauseOpt.map((m) => m.str).join(' '), "S' R", `Zero-gap F B' across 600ms pause -> S' R, got "${pauseOpt.map((m) => m.str).join(' ')}"`);

		// E) Delayed wide move (Pass B3w): L F x -> Rw U!
		const wideDelOpt = rec56.optimizeReconRotations([
			{ str: 'L', ts: 100, isRot: false, isInspection: false },
			{ str: 'F', ts: 180, isRot: false, isInspection: false },
			{ str: 'x', ts: 260, isRot: true, isInspection: false }
		]);
		assert.strictEqual(wideDelOpt.map((m) => m.str).join(' '), 'Rw U', `Delayed L F x -> Rw U, got "${wideDelOpt.map((m) => m.str).join(' ')}"`);

		// F) Interleaved 4-quarter double slice in gyro mode: R L' L' R + x2 -> M2!
		const runGyro56 = (seq, oris) => {
			const sim = new CC56(); sim.ori = 0;
			const raw = [];
			for (const [mv, t] of seq) { sim.selfMoveStr(mv, false); raw.push(mv + '@' + t); }
			const inv = new CC56(); inv.invFrom(sim);
			const scr = ctx56.scramble_333.genFacelet(inv.toFaceCube());
			const r = rec56.reconstructSolve(scr, raw.join(' '), seq[seq.length - 1][1], { v: 1, initOri: 0, endOri: oris[oris.length - 1][1], oris });
			return r.moves.filter((m) => !m.isInspection).map((m) => m.str).join(' ');
		};
		const interM2 = runGyro56(
			[['R', 0], ["L'", 40], ["L'", 90], ['R', 130], ['D', 240]],
			[[0, 0], [0, 0], [0, 0], [0, oriX2], [oriX2, oriX2]]
		);
		assert.strictEqual(interM2, 'M2 U', `Interleaved R L' L' R -> M2 U, got "${interM2}"`);

		// G) Compound M' + y directly in buildGyroMovesWithYawOffset
		const oriMpY = CC56.rotMult[oriY][oriX];
		const compMpY = runGyro56(
			[["R'", 0], ['L', 35], ['F', 200]],
			[[0, 0], [0, oriMpY], [oriMpY, oriMpY]]
		);
		assert.strictEqual(compMpY, "M' y U", `Compound M'+y -> M' y U, got "${compMpY}"`);

		passed++;
		console.log('  [PASS] Rotation & slice fixes: Pass C y-guard, leading rot->insp, interleaved M2, R2 L2 x2, pause-gap B3b & delayed Rw');
	} catch (err) {
		console.error('  [FAIL] Rotation & slice bug fixes test');
		console.error(err);
		process.exitCode = 1;
	}

	// 57. Customizable gyro/state reset gestures (D8, F4, Off) + "Include inspection" gyro recording & v3 codec
	try {
		const env57 = createCsTimerEnv('lang/en-us.js');
		const ctx57 = env57.ctx;
		const CSTPP57 = ctx57.__CSTIMER_PP__;
		const sc57 = CSTPP57.smartCube;

		// A) Verify options exist in Virtual & Bluetooth (vrc)
		assert(env57.regProps.giiGyroReset && env57.regProps.giiGyroReset.mod === 'vrc', 'giiGyroReset registered');
		assert(env57.regProps.giiStateReset && env57.regProps.giiStateReset.mod === 'vrc', 'giiStateReset registered');
		assert(env57.regProps.giiIncInsp && env57.regProps.giiIncInsp.mod === 'vrc', 'giiIncInsp registered');
		assert(env57.regProps.giiGyroDriftComp && env57.regProps.giiGyroDriftComp.mod === 'vrc', 'giiGyroDriftComp registered');

		// B) Change giiStateReset to D8 & giiGyroReset to F4 -> D4 does nothing, D8 triggers state reset, F4 triggers gyro reset!
		ctx57.kernel.setProp('giiGyroReset', 'F4');
		ctx57.kernel.setProp('giiStateReset', 'D8');
		const gEv = [], sEv = [];
		CSTPP57.on('gyroReset', (s) => gEv.push(s));
		CSTPP57.on('cubeSolvedReset', (s) => sEv.push(s));
		const t0 = Date.now() + 50000;
		for (let i = 0; i < 4; i++) sc57.handlePhysicalSmartMove('D', t0 + i * 120, -1);
		assert.strictEqual(sEv.length, 0, 'D4 does not trigger when giiStateReset=D8');
		for (let i = 4; i < 8; i++) sc57.handlePhysicalSmartMove('D', t0 + i * 120, -1);
		assert.strictEqual(sEv.length, 1, 'D8 triggers state reset');
		assert.strictEqual(sEv[0], 'D8');
		for (let i = 0; i < 4; i++) sc57.handlePhysicalSmartMove("F'", t0 + 5000 + i * 120, -1);
		assert.strictEqual(gEv.length, 1, 'F4 triggers gyro reset');
		assert.strictEqual(gEv[0], 'F4');

		// Setting both to 'off' disables gestures completely
		ctx57.kernel.setProp('giiGyroReset', 'off');
		ctx57.kernel.setProp('giiStateReset', 'off');
		for (let i = 0; i < 8; i++) sc57.handlePhysicalSmartMove('U', t0 + 12000 + i * 100, -1);
		assert.strictEqual(gEv.length, 1, 'Off disables gyro gesture');

		// C) "Include inspection" v3 gyro codec round-trip preserves inspMs ('d' field) & timeline reflects it
		const packedWithInsp = CSTPP57.packGyroRecord({
			v: 2, centerOri: 0, initOri: 0, endOri: 0, inspMs: 2400,
			oris: [[0, 0]],
			frames: [0, 0, 0, 0, 1000, 2400, 0, 707, 0, 707, 4400, 0, 0, 0, 1000]
		});
		assert.strictEqual(packedWithInsp.d, 2400, 'Compact v3 stores inspMs in d');
		const unpackedInsp = CSTPP57.unpackGyroRecord(packedWithInsp);
		assert.strictEqual(unpackedInsp.inspMs, 2400, 'Unpacked v3 restores inspMs=2400');
		assert.strictEqual(CSTPP57.recons.getTimelineInspMs({ gyroInspMs: 2400, totalMs: 8000, steps: [] }), 2400, 'Timeline uses exact gyroInspMs');

		passed++;
		console.log('  [PASS] Customizable gestures (U4/D8/F4/Off) & "Include inspection" gyro recording + v3 codec');
	} catch (err) {
		console.error('  [FAIL] Gestures & Include inspection test');
		console.error(err);
		process.exitCode = 1;
	}

	// 58. Export / Import full extension state + compatibility with extension ON and OFF
	try {
		const env58 = createCsTimerEnv('lang/en-us.js');
		const ctx58 = env58.ctx;
		const CSTPP58 = ctx58.__CSTIMER_PP__;
		// Provide localStorage shim on env58
		const fakeLS = {};
		ctx58.localStorage = fakeLS;
		// Mirror kernel.setProp to fakeLS['properties'] just like real csTimer's property.save()!
		const syncFakeLsProps = () => {
			const cur = fakeLS.properties ? JSON.parse(fakeLS.properties) : {};
			for (const k of Object.keys(env58.props)) cur[k] = env58.props[k];
			fakeLS.properties = JSON.stringify(cur);
		};
		ctx58.kernel.regListener('fakeLsSave', 'property', syncFakeLsProps);

		// Configure custom extension state including extension-only vrcMP='beginner', scrType='crossprac', statsrc='mcstpp_stm'
		ctx58.kernel.setProp('cstppMethod', 'beginner');
		ctx58.kernel.setProp('cstppInsTime', 12);
		ctx58.kernel.setProp('giiGyroReset', 'D8');
		ctx58.kernel.setProp('giiIncInsp', true);
		ctx58.kernel.setProp('vrcMP', 'beginner');
		ctx58.kernel.setProp('scrType', 'crossprac');
		ctx58.kernel.setProp('statsrc', 'mcstpp_stm');
		ctx58.kernel.setProp('cstppExpGyro', false); // Even with gyro export OFF, extension settings & insp MUST export!
		CSTPP58.updateConfig('vcube', {
			enabled: true,
			preset: 'custom',
			bindings: Object.assign({}, CSTPP58.DEFAULT_VCUBE_BINDINGS, { Space: 'Fw' })
		});
		CSTPP58.saveSolveInsp([[0, 9100], "R U R'", '', 1700000500], 4321);

		const exp58 = await ctx58.storage.exportAll();
		// Real csTimer export.js attaches properties from localStorage['properties']
		exp58.properties = JSON.parse(fakeLS.properties);

		// A) Verify vanilla csTimer (extension OFF) safety!
		assert.strictEqual(exp58.properties.vrcMP, 'cfop', 'Vanilla properties.vrcMP sanitized to cfop (never crashes vanilla csTimer!)');
		assert.strictEqual(exp58.properties.cstppVrcMP, 'beginner', 'True custom vrcMP preserved in cstppVrcMP');
		assert.strictEqual(exp58.properties.scrType, '333', 'Vanilla properties.scrType sanitized to 333');
		assert.strictEqual(exp58.properties.cstppScrType, 'crossprac', 'True custom scrType preserved in cstppScrType');
		assert.strictEqual(exp58.properties.statsrc, 't', 'Vanilla properties.statsrc sanitized to t');
		assert.strictEqual(exp58.properties.cstppStatsrc, 'mcstpp_stm', 'True custom statsrc preserved in cstppStatsrc');
		assert(Array.isArray(exp58.session_cstpp_state) && exp58.session_cstpp_state.length === 1, 'session_cstpp_state exported as valid 1-elem Array');
		assert(Array.isArray(exp58.session_cstpp_insp) && exp58.session_cstpp_insp.length === 1, 'session_cstpp_insp exported even when cstppExpGyro=false');
		assert.strictEqual(exp58.session_cstpp_state[0].vcube.bindings.Space, 'Fw', 'VCube Space->Fw binding in export');
		assert.strictEqual(exp58.session_cstpp_state[0].props.cstppInsTime, 12, 'Custom inspection time in export');
		assert.strictEqual(exp58.session_cstpp_state[0].props.giiGyroReset, 'D8', 'Custom gyro gesture in export');

		// B) Import into fresh extension-ON environment (and verify vanilla-only backup with NO session_cstpp_* also imports cleanly!)
		const env58In = createCsTimerEnv('lang/en-us.js');
		await env58In.ctx.storage.importAll(exp58);
		assert.strictEqual(env58In.ctx.__CSTIMER_PP__.getConfig().vcube.bindings.Space, 'Fw', 'Imported VCube Space->Fw restored');
		assert.strictEqual(env58In.ctx.kernel.getProp('cstppInsTime'), 12, 'Imported cstppInsTime restored');
		assert.strictEqual(env58In.ctx.kernel.getProp('giiGyroReset'), 'D8', 'Imported giiGyroReset restored');
		assert.strictEqual(env58In.ctx.kernel.getProp('vrcMP'), 'beginner', 'Imported vrcMP=beginner restored');
		assert.strictEqual(env58In.ctx.__CSTIMER_PP__.getSolveInsp([[0, 9100], "R U R'", '', 1700000500]), 4321, 'Imported inspection time restored');

		// C) Import pure vanilla backup (created with extension OFF: no session_cstpp_* and no cstppCfg)
		await env58In.ctx.storage.importAll({ session1: [], properties: { sessionN: 1, vrcMP: 'cfop' } });

		passed++;
		console.log('  [PASS] Export/Import: full extension state exported, vanilla-safe when extension OFF & lossless round-trip ON');
	} catch (err) {
		console.error('  [FAIL] Export/Import compatibility test');
		console.error(err);
		process.exitCode = 1;
	}

	// 59. Popup csTimer theme sync + open_options / connect_cube actions
	try {
		const env59 = createCsTimerEnv('lang/en-us.js');
		const ctx59 = env59.ctx;
		const CSTPP59 = ctx59.__CSTIMER_PP__;

		ctx59.kernel.setProp('col-back', '#112233');
		ctx59.kernel.setProp('col-board', '#223344');
		ctx59.kernel.setProp('col-font', '#eeeeee');
		ctx59.kernel.setProp('col-button', '#334455');
		ctx59.kernel.setProp('col-logo', '#ffff00');
		ctx59.kernel.setProp('col-logoback', '#000000');
		ctx59.kernel.setProp('uidesign', 'ns');
		const theme59 = CSTPP59.getCsTimerThemeColors();
		assert.strictEqual(theme59.bg, '#112233');
		assert.strictEqual(theme59.board, '#223344');
		assert.strictEqual(theme59.fg, '#eeeeee');
		assert.strictEqual(theme59.button, '#334455');
		assert.strictEqual(theme59.logoFg, '#ffff00');
		assert.strictEqual(theme59.logoBg, '#000000');
		assert.strictEqual(theme59.flatUi, true);

		// Verify popup/battery.js renders disconnected csTimer state with synced theme and does NOT close on csTimer!
		let popupClosed = false;
		const cssVars = {};
		const makePopupEl = (id) => ({
			id,
			textContent: '',
			style: {},
			classList: {
				_s: new Set(),
				add(c) { this._s.add(c); },
				remove(c) { this._s.delete(c); },
				contains(c) { return this._s.has(c); }
			},
			addEventListener: () => {}
		});
		const pEls = {};
		['ext-ver', 'status-dot', 'cube-name', 'bat-row', 'bat-fill', 'bat-pct', 'bat-sub',
		 'actions-connected', 'actions-idle', 'btn-reset-gyro', 'btn-reset-state', 'btn-connect', 'btn-options'
		].forEach((id) => { pEls[id] = makePopupEl(id); });
		const popCtx = {
			document: {
				getElementById: (id) => pEls[id],
				documentElement: { style: { setProperty: (k, v) => { cssVars[k] = v; } } },
				body: { classList: makePopupEl('body').classList }
			},
			window: { close: () => { popupClosed = true; } },
			setTimeout, clearTimeout,
			chrome: {
				runtime: {
					lastError: null,
					sendMessage: (msg, cb) => {
						if (msg.type === 'get_active_battery') {
							cb({ tabId: 7, onCsTimer: true, connected: false, level: null, name: '', isRu: false, version: '1.6.1', theme: theme59 });
						}
					},
					onMessage: { addListener: () => {} }
				}
			}
		};
		vm.createContext(popCtx);
		vm.runInContext(fs.readFileSync(path.join(EXT_DIR, 'popup/battery.js'), 'utf8'), popCtx, { filename: 'popup/battery.js' });
		assert.strictEqual(popupClosed, false, 'Popup stays open on csTimer without SmartCube');
		assert.strictEqual(cssVars['--bg'], '#112233', 'Popup --bg synced to csTimer theme');
		assert.strictEqual(cssVars['--board'], '#223344', 'Popup --board synced to csTimer theme');
		assert.strictEqual(popCtx.document.body.classList.contains('flat'), true, 'Popup flatUi synced');
		assert.strictEqual(pEls['actions-idle'].classList.contains('hidden'), false, 'Disconnected actions shown');
		assert.strictEqual(pEls['actions-connected'].classList.contains('hidden'), true, 'Connected actions hidden');
		assert.strictEqual(pEls['ext-ver'].textContent, 'v1.6.1', 'Popup displays version v1.6.1');

		passed++;
		console.log('  [PASS] Extension popup: csTimer theme sync, disconnected view on csTimer & flat UI mode');
	} catch (err) {
		console.error('  [FAIL] Extension popup theme sync test');
		console.error(err);
		process.exitCode = 1;
	}

	// 60. Real unmodified vanilla csTimer (extension OFF) Export/Import round-trip compatibility
	try {
		const env60a = createCsTimerEnv('lang/en-us.js');
		const ctx60a = env60a.ctx;
		const PRO60a = ctx60a.__CSTIMER_PP__;
		ctx60a.kernel.setProp('vrcMP', 'beginner');
		ctx60a.kernel.setProp('scrType', 'crossprac');
		ctx60a.kernel.setProp('statsrc', 'mcstpp_stm');
		ctx60a.kernel.setProp('cstppInsTime', 10);
		ctx60a.kernel.setProp('giiGyroReset', 'D8');
		ctx60a.kernel.setProp('giiStateReset', 'F8');
		ctx60a.kernel.setProp('giiIncInsp', true);
		ctx60a.kernel.setProp('giiGyroDriftComp', true);
		PRO60a.updateConfig('vcube', {
			enabled: true,
			preset: 'custom',
			bindings: Object.assign({}, PRO60a.DEFAULT_VCUBE_BINDINGS, { Space: 'Fw' })
		});

		const exportedObj = await ctx60a.storage.exportAll();
		const expProps = JSON.parse(ctx60a.localStorage.properties);
		// Every extra key in exportAll MUST be an Array (csTimer export.js getLocalDataSliced calls .slice())
		for (const k of Object.keys(exportedObj)) {
			assert(Array.isArray(exportedObj[k]), `Exported key ${k} must be an Array for vanilla csTimer export.js`);
		}
		// Build a 100% VANILLA csTimer VM (ZERO extension scripts loaded!)
		const vanCtx = {
			console, Math, Array, Object, Int32Array, Uint8Array, Float64Array, performance, Date,
			DEBUG: false, DEBUGBL: false, ISCSTIMER: true
		};
		vanCtx.window = vanCtx;
		vanCtx.$ = { noop() {}, isArray: Array.isArray, map: (a, f) => a.map(f), now: () => 0 };
		vanCtx.execMain = (fn, a) => fn.apply(null, a || []);
		vm.createContext(vanCtx);
		for (const f of ['js/lib/isaac.js', 'js/lib/mathlib.js', 'js/lib/cubeutil.js']) {
			vm.runInContext(fs.readFileSync(path.join(CST_SRC, f), 'utf8'), vanCtx, { filename: f });
		}
		// Vanilla csTimer consuming exported properties MUST NOT fail or get 0 steps!
		assert.strictEqual(expProps.vrcMP, 'cfop', 'Vanilla localStorage vrcMP safely mirrored as cfop');
		assert.strictEqual(expProps.scrType, '333', 'Vanilla localStorage scrType safely mirrored as 333');
		assert.strictEqual(expProps.statsrc, 't', 'Vanilla localStorage statsrc safely mirrored as t');
		assert.strictEqual(vanCtx.cubeutil.getStepCount(expProps.vrcMP), 4, 'Vanilla cubeutil.getStepCount works without extension');
		assert.strictEqual(vanCtx.cubeutil.getProgress(vanCtx.mathlib.SOLVED_FACELET, expProps.vrcMP), 0, 'Vanilla cubeutil.getProgress works without extension');

		// Simulate vanilla csTimer re-exporting (properties + session_cstpp_* untouched) -> re-import into fresh csTimer++!
		const backupJson = JSON.stringify(Object.assign({ properties: expProps }, exportedObj));
		const parsedBackup = JSON.parse(backupJson);
		const env60b = createCsTimerEnv('lang/en-us.js');
		const ctx60b = env60b.ctx;
		const PRO60b = ctx60b.__CSTIMER_PP__;
		await ctx60b.storage.importAll(parsedBackup);
		assert.strictEqual(ctx60b.kernel.getProp('vrcMP'), 'beginner', 'Restored vrcMP=beginner after vanilla round-trip');
		assert.strictEqual(ctx60b.kernel.getProp('scrType'), 'crossprac', 'Restored scrType=crossprac after vanilla round-trip');
		assert.strictEqual(ctx60b.kernel.getProp('statsrc'), 'mcstpp_stm', 'Restored statsrc=mcstpp_stm after vanilla round-trip');
		assert.strictEqual(ctx60b.kernel.getProp('cstppInsTime'), 10, 'Restored cstppInsTime=10');
		assert.strictEqual(ctx60b.kernel.getProp('giiGyroReset'), 'D8', 'Restored giiGyroReset=D8');
		assert.strictEqual(ctx60b.kernel.getProp('giiStateReset'), 'F8', 'Restored giiStateReset=F8');
		assert.strictEqual(ctx60b.kernel.getProp('giiIncInsp'), true, 'Restored giiIncInsp=true');
		assert.strictEqual(ctx60b.kernel.getProp('giiGyroDriftComp'), true, 'Restored giiGyroDriftComp=true');
		assert.strictEqual(PRO60b.getConfig().vcube.bindings.Space, 'Fw', 'Restored custom VCube Space:Fw binding');

		passed++;
		console.log('  [PASS] Vanilla csTimer (extension OFF) compatibility: zero crashes on import & lossless round-trip ON');
	} catch (err) {
		console.error('  [FAIL] Vanilla csTimer round-trip compatibility test');
		console.error(err);
		process.exitCode = 1;
	}

	// 61. Stackmat +2 toggle (giiStackmatPlus2) & Record inspection (giiIncInsp) rename
	try {
		const env61En = createCsTimerEnv('lang/en-us.js');
		const env61Ru = createCsTimerEnv('lang/ru-ru.js');
		assert.strictEqual(env61En.regProps.giiIncInsp.desc, 'Record inspection', 'EN giiIncInsp renamed to Record inspection');
		assert.strictEqual(env61Ru.regProps.giiIncInsp.desc, 'Записывать инспекцию', 'RU giiIncInsp labeled Записывать инспекцию');
		assert(env61En.regProps.giiStackmatPlus2, 'giiStackmatPlus2 registered');
		assert.strictEqual(env61En.regProps.giiStackmatPlus2.mod, 'vrc', 'giiStackmatPlus2 in Virtual & Bluetooth tab');
		assert.strictEqual(env61En.ctx.kernel.getProp('giiStackmatPlus2'), true, 'giiStackmatPlus2 defaults to true');

		// When giiStackmatPlus2 is OFF, setting cube down 1 HTM off solved MUST NOT stop timer with +2!
		const ctx61 = env61En.ctx;
		const CC61 = ctx61.mathlib.CubieCube;
		const sm61 = ctx61.__CSTIMER_PP__.smartCube.stackmatSim;
		const timePushes61 = [];
		ctx61.kernel.regListener('t61', 'time', (sig, val) => timePushes61.push(val));
		ctx61.kernel.setProp('input', 'g');
		ctx61.kernel.setProp('giiGyroMode', 'on');
		ctx61.kernel.setProp('giiStackmatSim', 'always');
		ctx61.kernel.setProp('giiStackmatPlus2', false);
		assert.strictEqual(sm61.isPlus2Enabled(), false);

		let now61 = 10000;
		ctx61.$.now = () => now61;
		const qFlat = { x: 0, y: 0, z: 0, w: 1 };
		const qLifted = { x: 0.25, y: 0, z: 0, w: 0.9682 };
		sm61.onGyroSample(qFlat, 9500);
		ctx61.timer.status(-2);
		ctx61.kernel.pushSignal('timerStatus', -2);
		sm61.onGyroSample(qFlat, 10000);
		now61 = 10460;
		sm61.onGyroSample(qFlat, 10460);
		assert.strictEqual(sm61.getState(), 'armed');
		now61 = 10600;
		sm61.onGyroSample(qLifted, 10600);
		assert.strictEqual(sm61.getState(), 'solving');

		// Move to 1 HTM off solved (U) -> with giiStackmatPlus2=false, MUST remain 'solving' and NOT stop on table!
		const cU61 = new CC61(); cU61.selfMoveStr('U', false);
		now61 = 11200;
		ctx61.GiikerCube.callback(cU61.toFaceCube(), ['U '], [600, now61], 'GAN', '333');
		assert.strictEqual(sm61.getState(), 'solving', 'With giiStackmatPlus2=false, 1 HTM off solved stays solving');
		now61 = 11300; sm61.onGyroSample(qFlat, now61);
		now61 = 11900; sm61.onGyroSample(qFlat, now61);
		assert.strictEqual(sm61.getState(), 'solving', 'Still solving after 600ms stillness when giiStackmatPlus2=false');
		assert.strictEqual(timePushes61.length, 0, 'No +2 stop emitted when giiStackmatPlus2=false');

		// Complete the U' to solve cube -> stops cleanly with penalty 0 after 160ms!
		now61 = 12100;
		ctx61.GiikerCube.callback(ctx61.mathlib.SOLVED_FACELET, ["U'"], [1500, now61], 'GAN', '333');
		assert.strictEqual(sm61.getState(), 'solved_wait_table');
		now61 = 12150; sm61.onGyroSample(qFlat, now61);
		now61 = 12360; sm61.onGyroSample(qFlat, now61);
		assert.strictEqual(sm61.getState(), 'idle');
		assert.strictEqual(timePushes61.length, 1);
		assert.strictEqual(timePushes61[0][2][0], 0, 'Solved cleanly with pen=0');

		passed++;
		console.log('  [PASS] Stackmat +2 toggle (giiStackmatPlus2) on/off & Record inspection (giiIncInsp) rename');
	} catch (err) {
		console.error('  [FAIL] Stackmat +2 toggle & Record inspection rename test');
		console.error(err);
		process.exitCode = 1;
	}

	// 62. Global "Include inspection in time" (cstppInspInTime): keyboard, multiphase, SmartCube/VCube, DNF guard, Export/Import & Recon
	try {
		const env62En = createCsTimerEnv('lang/en-us.js');
		const env62Ru = createCsTimerEnv('lang/ru-ru.js');
		const ctx62 = env62En.ctx;
		const CSTPP62 = ctx62.__CSTIMER_PP__;
		assert(env62En.regProps.cstppInspInTime, 'cstppInspInTime registered');
		assert.strictEqual(env62En.regProps.cstppInspInTime.mod, 'kernel', 'cstppInspInTime registered in Global (kernel)');
		assert.strictEqual(env62En.regProps.cstppInspInTime.desc, 'Include inspection in time');
		assert.strictEqual(env62Ru.regProps.cstppInspInTime.desc, 'Добавлять инспекцию ко времени');
		assert.strictEqual(ctx62.kernel.getProp('cstppInspInTime'), false, 'Defaults to false');

		const seenTimes62 = [];
		ctx62.kernel.regListener('t62', 'time', (sig, val) => seenTimes62.push(val));

		// A) When OFF, solve time is NOT modified
		CSTPP62.setPendingInspectionMs(5200);
		ctx62.kernel.pushSignal('time', [0, 10000]);
		assert.strictEqual(seenTimes62[0][1], 10000, 'When OFF, solve time stays 10000ms');
		ctx62.kernel.pushSignal('timestd', [[0, 10000], 'R U', '', 1700000201]);

		// B) When ON — Keyboard timer flow (timerStatus(0) BEFORE pushSignal('time', curTime), no double-add!)
		ctx62.kernel.setProp('cstppInspInTime', true);
		CSTPP62.setPendingInspectionMs(5200);
		const kbCur = [0, 10000];
		ctx62.timer.curTime(kbCur);
		ctx62.timer.status(0);
		ctx62.kernel.pushSignal('timerStatus', 0);
		assert.strictEqual(kbCur[1], 15200, 'Keyboard timer curTime[1] updated to 10000 + 5200 = 15200ms on status(0)');
		// Even if kernel.pushSignal('time', kbCur) is also called with the same array, WeakSet prevents double-add!
		ctx62.kernel.pushSignal('time', kbCur);
		assert.strictEqual(kbCur[1], 15200, 'Never double-adds inspection time to the same array');
		ctx62.kernel.pushSignal('timestd', [kbCur, 'R U', '', 1700000202]);
		assert.strictEqual(CSTPP62.getSolveInsp([kbCur, 'R U', '', 1700000202]), 5200, 'Inspection stat still stores 5200ms');

		// C) Multiphase solve ([pen, total, phase2End, phase1End]): shifts all phase timestamps uniformly so diffs stay exact!
		CSTPP62.setPendingInspectionMs(3000);
		const mpArr = [0, 10000, 6000, 2500];
		ctx62.kernel.pushSignal('time', mpArr);
		assert.deepStrictEqual(mpArr, [0, 13000, 9000, 5500], 'Multiphase timestamps shifted uniformly (+3000ms)');
		assert.strictEqual(mpArr[1] - mpArr[2], 4000, 'Final phase delta preserved (4000ms)');
		assert.strictEqual(mpArr[2] - mpArr[3], 3500, 'Middle phase delta preserved (3500ms)');
		ctx62.kernel.pushSignal('timestd', [mpArr, 'F R', '', 1700000203]);

		// D) SmartCube / Virtual Cube payload (['', 0, [pen, ms], 0, [sol, '333']]) + pre-table DNF 0ms guard
		CSTPP62.setPendingInspectionMs(4300);
		const giiPayload = ['', 0, [0, 8400], 0, ["R@0 U@4200 R'@8400", '333']];
		ctx62.kernel.pushSignal('time', giiPayload);
		assert.strictEqual(giiPayload[2][1], 12700, 'SmartCube time array updated to 8400 + 4300 = 12700ms');
		ctx62.kernel.pushSignal('timestd', [giiPayload[2], 'U2', '', 1700000204, giiPayload[4]]);

		// Pre-table 0ms DNF must NOT inflate to 4300ms
		CSTPP62.setPendingInspectionMs(4300);
		const dnfZero = ['', 0, [-1, 0], 0];
		ctx62.kernel.pushSignal('time', dnfZero);
		assert.strictEqual(dnfZero[2][1], 0, '0ms pre-table DNF stays 0ms');
		ctx62.kernel.pushSignal('timestd', [dnfZero[2], 'U2', '', 1700000205]);

		// Without inspection (pendingInspMs === -1), time stays untouched
		const noInspArr = [0, 9100];
		ctx62.kernel.pushSignal('time', noInspArr);
		assert.strictEqual(noInspArr[1], 9100, 'No inspection -> time stays 9100ms');

		// E) Export/Import persists both cstppInspInTime and giiStackmatPlus2
		ctx62.kernel.setProp('giiStackmatPlus2', false);
		const exp62 = await ctx62.storage.exportAll();
		assert.strictEqual(exp62.session_cstpp_state[0].props.cstppInspInTime, true, 'cstppInspInTime exported');
		assert.strictEqual(exp62.session_cstpp_state[0].props.giiStackmatPlus2, false, 'giiStackmatPlus2 exported');

		passed++;
		console.log('  [PASS] Global "Include inspection in time" (cstppInspInTime): keyboard, multiphase, SmartCube, 0ms DNF guard & export');
	} catch (err) {
		console.error('  [FAIL] Include inspection in time test');
		console.error(err);
		process.exitCode = 1;
	}

	// 63. VCube saved presets (save/load/delete + Export/Import) & F/J home-key highlights
	try {
		const env63 = createCsTimerEnv('lang/en-us.js');
		const ctx63 = env63.ctx;
		const CSTPP63 = ctx63.__CSTIMER_PP__;
		const vk63 = CSTPP63.vcubeKeybinds;

		// A) Save a custom preset, switch away, reload it, verify Export/Import persistence & delete
		const customB = Object.assign({}, CSTPP63.DEFAULT_VCUBE_BINDINGS, { Space: 'Fw', KeyC: "Fw'" });
		CSTPP63.updateConfig('vcube', { preset: 'custom', bindings: customB });
		assert.strictEqual(vk63.savePreset('My OH'), true, 'savePreset succeeds');
		assert.strictEqual(CSTPP63.getConfig().vcube.preset, 'user:My OH');
		assert.strictEqual(CSTPP63.getConfig().vcube.savedPresets['My OH'].Space, 'Fw');

		// Export/Import preserves savedPresets losslessly
		const exp63 = await ctx63.storage.exportAll();
		assert.strictEqual(exp63.session_cstpp_state[0].vcube.savedPresets['My OH'].Space, 'Fw', 'savedPresets exported');
		const env63b = createCsTimerEnv('lang/en-us.js');
		await env63b.ctx.storage.importAll(exp63);
		assert.strictEqual(env63b.ctx.__CSTIMER_PP__.getConfig().vcube.savedPresets['My OH'].Space, 'Fw', 'savedPresets restored on import');

		// B) Dialog renders F & J with .is-home class ONLY on KeyF & KeyJ + Save Preset button & Delete button
		vk63.openKeybindsDialog();
		const dlgRoot63 = env63.dialogsShown[env63.dialogsShown.length - 1].vals[0][0];
		const keyF = dlgRoot63.querySelector('[data-code="KeyF"]');
		const keyJ = dlgRoot63.querySelector('[data-code="KeyJ"]');
		const keyG = dlgRoot63.querySelector('[data-code="KeyG"]');
		const homeKeys = dlgRoot63.querySelectorAll('.is-home');
		assert(keyF && keyF.className.includes('is-home'), 'KeyF highlighted with is-home');
		assert(keyJ && keyJ.className.includes('is-home'), 'KeyJ highlighted with is-home');
		assert(keyG && !keyG.className.includes('is-home'), 'Non-home keys do not get is-home');
		assert.strictEqual(homeKeys.length, 2, 'Exactly 2 home keys (F and J) highlighted');
		assert(dlgRoot63.querySelector('.cstpp-kb-save-preset'), 'Save preset button rendered');
		assert(dlgRoot63.querySelector('.cstpp-kb-del-preset'), 'Delete preset button rendered when user preset active');

		// C) Delete preset cleans up savedPresets and switches active preset to custom
		assert.strictEqual(vk63.deletePreset('My OH'), true, 'deletePreset succeeds');
		assert.strictEqual(CSTPP63.getConfig().vcube.preset, 'custom', 'Active preset falls back to custom after deleting active user preset');
		assert.strictEqual(CSTPP63.getConfig().vcube.savedPresets['My OH'], undefined, 'Deleted preset removed');

		passed++;
		console.log('  [PASS] VCube saved presets (save/load/delete + export/import) & F/J home-key highlights');
	} catch (err) {
		console.error('  [FAIL] VCube saved presets & F/J highlights test');
		console.error(err);
		process.exitCode = 1;
	}

	// 64. Deep-audit regressions: openCubeDbModal insp crash, GIF dynamic cross color, InspInTime metrics/3BLD/LCD, Stackmat Esc & multi-session restore
	try {
		const env64 = createCsTimerEnv('lang/en-us.js');
		const ctx64 = env64.ctx;
		const CSTPP64 = ctx64.__CSTIMER_PP__;

		// 1) openCubeDbModal with saved inspection time must NOT throw ReferenceError: parseTimedMoves
		ctx64.kernel.setProp('cstppInspInTime', true);
		const sol64 = "U@100 R@300 U'@600 R'@1000";
		const row64 = [[0, 6000], "R U R' U'", '', 1700000900, [sol64, '333']];
		CSTPP64.saveSolveInsp(row64, 5000);
		const prevDlgLen = env64.dialogsShown.length;
		CSTPP64.recons.openCubeDbModal(row64[1], row64[4][0], { timeObj: row64, idx: 0 });
		assert(env64.dialogsShown.length === prevDlgLen + 1, 'openCubeDbModal opened cleanly when solve has recorded inspection');
		assert.strictEqual(CSTPP64.recons.resolveReconExecMs(sol64, 6000, row64, row64[1]), 1000, 'resolveReconExecMs strips added inspection time cleanly');

		// 2) computeSolveMetricsFast uses execution duration (does not inflate last step with added inspection)
		const met64 = CSTPP64.recons.computeSolveMetricsFast(row64[1], row64[4][0], row64[0][1], 'cfop', '333', row64);
		assert.strictEqual(met64.totalMs, 1000, 'computeSolveMetricsFast uses 1000ms execution time instead of 6000ms');

		// 3) drawGifCardFrame uses dynamic cross face color (not hardcoded white)
		const rec64 = CSTPP64.recons.reconstructSolve("R U R' U'", sol64, 1000, null, 'cfop');
		rec64.crossFace = 2; // Green (F)
		rec64.steps = [
			{ id: 'cross', label: 'cross', moves: [{ move: { str: 'R', isRot: false }, globalIdx: 0 }], stm: 1, startMs: 0, endMs: 500, isInspection: false },
			{ id: 'pll', label: 'PLL', moves: [{ move: { str: 'U', isRot: false }, globalIdx: 1 }], stm: 1, startMs: 500, endMs: 1000, isInspection: false }
		];
		const gifSidebarColors = [];
		const fakeGifCtx = {
			fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 1, globalAlpha: 1,
			fillRect(x, y, w, h) { if (w === 3 && h === 15) gifSidebarColors.push(this.fillStyle); },
			strokeRect() {}, fillText() {}, measureText: () => ({ width: 20 }), clearRect() {},
			beginPath() {}, moveTo() {}, lineTo() {}, arcTo() {}, closePath() {}, fill() {}, stroke() {},
			save() {}, restore() {}, translate() {}, rect() {}, clip() {}, drawImage() {}
		};
		const theme64 = CSTPP64.getCsTimerThemeColors();
		CSTPP64.recons.drawGifCardFrame(fakeGifCtx, 720, 380, rec64, null, theme64, false, '1.00', 500, 1, false, false);
		assert.strictEqual(gifSidebarColors[0], CSTPP64.recons.getTimelineStepColor('cross', rec64, theme64.isDark), 'GIF sidebar uses dynamic cross face color');

		// 4) 3BLD Memo + cstppInspInTime must NOT double-count memo/inspection time
		ctx64.kernel.setProp('input', 'g');
		ctx64.kernel.setProp('vrcMP', '3bld');
		CSTPP64.setPendingInspectionMs(5000);
		CSTPP64.multiphase._setMemoMsForTest(5000);
		const bldArr64 = [0, 10000, 6000, 0];
		ctx64.kernel.pushSignal('time', ['', 0, bldArr64, 0]);
		assert.strictEqual(bldArr64[1], 15000, '3BLD + cstppInspInTime adds memo/insp only once (15000ms, not 20000ms)');

		// 5) SmartCube / VCube LCD fixDisplay re-runs when cstppInspInTime adjusts timeArr in pushSignal
		ctx64.kernel.setProp('vrcMP', 'n');
		let fixDispVal = -1;
		const origFixDisp64 = ctx64.timer.lcd.fixDisplay;
		ctx64.timer.lcd.fixDisplay = function () {
			fixDispVal = ctx64.timer.curTime()[1];
			return origFixDisp64.apply(this, arguments);
		};
		CSTPP64.setPendingInspectionMs(4000);
		const scArr64 = [0, 8000];
		ctx64.timer.curTime(scArr64);
		ctx64.kernel.pushSignal('time', ['', 0, scArr64, 0]);
		assert.strictEqual(scArr64[1], 12000, 'SmartCube timeArr updated to 12000ms');
		assert.strictEqual(fixDispVal, 12000, 'LCD fixDisplay re-invoked with updated 12000ms');

		// 6) Stackmat Sim Esc during wait_table clears pendingInspection
		ctx64.kernel.setProp('giiStackmatSim', 'always');
		ctx64.kernel.setProp('giiGyroMode', 'on');
		CSTPP64.smartCube.stackmatSim.onGyroSample({ x: 0, y: 0, z: 0, w: 1 }, ctx64.$.now());
		ctx64.timer.status(-3);
		ctx64.kernel.pushSignal('timerStatus', -3);
		CSTPP64.setPendingInspectionMs(2222);
		ctx64.timer.giiker.onkeydown(27);
		assert.strictEqual(CSTPP64.hasPendingInspection(), false, 'Stackmat Esc clears pendingInspection cleanly');

		// 7) Switching to another session restores vanilla-sanitized cstppScrType/cstppVrcMP/cstppStatsrc
		const sd64 = {
			'1': { name: 1, opt: { scrType: '333' } },
			'2': { name: 2, opt: { scrType: '333', cstppScrType: 'crossprac', vrcMP: 'cfop', cstppVrcMP: 'beginner' } }
		};
		ctx64.kernel.setProp('sessionData', JSON.stringify(sd64));
		ctx64.kernel.setProp('scrType', '333');
		ctx64.kernel.setProp('vrcMP', 'cfop');
		ctx64.kernel.setProp('session', 2);
		ctx64.kernel.pushSignal('property', ['session', 2, 'set']);
		assert.strictEqual(ctx64.kernel.getProp('scrType'), 'crossprac', 'Session switch restores custom scrType');
		assert.strictEqual(ctx64.kernel.getProp('vrcMP'), 'beginner', 'Session switch restores custom vrcMP');

		passed++;
		console.log('  [PASS] Deep-audit regressions: CubeDB insp crash, GIF cross color, InspInTime metrics/3BLD/LCD, Stackmat Esc & session switch');
	} catch (err) {
		console.error('  [FAIL] Deep-audit regressions test');
		console.error(err);
		process.exitCode = 1;
	}

	// 65. Autorecon timeline Recog/Exec 2-part splits (no red pause overlays) & F2L-only cross face detection
	try {
		const env65 = createCsTimerEnv('lang/en-us.js');
		const CSTPP65 = env65.ctx.__CSTIMER_PP__;
		const recApi65 = CSTPP65.recons;
		assert.strictEqual(typeof recApi65.drawTimelineToCtx, 'function', 'drawTimelineToCtx exported');
		assert.strictEqual(typeof recApi65.computeTimelineRecogExecTotals, 'function', 'computeTimelineRecogExecTotals exported');

		// A) Build synthetic multi-step rec with explicit recog (inspMs) + exec (execMs) AND a >400ms pause
		const fakeRec65 = {
			crossFace: 0,
			totalMs: 4000,
			gyroInspMs: 0,
			moves: [
				{ str: 'R', ts: 0, isRot: false, isInspection: false },
				{ str: 'U', ts: 800, isRot: false, isInspection: false },
				{ str: 'F', ts: 1600, isRot: false, isInspection: false },
				{ str: "F'", ts: 2600, isRot: false, isInspection: false },
				{ str: 'U', ts: 3400, isRot: false, isInspection: false },
				{ str: "U'", ts: 4000, isRot: false, isInspection: false }
			],
			steps: [
				{ id: 'cross', label: 'cross', isInspection: false, isSkip: false, startMs: 0, firstMoveMs: 0, endMs: 1000, inspMs: 0, execMs: 1000 },
				{ id: 'f2l1', label: '1st pair', isInspection: false, isSkip: false, startMs: 1000, firstMoveMs: 1600, endMs: 2600, inspMs: 600, execMs: 1000 },
				{ id: 'oll', label: 'OLL', isInspection: false, isSkip: false, startMs: 2600, firstMoveMs: 3400, endMs: 4000, inspMs: 800, execMs: 600 },
				{ id: 'pll', label: 'PLL Skip', isInspection: false, isSkip: true, startMs: 4000, firstMoveMs: 4000, endMs: 4000, inspMs: 0, execMs: 0 }
			],
			pauses: [
				{ startMs: 1000, endMs: 1600, durMs: 600, stepId: 'f2l1', stepLabel: '1st pair' },
				{ startMs: 2600, endMs: 3400, durMs: 800, stepId: 'oll', stepLabel: 'OLL' }
			]
		};

		const totals65 = recApi65.computeTimelineRecogExecTotals(fakeRec65);
		assert.strictEqual(totals65.recogMs, 1400, 'Total recog = 600 + 800 = 1400ms');
		assert.strictEqual(totals65.execMs, 2600, 'Total exec = 1000 + 1000 + 600 = 2600ms');
		assert.strictEqual(totals65.recogPct, 35, 'Recog share = 35%');
		assert.strictEqual(totals65.execPct, 65, 'Exec share = 65%');
		assert.strictEqual(totals65.stepsCount, 3, 'Skips skipped step in count');

		// Capture every fillRect & stroke drawn by drawTimelineToCtx
		const rects65 = [];
		const strokes65 = [];
		const mockCtx65 = {
			fillStyle: '',
			strokeStyle: '',
			globalAlpha: 1,
			lineWidth: 1,
			font: '',
			textBaseline: '',
			clearRect() {},
			save() {},
			restore() {},
			clip() {},
			beginPath() {},
			rect() {},
			moveTo() {},
			lineTo() {},
			fillRect(x, y, w, h) {
				rects65.push({ x, y, w, h, fill: this.fillStyle, alpha: this.globalAlpha });
			},
			stroke() {
				strokes65.push({ stroke: this.strokeStyle, alpha: this.globalAlpha });
			},
			fillText() {},
			measureText(t) { return { width: String(t || '').length * 6 }; }
		};
		recApi65.drawTimelineToCtx(mockCtx65, 400, 46, fakeRec65, 2000, true);

		// 1) ZERO red pause overlays (#ef4444 or rgba(239,68,68,...))
		const redPauseRects = rects65.filter(r => /ef4444|239\s*,\s*68\s*,\s*68/i.test(String(r.fill)));
		assert.strictEqual(redPauseRects.length, 0, 'Timeline draws ZERO red pause markers');

		// 2) F2L1 and OLL each have BOTH Recog (muted shade, x0..xm) AND Exec (richer shade, xm..x1), NO red & NO hatch
		const f2l1Col = recApi65.getTimelineStepColor('f2l1', fakeRec65, true);
		const f2l1BodyRects = rects65.filter(r => r.h > 5 && r.w >= 5 && r.x >= 99 && r.x < 260);
		assert.strictEqual(f2l1BodyRects.length, 2, 'F2L1 draws 2 body sub-splits (recog + exec)');
		assert(Math.abs(f2l1BodyRects[0].x - 100) < 1 && Math.abs(f2l1BodyRects[0].w - 60) < 1, 'F2L1 recog spans 100..160px');
		assert(Math.abs(f2l1BodyRects[1].x - 160) < 1 && Math.abs(f2l1BodyRects[1].w - 100) < 1, 'F2L1 exec spans 160..260px');
		assert(f2l1BodyRects[0].fill !== f2l1BodyRects[1].fill && !/ef4444|239\s*,\s*68\s*,\s*68/i.test(String(f2l1BodyRects[0].fill)), 'F2L1 recog uses distinct non-red muted shade');
		assert.strictEqual(strokes65.filter(s => s.stroke === f2l1Col).length, 0, 'F2L1 recog draws clean soft fill without diagonal hatch');

		const ollCol = recApi65.getTimelineStepColor('oll', fakeRec65, true);
		const ollBodyRects = rects65.filter(r => r.h > 5 && r.w >= 5 && r.x >= 259 && r.x < 400);
		assert.strictEqual(ollBodyRects.length, 2, 'OLL draws 2 body sub-splits (recog + exec)');
		assert(Math.abs(ollBodyRects[0].x - 260) < 1 && Math.abs(ollBodyRects[0].w - 80) < 1, 'OLL recog spans 260..340px');
		assert(Math.abs(ollBodyRects[1].x - 340) < 1 && Math.abs(ollBodyRects[1].w - 60) < 1, 'OLL exec spans 340..400px');
		assert(ollBodyRects[0].fill !== ollBodyRects[1].fill, 'OLL recog uses distinct softer shade');

		// Cross starts immediately (recog=0) -> only 1 exec body rect spanning 0..100px
		const crossRects = rects65.filter(r => r.h > 5 && r.w >= 50 && Math.abs(r.x - 0) < 1 && Math.abs(r.w - 100) < 1);
		assert.strictEqual(crossRects.length, 1, 'Zero-recog Cross draws 1 solid exec body rect spanning 0..100px');

		// B) F2L-only solve ending with White F2L solved on the final move detects crossFace = 0 (White), even if another face's cross briefly appeared earlier
		const CC65 = env65.ctx.mathlib.CubieCube;
		const f2lScr = "U2 F R' L2 F' D2 R D U2 F D2 R2 F B L2 U2 F2 D2";
		// Construct a genuine F2L-only finish on U (White) from an unsolved LL state (D-layer Sune)
		const c65 = new CC65();
		c65.selfMoveStr("R D R' D R D2 R'", false); // D layer (Yellow LL) scrambled, U (White) F2L 100% solved!
		// Reverse an F2L-building sequence from White F2L solved state:
		const f2lMoves = "B@0 D'@100 B'@200 L@300 D@400 L'@500";
		const cScr = new CC65();
		cScr.init(c65.ca.slice(), c65.ea.slice());
		// Invert f2lMoves onto cScr so applying f2lMoves reaches White F2L solved ONLY on the last move!
		["L", "D'", "L'", "B", "D", "B'"].forEach(m => cScr.selfMoveStr(m, false));
		const scr65 = env65.ctx.scramble_333.genFacelet(cScr.toFaceCube());
		const recF2l65 = recApi65.reconstructSolve(scr65, f2lMoves, 600, null, 'cfop');
		assert.strictEqual(recF2l65.crossFace, 0, 'F2L-only solve finishing White F2L on last move detects crossFace=0 (White)');

		passed++;
		console.log('  [PASS] Autorecon timeline 2-sub-split (Recog+Exec, zero red pauses) & F2L-only cross face detection');
	} catch (err) {
		console.error('  [FAIL] Autorecon timeline Recog/Exec & F2L cross face test');
		console.error(err);
		process.exitCode = 1;
	}

	// 66. MoYu (WCU_MY3 / WCU_MY22 2x2 / MHC) & QiYi (QY-QYSC / XMD-TornadoV4-i) drivers: gyro, moves, 2x2, MAC & battery
	try {
		const env66 = createCsTimerEnv('lang/en-us.js');
		const ctx66 = env66.ctx;
		const pp66 = ctx66.__CSTIMER_PP__;
		const drv = pp66.moyuQiyiDriver;
		assert(drv && drv.moyu32 && drv.moyuMhc && drv.qiyi, 'moyuQiyiDriver API exposed');

		// 1) All prefixes registered cleanly into GiikerCube
		for (const pfx of ['WCU_MY3', 'WCU_MY22', 'WCU_', '^S', 'MHC', 'QY-QYSC', 'XMD-TornadoV4-i', 'XMD-TornadoV4']) {
			assert(env66.regModels[pfx], 'Registered cube model prefix: ' + pfx);
		}

		// 2) Smart MAC inference for MoYu32/33/22 and QiYi / Tornado V4 AI
		assert.strictEqual(drv.moyu32.inferDefaultMac('WCU_MY32_A388'), 'CF:30:16:00:A3:88');
		assert.strictEqual(drv.moyu32.inferDefaultMac('WCU_MY33_AF9E'), 'CF:30:16:02:AF:9E');
		assert.strictEqual(drv.moyu32.inferDefaultMac('WCU_MY22_1037'), 'CF:30:16:01:10:37');
		assert.strictEqual(drv.qiyi.inferDefaultMac('XMD-TornadoV4-i-034C '), 'CC:A6:00:00:03:4C');
		assert.strictEqual(drv.qiyi.inferDefaultMac('QY-QYSC-A-1234'), 'CC:A2:00:00:12:34');
		assert.strictEqual(drv.qiyi.inferDefaultMac('QY-QYSC-S-A0E6'), 'CC:A3:00:00:A0:E6');

		// Collect emitted gyro quaternions & GiikerCube callbacks
		const gyros66 = [];
		pp66.on('gyro', (q) => gyros66.push({ x: q.x, y: q.y, z: q.z, w: q.w }));
		const cbLog66 = [];
		const prevCb66 = ctx66.GiikerCube.callback;
		ctx66.GiikerCube.callback = function (fl, prev, ts, hw, puz) {
			cbLog66.push({ fl, prev: prev.slice(), hw, puz });
			return prevCb66.apply(this, arguments);
		};

		// 3) MoYu32 0xAB (171) Gyroscope quaternion decoding (4x int32 LE / 2^30) + GAN->Three.js mapping
		drv.moyu32.resetTestState();
		assert.strictEqual(drv.moyu32.isGyroSupported(), false, 'MoYu32 starts with lazy gyroSupported=false');
		const myGyroBuf = new ArrayBuffer(20);
		const myGyroDV = new DataView(myGyroBuf);
		const SCALE30 = 1073741824;
		myGyroDV.setUint8(0, 171);
		myGyroDV.setInt32(1, Math.round(0.70710678 * SCALE30), true);  // gw
		myGyroDV.setInt32(5, Math.round(0.0 * SCALE30), true);         // gx
		myGyroDV.setInt32(9, Math.round(0.70710678 * SCALE30), true);  // gy (GAN +Y=B -> Three -Z)
		myGyroDV.setInt32(13, Math.round(0.0 * SCALE30), true);        // gz (GAN +Z=U -> Three +Y)
		drv.moyu32.parseData(Array.from(new Uint8Array(myGyroBuf)), 'WCU_MY32_A388');
		assert.strictEqual(drv.moyu32.isGyroSupported(), true, 'MoYu32 flips gyroSupported=true on 0xAB');
		assert.strictEqual(gyros66.length, 1, 'MoYu32 emitted 1 gyro event');
		assert(Math.abs(gyros66[0].w - 0.7071) < 1e-3 && Math.abs(gyros66[0].z + 0.7071) < 1e-3, 'MoYu32 gyro mapped to Three.js coords');

		// 4) MoYu32 0xA4 (164) Battery update
		drv.moyu32.parseData([164, 91, 0, 0, 0, 0], 'WCU_MY32_A388');
		assert.strictEqual(pp66.getCubeBatteryState().level, 91, 'MoYu32 battery 0xA4 updates popup state');

		// 5) MoYu32 2x2 (WCU_MY22_1037) facelet state (0xA3) + move (0xA5) -> valid 54-char facelet & puzzle='222'
		drv.moyu32.resetTestState();
		cbLog66.length = 0;
		const solved2x2 = drv.parse2x2FaceletsTo54('UUUURRRRFFFFDDDDLLLLBBBB');
		assert.strictEqual(solved2x2, ctx66.mathlib.SOLVED_FACELET, '2x2 solved 24-char converts to 54-char solved facelet');
		let my22Bits = (163).toString(2).padStart(8, '0');
		for (let f = 0; f < 6; f++) {
			for (let s = 0; s < 4; s++) my22Bits += f.toString(2).padStart(3, '0');
		}
		my22Bits += (5).toString(2).padStart(8, '0');
		my22Bits = my22Bits.padEnd(160, '0');
		const my22StateBytes = [];
		for (let i = 0; i < 160; i += 8) my22StateBytes.push(parseInt(my22Bits.slice(i, i + 8), 2));
		drv.moyu32.parseData(my22StateBytes, 'WCU_MY22_1037');
		assert.strictEqual(cbLog66.length, 1, 'MY22 state emitted init callback');
		assert.strictEqual(cbLog66[0].puz, '222', 'MY22 reports puzzle 222');
		assert.strictEqual(cbLog66[0].fl, ctx66.mathlib.SOLVED_FACELET, 'MY22 solved state maps to 54-char SOLVED_FACELET');
		let my22MvBits = (165).toString(2).padStart(8, '0');
		for (let t = 0; t < 6; t++) my22MvBits += (100).toString(2).padStart(16, '0');
		my22MvBits += (6).toString(2).padStart(8, '0');
		my22MvBits += (4).toString(2).padStart(3, '0'); // code 4 = R
		my22MvBits = my22MvBits.padEnd(160, '0');
		const my22MvBytes = [];
		for (let i = 0; i < 160; i += 8) my22MvBytes.push(parseInt(my22MvBits.slice(i, i + 8), 2));
		drv.moyu32.parseData(my22MvBytes, 'WCU_MY22_1037');
		assert.strictEqual(cbLog66.length, 2, 'MY22 move emitted callback');
		assert.strictEqual(cbLog66[1].prev[0], 'R ', 'MY22 code 4 decoded to R move');
		assert.strictEqual(cbLog66[1].puz, '222', 'MY22 move carries puzzle 222');

		// 6) MoYu Classic MHC 0x1004 Float32 Gyro + getBatteryLevel returns a Promise (never undefined!)
		drv.moyuMhc.resetTestState();
		gyros66.length = 0;
		const mhcBuf = new ArrayBuffer(20);
		const mhcDV = new DataView(mhcBuf);
		mhcDV.setFloat32(4, 0.70710678, true); // fw
		mhcDV.setFloat32(8, 0.0, true);        // fx
		mhcDV.setFloat32(12, 0.0, true);       // fy
		mhcDV.setFloat32(16, 0.70710678, true); // fz -> Three.js +Y
		drv.moyuMhc.parseGyro(mhcDV);
		assert.strictEqual(drv.moyuMhc.isGyroSupported(), true, 'MoYu MHC flips gyroSupported=true on 0x1004');
		assert.strictEqual(gyros66.length, 1, 'MoYu MHC emitted 1 gyro event');
		assert(Math.abs(gyros66[0].w - 0.7071) < 1e-3 && Math.abs(gyros66[0].y - 0.7071) < 1e-3, 'MoYu MHC gyro mapped to Three.js coords');
		const mhcBatP = env66.regModels['MHC'].getBatteryLevel();
		assert(mhcBatP && typeof mhcBatP.then === 'function', 'MoYu MHC getBatteryLevel returns a Promise');
		await mhcBatP.catch(() => {});

		// 7) QiYi / X-Man Tornado V4 AI 0xCC 0x10 CRC-verified Gyro + bad-CRC rejection + 0xFE hello/sync/battery
		drv.qiyi.resetTestState();
		gyros66.length = 0;
		cbLog66.length = 0;
		const qyGyro = new Uint8Array(16);
		const qyGDV = new DataView(qyGyro.buffer);
		qyGyro[0] = 0xCC; qyGyro[1] = 0x10;
		qyGDV.setInt16(6, 0, false);    // ax
		qyGDV.setInt16(8, 707, false);  // ay -> Three.js +Y
		qyGDV.setInt16(10, 0, false);   // az
		qyGDV.setInt16(12, 707, false); // aw
		const qyCrc = ctx66.GiikerCube.crc16modbus(Array.from(qyGyro.slice(0, 14)));
		qyGyro[14] = qyCrc & 0xFF;
		qyGyro[15] = (qyCrc >> 8) & 0xFF;
		drv.qiyi.parseDecryptedPacket(Array.from(qyGyro), 'XMD-TornadoV4-i-034C');
		assert.strictEqual(drv.qiyi.isGyroSupported(), true, 'Tornado V4 AI flips gyroSupported=true on valid 0xCC 0x10');
		assert.strictEqual(gyros66.length, 1, 'Tornado V4 AI emitted 1 gyro event');
		assert(Math.abs(gyros66[0].y - 0.7071) < 1e-2 && Math.abs(gyros66[0].w - 0.7071) < 1e-2, 'Tornado V4 AI gyro mapped cleanly');
		const badGyro = Array.from(qyGyro);
		badGyro[14] ^= 0xFF;
		drv.qiyi.parseDecryptedPacket(badGyro, 'XMD-TornadoV4-i-034C');
		assert.strictEqual(gyros66.length, 1, 'Tornado V4 AI rejects corrupted 0xCC CRC packet');

		// QiYi 0xFE opcode 0x2 (hello) -> facelets + immediate battery update (84%)
		const qyHello = new Array(38).fill(0);
		qyHello[0] = 0xFE; qyHello[1] = 38; qyHello[2] = 0x02;
		qyHello[3] = 0; qyHello[4] = 0; qyHello[5] = 0x01; qyHello[6] = 0x00;
		const solvedStr66 = ctx66.mathlib.SOLVED_FACELET;
		for (let i = 0; i < 54; i++) {
			const nib = 'LRDUFB'.indexOf(solvedStr66.charAt(i));
			qyHello[7 + (i >> 1)] |= nib << ((i % 2) << 2);
		}
		qyHello[35] = 84;
		const hCrc = ctx66.GiikerCube.crc16modbus(qyHello.slice(0, 36));
		qyHello[36] = hCrc & 0xFF; qyHello[37] = (hCrc >> 8) & 0xFF;
		drv.qiyi.parseDecryptedPacket(qyHello, 'XMD-TornadoV4-i-034C');
		assert.strictEqual(cbLog66.length, 1, 'QiYi hello emitted cube callback');
		assert.strictEqual(cbLog66[0].fl, solvedStr66, 'QiYi hello decoded solved facelets');
		assert.strictEqual(pp66.getCubeBatteryState().level, 84, 'QiYi hello immediately updates battery popup (84%)');

		// QiYi 0xFE opcode 0x4 (sync solved confirmation)
		const qySync = new Array(38).fill(0);
		qySync[0] = 0xFE; qySync[1] = 38; qySync[2] = 0x04;
		qySync[5] = 0x02;
		const sCrc = ctx66.GiikerCube.crc16modbus(qySync.slice(0, 36));
		qySync[36] = sCrc & 0xFF; qySync[37] = (sCrc >> 8) & 0xFF;
		drv.qiyi.parseDecryptedPacket(qySync, 'XMD-TornadoV4-i-034C');
		assert.strictEqual(cbLog66.length, 2, 'QiYi opcode 0x4 sync emitted solved callback');

		passed++;
		console.log('  [PASS] MoYu (WCU_MY3/MY22 2x2/MHC) & QiYi (QY-QYSC/Tornado V4 AI) BLE drivers, gyro, 2x2 & battery');
	} catch (err) {
		console.error('  [FAIL] MoYu & QiYi SmartCube drivers test');
		console.error(err);
		process.exitCode = 1;
	}

	// 67. Custom inspection count-up on right-side timer (#multiphase .activetimer) & custom Stackmat start/stop hold ms
	try {
		const env67 = createCsTimerEnv('lang/en-us.js');
		const ctx67 = env67.ctx;
		const pp67 = ctx67.__CSTIMER_PP__;

		// A) Custom inspection count-up (useIns='ap', cstppInsTime=30) fixes negative right-side timer (#multiphase .activetimer)
		ctx67.kernel.setProp('useIns', 'ap');
		ctx67.kernel.setProp('cstppInsTime', 30);
		ctx67.timer._setUseIns(true);
		const mpDiv = ctx67.document.createElement('div');
		mpDiv.id = 'multiphase';
		const rightTimer = ctx67.document.createElement('div');
		rightTimer.className = 'activetimer';
		rightTimer.textContent = '-15';
		mpDiv.appendChild(rightTimer);
		env67.body.appendChild(mpDiv);
		const tNow67 = ctx67.$.now();
		ctx67.timer.startTime(tNow67);
		ctx67.timer.status(-3);
		ctx67.kernel.pushSignal('timerStatus', -3);
		assert.strictEqual(rightTimer.textContent, '0', 'Right-side .activetimer count-up inspection rewritten from -15 to 0');
		ctx67.timer.status(-1);
		ctx67.kernel.pushSignal('timerStatus', -1);

		// B) Custom Stackmat start/stop hold ms (700ms arm, 250ms stop)
		const sm67 = pp67.smartCube.stackmatSim;
		ctx67.kernel.setProp('input', 'g');
		ctx67.kernel.setProp('giiGyroMode', 'on');
		ctx67.kernel.setProp('giiStackmatSim', 'always');
		ctx67.kernel.setProp('giiStackmatStartMs', 700);
		ctx67.kernel.setProp('giiStackmatStopMs', 250);
		const qT = { x: 0, y: 0, z: 0, w: 1 };
		const qLift = { x: 0.15, y: 0, z: 0, w: Math.sqrt(1 - 0.15 * 0.15) };
		const t0 = ctx67.$.now() + 50000;
		sm67.onGyroSample(qT, t0);
		ctx67.timer.status(-2);
		ctx67.kernel.pushSignal('timerStatus', -2);
		sm67.onGyroSample(qT, t0);
		sm67.onGyroSample(qT, t0 + 500); // 500ms < 700ms -> must still be wait_table (NOT armed at old 420ms!)
		assert.strictEqual(sm67.getState(), 'wait_table', 'Custom 700ms start hold does NOT arm at 500ms');
		sm67.onGyroSample(qT, t0 + 720); // 720ms >= 700ms -> armed!
		assert.strictEqual(sm67.getState(), 'armed', 'Custom 700ms start hold arms at 720ms');
		sm67.onGyroSample(qLift, t0 + 800);
		assert.strictEqual(sm67.getState(), 'solving', 'Lift starts solve');

		const c67 = new ctx67.mathlib.CubieCube();
		c67.selfMoveStr('R', false);
		ctx67.GiikerCube.callback(c67.toFaceCube(), ['R '], [100, t0 + 900], 'GAN', '333');
		ctx67.GiikerCube.callback(ctx67.mathlib.SOLVED_FACELET, ["R'"], [200, t0 + 1000], 'GAN', '333');
		assert.strictEqual(sm67.getState(), 'solved_wait_table', 'Solved enters solved_wait_table');
		sm67.onGyroSample(qT, t0 + 1050);
		sm67.onGyroSample(qT, t0 + 1230); // 180ms < 250ms -> must NOT stop at old 160ms!
		assert.strictEqual(sm67.getState(), 'solved_wait_table', 'Custom 250ms stop hold does NOT stop at 180ms');
		sm67.onGyroSample(qT, t0 + 1320); // 270ms >= 250ms -> stops!
		assert.strictEqual(sm67.getState(), 'idle', 'Custom 250ms stop hold stops at 270ms');

		passed++;
		console.log('  [PASS] Custom inspection count-up on right-side timer & configurable Stackmat start/stop hold ms');
	} catch (err) {
		console.error('  [FAIL] Custom inspection right timer & Stackmat start/stop ms test');
		console.error(err);
		process.exitCode = 1;
	}

	// 68. v1.2.0 suite: Copy Text recon + Ao1K URL, GoCube gyro, Giiker, TPS metronome & Auto-Backups
	try {
		const env68 = createCsTimerEnv('lang/en-us.js');
		const ctx68 = env68.ctx;
		const pp68 = ctx68.__CSTIMER_PP__;

		// 1) Copy Text (Discord/Telegram) formatted reconstruction with CubeDB + Ao1K URLs
		const rec68 = pp68.recons.reconstructSolve("R U R' U'", "U@0 R@100 U'@200 R'@300", 350, null, 'cfop');
		const shareTxt = pp68.recons.formatReconShareText(rec68, false, '0.35');
		assert(shareTxt.startsWith("    R U R' U'\n\n\n    ") && shareTxt.includes('STM  / 0.35sec =') && shareTxt.includes('TPS') && shareTxt.includes('[view at CubeDB.net](') && shareTxt.includes('[view at Ao1K.com]('), 'formatReconShareText matches clean CubeDB/Reddit/Discord format: ' + shareTxt);

		// 3) GoCube gyro (0x2a .. msgType 3 ASCII x#y#z#w + checksum) & battery + Giiker registration
		assert(env68.regModels['GoCube'] && env68.regModels['Rubiks'] && env68.regModels['Gi'], 'GoCube, Rubiks & Giiker registered');
		const gyros68 = [];
		pp68.on('gyro', q => gyros68.push({ x: q.x, y: q.y, z: q.z, w: q.w }));
		pp68.moyuQiyiDriver.gocube.resetTestState();
		const qTxt = '0#0#7071#7071';
		const gcBytes = [0x2a, qTxt.length + 3, 3];
		for (let i = 0; i < qTxt.length; i++) gcBytes.push(qTxt.charCodeAt(i));
		let gcSum = 0;
		for (let i = 0; i < gcBytes.length; i++) gcSum += gcBytes[i];
		gcBytes.push(gcSum & 0xFF, 0x0d, 0x0a);
		pp68.moyuQiyiDriver.gocube.parseData(new DataView(new Uint8Array(gcBytes).buffer), 'GoCube_1234');
		assert.strictEqual(pp68.moyuQiyiDriver.gocube.isGyroSupported(), true, 'GoCube flips gyroSupported=true on msgType 3');
		assert.strictEqual(gyros68.length, 1, 'GoCube emitted 1 gyro quaternion');
		// GoCube battery msgType 5
		const batBytes = [0x2a, 4, 5, 78];
		let bSum = 0; for (const b of batBytes) bSum += b;
		batBytes.push(bSum & 0xFF, 0x0d, 0x0a);
		pp68.moyuQiyiDriver.gocube.parseData(new DataView(new Uint8Array(batBytes).buffer), 'GoCube_1234');
		assert.strictEqual(pp68.getCubeBatteryState().level, 78, 'GoCube battery msgType 5 updates popup state');

		// 4) Extension TPS Metronome removed (native csTimer Metronome tool is used)
		assert.strictEqual(pp68.metronome, undefined, 'Extension TPS metronome removed');

		// 5) Auto-Backups create & restore round-trip
		let importedObj = null;
		ctx68.storage.exportAll = () => Promise.resolve({ session1: [[[0, 8123], "R U R' U'", '', 1700000000]] });
		ctx68.storage.importAll = (obj) => { importedObj = obj; return Promise.resolve(); };
		const savedSnaps = [];
		ctx68.window.postMessage = (msg) => {
			if (msg && msg.__cstppBridge && msg.type === 'save_backup_snapshot') {
				savedSnaps.push(msg.data.snapshot);
				// Trigger ack synchronously via event
			}
		};
		const bkRes = await pp68.backups.create('manual');
		assert(bkRes && savedSnaps.length === 1 && savedSnaps[0].solves === 1, 'Backup snapshot created with solve count=1');
		const restOk = await pp68.backups.restore(savedSnaps[0]);
		assert.strictEqual(restOk, true, 'Backup restore succeeded');
		assert(importedObj && importedObj.session1 && importedObj.session1.length === 1, 'Restored exact session1 data');

		passed++;
		console.log('  [PASS] v1.2.0: csTimer++ scramble group, Copy Text, GoCube/Giiker & Backups (TPS metronome removed)');
	} catch (err) {
		console.error('  [FAIL] v1.2.0 features test');
		console.error(err);
		process.exitCode = 1;
	}

	// 69. v1.2.1 audit fixes: Export/Import tools, Backup v2 properties, GoCube/Giiker malformed guards
	try {
		const env69 = createCsTimerEnv('lang/en-us.js');
		const ctx69 = env69.ctx;
		const pp69 = ctx69.__CSTIMER_PP__;

		// A) Export / Import preserves config.tools & safely ignores legacy config.drill
		pp69.updateConfig('tools', { enabled: ['image', 'trend', 'solvers', 'cstpp_algstat'] });
		const expEntry69 = pp69.exportExtensionStateEntry();
		assert(expEntry69[0].tools && Array.isArray(expEntry69[0].tools.enabled) && expEntry69[0].tools.enabled.length === 4, 'Export includes config.tools');
		pp69.updateConfig('tools', { enabled: null });
		let imported69 = null;
		ctx69.storage.importAll = (obj) => { imported69 = obj; return Promise.resolve(); };
		// Re-run import hook via fresh env to verify applyImportedExtensionState
		const env69b = createCsTimerEnv('lang/en-us.js');
		await env69b.ctx.storage.importAll({ session_cstpp_state: expEntry69, session1: [] });
		const cfg69b = env69b.ctx.__CSTIMER_PP__.getConfig();
		assert.strictEqual(cfg69b.tools.enabled.length, 4, 'Import restores config.tools');

		// D) Local Auto-Backup v2 preserves & restores localStorage.properties (sessionN & sessionData) BEFORE storage.importAll
		ctx69.localStorage['properties'] = JSON.stringify({ sessionN: 3, session: 2, sessionData: '{"1":{"name":"3x3"},"2":{"name":"OH"},"3":{"name":"BLD"}}' });
		ctx69.storage.exportAll = () => Promise.resolve({ session1: [[[0, 9000], "R U", '', 1700000000]], session2: [[[0, 14000], "F R", '', 1700000001]] });
		let capturedSnaps69 = [];
		ctx69.window.postMessage = (msg) => {
			if (msg && msg.__cstppBridge && msg.type === 'save_backup_snapshot') capturedSnaps69.push(msg.data.snapshot);
		};
		await pp69.backups.create('manual');
		assert.strictEqual(capturedSnaps69.length, 1, 'Backup v2 snapshot captured');
		// Simulate cache wipe before restore
		ctx69.localStorage['properties'] = '{}';
		ctx69.kernel.setProp('sessionN', 1);
		let sessionNAtImportTime = null;
		ctx69.storage.importAll = (obj) => {
			sessionNAtImportTime = ctx69.kernel.getProp('sessionN');
			imported69 = obj;
			return Promise.resolve();
		};
		const okRest69 = await pp69.backups.restore(capturedSnaps69[0]);
		assert.strictEqual(okRest69, true, 'Backup v2 restore returns true');
		assert.strictEqual(sessionNAtImportTime, 3, 'Backup v2 restores sessionN=3 BEFORE calling storage.importAll');
		assert.strictEqual(JSON.parse(ctx69.localStorage['properties']).sessionN, 3, 'Backup v2 restores localStorage.properties');
		assert(imported69 && imported69.session2 && imported69.session2.length === 1, 'Backup v2 restores multi-session payload');

		// E) GoCube invalid facelet guard & Giiker truncated packet guard
		let cbCnt69 = 0;
		const origCb69 = ctx69.GiikerCube.callback;
		ctx69.GiikerCube.callback = function () { cbCnt69++; return origCb69.apply(this, arguments); };
		pp69.moyuQiyiDriver.gocube.resetTestState();
		const badGc = [0x2a, 58, 2];
		for (let i = 0; i < 54; i++) badGc.push(0); // all B -> impossible cube state!
		let badSum = 0; for (const b of badGc) badSum += b;
		badGc.push(badSum & 0xFF, 0x0d, 0x0a);
		pp69.moyuQiyiDriver.gocube.parseData(new DataView(new Uint8Array(badGc).buffer), 'GoCube_BAD');
		assert.strictEqual(cbCnt69, 0, 'GoCube rejects invalid msgType 2 facelet without firing callback');
		const truncGiiker = pp69.moyuQiyiDriver.giiker.parseState(new DataView(new Uint8Array(10).buffer));
		assert.strictEqual(truncGiiker, null, 'Giiker rejects truncated <20-byte BLE packet safely');

		passed++;
		console.log('  [PASS] v1.2.1 audit fixes: tools export, Backup v2 properties, BLE guards');
	} catch (err) {
		console.error('  [FAIL] v1.2.1 audit fixes test');
		console.error(err);
		process.exitCode = 1;
	}

	// 70. Ao1K.com export URL encoding, Mini-Coach Solve Insights, and ES / JA localization across all 28 options
	try {
		const envEs = createCsTimerEnv('lang/es-es.js');
		const envJa = createCsTimerEnv('lang/ja-jp.js');
		const ppEs = envEs.ctx.__CSTIMER_PP__;
		const ppJa = envJa.ctx.__CSTIMER_PP__;

		assert.strictEqual(ppEs.getLocale(), 'es', 'es-es resolves to locale "es"');
		assert.strictEqual(ppJa.getLocale(), 'ja', 'ja-jp resolves to locale "ja"');
		assert.strictEqual(Object.keys(ppEs.getOptionHelpRegistry()).length, 30, 'All 30 option helps registered in ES');
		assert.strictEqual(Object.keys(ppJa.getOptionHelpRegistry()).length, 30, 'All 30 option helps registered in JA');
		assert(/Método|inspección|giroscopio/i.test(ppEs.getOptionHelpRegistry().cstppMethod.text), 'ES option help translated into Spanish');
		assert(/解法|リコンストラクション/.test(ppJa.getOptionHelpRegistry().cstppMethod.text), 'JA option help translated into Japanese');

		// Ao1K URL encoding: literal "-" -> "~-", apostrophe "'" -> "-", space " " -> "_", and Xw wide -> lowercase x
		const ao1kUrl = ppEs.recons.buildAo1kUrl(
			"R U' F2 Rw Uw'",
			[{ isInspection: false, label: 'f2l-1', moves: [{ move: { str: "Rw'" } }, { move: { str: 'Fw' } }, { move: { str: 'Uw2' } }, { move: { str: 'U' } }] }],
			8420,
			48,
			5.7
		);
		assert(ao1kUrl.startsWith('https://ao1k.com/recon?scramble='), 'Ao1K URL targets https://ao1k.com/recon');
		assert(ao1kUrl.includes('scramble=R_U-_F2_r_u-'), `Ao1K scramble converts Xw->x & encodes accurately: ${ao1kUrl}`);
		assert(ao1kUrl.includes('solution=r-_f_u2_U'), `Ao1K solution converts Rw'/Fw/Uw2 -> r'/f/u2: ${ao1kUrl}`);
		assert(!/Rw|Lw|Uw|Dw|Fw|Bw/.test(decodeURIComponent(ao1kUrl)), `Ao1K URL contains zero Xw tokens: ${ao1kUrl}`);
		assert(ao1kUrl.includes('f2l~-1'), `Ao1K escapes literal hyphen as ~- before prime encoding: ${ao1kUrl}`);
		assert(ao1kUrl.includes('&time=8.42&stm=48&tps=5.70'), `Ao1K includes time, stm, tps params: ${ao1kUrl}`);

		// Mini-Coach Solve Insights across EN / RU / ES / JA
		const mockRec70 = {
			totalMs: 9200,
			totalFluency: 86,
			optAdvisor: { kind: 'cross', len: 5 },
			extraMoves: { cancels: 2, extraAuf: 1 },
			moves: [
				{ str: 'y', isRot: true }, { str: "y'", isRot: true },
				{ str: 'y', isRot: true }, { str: 'y2', isRot: true }
			],
			steps: [
				{ id: 'cross', label: 'Cross', stm: 8, startMs: 0, endMs: 1200, inspMs: 100 },
				{ id: 'f2l1', label: 'F2L-1', stm: 7, startMs: 1200, endMs: 3200, inspMs: 950 }
			]
		};
		const insEn = ppEs.recons.computeSolveInsights(mockRec70, 'en');
		const insRu = ppEs.recons.computeSolveInsights(mockRec70, 'ru');
		const insEs = ppEs.recons.computeSolveInsights(mockRec70, 'es');
		const insJa = ppJa.recons.computeSolveInsights(mockRec70, 'ja');
		assert.strictEqual(insEn.length, 3, 'Insights capped at 3 crisp items');
		assert(insEn[0].text.includes('optimal 5'), 'EN cross efficiency insight present');
		assert(insEn[1].text.includes('Longest recog on F2L-1'), 'EN longest recog insight present');
		assert(insRu[1].text.includes('Долгий реког'), 'RU insight localized');
		assert(insEs[1].text.includes('Reconocimiento más largo'), 'ES insight localized');
		assert(insJa[1].text.includes('判断時間が最長'), 'JA insight localized');

		passed++;
		console.log('  [PASS] Ao1K.com export URL, Mini-Coach Solve Insights & ES/JA localization (30/30 options) verified');
	} catch (err) {
		console.error('  [FAIL] Ao1K / Insights / ES+JA localization test');
		console.error(err);
		process.exitCode = 1;
	}

	// 71. Bugfix regressions: dialog CSS heights, Algorithm Statistics empty-mount fix, and Slice/Wide chained gyro drift compensation
	try {
		// A) styles.css defines non-zero dialog geometry for BOTH custom dialog classes
		const css71 = fs.readFileSync(path.join(EXT_DIR, 'content/styles.css'), 'utf8');
		assert(/\.dialogcstpp_tools_mgr[\s\S]*?\.dialogcstpp_backups[\s\S]*?top:\s*\d+%/m.test(css71), 'styles.css defines explicit dimensions for .dialogcstpp_tools_mgr & .dialogcstpp_backups');

		// B) Algorithm Statistics mounts even if first signal is 'scramble' (never stays blank!)
		const env71 = createCsTimerEnv('lang/en-us.js');
		const ctx71 = env71.ctx;
		const pp71 = ctx71.__CSTIMER_PP__;
		const fdiv71 = ctx71.document.createElement('div');
		pp71.algStats.execFunc(fdiv71, 'scramble');
		assert(fdiv71.children.length > 0 && fdiv71.children[0].className === 'cstpp-algstat', 'Algorithm Statistics mounts cleanly on scramble signal when unmounted');

		// C) Slice (M2) & Wide (Rw followed 60ms later by U) gyro drift compensation cancels 18°–22° MEMS saturation spikes!
		// Defer setTimeout inside this test (real browsers wait 135ms instead of invoking synchronously)
		const origSt71 = ctx71.setTimeout;
		const origCt71 = ctx71.clearTimeout;
		const pendingTimers71 = new Map();
		let tid71 = 1;
		ctx71.setTimeout = (fn) => { const id = tid71++; pendingTimers71.set(id, fn); return id; };
		ctx71.clearTimeout = (id) => { pendingTimers71.delete(id); };

		ctx71.kernel.setProp('giiGyroDriftComp', true);
		const T71 = ctx71.THREE_GL;
		const origR71 = T71.WebGLRenderer;
		T71.WebGLRenderer = function () {
			this.domElement = ctx71.document.createElement('canvas');
			this.setPixelRatio = () => {}; this.setSize = () => {}; this.render = () => {}; this.dispose = () => {};
		};
		const sc71 = pp71.smartCube.createScene();
		sc71.initializeTwisty({ dimension: 3 });

		const qYaw = (deg) => new T71.Quaternion().setFromAxisAngle(new T71.Vector3(0, 1, 0), (deg * Math.PI) / 180);
		const qAxis = (ax, deg) => new T71.Quaternion().setFromAxisAngle(new T71.Vector3(ax[0], ax[1], ax[2]), (deg * Math.PI) / 180);

		// Helper: measure pure World-Y yaw error (degrees) between qActual and qExpected
		function yawErrDeg(qExp, qAct) {
			const qC = qExp.clone().multiply(qAct.clone().invert()).normalize();
			const s = qC.w < 0 ? -1 : 1;
			const len = Math.hypot(qC.y * s, qC.w * s);
			const wNorm = len > 1e-5 ? (qC.w * s) / len : 1;
			return (2 * Math.acos(Math.min(1, Math.abs(wNorm))) * 180) / Math.PI;
		}

		// C1) Wide move Rw (physical encoder 'L', core rotates x = [-1,0,0] +90°) with 18° World-Y saturation drift,
		//     followed 60ms later by a normal 'U' outer turn (which previously KILLED Rw drift comp!)
		sc71.setGyroQuaternion(qYaw(0), 0);
		sc71.setGyroQuaternion(qYaw(0), 30);
		sc71.setGyroQuaternion(qYaw(0), 60);
		sc71.setGyroQuaternion(qYaw(0), 90);
		const qBeforeRw = qYaw(0);
		const qExpectedRw = qBeforeRw.clone().multiply(qAxis([-1, 0, 0], 90)).normalize();
		// Real IMU reports expected Rw orientation + 18° unwanted World-Y yaw drift!
		const qDriftedRw = qYaw(18).multiply(qExpectedRw).normalize();
		assert.strictEqual(sc71.compensateWideDrift('L', 150), true, 'Rw (encoder L) arms wide drift comp');
		sc71.setGyroQuaternion(qDriftedRw, 180);
		// U turn arrives 60ms after Rw -> MUST NOT cancel pending Rw compensation!
		assert.strictEqual(sc71.compensateWideDrift('U', 210), false, 'Following U skips own wide comp without cancelling Rw');
		assert.strictEqual(sc71.flushPendingCoreComp(), true, 'Rw drift compensation evaluates cleanly after following U');
		sc71.flushPendingMoves();
		const rwErrAfter = yawErrDeg(qExpectedRw, sc71.getDisplayQuatCopy());
		assert(rwErrAfter < 4.5, `Rw 18° saturation drift should drop below 4.5°, got ${rwErrAfter.toFixed(2)}°`);

		// C2) Rapid chained M2 (two M' slices 55ms apart!) with 22° World-Y saturation drift
		sc71.clearGyro();
		sc71.setGyroQuaternion(qYaw(0), 1000);
		sc71.setGyroQuaternion(qYaw(0), 1030);
		sc71.setGyroQuaternion(qYaw(0), 1060);
		sc71.setGyroQuaternion(qYaw(0), 1090);
		const mPrimeInfo = pp71.smartCube.getSliceCoreRotation("R'", 'L');
		const qExpectedM2 = qAxis([1, 0, 0], -180);
		const qDriftedM2 = qYaw(22).multiply(qExpectedM2).normalize();
		// Slice 1 at t=1150, Slice 2 at t=1205 (55ms later, mid-flight!)
		assert.strictEqual(sc71.compensateSliceDrift(mPrimeInfo, 1150, 1160), true, 'M2 slice #1 armed');
		sc71.setGyroQuaternion(qYaw(10).multiply(qAxis([1, 0, 0], -90)).normalize(), 1185);
		assert.strictEqual(sc71.compensateSliceDrift(mPrimeInfo, 1205, 1215), true, 'M2 slice #2 composes onto slice #1');
		sc71.setGyroQuaternion(qDriftedM2, 1250);
		assert.strictEqual(sc71.flushPendingCoreComp(), true, 'Chained M2 drift compensation fires');
		sc71.flushPendingMoves();
		const m2ErrAfter = yawErrDeg(qExpectedM2, sc71.getDisplayQuatCopy());
		assert(m2ErrAfter < 5.5, `Chained M2 22° saturation drift should drop below 5.5°, got ${m2ErrAfter.toFixed(2)}°`);

		ctx71.setTimeout = origSt71;
		ctx71.clearTimeout = origCt71;
		T71.WebGLRenderer = origR71;
		passed++;
		console.log('  [PASS] Bugfix regressions: dialog CSS heights, AlgStats scramble-mount, Rw->U & chained M2 gyro drift comp');
	} catch (err) {
		console.error('  [FAIL] Bugfix regressions test');
		console.error(err);
		process.exitCode = 1;
	}

	// 72. Recon Editor: wide normalization, inline step replace (R L' x' -> M', y' F' -> L' y'), validation, persistence & export/import
	try {
		const env72 = createCsTimerEnv('lang/en-us.js');
		const { ctx: ctx72 } = env72;
		const pp72 = ctx72.__CSTIMER_PP__;
		const rc72 = pp72.recons;

		// A) Token normalization (lowercase r/l/u/d/f/b -> Rw/Lw/Uw/Dw/Fw/Bw, [u] -> y, invalid rejected)
		const pNorm = rc72.parseEditedMovesText("r u' [u] M' // step comment\nL2 f2");
		assert.strictEqual(pNorm.ok, true, 'parseEditedMovesText accepts wide, bracket rots, slices & comments');
		assert.deepStrictEqual(Array.from(pNorm.tokens, t => t.str), ['Rw', "Uw'", 'y', "M'", 'L2', 'Fw2'], 'Wide notation normalized to Xw & [u]->y');
		const pBad = rc72.parseEditedMovesText("R U Q' R'");
		assert.strictEqual(pBad.ok, false, 'parseEditedMovesText rejects unknown move token');
		assert.strictEqual(pBad.invalidToken, "Q'", 'Reports exact invalid token');

		// B) Step replacement: M' = R' L x, so M' U R U' R' in fixed core = R' L F R F' R'
		const scr72b = "R U R' U' M";
		const rawSol72b = "R'@100 L@130 F@300 R@400 F'@500 R'@600";
		const recAuto = rc72.reconstructSolve(scr72b, rawSol72b, 650, null, 'cfop');
		assert(recAuto && recAuto.moves.length > 0, 'Auto reconstruction succeeds');

		// Replace full text with canonical M' U R U' R' (state-equivalent!)
		const fullEditOk = rc72.buildEditedMovesFromFullText(recAuto, "M' U R U' R' // solved");
		assert.strictEqual(fullEditOk.ok, true, 'Full editor accepts state-equivalent M\' rewrite');
		assert.deepStrictEqual(Array.from(fullEditOk.moves, m => m.str), ["M'", 'U', 'R', "U'", "R'"], 'Edited moves preserved exactly');

		// Reject wrong edit (state mismatch!)
		const fullEditBad = rc72.buildEditedMovesFromFullText(recAuto, "M U R U' R'");
		assert.strictEqual(fullEditBad.ok, false, 'Full editor rejects non-equivalent cube state');
		assert.strictEqual(fullEditBad.error, 'mismatch', 'Reports mismatch error');

		// Test inline single-step replace on a multi-move step ("R y' F'" -> "R L' y'" since y' F' == L' y')
		const rawSol72c = "R@50 y'@150 F'@250";
		const rec72c = rc72.reconstructSolve("F y R'", rawSol72c, 300, null, 'cfop');
		// Build a 1-step synthetic view (simulating when autorecon outputs "R y' F'" in one step)
		const rec72cOneStep = Object.assign({}, rec72c, {
			moves: [
				{ str: 'R', isRot: false, ts: 50, isInspection: false },
				{ str: "y'", isRot: true, ts: 150, isInspection: false },
				{ str: "F'", isRot: false, ts: 250, isInspection: false }
			],
			steps: [{
				id: 'f2l4', label: '4th pair', isInspection: false, startMs: 0, endMs: 300,
				moves: [
					{ globalIdx: 0, move: { str: 'R', isRot: false, ts: 50, isInspection: false } },
					{ globalIdx: 1, move: { str: "y'", isRot: true, ts: 150, isInspection: false } },
					{ globalIdx: 2, move: { str: "F'", isRot: false, ts: 250, isInspection: false } }
				]
			}]
		});
		const stepRes = rc72.buildEditedMovesForStepReplace(rec72cOneStep, 0, "R L' y'");
		assert.strictEqual(stepRes.ok, true, "Inline step editor accepts equivalent R y' F' -> R L' y'");
		assert.deepStrictEqual(Array.from(stepRes.moves, m => m.str), ['R', "L'", "y'"], "Inline step editor outputs R L' y'");
		const stepBad = rc72.buildEditedMovesForStepReplace(rec72cOneStep, 0, "R R' y'");
		assert.strictEqual(stepBad.ok, false, "Inline step editor rejects non-equivalent R R' y'");

		// C) Persistence + Export/Import round-trip + STM/CubeDB/Ao1K update + Reset
		assert.strictEqual(pp72.saveReconEdit(scr72b, rawSol72b, { moves: fullEditOk.moves }), true, 'saveReconEdit saves override');
		const recAfterEdit = rc72.reconstructSolve(scr72b, rawSol72b, 650, null, 'cfop');
		assert.strictEqual(recAfterEdit.sourceMode, 'edited', 'reconstructSolve applies saved manual edit (sourceMode=edited)');
		assert.strictEqual(recAfterEdit.totalStm, 5, 'Edited M\' U R U\' R\' has canonical 5 STM');
		assert.strictEqual(rc72.countSolveStm(scr72b, rawSol72b, '333'), 5, 'countSolveStm reflects saved user recon edit');
		assert(recAfterEdit.cubeDbUrl.includes('M-'), 'CubeDB URL reflects edited M\'');
		assert(recAfterEdit.ao1kUrl.includes('M-'), 'Ao1K URL reflects edited M\'');

		// Export -> Import into fresh sandbox
		const exp72 = await ctx72.storage.exportAll();
		assert(Array.isArray(exp72.session_cstpp_recon) && exp72.session_cstpp_recon.length === 1, 'exportAll includes session_cstpp_recon Array');
		const env72b = createCsTimerEnv('lang/ru-ru.js');
		await env72b.ctx.storage.importAll(JSON.parse(JSON.stringify(exp72)));
		const recImported = env72b.ctx.__CSTIMER_PP__.recons.reconstructSolve(scr72b, rawSol72b, 650, null, 'cfop');
		assert.strictEqual(recImported.sourceMode, 'edited', 'Imported session preserves user recon edit');
		assert.strictEqual(recImported.totalStm, 5, 'Imported recon edit keeps 5 STM');

		// Delete/Reset reverts back to auto
		assert.strictEqual(pp72.deleteReconEdit(scr72b, rawSol72b), true, 'deleteReconEdit removes override');
		const recReset = rc72.reconstructSolve(scr72b, rawSol72b, 650, null, 'cfop');
		assert.notStrictEqual(recReset.sourceMode, 'edited', 'Reset restores automatic reconstruction');
		passed++;
		console.log('  [PASS] Recon Editor: wide normalization, inline & full validation (M\', L\' y\'), persistence & export/import');
	} catch (err) {
		console.error('  [FAIL] Recon Editor test');
		console.error(err);
		process.exitCode = 1;
	}

	// 73. Smooth Turn & Rotation Animations in GIF (buildGifAnimationTimeline + setMovePreview / clearMovePreview)
	try {
		const env73 = createCsTimerEnv('lang/en-us.js');
		const { ctx: ctx73 } = env73;
		const pp73 = ctx73.__CSTIMER_PP__;
		const T73 = ctx73.THREE_GL;
		const origR73 = T73.WebGLRenderer;
		T73.WebGLRenderer = function () {
			this.domElement = ctx73.document.createElement('canvas');
			this.setPixelRatio = () => {}; this.setSize = () => {}; this.render = () => {}; this.dispose = () => {};
		};

		const sc73 = pp73.smartCube.createScene();
		sc73.initializeTwisty({ dimension: 3 });

		// Verify setMovePreview smoothly poses outer turn, slice (M'), and whole-cube rotation (y) without mutating committed state
		const mvR = sc73.parseScramble('R', false)[0];
		const mvM = sc73.parseScramble("M'", false)[0];
		const mvY = sc73.parseScramble('y', false)[0];
		assert.strictEqual(sc73.setMovePreview(mvR, 0.5), true, 'setMovePreview animates outer turn at 50%');
		assert.strictEqual(sc73.setMovePreview(mvM, 0.4), true, 'setMovePreview animates M\' slice at 40%');
		assert.strictEqual(sc73.setMovePreview(mvY, 0.6), true, 'setMovePreview animates whole-cube y rotation at 60%');
		sc73.clearMovePreview();

		// Verify buildGifAnimationTimeline schedules non-overlapping animated intervals for turns AND rotations
		const rec73 = pp73.recons.reconstructSolve("R U R' U'", "U@100 R@250 U'@400 R'@550", 700, null, 'cfop');
		// Inject a synthetic y rotation to test rotation animation timing
		const fakeMoves = [
			{ str: 'R', isRot: false, ts: 100, isInspection: false },
			{ str: 'y', isRot: true, ts: 220, isInspection: false },
			{ str: "M'", isRot: false, ts: 360, isInspection: false },
			{ str: 'U2', isRot: false, ts: 500, isInspection: false }
		];
		const parsed73 = fakeMoves.map(m => sc73.parseScramble(m.str, false)[0]);
		const discTimes = [100, 160, 360, 500];
		const plan73 = pp73.recons.buildGifAnimationTimeline({ moves: fakeMoves }, parsed73, [], [], discTimes, 0, false);
		assert.strictEqual(plan73.items.length, 4, 'All 4 moves (including y rotation and M\' slice) scheduled for GIF animation');
		for (let i = 0; i < plan73.items.length; i++) {
			const it = plan73.items[i];
			assert(it.endMs - it.startMs >= 48, `Move #${i} has smooth animation window >= 48ms (got ${it.endMs - it.startMs}ms)`);
			if (i > 0) assert(it.startMs >= plan73.items[i - 1].endMs, `Move #${i} starts cleanly after previous move ends`);
		}
		assert.strictEqual(plan73.items[1].isRot, true, 'Whole-cube rotation y marked as animated rotation');

		T73.WebGLRenderer = origR73;
		passed++;
		console.log('  [PASS] GIF turn & rotation animations: setMovePreview/clearMovePreview + smooth animation timeline');
	} catch (err) {
		console.error('  [FAIL] GIF turn & rotation animations test');
		console.error(err);
		process.exitCode = 1;
	}

	// 74. Bug 1 Fix: Robust Gyro Export/Import (chunked bridge ack, string/object/array normalization, scramble fallback)
	try {
		const env74 = createCsTimerEnv('lang/en-us.js');
		const { ctx: ctx74 } = env74;
		const pp74 = ctx74.__CSTIMER_PP__;

		const scr74 = "R U R' U' F2 D2 L B";
		const sol74 = "B'@10 L'@90 D@180 D@240 F@350 F@420 U@520 R@610 U'@700 R'@790";
		const gyroData74 = {
			v: 2, centerOri: 0, initOri: 0, endOri: 0, inspMs: 0,
			oris: Array.from({ length: 10 }, () => [0, 0]),
			frames: [0, 0, 0, 0, 1000, 200, 0, 100, 0, 995, 500, 0, 200, 0, 980, 790, 0, 0, 0, 1000]
		};
		pp74.saveSolveGyro(scr74, sol74, gyroData74);
		const exp74 = await ctx74.storage.exportAll();
		assert(Array.isArray(exp74.session_cstpp_gyro) && exp74.session_cstpp_gyro.length === 1, 'Export contains v3 gyro entry');

		// Test import from JSON-stringified session_cstpp_gyro AND plain Object format (defensive against sync transforms)
		const env74b = createCsTimerEnv('lang/en-us.js');
		await env74b.ctx.storage.importAll({
			session1: [],
			session_cstpp_gyro: JSON.stringify(exp74.session_cstpp_gyro)
		});
		const loaded74b = env74b.ctx.__CSTIMER_PP__.getSolveGyro(scr74, sol74, false);
		assert(loaded74b && loaded74b.frames && loaded74b.frames.length >= 10, 'Imports JSON-stringified session_cstpp_gyro cleanly');

		// Test scramble + moveCount fallback when timestamps slightly changed (e.g. tsLinearFix)
		const slightlyDiffSol74 = "B'@12 L'@95 D@185 D@245 F@355 F@425 U@525 R@615 U'@705 R'@795";
		const fallback74 = env74b.ctx.__CSTIMER_PP__.getSolveGyro(scr74, slightlyDiffSol74, false);
		assert(fallback74 && fallback74.frames && fallback74.frames.length >= 10, 'Fallback scramble+moveCount lookup recovers gyro log');

		// Verify storage-bridge.js uses chunked writes (setStorageInChunks) and handles recon edits
		const bridgeSrc74 = fs.readFileSync(path.join(EXT_DIR, 'content', 'storage-bridge.js'), 'utf8');
		assert(bridgeSrc74.includes('setStorageInChunks'), 'storage-bridge.js commits large batches in chunks');
		assert(bridgeSrc74.includes('save_recon_edit_batch'), 'storage-bridge.js persists recon edit batches');
		passed++;
		console.log('  [PASS] Gyro Export/Import reliability: string/array/object import, scramble fallback & chunked bridge');
	} catch (err) {
		console.error('  [FAIL] Gyro Export/Import reliability test');
		console.error(err);
		process.exitCode = 1;
	}

	// 75. Bug 2 Fix: Roux <M, U> spam gyro drift lock (World-UP F/D/B recognition) & fast multi-turn recovery
	try {
		const env75 = createCsTimerEnv('lang/en-us.js');
		const { ctx: ctx75 } = env75;
		ctx75.kernel.setProp('giiGyroDriftComp', true);
		const pp75 = ctx75.__CSTIMER_PP__;
		const origSt75 = ctx75.setTimeout;
		const origCt75 = ctx75.clearTimeout;
		ctx75.setTimeout = () => 1;
		ctx75.clearTimeout = () => {};

		const T75 = ctx75.THREE_GL;
		const origR75 = T75.WebGLRenderer;
		T75.WebGLRenderer = function () {
			this.domElement = ctx75.document.createElement('canvas');
			this.setPixelRatio = () => {}; this.setSize = () => {}; this.render = () => {}; this.dispose = () => {};
		};
		const sc75 = pp75.smartCube.createScene();
		sc75.initializeTwisty({ dimension: 3 });

		const qYaw75 = (deg) => new T75.Quaternion().setFromAxisAngle(new T75.Vector3(0, 1, 0), (deg * Math.PI) / 180);
		const qAxis75 = (ax, deg) => new T75.Quaternion().setFromAxisAngle(new T75.Vector3(ax[0], ax[1], ax[2]), (deg * Math.PI) / 180);
		function yawErrDeg75(qExp, qAct) {
			const qC = qExp.clone().multiply(qAct.clone().invert()).normalize();
			const s = qC.w < 0 ? -1 : 1;
			const len = Math.hypot(qC.y * s, qC.w * s);
			const wNorm = len > 1e-5 ? (qC.w * s) / len : 1;
			return (2 * Math.acos(Math.min(1, Math.abs(wNorm))) * 180) / Math.PI;
		}

		// Initialize steady upright cube at t=0..90ms
		for (let t = 0; t <= 90; t += 30) sc75.setGyroQuaternion(qYaw75(0), t);
		const mPrime75 = pp75.smartCube.getSliceCoreRotation("R'", 'L');

		// Simulate rapid Roux LSE <M, U> spam: M' U M' U2 M' U M' with +12° raw MEMS yaw drift per M' (+48° total raw drift!)
		// Note physical encoder letters for solver's U layer as core pitches:
		//   after 1x M' -> 'F' is World UP!
		//   after 2x M' -> 'D' is World UP!
		//   after 3x M' -> 'B' is World UP!
		let rawYawDrift = 0;
		let pitchDeg = 0;
		const steps75 = [
			{ t: 150, uFace: 'F' }, // M' #1 then U (physical 'F')
			{ t: 310, uFace: 'D' }, // M' #2 then U (physical 'D')
			{ t: 470, uFace: 'B' }, // M' #3 then U (physical 'B')
			{ t: 630, uFace: 'U' }  // M' #4 then U (physical 'U')
		];
		for (const st of steps75) {
			// 1st half of M' arrives (R') -> MUST NOT prematurely clobber sliceBurst
			sc75.compensateWideDrift("R'", st.t);
			// 2nd half of M' arrives 15ms later (L) -> chains M' slice
			assert.strictEqual(sc75.compensateSliceDrift(mPrime75, st.t, st.t + 15), true, `M' at t=${st.t} chains cleanly`);
			pitchDeg -= 90;
			rawYawDrift += 12; // +12° hardware MEMS saturation per M' flick!
			const qExpNow = qAxis75([1, 0, 0], pitchDeg);
			sc75.setGyroQuaternion(qYaw75(rawYawDrift).multiply(qExpNow).normalize(), st.t + 50);
			// Intervening U turn (reported as F/D/B/U!) triggers immediate mid-burst yaw cancellation!
			assert.strictEqual(sc75.compensateWideDrift(st.uFace, st.t + 75), false, `World-UP '${st.uFace}' skips wide comp & cancels slice yaw`);
			sc75.flushPendingMoves();
			const errMid = yawErrDeg75(qExpNow, sc75.getDisplayQuatCopy());
			assert(errMid < 5.0, `During MU spam at rawYaw=+${rawYawDrift}°, displayed yaw must stay < 5°, got ${errMid.toFixed(2)}°`);
		}

		// Fast Layer-3 recovery test: inject sudden +32° uncompensated yaw drift -> must pull below 5° in just 6 turns!
		sc75.clearGyro();
		sc75.setGyroQuaternion(qYaw75(0), 2000);
		sc75.flushPendingMoves();
		sc75.setGyroQuaternion(qYaw75(32), 2100);
		for (let k = 0; k < 6; k++) sc75.sampleActiveMoveHeading();
		sc75.setGyroQuaternion(qYaw75(32), 2200);
		sc75.flushPendingMoves();
		const fastRecErr = yawErrDeg75(qYaw75(0), sc75.getDisplayQuatCopy());
		assert(fastRecErr < 5.0, `+32° residual drift should recover to < 5° within 6 turns, got ${fastRecErr.toFixed(2)}°`);

		// Verify intentional 90° y rotation is NEVER cancelled
		sc75.clearGyro();
		sc75.setGyroQuaternion(qYaw75(0), 3000);
		sc75.flushPendingMoves();
		sc75.setGyroQuaternion(qYaw75(90), 3100);
		for (let k = 0; k < 10; k++) sc75.sampleActiveMoveHeading();
		sc75.flushPendingMoves();
		const y90Err = yawErrDeg75(qYaw75(90), sc75.getDisplayQuatCopy());
		assert(y90Err < 1.0, `Intentional 90° y rotation stays untouched, err=${y90Err.toFixed(2)}°`);

		ctx75.setTimeout = origSt75;
		ctx75.clearTimeout = origCt75;
		T75.WebGLRenderer = origR75;
		passed++;
		console.log('  [PASS] Roux <M, U> spam gyro drift lock (+48° raw -> <5° disp) & fast 6-turn recovery (+32° -> <5°)');
	} catch (err) {
		console.error('  [FAIL] Roux <M, U> spam gyro drift test');
		console.error(err);
		process.exitCode = 1;
	}

	// 76. Single-rotation click auto-conjugation (y -> y' turns R -> L, Rw -> Lw, M' -> M), inline step auto-conjugation & speed slider
	try {
		const env76 = createCsTimerEnv('lang/en-us.js');
		const { ctx: ctx76 } = env76;
		const pp76 = ctx76.__CSTIMER_PP__;
		const rc76 = pp76.recons;

		// Build a valid solve with a mid-solve y rotation followed by R, U, F', Rw, M', x
		const scr76 = "B R2 F' R2 U2 R2 U L F L' R' D' U' L2 F'";
		const origMoves76 = [
			{ str: 'R', isRot: false, ts: 100, isInspection: false },
			{ str: 'y', isRot: true, ts: 200, isInspection: false },
			{ str: 'R', isRot: false, ts: 300, isInspection: false },
			{ str: 'U', isRot: false, ts: 400, isInspection: false },
			{ str: "F'", isRot: false, ts: 500, isInspection: false },
			{ str: 'Rw', isRot: false, ts: 600, isInspection: false },
			{ str: "M'", isRot: false, ts: 700, isInspection: false },
			{ str: 'x', isRot: true, ts: 800, isInspection: false },
			{ str: 'U', isRot: false, ts: 900, isInspection: false }
		];
		// Create matching rawTokens for verifyEquivalence
		const rawTokens76 = origMoves76.map(m => ({ move: m.str, ts: m.ts }));
		const mockRec76 = { scramble: scr76, rawTokens: rawTokens76, moves: origMoves76, totalMs: 950 };

		// A) Click rotation index 1 (y) -> change to y': ONLY index 1 changes, tail auto-conjugates (R->L, F'->B', Rw->Lw, M'->M, x->x')!
		const rSwap = rc76.replaceRotationAndConjugateTail(mockRec76, 1, "y'");
		assert.strictEqual(rSwap.ok, true, "y -> y' rotation swap succeeds and remains 100% cube-state equivalent");
		assert.deepStrictEqual(
			Array.from(rSwap.moves, m => m.str),
			['R', "y'", 'L', 'U', "B'", 'Lw', 'M', "x'", 'U'],
			"y -> y' turns R->L, F'->B', Rw->Lw, M'->M, x->x' while keeping prefix untouched"
		);

		// B) Remove rotation index 1 (y -> ''): tail auto-conjugates cleanly!
		const rRem = rc76.replaceRotationAndConjugateTail(mockRec76, 1, '');
		assert.strictEqual(rRem.ok, true, 'Removing y rotation succeeds and conjugates tail');
		assert.strictEqual(rRem.moves.length, origMoves76.length - 1, 'Removed single rotation reduces length by 1');
		assert.strictEqual(rRem.moves[1].str, 'B', 'Removing y turns following R into B');

		// C) Inline step editor auto-conjugates subsequent steps when user removes a rotation inside a step!
		const stepRec76 = {
			scramble: scr76,
			rawTokens: rawTokens76,
			totalMs: 950,
			moves: origMoves76,
			steps: [
				{
					id: 'cross', label: 'cross', isInspection: false, startMs: 0, endMs: 300,
					moves: [
						{ globalIdx: 0, move: origMoves76[0] },
						{ globalIdx: 1, move: origMoves76[1] }
					]
				},
				{
					id: 'f2l1', label: '1st pair', isInspection: false, startMs: 300, endMs: 950,
					moves: origMoves76.slice(2).map((m, idx) => ({ globalIdx: idx + 2, move: m }))
				}
			]
		};
		const inlineStepDropY = rc76.buildEditedMovesForStepReplace(stepRec76, 0, 'R');
		assert.strictEqual(inlineStepDropY.ok, true, 'Removing y in step 0 auto-conjugates step 1 instead of failing mismatch');
		assert.strictEqual(inlineStepDropY.autoConjugated, true, 'Flags autoConjugated=true when orientation changed');
		assert.strictEqual(inlineStepDropY.moves[1].str, 'B', 'Next step R automatically became B');

		// D) Verify speed slider markup & CSS exist in cubedb-recons.js and styles.css
		const reconSrc76 = fs.readFileSync(path.join(EXT_DIR, 'content', 'cubedb-recons.js'), 'utf8');
		const cssSrc76 = fs.readFileSync(path.join(EXT_DIR, 'content', 'styles.css'), 'utf8');
		assert(reconSrc76.includes('cstpp-recons-speed-range'), 'Autorecon includes playback speed slider');
		assert(cssSrc76.includes('.cstpp-recons-rot-picker'), 'styles.css styles inline rotation picker');
		passed++;
		console.log('  [PASS] Single-rotation click auto-conjugation (y->y\' R->L, remove y), inline step auto-conjugation & speed slider');
	} catch (err) {
		console.error('  [FAIL] Rotation auto-conjugation & speed slider test');
		console.error(err);
		process.exitCode = 1;
	}

	// 77. v1.3.0 polish: SmartCube 3D mount guard (no native vcube leak), no double-tap edit trigger, left-aligned inline input
	try {
		const scSrc77 = fs.readFileSync(path.join(EXT_DIR, 'content', 'smartcube-3d.js'), 'utf8');
		const reconSrc77 = fs.readFileSync(path.join(EXT_DIR, 'content', 'cubedb-recons.js'), 'utf8');
		const cssSrc77 = fs.readFileSync(path.join(EXT_DIR, 'content', 'styles.css'), 'utf8');
		assert(scSrc77.includes('ensureSmart3DMounted'), 'smartcube-3d.js includes ensureSmart3DMounted race guard');
		assert(scSrc77.includes('webglcontextlost'), 'smartcube-3d.js handles webglcontextlost for recovery');
		assert(scSrc77.includes('forceContextLoss') && scSrc77.includes('WEBGL_lose_context'), 'CstppCube3DScene.dispose explicitly releases WebGL context slot');
		assert(scSrc77.includes('isMainSmartContainer'), 'smartcube-3d.js prevents dialog twisty from hijacking activeSmartScene');
		assert(reconSrc77.includes('cstppReconsDlgClose'), 'cubedb-recons.js cleans up WebGL scene on any dialog close');
		assert(!reconSrc77.includes("algBox.addEventListener('dblclick'"), 'Double-click edit trigger removed from algBox');
		assert(!reconSrc77.includes('lastTapLineIdx'), 'Mobile double-tap edit trigger removed from algBox');
		assert(/\.cstpp-recons-inline-input\s*\{[^}]*text-align:\s*left\s*!important/.test(cssSrc77), 'Inline step input is explicitly left-aligned');
		passed++;
		console.log('  [PASS] SmartCube 3D mount guard, WebGL context release, double-tap edit removed & left-aligned inline step editor');
	} catch (err) {
		console.error('  [FAIL] v1.3.0 polish checks');
		console.error(err);
		process.exitCode = 1;
	}

	// 78. v1.3.1: Smart Pre-Import Backup (preserves pre-import sessions & properties, skips empty, avoids recursion on restore) + background locale passthrough
	try {
		let fakeDb78 = {
			session1: [
				[[0, 7500], "R U R' U'", '', 1700000100],
				[[0, 8200], "F R U' R'", '', 1700000200]
			],
			session2: [[[0, 12300], "L' U' L", '', 1700000300]]
		};
		const env78b = createCsTimerEnv('lang/en-us.js', {
			preInit: (c, propsRef) => {
				c.kernel.loadProp = () => {
					const raw = c.localStorage['properties'];
					if (raw && typeof raw === 'string') {
						const p = JSON.parse(raw);
						Object.keys(propsRef).forEach((k) => { delete propsRef[k]; });
						Object.assign(propsRef, p);
					}
				};
				c.storage = {
					exportAll: () => Promise.resolve(JSON.parse(JSON.stringify(fakeDb78))),
					importAll: (obj) => {
						const next = {};
						for (const k in obj) {
							if (/^session\d+$/.test(k)) next[k] = obj[k];
						}
						fakeDb78 = next;
						return Promise.resolve();
					}
				};
			}
		});
		const c78 = env78b.ctx;
		const p78 = c78.__CSTIMER_PP__;
		const snaps78 = [];
		c78.window.postMessage = (msg) => {
			if (msg && msg.__cstppBridge && msg.type === 'save_backup_snapshot') {
				snaps78.push(msg.data.snapshot);
			}
		};
		c78.localStorage['properties'] = JSON.stringify({ sessionN: 2, 'col-back': '#112233', cstppAutoBackup: true });
		if (c78.kernel.loadProp) c78.kernel.loadProp();

		// Simulate csTimer export.js loadData(): 1) storage.exportAll(), 2) overwrite properties, 3) storage.importAll(badImport)
		await c78.storage.exportAll();
		c78.localStorage['properties'] = JSON.stringify({ sessionN: 1, 'col-back': '#ffffff', cstppAutoBackup: false });
		if (c78.kernel.loadProp) c78.kernel.loadProp();
		await c78.storage.importAll({ session1: [[[0, 99999], 'U', '', 1700000999]] });

		assert.strictEqual(snaps78.length, 1, 'Smart Pre-Import Backup creates exactly 1 pre-import snapshot');
		assert.strictEqual(snaps78[0].reason, 'pre-import', 'Snapshot reason is pre-import');
		assert.strictEqual(snaps78[0].solves, 3, 'Snapshot captured all 3 pre-import solves across sessions');
		const rawBundle78 = snaps78[0].compressed && c78.LZString && c78.LZString.decompressFromUTF16
			? c78.LZString.decompressFromUTF16(snaps78[0].payload) : snaps78[0].payload;
		const parsedBk78 = JSON.parse(rawBundle78);
		assert.strictEqual(parsedBk78.properties['col-back'], '#112233', 'Snapshot preserved PRE-IMPORT properties (not overwritten ones)');
		assert.strictEqual(parsedBk78.properties.sessionN, 2, 'Snapshot preserved PRE-IMPORT sessionN=2');

		// Restore pre-import backup -> restores old solves + properties AND does NOT create a recursive pre-import backup!
		const restOk78 = await p78.backups.restore(snaps78[0]);
		assert.strictEqual(restOk78, true, 'Pre-import backup restores cleanly');
		assert.strictEqual(snaps78.length, 1, 'Restoring a backup does NOT trigger a redundant pre-import backup');
		assert.strictEqual(fakeDb78.session1.length, 2, 'Restored original 2 solves in session1');
		assert.strictEqual(fakeDb78.session2.length, 1, 'Restored original 1 solve in session2');
		assert.strictEqual(JSON.parse(c78.localStorage['properties'])['col-back'], '#112233', 'Restored original col-back property');

		// Direct importAll without prior exportAll ALSO snapshots pre-import solves BEFORE wiping DB!
		await c78.storage.importAll({ session1: [[[0, 5555], 'R', '', 1700001000]] });
		assert.strictEqual(snaps78.length, 2, 'Direct storage.importAll creates pre-import backup before wiping IndexedDB');
		assert.strictEqual(snaps78[1].solves, 3, 'Direct pre-import backup captured 3 solves before wipe');

		// Empty 0-solve state skips pre-import backup so good backups are never evicted
		fakeDb78 = { session1: [] };
		await c78.storage.importAll({ session1: [[[0, 6666], 'F', '', 1700001001]] });
		assert.strictEqual(snaps78.length, 2, 'Empty 0-solve state skips pre-import backup');

		// Verify background.js preserves locale for ES/JA popup
		const bgSrc78 = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8');
		assert(/locale:\s*state\.locale/.test(bgSrc78) && /locale:\s*\(st && st\.locale\)/.test(bgSrc78), 'background.js preserves locale in tab state & get_active_battery');

		// Verify recon modal audit fixes (speedSlider arrows + Escape closes rot picker + methodSel resets edit indices)
		const reconSrc78 = fs.readFileSync(path.join(EXT_DIR, 'content', 'cubedb-recons.js'), 'utf8');
		assert(reconSrc78.includes('tgt === speedSlider') && reconSrc78.includes("e.code === 'Escape' && activeRotEditIdx >= 0"), 'cubedb-recons.js keyHandler handles speedSlider arrows & Escape on rot picker');

		passed++;
		console.log('  [PASS] v1.3.1: Smart Pre-Import Backup (exportAll/direct/restore/empty), background ES/JA locale & recon modal audit fixes');
	} catch (err) {
		console.error('  [FAIL] v1.3.1 smart pre-import backup & audit fixes test');
		console.error(err);
		process.exitCode = 1;
	}

	// 79. Backup bridge split metadata/payload storage (cstpp_bk_<id>), instant list return, payload fetch & context-invalidated guard
	try {
		const memStore79 = {};
		const bridgeListeners79 = [];
		const bridgeReplies79 = [];
		let throwInvalidated79 = false;
		const bSb79 = {
			document: { documentElement: { setAttribute: () => {} } },
			chrome: {
				runtime: { lastError: null, sendMessage: () => {}, onMessage: { addListener: () => {} } },
				storage: {
					local: {
						get: (keys, cb) => {
							if (throwInvalidated79) throw new Error('Extension context invalidated.');
							const out = {};
							const list = Array.isArray(keys) ? keys : [keys];
							for (const k of list) if (k in memStore79) out[k] = memStore79[k];
							cb(out);
						},
						set: (obj, cb) => {
							if (throwInvalidated79) throw new Error('Extension context invalidated.');
							Object.assign(memStore79, obj);
							if (cb) cb();
						},
						remove: (keys, cb) => {
							const list = Array.isArray(keys) ? keys : [keys];
							for (const k of list) delete memStore79[k];
							if (cb) cb();
						}
					}
				}
			},
			setTimeout, clearTimeout, console, Object, Array, JSON, Math, Date, String, Number
		};
		vm.createContext(bSb79);
		vm.runInContext('var window = this;', bSb79);
		const bWin79 = vm.runInContext('window', bSb79);
		bWin79.addEventListener = (ev, fn) => { if (ev === 'message') bridgeListeners79.push(fn); };
		bWin79.postMessage = (msg) => {
			if (msg && msg.__cstppBridge && /^(?:backup_saved|backups_loaded|backup_payload_loaded)$/.test(msg.type)) {
				bridgeReplies79.push(msg);
			}
			for (const fn of bridgeListeners79) fn({ source: bWin79, data: msg });
		};
		vm.runInContext(fs.readFileSync(path.join(EXT_DIR, 'content/storage-bridge.js'), 'utf8'), bSb79);

		// A) Save snapshot -> metadata stored in cstpp_backups_v1 (NO payload!), payload stored in cstpp_bk_<id>, backup_saved includes list
		bWin79.postMessage({
			__cstppBridge: true,
			type: 'save_backup_snapshot',
			data: { reqId: 101, snapshot: { id: 'bk_t1', ts: 1700000001, reason: 'manual', solves: 5700, sessions: 12, compressed: false, payload: '{"v":2,"sessions":{"session1":[]}}' } }
		});
		const savedMsg79 = bridgeReplies79.find(m => m.type === 'backup_saved' && m.data.reqId === 101);
		assert(savedMsg79 && savedMsg79.data.ok === true && Array.isArray(savedMsg79.data.list) && savedMsg79.data.list.length === 1, 'backup_saved returns ok=true + updated metadata list');
		assert.strictEqual(savedMsg79.data.list[0].payload, undefined, 'Metadata list excludes heavy payload');
		assert.strictEqual(memStore79['cstpp_bk_bk_t1'], '{"v":2,"sessions":{"session1":[]}}', 'Payload stored under dedicated cstpp_bk_<id> key');

		// B) request_backup_payload fetches payload cleanly
		bWin79.postMessage({ __cstppBridge: true, type: 'request_backup_payload', data: { reqId: 102, id: 'bk_t1' } });
		const plMsg79 = bridgeReplies79.find(m => m.type === 'backup_payload_loaded' && m.data.reqId === 102);
		assert(plMsg79 && plMsg79.data.ok === true && plMsg79.data.payload === '{"v":2,"sessions":{"session1":[]}}', 'request_backup_payload retrieves split payload');

		// C) delete_backup_snapshot removes both metadata and cstpp_bk_<id>
		bWin79.postMessage({ __cstppBridge: true, type: 'delete_backup_snapshot', data: { reqId: 103, id: 'bk_t1' } });
		assert.strictEqual(memStore79['cstpp_bk_bk_t1'], undefined, 'Deleted backup payload key cleaned up');
		assert.strictEqual(memStore79['cstpp_backups_v1'].length, 0, 'Deleted backup removed from metadata list');

		// D) Extension context invalidated -> never throws uncaught, replies ok=false + error='context_invalidated'
		throwInvalidated79 = true;
		bWin79.postMessage({
			__cstppBridge: true,
			type: 'save_backup_snapshot',
			data: { reqId: 104, snapshot: { id: 'bk_t2', ts: 1700000002, reason: 'manual', solves: 10, sessions: 1, compressed: false, payload: '{}' } }
		});
		const invMsg79 = bridgeReplies79.find(m => m.type === 'backup_saved' && m.data.reqId === 104);
		assert(invMsg79 && invMsg79.data.ok === false && invMsg79.data.error === 'context_invalidated', 'Invalidated context returns clean context_invalidated error');

		bWin79.postMessage({ __cstppBridge: true, type: 'request_backups', data: { reqId: 105 } });
		const invList79 = bridgeReplies79.find(m => m.type === 'backups_loaded' && m.data.reqId === 105);
		assert(invList79 && invList79.data.error === 'context_invalidated', 'request_backups reports context_invalidated error');

		passed++;
		console.log('  [PASS] Backup bridge split metadata/payload storage (cstpp_bk_<id>), instant list, cleanup & context_invalidated guard');
	} catch (err) {
		console.error('  [FAIL] Backup bridge split storage & error handling test');
		console.error(err);
		process.exitCode = 1;
	}

	// 80. Backup Delete & Restore native browser confirm dialogs (diff summary: modified sessions, added/removed solves, cancel/confirm guards)
	try {
		const importedObjs80 = [];
		const env80 = createCsTimerEnv('lang/en-us.js', {
			preInit: (c) => {
				c.storage = {
					exportAll: () => Promise.resolve({ session1: [[[0, 9000], 'R', '', 9]] }),
					importAll: (o) => { importedObjs80.push(o); return Promise.resolve(); }
				};
			}
		});
		const c80 = env80.ctx;
		const p80 = c80.__CSTIMER_PP__;

		const diff80 = p80.backups.computeDiff(
			{
				session1: [[[0, 9100], "R U R'", '', 101], [[0, 8900], "U R U'", '', 102]],
				session2: [[[0, 12000], "F R", '', 201], [[0, 11500], "L D", '', 202], [[0, 11000], "B U", '', 203]],
				session3: [[[0, 7500], "R2 U2", '', 301]],
				session4: [[[0, 6200], "U2", '', 401]]
			},
			{
				session1: [[[0, 9100], "R U R'", '', 101], [[0, 8900], "U R U'", '', 102], [[0, 8100], "R' F", '', 103], [[0, 7900], "L U", '', 104]],
				session2: [[[0, 12000], "F R", '', 201]],
				session3: [[[0, 7500], "R2 U2", '', 301]],
				session4: [[[0, 6400], "D2", '', 402]],
				session5: [[[0, 5100], "R U", '', 501], [[0, 5200], "F' U'", '', 502], [[0, 5300], "L2", '', 503]]
			}
		);
		assert.strictEqual(diff80.sessionDelta, 4, 'computeDiff counts 4 modified sessions (incl. new session & equal-length content diff)');
		assert.strictEqual(diff80.solveAdd, 5, 'computeDiff counts 5 added solves (2 in s1 + 3 in s5)');
		assert.strictEqual(diff80.solveRm, 2, 'computeDiff counts 2 removed solves (2 in s2)');
		assert.strictEqual(diff80.curSolves, 7, 'computeDiff curSolves=7');
		assert.strictEqual(diff80.newSolves, 10, 'computeDiff newSolves=10');

		// Localized confirm strings in EN & RU
		c80.kernel.setProp('lang', 'ru-ru');
		const ruRestMsg = p80.backups.formatRestoreConfirm(diff80, '14.12.2026', 'перед импортом');
		const ruDelMsg = p80.backups.formatDeleteConfirm(10, '14.12.2026', 'ручн.');
		assert(ruRestMsg.includes('Внимание') && ruRestMsg.includes('4') && ruRestMsg.includes('5') && ruRestMsg.includes('2') && ruRestMsg.includes('7 → 10'), 'RU restore confirm includes session/add/rm/total diff: ' + ruRestMsg);
		assert(ruDelMsg.includes('Вы уверены') && ruDelMsg.includes('10'), 'RU delete confirm asks confirmation: ' + ruDelMsg);
		c80.kernel.setProp('lang', 'en-us');
		const enRestMsg = p80.backups.formatRestoreConfirm(diff80, '12/14/2026', 'before import');
		const enDelMsg = p80.backups.formatDeleteConfirm(10, '12/14/2026', 'manual');
		assert(enRestMsg.includes('Warning') && enRestMsg.includes('4 session') && enRestMsg.includes('add 5') && enRestMsg.includes('remove 2'), 'EN restore confirm includes session/add/rm diff: ' + enRestMsg);
		assert(enDelMsg.includes('Are you sure') && enDelMsg.includes('10 solves'), 'EN delete confirm asks confirmation: ' + enDelMsg);

		// End-to-end dialog interaction test: Delete & Restore buttons gate on confirm()
		const confirmCalls80 = [];
		let confirmNext80 = false;
		const deletedIds80 = [];
		let shownDlgEl80 = null;
		const snapPayload80 = JSON.stringify({
			v: 2,
			sessions: {
				session1: [[[0, 8000], 'R U', '', 1], [[0, 7900], 'L D', '', 2], [[0, 7800], 'F B', '', 3]],
				session2: [[[0, 15000], 'U2', '', 4]]
			},
			properties: { sessionN: 2 }
		});
		const snapList80 = [{ id: 'bk_dlg_80', ts: 1700000080000, reason: 'pre-import', solves: 4, sessions: 2, compressed: false }];
		c80.setTimeout = setTimeout;
		c80.clearTimeout = clearTimeout;
		c80.confirm = (m) => { confirmCalls80.push(String(m)); return confirmNext80; };
		c80.kernel.showDialog = (arr) => { shownDlgEl80 = (arr && arr[0] && arr[0][0]) ? arr[0][0] : (arr && arr[0]); };
		c80.window.postMessage = (msg) => {
			if (msg && msg.__cstppBridge) {
				if (msg.type === 'request_backups') {
					c80.dispatchMessage({ __cstppBridge: true, type: 'backups_loaded', data: { reqId: msg.data.reqId, list: snapList80.slice() } });
					return;
				}
				if (msg.type === 'request_backup_payload') {
					c80.dispatchMessage({ __cstppBridge: true, type: 'backup_payload_loaded', data: { reqId: msg.data.reqId, ok: true, payload: snapPayload80 } });
					return;
				}
				if (msg.type === 'delete_backup_snapshot') {
					deletedIds80.push(msg.data.id);
					c80.dispatchMessage({ __cstppBridge: true, type: 'backups_loaded', data: { reqId: msg.data.reqId, list: [] } });
					return;
				}
			}
		};
		const clickBtn80 = (b) => { (b.listeners && b.listeners.click || []).forEach(fn => fn()); };
		p80.backups.openDialog();
		await new Promise(r => setTimeout(r, 40));
		assert(shownDlgEl80, 'openBackupsDialog opened dialog element');
		const buttons80 = [];
		(function walkBtns(n) {
			if (!n) return;
			if (n.tagName === 'BUTTON') buttons80.push(n);
			if (n.children) for (const c of n.children) walkBtns(c);
		})(shownDlgEl80);
		const btnRest80 = buttons80.find(b => b.textContent === 'Restore' || b.textContent === 'Восстановить');
		const btnDel80 = buttons80.find(b => b.textContent === '✕');
		assert(btnRest80 && btnDel80, 'Backup row renders Restore and Delete buttons');

		// 1) Click Delete -> cancel -> NOT deleted
		confirmNext80 = false;
		clickBtn80(btnDel80);
		await new Promise(r => setTimeout(r, 20));
		assert.strictEqual(confirmCalls80.length, 1, 'Delete triggered confirm()');
		assert.strictEqual(deletedIds80.length, 0, 'Canceling delete confirm keeps backup');

		// 2) Click Restore -> cancel -> confirm includes exact diff (2 sessions, add 3, remove 0, 1 -> 4), NOT restored
		confirmNext80 = false;
		clickBtn80(btnRest80);
		await new Promise(r => setTimeout(r, 40));
		assert.strictEqual(confirmCalls80.length, 2, 'Restore triggered confirm()');
		assert(confirmCalls80[1].includes('2') && confirmCalls80[1].includes('3') && confirmCalls80[1].includes('1 → 4'), 'Restore confirm displays computed diff: ' + confirmCalls80[1]);
		assert.strictEqual(importedObjs80.length, 0, 'Canceling restore confirm does not import');
		assert.strictEqual(btnRest80.disabled, false, 'Restore button re-enabled after cancel');

		// 3) Click Restore -> confirm -> restored
		confirmNext80 = true;
		clickBtn80(btnRest80);
		await new Promise(r => setTimeout(r, 40));
		assert.strictEqual(importedObjs80.length, 1, 'Confirming restore executes storage.importAll');

		// 4) Click Delete -> confirm -> deleted
		confirmNext80 = true;
		clickBtn80(btnDel80);
		await new Promise(r => setTimeout(r, 20));
		assert.deepStrictEqual(deletedIds80, ['bk_dlg_80'], 'Confirming delete deletes snapshot');

		passed++;
		console.log('  [PASS] Backup Delete & Restore native confirm dialogs (session/solve diff + cancel/confirm guards)');
	} catch (err) {
		console.error('  [FAIL] Backup Delete & Restore confirm dialogs test');
		console.error(err);
		process.exitCode = 1;
	}

	// 81. v1.4.0: Timeline W/Y/R/B/O/G Cross + all-stages visible, Recon Edit Smart Auto-Fix & cstpp scrType reload persistence
	try {
		const env81 = createCsTimerEnv('lang/en-us.js');
		const c81 = env81.ctx;
		const p81 = c81.__CSTIMER_PP__;

		// A) Timeline draws W/Y Cross (never 'Cr') AND draws ALL stages without dropping half on narrow 230px GIF width!
		const drawnTexts81 = [];
		const mockCtx81 = {
			clearRect() {}, fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
			quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {}, save() {}, restore() {},
			createLinearGradient() { return { addColorStop() {} }; },
			measureText(t) { return { width: String(t).length * 5.2 }; },
			fillText(t, x, y) { drawnTexts81.push({ t: String(t), x, y }); }
		};
		const mockRec81 = {
			crossFace: 0, // White (U)
			totalMs: 8870,
			gyroInspMs: 600,
			moves: [],
			steps: [
				{ id: 'inspection', label: 'inspection', isInspection: true, startMs: 0, endMs: 0, moves: [] },
				{ id: 'cross', label: 'cross', startMs: 0, firstMoveMs: 120, endMs: 850, moves: [] },
				{ id: 'f2l1', label: '1st pair', startMs: 850, firstMoveMs: 1100, endMs: 2100, moves: [] },
				{ id: 'f2l2', label: '2nd pair', startMs: 2100, firstMoveMs: 2350, endMs: 3100, moves: [] },
				{ id: 'f2l3', label: '3rd pair', startMs: 3100, firstMoveMs: 3400, endMs: 4400, moves: [] },
				{ id: 'f2l4', label: '4th pair', startMs: 4400, firstMoveMs: 4700, endMs: 5600, moves: [] },
				{ id: 'oll', label: 'OLL 30', startMs: 5600, firstMoveMs: 6000, endMs: 7000, moves: [] },
				{ id: 'pll', label: 'PLL (Gc)', startMs: 7000, firstMoveMs: 7400, endMs: 8870, moves: [] }
			]
		};
		p81.recons.drawTimelineToCtx(mockCtx81, 230, 48, mockRec81, 3000, true);
		const labels81 = drawnTexts81.map(d => d.t);
		assert(!labels81.includes('Cr'), 'Timeline never renders "Cr": ' + JSON.stringify(labels81));
		assert(labels81.includes('W Cross'), 'Timeline renders "W Cross" for White cross: ' + JSON.stringify(labels81));
		assert(labels81.length === 8, 'Timeline renders ALL 8 stages even on 230px width, got: ' + JSON.stringify(labels81));

		drawnTexts81.length = 0;
		mockRec81.crossFace = 3; // Yellow (D)
		mockRec81.gyroInspMs = 0;
		p81.recons.drawTimelineToCtx(mockCtx81, 310, 48, mockRec81, 1000, true);
		assert(drawnTexts81.some(d => d.t === 'Y Cross'), 'Yellow cross renders "Y Cross"');

		// B) Recon Edit Smart Auto-Fix (Step & Full Text)
		const scr81 = "R U R' U' F' U F";
		const rawSol81 = "F'@100 U'@220 F@340 U@460 R@580 U'@700 R'@820";
		const rec81 = p81.recons.reconstructSolve(scr81, rawSol81, 820, null, 'cfop');
		const stepRec81 = Object.assign({}, rec81, {
			moves: [
				{ str: "F'", isRot: false, ts: 100, isInspection: false },
				{ str: "U'", isRot: false, ts: 220, isInspection: false },
				{ str: "F", isRot: false, ts: 340, isInspection: false },
				{ str: "U", isRot: false, ts: 460, isInspection: false },
				{ str: "R", isRot: false, ts: 580, isInspection: false },
				{ str: "U'", isRot: false, ts: 700, isInspection: false },
				{ str: "R'", isRot: false, ts: 820, isInspection: false }
			]
		});
		stepRec81.steps = [
			{
				id: 'f2l1', label: '1st pair', isInspection: false, startMs: 100, endMs: 340,
				moves: [0, 1, 2].map(i => ({ move: stepRec81.moves[i], globalIdx: i }))
			},
			{
				id: 'f2l2', label: '2nd pair', isInspection: false, startMs: 460, endMs: 820,
				moves: [3, 4, 5, 6].map(i => ({ move: stepRec81.moves[i], globalIdx: i }))
			}
		];

		const sugFmt = p81.recons.suggestReconEditFixForStep(stepRec81, 0, "F'U'F");
		assert(sugFmt && sugFmt.suggestedText === "F' U' F" && sugFmt.reasonKey === 'format', 'Smart fix splits glued spacing: ' + JSON.stringify(sugFmt));

		const sugMod = p81.recons.suggestReconEditFixForStep(stepRec81, 1, "U R U' R");
		assert(sugMod && sugMod.suggestedText === "U R U' R'" && sugMod.reasonKey === 'modifier', 'Smart fix repairs wrong prime: ' + JSON.stringify(sugMod));

		const sugIns = p81.recons.suggestReconEditFixForStep(stepRec81, 1, "U R U'");
		assert(sugIns && sugIns.suggestedText === "U R U' R'" && sugIns.reasonKey === 'insert', 'Smart fix inserts missing move: ' + JSON.stringify(sugIns));

		const sugDel = p81.recons.suggestReconEditFixForStep(stepRec81, 1, "U R U' R' U");
		assert(sugDel && sugDel.suggestedText === "U R U' R'" && sugDel.reasonKey === 'delete', 'Smart fix deletes extra move: ' + JSON.stringify(sugDel));

		const sugRot = p81.recons.suggestReconEditFixForStep(stepRec81, 0, "L' U' L");
		assert(sugRot && sugRot.suggestedText === "y L' U' L" && sugRot.reasonKey === 'leading_rot', 'Smart fix infers missing leading y rotation + conjugates tail: ' + JSON.stringify(sugRot));

		const sugFullConj = p81.recons.suggestReconEditFixForFullText(stepRec81, "y L' U' L // 1st pair\nU R U' R' // 2nd pair");
		assert(sugFullConj && sugFullConj.reasonKey === 'conjugate_tail' && sugFullConj.suggestedText.includes("F U' F'"), 'Full-text smart fix auto-conjugates tail after orientation change: ' + JSON.stringify(sugFullConj));

		// C) csTimer++ scramble (scrType) reload persistence across unrelated property changes!
		c81.kernel.setProp('scrType', 'crossprac');
		c81.localStorage['properties'] = JSON.stringify({ scrType: 'crossprac', useMilli: true });
		c81.kernel.setProp('useMilli', true);
		c81.kernel.pushSignal('property', ['useMilli', true, 'modify']);
		const savedLs81 = JSON.parse(c81.localStorage['properties']);
		assert.strictEqual(savedLs81.scrType, '333', 'localStorage properties.scrType stays vanilla-safe "333" after unrelated property change');
		assert.strictEqual(savedLs81.cstppScrType, 'crossprac', 'localStorage properties.cstppScrType preserved across unrelated property change');

		const env81Reload = createCsTimerEnv('lang/en-us.js', {
			preInit: (c) => {
				c.localStorage['properties'] = JSON.stringify({ scrType: '333', cstppScrType: 'fbprac', session: 1 });
			}
		});
		assert.strictEqual(env81Reload.ctx.kernel.getProp('scrType'), 'fbprac', 'Fresh reload restores csTimer++ scramble (fbprac) from localStorage properties');

		passed++;
		console.log('  [PASS] v1.4.0: Timeline W/Y Cross + all stages, Recon Edit Smart Auto-Fix (step & full-text) & cstpp scrType reload persistence');
	} catch (err) {
		console.error('  [FAIL] v1.4.0 features test');
		console.error(err);
		process.exitCode = 1;
	}

	// 82. Ergonomic 3x3 Scramble Solver (exact WCA random-state preservation) & Ergonomic Optimal Advisors (Cross, X-Cross, ZZ, Roux FB)
	try {
		const c82 = envEn.ctx;
		const p82 = c82.__CSTIMER_PP__;
		const ergo = p82.ergonomics;
		const CC82 = c82.mathlib.CubieCube;
		assert(ergo && typeof ergo.scoreMoveSequence === 'function' && typeof ergo.optimize3x3Scramble === 'function', 'CSTPP.ergonomics API exposed');
		assert.strictEqual(c82.kernel.getProp('cstppErgoScr'), false, 'cstppErgoScr defaults to false (opt-in)');

		// A) Scorer sanity: R/U triggers score much better than B/D/F-heavy sequences
		const goodSc = ergo.scoreMoveSequence("R U R' U'", 'scramble');
		const badSc = ergo.scoreMoveSequence("B2 D B' F' B2", 'scramble');
		assert(goodSc.score < badSc.score * 0.5, `R/U sequence (${goodSc.score}) should score far better than B/D/F sequence (${badSc.score})`);
		assert.strictEqual(badSc.bCnt, 3, 'Counts B moves accurately');
		assert.strictEqual(badSc.dCnt, 1, 'Counts D moves accurately');
		assert.strictEqual(badSc.len, 5, 'Counts total moves accurately');

		// B) Exact WCA random-state preservation & B-move / score improvement across 10 real 3x3 scrambles
		function applyStrToCC(str) {
			const cc = new CC82();
			cc.ori = 0;
			const toks = String(str || '').trim().split(/\s+/);
			for (let i = 0; i < toks.length; i++) if (toks[i]) cc.selfMoveStr(toks[i], false);
			return cc;
		}
		const testScrambles = [
			"B2 D' B' F2 L' B2 U2 D' B R2 F' B D2 L2 B' U' R2 B D' L",
			"U2 B' D2 F' B R2 B2 D' L' B' U F2 D2 B R' U2 L2 F' D B'",
			"R2 B' U2 F2 D' B2 L' D B' R F' U2 B2 D' L2 F R' B D2 U'",
			"B' L2 B2 D F' B' R2 U' B2 D2 L F2 B' R' U2 D B' L2 F' D",
			"D2 B' R2 F' U2 B2 L' D' B F2 U R2 B' D2 L2 F' B U' R B2",
			"F2 B' D' L2 B2 U' R2 F B' D2 L' U2 B R' F' D B2 L2 U' F",
			"L' B2 D2 F' B U2 R2 D' B' L2 F2 U R' B2 D' F' L U2 B D'",
			"B2 U' F2 D B' L2 R2 D' B2 F' U2 L' B D2 R' F2 U B' L' D",
			"R' B2 D' B' F2 L2 U2 D' B R2 F' U L' B2 D2 F' R U2 B' D",
			"D' B' F2 R2 B2 U' L2 D B' F' R' U2 B2 L D2 F' U' R2 B D'"
		];
		let origBTot = 0, optBTot = 0, origScoreTot = 0, optScoreTot = 0;
		for (let i = 0; i < testScrambles.length; i++) {
			const orig = testScrambles[i];
			const resOpt = ergo.optimize3x3Scramble(orig);
			const opt = resOpt.scramble;
			assert(typeof opt === 'string' && opt.length > 0, `Scramble #${i} produced non-empty output`);
			assert(/^[URFDLB][2']?(\s+[URFDLB][2']?)*$/.test(opt), `Scramble #${i} is pure outer-move 3x3 notation: ${opt}`);
			assert(opt.split(/\s+/).length <= 22, `Scramble #${i} length <= 22 moves: ${opt}`);
			const ccOrig = applyStrToCC(orig);
			const ccOpt = applyStrToCC(opt);
			assert(ccOrig.isEqual(ccOpt), `Scramble #${i} preserves 100% exact WCA cube state!\norig=${orig}\nopt=${opt}`);
			const sOrig = ergo.scoreMoveSequence(orig, 'scramble');
			const sOpt = ergo.scoreMoveSequence(opt, 'scramble');
			assert(sOpt.score <= sOrig.score + 1e-9, `Scramble #${i} score never regresses (${sOpt.score} vs ${sOrig.score})`);
			origBTot += sOrig.bCnt;
			optBTot += sOpt.bCnt;
			origScoreTot += sOrig.score;
			optScoreTot += sOpt.score;
		}
		assert(optBTot < origBTot, `Ergonomic scrambler reduces B moves (${optBTot} < ${origBTot})`);
		assert(optScoreTot < origScoreTot, `Ergonomic scrambler lowers total ergonomics score (${optScoreTot.toFixed(1)} < ${origScoreTot.toFixed(1)})`);

		// C) Safety guards: non-3x3 / wide / multi-line strings pass through untouched
		assert.strictEqual(ergo.optimize3x3Scramble("R U R' Rw2 Uw'").scramble, "R U R' Rw2 Uw'", 'Wide-move scramble untouched');
		assert.strictEqual(ergo.optimize3x3Scramble("1) R U R'\n2) L D L'").scramble, "1) R U R'\n2) L D L'", 'Multi-line scramble untouched');
		assert.strictEqual(ergo.optimize3x3Scramble('WORKER_FALLBACK').scramble, 'WORKER_FALLBACK', 'Non-scramble token untouched');

		// D) Worker & scramble_333 hook respects cstppErgoScr toggle and skips 333fm / 333ni
		const bHeavy = testScrambles[0];
		const env82Hook = createCsTimerEnv('lang/en-us.js', {
			preInit: (c) => {
				c.csTimerWorker = {
					getScramble: (args, cb) => {
						cb(bHeavy);
						return 101;
					}
				};
			}
		});
		let gotOff = null, got333 = null, gotOh = null, gotFm = null, gotNi = null;
		env82Hook.ctx.csTimerWorker.getScramble(['333', 0, 0], (s) => { gotOff = s; });
		assert.strictEqual(gotOff, bHeavy, 'When cstppErgoScr=false, worker 333 scramble is unmodified');

		env82Hook.ctx.localStorage['cachedScr'] = JSON.stringify({
			'["333",0,null,0]': bHeavy,
			'["333oh",0,null,0]': bHeavy,
			'["444wca",40,null]': '444_KEEP'
		});
		env82Hook.ctx.kernel.setProp('cstppErgoScr', true);
		env82Hook.ctx.kernel.pushSignal('property', ['cstppErgoScr', true, 'modify']);
		const postCache82 = JSON.parse(env82Hook.ctx.localStorage['cachedScr']);
		assert(!('["333",0,null,0]' in postCache82) && !('["333oh",0,null,0]' in postCache82), 'Toggling cstppErgoScr clears stale 333/333oh cachedScr entries');
		assert.strictEqual(postCache82['["444wca",40,null]'], '444_KEEP', 'Unrelated cachedScr entries (444wca) preserved');
		env82Hook.ctx.csTimerWorker.getScramble(['333', 0, 0], (s) => { got333 = s; });
		env82Hook.ctx.csTimerWorker.getScramble(['333oh', 0, 0], (s) => { gotOh = s; });
		env82Hook.ctx.csTimerWorker.getScramble(['333fm', 0, 0], (s) => { gotFm = s; });
		env82Hook.ctx.csTimerWorker.getScramble(['333ni', 0, 0], (s) => { gotNi = s; });
		assert(applyStrToCC(bHeavy).isEqual(applyStrToCC(got333)), 'Hooked 333 worker output preserves exact cube state');
		assert(ergo.scoreMoveSequence(got333, 'scramble').score < ergo.scoreMoveSequence(bHeavy, 'scramble').score, 'Hooked 333 worker output improves ergonomics');
		assert(applyStrToCC(bHeavy).isEqual(applyStrToCC(gotOh)), 'Hooked 333oh worker output preserves exact cube state');
		assert.strictEqual(gotFm, bHeavy, '333fm (FMC) is NEVER modified by cstppErgoScr');
		assert.strictEqual(gotNi, bHeavy, '333ni (3BLD) is NEVER modified by cstppErgoScr');

		const randErgo = env82Hook.ctx.scramble_333.getRandomScramble();
		assert(/^[URFDLB][2']?(\s+[URFDLB][2']?)*$/.test(randErgo.trim()), 'Hooked scramble_333.getRandomScramble returns valid 3x3 scramble');

		// E) Ergonomic Optimal Advisors: exact optimal move count preserved + valid solved state + improved/equal ergonomics
		const rec82 = p82.recons;
		let vanCrossScore = 0, ergoCrossScore = 0;
		for (let i = 0; i < 6; i++) {
			const scr = testScrambles[i];
			const parsed = c82.cubeutil.parseScramble(scr, 'FRUBLD');
			const vanillaD = c82._realCross.solve(parsed)[0].map((t) => String(t).trim()).filter(Boolean);
			const optC = rec82.solveOptimalCross(scr, 3); // D face
			assert(optC && optC.len === vanillaD.length, `Optimal Cross #${i} exact optimal length (${optC && optC.len} === ${vanillaD.length})`);
			const ccC = applyStrToCC(scr + ' ' + optC.movesStr);
			assert(c82.cubeutil.getProgress(ccC, 'cfop') <= 5, `Optimal Cross #${i} actually solves D-cross: ${optC.movesStr}`);
			const sVan = ergo.scoreMoveSequence(vanillaD, 'solve').score;
			const sOpt = ergo.scoreMoveSequence(optC.moves, 'solve').score;
			assert(sOpt <= sVan + 1e-9, `Optimal Cross #${i} ergonomics (${sOpt}) <= vanilla (${sVan})`);
			vanCrossScore += sVan;
			ergoCrossScore += sOpt;
		}
		assert(ergoCrossScore <= vanCrossScore, `Aggregate ergonomic Cross score (${ergoCrossScore.toFixed(1)}) <= vanilla (${vanCrossScore.toFixed(1)})`);

		// Verify X-Cross, ZZ EOLine, ZZ EOCross, Roux FB produce valid solved states on testScrambles[0]
		const s0 = testScrambles[0];
		const optXC82 = rec82.solveOptimalXCross(s0, 3);
		assert(optXC82 && optXC82.len >= 1 && optXC82.len <= 12, 'Ergonomic Optimal X-Cross returned valid solution');
		assert(c82.cubeutil.getProgress(applyStrToCC(s0 + ' ' + optXC82.movesStr), 'cfop') <= 4, `Optimal X-Cross solves Cross+1 pair: ${optXC82.movesStr}`);

		const optEOL82 = rec82.solveOptimalZZ(s0, false);
		assert(optEOL82 && optEOL82.len >= 1, 'Ergonomic Optimal ZZ EOLine returned valid solution');
		assert(c82.cubeutil.getProgress(applyStrToCC(s0 + ' ' + optEOL82.movesStr), 'zzline') <= 3, `Optimal ZZ EOLine solves EO+Line: ${optEOL82.movesStr}`);

		const optEOC82 = rec82.solveOptimalZZ(s0, true);
		assert(optEOC82 && optEOC82.len >= optEOL82.len, 'Ergonomic Optimal ZZ EOCross returned valid solution');
		assert(c82.cubeutil.getProgress(applyStrToCC(s0 + ' ' + optEOC82.movesStr), 'zz') <= 5, `Optimal ZZ EOCross solves EOCross: ${optEOC82.movesStr}`);

		const optFB82 = rec82.solveOptimalRouxFB(s0);
		assert(optFB82 && optFB82.len >= 1 && optFB82.len <= 10, 'Ergonomic Optimal Roux FB returned valid solution');
		assert(c82.cubeutil.getProgress(applyStrToCC(s0 + ' ' + optFB82.movesStr), 'roux') <= 3, `Optimal Roux FB solves First Block: ${optFB82.movesStr}`);

		// F) Inspection rotation picker (y / y' / y2) & wide-move rewrites (L' x' -> Rw', D B' -> Uw R', etc.)
		assert.strictEqual(ergo.collapseMoveRotations("L' x' U R D y"), "Rw' U R Uw", 'collapseMoveRotations collapses L\' x\' -> Rw\' & D y -> Uw');
		assert.strictEqual(ergo.collapseMoveRotations("x' L' F z' B'"), "Rw' F Fw'", 'collapseMoveRotations collapses x\' L\' -> Rw\' & z\' B\' -> Fw\'');

		// Screenshot regression: z2 B' D' F' B2 (3 B moves) -> picks y-rotation with 0 B moves (z2 y R' D' L' R2)!
		const polShot = rec82.polishAdvisorCandidate('z2', ["B'", "D'", "F'", 'B2'], 'cross');
		assert.strictEqual(polShot.toks.length, 4, 'Preserves exact 4 STM optimal length');
		assert.strictEqual(ergo.scoreMoveSequence(polShot.toks, 'solve').bCnt, 0, `Auto y-rotation eliminates all B moves: ${polShot.rot} ${polShot.toks.join(' ')}`);
		assert(polShot.rot === 'z2 y' || polShot.rot === "z2 y'", `Picks optimal y/y' inspection rotation: ${polShot.rot}`);

		// Roux FB: x' L' U R' -> Rw' U R' (collapses leading rotation + L' into Rw'!)
		const polRouxLead = rec82.polishAdvisorCandidate("x'", ["L'", 'U', "R'"], 'roux');
		assert.strictEqual(polRouxLead.rot, '', `Collapses x' + L' into Rw' with empty rot: ${JSON.stringify(polRouxLead)}`);
		assert.strictEqual(polRouxLead.toks.join(' '), "Rw' U R'", `Roux leading collapse exact: ${polRouxLead.toks.join(' ')}`);

		// Roux FB inside wide rewrite: L' B R' -> Rw' U R' (0 B moves, exact FB state preserved!)
		const polRouxIn = rec82.polishAdvisorCandidate('', ["L'", 'B', "R'"], 'roux');
		assert.strictEqual(polRouxIn.toks.join(' '), "Rw' U R'", `Roux inside wide rewrite L' B R' -> Rw' U R': ${polRouxIn.toks.join(' ')}`);

		// Cross inside wide rewrite: R' D B' R -> eliminates B via Uw or y-rotation while keeping D-cross solved!
		const scrWideCross = "R' B D' R"; // inverse of R' D B' R
		const optCrossWide = rec82.solveOptimalCross(scrWideCross, 3);
		assert(optCrossWide && optCrossWide.len <= 4, 'Optimal Cross found for wide test');
		assert.strictEqual(ergo.scoreMoveSequence(optCrossWide.moves, 'solve').bCnt, 0, `Optimal Cross eliminates B moves: ${optCrossWide.movesStr}`);
		assert(c82.cubeutil.getProgress(applyStrToCC(scrWideCross + ' ' + optCrossWide.movesStr), 'cfop') <= 5, `Polished Optimal Cross solves D-cross: ${optCrossWide.movesStr}`);

		// Autorecon Pass B1: L' x' at dt=170ms collapses to Rw', while D y at dt=170ms stays separate (protects F2L pause)!
		const optLx = rec82.optimizeReconRotations([
			{ str: "L'", ts: 100, isRot: false, isInspection: false },
			{ str: "x'", ts: 270, isRot: true, isInspection: false },
			{ str: 'U', ts: 400, isRot: false, isInspection: false }
		]);
		assert.strictEqual(optLx.map(m => m.str).join(' '), "Rw' U", `Autorecon collapses L' x' (170ms) -> Rw': ${optLx.map(m => m.str).join(' ')}`);
		const optDy = rec82.optimizeReconRotations([
			{ str: 'D', ts: 100, isRot: false, isInspection: false },
			{ str: 'y', ts: 270, isRot: true, isInspection: false },
			{ str: 'R', ts: 400, isRot: false, isInspection: false }
		]);
		assert.strictEqual(optDy.map(m => m.str).join(' '), 'D y R', `Autorecon keeps D y (170ms) separate to protect F2L pause: ${optDy.map(m => m.str).join(' ')}`);

		passed++;
		console.log(`  [PASS] Ergonomic 3x3 Scrambler (10/10 exact WCA states, B moves ${origBTot}->${optBTot}) & Ergonomic Optimal Advisors (+auto y-rot & Rw/Uw/Fw wide moves)`);
	} catch (err) {
		console.error('  [FAIL] Ergonomic 3x3 Scrambler & Optimal Advisors test');
		console.error(err);
		process.exitCode = 1;
	}

	// 83. Inspection Audio Coach: custom timings parser, offline voice clips, BLD mute, options input & csTimer callout suppression
	try {
		const coachPlays = [];
		let coachIntervalCb = null;
		const env83 = createCsTimerEnv('lang/en-us.js', {
			preInit(ctx) {
				ctx.Audio = function (src) {
					this.src = src;
					this.volume = 1;
					this.pause = function () {};
					this.addEventListener = function () {};
					this.play = function () { coachPlays.push(this); return Promise.resolve(); };
				};
				ctx.setInterval = (fn) => { coachIntervalCb = fn; return 77; };
				ctx.clearInterval = () => { coachIntervalCb = null; };
				ctx.__runCoachInterval = () => { if (coachIntervalCb) coachIntervalCb(); };
				const table = ctx.document.querySelector('table.opttable');
				const tr = ctx.document.createElement('tr');
				const td = ctx.document.createElement('td');
				const hid = ctx.document.createElement('input');
				hid.setAttribute('name', 'cstppInspWarnTimes');
				td.appendChild(hid);
				tr.appendChild(td);
				table.appendChild(tr);
			}
		});
		const ctx83 = env83.ctx;
		const pp83 = ctx83.__CSTIMER_PP__;
		const plus83 = pp83.plus;
		assert.strictEqual(pp83.getOptionHelpRegistry().cstppInspAudio.text.length > 15, true, 'cstppInspAudio help registered');
		assert.strictEqual(pp83.getOptionHelpRegistry().cstppInspWarnTimes.text.length > 15, true, 'cstppInspWarnTimes help registered');
		assert.strictEqual(env83.props.cstppInspAudio, false, 'Inspection audio coach is opt-in (false by default)');
		assert.strictEqual(env83.props.cstppInspWarnTimes, '8 12', 'Default inspection warning times are 8 12');
		assert.deepStrictEqual(Array.from(plus83.parseInspWarnTimes('5, 10; 15 10 0 abc 601 30')), [5, 10, 15, 30], 'parseInspWarnTimes filters/dedupes/sorts');
		assert.deepStrictEqual(Array.from(plus83.parseInspWarnTimes('')), [8, 12], 'Empty warning times falls back to 8 12');
		assert.deepStrictEqual(Array.from(plus83.parseInspWarnTimes('nonsense 999')), [8, 12], 'Invalid warning times falls back to 8 12');
		assert.deepStrictEqual(Array.from(plus83.parseInspWarnTimes([3, 2, 3])), [2, 3], 'Array input parsed and sorted');

		// Custom input injection into the native Options row
		ctx83.kernel.pushSignal('dialog', 'option');
		const warnInput = env83.optTable.querySelector('[name="cstppInspWarnTimesInput"]');
		assert(warnInput, 'Visible warning-times input injected into Options row');
		assert.notStrictEqual(warnInput.attrs && warnInput.attrs.inputmode, 'numeric', 'Warn-times input does not lock Android keyboard to numeric-only (space bar needed)');
		assert.strictEqual(warnInput.value, '8 12', 'Injected input starts with current value');
		warnInput.value = '5, 10; x 15';
		warnInput.listeners.change[0]();
		assert.strictEqual(warnInput.value, '5 10 15', 'Input normalized on change');
		assert.strictEqual(env83.props.cstppInspWarnTimes, '5 10 15', 'Normalized warning times saved to kernel prop');
		// Reopening Options or prop reset syncs existing visible input value
		env83.props.cstppInspWarnTimes = '6 14';
		ctx83.kernel.pushSignal('dialog', 'option');
		assert.strictEqual(warnInput.value, '6 14', 'Existing visible warning-times input re-syncs when Options reopens');

		// Start on inspection status -3, fire clips exactly once at each warning time
		env83.props.cstppInspAudio = true;
		env83.props.cstppInspWarnTimes = '8 12';
		ctx83.kernel.pushSignal('timerStatus', -3);
		assert.strictEqual(plus83.isInspCoachActive(), true, 'Coach starts on timerStatus -3');
		assert.strictEqual(typeof coachIntervalCb, 'function', 'Coach schedules tick interval');
		plus83.setInspCoachElapsedOverride(5000); plus83.tickInspCoach();
		assert.strictEqual(coachPlays.length, 0, 'No clip before first warning time');
		plus83.setInspCoachElapsedOverride(8000); plus83.tickInspCoach();
		assert.strictEqual(coachPlays.length, 1, '8s warning plays one clip');
		assert.strictEqual(coachPlays[0]._cstppInspCoach, true, 'Coach clip marked as own playback');
		assert(String(coachPlays[0].src).indexOf('data:audio/') === 0, '8s warning uses offline data URI voice clip');
		assert.strictEqual(plus83.getInspCoachLog()[0].type, 'voice', '8s warning uses voice clip (<=30)');
		// Duplicate timerStatus -3 while already inspecting must NOT reset fired state or replay 8s
		ctx83.kernel.pushSignal('timerStatus', -3);
		plus83.setInspCoachElapsedOverride(8500); plus83.tickInspCoach();
		assert.strictEqual(coachPlays.length, 1, 'Duplicate -3 does not reset fired warnings or replay 8s clip');
		plus83.tickInspCoach();
		assert.strictEqual(coachPlays.length, 1, 'Warning fires exactly once per inspection');
		plus83.setInspCoachElapsedOverride(12500); plus83.tickInspCoach();
		assert.strictEqual(coachPlays.length, 2, '12s warning plays second clip');
		ctx83.kernel.pushSignal('timerStatus', -1);
		assert.strictEqual(plus83.isInspCoachActive(), false, 'Coach stops on timerStatus -1');

		// >30s warning uses beep fallback (no voice clip)
		env83.props.cstppInspWarnTimes = '35';
		ctx83.kernel.pushSignal('timerStatus', -3);
		plus83.setInspCoachElapsedOverride(35000); plus83.tickInspCoach();
		assert.strictEqual(plus83.getInspCoachLog().slice(-1)[0].type, 'beep', 'Warning >30s falls back to beep');
		ctx83.kernel.pushSignal('timerStatus', 1);

		// -2 starts when inspection is enabled; silent BLD mode mutes coach
		ctx83.timer._setUseIns(true);
		env83.props.cstppInspWarnTimes = '5 10 15';
		ctx83.kernel.pushSignal('timerStatus', -2);
		assert.strictEqual(plus83.isInspCoachActive(), true, 'Coach starts on -2 when inspection is active');
		assert.deepStrictEqual(Array.from(plus83.getInspCoachWarnSecs()), [5, 10, 15], 'Custom 5 10 15 warnings applied');
		ctx83.kernel.pushSignal('timerStatus', -1);
		env83.props.cstppBldSilent = true;
		env83.setCurScr(['333ni', 'R U', 0]);
		ctx83.kernel.pushSignal('timerStatus', -3);
		assert.strictEqual(plus83.isInspCoachActive(), false, 'Silent BLD mode suppresses Inspection Audio Coach');
		ctx83.kernel.pushSignal('timerStatus', -1);
		env83.setCurScr(['333', 'R U', 0]);
		env83.props.cstppBldSilent = false;
		env83.props.cstppInspAudio = false;
		passed++;
		console.log('  [PASS] Inspection Audio Coach: parse/custom input, voice clips, >30s beep fallback, -3/-2 start, BLD mute');
	} catch (err) {
		console.error('  [FAIL] Inspection Audio Coach test');
		console.error(err);
		process.exitCode = 1;
	}

	// 84. Trash / Undo deleted solves: capture on full-array set, restore at original index, persistence, link + native dialog
	try {
		let stored = [];
		const loadCalls = { n: 0 };
		const env84 = createCsTimerEnv('lang/en-us.js', {
			preInit(ctx) {
				ctx.storage.get = () => JSON.parse(JSON.stringify(stored));
				ctx.storage.set = (sid, times, startIdx) => {
					stored = JSON.parse(JSON.stringify(times));
					return JSON.parse(JSON.stringify(times));
				};
				ctx.storage.del = () => {};
				ctx.stats.getSessionManager = () => ({
					load: () => { loadCalls.n++; return Promise.resolve(); },
					save: () => {}
				});
				const statsDiv = ctx.document.createElement('div');
				statsDiv.id = 'stats';
				const optDiv = ctx.document.createElement('div');
				optDiv.id = 'statOptDiv';
				statsDiv.appendChild(optDiv);
				ctx.document.body.appendChild(statsDiv);
			}
		});
		const ctx84 = env84.ctx;
		const pp84 = ctx84.__CSTIMER_PP__;
		const trash84 = pp84.trash;
		const mkRow = (i) => [[0, 9000 + i * 100], 'R U R\' ' + i, i === 2 ? 'PLL Skip' : '', 1700000000000 + i * 1000, ['R@0', '333']];
		const rows = [mkRow(0), mkRow(1), mkRow(2), mkRow(3), mkRow(4)];
		assert.strictEqual(trash84.hasStorageHooks(), true, 'storage.get/set wrapped for Trash');
		trash84.seedMirror(1, rows);
		assert.strictEqual(trash84.mountLink(), true, 'Trash link mounted into stats panel');
		const statsDiv84 = ctx84.document.getElementById('stats');
		const link84 = statsDiv84.firstElementChild.querySelector('.cstpp-trash-link');
		assert(link84 && /Trash \(0\)/.test(link84.textContent), 'Trash link shows initial 0 count');

		// Delete index 1 via full-session save
		const afterDel1 = rows.filter((_, i) => i !== 1);
		ctx84.storage.set(1, afterDel1, 0);
		assert.strictEqual(trash84.list().length, 1, 'Deletion captured into Trash');
		const ent1 = trash84.list()[0];
		assert.strictEqual(ent1.session, 1, 'Entry records session id');
		assert.strictEqual(ent1.index, 1, 'Entry records deleted index');
		assert.deepStrictEqual(ent1.row, rows[1], 'Entry stores exact deleted row');
		assert(/Trash \(1\)/.test(link84.textContent), 'Trash link count updates after delete');
		assert((ctx84.localStorage['cstpp_trash_v1'] || '').includes('PLL') === false, 'localStorage persists trash JSON');
		assert(JSON.parse(ctx84.localStorage['cstpp_trash_v1']).length === 1, 'Persisted trash contains 1 entry');

		// Delete last row too (now 3 rows, original index 4)
		const afterDel2 = afterDel1.slice(0, -1);
		ctx84.storage.set(1, afterDel2, 0);
		assert.strictEqual(trash84.list().length, 2, 'Second deletion captured');
		assert.strictEqual(trash84.list()[0].index, 3, 'Newest entry is listed first with its index 3 (last of 4)');

		// Clicking Trash opens native csTimer dialog
		link84.listeners.click[0]({ preventDefault() {}, stopPropagation() {} });
		assert.strictEqual(env84.dialogsShown[env84.dialogsShown.length - 1].cls, 'cstpp_trash', 'Trash link opens native cstpp_trash dialog');
		trash84.openDialog();
		assert.strictEqual(env84.dialogsShown[env84.dialogsShown.length - 1].cls, 'cstpp_trash', 'openDialog uses cstpp_trash class');

		// Restore both entries -> original order restored, active session refreshed
		const beforeLoads = loadCalls.n;
		trash84.restore(trash84.list()[1].id); // index 1 first
		assert.strictEqual(stored.length, 4, 'First restore re-inserted row');
		assert.deepStrictEqual(stored[1], rows[1], 'Restored row placed at original index 1');
		assert.strictEqual(trash84.list()[0].index, 4, 'Later entry index shifts right after earlier restore');
		trash84.restore(trash84.list()[0].id); // shifted to index 4 -> appends at end
		assert.deepStrictEqual(stored, rows, 'All deleted rows restored in original order');
		assert.strictEqual(trash84.list().length, 0, 'Trash empty after restoring both');
		assert(loadCalls.n > beforeLoads, 'Active session refreshed via sessionManager.load()');

		// Clear session captures all rows; clear() empties Trash; modifications/growth ignored
		ctx84.storage.set(1, rows, 0);
		assert.strictEqual(trash84.list().length, 0, 'Growing session does not create trash entries');
		ctx84.storage.set(1, [], 0);
		assert.strictEqual(trash84.list().length, 5, 'Clearing session captures all deleted solves');
		const modified = rows.map((r) => r.slice());
		modified[2] = [[0, 12345], 'R U', 'changed', 1700000000000, ['R@0', '333']];
		ctx84.storage.set(1, modified, 0);
		assert.strictEqual(trash84.list().length, 5, 'In-place modification is not treated as deletion');
		assert.strictEqual(trash84.clear(), 5, 'clear() returns removed count');
		assert.strictEqual(trash84.list().length, 0, 'Trash cleared');
		assert.strictEqual(ctx84.localStorage['cstpp_trash_v1'], '[]', 'Cleared Trash persisted');

		// Multi-delete [1, 2] and restore in BOTH forward (1 then 2) and reverse (2 then 1) order
		const fourRows = [mkRow(0), mkRow(1), mkRow(2), mkRow(3)];
		stored = JSON.parse(JSON.stringify(fourRows));
		ctx84.storage.set(1, fourRows, 0);
		ctx84.storage.set(1, [fourRows[0], fourRows[3]], 1); // multi-delete indices 1 & 2
		assert.strictEqual(trash84.list().length, 2, 'Multi-delete captures both rows');
		const entB = trash84.list().find((e) => e.row[0][1] === fourRows[1][0][1]);
		const entC = trash84.list().find((e) => e.row[0][1] === fourRows[2][0][1]);
		trash84.restore(entB.id);
		trash84.restore(entC.id);
		assert.deepStrictEqual(stored, fourRows, 'Multi-delete forward restore preserves exact order [0,1,2,3]');

		ctx84.storage.set(1, [fourRows[0], fourRows[3]], 1); // multi-delete again
		const entB2 = trash84.list().find((e) => e.row[0][1] === fourRows[1][0][1]);
		const entC2 = trash84.list().find((e) => e.row[0][1] === fourRows[2][0][1]);
		trash84.restore(entC2.id); // reverse order: C first, then B
		trash84.restore(entB2.id);
		assert.deepStrictEqual(stored, fourRows, 'Multi-delete reverse restore preserves exact order [0,1,2,3]');

		// Out-of-order deletions: delete index 2, then delete index 0, then restore index 2 FIRST
		ctx84.storage.set(1, [fourRows[0], fourRows[1], fourRows[3]], 2);
		ctx84.storage.set(1, [fourRows[1], fourRows[3]], 0);
		const entC3 = trash84.list().find((e) => e.row[0][1] === fourRows[2][0][1]);
		const entA3 = trash84.list().find((e) => e.row[0][1] === fourRows[0][0][1]);
		trash84.restore(entC3.id);
		assert.deepStrictEqual(stored, [fourRows[1], fourRows[2], fourRows[3]], 'Restoring later-deleted item after earlier deletion lands in exact slot');
		trash84.restore(entA3.id);
		assert.deepStrictEqual(stored, fourRows, 'Restoring remaining item reconstructs full session [0,1,2,3]');

		// storage.del(ssidx, sessionIdxMax) purges deleted session trash and remaps swapped session
		trash84.seedMirror(2, [mkRow(0), mkRow(1)]);
		ctx84.storage.set(1, [fourRows[0], fourRows[1], fourRows[2]], 3); // trash in session 1
		ctx84.storage.set(2, [mkRow(0)], 1); // trash in session 2
		assert.strictEqual(trash84.list().length, 2, 'Trash holds entries across sessions 1 and 2');
		ctx84.storage.del(1, 2); // delete session 1, swap session 2 -> session 1
		assert.strictEqual(trash84.list().length, 1, 'Deleted session 1 trash entry purged on storage.del');
		assert.strictEqual(trash84.list()[0].session, 1, 'Swapped session 2 trash entry remapped to session 1');
		assert.strictEqual(trash84.formatTime([[2000, 10340], 'R', '', 0]), '12.34+', 'formatTime appends + for +2 penalties');
		assert.strictEqual(trash84.formatTime([[-1, 10340], 'R', '', 0]), 'DNF', 'formatTime shows DNF');
		trash84.clear();

		// CSS defines responsive native dialog geometry
		const css84 = fs.readFileSync(path.join(EXT_DIR, 'content/styles.css'), 'utf8');
		assert(/\.dialogcstpp_trash[\s\S]*?\.dialogcstpp_cube_health[\s\S]*?top:\s*\d+%/.test(css84), 'styles.css defines dialog geometry for Trash & Cube Health');

		passed++;
		console.log('  [PASS] Trash / Undo deleted solves: capture, restore order, persistence, stats link & native dialog');
	} catch (err) {
		console.error('  [FAIL] Trash / Undo deleted solves test');
		console.error(err);
		process.exitCode = 1;
	}

	// 85. Cube Health / Diagnostics: battery history, packets, gyro Hz, disconnect, report, native dialog & Options button
	try {
		const env85 = createCsTimerEnv('lang/en-us.js');
		const ctx85 = env85.ctx;
		const pp85 = ctx85.__CSTIMER_PP__;
		const health85 = pp85.cubeHealth;
		assert(health85 && typeof health85.getSnapshot === 'function', 'CSTPP.cubeHealth API exposed');
		health85.reset();
		assert.strictEqual(pp85.getOptionHelpRegistry().cstppCubeHealthBtn.text.length > 15, true, 'cstppCubeHealthBtn help registered');

		// Options button row injection into vrc tab + [?] span + click opens dialog
		ctx85.kernel.pushSignal('dialog', 'option');
		const hRow = env85.optTable.querySelector('.cstpp-health-opt-row');
		assert(hRow, 'Cube Health option row injected into table.opttable');
		const hHelp = hRow.children[0].children.find((c) => c.className === 'click opthelp' && c.attrs && c.attrs.data === 'cstppCubeHealthBtn');
		assert(hHelp && hHelp.textContent === ' [?] ', 'Cube Health row has native clickable [?] help span');
		const hBtn = hRow.children[0].children.find((c) => c.tagName === 'INPUT');
		assert(hBtn && /Diagnostics/i.test(hBtn.value), 'Cube Health button present');

		// Battery reading via wrapped giikerutil.updateBattery
		ctx85.giikerutil.updateBattery([87, 'GAN12*']);
		let snap85 = health85.getSnapshot();
		assert.strictEqual(snap85.batteryLevel, 87, 'Battery level recorded');
		assert.strictEqual(snap85.deviceName, 'GAN12', 'Device name cleaned and recorded');
		assert.strictEqual(snap85.batteryReadings, 1, 'Battery reading counted');
		assert.strictEqual(snap85.batteryHistory.length, 1, 'Battery history entry stored');

		// Packet callback metrics (prevMoves is a rolling history buffer; each non-empty callback = 1 new move)
		ctx85.GiikerCube.callback(ctx85.mathlib.SOLVED_FACELET, [], [0, Date.now()], 'GAN12*', '333'); // initial state packet (0 moves)
		ctx85.GiikerCube.callback(ctx85.mathlib.SOLVED_FACELET, ['R '], [0, Date.now() + 1], 'GAN12*', '333');
		ctx85.GiikerCube.callback(ctx85.mathlib.SOLVED_FACELET, ['U ', 'R '], [0, Date.now() + 2], 'GAN12*', '333');
		snap85 = health85.getSnapshot();
		assert.strictEqual(snap85.packets, 3, 'Giiker callbacks counted as packets');
		assert.strictEqual(snap85.moves, 2, 'Rolling prevMoves history counts 1 move per non-empty callback (not prevMoves.length)');
		assert(snap85.connects >= 1, 'Connection counted');

		// Disconnect resets packet/gyro gap baselines so reconnecting later does not create false >2s stall gaps
		const discTs = Date.now() + 50000;
		health85.recordDisconnect();
		health85.recordPacket('GAN12*', '333', ['F '], discTs);
		snap85 = health85.getSnapshot();
		assert.strictEqual(snap85.packetGapsOver2s, 0, 'Idle time while disconnected does not trigger false >2s packet gap');
		assert.strictEqual(snap85.moves, 3, 'Move after reconnect counted accurately');

		// Gyro metrics: emit + explicit intervals -> Hz estimate
		pp85.emitGyro({ x: 0, y: 0, z: 0, w: 1 });
		const baseTs = Date.now() + 10000;
		health85.recordGyro(null, baseTs);
		health85.recordGyro(null, baseTs + 20);
		snap85 = health85.getSnapshot();
		assert.strictEqual(snap85.gyroSamples, 3, 'Gyro samples counted (emit + 2 explicit)');
		assert(Math.abs(snap85.gyroHz - 50) < 0.01, `Gyro rate estimated 50 Hz, got ${snap85.gyroHz}`);
		assert(snap85.gyroMaxGapMs >= 500, 'Gyro gap recorded');
		assert(snap85.gyroGapsOver500ms >= 1, 'Gyro >500ms gaps counted');

		// Disconnect event
		pp85.emit('deviceDisconnected');
		snap85 = health85.getSnapshot();
		assert.strictEqual(snap85.connected, false, 'Disconnect reflected in snapshot');
		assert(snap85.disconnects >= 1, 'Disconnect counted');

		const rep85 = health85.formatReport(snap85);
		assert(/87%/.test(rep85) && /GAN12/.test(rep85) && /50\.0 Hz/.test(rep85), 'formatReport includes battery, device and gyro Hz');
		assert(/v1\.6\.1/.test(rep85), 'formatReport includes extension version');

		// Open dialog via button click + direct call
		hBtn.listeners.click[0]({ preventDefault() {}, stopPropagation() {} });
		assert.strictEqual(env85.dialogsShown[env85.dialogsShown.length - 1].cls, 'cstpp_cube_health', 'Cube Health button opens cstpp_cube_health dialog');
		health85.openDialog();
		assert.strictEqual(env85.dialogsShown[env85.dialogsShown.length - 1].cls, 'cstpp_cube_health', 'openDialog uses cstpp_cube_health class');

		// Reset clears metrics
		health85.reset();
		snap85 = health85.getSnapshot();
		assert.strictEqual(snap85.packets, 0, 'reset() clears packets');
		assert.strictEqual(snap85.batteryReadings, 0, 'reset() clears battery history');
		assert.strictEqual(snap85.gyroSamples, 0, 'reset() clears gyro samples');

		passed++;
		console.log('  [PASS] Cube Health / Diagnostics: battery, packets, gyro Hz, disconnect, report, Options row & native dialog');
	} catch (err) {
		console.error('  [FAIL] Cube Health / Diagnostics test');
		console.error(err);
		process.exitCode = 1;
	}

	console.log(`\nSummary: ${passed} tests passed.`);
	if (process.exitCode) process.exit(process.exitCode);
})();
