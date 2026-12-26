// How big a file can the app take? Makes a CSV of N rows, opens it in the built site in headless Chrome, draws charts from it and saves it, and prints
// how long each step took and the most memory the page's process used.
//   npx vite build && node scripts/big-file.mjs 1000000 [folder of the built site, default dist] [seconds before giving up, default 80]
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { preview } from 'vite';
import { connect } from './film/cdp.mjs';

const rows = Number(process.argv[2] ?? 1_000_000);
const outDir = resolve(process.argv[3] ?? 'dist');
const limit = Number(process.argv[4] ?? 80) * 1000;
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 5391, DEBUG = 9391, KEEP_FREE = 250e6; // stop before the computer runs out of memory
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'odx-big-'));

// Eight columns like a shop's sales: a date, three texts, whole numbers and money.
const file = join(dir, 'sales.csv');
const fd = openSync(file, 'w');
writeSync(fd, 'Order ID,Day,City,Product,Channel,Quantity,Price,Amount\n');
const cities = ['Mumbai', 'Delhi', 'Chennai', 'Pune', 'Kolkata', 'Jaipur', 'Kochi', 'Surat'], products = Array.from({ length: 40 }, (_, i) => `Product ${i + 1}`), channels = ['Shop', 'Web', 'Phone'];
for (let i = 0, part = ''; i < rows; i++) {
  const day = new Date(Date.UTC(2022, 0, 1 + ((i * 7919) % 1400))).toISOString().slice(0, 10), q = 1 + (i % 9), p = 50 + ((i * 37) % 95000) / 100;
  part += `${i + 1},${day},${cities[(i * 31) % 8]},${products[(i * 17) % 40]},${channels[i % 3]},${q},${p.toFixed(2)},${(q * p).toFixed(2)}\n`;
  if (i % 50_000 === 49_999 || i === rows - 1) { writeSync(fd, part); part = ''; }
}
closeSync(fd);
console.log(`${rows.toLocaleString('en')} rows, 8 columns, ${(statSync(file).size / 1e6).toFixed(0)} MB; ${(freemem() / 1e9).toFixed(1)} GB of memory free`);

const server = await preview({ root: process.cwd(), logLevel: 'error', build: { outDir }, preview: { port: PORT, strictPort: true } });
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${join(dir, 'profile')}`,
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1', '--window-size=1600,900', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let peak = 0, done = false;
const end = async (code) => {
  if (done) return;
  done = true;
  console.log(`most memory used by the page: ${peak ? `${(peak / 1e9).toFixed(1)} GB` : 'not measured'}`);
  chrome.kill();
  await wait(1500);
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { console.log(`left behind: ${dir}`); }
  process.exit(code);
};
const started = Date.now();
const measure = () => {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${chrome.pid}" | Where-Object { $_.CommandLine -match 'type=renderer' } | ForEach-Object { $_.PeakWorkingSetSize }`], { encoding: 'utf8' });
    peak = Math.max(peak, ...out.split(/\s+/).filter(Boolean).map((k) => Number(k) * 1024)); // the peak comes in kilobytes
  } catch { /* Windows only */ }
};
process.on('uncaughtException', (e) => { console.log(`stopped: ${e.message}`); measure(); void end(1); });
setInterval(() => {
  const why = Date.now() - started > limit ? `not finished after ${limit / 1000} seconds` : freemem() < KEEP_FREE ? 'the computer is nearly out of memory' : '';
  if (why && !done) { console.log(`stopped: ${why}`); measure(); void end(1); }
}, 1000);

let t;
while (!t) { try { t = await connect(DEBUG); } catch { await wait(200); } }
await t.send('Page.enable');
await t.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
await t.send('Page.addScriptToEvaluateOnNewDocument', { source: "for (const s of ['start','build','layout']) localStorage.setItem('odx-guide:'+s,'1'); delete window.showSaveFilePicker" });
await t.send('Page.navigate', { url: server.resolvedUrls.local[0] });
const until = async (js) => {
  for (;;) {
    if (await t.run(js).catch(() => false)) return;
    const wrong = await t.run("document.querySelector('[role=alert]')?.textContent ?? ''").catch(() => '');
    if (wrong) throw new Error(`the app says: ${wrong}`);
    await wait(100);
  }
};
const timed = async (what, act, js) => { const from = Date.now(); await act(); await until(js); console.log(`${what}: ${((Date.now() - from) / 1000).toFixed(1)} s`); };
const button = (name) => `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim() === ${JSON.stringify(name)})`;

const input = "[...document.querySelectorAll('input[type=file]')].findIndex((i) => i.accept.includes('.csv'))";
await until(`${input} >= 0`);
await timed('open', async () => {
  const { root } = await t.send('DOM.getDocument');
  const { nodeIds } = await t.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
  await t.send('DOM.setFileInputFiles', { nodeId: nodeIds[await t.run(input)], files: [file] });
}, `!!document.querySelector('.odx-shell') && !!${button('Report')}`);
await t.run(`${button('Report')}.click()`);
await until("!!document.querySelector('.odx-getstarted__suggest')");
await timed('first charts', () => t.run("document.querySelector('.odx-getstarted__suggest').click()"),
  "document.querySelectorAll('.odx-shell__stage [data-visual]').length > 2 && document.querySelectorAll('.odx-shell__stage canvas, .odx-shell__stage svg').length > 0 && !document.querySelector('.odx-shell__stage [aria-busy=true], .odx-shell__stage .odx-spinner, .odx-shell__stage .odx-skeleton')");
console.log(`visuals: ${await t.run("[...document.querySelectorAll('.odx-shell__stage [data-visual]')].map((v) => v.getAttribute('aria-label')).join('; ')")}`);
measure();
await timed('save', () => t.run(`${button('Save')}.click()`), `!!${button('Save')} && [...document.querySelectorAll('.odx-shell *')].some((e) => e.children.length === 0 && e.textContent.trim() === 'Saved')`);
let odx;
for (let i = 0; i < 100 && !odx; i++) { odx = readdirSync(dir).find((f) => f.endsWith('.odx')); if (!odx) await wait(100); }
const saved = odx ? `${(statSync(join(dir, odx)).size / 1e6).toFixed(0)} MB` : 'file not found';
console.log(`saved file: ${saved}`);
measure();
await end(0);
