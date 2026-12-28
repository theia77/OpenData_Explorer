// Makes the "How to use" video: records the real app with made-up data, speaks the steps and puts them together.
//   node scripts/film/make.mjs                           writes public/demo
//   node scripts/film/make.mjs --to some/folder          writes there instead
//   node scripts/film/make.mjs --from compose            repeats only the later steps
//   node scripts/film/make.mjs --narration voice.mp3     a voice recorded elsewhere, with every line in order
// The words, the actions and their timing are in scenes.json; the picture is drawn by film.html. Setup: see README.md beside this file.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ffmpeg, ffprobe, python, WORK } from './paths.mjs';

const here = import.meta.dirname;
const option = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
const to = resolve(option('--to', join(here, '..', '..', 'public', 'demo')));
const chaptersTo = join(here, '..', '..', 'src', 'ui', 'shell', 'demoChapters.json'); // the list beside the video

const narration = option('--narration');

for (const tool of [ffmpeg, ffprobe, python]) if (!existsSync(tool)) throw new Error(`Missing ${tool}. See scripts/film/README.md.`);
const out = (name) => join(WORK, 'out', name);
const env = { ...process.env, ODX_FILM: WORK, PYTHONUTF8: '1' };
const run = (program, args) => execFileSync(program, args, { stdio: 'inherit', env });

/** Measures loudness, sets it to -14 LUFS with peaks under -1 dB, and joins sound and picture. */
function finish() {
  const target = 'loudnorm=I=-14:TP=-2:LRA=11';
  const { stderr, status } = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', out('mix.wav'), '-af', `${target}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr);
  const m = JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1));
  const level = `${target}:linear=true:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}`;
  run(ffmpeg, ['-y', '-loglevel', 'error', '-i', out('video.mp4'), '-i', out('mix.wav'), '-map', '0:v', '-map', '1:a',
    '-af', `${level},aresample=48000`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-shortest', out('demo.mp4')]);
  // The poster is the finished dashboard, just before the second feature is left.
  const { scenes } = JSON.parse(readFileSync(out('timeline.json'), 'utf8'));
  const poster = scenes.find((s) => s.id === 'suggest').end - 0.6;
  run(ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(poster), '-i', out('demo.mp4'), '-frames:v', '1', '-q:v', '3', out('poster.jpg')]);
  // One picture of every chapter, one under another, for the list beside the video.
  const shots = scenes.filter((s) => s.title).map((s) => `eq(n,${Math.round((s.end - 0.7) * 30)})`);
  run(ffmpeg, ['-y', '-loglevel', 'error', '-i', out('demo.mp4'), '-vf', `select='${shots.join('+')}',crop=1456:819:232:160,scale=224:126,tile=1x${shots.length}`,
    '-frames:v', '1', '-q:v', '4', out('chapters.jpg')]);
  run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_name,width,height', '-of', 'default=noprint_wrappers=1', out('demo.mp4')]);
}

const steps = {
  build: () => run(process.execPath, [join(here, 'build.mjs')]),
  capture: () => run(process.execPath, [join(here, 'capture.mjs')]),
  voice: () => (narration ? run(python, [join(here, 'recorded.py'), resolve(narration)]) : run(python, [join(here, 'voice.py')])),
  compose: () => run(python, [join(here, 'compose.py')]),
  render: () => run(process.execPath, [join(here, 'render.mjs')]),
  finish,
};
const names = Object.keys(steps);
const first = option('--from', names[0]);
if (!names.includes(first)) throw new Error(`--from takes one of: ${names.join(', ')}`);
for (const name of names.slice(names.indexOf(first))) { console.log(`\n${name}`); steps[name](); }

mkdirSync(to, { recursive: true });
for (const file of ['demo.mp4', 'demo.vtt', 'poster.jpg', 'chapters.jpg']) copyFileSync(out(file), join(to, file));
if (!process.argv.includes('--to')) copyFileSync(out('chapters.json'), chaptersTo);
console.log(`\nWritten to ${to}`);
