// Drives the real app (made-up data and account, fresh hidden Chrome profile) through the actions in scenes.json and keeps
// every changed frame at 2x. Run build.mjs first.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';
import { connect } from './cdp.mjs';
import { CHROME, WORK } from './paths.mjs';

const scenes = JSON.parse(readFileSync(join(import.meta.dirname, 'scenes.json'), 'utf8'));
const cap = join(WORK, 'cap');
rmSync(cap, { recursive: true, force: true });
mkdirSync(cap, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'odx-film-'));
const [W, H, PORT] = [1280, 720, 9336];
const url = 'http://localhost:5199/';
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

const ITEMS = [
  ['Notebook', 'Stationery', 80, 'Paper Lane'], ['Pen set', 'Stationery', 150, 'Paper Lane'], ['Backpack', 'Bags', 1200, 'Hill & Co'],
  ['Laptop sleeve', 'Bags', 700, 'Hill & Co'], ['Water bottle', 'Home', 350, 'Clearwater'], ['Desk lamp', 'Home', 900, 'Bright House'],
  ['Planner', 'Stationery', 260, 'Paper Lane'], ['Tote bag', 'Bags', 420, 'Hill & Co'],
];
/** Made-up shop sales, the same every time. */
function makeFiles() {
  let seed = 7;
  const rand = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const regions = ['North', 'North', 'North', 'North', 'North', 'South', 'South', 'East', 'West', 'West', 'West', 'West'];
  const rows = ['Order date,Region,Category,Product,Units,Sales'];
  for (let i = 0; i < 600; i += 1) {
    const [item, category, price] = ITEMS[rand(ITEMS.length)];
    const units = 1 + rand(9);
    const day = new Date(Date.UTC(2026, 0, 1 + rand(334))).toISOString().slice(0, 10);
    rows.push(`${day},${regions[rand(regions.length)]},${category},${item},${units},${units * price}`);
  }
  const sales = join(work, 'shop sales.csv');
  const products = join(work, 'products.csv');
  writeFileSync(sales, rows.join('\n'));
  writeFileSync(products, ['Product,Supplier,List price', ...ITEMS.map(([item, , price, by]) => `${item},${by},${price}`)].join('\n'));
  return { sales, products };
}

