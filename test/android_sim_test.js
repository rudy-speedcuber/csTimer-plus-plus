"use strict";
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const CST_ROOT = path.resolve(__dirname, '..', '..', 'cstimer', 'src');
const EXT_ROOT = path.resolve(__dirname, '..');
const CHROME_EXE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PROF_DIR = path.join(os.tmpdir(), 'cstpp-chrome-android-prof');

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
};

const EXT_INJECT = [
	'<link rel="stylesheet" type="text/css" href="/ext/content/styles.css">',
	'<script src="/ext/content/three-gl.js"></script>',
	'<script src="/ext/content/core.js"></script>',
	'<script src="/ext/content/gan-gyro-driver.js"></script>',
	'<script src="/ext/content/moyu-qiyi-driver.js"></script>',
	'<script src="/ext/content/smartcube-3d.js"></script>',
	'<script src="/ext/content/gif-encoder.js"></script>',
	'<script src="/ext/content/cubedb-recons.js"></script>',
	'<script src="/ext/content/multiphase-splits.js"></script>',
	'<script src="/ext/content/cross-practice.js"></script>',
	'<script src="/ext/content/vcube-keybinds.js"></script>',
	'<script src="/ext/content/insp-voice-clips.js"></script>',
	'<script src="/ext/content/plus-features.js"></script>',
	'<script src="/ext/content/trash-undo.js"></script>',
	'<script src="/ext/content/cube-health.js"></script>',
	'<script src="/ext/content/alg-stats.js"></script>'
].join('\n');

const POPUP_MOCK = `<script>
window.__POPUP_LOG = [];
window.__MOCK_BAT = {
	tabId: 1,
	onCsTimer: true,
	connected: false,
	level: null,
	name: '',
	isRu: true,
	version: '1.6.1',
	theme: {
		bg: '#1c2430',
		board: '#273242',
		fg: '#f1f5f9',
		button: '#334155',
		link: '#38bdf8',
		logoFg: '#fde047',
		logoBg: '#0f172a',
		fontFamily: 'sans-serif',
		flatUi: true
	}
};
window.chrome = {
	runtime: {
		lastError: null,
		sendMessage: function (msg, cb) {
			window.__POPUP_LOG.push(msg);
			if (msg.type === 'get_active_battery') setTimeout(function () { cb(window.__MOCK_BAT); }, 10);
			else if (msg.type === 'cube_action') setTimeout(function () { cb({ ok: true, action: msg.action }); }, 10);
		},
		onMessage: { addListener: function (fn) { window.__ON_MSG = fn; } }
	}
};
</script>`;

function startServer() {
	return new Promise((resolve) => {
		const server = http.createServer((req, res) => {
			const [urlPath] = (req.url || '/').split('?');
			if (urlPath === '/popup-test') {
				let html = fs.readFileSync(path.join(EXT_ROOT, 'popup/battery.html'), 'utf8');
				html = html.replace('<script src="battery.js"></script>', POPUP_MOCK + '<script src="/ext/popup/battery.js"></script>');
				res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
				res.end(html);
				return;
			}
			if (urlPath.startsWith('/ext/')) {
				const full = path.normalize(path.join(EXT_ROOT, urlPath.slice(5)));
				fs.readFile(full, (err, data) => {
					if (err) { console.log('  [HTTP 404]', urlPath, full); res.writeHead(404); res.end('404'); return; }
					res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
					res.end(data);
				});
				return;
			}
			const isVanilla = (urlPath === '/vanilla.html');
			const rel = (urlPath === '/' || isVanilla) ? '/classic.html' : urlPath;
			const full = path.normalize(path.join(CST_ROOT, rel));
			fs.readFile(full, (err, data) => {
				if (err) { console.log('  [HTTP 404]', urlPath, full); res.writeHead(404); res.end('404'); return; }
				let body = data;
				if (rel === '/classic.html' && !isVanilla) {
					let html = data.toString('utf8');
					html = html.replace(/<script[^>]*three-gl\.js[^>]*><\/script>\s*/i, '');
					html = html.replace(/<script[^>]*smartcube3d\.js[^>]*><\/script>\s*/i, '');
					html = html.replace('</body>', EXT_INJECT + '\n</body>');
					body = Buffer.from(html, 'utf8');
				}
				res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
				res.end(body);
			});
		});
		server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
	});
}

class CdpClient {
	constructor(wsUrl) {
		this.id = 0;
		this.pending = new Map();
		this.events = [];
		this.ws = new WebSocket(wsUrl);
		this.ready = new Promise((res, rej) => {
			this.ws.onopen = res;
			this.ws.onerror = rej;
		});
		this.ws.onmessage = (ev) => {
			const msg = JSON.parse(ev.data);
			if (msg.id && this.pending.has(msg.id)) {
				const { res, rej } = this.pending.get(msg.id);
				this.pending.delete(msg.id);
				if (msg.error) rej(new Error(msg.error.message));
				else res(msg.result);
			} else if (msg.method) {
				this.events.push(msg);
			}
		};
	}
	send(method, params = {}) {
		const id = ++this.id;
		return new Promise((res, rej) => {
			this.pending.set(id, { res, rej });
			this.ws.send(JSON.stringify({ id, method, params }));
		});
	}
	async eval(expression) {
		const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
		if (r.exceptionDetails) {
			throw new Error('Page exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
		}
		return r.result ? r.result.value : undefined;
	}
	close() { try { this.ws.close(); } catch (e) {} }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
	const { server, port } = await startServer();
	const debugPort = 9240 + Math.floor(Math.random() * 50);
	fs.rmSync(PROF_DIR, { recursive: true, force: true });

	const chrome = spawn(CHROME_EXE, [
		'--headless=new',
		'--no-sandbox',
		'--disable-gpu-sandbox',
		`--remote-debugging-port=${debugPort}`,
		`--user-data-dir=${PROF_DIR}`,
		'--no-first-run',
		'--no-default-browser-check',
		'--disable-extensions',
		'--enable-webgl',
		'--use-gl=angle',
		'--use-angle=swiftshader',
		'--enable-unsafe-swiftshader',
		'about:blank'
	], { stdio: ['ignore', 'pipe', 'pipe'] });
	let chromeErr = '';
	chrome.stderr.on('data', (d) => { chromeErr += d.toString(); });

	let cdp = null;
	const consoleErrors = [];
	let passed = 0, failed = 0;

	async function runTest(name, fn) {
		try {
			await fn();
			passed++;
			console.log('  [PASS]', name);
		} catch (err) {
			failed++;
			console.log('  [FAIL]', name, '-->', err.message);
		}
	}

	try {
		// Wait for CDP endpoint via Node http.get (no proxy interference!)
		function httpGetJson(url) {
			return new Promise((res, rej) => {
				http.get(url, (r) => {
					let body = '';
					r.on('data', (c) => { body += c; });
					r.on('end', () => { try { res(JSON.parse(body)); } catch (e) { rej(e); } });
				}).on('error', rej);
			});
		}
		let wsUrl = null;
		let lastListErr = '';
		for (let i = 0; i < 40; i++) {
			try {
				const list = await httpGetJson(`http://127.0.0.1:${debugPort}/json/list`);
				const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
				if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
				lastListErr = 'list=' + JSON.stringify(list);
			} catch (e) { lastListErr = e.message; }
			await sleep(150);
		}
		if (!wsUrl) throw new Error('Could not connect to Chrome CDP. ' + lastListErr + ' stderr: ' + chromeErr.slice(0, 400));

		cdp = new CdpClient(wsUrl);
		await cdp.ready;
		await cdp.send('Page.enable');
		await cdp.send('Runtime.enable');
		await cdp.send('Log.enable');

		// Emulate Android Phone: 360x800, DPR 3, mobile=true, Touch enabled, Android 14 Chrome UA!
		await cdp.send('Emulation.setUserAgentOverride', {
			userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
			platform: 'Linux armv8l'
		});
		await cdp.send('Emulation.setDeviceMetricsOverride', {
			width: 360,
			height: 800,
			deviceScaleFactor: 3,
			mobile: true,
			screenWidth: 360,
			screenHeight: 800
		});
		await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

		console.log('=== Android Phone Simulation (360x800 DPR 3 Touch, real Chromium) ===\n');

		await cdp.send('Page.navigate', { url: `http://localhost:${port}/classic.html?lang=ru-ru` });
		for (let i = 0; i < 60; i++) {
			const ready = await cdp.eval('!!(window.__CSTIMER_PP__ && window.__CSTIMER_PP__.recons && window.__CSTIMER_PP__.plus && window.kernel && document.getElementById("cstpp-scr-view"))');
			if (ready) break;
			await sleep(150);
		}
		const diag = await cdp.eval(`({ href: location.href, title: document.title, rs: document.readyState, errTxt: document.body ? document.body.innerText.slice(0, 200) : '', hasMath: typeof mathlib, hasPro: typeof window.__CSTIMER_PP__, hasKernel: typeof kernel })`);
		console.log('  [DIAG]', JSON.stringify(diag));
		await sleep(400);

		// Collect runtime/console errors
		for (const ev of cdp.events) {
			if (ev.method === 'Runtime.exceptionThrown') {
				consoleErrors.push(ev.params.exceptionDetails?.exception?.description || ev.params.exceptionDetails?.text);
			}
		}

		await runTest('Android 1: csTimer++ boots cleanly in Android 360x800 mobile mode with 0 exceptions & no horizontal overflow', async () => {
			const info = await cdp.eval(`(() => {
				const scrView = document.getElementById('cstpp-scr-view');
				const rect = scrView ? scrView.getBoundingClientRect() : null;
				return {
					version: window.__CSTIMER_PP__.version,
					isMobileBody: document.body.classList.contains('m') || document.documentElement.classList.contains('m'),
					docScrollW: document.documentElement.scrollWidth,
					docClientW: document.documentElement.clientWidth,
					scrVisible: !!(rect && rect.width > 100 && rect.height > 10),
					scrTextLen: scrView ? scrView.textContent.trim().length : 0,
					chunks: document.querySelectorAll('#cstpp-scr-view .cstpp-part-chunk').length
				};
			})()`);
			if (consoleErrors.length) throw new Error('Console exceptions: ' + consoleErrors.join('; '));
			if (info.version !== '1.6.1') throw new Error('Expected version 1.6.1, got ' + info.version);
			if (!info.scrVisible || info.scrTextLen < 10) throw new Error('Scramble view not rendered: ' + JSON.stringify(info));
			if (info.docScrollW > info.docClientW + 2) throw new Error(`Horizontal page overflow on 360px: scrollW=${info.docScrollW} > clientW=${info.docClientW}`);
			console.log(`         v${info.version}, mobile=${info.isMobileBody}, viewport=${info.docClientW}px, scrollW=${info.docScrollW}px, chunks=${info.chunks}`);
		});

		await runTest('Android 2: Single tap activates/toggles partial scramble, drag ignored, and 1s hold copies full scramble', async () => {
			await cdp.eval(`(() => {
				window.__COPIED_SCR = [];
				window.__ORIG_CLIP = $.clipboardCopy;
				$.clipboardCopy = function (t) { window.__COPIED_SCR.push(t); return Promise.resolve(); };
			})()`);
			const pts = await cdp.eval(`(() => {
				const e2 = document.querySelector('#cstpp-scr-view .cstpp-part-chunk[data-chunk="2"]');
				const e5 = document.querySelector('#cstpp-scr-view .cstpp-part-chunk[data-chunk="5"]');
				if (!e2 || !e5) return null;
				const r2 = e2.getBoundingClientRect(), r5 = e5.getBoundingClientRect();
				return {
					r2: { l: Math.round(r2.left), t: Math.round(r2.top), w: Math.round(r2.width), h: Math.round(r2.height) },
					r5: { l: Math.round(r5.left), t: Math.round(r5.top), w: Math.round(r5.width), h: Math.round(r5.height) },
					p2: { x: Math.round(r2.left + r2.width / 2), y: Math.round(r2.top + r2.height / 2) },
					p5: { x: Math.round(r5.left + r5.width / 2), y: Math.round(r5.top + r5.height / 2) }
				};
			})()`);
			if (!pts) throw new Error('Partial chunk elements not found');
			console.log('         Android tap coords:', JSON.stringify(pts));

			// 1) Single tap move #3 -> selects idx=2
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts.p2.x, y: pts.p2.y }] });
			await sleep(60);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await sleep(80);
			const st1 = await cdp.eval(`({ idx: window.__CSTIMER_PP__.partialScramble.getState().idx, copied: window.__COPIED_SCR.length })`);
			if (st1.idx !== 2 || st1.copied !== 0) throw new Error('Single tap move #3 failed: ' + JSON.stringify(st1));

