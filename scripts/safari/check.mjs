// Does the app work in Safari? Drives the built site (dist/) through opening files, drawing every kind of visual, saving and exporting.
//   node scripts/safari/check.mjs mac|iphone|ipad   on a Mac, with `sudo safaridriver --enable` done and, for the last two, a simulator started
//   node scripts/safari/check.mjs chrome            on any computer, to try this script itself (CHROME: where Chrome is)
//   node scripts/safari/check.mjs mac-app|iphone-app|ipad-app   the apps instead of the site, built with `--features check` and, for the last two,
//                                                               started in a simulator (MAC_APP: the program inside the .app)
// A further word runs half of it: `use` (one page, everything in it) or `fresh` (the page read anew, again and again); or the name of one part of `fresh`, such as `Back`.
// Every finding is one line; on GitHub it is also a note on the run. Pictures and exported files go to safari-out/.
import { execFileSync, spawn } from 'node:child_process';
import { connect as dial } from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';

const on = process.argv[2] ?? 'mac';
const phone = on.startsWith('iphone');
const app = on.endsWith('-app');
const macApp = on === 'mac-app';
const half = process.argv[3];
const FRESH = ['reloaded six times', 'six new addresses', 'Back'];
const PORT = 5395, DRIVER = 4445;
const out = 'safari-out';
mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const fine = []; // GitHub shows ten notes of a step, so the apps' findings go in one
const say = (ok, what) => {
  if (!ok) bad++;
  if (ok && app) fine.push(what.replaceAll('\n', ' '));
  console.log(process.env.GITHUB_ACTIONS && !(ok && app) ? `::${ok ? 'notice' : 'error'} title=${on}::${what.replaceAll('\n', ' ')}` : `${ok ? 'ok ' : 'BAD'} ${what}`);
};

