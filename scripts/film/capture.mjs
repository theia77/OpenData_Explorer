// Drives the real app (made-up data, fresh hidden Chrome profile) and keeps every changed frame at 2x.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './cdp.mjs';
import { CHROME, WORK } from './paths.mjs';

const cap = join(WORK, 'cap');
rmSync(cap, { recursive: true, force: true });
mkdirSync(cap, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'odx-film-'));
const [W, H, PORT] = [1280, 720, 9336];
const url = 'http://localhost:5199/';
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Made-up shop sales, the same every time. */
function makeData() {
  let seed = 7;
  const rand = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const regions = ['North', 'North', 'North', 'North', 'North', 'South', 'South', 'East', 'West', 'West', 'West', 'West'];
  const items = [['Notebook', 'Stationery', 80], ['Pen set', 'Stationery', 150], ['Backpack', 'Bags', 1200], ['Laptop sleeve', 'Bags', 700], ['Water bottle', 'Home', 350], ['Desk lamp', 'Home', 900]];
  const rows = ['Order date,Region,Category,Product,Units,Sales'];
  for (let i = 0; i < 600; i += 1) {
    const [item, category, price] = items[rand(items.length)];
    const units = 1 + rand(9);
    const day = new Date(Date.UTC(2026, 0, 1 + rand(334))).toISOString().slice(0, 10);
    rows.push(`${day},${regions[rand(regions.length)]},${category},${item},${units},${units * price}`);
  }
  const file = join(work, 'shop sales.csv');
  writeFileSync(file, rows.join('\n'));
  return file;
}

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(work, 'profile')}`,
  `--window-size=${W},${H}`, '--force-device-scale-factor=2', '--hide-scrollbars', '--mute-audio', '--no-first-run', 'about:blank',
], { stdio: 'ignore' });
const giveUp = setTimeout(() => { console.error('took too long'); chrome.kill(); process.exit(1); }, 240000);

try {
  let tab;
  for (let i = 0; !tab; i += 1) {
    try { tab = await connect(PORT); } catch (e) { if (i > 100) throw e; await wait(200); }
  }
  await tab.send('Page.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await tab.send('Page.navigate', { url });
  await wait(2500);
  await tab.run("localStorage.setItem('odx-theme','light'); ['start','build','layout'].forEach(s => localStorage.setItem('odx-guide:' + s, '1'))");
  await tab.send('Page.navigate', { url });
  await wait(4000);
  await tab.run("document.head.insertAdjacentHTML('beforeend', '<style>.odx-landing__footer{visibility:hidden}</style>')");

  const frames = [];
  const events = {};
  const now = () => Date.now() / 1000;
  tab.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = `f${String(frames.length).padStart(4, '0')}.jpg`;
    writeFileSync(join(cap, file), Buffer.from(data, 'base64'));
    frames.push({ file, at: metadata.timestamp });
    void tab.send('Page.screencastFrameAck', { sessionId });
  });
  await tab.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W * 2, maxHeight: H * 2 });
  // A frame only arrives when something changes: nudge the page so the opening screen is recorded.
  await tab.run("document.body.style.opacity = '0.999'");
  await wait(600);
  await tab.run("document.body.style.opacity = ''");
  await wait(900);

  /** The screencast can miss the last change: force one more frame once the page has settled. */
  const settle = async () => {
    for (const opacity of ['0.999', '']) { await tab.run(`document.body.style.opacity = '${opacity}'`); await wait(350); }
  };

  const where = (find) => tab.run(`(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const button = (name) => `[...document.querySelectorAll('button,[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]')].find(e => e.offsetParent !== null && (e.innerText.trim() === ${JSON.stringify(name)} || e.getAttribute('aria-label') === ${JSON.stringify(name)}))`;
  const field = (name) => `[...document.querySelectorAll('input[type=checkbox]')].find(c => c.closest('li,label,[role=treeitem],div').textContent.trim() === ${JSON.stringify(name)})`;
  const bar = `[...document.querySelectorAll('svg path')].filter(p => { const r = p.getBoundingClientRect(); return r.width > 30 && r.width < 90 && r.height > 40; })[0]`;

  /** Clicks what `find` returns and remembers where and when. */
  async function click(id, find, after) {
    const at = await where(find);
    if (!at) throw new Error(`Nothing to click for ${id}: ${find}`);
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await wait(150);
    events[id] = { at: now(), ...at };
    for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await wait(after);
    await settle();
  }

  const openAt = await where(`[...document.querySelectorAll('button,label,[role=button]')].find(e => e.offsetParent !== null && /open|choose|browse/i.test(e.innerText))`)
    ?? { x: W / 2, y: H / 2 };
  const csv = makeData();
  const { root } = await tab.send('DOM.getDocument', {});
  const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
  events.open = { at: now(), ...openAt };
  await tab.send('DOM.setFileInputFiles', { nodeId: nodeIds[0], files: [csv] });
  await tab.run(`new Promise((ok) => { const t = setInterval(() => { if (${button('Suggest charts from my data')}) { clearInterval(t); ok(); } }, 100); })`);
  await wait(1800);
  await settle();
  await click('suggest', button('Suggest charts from my data'), 4000);
  await click('bar', bar, 3000);
  await click('unbar', bar, 2500);
  await click('newPage', button('New page'), 1800);
  await click('product', field('Product'), 1800);
  await click('sales', field('Sales'), 2000);
  await click('column', button('Column chart'), 3000);
  await click('page1', button('Page 1'), 2500);
  await click('design', button('Design'), 1200);
  await click('theme', button('Report theme'), 1400);
  await click('earth', button('Earth'), 3000);
  await click('home', `[...document.querySelectorAll('[role=tab]')].find(e => e.innerText.trim() === 'Home')`, 1500);
  events.save = { at: now(), ...(await where(button('Save'))) };
  await wait(400);
  events.signin = { at: now(), ...(await where(button('Sign in')) ?? events.save) };
  await wait(800);
  await tab.send('Page.stopScreencast');
  writeFileSync(join(cap, 'capture.json'), JSON.stringify({ width: W, height: H, frames, events }, null, 1));
  console.log(`${frames.length} frames`);
  console.log(events);
  tab.close();
} finally {
  clearTimeout(giveUp);
  chrome.kill();
}
