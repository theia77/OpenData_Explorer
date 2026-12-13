// Re-makes the "How to use" video (public/demo/) from the real app with made-up data.
//   npm run build && npx vite preview --port 5199    (leave running)
//   node scripts/record-demo.mjs http://localhost:5199/
// Needs Node 22+ and Chrome. Chrome runs hidden on a fresh, empty profile, so nothing personal can appear.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const url = process.argv[2] ?? 'http://localhost:5199/';
const chromePath = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out = 'public/demo';
const [W, H, PORT] = [1280, 720, 9334];
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const work = mkdtempSync(join(tmpdir(), 'odx-demo-'));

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

const chrome = spawn(chromePath, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(work, 'profile')}`,
  `--window-size=${W},${H}`, '--hide-scrollbars', '--mute-audio', '--no-first-run', '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });

const giveUp = setTimeout(() => { console.error('took too long'); chrome.kill(); process.exit(1); }, 200000);

try {
  let tab;
  for (let i = 0; !tab; i += 1) {
    try { tab = await connect(PORT); } catch (e) { if (i > 50) throw e; await wait(200); }
  }
  await tab.send('Page.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.navigate', { url });
  await wait(2500);
  // Light theme and no first-run tips, so the video shows only the app.
  await tab.run("localStorage.setItem('odx-theme','light'); ['start','build','layout'].forEach(s => localStorage.setItem('odx-guide:' + s, '1'))");
  await tab.send('Page.navigate', { url });
  await wait(3000);
  await tab.run(`(() => {
    const dot = document.createElement('div');
    dot.id = 'demo-pointer';
    dot.style.cssText = 'position:fixed;left:640px;top:420px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:2px solid #252423;background:rgba(242,200,17,.55);z-index:99999;pointer-events:none;transition:left .6s ease,top .6s ease,transform .15s';
    document.body.append(dot);
  })()`);

  const frames = [];
  tab.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ data, at: metadata.timestamp });
    void tab.send('Page.screencastFrameAck', { sessionId });
  });
  await tab.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: W, maxHeight: H });
  const started = Date.now();
  const cues = [];
  const say = (text) => { console.log(text); cues.push({ at: (Date.now() - started) / 1000, text }); };

  /** Glides the pointer to what `find` returns, then clicks it for real. */
  async function click(find, after = 900) {
    const at = await tab.run(`(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!at) throw new Error(`Nothing to click: ${find}`);
    await tab.run(`Object.assign(document.getElementById('demo-pointer').style, { left: '${at.x}px', top: '${at.y}px' })`);
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await wait(750);
    for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await wait(after);
  }
  const button = (name) => `[...document.querySelectorAll('button,[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]')].find(e => e.offsetParent !== null && (e.innerText.trim() === ${JSON.stringify(name)} || e.getAttribute('aria-label') === ${JSON.stringify(name)}))`;
  const field = (name) => `[...document.querySelectorAll('input[type=checkbox]')].find(c => c.closest('li,label,[role=treeitem],div').textContent.trim() === ${JSON.stringify(name)})`;
  const bar = `[...document.querySelectorAll('svg path')].filter(p => { const r = p.getBoundingClientRect(); return r.width > 30 && r.width < 90 && r.height > 40; })[0]`;

  say('Open a CSV or Excel file. It is read on your own device.');
  await wait(2000);
  const csv = makeData();
  const { root } = await tab.send('DOM.getDocument', {});
  const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
  await tab.send('DOM.setFileInputFiles', { nodeId: nodeIds[0], files: [csv] });
  await tab.run(`new Promise((ok) => { const t = setInterval(() => { if (${button('Suggest charts from my data')}) { clearInterval(t); ok(); } }, 100); })`);
  say('Let the app suggest a page of charts.');
  await wait(1500);
  await click(button('Suggest charts from my data'), 3500);
  say('Click a bar to filter the whole page. Click it again to clear.');
  await click(bar, 2800);
  await click(bar, 1500);
  say('Add a page, tick the fields you want to see, and pick a chart type.');
  await click(button('New page'), 1200);
  await click(field('Product'), 1200);
  await click(field('Sales'), 1500);
  await click(button('Column chart'), 3000);
  say('Change the colours on the Design tab.');
  await click(button('Page 1'), 1500);
  await click(button('Design'), 800);
  await click(button('Report theme'), 900);
  await click(button('Earth'), 2500);
  say('Save keeps a file. Sign in to open it on your other devices, or to share it.');
  await click(`[...document.querySelectorAll('[role=tab]')].find(e => e.innerText.trim() === 'Home')`, 800);
  await tab.run(`Object.assign(document.getElementById('demo-pointer').style, { left: '1085px', top: '24px' })`);
  await wait(4000);
  const length = (Date.now() - started) / 1000;

  console.log(`captured ${frames.length} frames`);
  await tab.send('Page.stopScreencast');
  console.log('screencast stopped');
  // The last frame is the poster: asking headless Chrome for a screenshot after a screencast can hang.
  const poster = frames.at(-1).data;

  // Replay the captured frames onto a canvas at their own pace and let Chrome encode it.
  const first = frames[0].at;
  // Encoded in the app's own page: leaving it would raise its "unsaved work" warning and stall.
  await tab.run('window.frames_ = []');
  for (let i = 0; i < frames.length; i += 20) {
    const batch = frames.slice(i, i + 20).map((f) => ({ at: (f.at - first) * 1000, data: f.data }));
    await tab.run(`window.frames_.push(...${JSON.stringify(batch)})`);
  }
  console.log('encoding');
  const video = await tab.run(`(async () => {
    // One picture in memory at a time: hundreds of decoded frames would not fit.
    const frames = window.frames_;
    const decode = async (f) => createImageBitmap(await (await fetch('data:image/jpeg;base64,' + f.data)).blob());
    let shown = await decode(frames[0]);
    const canvas = Object.assign(document.createElement('canvas'), { width: ${W}, height: ${H} });
    const pen = canvas.getContext('2d');
    pen.drawImage(shown, 0, 0, ${W}, ${H});
    const type = ['video/mp4;codecs=avc1.640028', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    if (!type) throw new Error('This Chrome cannot record MP4.');
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: type, videoBitsPerSecond: 1200000 });
    const parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((ok) => { recorder.onstop = ok; });
    recorder.start();
    const t0 = performance.now();
    let next = 1;
    while (performance.now() - t0 < ${Math.round(length * 1000)}) {
      const now = performance.now() - t0;
      let due = -1;
      while (next < frames.length && frames[next].at <= now) due = next++;
      if (due >= 0) {
        const image = await decode(frames[due]);
        shown.close();
        shown = image;
      }
      pen.drawImage(shown, 0, 0, ${W}, ${H});
      await new Promise((ok) => setTimeout(ok, 40));
    }
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  })()`);

  const stamp = (s) => new Date(Math.round(s * 1000)).toISOString().slice(14, 23);
  const vtt = cues.map((c, i) => `${stamp(c.at)} --> ${stamp(cues[i + 1]?.at ?? length)}\n${c.text}\n`).join('\n');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'demo.mp4'), Buffer.from(video, 'base64'));
  writeFileSync(join(out, 'poster.jpg'), Buffer.from(poster, 'base64'));
  writeFileSync(join(out, 'demo.vtt'), `WEBVTT\n\n${vtt}`);
  console.log(`${out}: ${length.toFixed(1)} s, ${frames.length} frames, ${(video.length * 0.75 / 1024 / 1024).toFixed(1)} MB`);
  console.log(vtt);
  tab.close();
} finally {
  clearTimeout(giveUp);
  chrome.kill();
}
