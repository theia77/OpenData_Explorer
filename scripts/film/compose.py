"""Lays out the timeline from the narration and the recording, then writes the sound mix, captions and chapters."""
import json
import os
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr

here = Path(__file__).resolve().parent
root = Path(os.environ['ODX_FILM'])
scenes = json.loads((here / 'scenes.json').read_text(encoding='utf-8'))
dur = json.loads((root / 'vo' / 'dur.json').read_text(encoding='utf-8'))
(root / 'out').mkdir(exist_ok=True)

LEAD = 0.35
AFTER = 1.5  # how long the last action of a scene stays in view
GAP = 0.45  # the least time between two actions
recorded = json.loads((root / 'cap' / 'capture.json').read_text(encoding='utf-8'))['events']
timeline, events, t = [], [], 0.0
for scene in scenes:
    spoken = dur[scene['id']]
    free = t
    for action in scene['actions']:
        # `at` counts from the start of a spoken line; an action never starts before the one ahead of it is over.
        at = max(t + LEAD + spoken['lines'][action['line']][0] + action['at'], free)
        shot = recorded[action['id']]
        length = (shot['end'] - shot['at']) / shot.get('speed', 1) if 'end' in shot else 0
        events.append({**{k: action[k] for k in ('id', 'do', 'zoom', 'then', 'quiet') if k in action}, 't': round(at, 3), 'length': round(length, 3)})
        free = at + length + GAP
    end = t + LEAD + spoken['length'] + (2.2 if scene['id'] == 'outro' else 0.55)
    if scene['actions']:
        end = max(end, free - GAP + AFTER)
    cues = [{'text': line[0], 'start': round(t + LEAD + a, 3), 'end': round(t + LEAD + b, 3)} for line, (a, b) in zip(scene['lines'], spoken['lines'])]
    timeline.append({'id': scene['id'], 'title': scene['title'], 'lines': cues,
                     'keys': [{'text': text, 't': round(t + LEAD + spoken['lines'][i][0] + at, 3)} for text, i, at in scene.get('keys', [])], 'start': round(t, 3), 'end': round(end, 3)})
    t = end
total = round(t, 2)
(root / 'out' / 'timeline.json').write_text(json.dumps({'total': total, 'credit': (root / 'vo' / 'credit.txt').read_text(encoding='utf-8'), 'scenes': timeline, 'events': events}), encoding='utf-8')
chapters = [{'title': s['title'], 'at': round(s['start'] + 0.25, 2)} for s in timeline if s['title']]
(root / 'out' / 'chapters.json').write_text('[\n' + ',\n'.join('  ' + json.dumps(c) for c in chapters) + '\n]\n', encoding='utf-8')

SR = 48000
N = int(total * SR)
rng = np.random.default_rng(7)