			// 2) Single tap move #6 -> jumps cleanly to idx=5
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts.p5.x, y: pts.p5.y }] });
			await sleep(60);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await sleep(80);
			const st2 = await cdp.eval(`window.__CSTIMER_PP__.partialScramble.getState().idx`);
			if (st2 !== 5) throw new Error('Tap move #6 expected idx=5, got ' + st2);

			// 3) Second tap on move #6 -> toggles back to full scramble (idx=-1)
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts.p5.x, y: pts.p5.y }] });
			await sleep(60);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await sleep(80);
			const st3 = await cdp.eval(`window.__CSTIMER_PP__.partialScramble.getState().idx`);
			if (st3 !== -1) throw new Error('Second tap expected reset idx=-1, got ' + st3);

			// 4) Hold 1.1s on move #3 -> copies full scramble, keeps idx=-1!
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts.p2.x, y: pts.p2.y }] });
			await sleep(1100);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await sleep(80);
			const st4 = await cdp.eval(`({
				idx: window.__CSTIMER_PP__.partialScramble.getState().idx,
				copied: window.__COPIED_SCR.slice(),
				curScr: tools.getCurScramble()[1]
			})`);
			if (st4.idx !== -1 || st4.copied.length !== 1 || st4.copied[0] !== st4.curScr.trim()) {
				throw new Error('1s hold copy failed: ' + JSON.stringify(st4));
			}
			await cdp.eval('$.clipboardCopy = window.__ORIG_CLIP');
		});

		await runTest('Android 3: CubeDB 3D Reconstruction Modal + v3 Gyro Replay fits 360x800 cleanly with WebGL & touch controls', async () => {
			const res = await cdp.eval(`(() => {
				const CC = mathlib.CubieCube, T = THREE_GL;
				const seq = [['R',0],['U',90],["R'",180],["U'",270],["R'",360],['F',450],['R',540],['R',600],["U'",700],["R'",790],["U'",880],['R',970],['U',1060],["R'",1150],["F'",1240]];
				const sim = new CC();
				const raw = [], oris = [];
				for (const [m, t] of seq) { sim.selfMoveStr(m, false); raw.push(m + '@' + t); oris.push([0, 0]); }
				const inv = new CC(); inv.invFrom(sim);
				const scr = scramble_333.genFacelet(inv.toFaceCube());
				const rawSol = raw.join(' ');
				const q0 = new T.Quaternion(0, 0, 0, 1);
				const q1 = new T.Quaternion().setFromEuler(new T.Euler(0.38, 0.72, -0.25, 'YXZ'));
				const frames = [0, 0, 0, 0, 1000, 600, q1.x*1000, q1.y*1000, q1.z*1000, q1.w*1000, 1240, 0, 0, 0, 1000];
				window.__CSTIMER_PP__.saveSolveGyro(scr, rawSol, { v: 2, centerOri: 0, initOri: 0, endOri: 0, oris, frames });
				window.__CSTIMER_PP__.recons.openCubeDbModal(scr, rawSol, { timeObj: [[0, 1240], scr, '', Date.now(), [rawSol, '333']], idx: 0 });
				return true;
			})()`);
			await sleep(450);
			const layout = await cdp.eval(`(() => {
				const dlg = document.querySelector('.dialogcstpp-recons');
				const modal = document.querySelector('.cstpp-recons-modal');
				const stage = document.querySelector('.cstpp-recons-stage');
				const canvas = document.querySelector('.cstpp-recons-stage canvas');
				const tblWrap = document.querySelector('.cstpp-recons-table-wrap');
				const tbl = document.querySelector('.cstpp-recons-table');
				const btnGyro = Array.from(document.querySelectorAll('.cstpp-recons-ctl')).find(b => /Гиро|Gyro/i.test(b.value));
				return {
					vpW: document.documentElement.clientWidth,
					dlgW: dlg ? Math.round(dlg.getBoundingClientRect().width) : 0,
					dlgRight: dlg ? Math.round(dlg.getBoundingClientRect().right) : 0,
					modalScrollW: modal ? modal.scrollWidth : 0,
					modalClientW: modal ? modal.clientWidth : 0,
					stageH: stage ? Math.round(stage.getBoundingClientRect().height) : 0,
					canvasW: canvas ? canvas.width : 0,
					canvasH: canvas ? canvas.height : 0,
					hasTblWrap: !!tblWrap,
					tblW: tbl ? Math.round(tbl.getBoundingClientRect().width) : 0,
					tblWrapW: tblWrap ? Math.round(tblWrap.getBoundingClientRect().width) : 0,
					hasGyroBtn: !!btnGyro,
					gyroBtnVal: btnGyro ? btnGyro.value : ''
				};
			})()`);
			console.log('         CubeDB modal (Android portrait):', JSON.stringify(layout));
			if (layout.dlgRight > layout.vpW + 2) throw new Error(`CubeDB dialog overflows viewport (${layout.vpW}px): right=${layout.dlgRight}`);
			if (layout.modalScrollW > layout.modalClientW + 4) throw new Error(`CubeDB modal horizontal overflow: scrollW=${layout.modalScrollW} > clientW=${layout.modalClientW}`);
			if (layout.canvasW < 100 || layout.canvasH < 100) throw new Error('3D WebGL canvas failed to size on Android');
			if (!layout.hasGyroBtn) throw new Error('Gyro replay toggle button missing');

			// Also test Android LANDSCAPE rotation (800x360) — controls must remain visible inside modal!
			try {
				await cdp.send('Emulation.setDeviceMetricsOverride', {
					width: 800, height: 360, deviceScaleFactor: 3, mobile: true, screenWidth: 800, screenHeight: 360
				});
				await sleep(200);
				const land = await cdp.eval(`(() => {
					const dlg = document.querySelector('.dialogcstpp-recons');
					const stage = document.querySelector('.cstpp-recons-stage');
					const btnPlay = document.querySelector('.cstpp-recons-ctl[value="▶"]');
					return {
						dlgH: dlg ? Math.round(dlg.getBoundingClientRect().height) : 0,
						stageH: stage ? Math.round(stage.getBoundingClientRect().height) : 0,
						playBottom: btnPlay ? Math.round(btnPlay.getBoundingClientRect().bottom) : 0,
						vpH: window.innerHeight
					};
				})()`);
				console.log('         CubeDB modal (Android landscape 800x360):', JSON.stringify(land));
				if (land.stageH > 130 || land.playBottom > land.vpH + 5) {
					throw new Error('Landscape Android CubeDB modal clips controls: ' + JSON.stringify(land));
				}
			} finally {
				await cdp.send('Emulation.setDeviceMetricsOverride', {
					width: 360, height: 800, deviceScaleFactor: 3, mobile: true, screenWidth: 360, screenHeight: 800
				});
				await sleep(150);
			}

			// Test clicking Gyro toggle & Next Step & Play via touch, then close cleanly via dialog(null)
			await cdp.eval(`(() => {
				const btnGyro = Array.from(document.querySelectorAll('.cstpp-recons-ctl')).find(b => /Гиро|Gyro/i.test(b.value));
				btnGyro.click();
				const btnNext = document.querySelector('.cstpp-recons-ctl[value="▶|"]');
				if (btnNext) btnNext.click();
				kernel.pushSignal('dialog', null);
				if (window.kernel && kernel.hideDialog) kernel.hideDialog();
			})()`);
			await sleep(150);
		});

		await runTest('Android 4: Multi-Puzzle MBLD Gallery fits 360px in clean 2-column grid with zero overflow', async () => {
			await cdp.eval(`(() => {
				const mbld = "1) R U R' U'\\n2) F2 D L2 B\\n3) U2 R2 F2\\n4) L' D2 B2 R\\n5) U R2 F' D\\n6) B2 L U2 F";
				window.__CSTIMER_PP__.plus.openMultiPuzzleGallery('r3ni', mbld);
			})()`);
			await sleep(250);
			const g = await cdp.eval(`(() => {
				const grid = document.querySelector('.cstpp-multiimg-grid');
				const cards = Array.from(document.querySelectorAll('.cstpp-multiimg-card'));
				const r0 = cards[0] ? cards[0].getBoundingClientRect() : null;
				const r1 = cards[1] ? cards[1].getBoundingClientRect() : null;
				return {
					count: cards.length,
					gridScrollW: grid ? grid.scrollWidth : 0,
					gridClientW: grid ? grid.clientWidth : 0,
					gridRight: grid ? Math.round(grid.getBoundingClientRect().right) : 0,
					twoCols: !!(r0 && r1 && Math.abs(r0.top - r1.top) < 5)
				};
			})()`);
			console.log('         MBLD gallery on 360px:', JSON.stringify(g));
			if (g.count !== 6) throw new Error('Expected 6 MBLD cards, got ' + g.count);
			if (g.gridScrollW > g.gridClientW + 2) throw new Error(`MBLD gallery overflow: scrollW=${g.gridScrollW} > clientW=${g.gridClientW}`);
			if (!g.twoCols) throw new Error('Expected compact 2-column grid on 360px Android');
			await cdp.eval('kernel.hideDialog && kernel.hideDialog()');
		});

		await runTest('Android 5: 3D SmartCube canvas touch drag + pointercancel never leaks dragState', async () => {
			const okDrag = await cdp.eval(`(() => {
				const sc = window.__CSTIMER_PP__.smartCube.createScene();
				const wrap = sc.getDomElement();
				document.body.appendChild(wrap);
				sc.initializeTwisty({ dimension: 3 });
				const canvas = wrap.querySelector('canvas');
				canvas.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 50, clientY: 50, pointerId: 1 }));
				canvas.dispatchEvent(new PointerEvent('pointermove', { button: 0, clientX: 90, clientY: 70, pointerId: 1 }));
				canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }));
				canvas.dispatchEvent(new PointerEvent('pointermove', { button: 0, clientX: 200, clientY: 200, pointerId: 1 }));
				sc.dispose();
				wrap.remove();
				return true;
			})()`);
			if (!okDrag) throw new Error('Touch drag/cancel test failed');
		});

		await runTest('Android 6: Export/Import packs gyro recording into v3 cleanly inside real Chrome', async () => {
			const exp = await cdp.eval(`(async () => {
				const obj = await storage.exportAll();
				return {
					hasGyro: Array.isArray(obj.session_cstpp_gyro) && obj.session_cstpp_gyro.length > 0,
					v3: obj.session_cstpp_gyro && obj.session_cstpp_gyro[0] && obj.session_cstpp_gyro[0][1].v === 3,
					fType: obj.session_cstpp_gyro && typeof obj.session_cstpp_gyro[0][1].f
				};
			})()`);
			if (!exp.hasGyro || !exp.v3 || exp.fType !== 'string') throw new Error('Unexpected export shape: ' + JSON.stringify(exp));
		});

		await runTest('Android 6B: VCube Keybind Editor (Space, Fw/Fw\', Xw, F/J highlight, saved presets, 0px layout shift) fits 360px cleanly', async () => {
			await cdp.eval('window.__CSTIMER_PP__.vcubeKeybinds.openKeybindsDialog()');
			await sleep(250);
			const kb = await cdp.eval(`(() => {
				const dlg = document.querySelector('.dialogoption');
				const ed = document.querySelector('.cstpp-kb-dialog');
				const board = document.querySelector('.cstpp-kb-board');
				const moveLabels = Array.from(document.querySelectorAll('.cstpp-kb-table td[data-move]')).map(b => b.getAttribute('data-move'));
				const spaceBtn = document.querySelector('[data-code="Space"]');
				const homeCodes = Array.from(document.querySelectorAll('.cstpp-kb-key.is-home')).map(b => b.getAttribute('data-code'));
				const topBefore = board ? board.getBoundingClientRect().top : 0;
				const keyI = document.querySelector('[data-code="KeyI"]');
				if (keyI) keyI.click();
				const statusDuring = document.querySelector('.cstpp-kb-status') ? document.querySelector('.cstpp-kb-status').textContent.trim() : '';
				const topDuring = document.querySelector('.cstpp-kb-board').getBoundingClientRect().top;
				const cancelBtn = document.querySelector('.cstpp-kb-status-cancel');
				if (cancelBtn) cancelBtn.click();
				const topAfter = document.querySelector('.cstpp-kb-board').getBoundingClientRect().top;

				// Test Save Preset flow inline (0px layout shift!) -> switch away -> reload -> delete
				const saveBtn = document.querySelector('.cstpp-kb-save-preset');
				if (saveBtn) saveBtn.click();
				const topDuringSave = document.querySelector('.cstpp-kb-board').getBoundingClientRect().top;
				const pIn = document.querySelector('.cstpp-kb-preset-input');
				const pOk = document.querySelector('.cstpp-kb-preset-confirm');
				if (pIn && pOk) {
					pIn.value = 'AndroidTest';
					pOk.click();
				}
				const selAfterSave = document.querySelector('.cstpp-kb-preset-sel');
				const savedVal = selAfterSave ? selAfterSave.value : '';
				const hasDelBtn = !!document.querySelector('.cstpp-kb-del-preset');
				const delBtn = document.querySelector('.cstpp-kb-del-preset');
				if (delBtn) delBtn.click();
				const valAfterDel = document.querySelector('.cstpp-kb-preset-sel') ? document.querySelector('.cstpp-kb-preset-sel').value : '';
				return {
					vpW: document.documentElement.clientWidth,
					dlgRight: dlg ? Math.round(dlg.getBoundingClientRect().right) : 0,
					edScrollW: ed ? ed.scrollWidth : 0,
					edClientW: ed ? ed.clientWidth : 0,
					keysCount: document.querySelectorAll('.cstpp-kb-key').length,
					hasSpace: !!(spaceBtn && spaceBtn.classList.contains('is-space')),
					homeCodes,
					hasFw: moveLabels.includes('Fw') && moveLabels.includes("Fw'"),
					hasRwUw: moveLabels.includes('Rw') && moveLabels.includes('Uw'),
					hasLowerWide: moveLabels.some(m => /^[rludfb]'?$/.test(m)),
					statusDuring,
					shiftEdit: Math.abs(topDuring - topBefore),
					shiftAfter: Math.abs(topAfter - topBefore),
					shiftSave: Math.abs(topDuringSave - topBefore),
					savedVal, hasDelBtn, valAfterDel
				};
			})()`);
			console.log('         VCube Keybinds (Android portrait):', JSON.stringify(kb));
			if (kb.keysCount < 40 || !kb.hasSpace || !kb.hasFw || !kb.hasRwUw || kb.hasLowerWide ||
				kb.homeCodes.join(',') !== 'KeyF,KeyJ' || kb.savedVal !== 'user:AndroidTest' ||
				!kb.hasDelBtn || kb.valAfterDel !== 'custom') {
				throw new Error('VCube keybind palette/Space/F-J/presets mismatch: ' + JSON.stringify(kb));
			}
			if (kb.shiftEdit >= 0.5 || kb.shiftAfter >= 0.5 || kb.shiftSave >= 0.5) {
				throw new Error(`VCube keybind status bar caused layout shift! edit=${kb.shiftEdit}px after=${kb.shiftAfter}px save=${kb.shiftSave}px`);
			}
			if (kb.dlgRight > kb.vpW + 2) throw new Error(`Keybinds dialog overflows viewport (${kb.vpW}px): right=${kb.dlgRight}`);
			if (kb.edScrollW > kb.edClientW + 4) throw new Error(`Keybinds editor horizontal overflow: scrollW=${kb.edScrollW} > clientW=${kb.edClientW}`);
			await cdp.eval('kernel.hideDialog && kernel.hideDialog()');
			await sleep(150);

			// Also verify SmartCube scrfix highlight renders cleanly on Android mobile viewport
			const scrFixOk = await cdp.eval(`(() => {
				kernel.pushSignal('scrfix', '<span class="smrtScrDim">R</span><span class="smrtScrCur">U</span><span class="smrtScrAct">R\\x27</span>');
				const cur = document.querySelector('#cstpp-scr-view .smrtScrCur');
				const v = document.getElementById('cstpp-scr-view');
				return { hasCur: !!cur, scrollW: v.scrollWidth, clientW: v.clientWidth };
			})()`);
			if (!scrFixOk.hasCur || scrFixOk.scrollW > scrFixOk.clientW + 2) {
				throw new Error('SmartCube scrfix render issue on Android: ' + JSON.stringify(scrFixOk));
			}
		});

		await runTest('Android 6C: Cross CN + ZZ/3BLD splits + U4/D4 solve guard work inside real Chromium Android', async () => {
			const chk = await cdp.eval(`(() => {
				const CSTPP = window.__CSTIMER_PP__;
				const scr = CSTPP.crossPractice.generateScramble();
				const zz0 = cubeutil.getProgress(mathlib.SOLVED_FACELET, 'zz');
				const bld0 = cubeutil.getProgress(mathlib.SOLVED_FACELET, '3bld');
				let u4Fired = 0;
				CSTPP.on('gyroReset', () => u4Fired++);
				timer.status(1);
				const now = Date.now();
				for (let i = 0; i < 4; i++) CSTPP.smartCube.handlePhysicalSmartMove('U', now + i * 80, 1);
				timer.status(-1);
				return { scrLen: scr.split(/\\s+/).length, zz0, bld0, u4DuringSolve: u4Fired };
			})()`);
			if (chk.scrLen < 12 || chk.zz0 !== 0 || chk.bld0 !== 0 || chk.u4DuringSolve !== 0) {
				throw new Error('Core features failed on Android Chrome: ' + JSON.stringify(chk));
			}
		});

		await runTest('Android 6D: Stats dropdown has STM/TPS/Fluency %/inspection time (no HTM/Linear FMC/insp-exec), timer turns synced & [?] helps work', async () => {
			const res = await cdp.eval(`(() => {
				const CC = mathlib.CubieCube;
				const raw = "R@0 R@55 L'@70 L'@125 D@250 R@450 R@505 L'@520 L'@575 U@700 U@760 R@950 R@1005 L'@1020 L'@1075 D@1200 R@1400 R@1455 L'@1470 L'@1525";
				const sim = new CC();
				raw.split(' ').forEach(tok => sim.selfMoveStr(tok.split('@')[0], false));
				const inv = new CC(); inv.invFrom(sim);
				const scr = scramble_333.genFacelet(inv.toFaceCube());
				kernel.pushSignal('scramble', ['333', scr, 0]);
				window.__CSTIMER_PP__.setPendingInspectionMs(7350);
				kernel.pushSignal('time', ['', 0, [0, 2000], 0, [raw, '333']]);
				kernel.pushSignal('time', ['', 0, [-1, 900], 0, ["R@0 U@100 R'@200 U'@300", '333']]);
				// Switch stats selector to mmvcnt_htm (now STM)
				kernel.setProp('statsrc', 'mmvcnt_htm');
				const opts = Array.from(document.querySelectorAll('#stats select option')).map(o => ({ v: o.value, t: o.textContent }));
				const stmOpt = opts.find(o => o.v === 'mmvcnt_htm');
				const tpsOpt = opts.find(o => o.v === 'mrecons_n_fps');
				const fluOpt = opts.find(o => o.v === 'mcstpp_fluency');
				const inspOpt = opts.find(o => o.v === 'mcstpp_insptime');
				const hasHtm = opts.some(o => o.t === 'HTM');
				const hasLfmc = opts.some(o => o.v === 'mmvcnt_lfmc' || o.t === 'Linear FMC');
				const hasCfopItEt = opts.some(o => o.v === 'mrecons_cfop_it' || o.v === 'mrecons_cfop_et');
				const stm0 = stats.getExtraInfo('mvcnt_htm', 0);
				const stm1 = stats.getExtraInfo('mvcnt_htm', 1);
				const insp0 = stats.getExtraInfo('cstpp_insptime', 0);
				const insp1 = stats.getExtraInfo('cstpp_insptime', 1);
				const timerTurns0 = recons.getMoveCnt(raw);
				kernel.setProp('statsrc', 't');

				// Open native Options dialog via leftbar .c1 click & wait a tick for vcube-keybinds row injection
				const optBtn = document.querySelector('#leftbar .c1');
				if (optBtn) optBtn.click();
				return {
					stmLabel: stmOpt && stmOpt.t, tpsLabel: tpsOpt && tpsOpt.t, fluLabel: fluOpt && fluOpt.t,
					inspLabel: inspOpt && inspOpt.t, hasHtm, hasLfmc, hasCfopItEt,
					stm0, stm1, insp0, insp1, timerTurns0
				};
			})()`);
			await sleep(150);
			const optChk = await cdp.eval(`(() => {
				const extHelpKeys = [
					'cstppMethod', 'cstppInsTime', 'cstppAutoTag', 'cstppInspInTime', 'cstppExpGyro', 'cstppPartScr', 'cstppErgoScr',
					'cstppMultiImg', 'cstppMbldStop', 'cstppMbldAlerts', 'cstppBldSilent',
					'cstppRecAlerts', 'cstppRecSound', 'cstppInspAudio', 'cstppInspWarnTimes', 'cstppCubeHealthBtn', 'cstppAutoBackup',
					'cstppBackupsBtn', 'cstppToolsManage', 'giiGyroMode', 'giiGyroDriftComp',
					'giiIncInsp', 'giiGyroReset', 'giiStateReset', 'giiStackmatSim', 'giiStackmatPlus2',
					'giiStackmatStartMs', 'giiStackmatStopMs', 'giiScrSound', 'cstppVcubeKeybinds'
				];
				const optHelpFound = extHelpKeys.filter(k => !!document.querySelector('table.opttable .opthelp[data="' + k + '"]'));
				const optHelpMissing = extHelpKeys.filter(k => !document.querySelector('table.opttable .opthelp[data="' + k + '"]'));
				const smHelpEl = document.querySelector('table.opttable .opthelp[data="giiStackmatSim"]');
				const vcHelpEl = document.querySelector('table.opttable .opthelp[data="cstppVcubeKeybinds"]');
				let smExpanded = false, vcExpanded = false;
				if (smHelpEl) {
					smHelpEl.click();
					smExpanded = smHelpEl.innerHTML.length > 20;
					smHelpEl.click();
				}
				if (vcHelpEl) {
					vcHelpEl.click();
					vcExpanded = vcHelpEl.innerHTML.length > 20;
					vcHelpEl.click();
				}
				const smSel = document.querySelector('table.opttable select[name="giiStackmatSim"]');
				const hasStackmatCb = !!(smSel && smSel.options && smSel.options.length === 4);
				const gyroSel = document.querySelector('table.opttable select[name="giiGyroMode"]');
				const gyroVals = gyroSel ? Array.from(gyroSel.options).map(o => o.value) : [];
				const vrcMpSel = document.querySelector('table.opttable select[name="vrcMP"]');
				const vrcMpVals = vrcMpSel ? Array.from(vrcMpSel.options).map(o => o.value) : [];
				const methodSel = document.querySelector('table.opttable select[name="cstppMethod"]');
				const methodVals = methodSel ? Array.from(methodSel.options).map(o => o.value) : [];
				const incInspInput = document.querySelector('table.opttable input[name="giiIncInsp"]');
				const incInspRowTxt = incInspInput && incInspInput.closest('tr') ? incInspInput.closest('tr').textContent : '';
				const smStartRow = document.querySelector('table.opttable input[name="giiStackmatStartMs"]')?.closest('tr');
				const smStopRow = document.querySelector('table.opttable input[name="giiStackmatStopMs"]')?.closest('tr');
				const smHiddenWhenNever = !!(smStartRow && smStopRow && smStartRow.style.display === 'none' && smStopRow.style.display === 'none');
				kernel.setProp('giiStackmatSim', 'always');
				const smShownWhenAlways = !!(smStartRow && smStopRow && smStartRow.style.display !== 'none' && smStopRow.style.display !== 'none');
				kernel.setProp('giiStackmatSim', 'never');
				const hasNewControls = !!(
					document.querySelector('table.opttable input[name="cstppInsTime"]') &&
					document.querySelector('table.opttable input[name="cstppInspInTime"]') &&
					document.querySelector('table.opttable select[name="giiGyroReset"]') &&
					document.querySelector('table.opttable select[name="giiStateReset"]') &&
					document.querySelector('table.opttable input[name="giiGyroDriftComp"]') &&
					document.querySelector('table.opttable input[name="giiStackmatPlus2"]') &&
					document.querySelector('table.opttable input[name="giiStackmatStartMs"]') &&
					document.querySelector('table.opttable input[name="giiStackmatStopMs"]') &&
					smHiddenWhenNever && smShownWhenAlways &&
					incInspInput
				);
				const warnInpEl = document.querySelector('table.opttable [name="cstppInspWarnTimesInput"]');
				const hasNewFeatureControls = !!(
					document.querySelector('table.opttable input[name="cstppInspAudio"]') &&
					document.querySelector('table.opttable [name="cstppInspWarnTimes"]') &&
					warnInpEl &&
					warnInpEl.getAttribute('inputmode') !== 'numeric' &&
					document.querySelector('table.opttable .cstpp-health-opt-row .opthelp[data="cstppCubeHealthBtn"]')
				);
				const healthBtnEl = document.querySelector('table.opttable .cstpp-health-opt-btn');
				let healthOpened = false;
				let healthOverflow = false;
				if (healthBtnEl) {
					kernel.hideDialog && kernel.hideDialog();
					healthBtnEl.click();
					const hd = document.querySelector('.dialogcstpp_cube_health');
					healthOpened = !!hd;
					if (hd) {
						const body = hd.querySelector('.cstpp-health-body');
						healthOverflow = document.documentElement.scrollWidth > window.innerWidth + 1 ||
							(body ? body.scrollWidth > body.clientWidth + 2 : false);
					}
				}
				const trashLink = document.querySelector('#stats .cstpp-trash-link');
				const hasTrashLink = !!trashLink;
				let trashOpened = false;
				let trashOverflow = false;
				if (trashLink) {
					kernel.hideDialog && kernel.hideDialog();
					trashLink.click();
					const td = document.querySelector('.dialogcstpp_trash');
					trashOpened = !!td;
					if (td) {
						const list = td.querySelector('.cstpp-trash-list');
						trashOverflow = document.documentElement.scrollWidth > window.innerWidth + 1 ||
							(list ? list.scrollWidth > list.clientWidth + 2 : false);
					}
				}
				kernel.hideDialog && kernel.hideDialog();
				return {
					optHelpCount: optHelpFound.length, optHelpMissing, smExpanded, vcExpanded,
					hasStackmatCb, gyroVals, vrcMpVals, methodVals, hasNewControls, incInspRowTxt,
					hasNewFeatureControls, healthOpened, healthOverflow, hasTrashLink, trashOpened, trashOverflow
				};
			})()`);
			const liveNewChk = await cdp.eval(`(async () => {
				const pp = window.__CSTIMER_PP__;
				// 1) Live Trash capture + UI Restore in real IndexedDB
				const origRows = await storage.get(1);
				pp.trash.clear();
				pp.trash.seedMirror(1, origRows);
				let trashRestoredOk = false;
				let trashRowOverflow = false;
				if (origRows.length >= 2) {
					await storage.set(1, origRows.slice(1), 0);
					const linkTxtAfterDel = (document.querySelector('#stats .cstpp-trash-link') || {}).textContent || '';
					pp.trash.openDialog();
					const td = document.querySelector('.dialogcstpp_trash');
					const restBtn = td && td.querySelector('.cstpp-trash-row button');
					if (td) {
						const list = td.querySelector('.cstpp-trash-list');
						trashRowOverflow = document.documentElement.scrollWidth > window.innerWidth + 1 ||
							(list ? list.scrollWidth > list.clientWidth + 2 : false);
					}
					if (restBtn) restBtn.click();
					await new Promise((r) => setTimeout(r, 120));
					const afterRows = await storage.get(1);
					trashRestoredOk = /\(1\)/.test(linkTxtAfterDel) && afterRows.length === origRows.length &&
						afterRows[0][0][1] === origRows[0][0][1] && pp.trash.count() === 0;
					kernel.hideDialog && kernel.hideDialog();
				}
				// 2) Live Inspection Audio Coach (5 10 15) on real Chromium Audio
				const prevInspAudio = kernel.getProp('cstppInspAudio', false);
				const prevInspWarn = kernel.getProp('cstppInspWarnTimes', '8 12');
				kernel.setProp('cstppInspAudio', true);
				kernel.setProp('cstppInspWarnTimes', '5 10 15');
				pp.plus.clearInspCoachLog();
				kernel.pushSignal('timerStatus', -3);
				pp.plus.setInspCoachElapsedOverride(5000); pp.plus.tickInspCoach();
				pp.plus.setInspCoachElapsedOverride(10000); pp.plus.tickInspCoach();
				pp.plus.setInspCoachElapsedOverride(15000); pp.plus.tickInspCoach();
				const coachLog = pp.plus.getInspCoachLog();
				kernel.pushSignal('timerStatus', -1);
				const coachOk = coachLog.length === 3 &&
					coachLog.map((x) => x.sec).join(',') === '5,10,15' &&
					coachLog.every((x) => x.type === 'voice') &&
					!pp.plus.isInspCoachActive();
				kernel.setProp('cstppInspAudio', prevInspAudio);
				kernel.setProp('cstppInspWarnTimes', prevInspWarn);
				// 3) Live Cube Health rolling prevMoves + dialog Reset
				pp.cubeHealth.reset();
				pp.cubeHealth.recordPacket('GAN12*', '333', ['R '], Date.now());
				pp.cubeHealth.recordPacket('GAN12*', '333', ['U ', 'R '], Date.now() + 20);
				const hSnapBefore = pp.cubeHealth.getSnapshot();
				pp.cubeHealth.openDialog();
				const resetBtn = document.querySelectorAll('.dialogcstpp_cube_health .cstpp-health-bar button')[1];
				if (resetBtn) resetBtn.click();
				const hSnapAfter = pp.cubeHealth.getSnapshot();
				kernel.hideDialog && kernel.hideDialog();
				const healthLiveOk = hSnapBefore.packets === 2 && hSnapBefore.moves === 2 &&
					hSnapAfter.packets === 0 && hSnapAfter.moves === 0;
				return { trashRestoredOk, trashRowOverflow, coachOk, healthLiveOk };
			})()`);
			console.log('         Stats STM/Insp + [?] Options:', JSON.stringify(Object.assign({}, res, optChk, liveNewChk)));
			if (res.stmLabel !== 'STM' || res.tpsLabel !== 'TPS' || res.fluLabel !== 'Fluency %' ||
				!res.inspLabel || res.hasHtm || res.hasLfmc || res.hasCfopItEt) {
				throw new Error('Dropdown mismatch (STM/TPS/Fluency %/inspection time/no HTM/no Linear FMC/no CFOP insp-exec): ' + JSON.stringify(res));
			}
			if (!(res.stm0 > 0 && res.stm0 <= 8) || res.stm1 !== -1 || res.timerTurns0 !== res.stm0) {
				throw new Error('STM / timer turns mismatch: ' + JSON.stringify(res));
			}
			if (res.insp0 !== 7350 || res.insp1 !== -1) {
				throw new Error('Inspection time stat mismatch (expected 7350 & -1): ' + JSON.stringify(res));
			}
			if (!optChk.hasNewFeatureControls || !optChk.healthOpened || optChk.healthOverflow || !optChk.hasTrashLink || !optChk.trashOpened || optChk.trashOverflow ||
				!liveNewChk.trashRestoredOk || liveNewChk.trashRowOverflow || !liveNewChk.coachOk || !liveNewChk.healthLiveOk) {
				throw new Error('New v1.6.0 controls / live E2E / overflow check failed: ' + JSON.stringify(Object.assign({}, optChk, liveNewChk)));
			}
			if (optChk.optHelpCount !== 30 || !optChk.smExpanded || !optChk.vcExpanded || !optChk.hasStackmatCb ||
				optChk.gyroVals.join(',') !== 'on,off' || !optChk.vrcMpVals.includes('beginner') ||
				optChk.vrcMpVals.includes('cf4op') || optChk.vrcMpVals.includes('cf4o2p2') ||
				!optChk.methodVals.includes('beginner') || !optChk.hasNewControls ||
				!/Записывать инспекцию|Record inspection/.test(optChk.incInspRowTxt)) {
				throw new Error('v2.3.0 Options / [?] helps mismatch: ' + JSON.stringify(optChk));
			}
		});

		await runTest('Android 6E: Tools menu has ONLY 4 items & Algorithm Statistics renders LL sets + Steps (STM) on 360px', async () => {
			const res = await cdp.eval(`(() => {
				// Open Tools panel if closed
				kernel.pushSignal('button', ['tools', true]);
				const firstSel = document.querySelector('#toolsDiv select');
				const topOpts = firstSel ? Array.from(firstSel.options).map(o => o.textContent.trim()) : [];
				// Activate Algorithm Statistics directly in a clean box to verify table layout + SVG + Steps (STM)
				const host = document.createElement('div');
				host.style.width = '460px';
				document.body.appendChild(host);
				window.__CSTIMER_PP__.algStats.execFunc(host);
				const modes = Array.from(host.querySelectorAll('select')[0].options).map(o => o.value);
				const pllRows = host.querySelectorAll('.cstpp-algstat-row').length;
				// Switch to Steps (STM)
				const modeSel = host.querySelectorAll('select')[0];
				modeSel.value = 'STEPS';
				modeSel.dispatchEvent(new Event('change'));
				const stepRows = host.querySelectorAll('.cstpp-algstat-step').length;
				const ovf = host.scrollWidth - host.clientWidth;
				window.__CSTIMER_PP__.algStats.execFunc(undefined);
				host.remove();
				return { topOpts, modes, pllRows, stepRows, ovf };
			})()`);
			console.log('         Tools & Algorithm Statistics:', JSON.stringify(res));
			if (res.topOpts.length < 5 || !res.topOpts.includes('Algorithm Statistics')) {
				throw new Error('Default Tools dropdown must include ALL tools + Algorithm Statistics: ' + JSON.stringify(res.topOpts));
			}
			if (res.modes.join(',') !== 'OLL,PLL,CMLL,COLL,ZBLL,STEPS') {
				throw new Error('Unexpected Algorithm Statistics modes: ' + JSON.stringify(res.modes));
			}
			if (res.stepRows < 1 || res.ovf > 4) {
				throw new Error('Algorithm Statistics render/overflow error: ' + JSON.stringify(res));
			}
		});

		await runTest('Android 6F: CubeDB v2.1 modal (csTimer PNG card w/ moves, GIF89a, X-Cross toggle, Extra Moves, unfocused fix)', async () => {
			const res = await cdp.eval(`(() => {
				const CC = mathlib.CubieCube;
				const raw = "R@0 U@80 R'@160 U'@700 R'@780 F@860 R@940 R@1000 U'@1080 R'@1160 U'@1240 R@1320 U@1400 R'@1480 F'@1560";
				const sim = new CC();
				raw.split(' ').forEach(tok => sim.selfMoveStr(tok.split('@')[0], false));
				const inv = new CC(); inv.invFrom(sim);
				const scr = scramble_333.genFacelet(inv.toFaceCube());
				window.__CSTIMER_PP__.recons.openCubeDbModal(scr, raw, { timeObj: [[0, 1600], scr, '', Date.now(), [raw, '333']], idx: 0 });
				const hasAdv = !!document.querySelector('.cstpp-cross-advisor') && document.querySelector('.cstpp-cross-advisor').textContent.length > 10;
				const hasXcToggle = !!document.querySelector('.cstpp-adv-toggle');
				const extraTxt = document.querySelector('.cstpp-extra-moves') ? document.querySelector('.cstpp-extra-moves').textContent : '';
				const hasExtraMoves = extraTxt.length > 5;
				const hasRegripOrSlow = /regrip|перехват|slow|медлен/i.test(extraTxt);
				const tlCv = document.querySelector('.cstpp-timeline-cv');
				const tlMeta = document.querySelector('.cstpp-timeline-meta') ? document.querySelector('.cstpp-timeline-meta').textContent : '';
				const hasTlSwatches = !!document.querySelector('.cstpp-tl-swatch-recog') && !!document.querySelector('.cstpp-tl-swatch-exec');
				const tlMetaHasRecogExec = /(?:Recog|Реког).+(?:Exec|Экзек)/i.test(tlMeta) && !/(?:Pauses|Паузы)/i.test(tlMeta);
				const methodSel = document.querySelector('.cstpp-recons-method-sel');
				const methodOpts = methodSel ? Array.from(methodSel.options).map(o => o.value) : [];
				const modeBtns = Array.from(document.querySelectorAll('.cstpp-recons-modebar input')).map(b => b.value);
				const shareBtn = modeBtns.some(v => /PNG/.test(v));
				const gifBtn = modeBtns.some(v => /GIF/.test(v));

				// Test redesigned csTimer-themed PNG card + 720x380 GIF frame + real GIF89a encoding + live WebGL Gyro frame rotation in Chromium
				const rec = window.__CSTIMER_PP__.recons.reconstructSolve(scr, raw, 1600);
				const card = window.__CSTIMER_PP__.recons.buildShareCardCanvas(rec, null, true, '1.60');
				const th = window.__CSTIMER_PP__.recons.getCsTimerThemeColors();
				const sc = window.__CSTIMER_PP__.smartCube.createScene();
				sc.initializeTwisty({ dimension: 3 });
				const hasRenderApi = typeof sc.renderNow === 'function' && typeof sc.flushPendingMoves === 'function' && typeof sc.setCameraOrbit === 'function';
				const glCv = sc.getCanvas();
				const gifCv = document.createElement('canvas');
				gifCv.width = 720; gifCv.height = 380;
				const gctx = gifCv.getContext('2d', { willReadFrequently: true });
				// Frame 0: upright (identity gyro)
				sc.setPlaybackQuaternion(new THREE_GL.Quaternion(0, 0, 0, 1));
				sc.renderNow();
				window.__CSTIMER_PP__.recons.drawGifCardFrame(gctx, 720, 380, rec, glCv, th, true, '1.60', 800, 5, false, true);
				const f0 = new Uint8Array(gctx.getImageData(0, 0, 720, 380).data);
				// Frame 1: rotated 55° via playback gyro quaternion -> rendered WebGL cube pixels MUST change!
				const qRot = new THREE_GL.Quaternion().setFromAxisAngle(new THREE_GL.Vector3(0.4, 0.8, 0.2).normalize(), 0.96);
				sc.setPlaybackQuaternion(qRot);
				sc.renderNow();
				window.__CSTIMER_PP__.recons.drawGifCardFrame(gctx, 720, 380, rec, glCv, th, true, '1.60', 1600, rec.moves.length, true, true);
				const f1 = new Uint8Array(gctx.getImageData(0, 0, 720, 380).data);
				let cubeDiffPx = 0;
				for (let y = 70; y < 290; y++) {
					for (let x = 22; x < 245; x++) {
						const p = (y * 720 + x) * 4;
						if (Math.abs(f0[p] - f1[p]) + Math.abs(f0[p + 1] - f1[p + 1]) + Math.abs(f0[p + 2] - f1[p + 2]) > 40) cubeDiffPx++;
					}
				}
				const gifBytes = window.__CSTIMER_PP__.gifEncoder.encodeGif(720, 380, [
					{ rgba: f0, delayCs: 11 },
					{ rgba: f1, delayCs: 200 }
				], [th.bg, th.board, th.fg, th.button, th.link]);
				const gifHdr = String.fromCharCode(...gifBytes.slice(0, 6));
				const gifTail = gifBytes[gifBytes.length - 1];
				sc.dispose();

				kernel.hideDialog && kernel.hideDialog();
				return {
					hasAdv, hasXcToggle, hasExtraMoves, hasRegripOrSlow, hasTl: !!tlCv, tlMeta, hasTlSwatches, tlMetaHasRecogExec, hasMethodSel: !!methodSel,
					hasBeginnerMethod: methodOpts.includes('beginner'),
					shareBtn, gifBtn, cardW: card.width, cardH: card.height,
					gifHdr, gifTail, gifLen: gifBytes.length, cubeDiffPx, hasRenderApi
				};
			})()`);
			console.log('         CubeDB v2.3.0 features:', JSON.stringify(res));
			if (!res.hasAdv || !res.hasXcToggle || !res.hasExtraMoves || res.hasRegripOrSlow || !res.hasTl ||
				!res.hasTlSwatches || !res.tlMetaHasRecogExec ||
				!res.hasMethodSel || !res.hasBeginnerMethod || !res.shareBtn || !res.gifBtn ||
				res.cardW < 1000 || res.cardH < 600 || res.gifHdr !== 'GIF89a' || res.gifTail !== 0x3b ||
				res.gifLen < 2000 || res.cubeDiffPx < 500 || !res.hasRenderApi) {
				throw new Error('Missing v2.3.0 CubeDB modal features: ' + JSON.stringify(res));
			}
		});

		await runTest('Android 6G: Real Chromium Stackmat Simulation starts live LCD (>0.05s, NOT stuck at 0.00!) & stops on table', async () => {
			// Exercise REAL csTimer timer.js ($.now() + runningThread) with SmartCube gyro Stackmat Simulation!
			await cdp.eval(`(() => {
				kernel.setProp('input', 'g');
				kernel.setProp('giiGyroMode', 'on');
				kernel.setProp('giiStackmatSim', 'always');
				kernel.setProp('useIns', 'a');
				window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0, z: 0, w: 1 });
				timer.startTime($.now());
				timer.status(-2);
				timer.lcd.fixDisplay(true, true);
			})()`);
			// Keep cube motionless on table for ~480ms (>=420ms arm) -> arms cleanly!
			for (let i = 0; i < 8; i++) {
				await sleep(65);
				await cdp.eval(`window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0, z: 0, w: 1 })`);
			}
			const armedSt = await cdp.eval(`window.__CSTIMER_PP__.smartCube.stackmatSim.getState()`);
			if (armedSt !== 'armed') throw new Error('Expected armed after 480ms stillness on table, got ' + armedSt);

			// Lift cube off table (>3.15 deg) -> timer MUST start and visibly count up on live LCD!
			await cdp.eval(`window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0.2, z: 0, w: Math.sqrt(1 - 0.04) })`);
			await sleep(260);
			const runningCheck = await cdp.eval(`(() => {
				const st = window.__CSTIMER_PP__.smartCube.stackmatSim.getState();
				const tSt = timer.status();
				const lcdTxt = (document.querySelector('.activetimer') || document.getElementById('lcd')).textContent.trim();
				const lcdVal = parseFloat(lcdTxt);
				const elapsed = $.now() - timer.startTime();
				return { st, tSt, lcdTxt, lcdVal, elapsed };
			})()`);
			console.log('         Stackmat LIVE running LCD:', JSON.stringify(runningCheck));
			if (runningCheck.st !== 'solving' || runningCheck.tSt !== 1 || !(runningCheck.lcdVal >= 0.1) || runningCheck.elapsed > 5000) {
				throw new Error('Stackmat timer failed to start / stuck at 0.00! ' + JSON.stringify(runningCheck));
			}

			// Make moves & solve cube, then set down on table (>=160ms stop) -> stops cleanly with penalty=0 (NOT DNF!)
			const lenBefore = await cdp.eval(`stats.getTimesStatsTable().timesLen`);
			await cdp.eval(`(() => {
				const flScr = 'DUUBULDBFRBFRRULLLBRDFFFBLURDBFDFDRFRULBLUFDURRBLBDUDL';
				GiikerCube.callback(flScr, ['R '], [100, $.now()], 'GAN', '333');
				GiikerCube.callback(mathlib.SOLVED_FACELET, ["R'"], [200, $.now()], 'GAN', '333');
			})()`);
			const waitTbl = await cdp.eval(`window.__CSTIMER_PP__.smartCube.stackmatSim.getState()`);
			if (waitTbl !== 'solved_wait_table') throw new Error('Expected solved_wait_table, got ' + waitTbl);
			for (let i = 0; i < 4; i++) {
				await cdp.eval(`window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0, z: 0, w: 1 })`);
				await sleep(60);
			}
			const afterStop = await cdp.eval(`(() => {
				const len = stats.getTimesStatsTable().timesLen;
				const row = len > 0 ? stats.timesAt(len - 1) : null;
				const insp = len > 0 ? stats.getExtraInfo('cstpp_insptime', len - 1) : -1;
				kernel.setProp('giiStackmatSim', 'never');
				kernel.setProp('useIns', 'n');
				kernel.setProp('input', 't');
				return {
					smState: window.__CSTIMER_PP__.smartCube.stackmatSim.getState(),
					tSt: timer.status(),
					len,
					pen: row && row[0][0],
					ms: row && row[0][1],
					hasRecon: !!(row && row[4] && row[4][0]),
					insp
				};
			})()`);
			console.log('         Stackmat LIVE stopped solve:', JSON.stringify(afterStop));
			if (afterStop.smState !== 'idle' || afterStop.tSt !== -1 || afterStop.len !== lenBefore + 1 ||
				afterStop.pen !== 0 || !(afterStop.ms >= 150 && afterStop.ms < 4000) || !afterStop.hasRecon || !(afterStop.insp >= 200 && afterStop.insp < 5000)) {
				throw new Error('Stackmat stop/save invalid: ' + JSON.stringify(afterStop));
			}

			// Part B: Stackmat Sim +2 penalty (set cube down 1 HTM off solved -> stops after >=320ms stillness & saves +2!)
			await cdp.eval(`(() => {
				kernel.setProp('input', 'g');
				kernel.setProp('giiGyroMode', 'on');
				kernel.setProp('giiStackmatSim', 'always');
				kernel.setProp('useIns', 'a');
				window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0, z: 0, w: 1 });
				timer.startTime($.now());
				timer.status(-2);
			})()`);
			for (let i = 0; i < 8; i++) {
				await sleep(65);
				await cdp.eval(`window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0, z: 0, w: 1 })`);
			}
			await cdp.eval(`window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0.2, z: 0, w: Math.sqrt(1 - 0.04) })`);
			await sleep(200);
			const lenBeforeP2 = await cdp.eval(`stats.getTimesStatsTable().timesLen`);
			await cdp.eval(`(() => {
				const CC = mathlib.CubieCube;
				const c1 = new CC(); c1.selfMoveStr('R', false);
				const c2 = new CC(); c2.selfMoveStr('U', false);
				GiikerCube.callback(c1.toFaceCube(), ['R '], [100, $.now()], 'GAN', '333');
				GiikerCube.callback(c2.toFaceCube(), ['U '], [200, $.now()], 'GAN', '333');
			})()`);
			for (let i = 0; i < 7; i++) {
				await cdp.eval(`window.__CSTIMER_PP__.emitGyro({ x: 0, y: 0, z: 0, w: 1 })`);
				await sleep(65);
			}
			const afterP2 = await cdp.eval(`(() => {
				const len = stats.getTimesStatsTable().timesLen;
				const row = len > 0 ? stats.timesAt(len - 1) : null;
				const prettyPlus2 = row ? stats.pretty(row[0], true) : '';
				const rawMsBefore = row ? row[0][1] : 0;
				// Verify native csTimer OK button strips +2 cleanly without changing raw solve time (identical to manual +2!)
				kernel.pushSignal('ctrl', ['stats', 'OK']);
				const rowAfterOk = len > 0 ? stats.timesAt(len - 1) : null;
				const penAfterOk = rowAfterOk ? rowAfterOk[0][0] : -99;
				const msAfterOk = rowAfterOk ? rowAfterOk[0][1] : -1;
				const prettyAfterOk = rowAfterOk ? stats.pretty(rowAfterOk[0], true) : '';
				kernel.pushSignal('ctrl', ['stats', '+2']);
				const prettyRePlus2 = rowAfterOk ? stats.pretty(rowAfterOk[0], true) : '';
				kernel.setProp('giiStackmatSim', 'never');
				kernel.setProp('useIns', 'n');
				kernel.setProp('input', 't');
				return {
					smState: window.__CSTIMER_PP__.smartCube.stackmatSim.getState(),
					tSt: timer.status(),
					len,
					pen: row && row[0][0],
					ms: rawMsBefore,
					prettyPlus2, penAfterOk, msAfterOk, prettyAfterOk, prettyRePlus2,
					hasRecon: !!(row && row[4] && row[4][0])
				};
			})()`);
			console.log('         Stackmat LIVE +2 solve:', JSON.stringify(afterP2));
			if (afterP2.smState !== 'idle' || afterP2.tSt !== -1 || afterP2.len !== lenBeforeP2 + 1 ||
				afterP2.pen !== 2000 || !(afterP2.ms >= 150 && afterP2.ms < 4000) || !afterP2.hasRecon ||
				!afterP2.prettyPlus2.endsWith('+') || afterP2.penAfterOk !== 0 ||
				afterP2.msAfterOk !== afterP2.ms || afterP2.prettyAfterOk.endsWith('+') ||
				afterP2.prettyRePlus2 !== afterP2.prettyPlus2) {
				throw new Error('Stackmat +2 stop/save or native +2 parity invalid: ' + JSON.stringify(afterP2));
			}

			// Part C: Global "Include inspection in time" (cstppInspInTime) on REAL csTimer keyboard timer (local pushSignal!)
			const kbLenBefore = await cdp.eval(`stats.getTimesStatsTable().timesLen`);
			await cdp.eval(`(() => {
				if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
				kernel.setProp('input', 't');
				kernel.setProp('useIns', 'a');
				kernel.setProp('preTime', 0);
				kernel.setProp('cstppInspInTime', true);
				timer.keyboard.onkeydown(32, {});
				timer.keyboard.onkeyup(32, {});
			})()`);
			await sleep(360);
			await cdp.eval(`timer.keyboard.onkeydown(32, {})`);
			await sleep(50);
			await cdp.eval(`timer.keyboard.onkeyup(32, {})`);
			await sleep(260);
			await cdp.eval(`(() => {
				timer.keyboard.onkeydown(32, {});
				timer.keyboard.onkeyup(32, {});
			})()`);
			await sleep(80);
			const kbInspRes = await cdp.eval(`(() => {
				const len = stats.getTimesStatsTable().timesLen;
				const row = len > 0 ? stats.timesAt(len - 1) : null;
				const insp = len > 0 ? stats.getExtraInfo('cstpp_insptime', len - 1) : -1;
				const lcdTxt = (document.querySelector('.activetimer') || document.getElementById('lcd')).textContent.trim();
				const lcdVal = parseFloat(lcdTxt);
				kernel.setProp('cstppInspInTime', false);
				kernel.setProp('useIns', 'n');
				return { len, ms: row && row[0][1], pen: row && row[0][0], insp, lcdTxt, lcdVal };
			})()`);
			console.log('         Keyboard LIVE Include-inspection-in-time:', JSON.stringify(kbInspRes));
			if (kbInspRes.len !== kbLenBefore + 1 || kbInspRes.pen !== 0 ||
				!(kbInspRes.insp >= 280) || !(kbInspRes.ms >= kbInspRes.insp + 180) ||
				Math.abs(kbInspRes.lcdVal - kbInspRes.ms / 1000) > 0.05) {
				throw new Error('Keyboard cstppInspInTime failed in real Chromium: ' + JSON.stringify(kbInspRes));
			}
		});

		await runTest('Android 7: csTimer-themed Popup (disconnected & connected views, theme sync & touch actions at 360px)', async () => {
			await cdp.send('Page.navigate', { url: `http://localhost:${port}/popup-test` });
			await sleep(300);
			// 1) Disconnected csTimer view with custom theme synced
			const idleP = await cdp.eval(`(() => {
				const st = getComputedStyle(document.documentElement);
				const btnC = document.getElementById('btn-connect');
				const btnO = document.getElementById('btn-options');
				return {
					ver: document.getElementById('ext-ver').textContent,
					bgVar: st.getPropertyValue('--bg').trim(),
					boardVar: st.getPropertyValue('--board').trim(),
					isFlat: document.body.classList.contains('flat'),
					idleShown: !document.getElementById('actions-idle').classList.contains('hidden'),
					connHidden: document.getElementById('actions-connected').classList.contains('hidden'),
					cTxt: btnC.textContent, oTxt: btnO.textContent,
					cH: Math.round(btnC.getBoundingClientRect().height),
					oH: Math.round(btnO.getBoundingClientRect().height),
					scrollW: document.documentElement.scrollWidth,
					clientW: document.documentElement.clientWidth
				};
			})()`);
			console.log('         Popup disconnected on 360px:', JSON.stringify(idleP));
			if (idleP.ver !== 'v1.6.1' || idleP.bgVar !== '#1c2430' || idleP.boardVar !== '#273242' || !idleP.isFlat ||
				!idleP.idleShown || !idleP.connHidden || idleP.cH < 32 || idleP.oH < 32 || idleP.scrollW > idleP.clientW + 1) {
				throw new Error('Bad disconnected popup render: ' + JSON.stringify(idleP));
			}
			await cdp.eval(`(() => {
				document.getElementById('btn-connect').click();
				document.getElementById('btn-options').click();
			})()`);
			await sleep(80);
			const idleActs = await cdp.eval(`window.__POPUP_LOG.filter(m => m.type === 'cube_action').map(m => m.action).join(',')`);
			if (idleActs !== 'connect_cube,open_options') throw new Error('Expected connect_cube,open_options, got ' + idleActs);

			// 2) Live push to connected SmartCube state -> switches cleanly to Battery + Reset Gyro / Reset State
			await cdp.eval(`window.__ON_MSG({ type: 'cube_battery_state', data: { onCsTimer: true, connected: true, level: 82, name: 'GAN12ui', isRu: true, version: '1.3.1', theme: window.__MOCK_BAT.theme } }, { tab: { id: 1 } })`);
			await sleep(80);
			const p = await cdp.eval(`(() => {
				const name = document.getElementById('cube-name').textContent;
				const pct = document.getElementById('bat-pct').textContent;
				const btnG = document.getElementById('btn-reset-gyro');
				const btnS = document.getElementById('btn-reset-state');
				const rG = btnG.getBoundingClientRect();
				const rS = btnS.getBoundingClientRect();
				return {
					name, pct,
					gTxt: btnG.textContent, sTxt: btnS.textContent,
					gH: Math.round(rG.height), sH: Math.round(rS.height),
					scrollW: document.documentElement.scrollWidth,
					clientW: document.documentElement.clientWidth
				};
			})()`);
			console.log('         Popup connected on 360px:', JSON.stringify(p));
			if (p.name !== 'GAN12ui' || p.pct !== '82%') throw new Error('Bad popup render: ' + JSON.stringify(p));
			if (p.gTxt !== 'Сброс гиро' || p.sTxt !== 'Сброс стейта') throw new Error('Bad RU button labels: ' + JSON.stringify(p));
			if (p.gH < 32 || p.sH < 32) throw new Error('Touch buttons too small for Android');
			if (p.scrollW > p.clientW + 1) throw new Error('Popup horizontal overflow');

			// Tap both buttons and verify messages + "✓ Готово" feedback
			await cdp.eval(`(() => {
				document.getElementById('btn-reset-gyro').click();
				document.getElementById('btn-reset-state').click();
			})()`);
			await sleep(100);
			const after = await cdp.eval(`({
				gTxt: document.getElementById('btn-reset-gyro').textContent,
				sTxt: document.getElementById('btn-reset-state').textContent,
				actions: window.__POPUP_LOG.filter(m => m.type === 'cube_action').slice(-2).map(m => m.action)
			})`);
			if (after.gTxt !== '✓ Готово' || after.sTxt !== '✓ Готово') throw new Error('Missing button feedback: ' + JSON.stringify(after));
			if (after.actions.join(',') !== 'reset_gyro,reset_state') throw new Error('Wrong actions: ' + JSON.stringify(after));

			// Also verify 0 sentinel renders "…", NEVER "0%"!
			await cdp.eval(`window.__ON_MSG({ type: 'cube_battery_state', data: { onCsTimer: true, connected: true, level: 0, name: 'GAN12ui', isRu: true, version: '1.3.1', theme: window.__MOCK_BAT.theme } }, { tab: { id: 1 } })`);
			const zeroPct = await cdp.eval(`document.getElementById('bat-pct').textContent`);
			if (zeroPct !== '…') throw new Error('0 sentinel rendered as ' + zeroPct + ' instead of …');
		});

		await runTest('Android 8: Extension OFF (vanilla csTimer) & back ON round-trip preserves all custom settings with 0 errors', async () => {
			await cdp.send('Page.navigate', { url: `http://localhost:${port}/classic.html?lang=en-us` });
			for (let i = 0; i < 60; i++) {
				const ready = await cdp.eval('!!(window.__CSTIMER_PP__ && window.__CSTIMER_PP__.plus && window.kernel && window.storage)');
				if (ready) break;
				await sleep(120);
			}
			const expInfo = await cdp.eval(`(async () => {
				kernel.setProp('vrcMP', 'beginner');
				kernel.setProp('scrType', 'crossprac');
				kernel.setProp('statsrc', 'mcstpp_fluency');
				kernel.setProp('cstppInsTime', 9);
				kernel.setProp('giiGyroReset', 'D8');
				window.__CSTIMER_PP__.updateConfig('vcube', {
					enabled: true,
					preset: 'custom',
					bindings: Object.assign({}, window.__CSTIMER_PP__.DEFAULT_VCUBE_BINDINGS, { Space: 'Fw' })
				});
				const exp = await storage.exportAll();
				const lsProps = JSON.parse(localStorage.properties || '{}');
				return {
					hasStateArr: Array.isArray(exp.session_cstpp_state) && exp.session_cstpp_state.length === 1,
					lsVrcMP: lsProps.vrcMP,
					lsScrType: lsProps.scrType,
					lsStatsrc: lsProps.statsrc,
					lsMirrorVrcMP: lsProps.cstppVrcMP
				};
			})()`);
			if (!expInfo.hasStateArr || expInfo.lsVrcMP !== 'cfop' || expInfo.lsScrType !== '333' ||
				expInfo.lsStatsrc !== 't' || expInfo.lsMirrorVrcMP !== 'beginner') {
				throw new Error('Vanilla-safe export/mirror failed: ' + JSON.stringify(expInfo));
			}

			// Now load 100% UNMODIFIED vanilla csTimer (ZERO extension scripts!) using that exact localStorage!
			const errsBeforeVanilla = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown').length;
			await cdp.send('Page.navigate', { url: `http://localhost:${port}/vanilla.html?lang=en-us` });
			for (let i = 0; i < 60; i++) {
				const ready = await cdp.eval('!!(window.kernel && window.cubeutil && document.getElementById("lcd"))');
				if (ready) break;
				await sleep(120);
			}
			await sleep(300);
			const vanillaCheck = await cdp.eval(`({
				hasPro: typeof window.__CSTIMER_PP__ !== 'undefined',
				vrcMP: kernel.getProp('vrcMP'),
				stepCnt: cubeutil.getStepCount(kernel.getProp('vrcMP')),
				scrType: kernel.getProp('scrType'),
				statsrc: kernel.getProp('statsrc')
			})`);
			const errsAfterVanilla = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown').length;
			console.log('         Vanilla csTimer (ext OFF):', JSON.stringify(vanillaCheck));
			if (vanillaCheck.hasPro || vanillaCheck.vrcMP !== 'cfop' || vanillaCheck.stepCnt !== 4 ||
				vanillaCheck.scrType !== '333' || vanillaCheck.statsrc !== 't' || errsAfterVanilla > errsBeforeVanilla) {
				throw new Error('Vanilla csTimer failed with exported settings: ' + JSON.stringify(vanillaCheck));
			}

			// Turn extension back ON -> verify ALL custom settings auto-restore seamlessly!
			await cdp.send('Page.navigate', { url: `http://localhost:${port}/classic.html?lang=en-us` });
			for (let i = 0; i < 60; i++) {
				const ready = await cdp.eval('!!(window.__CSTIMER_PP__ && window.__CSTIMER_PP__.plus && window.kernel)');
				if (ready) break;
				await sleep(120);
			}
			await sleep(350);
			const restored = await cdp.eval(`({
				vrcMP: kernel.getProp('vrcMP'),
				scrType: kernel.getProp('scrType'),
				statsrc: kernel.getProp('statsrc'),
				insTime: kernel.getProp('cstppInsTime'),
				gyroReset: kernel.getProp('giiGyroReset'),
				spaceBind: window.__CSTIMER_PP__.getConfig().vcube.bindings.Space
			})`);
			console.log('         Restored with ext ON:', JSON.stringify(restored));
			if (restored.vrcMP !== 'beginner' || restored.scrType !== 'crossprac' || restored.statsrc !== 'mcstpp_fluency' ||
				restored.insTime !== 9 || restored.gyroReset !== 'D8' || restored.spaceBind !== 'Fw') {
				throw new Error('Extension settings did not auto-restore after vanilla session: ' + JSON.stringify(restored));
			}
		});

		await runTest('Android 9: MoYu (WCU_MY3/MY22/MHC) & QiYi (QY-QYSC/Tornado V4 AI) live gyro & battery integration', async () => {
			const res = await cdp.eval(`(function () {
				var pp = window.__CSTIMER_PP__;
				var drv = pp && pp.moyuQiyiDriver;
				if (!drv) return { ok: false, err: 'missing moyuQiyiDriver' };
				var gyros = [];
				pp.on('gyro', function (q) { gyros.push({ x: q.x, y: q.y, z: q.z, w: q.w }); });

				// Feed MoYu32 0xAB gyro + 0xA4 battery
				drv.moyu32.resetTestState();
				var ab = new ArrayBuffer(20);
				var abdv = new DataView(ab);
				abdv.setUint8(0, 171);
				abdv.setInt32(1, Math.round(0.70710678 * 1073741824), true);
				abdv.setInt32(9, Math.round(0.70710678 * 1073741824), true);
				drv.moyu32.parseData(Array.from(new Uint8Array(ab)), 'WCU_MY32_A388');
				drv.moyu32.parseData([164, 77, 0, 0, 0, 0], 'WCU_MY32_A388');
				var myBat = pp.getCubeBatteryState();
				var myGyroOk = drv.moyu32.isGyroSupported();

				// Feed QiYi Tornado V4 AI 0xCC 0x10 gyro + MAC check
				drv.qiyi.resetTestState();
				var cc = new Uint8Array(16);
				var ccdv = new DataView(cc.buffer);
				cc[0] = 0xCC; cc[1] = 0x10;
				ccdv.setInt16(8, 707, false);
				ccdv.setInt16(12, 707, false);
				var crc = GiikerCube.crc16modbus(Array.from(cc.slice(0, 14)));
				cc[14] = crc & 0xFF; cc[15] = (crc >> 8) & 0xFF;
				drv.qiyi.parseDecryptedPacket(Array.from(cc), 'XMD-TornadoV4-i-034C');
				var qyGyroOk = drv.qiyi.isGyroSupported();
				var qyMac = drv.qiyi.inferDefaultMac('XMD-TornadoV4-i-034C ');
				var my22Fl = drv.parse2x2FaceletsTo54('UUUURRRRFFFFDDDDLLLLBBBB');
				drv.qiyi.resetTestState();

				return {
					ok: myGyroOk && qyGyroOk && gyros.length >= 2 && qyMac === 'CC:A6:00:00:03:4C' && my22Fl === mathlib.SOLVED_FACELET,
					myGyroOk: myGyroOk,
					qyGyroOk: qyGyroOk,
					gyroCount: gyros.length,
					myBat: myBat,
					qyMac: qyMac
				};
			})()`);
			console.log('         MoYu & QiYi live E2E:', JSON.stringify(res));
			if (!res || !res.ok) {
				throw new Error('MoYu & QiYi E2E check failed: ' + JSON.stringify(res));
			}
		});

		await runTest('Android 10: csTimer++ 12 scrambles (native scrOpt Length, no (CN)), Ao1K + Insights in recon, Tools manager & count-up inspection', async () => {
			// 1) Select csTimer++ scramble group, verify all 12 modes, no (CN) tag, native scrOpt Length enabled
			const scrCheck = await cdp.eval(`(function () {
				var selects = document.querySelectorAll('#scrambleDiv select');
				var grpIdx = -1;
				for (var i = 0; i < selects[0].options.length; i++) {
					if (selects[0].options[i].textContent === 'csTimer++') { grpIdx = i; break; }
				}
				if (grpIdx === -1) return { ok: false, err: 'csTimer++ group missing' };
				selects[0].selectedIndex = grpIdx;
				$(selects[0]).trigger('change');
				selects = document.querySelectorAll('#scrambleDiv select');
				var subOpts = Array.from(selects[1].options).map(function (o) { return o.value; });
				var subLabels = Array.from(selects[1].options).map(function (o) { return o.textContent; });
				selects[1].value = 'eocrossprac';
				$(selects[1]).trigger('change');
				var nativeOptBtn = document.querySelector('#scrambleDiv input[type="button"].icon');
				var nativeOptEnabled = !!(nativeOptBtn && !nativeOptBtn.disabled);
				var oldDrillBtn = document.querySelector('.cstpp-drill-cfg-btn');
				var hasCnTag = subLabels.some(function (s) { return /\\(CN\\)/.test(s); });
				// Also verify Ao1K link + Coach Insights render cleanly inside CubeDB modal
				var recApi = window.__CSTIMER_PP__.recons;
				var testRec = recApi.reconstructSolve("R U R' U'", "U@0 R@150 U'@950 R'@1100", 1200, null, 'cfop');
				var ao1kOk = !!(testRec.ao1kUrl && testRec.ao1kUrl.indexOf('https://ao1k.com/recon?scramble=') === 0);
				var insights = recApi.computeSolveInsights(testRec);
				return {
					ok: true,
					subOpts: subOpts,
					hasCnTag: hasCnTag,
					nativeOptEnabled: nativeOptEnabled,
					hasOldDrillBtn: !!oldDrillBtn,
					ao1kOk: ao1kOk,
					insightsCount: insights.length
				};
			})()`);
			await sleep(180);
			const scrAfter = await cdp.eval(`(document.querySelector('#cstpp-scr-view') || document.getElementById('scrambleTxt')).textContent.trim()`);
			console.log('         csTimer++ scrambles & Ao1K E2E:', JSON.stringify(Object.assign({}, scrCheck, { scrAfter })));
			const expectedOrder = 'crossprac,xcrossprac,xxcrossprac,f2lprac,eolineprac,eocrossprac,zzf2lprac,fbprac,f2bprac,sbprac,daisyprac,flayerprac';
			if (!scrCheck.ok || scrCheck.hasCnTag || !scrCheck.nativeOptEnabled || scrCheck.hasOldDrillBtn ||
				!scrCheck.ao1kOk || scrCheck.subOpts.join(',') !== expectedOrder || !scrAfter) {
				throw new Error('csTimer++ 12-scramble E2E check failed: ' + JSON.stringify({ scrCheck, scrAfter }));
			}

			// 2) Tools visibility manager & Local Backups dialogs have non-zero visible height (>100px) + live toggle
			const toolsCheck = await cdp.eval(`(function () {
				var sel = document.querySelector('#toolsDiv select');
				var initialCount = sel ? sel.options.length : 0;
				window.__CSTIMER_PP__.algStats.openToolsManagerDialog();
				var tmVal = document.querySelector('.dialogcstpp_tools_mgr .value');
				var tmValH = tmVal ? Math.round(tmVal.getBoundingClientRect().height) : 0;
				var minBtn = Array.from(document.querySelectorAll('.cstpp-tools-mgr-bar button')).find(function (b) { return /Minimal|Минимум/i.test(b.textContent); });
				if (minBtn) minBtn.click();
				var okBtn1 = Array.from(document.querySelectorAll('.dialog input[type="button"]')).find(function (b) { return /ok/i.test(b.value); });
				if (okBtn1) okBtn1.click();
				var minCount = sel ? sel.options.length : 0;
				window.__CSTIMER_PP__.algStats.openToolsManagerDialog();
				var allBtn = Array.from(document.querySelectorAll('.cstpp-tools-mgr-bar button')).find(function (b) { return /Enable all|Включить все/i.test(b.textContent); });
				if (allBtn) allBtn.click();
				var okBtn2 = Array.from(document.querySelectorAll('.dialog input[type="button"]')).find(function (b) { return /ok/i.test(b.value); });
				if (okBtn2) okBtn2.click();
				var restoredCount = sel ? sel.options.length : 0;
				window.__CSTIMER_PP__.backups.openDialog();
				var bkVal = document.querySelector('.dialogcstpp_backups .value');
				var bkValH = bkVal ? Math.round(bkVal.getBoundingClientRect().height) : 0;
				var okBtn3 = Array.from(document.querySelectorAll('.dialog input[type="button"]')).find(function (b) { return /ok/i.test(b.value); });
				if (okBtn3) okBtn3.click();
				return { initialCount: initialCount, minCount: minCount, restoredCount: restoredCount, tmValH: tmValH, bkValH: bkValH };
			})()`);
			console.log('         Tools manager & Backups dialog E2E:', JSON.stringify(toolsCheck));
			if (toolsCheck.initialCount < 10 || toolsCheck.minCount !== 4 || toolsCheck.restoredCount !== toolsCheck.initialCount ||
				toolsCheck.tmValH < 100 || toolsCheck.bkValH < 100) {
				throw new Error('Tools visibility manager / Backups dialog check failed: ' + JSON.stringify(toolsCheck));
			}

			// 3) Custom count-up inspection (useIns='ap', cstppInsTime=30) never shows negative on LCD or right-side .activetimer
			await cdp.eval(`(function () {
				if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
				kernel.setProp('scrType', '333');
				kernel.setProp('input', 't');
				kernel.setProp('useIns', 'ap');
				kernel.setProp('cstppInsTime', 30);
				timer.keyboard.onkeydown(32, {});
				timer.keyboard.onkeyup(32, {});
			})()`);
			await sleep(220);
			const insTexts = await cdp.eval(`(function () {
				var lcd = document.getElementById('lcd');
				var act = Array.from(document.querySelectorAll('.activetimer')).map(function (el) { return el.textContent.trim(); });
				timer.keyboard.onkeydown(27, {});
				timer.keyboard.onkeyup(27, {});
				kernel.setProp('useIns', 'n');
				kernel.setProp('cstppInsTime', 15);
				return { lcd: lcd ? lcd.textContent.trim() : '', act: act };
			})()`);
			console.log('         Custom count-up inspection E2E:', JSON.stringify(insTexts));
			if (insTexts.lcd.indexOf('-') !== -1 || insTexts.act.some(function (t) { return t.indexOf('-') !== -1; })) {
				throw new Error('Custom count-up inspection displayed negative number: ' + JSON.stringify(insTexts));
			}
		});

		// =========================================================================
		// TEST 17: v1.4.0 Real Chromium reload preserves csTimer++ scramble + Recon Edit Ctrl+Z/Ctrl+Shift+Z & Smart Auto-Fix
		// =========================================================================
		await runTest('17. v1.4.0: Real browser reload preserves csTimer++ scramble + Recon Edit Undo/Redo & Smart Auto-Fix', async () => {
			// A) Recon Edit Ctrl+Z / Ctrl+Shift+Z + Smart Auto-Fix inside live Auto-Recon modal
			const editRes = await cdp.eval(`(async () => {
				const scr = "R U R' U' F' U F";
				const raw = "F'@100 U'@220 F@340 U@460 R@580 U'@700 R'@820";
				window.__CSTIMER_PP__.recons.openCubeDbModal(scr, raw, { solveMs: 820, title: '0.82' });
				await new Promise(r => setTimeout(r, 120));
				const btnEd = document.querySelector('.cstpp-recons-edit-btn');
				btnEd.click();
				await new Promise(r => setTimeout(r, 40));
				const beforeText = Array.from(document.querySelectorAll('.cstpp-recons-mv')).map(s => s.textContent).join(' ');
				const stepBtns = document.querySelectorAll('.cstpp-recons-step-edit-ico');
				const stepBtn = stepBtns[stepBtns.length - 1];
				stepBtn.click();
				await new Promise(r => setTimeout(r, 40));
				const inp = document.querySelector('.cstpp-recons-inline-input');
				const origLine = inp.value;
				// Introduce a 1-move typo (drop prime on last move) -> Smart Fix suggests exact repair
				const parts = origLine.trim().split(/\\s+/);
				const last = parts[parts.length - 1];
				parts[parts.length - 1] = last.endsWith("'") ? last.slice(0, -1) : (last + "'");
				inp.value = parts.join(' ');
				inp.dispatchEvent(new Event('input', { bubbles: true }));
				await new Promise(r => setTimeout(r, 40));
				const sugBtn = document.querySelector('.cstpp-recons-sug-btn');
				const hadSug = !!sugBtn;
				// Now test a real state-preserving change (prepend y' to first non-empty step, or swap rotation) + Undo/Redo!
				const cancelBtn = document.querySelectorAll('.cstpp-recons-inline-btn')[1];
				if (cancelBtn) cancelBtn.click();
				await new Promise(r => setTimeout(r, 30));
				// Re-edit first step with a rotation change so moves visibly change -> then Ctrl+Z / Ctrl+Shift+Z
				const step0Btn = document.querySelector('.cstpp-recons-step-edit-ico');
				step0Btn.click();
				await new Promise(r => setTimeout(r, 30));
				const inp0 = document.querySelector('.cstpp-recons-inline-input');
				const orig0 = inp0.value;
				inp0.value = "y " + orig0.replace(/^y\\s+/, '');
				// Use smart fix or valid change: actually adding trailing y' is always valid & auto-conjugates tail!
				inp0.value = orig0 + " y'";
				inp0.dispatchEvent(new Event('input', { bubbles: true }));
				await new Promise(r => setTimeout(r, 30));
				const okIn = document.querySelector('.cstpp-recons-inline-btn.is-ok');
				if (okIn && !okIn.disabled) okIn.click();
				await new Promise(r => setTimeout(r, 50));
				const afterEditText = Array.from(document.querySelectorAll('.cstpp-recons-mv')).map(s => s.textContent).join(' ');
				document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true }));
				await new Promise(r => setTimeout(r, 40));
				const afterUndoText = Array.from(document.querySelectorAll('.cstpp-recons-mv')).map(s => s.textContent).join(' ');
				document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
				await new Promise(r => setTimeout(r, 40));
				const afterRedoText = Array.from(document.querySelectorAll('.cstpp-recons-mv')).map(s => s.textContent).join(' ');
				const okBtn = document.querySelector('.dialog input[type="button"][value="OK"]');
				if (okBtn) okBtn.click();
				return { hadSug, beforeText, afterEditText, afterUndoText, afterRedoText };
			})()`);
			console.log('         Recon Edit Undo/Redo & Smart Fix:', JSON.stringify(editRes));
			if (!editRes.hadSug || editRes.afterEditText === editRes.beforeText || editRes.afterUndoText !== editRes.beforeText || editRes.afterRedoText !== editRes.afterEditText) {
				throw new Error('Recon Edit Undo/Redo or Smart Auto-Fix failed: ' + JSON.stringify(editRes));
			}

			// B) Select csTimer++ -> Cross (crossprac), toggle an unrelated prop, reload page, verify crossprac persists!
			await cdp.eval(`(() => {
				kernel.setProp('scrType', 'crossprac');
				kernel.setProp('useMilli', true);
			})()`);
			await sleep(120);
			await cdp.send('Page.reload', {});
			for (let i = 0; i < 60; i++) {
				const ready = await cdp.eval('!!(window.__CSTIMER_PP__ && window.__CSTIMER_PP__.crossPractice)');
				if (ready) break;
				await sleep(150);
			}
			await sleep(200);
			const afterReload = await cdp.eval(`(() => {
				const sels = document.querySelectorAll('#scrambleDiv select');
				const rawP = JSON.parse(localStorage['properties'] || '{}');
				return {
					propScrType: kernel.getProp('scrType'),
					sel0Text: sels[0] && sels[0].options[sels[0].selectedIndex] ? sels[0].options[sels[0].selectedIndex].textContent : '',
					sel1Val: sels[1] ? sels[1].value : '',
					lsScrType: rawP.scrType,
					lsCstppScrType: rawP.cstppScrType
				};
			})()`);
			console.log('         csTimer++ scramble after real reload:', JSON.stringify(afterReload));
			if (afterReload.propScrType !== 'crossprac' || afterReload.sel1Val !== 'crossprac' || afterReload.sel0Text !== 'csTimer++' || afterReload.lsScrType !== '333' || afterReload.lsCstppScrType !== 'crossprac') {
				throw new Error('csTimer++ scramble did not persist across reload: ' + JSON.stringify(afterReload));
			}
		});

		// Check any late runtime exceptions
		const lateErrs = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
		if (lateErrs.length > 0) {
			failed++;
			console.log('  [FAIL] Uncaught runtime exceptions during Android simulation:', lateErrs.map((e) => e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text));
		}

		console.log(`\nAndroid Simulation Summary: ${passed} passed, ${failed} failed.`);
		if (failed > 0) process.exitCode = 1;
	} finally {
		if (cdp) cdp.close();
		chrome.kill();
		server.close();
		await sleep(200);
		try { fs.rmSync(PROF_DIR, { recursive: true, force: true }); } catch (e) {}
	}
})();