/** Finds what a storyboard target names; runs inside the page. */
function find(target) {
  const [kind, ...rest] = target.split(':');
  const name = rest.join(':');
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const named = (e) => e.innerText?.trim() === name || e.getAttribute('aria-label') === name;
  const among = (selector) => [...document.querySelectorAll(selector)].filter(shown);
  switch (kind) {
    case 'css': return among(name)[0];
    case 'tab': return among('[role=tab]').find(named);
    case 'dialog': return among('[role=dialog] button').filter(named).at(-1);
    case 'field': return [...document.querySelectorAll('input[type=checkbox]')].find((c) => c.closest('li,label,[role=treeitem],div').textContent.trim() === name);
    case 'tile': return among('button,label,a,[role=button]').find((e) => e.innerText.includes(name));
    case 'bar': return [...document.querySelectorAll('svg path')].find((p) => { const r = p.getBoundingClientRect(); return r.width > 30 && r.width < 90 && r.height > 40; });
    default: return among('button,[role=button],[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]').find(named);
  }
}
/** Sets a field the way typing does, so that React notices. */
function put(target, value) {
  const field = find(target);
  const proto = { TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement }[field.tagName] ?? HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(field, value);
  field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

const server = await preview({ root: join(WORK), logLevel: 'error', configFile: false, build: { outDir: 'app' }, preview: { port: 5199, strictPort: true } });
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(work, 'profile')}`,
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1', // nothing leaves this computer
  `--window-size=${W},${H}`, '--force-device-scale-factor=2', '--hide-scrollbars', '--mute-audio', '--no-first-run', 'about:blank',
], { stdio: 'ignore' });
const giveUp = setTimeout(() => { console.error('took too long'); chrome.kill(); process.exit(1); }, 480000);
let tab;

try {
  for (let i = 0; !tab; i += 1) {
    try { tab = await connect(PORT); } catch (e) { if (i > 100) throw e; await wait(200); }
  }
  await tab.send('Page.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `${find}; ${put};
    localStorage.setItem('odx-theme', 'light'); localStorage.setItem('odx-account', 'film');
    for (const s of ['start', 'build', 'layout']) localStorage.setItem('odx-guide:' + s, '1');` });
  await tab.send('Page.navigate', { url });
  await wait(5000);
  await tab.run("document.head.insertAdjacentHTML('beforeend', '<style>.odx-landing__footer{visibility:hidden}</style>')");

  const frames = [];
  const events = {};
  const now = () => Date.now() / 1000;
  tab.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = `f${String(frames.length).padStart(5, '0')}.jpg`;
    writeFileSync(join(cap, file), Buffer.from(data, 'base64'));
    frames.push({ file, at: metadata.timestamp });
    void tab.send('Page.screencastFrameAck', { sessionId });
  });
  await tab.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W * 2, maxHeight: H * 2 });
  /** The screencast can miss the last change: force one more frame once the page has settled. */
  const settle = async () => {
    for (const opacity of ['0.999', '']) { await tab.run(`document.body.style.opacity = '${opacity}'`); await wait(300); }
  };
  await settle();
  await wait(600);

  const run = (fn, ...args) => tab.run(`${fn}(${args.map((a) => JSON.stringify(a)).join(',')})`);
  const where = (target) => tab.run(`(() => { const e = find(${JSON.stringify(target)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const until = async (target) => {
    for (let i = 0; i < 100; i += 1) { const at = await where(target); if (at) return at; await wait(100); }
    throw new Error(`Not on the page: ${target}`);
  };
  const mouse = (type, at, extra = {}) => tab.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...extra });
  const left = { button: 'left', buttons: 1, clickCount: 1 };
  const press = async (at) => { await mouse('mousePressed', at, left); await mouse('mouseReleased', at, left); };
  const files = makeFiles();

  /** Changes that are not shown as a click of their own. */
  async function prepare({ click = [], fill, text, key, relate, arrive, top }) {
    if (top) await tab.run('scrollTo(0, 0)');
    for (const target of click) { await press(await until(target)); await wait(1200); }
    if (fill) await run('put', fill, text);
    if (key) for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: 27 });
    if (relate) {
      for (const [side, table] of [['Many', 'shop sales'], ['One', 'products']]) {
        await run('put', `css:[aria-label="${side} side table"]`, table);
        await wait(200);
        await run('put', `css:[aria-label="${side} side column"]`, 'Product');
        await wait(200);
      }
    }
    if (arrive) await tab.run("window.dispatchEvent(new Event('film-arrive'))");
    await wait(500);
    await settle();
  }

  async function perform(action) {
    const { id, do: how, target, text } = action;
    const pre = now();
    if (action.before) await prepare(action.before);
    const at = await until(target);
    if (how !== 'import') await mouse('mouseMoved', at);
    await wait(150);
    const event = { pre, at: now(), ...at };
    events[id] = event;
    if (how === 'click') await press(at);
    if (how === 'import') {
      const { root } = await tab.send('DOM.getDocument', {});
      const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file][accept*=csv]' });
      await tab.send('DOM.setFileInputFiles', { nodeId: nodeIds[0], files: [files[action.file]] });
      await until(action.settle);
    }
    if (how === 'scroll') {
      // Filmed slower than it plays, so that there are enough frames for a smooth picture.
      event.speed = 3;
      await tab.run(`new Promise((done) => {
        const length = ${action.seconds * 3000}, begin = performance.now(), end = document.documentElement.scrollHeight - innerHeight;
        const step = () => {
          const p = Math.min(1, (performance.now() - begin) / length);
          scrollTo(0, end * p * p * (3 - 2 * p));
          if (p < 1) requestAnimationFrame(step); else done(true);
        };
        step();
      })`);
      event.end = now();
    }
    if (how === 'fill') await run('put', target, text);
    if (how === 'type') {
      await press(at);
      if (action.clear) await run('put', target, '');
      for (const letter of text) { await tab.send('Input.insertText', { text: letter }); await wait(30); }
      await wait(150);
      event.end = now();
    }
    if (how === 'drag') {
      const [dx, dy] = action.by;
      const from = { x: at.x + (action.from?.[0] ?? 0), y: at.y + (action.from?.[1] ?? 0) };
      Object.assign(event, from, { x2: from.x + dx, y2: from.y + dy });
      await mouse('mouseMoved', from);
      await mouse('mousePressed', from, left);
      event.at = now();
      for (let i = 1; i <= 24; i += 1) {
        const p = i / 24;
        const e = p * p * (3 - 2 * p);
        await mouse('mouseMoved', { x: from.x + dx * e, y: from.y + dy * e }, { button: 'left', buttons: 1 });
        await wait(25);
      }
      event.end = now();
      await mouse('mouseReleased', { x: from.x + dx, y: from.y + dy }, left);
    }
    await wait(action.wait ?? 800);
    await settle();
    console.log(`${id} ${(now() - pre).toFixed(1)}s`);
  }

  for (const scene of scenes) for (const action of scene.actions) await perform(action);
  await wait(400);
  await tab.send('Page.stopScreencast');
  writeFileSync(join(cap, 'capture.json'), JSON.stringify({ width: W, height: H, frames, events }, null, 1));
  console.log(`${frames.length} frames`);
} catch (e) {
  if (tab) {
    const { data } = await tab.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    writeFileSync(join(cap, 'failed.jpg'), Buffer.from(data, 'base64'));
    console.error(`${e.message}\nThe page at that moment: ${join(cap, 'failed.jpg')}`);
    process.exitCode = 1;
  } else throw e;
} finally {
  clearTimeout(giveUp);
  tab?.close();
  chrome.kill();
  await server.close();
}
