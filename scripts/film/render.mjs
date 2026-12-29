// Draws film.html frame by frame in hidden Chrome and hands the frames to ffmpeg.
//   node render.mjs            the whole film to out/video.mp4
//   node render.mjs 3 12.5     single stills at those seconds, to out/still-<t>.jpg
//   node render.mjs --page ad  draws ad.html instead, to out/ad-video.mp4 (stills: out/ad-still-<t>.jpg);
//                              with --wide after it, the horizontal one, to out/ad-wide-video.mp4
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { connect } from './cdp.mjs';
import { CHROME, ffmpeg, WORK } from './paths.mjs';

const args = process.argv.slice(2);
const name = args[0] === '--page' ? args.splice(0, 2)[1] : 'film';
const wide = args[0] === '--wide' && Boolean(args.shift());
const prefix = name === 'film' ? '' : `${name}-${wide ? 'wide-' : ''}`;
const page = join(import.meta.dirname, `${name}.html`);
const served = ['cap', 'out'].map((d) => join(WORK, d) + sep);
const mark = join(import.meta.dirname, '..', '..', 'public', 'icons', 'mark.svg');
const types = { '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]);
  const file = path === `/${name}.html` ? page : path === '/mark.svg' ? mark : resolve(WORK, `.${path}`);
  if ((file !== page && file !== mark && !served.some((d) => file.startsWith(d))) || !types[extname(file)]) { res.writeHead(403).end(); return; }
  try { const body = readFileSync(file); res.writeHead(200, { 'Content-Type': types[extname(file)] }).end(body); } catch { res.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const PORT = 9337;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'odx-render-'))}`,
  '--window-size=1920,1080', '--no-first-run', 'about:blank',
], { stdio: 'ignore' });

try {
  let tab;
  for (let i = 0; !tab; i += 1) {
    try { tab = await connect(PORT); } catch (e) { if (i > 100) throw e; await wait(200); }
  }
  await tab.send('Page.enable');
  await tab.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/${name}.html${wide ? '?wide' : ''}` });
  for (let i = 0; !(await tab.run('window.READY === true').catch(() => false)); i += 1) {
    if (i > 100) throw new Error('The film page did not load.');
    await wait(200);
  }
  const draw = async (t) => Buffer.from(await tab.run(`window.render(${t})`), 'base64');
  const stills = args.map(Number);
  if (stills.length) {
    for (const t of stills) writeFileSync(join(WORK, 'out', `${prefix}still-${t}.jpg`), await draw(t));
  } else {
    const FPS = 30;
    const total = await tab.run('window.TOTAL ?? null') ?? JSON.parse(readFileSync(join(WORK, 'out', 'timeline.json'), 'utf8')).total;
    const count = Math.round(total * FPS);
    const ff = spawn(ffmpeg, [
      '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', join(WORK, 'out', `${prefix}video.mp4`),
    ], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = once(ff, 'close');
    for (let f = 0; f < count; f += 1) {
      if (!ff.stdin.write(await draw(f / FPS))) await once(ff.stdin, 'drain');
      if (f % 150 === 0) console.log(`${f}/${count}`);
    }
    ff.stdin.end();
    const [code] = await done;
    if (code !== 0) throw new Error(`ffmpeg failed (${code})`);
    console.log('video done');
  }
  tab.close();
} finally {
  chrome.kill();
  server.close();
}
