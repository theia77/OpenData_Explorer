// Re-makes the "How to use" video (public/demo/) from the real app with made-up data.
//   npm run build && npx vite preview --port 5199    (leave running)
//   node scripts/record-demo.mjs http://localhost:5199/
// The steps are read aloud by the Windows voice and also written as captions.
// Needs Windows, Node 22+ and Chrome. Chrome runs hidden on a fresh, empty profile, so nothing personal can appear.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

/** What is said and captioned, in order. */
const lines = [
  'Open a CSV or Excel file. It is read on your own device.',
  'Let the app suggest a page of charts.',
  'Click a bar to filter the whole page. Click it again to clear.',
  'Add a page, tick the fields you want to see, and pick a chart type.',
  'Change the colours on the Design tab.',
  'Save keeps a file. Sign in to open it on your other devices, or to share it.',
];

/** Each line as a sound clip, made by the voice that comes with Windows. */
function makeSpeech() {
  writeFileSync(join(work, 'lines.txt'), lines.join('\n'));
  const script = `Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SelectVoice('Microsoft Zira Desktop')
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(44100, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$i = 0
foreach ($line in Get-Content -LiteralPath (Join-Path $env:ODX_WORK 'lines.txt')) {
  $voice.SetOutputToWaveFile((Join-Path $env:ODX_WORK "line$i.wav"), $format)
  $voice.Speak($line)
  $i++
}
$voice.Dispose()`;
  const made = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, ODX_WORK: work }, stdio: 'inherit' });
  if (made.status !== 0) throw new Error('The speech could not be made.');
  return lines.map((_, i) => {
    const wav = readFileSync(join(work, `line${i}.wav`));
    const seconds = (wav.length - wav.indexOf('data') - 8) / wav.readUInt32LE(wav.indexOf('fmt ') + 16);
    return { data: wav.toString('base64'), seconds };
  });
}
const speech = makeSpeech();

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
  const now = () => (Date.now() - started) / 1000;
  /** Lets the line being spoken finish before going on. */
  const spoken = async (gap) => {
    const last = cues.at(-1);
    if (last) await wait(Math.max(0, (last.at + speech[cues.length - 1].seconds + gap - now()) * 1000));
  };
  const say = async () => {
    await spoken(0.3);
    const text = lines[cues.length];
    console.log(text);
    cues.push({ at: now(), text });
  };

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

  await say();
  await wait(2000);
  const csv = makeData();
  const { root } = await tab.send('DOM.getDocument', {});
  const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
  await tab.send('DOM.setFileInputFiles', { nodeId: nodeIds[0], files: [csv] });
  await tab.run(`new Promise((ok) => { const t = setInterval(() => { if (${button('Suggest charts from my data')}) { clearInterval(t); ok(); } }, 100); })`);
  await say();
  await wait(1500);
  await click(button('Suggest charts from my data'), 3500);
  await say();
  await click(bar, 2800);
  await click(bar, 1500);
  await say();
  await click(button('New page'), 1200);
  await click(field('Product'), 1200);
  await click(field('Sales'), 1500);
  await click(button('Column chart'), 3000);
  await say();
  await click(button('Page 1'), 1500);
  await click(button('Design'), 800);
  await click(button('Report theme'), 900);
  await click(button('Earth'), 2500);
  await say();
  await click(`[...document.querySelectorAll('[role=tab]')].find(e => e.innerText.trim() === 'Home')`, 800);
  await tab.run(`Object.assign(document.getElementById('demo-pointer').style, { left: '1085px', top: '24px' })`);
  await wait(1500);
  await spoken(1);
  const length = now();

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
  await tab.run(`window.speech_ = ${JSON.stringify(speech.map((s, i) => ({ data: s.data, at: cues[i].at })))}`);
  const video = await tab.run(`(async () => {
    // One picture in memory at a time: hundreds of decoded frames would not fit.
    const frames = window.frames_;
    const decode = async (f) => createImageBitmap(await (await fetch('data:image/jpeg;base64,' + f.data)).blob());
    let shown = await decode(frames[0]);
    const canvas = Object.assign(document.createElement('canvas'), { width: ${W}, height: ${H} });
    const pen = canvas.getContext('2d');
    pen.drawImage(shown, 0, 0, ${W}, ${H});
    // AAC, so that the sound also plays on iPhones.
    const type = 'video/mp4;codecs=avc1.640028,mp4a.40.2';
    if (!MediaRecorder.isTypeSupported(type)) throw new Error('This Chrome cannot record MP4 with AAC sound.');
    const audio = new AudioContext();
    await audio.resume();
    const track = audio.createMediaStreamDestination();
    const clips = await Promise.all(window.speech_.map(async (s) => ({
      at: s.at, sound: await audio.decodeAudioData(await (await fetch('data:audio/wav;base64,' + s.data)).arrayBuffer()),
    })));
    const stream = new MediaStream([...canvas.captureStream(25).getVideoTracks(), ...track.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1200000, audioBitsPerSecond: 96000 });
    const parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((ok) => { recorder.onstop = ok; });
    recorder.start();
    const t0 = performance.now();
    const from = audio.currentTime;
    for (const { at, sound } of clips) {
      const source = audio.createBufferSource();
      source.buffer = sound;
      source.connect(track);
      source.start(from + at);
    }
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
