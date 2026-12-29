"""The advert's sound: music at 120 beats a minute, so that every cut of ad.html falls on a beat, and small effects.

ad_sound.py                 writes out/ad-mix.wav
ad_sound.py a.wav@0.2 ...   also lays recordings of a voice in, each from its second, into out/ad-mix-voice.wav
"""
import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr

root = Path(os.environ.get('ODX_FILM') or Path(os.environ['LOCALAPPDATA']) / 'odx-film')
SR, TOTAL, BEAT = 48000, 31.0, 0.5
N = int(SR * TOTAL)
CUTS = [2.5, 6, 10, 14, 19.5, 23, 26]
rng = np.random.default_rng(5)


def add(track, at, sound):
    i = int(at * SR)
    n = min(len(sound), N - i)
    if n > 0:
        track[i:i + n] += sound[:n]


def span(seconds):
    return np.arange(int(seconds * SR)) / SR


def note(midi, seconds, attack, decay, partials):
    t = span(seconds)
    hz = 440 * 2 ** ((midi - 69) / 12)
    wave = sum(level * np.sin(2 * np.pi * hz * k * t) for k, level in partials)
    return wave * np.minimum(1, t / attack) * np.exp(-t / decay) * np.clip((seconds - t) / 0.06, 0, 1)


def kick():
    t = span(0.3)
    return np.sin(2 * np.pi * (46 * t + 3.2 * (1 - np.exp(-t * 32)))) * np.exp(-t / 0.10)


def clap():
    t = span(0.16)
    return np.diff(rng.standard_normal(len(t)), prepend=0) * np.exp(-t / 0.035)


def hat():
    t = span(0.05)
    return np.diff(rng.standard_normal(len(t)), n=2, prepend=[0, 0]) * np.exp(-t / 0.010)


CHORDS = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 67]]  # Am7 F C G, a bar (2 s) each
music, drums, fx = np.zeros(N), np.zeros(N), np.zeros(N)
START = 2.5  # the beat comes in as the sheet turns into a chart
for bar in range(-1, 14):
    at, chord = START + bar * 2, CHORDS[bar % 4]
    if at < 0:
        at, chord = 0, CHORDS[3]
    if at >= 26:
        chord = CHORDS[2]
    for midi in chord:
        add(music, at, 0.08 * note(midi, 2.2, 0.03, 1.6, [(1, 1), (2, 0.3), (3, 0.1)]))
    if bar < 0:
        for step in range(5):  # a quiet pulse under the sheet
            add(music, step * BEAT, 0.12 * note(43, 0.4, 0.01, 0.15, [(1, 1), (2, 0.4)]))
        continue
    if at >= 27:
        continue
    for step in range(8):
        add(music, at + step * BEAT / 2, 0.17 * note(chord[0] - 24 + (12 if step % 4 == 3 else 0), 0.24, 0.005, 0.16, [(1, 1), (2, 0.5), (3, 0.2)]))
        add(music, at + step * BEAT / 2, 0.055 * note(chord[(step * 3) % 4] + 12, 0.35, 0.003, 0.12, [(1, 1), (2, 0.3), (4, 0.1)]))
        if step % 2:
            add(drums, at + step * BEAT / 2, 0.02 * hat())
    for beat in range(4):
        # A breath before the promise at 23 s: the drums leave for its first bar.
        if not 23 <= at + beat * BEAT < 25:
            add(drums, at + beat * BEAT, 0.42 * kick())
            if beat % 2:
                add(drums, at + beat * BEAT, 0.055 * clap())

for cut in CUTS:
    n = int(0.5 * SR)
    air = np.convolve(rng.standard_normal(n), np.ones(14) / 14, mode='same') * np.sin(np.pi * np.arange(n) / n) ** 2
    add(fx, cut - 0.1, 0.16 * air)
for click in (7.5, 11.5, 17.1):
    t = span(0.05)
    add(fx, click, 0.30 * (np.sin(2 * np.pi * 1900 * t) * np.exp(-t / 0.006) + 0.5 * rng.standard_normal(len(t)) * np.exp(-t / 0.002)))
for typed in np.arange(14.7, 16.8, 0.075):
    t = span(0.02)
    add(fx, typed + rng.uniform(-0.015, 0.015), 0.05 * rng.standard_normal(len(t)) * np.exp(-t / 0.003))
for r in range(5):  # one note for each column as it stands up
    add(fx, 3.45 + r * 0.09, 0.10 * note([69, 72, 76, 79, 84][r], 0.6, 0.003, 0.16, [(1, 1), (2, 0.3)]))
for shown in (7.75, 11.75, 17.4, 20.9, 26.1):
    for i, midi in enumerate((72, 79)):
        add(fx, shown + i * 0.08, 0.09 * note(midi, 0.7, 0.004, 0.2, [(1, 1), (2, 0.25)]))

t = np.arange(N) / SR
fade = np.clip((TOTAL - t) / 1.6, 0, 1)
bed = (music / np.abs(music).max() * 0.5 + drums * 0.8) * fade


def write(name, mix):
    left = mix * min(1, 0.89 / np.abs(mix).max())
    sf.write(root / 'out' / name, np.stack([left, left], axis=1), SR)


write('ad-mix.wav', bed + fx)
if len(sys.argv) > 1:
    voice = np.zeros(N)
    for item in sys.argv[1:]:
        path, at = item.rsplit('@', 1)
        audio, rate = sf.read(path)
        add(voice, float(at), soxr.resample(audio if audio.ndim == 1 else audio.mean(axis=1), rate, SR))
    voice *= 0.75 / np.abs(voice).max()
    width = int(0.3 * SR)
    total = np.concatenate([[0.0], np.cumsum((np.abs(voice) > 0.01).astype(float))])
    i = np.arange(N)
    talking = (total[np.clip(i + width // 2, 0, N)] - total[np.clip(i - width // 2, 0, N)]) / width
    write('ad-mix-voice.wav', voice + (bed * 0.62 + fx * 0.6) * (1 - 0.72 * np.clip(talking * 2.5, 0, 1)))
print('sound done')