const began = Date.now();
const server = app ? undefined : await preview({ root: process.cwd(), logLevel: 'error', preview: { port: PORT, strictPort: true } });
let child, stop = async () => {}, run, picture;
if (on === 'chrome') {
  const { connect } = await import('../film/cdp.mjs');
  child = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9395',
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'odx-saf-'))}`, '--window-size=1440,900', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let t;
  while (!t) { try { t = await connect(9395); } catch { await wait(200); } }
  await t.send('Page.enable');
  await t.send('Page.navigate', { url: `http://localhost:${PORT}/` });
  run = (js) => t.run(`(async()=>(${js}))()`);
  picture = async () => (await t.send('Page.captureScreenshot', { format: 'png' })).data;
} else if (app) {
  // src-tauri/src/check.rs runs each line in the page; the page answers with an event.
  if (macApp) child = spawn(process.env.MAC_APP, { stdio: 'inherit' });
  let line;
  for (let i = 0; !line; i++) {
    line = await new Promise((ok) => { const c = dial(9444, '127.0.0.1', () => ok(c)); c.once('error', () => ok(undefined)); });
    if (!line) { if (i > 60) { say(false, 'the app did not start, so nothing was checked'); process.exit(1); } await wait(1000); }
  }
  const waiting = new Map();
  let got = '', n = 0;
  line.setEncoding('utf8').on('error', () => {}).on('data', (d) => {
    got += d;
    for (let at; (at = got.indexOf('\n')) >= 0; got = got.slice(at + 1)) { const a = JSON.parse(got.slice(0, at)); waiting.get(a.id)?.(a); }
  });
  run = (js, seconds = 60) => new Promise((ok, no) => {
    const id = ++n;
    const late = setTimeout(() => { waiting.delete(id); no(new Error('the page did not answer')); }, seconds * 1000);
    waiting.set(id, ({ v, e }) => { clearTimeout(late); waiting.delete(id); if (e) no(new Error(e)); else ok(v); });
    line.write(`${JSON.stringify(`(()=>{const done=(a)=>window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'odx-check',payload:{id:${id},...a}});(async()=>(${js}))().then((v)=>done({v:v??null}),(e)=>done({e:String(e)+' '+String(e&&e.stack||'').slice(0,300)}))})()`)}\n`);
  });
  picture = async () => {
    const to = join(out, 'now.png');
    if (macApp) execFileSync('screencapture', ['-x', to]); else execFileSync('xcrun', ['simctl', 'io', 'booted', 'screenshot', to], { stdio: 'ignore' });
    return readFileSync(to).toString('base64');
  };
  stop = async () => { line.destroy(); };
} else {
  child = spawn('safaridriver', ['-p', String(DRIVER)], { stdio: 'inherit' });
  const call = async (method, path, body) => {
    const r = await fetch(`http://localhost:${DRIVER}${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const { value } = await r.json();
    if (value?.error) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  const wanted = on === 'mac' ? { browserName: 'safari' }
    : { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceType': phone ? 'iPhone' : 'iPad' };
  let session;
  for (let i = 0; !session; i++) {
    try { session = await call('POST', '/session', { capabilities: { alwaysMatch: wanted } }); } catch (e) { if (i > 30) { say(false, `Safari did not start, so nothing was checked: ${e.message}`); child.kill(); process.exit(1); } await wait(5000); }
  }
  const s = `/session/${session.sessionId}`;
  stop = () => call('DELETE', s);
  await call('POST', `${s}/timeouts`, { script: 240_000, pageLoad: 120_000 });
  if (on === 'mac') await call('POST', `${s}/window/rect`, { x: 0, y: 0, width: 1440, height: 900 });
  await call('POST', `${s}/url`, { url: `http://localhost:${PORT}/` });
  say(true, `Safari ${session.capabilities.browserVersion ?? '?'} on ${session.capabilities.platformName ?? '?'} ${session.capabilities['safari:platformVersion'] ?? ''}`);
  run = async (js) => {
    const { v, e } = await call('POST', `${s}/execute/async`, { args: [], script: `const done=arguments[arguments.length-1];(async()=>(${js}))().then((v)=>done({v:v??null}),(e)=>done({e:String(e)+' '+String(e&&e.stack||'').slice(0,300)}))` });
    if (e) throw new Error(e);
    return v;
  };
  picture = () => call('GET', `${s}/screenshot`);
}
const shot = async (name) => { try { writeFileSync(join(out, `${on}-${name}.png`), Buffer.from(await picture(), 'base64')); } catch (e) { say(false, `picture ${name}: ${e.message}`); } };
const until = async (js, seconds) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(400)) if (await run(js, 10).catch(() => false)) return true;
  return false;
};
/** One part of the check; a failure is told and the rest goes on. */
const part = async (name, f) => {
  if (half && !['use', 'fresh'].includes(half) && name !== half) return;
  if ((half === 'fresh' && !FRESH.includes(name) && name !== 'errors') || (half === 'use' && FRESH.includes(name))) return;
  try { say(true, `${name}: ${await f()}`); } catch (e) { say(false, `${name}: ${e.message}`); await shot(`failed-${name.replaceAll(/\W+/g, '-')}`); }
};
const must = (ok, why) => { if (!ok) throw new Error(why); };
/** On an iPhone the question where to save is the system's, which no page can answer: scripts/apple/Journey.swift does that. */
const saves = !app || macApp;

