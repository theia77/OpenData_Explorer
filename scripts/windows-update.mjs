// Tries an update as a person would: installs an old build of the Windows app, presses Update in it, and checks that the
// newer version is installed and running. The old build gets its updates from this script, not from GitHub, and listens
// on port 9222 (see apps.yml).
// Usage: node scripts/windows-update.mjs <old installer> <new installer> <its .sig> <new version>. Run by .github/workflows/apps.yml.
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { connect } from './film/cdp.mjs';

const [old, fresh, sig, version] = process.argv.slice(2);
const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
async function until(what, seconds, test) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(1000)) {
    const got = await Promise.resolve().then(test).catch(() => undefined);
    if (got) return got;
  }
  throw new Error(`Waited ${seconds} s for: ${what}`);
}
const shell = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim();
const entry = "Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | Where-Object DisplayName -eq 'OpenData Explorer Desktop'";
const installed = () => shell(`(${entry}).DisplayVersion`);
const running = () => shell("(Get-Process opendata-explorer -ErrorAction SilentlyContinue).Id");

const server = createServer((request, response) => {
  console.log('asked for', request.url);
  if (request.url === '/latest.json') {
    const signature = readFileSync(sig, 'utf8');
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ version, platforms: { 'windows-x86_64': { signature, url: 'http://localhost:8765/new.exe' } } }));
  } else {
    response.setHeader('Content-Length', statSync(fresh).size);
    createReadStream(fresh).pipe(response);
  }
}).listen(8765);

execFileSync(old, ['/S']);
const before = await until('the old version to be installed', 60, installed);
console.log('installed', before);
const folder = shell(`(${entry}).InstallLocation`).replaceAll('"', '');
const app = spawn(join(folder, 'opendata-explorer.exe'), { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
app.on('error', (e) => console.log('could not start', e.message));
app.on('exit', (code) => console.log('the old version closed with', code));
app.unref();
let page;
try {
  page = await until('the app to start', 60, () => connect(9222));
} catch (e) {
  console.log(shell("Get-CimInstance Win32_Process | Where-Object Name -in 'opendata-explorer.exe','msedgewebview2.exe','WerFault.exe' | ForEach-Object { $_.Name + ' ' + $_.CommandLine }"));
  console.log(shell("Get-WinEvent -FilterHashtable @{LogName='Application'; Level=1,2} -MaxEvents 5 -ErrorAction SilentlyContinue | ForEach-Object Message"));
  throw e;
}
const first = running();
const press = (label) => page.run(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);
try {
  await until('the update to be offered', 40, () => press('Update'));
} catch (e) {
  console.log(await page.run('document.body.innerText'));
  throw e;
}
console.log('pressed Update');
try {
  await until(`version ${version} to be installed`, 90, () => installed() === version);
} catch (e) {
  console.log(await page.run('document.body.innerText').catch(() => '(the app is closed)'));
  throw e;
}
const now = await until('the new version to start by itself', 60, () => { const id = running(); return id && id !== first && id; });
console.log(`updated from ${before} to ${installed()}, running as ${now}`);
server.close();
process.exit(0);
