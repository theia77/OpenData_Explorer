"""Speaks each scene's line with the offline Kokoro voice. Writes vo/<id>.wav and vo/dur.json."""
import json
import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

here = Path(__file__).resolve().parent
root = Path(os.environ['ODX_FILM'])
model = root / 'voice'
scenes = json.loads((here / 'scenes.json').read_text(encoding='utf-8'))
voice = sys.argv[1] if len(sys.argv) > 1 else 'af_heart'
kokoro = Kokoro(str(model / 'kokoro-v1.0.onnx'), str(model / 'voices-v1.0.bin'))
(root / 'vo').mkdir(exist_ok=True)
durations = {}
for scene in scenes:
    audio, rate = kokoro.create(scene.get('say', scene['text']), voice=voice, speed=1.0, lang='en-us')
    loud = np.where(np.abs(audio) > np.abs(audio).max() * 0.02)[0]
    audio = audio[max(0, loud[0] - int(0.03 * rate)): loud[-1] + int(0.1 * rate)]
    sf.write(root / 'vo' / f"{scene['id']}.wav", audio, rate)
    durations[scene['id']] = round(len(audio) / rate, 3)
    print(scene['id'], durations[scene['id']], scene['text'], flush=True)
(root / 'vo' / 'dur.json').write_text(json.dumps(durations), encoding='utf-8')
