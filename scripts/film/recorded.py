"""Uses a narration recorded elsewhere, one file with every line of scenes.json in order, in place of voice.py.
Finds where each line starts and ends from the pauses, then writes the same files as voice.py."""
import json
import math
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

here = Path(__file__).resolve().parent
root = Path(os.environ['ODX_FILM'])
ffmpeg = next((root / 'ffmpeg').glob('ffmpeg*'))
scenes = json.loads((here / 'scenes.json').read_text(encoding='utf-8'))
lines = [line[-1] for scene in scenes for line in scene['lines']]
(root / 'vo').mkdir(exist_ok=True)
(root / 'vo' / 'credit.txt').write_text('Voice: elevenlabs.io', encoding='utf-8')

whole = root / 'vo' / 'whole.wav'
subprocess.run([str(ffmpeg), '-y', '-loglevel', 'error', '-i', sys.argv[1], '-ac', '1', '-ar', '48000', str(whole)], check=True)
audio, rate = sf.read(whole)
whole.unlink()

# Loudness every 10 ms; a pause is at least 0.15 s well below the voice.
step = rate // 100
level = np.sqrt(np.mean(audio[:len(audio) // step * step].reshape(-1, step) ** 2, axis=1))
quiet = level < np.percentile(level, 90) * 0.05
edges = np.flatnonzero(np.diff(np.concatenate([[0], quiet.astype(int), [0]])))
pauses = [(a / 100, b / 100) for a, b in zip(edges[::2], edges[1::2]) if b - a >= 15]
first = pauses.pop(0)[1] if pauses and pauses[0][0] == 0 else 0.0
last = pauses.pop()[0] if pauses and pauses[-1][1] >= len(level) / 100 - 0.02 else len(audio) / rate
if len(pauses) < len(lines) - 1:
    sys.exit(f'{len(pauses)} pauses for {len(lines)} lines')

# The best choice of pauses: each line about as long as its words, and the longer pauses between lines.
length = [len(line) + 6 for line in lines]
pace = (last - first - 0.5 * (len(lines) - 1)) / sum(length)
best = {(-1, -1): (0.0, None)}
for n in range(len(lines)):
    for i in range(len(pauses)) if n < len(lines) - 1 else [len(pauses)]:
        end = pauses[i][0] if i < len(pauses) else last
        bonus = 2.5 * (pauses[i][1] - pauses[i][0]) if i < len(pauses) else 0
        options = []
        for (m, j), (score, _) in best.items():
            if m != n - 1 or j >= i:
                continue
            start = pauses[j][1] if j >= 0 else first
            if end > start:
                options.append((score + 4 * math.log((end - start) / (pace * length[n])) ** 2 - bonus, (m, j)))
        if options:
            best[n, i] = min(options)
key, chosen = (len(lines) - 1, len(pauses)), []
while key != (-1, -1):
    chosen.append(key[1])
    key = best[key][1]
chosen = chosen[::-1][:-1]
starts = [first] + [pauses[i][1] for i in chosen]
ends = [pauses[i][0] for i in chosen] + [last]

durations, k = {}, 0
for scene in scenes:
    n = len(scene['lines'])
    begin, finish = max(0, starts[k] - 0.05), min(len(audio) / rate, ends[k + n - 1] + 0.12)
    sf.write(root / 'vo' / f"{scene['id']}.wav", audio[int(begin * rate):int(finish * rate)], rate)
    times = [[round(max(0, a - begin), 3), round(b - begin, 3)] for a, b in zip(starts[k:k + n], ends[k:k + n])]
    durations[scene['id']] = {'length': round(finish - begin, 3), 'lines': times}
    for line, (a, b) in zip(scene['lines'], times):
        print(f'{scene["id"]:8} {b - a:5.2f} s {len(line[-1]) / (b - a):5.1f} letters/s  {line[-1]}')
    k += n
(root / 'vo' / 'dur.json').write_text(json.dumps(durations), encoding='utf-8')
