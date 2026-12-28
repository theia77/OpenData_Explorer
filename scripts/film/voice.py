"""Speaks the lines of scenes.json with the offline Kokoro voice, one sentence at a time with a breath between.
Writes vo/<scene>.wav and vo/dur.json (each scene's length and where its lines start and end)."""
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

here = Path(__file__).resolve().parent
root = Path(os.environ['ODX_FILM'])
model = root / 'voice'
ffmpeg = next((root / 'ffmpeg').glob('ffmpeg*'))
scenes = json.loads((here / 'scenes.json').read_text(encoding='utf-8'))
voice = sys.argv[1] if len(sys.argv) > 1 else 'am_michael'
PAUSE = 0.38
# Less rumble and boxiness, a little more clarity, and an even level.
POLISH = ('highpass=f=75,equalizer=f=250:t=q:w=1:g=-1.5,equalizer=f=3500:t=q:w=1.2:g=2,'
          'acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120:makeup=2')

kokoro = Kokoro(str(model / 'kokoro-v1.0.onnx'), str(model / 'voices-v1.0.bin'))
(root / 'vo').mkdir(exist_ok=True)
(root / 'vo' / 'credit.txt').write_text('', encoding='utf-8')
durations = {}
for scene in scenes:
    parts, lines, at = [], [], 0.0
    for i, line in enumerate(scene['lines']):
        audio, rate = kokoro.create(line[-1], voice=voice, speed=0.98, lang='en-us')
        loud = np.where(np.abs(audio) > np.abs(audio).max() * 0.02)[0]
        audio = audio[max(0, loud[0] - int(0.03 * rate)): loud[-1] + int(0.1 * rate)]
        if i:
            parts.append(np.zeros(int(PAUSE * rate)))
            at += PAUSE
        parts.append(audio)
        lines.append([round(at, 3), round(at + len(audio) / rate, 3)])
        at += len(audio) / rate
    raw, done = root / 'vo' / 'raw.wav', root / 'vo' / f"{scene['id']}.wav"
    sf.write(raw, np.concatenate(parts), rate)
    subprocess.run([str(ffmpeg), '-y', '-loglevel', 'error', '-i', str(raw), '-af', POLISH, '-ar', '48000', str(done)], check=True)
    durations[scene['id']] = {'length': round(at, 3), 'lines': lines}
    print(scene['id'], round(at, 2), flush=True)
raw.unlink()
(root / 'vo' / 'dur.json').write_text(json.dumps(durations), encoding='utf-8')
print(round(sum(d['length'] for d in durations.values()), 1), 's spoken')