const DATA = "[...document.querySelectorAll('button')].some((b)=>(b.getAttribute('aria-label')??b.textContent).trim()==='Export'||(b.getAttribute('aria-label')??b.textContent).trim()==='File')&&!!document.querySelector('.odx-shell__stage')";
/** Reads the start page afresh, with the things this script needs in the page. */
const start = async (go = "location.href='./?'+Date.now()") => {
  await run(`(window.__old=true,localStorage.setItem('odx-theme','light'),['start','build','layout'].forEach((s)=>localStorage.setItem('odx-guide:'+s,'1')),addEventListener('pagehide',(e)=>sessionStorage.setItem('left',e.persisted?'kept for Back':'closed')),setTimeout(()=>{${go}},50),true)`);
  await wait(1500);
  must(await until("!window.__old&&document.readyState==='complete'&&document.querySelectorAll('input[type=file]').length>0", 60), 'the start page did not appear');
  await run(`(()=>{
    window.__errors=[]; window.__warned=[]; const warn=console.warn; console.warn=(...a)=>{__warned.push(a.map(String).join(' ').slice(0,500)); warn(...a)};
    window.__files=[];
    addEventListener('error',(e)=>__errors.push(e.message)); addEventListener('unhandledrejection',(e)=>__errors.push(String(e.reason)));
    const said=console.error; console.error=(...a)=>{__errors.push(a.map(String).join(' ').slice(0,300)); said(...a)};
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){ if(this.download){const name=this.download; const got=fetch(this.href).then((r)=>r.blob()).then((blob)=>{__files.push({name,blob})}); ${on === 'mac' ? 'void got; click.call(this);' : 'void got;'} } else click.call(this); };
    window.__pick=(accept,file)=>{const i=[...document.querySelectorAll('input[type=file]')].find((x)=>(x.accept||'').includes(accept)||(accept==='.odx'&&!x.accept&&!x.multiple&&!x.webkitdirectory)); const d=new DataTransfer(); d.items.add(file); i.files=d.files; i.dispatchEvent(new Event('change',{bubbles:true})); return true};
    window.__press=(names,role)=>{const b=[...document.querySelectorAll(role??'button')].filter((x)=>x.getClientRects().length).find((x)=>names.includes((x.getAttribute('aria-label')??x.textContent).trim())); b?.click(); return !!b};
    delete window.showSaveFilePicker;
    return true})()`);
};
const visuals = () => run(`[...document.querySelectorAll('.odx-shell__stage [data-visual]')].map((e)=>{const p=e.querySelector('[class*=placeholder]'); const r=e.getBoundingClientRect(); return {name:e.getAttribute('aria-label')||'?',problem:p?p.textContent:r.width<20||r.height<20?'no size':!e.querySelector('svg,table,button,input,ul,p,select')&&!e.innerText.trim()?'empty':''}})`);
/** Presses the keys a person would, in the Mac app. */
const mac = (script) => execFileSync('osascript', ['-e', `tell application "System Events" to ${script}`], { encoding: 'utf8' }).trim();
const PROCESS = '(first process whose bundle identifier is "io.github.theia77.opendataexplorer")';
/** The Mac app asks where to save: Return takes the place it offers. The file is then looked for where that may be. */
const savedByMac = async (ending, seconds) => {
  let shown = false;
  for (const end = Date.now() + seconds * 1000; !shown && Date.now() < end; await wait(500)) shown = mac(`exists sheet 1 of window 1 of ${PROCESS}`) === 'true';
  must(shown, `no question where to save ${ending} after ${seconds} s`);
  await wait(1000);
  if (ending === '.odx') await shot('save-panel');
  mac(`set frontmost of ${PROCESS} to true`);
  mac('key code 36');
  for (const end = Date.now() + 30_000; Date.now() < end; await wait(500)) {
    for (const d of ['Documents', 'Desktop', 'Downloads', '.']) {
      let names = [];
      try { names = readdirSync(join(homedir(), d)); } catch { /* not there */ }
      for (const name of names.filter((x) => x.endsWith(ending))) {
        const at = join(homedir(), d, name), s = statSync(at);
        if (s.mtimeMs < began || s.size === 0) continue;
        await wait(500);
        const b = readFileSync(at);
        await run(`(__files.push({name:${JSON.stringify(name)},blob:new Blob([Uint8Array.from(atob('${b.toString('base64')}'),(c)=>c.charCodeAt(0))])}),true)`);
        return b;
      }
    }
  }
  throw new Error(`no ${ending} file was written`);
};
const file = async (ending, seconds) => {
  if (macApp) { const b = await savedByMac(ending, seconds); writeFileSync(join(out, `${on}${ending}`), b); return b; }
  must(await until(`__files.some((f)=>f.name.endsWith(${JSON.stringify(ending)}))`, seconds), `no ${ending} file after ${seconds} s${await run("' '+[...document.querySelectorAll('[role=alert]')].map((x)=>x.textContent).join(' ')")}`);
  const b64 = await run(`(async()=>{const f=__files.find((f)=>f.name.endsWith(${JSON.stringify(ending)})); return await new Promise((ok)=>{const r=new FileReader(); r.onload=()=>ok(r.result.split(',')[1]); r.readAsDataURL(f.blob)})})()`);
  const bytes = Buffer.from(b64, 'base64');
  writeFileSync(join(out, `${on}${ending}`), bytes);
  return bytes;
};
/** The ribbon's Export menu; on a phone the File menu has the same. */
const exportAs = async (inRibbon, inFile) => {
  if (!phone && await run("__press(['Export'])")) { await wait(400); must(await run(`__press([${JSON.stringify(inRibbon)}],'[role=menuitem]')`), `no ${inRibbon}`); return; }
  must(await run("__press(['File'])||__press(['File'],'[role=tab]')"), 'no File menu');
  await wait(500);
  must(await run(`__press([${JSON.stringify(inFile)}],'[role=menuitem],button')`), `no ${inFile} in ${await run("[...document.querySelectorAll('[role=menuitem]')].map((x)=>x.textContent.trim()).join(', ')")}`);
};

