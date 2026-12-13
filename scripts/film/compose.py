"""Lays out the timeline from the narration lengths, then writes the sound mix and captions."""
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
timeline, events, t = [], [], 0.0
for scene in scenes:
    spoken = dur[scene['id']] + LEAD
    last = max([offset for _, offset in scene['actions']], default=0)
    length = max(spoken + 0.75, last + (2.7 if scene['id'] == 'build' else 1.9) if scene['actions'] else 0)
    if scene['id'] == 'outro':
        length = spoken + 2.0
    timeline.append({'id': scene['id'], 'title': scene['title'], 'text': scene['text'], 'start': round(t, 3), 'end': round(t + length, 3)})
    events += [{'id': name, 't': round(t + offset, 3)} for name, offset in scene['actions']]
    t += length
total = round(t, 2)
(root / 'out' / 'timeline.json').write_text(json.dumps({'total': total, 'scenes': timeline, 'events': events}), encoding='utf-8')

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

# The music steps back while the voice speaks and comes up in the gaps.
window = int(0.25 * SR)
speaking = average((np.abs(voice) > 0.01).astype(float), window)
duck = 1 - 0.55 * np.clip(speaking * 3, 0, 1)
smooth = int(0.3 * SR)
duck = average(duck - 1, smooth) + 1
music *= 0.24 / max(np.abs(music).max(), 1e-9) * duck
time = np.arange(N) / SR
music *= np.clip(time / 0.8, 0, 1) * np.clip((total - time) / 2.0, 0, 1)

clicks = np.zeros(N)
for event in events:
    if event['id'] in ('save', 'signin'):
        continue
    time = np.arange(int(0.05 * SR)) / SR
    tick = np.sin(2 * np.pi * 1900 * time) * np.exp(-time / 0.006) + 0.5 * rng.standard_normal(len(time)) * np.exp(-time / 0.002)
    add(clicks, event['t'], 0.16 * tick)

mix = voice + music + clicks
mix *= min(1, 0.9 / np.abs(mix).max())
sf.write(root / 'out' / 'mix.wav', np.stack([mix, mix], axis=1), SR)


def stamp(seconds):
    return f"{int(seconds // 60):02d}:{seconds % 60:06.3f}"


cues = '\n'.join(f"{stamp(s['start'] + LEAD)} --> {stamp(s['end'])}\n{s['text']}\n" for s in timeline)
(root / 'out' / 'demo.vtt').write_text('WEBVTT\n\n' + cues, encoding='utf-8')
print(total, 's')
for s in timeline:
    print(f"  {s['start']:6.2f} {s['id']}")