def average(signal, width):
    total_ = np.concatenate([[0.0], np.cumsum(signal)])
    low = np.clip(np.arange(len(signal)) - width // 2, 0, len(signal))
    high = np.clip(np.arange(len(signal)) + width // 2, 0, len(signal))
    return (total_[high] - total_[low]) / width


def add(track, at, sound):
    i = int(at * SR)
    n = min(len(sound), len(track) - i)
    if n > 0:
        track[i:i + n] += sound[:n]


voice = np.zeros(N)
for scene in timeline:
    audio, rate = sf.read(root / 'vo' / f"{scene['id']}.wav")
    add(voice, scene['start'] + LEAD, soxr.resample(audio, rate, SR))
voice *= 0.6 / max(np.abs(voice).max(), 1e-9)


def note(midi, seconds, attack, decay, partials):
    time = np.arange(int(seconds * SR)) / SR
    hz = 440 * 2 ** ((midi - 69) / 12)
    wave = sum(level * np.sin(2 * np.pi * hz * k * time) for k, level in partials)
    envelope = np.minimum(1, time / attack) * np.exp(-time / decay)
    release = np.minimum(1, (seconds - time) / 0.08)
    return wave * envelope * np.clip(release, 0, 1)


BEAT = 60 / 96
CHORDS = [[53, 57, 60, 64], [55, 59, 62, 64], [52, 55, 59, 62], [57, 60, 64, 67]]  # Fmaj7 G6 Em7 Am7
ARP = [0, 1, 2, 3, 2, 1, 2, 3]
music = np.zeros(N)
bar = 0
while bar * 4 * BEAT < total:
    at = bar * 4 * BEAT
    chord = CHORDS[bar % len(CHORDS)]
    for midi in chord:
        add(music, at, 0.10 * note(midi, 4 * BEAT + 0.3, 0.45, 6.0, [(1, 1), (2, 0.18)]))
    add(music, at, 0.22 * note(chord[0] - 12, 4 * BEAT, 0.02, 1.6, [(1, 1), (2, 0.25)]))
    if bar >= 1:
        for step, pick in enumerate(ARP):
            add(music, at + step * BEAT / 2, 0.09 * note(chord[pick] + 12, 0.6, 0.004, 0.16, [(1, 1), (3, 0.2)]))
        for beat in (0, 2):
            time = np.arange(int(0.22 * SR)) / SR
            add(music, at + beat * BEAT, 0.20 * np.sin(2 * np.pi * (48 * time + 2.6 * (1 - np.exp(-time * 38)))) * np.exp(-time / 0.07))
        for beat in (1, 3):
            hiss = rng.standard_normal(int(0.06 * SR))
            add(music, at + beat * BEAT, 0.025 * np.diff(hiss, prepend=0) * np.exp(-np.arange(len(hiss)) / SR / 0.012))
    bar += 1

# A second, higher voice joins for the last part and grows towards the end.
rise = np.zeros(N)
start = int(total * 0.55 / (4 * BEAT))
for bar in range(start, int(total / (4 * BEAT)) + 1):
    chord = CHORDS[bar % len(CHORDS)]
    grow = min(1, (bar - start + 1) / 6)
    for step in range(16):
        add(rise, (bar * 4 + step / 4) * BEAT, 0.045 * grow * note(chord[step % 4] + 24, 0.4, 0.003, 0.12, [(1, 1), (2, 0.15)]))
    add(rise, bar * 4 * BEAT, 0.05 * grow * note(chord[2] + 12, 4 * BEAT + 0.3, 0.8, 6.0, [(1, 1), (2, 0.3)]))
music += rise

# The music steps back while the voice speaks and comes up in the gaps.
window = int(0.25 * SR)
speaking = average((np.abs(voice) > 0.01).astype(float), window)
duck = 1 - 0.62 * np.clip(speaking * 3, 0, 1)
smooth = int(0.3 * SR)
duck = average(duck - 1, smooth) + 1
music *= 0.17 / max(np.abs(music).max(), 1e-9) * duck
time = np.arange(N) / SR
music *= np.clip(time / 0.8, 0, 1) * np.clip((total - time) / 2.0, 0, 1)

clicks = np.zeros(N)
for event in events:
    if event['do'] not in ('click', 'import') or event.get('quiet'):
        continue
    time = np.arange(int(0.05 * SR)) / SR
    tick = np.sin(2 * np.pi * 1900 * time) * np.exp(-time / 0.006) + 0.5 * rng.standard_normal(len(time)) * np.exp(-time / 0.002)
    add(clicks, event['t'], 0.16 * tick)

# A breath of air as a chapter changes, and two soft notes as a chart appears.
air = np.zeros(N)
for scene in timeline[1:]:
    n = int(0.7 * SR)
    hiss = np.convolve(rng.standard_normal(n), np.ones(24) / 24, mode='same')
    add(air, max(0, scene['start'] - 0.35), 0.11 * hiss * np.sin(np.pi * np.arange(n) / n) ** 3)
appear = [timeline[0]['lines'][1]['start'] + 0.5] + [e['t'] + 0.3 for e in events if e['id'] in ('suggest', 'column', 'multiples', 'askCreate')]
for at in appear:
    for i, midi in enumerate((72, 79)):
        add(air, at + i * 0.09, 0.055 * note(midi, 0.7, 0.004, 0.18, [(1, 1), (2, 0.25), (3, 0.08)]))

mix = voice + music + clicks + air
mix *= min(1, 0.9 / np.abs(mix).max())
sf.write(root / 'out' / 'mix.wav', np.stack([mix, mix], axis=1), SR)


def stamp(seconds):
    return f"{int(seconds // 60):02d}:{seconds % 60:06.3f}"


# A line stays up until the next one, but not over a long silence nor into the next chapter.
for s in timeline:
    for line, following in zip(s['lines'], s['lines'][1:] + [None]):
        line['end'] = min(line['end'] + 0.9, following['start'] - 0.02 if following else s['end'])
spans = [line for s in timeline for line in s['lines']]
cues = '\n'.join(f"{stamp(s['start'])} --> {stamp(s['end'])}\n{s['text']}\n" for s in spans)
(root / 'out' / 'demo.vtt').write_text('WEBVTT\n\n' + cues, encoding='utf-8')
print(total, 's')
for s in timeline:
    print(f"  {s['start']:6.2f} {s['id']}")