const rowsOf = (n) => `(()=>{const c=['Mumbai','Delhi','Chennai','Pune'],p=['Tea','Coffee','Milk']; let s='Day,City,Product,Amount\\n'; for(let i=0;i<${n};i++) s+=new Date(Date.UTC(2025,0,1+(i*7919)%360)).toISOString().slice(0,10)+','+c[(i*31)%4]+','+p[(i*17)%3]+','+(i%97)+'\\n'; return __pick('.csv',new File([s],'sales.csv',{type:'text/csv'}))})()`;

try {
  await part('start page', async () => { must(await until("document.querySelectorAll('input[type=file]').length>0", 90), 'it did not appear'); await shot('start'); await start(); return 'shown'; });
  await part('CSV of 100,000 rows', async () => {
    const from = Date.now();
    await run(rowsOf(100_000));
    must(await until(DATA, 120), `not open: ${await run('document.body.innerText.slice(0,300)')}`);
    const opened = ((Date.now() - from) / 1000).toFixed(1);
    must(await run("__press(['Suggest charts from my data'])"), 'no suggested charts');
    must(await until("document.querySelectorAll('.odx-shell__stage [data-visual]').length>1", 60), 'no charts');
    await wait(4000);
    const v = await visuals();
    must(v.every((x) => !x.problem), v.filter((x) => x.problem).map((x) => `${x.name} (${x.problem})`).join('; '));
    await shot('suggested');
    return `open after ${opened} s, ${v.length} charts`;
  });
  await part('every newer visual', async () => {
    await start();
    const odx = readFileSync(new URL('visuals.odx', import.meta.url)).toString('base64');
    await run(`__pick('.odx',new File([Uint8Array.from(atob('${odx}'),(c)=>c.charCodeAt(0))],'visuals.odx'))`);
    must(await until(DATA, 90), `not open: ${await run('document.body.innerText.slice(0,300)')}`);
    let n = 0;
    const problems = [];
    for (const p of ['Page 1', 'Page 2']) {
      await run(`__press([${JSON.stringify(p)}],'[role=tab],button')`);
      await wait(5000);
      const v = await visuals();
      n += v.length;
      problems.push(...v.filter((x) => x.problem).map((x) => `${x.name} (${x.problem})`));
      await shot(p.replace(' ', '').toLowerCase());
    }
    must(n >= 15 && problems.length === 0, `${n} visuals; ${problems.join('; ')}`);
    return `${n} drawn`;
  });
  if (saves) await part('save', async () => {
    if (!(await run("__press(['Save'])||__press(['Save report'])"))) { await run("__press(['File'])||__press(['File'],'[role=tab]')"); await wait(500); }
    must(await run("__files.length>0||!!document.querySelector('[role=menuitem]')===false||__press(['Save'],'[role=menuitem]')"), `no Save among ${await run("[...document.querySelectorAll('button')].filter((b)=>b.getClientRects().length).map((b)=>(b.getAttribute('aria-label')??b.textContent).trim()).slice(0,14).join(', ')")}`);
    const bytes = await file('.odx', 40);
    must(bytes.subarray(0, 2).toString() === 'PK', 'not a zip file');
    return `${bytes.length} bytes`;
  });
  const saved = () => { const b = readFileSync(!saves || (half && half !== 'use') ? 'scripts/safari/visuals.odx' : join(out, `${on}.odx`)).toString('base64'); return `__pick('.odx',new File([Uint8Array.from(atob('${b}'),(c)=>c.charCodeAt(0))],'saved.odx'))`; };
  const opened = async () => {
    const from = Date.now();
    let slow = '';
    if (!(await until(DATA, 9))) slow = ` (after 9 s: ${await run("[...document.querySelectorAll('[role=status],[aria-live],progress')].map((x)=>x.textContent.trim()).filter(Boolean).join(' / ').slice(0,120)||'nothing said'")})`;
    must(await until(DATA, 60), `not open: ${await run("(document.body.innerText.match(/This report file[^]{0,160}/)||[document.body.innerText.slice(0,200)])[0]+' | '+__warned.join(' ; ')")}`);
    await wait(2500);
    must((await visuals()).length > 0, 'no visuals');
    return ((Date.now() - from) / 1000 - 2.5).toFixed(1) + slow;
  };
  // A day's work without closing the tab: each report needs the engine's memory anew.
  await part('eight reports one after another', async () => {
    const took = [];
    for (let i = 0; i < 8; i++) {
      must(await run("__press(['Home'],'button')"), 'no Home');
      must(await until("document.querySelectorAll('input[type=file]').length>1&&!document.querySelector('.odx-shell__stage')", 15), `still not Home: ${await run("document.querySelector('[role=dialog]')?.innerText??''")}`);
      await wait(700);
      await run(saved());
      took.push(await opened().catch((e) => { throw new Error(`number ${i + 1}: ${e.message}`); }));
    }
    return `${took.join(', ')} s; ${await run("__warned.join(' ; ')||'no retries'")}`;
  });
  if (saves) await part('page as PNG', async () => {
    await exportAs('This page as PNG', 'Export this page as PNG');
    await file('.png', 60);
    // A picture that came out blank, or without its charts, has few colours.
    const c = await run("(async()=>{const f=__files.find((f)=>f.name.endsWith('.png')); const i=await createImageBitmap(f.blob); const k=document.createElement('canvas'); k.width=i.width;k.height=i.height; const x=k.getContext('2d',{willReadFrequently:true}); x.drawImage(i,0,0); const d=x.getImageData(0,0,i.width,i.height).data; const seen=new Map(); for(let q=0;q<d.length;q+=4*13){const key=(d[q]>>4)+','+(d[q+1]>>4)+','+(d[q+2]>>4); seen.set(key,(seen.get(key)??0)+1)} const n=d.length/52; return {w:i.width,h:i.height,colours:[...seen.values()].filter((v)=>v/n>0.002).length}})()");
    must(c.w > 1000 && c.colours >= 6, `${c.w} x ${c.h} with only ${c.colours} colours`);
    return `${c.w} x ${c.h}, ${c.colours} main colours`;
  });
  if (saves) await part('report as PDF', async () => { await exportAs('Report as PDF', 'Export report as PDF'); const b = await file('.pdf', 90); must(b.length > 40_000, `only ${b.length} bytes`); return `${b.length} bytes`; });
  if (saves) await part('report as a web page', async () => { await exportAs('Report as a web page (HTML)', 'Export report as a web page (HTML)'); const b = await file('.html', 90); must(b.length > 100_000, `only ${b.length} bytes`); return `${b.length} bytes`; });
  await part('open what was saved', async () => { await start(); await run(saved()); return `after ${await opened()} s; ${await run("__warned.join(' ; ')||'at once'")}`; });
  if (!app) for (const [name, go] of [[FRESH[0], 'location.reload()'], [FRESH[1], undefined]]) {
    await part(name, async () => {
      const took = [];
      for (let i = 0; i < 6; i++) {
        await start(go);
        await run(saved());
        const how = await run("sessionStorage.getItem('left')");
        took.push(`${await opened().catch((e) => { throw new Error(`number ${i + 1} (${took.join(', ')}; old page ${how}): ${e.message}`); })} ${how}`);
      }
      return took.join(', ');
    });
  }
  if (!app) await part(FRESH[2], async () => {
    const took = [];
    for (let i = 0; i < 4; i++) {
      // A page with a report open is left for a new address. (One left before its engine has started keeps nothing, and is not read afresh.)
      await start('location.reload()');
      await run(saved());
      await opened();
      await start();
      const from = Date.now();
      await run("(sessionStorage.setItem('back',''),addEventListener('pagehide',()=>sessionStorage.setItem('back','left')),window.__old=true,setTimeout(()=>history.back(),50),true)");
      await wait(500);
      const there = await until("!window.__old&&document.querySelectorAll('input[type=file]').length>0", 60);
      const now = await run("[location.search,document.readyState,'kept page '+!!window.__old,'way '+sessionStorage.getItem('back'),performance.getEntriesByType('navigation')[0]?.type,document.scripts.length+' scripts',(document.body?.innerText??'').slice(0,80)].join(' | ')").catch((e) => `no answer: ${e.message}`);
      must(there, `number ${i + 1} (${took.join(', ')}): no start page after 60 s: ${now}`);
      took.push(((Date.now() - from) / 1000).toFixed(1));
    }
    await start('location.reload()'); // puts this script's helpers in
    await run(saved());
    return `the start page after ${took.join(', ')} s, and a report after ${await opened()} s`;
  });
  await part('layout', async () => {
    const d = await run('({page:document.documentElement.scrollWidth,screen:innerWidth})');
    must(d.page <= d.screen + 1, `the page is ${d.page} wide on a ${d.screen} wide screen`);
    return `${d.screen} wide, no sideways scrolling`;
  });
  await part('errors', async () => { const e = await run('__errors'); must(e.length === 0, e.join(' | ').slice(0, 900)); return 'none'; });
  if (on === 'mac' && (!half || half === 'use')) await part('real downloads', async () => { const f = readdirSync(join(homedir(), 'Downloads')); must(f.some((x) => x.endsWith('.pdf')), `Downloads holds: ${f.join(', ') || 'nothing'}`); return f.join(', '); });
  if (macApp) await part('Quit with unsaved work asks first', async () => {
    await run("__press(['Home'],'button')"); await wait(1500);
    await start(); await run(rowsOf(100));
    must(await until(DATA, 60), 'not open');
    await run("__press(['Suggest charts from my data'])"); await wait(3000);
    mac(`set frontmost of ${PROCESS} to true`);
    mac('keystroke "q" using command down');
    await wait(1500);
    must(child.exitCode === null, 'the app closed at once');
    must(await until("!!document.querySelector('[role=dialog],[role=alertdialog]')", 10), 'nothing was asked');
    await shot('quit');
    return await run("document.querySelector('[role=dialog],[role=alertdialog]').innerText.replaceAll('\\n',' ').slice(0,120)");
  });
} finally {
  await stop().catch(() => {});
  child?.kill();
  await server?.close().catch(() => {});
}
if (process.env.GITHUB_ACTIONS && app) console.log(`::notice title=${on}::${fine.join('%0A')}`);
console.log(bad ? `${bad} to look at` : 'all fine');
process.exit(bad ? 1 : 0);
