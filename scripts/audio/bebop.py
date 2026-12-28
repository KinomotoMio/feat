# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "soundfile==0.14.0", "pyloudnorm==0.2.0"]
# ///
"""Fifty Over. Four independently mixable parts for the Bebop experiment."""
import argparse
import json
import math
import subprocess
from io import BytesIO

import numpy as np
import pyloudnorm
import soundfile as sf
from scipy import signal
from scipy.ndimage import maximum_filter1d, uniform_filter1d

import render as studio

SR = studio.SR
BEAT = 60 / 192
DURATION = 20
INSTRUMENTS = {"Cl", "Clst", "Tpt", "Tpst", "Pno", "Bass", "SN", "Ob", "Crash"}

# Concert pitches. Each token lasts a swung eighth. A dot rests and a dash
# ties through the next subdivision. Both horns can carry the tune alone.
REED = [
    "D5 F5 Bb5 . A5 G5 F5 D5", ". Eb5 G5 C6 B5 Bb5 A5 F5",
    "D5 - . A4 C5 Eb5 D5 B4", "C5 Eb5 G5 A5 Ab5 F5 E5 Eb5",
    "D5 - . F5 . D5 B4 -", ". G4 Bb4 C5 Eb5 G5 F5 Eb5",
    "C5 Ab4 G4 F4 . Bb4 D5 F5", "G5 Bb5 F5 Eb5 . C5 A4 Ab4",
    "G4 C5 Eb5 G5 Bb5 A5 G5 F5", "Eb5 - D5 B4 D5 F5 A5 Ab5",
    "G5 . Eb5 Bb4 D5 Eb5 E5 Gb5", "G5 - . Eb5 D5 Db5 C5 B4",
    "Bb4 D5 F5 A5 C6 Bb5 A5 F5", "Eb5 G5 Bb5 . . G5 D5 Eb5",
    "F5 . D5 Bb4 A4 C5 Eb5 E5", "F5 - D5 - - - . .",
]
BRASS = [
    "Bb4 D5 F5 . Eb5 D5 B4 G4", ". C5 Eb5 G5 Gb5 F5 Eb5 C5",
    "Bb4 - A4 F4 . B4 G4 Ab4", ". G4 C5 Eb5 D5 C5 B4 A4",
    "Bb4 A4 Bb4 D5 F5 . G5 F5", "Eb5 - . D5 C5 Eb5 D5 C5",
    ". F4 Ab4 C5 Eb5 D5 Bb4 Ab4", "Bb4 D5 C5 Bb4 A4 C5 Eb5 Gb5",
    "Eb5 . C5 Ab4 D5 F5 Eb5 D5", "C5 Eb5 D5 . B4 D5 F5 E5",
    "Eb5 - . G4 Bb4 C5 D5 C5", "Bb4 D5 F5 Gb5 A5 Ab5 G5 Eb5",
    "D5 F5 A5 C6 D6 . F5 D5", "C5 Eb5 G5 F5 Eb5 Bb4 F4 Gb4",
    "G4 Bb4 D5 F5 . A4 C5 Db5", "D5 - Bb4 - - - . .",
]
WALK = [
    "Bb1 D2 G1 B1", "C2 Eb2 F2 E2", "D2 F2 G2 B1", "C2 Eb2 F2 A1",
    "Bb1 F2 D2 B1", "C2 G2 F2 E2", "F2 C3 Bb2 D2", "Eb2 G2 Gb2 E2",
    "F2 Ab2 Bb2 D2", "Eb2 G2 D2 Gb2", "G2 D3 C3 B2", "C3 G2 F2 E2",
    "D2 F2 G2 Db2", "C2 Eb2 F2 A2", "Bb2 G2 C2 F2", "Bb1 Bb2 Bb1 F2",
]
CHANGES = [
    ("D3 G3 C4 F4", "F3 B3 Eb4 Ab4"), ("Eb3 Bb3 D4 G4", "Eb3 A3 D4 G4"),
    ("F3 A3 C4 E4", "F3 B3 Eb4 Ab4"), ("Eb3 G3 Bb3 D4", "A3 Eb4 Ab4"),
    ("D3 G3 C4 F4", "F3 B3 D4 G4"), ("Eb3 G3 Bb3 D4", "Eb3 A3 D4 G4"),
    ("Ab3 C4 Eb4 G4", "Ab3 D4 G4"), ("G3 Bb3 D4 F4", "Gb3 A3 C4 Eb4"),
    ("Ab3 C4 Eb4 G4", "Ab3 D4 G4"), ("G3 C4 D4 F4", "Gb3 C4 F4"),
    ("F3 Bb3 D4", "E3 Bb3 D4 A4"), ("Eb3 G3 Bb3 D4", "Eb3 A3 C4 G4"),
    ("F3 A3 C4 E4", "F3 B3 Eb4 Ab4"), ("Eb3 G3 Bb3 D4", "Eb3 A3 D4 G4"),
    ("D3 G3 Bb3 F4", "Eb3 A3 D4 G4"), ("Bb2 D3 G3 C4 F4", "Bb2 G3 C4 D4 F4"),
]


def ride(mix, beat, level, bell=False):
    # A stick, inharmonic bronze partials and a short wash. The quieter skip
    # strokes sit slightly behind beats two and four.
    rng = studio.rng
    t = np.arange(int(SR * 0.68)) / SR
    noise = studio.filt(rng.normal(size=len(t)), 5700, "high")
    x = noise * (0.20 * np.exp(-t * 8.4) + 0.4 * np.exp(-t * 97))
    for i, hz in enumerate([553, 927, 1477, 1982, 2511, 3177, 3391, 4390, 6459, 8203]):
        ring = np.sin(math.tau * hz * rng.uniform(0.994, 1.006) * t)
        x += (0.11 if bell and i < 5 else 0.043) * ring * np.exp(-t * (7.1 + i * 0.82))
    x *= np.minimum(t * 1900, 1) * np.minimum(1, (t[-1] - t) * 33)
    stereo = np.column_stack([x * 0.82, x]) * level
    mix.write("rhythm", beat * BEAT + 0.012 + rng.normal(0, 0.002), stereo, 0.32)


def rhythm(m):
    for i, (low, high) in enumerate(CHANGES):
        m.bar = i
        comp = [(0, 0.49), (1.5, 0.32), (2.5, 0.76)] if i % 3 == 0 else (
            [(0.5, 0.67), (2, 0.45)] if i % 3 == 1 else [(0, 0.86), (2.5, 0.31), (3.5, 0.25)]
        )
        if i == 15:
            comp = [(0, 0.54), (1, 1.74)]
        for at, length in comp:
            m.chord("rhythm", "Pno", at, low if at < 2 else high, length, -25.5, strum=0.004, layer=1)
        for j, key in enumerate(WALK[i].split()):
            if i == 15 and j > 1:
                continue
            down = i * 4 + j
            if j % 2 == 0 or i == 15:
                m.note("rhythm", "Pno", j, key, 0.71, -25, layer=1)
                m.note("rhythm", "Kick", j, 0, 0.28, -30 if j else -26)
            ride(m, down, 0.082 if j % 2 == 0 else 0.119, i % 4 == 0 and j == 0)
            if j % 2 == 1:
                m.note("rhythm", "Hat", j, 0, 0.18, -26, pan=-0.27)
                if i != 15:
                    ride(m, down + 0.63, 0.060)
        if i != 15:
            for at in ((0.5, 2) if i % 4 == 2 else (1.5, 3.5)):
                m.note("rhythm", "SN", at, 0, 0.22, -29, variant="pp_")
        if i in [3, 7, 11]:
            for j in range(3):
                m.note("rhythm", "SN", 3 + j / 3, 0, 0.21, -28 + 2 * j, variant="p_")
        if i in [0, 8, 15]:
            m.note("rhythm", "Crash", 1 if i == 15 else 0, 0, 2.3, -32 if i != 15 else -23)


def bass(m):
    for i, line in enumerate(WALK):
        m.bar = i
        for j, key in enumerate(line.split()):
            if i == 15 and j > 1:
                continue
            length = 1.95 if i == 15 and j == 1 else 0.77
            m.note("gateway", "Bass", j, key, length, -14.2 - (j % 2) * 1.4, layer=3, pan=-0.04)
            if i in (1, 4, 5, 7, 10, 13, 14) and j == 2:
                m.note("gateway", "Bass", 2.5, studio.pitch(key) + 7, 0.31, -18.3, layer=3)


def solo(m, part, bars):
    for i, line in enumerate(bars):
        m.bar = i
        notes = line.split()
        for j, key in enumerate(notes):
            if key in (".", "-"):
                continue
            n = 1
            while j + n < 8 and notes[j + n] == "-":
                n += 1
            tick = j / 2
            length = (0.42 if j % 2 else 0.53) if n == 1 else 0.5 * n - 0.16
            gain = (-20 if j % 2 else -18.5) + (1.7 if j == 0 or i == 15 else 0)
            if part == "api":
                # A composite reed voice, with noisy upper partials behind the clarinet.
                m.note(part, "Clst" if n == 1 else "Cl", tick, key, length, gain, pan=-0.39)
                m.note(part, "Ob", tick, key, length, gain - 9.2, detune=-0.036, pan=-0.34)
            else:
                m.note(part, "Tpst" if n == 1 else "Tpt", tick, key, length, gain, pan=0.41)


class Take(studio.Mix):
    """Keep note attacks from the same take the browser plays, including swing and timing offsets."""

    def __init__(self):
        super().__init__("a", True)
        self.notes = []

    def note(self, part, instrument, *args, **kwargs):
        at, length, pitch = super().note(part, instrument, *args, **kwargs)
        # Oboe doubles the reed, so one fingering covers both samples.
        if part != "rhythm" and instrument != "Ob":
            self.notes.append([round(at * 1000), round(length * 1000), round(pitch)])


def stem(role):
    m = Take()
    m.n = SR * DURATION
    m.send = np.zeros((m.n, 2), dtype=np.float32)
    m.swing8 = 0.107
    m.shuffle = 0
    if role == "rhythm":
        rhythm(m)
    elif role == "gateway":
        bass(m)
    else:
        solo(m, role, REED if role == "api" else BRASS)
    wave = studio.filt(m.parts[role] + m.hall(), 31, "high")
    wave = np.tanh(wave * 1.22)
    wave[:128] *= np.linspace(0, 1, 128)[:, None]
    end = round(0.52 * SR)
    wave[-end:] *= np.cos(np.linspace(0, math.pi / 2, end))[:, None] ** 2
    meter = pyloudnorm.Meter(SR)
    target = {"rhythm": -21.1, "gateway": -22.3, "api": -20.0, "db": -21.0}[role]
    wave *= 10 ** ((target - meter.integrated_loudness(wave)) / 20)
    return wave, m.notes


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--out", type=studio.Path, default=studio.ROOT / "site/assets/audio/bebop.mp3")
    args = parser.parse_args()
    studio.prepare(studio.ROOT / "target/score/samples", args.download, INSTRUMENTS)
    studio.BEAT = BEAT
    studio.rng = np.random.default_rng(37)
    parts, notes = zip(*(stem(role) for role in ["rhythm", "api", "gateway", "db"]))
    audio = np.array(parts)
    # One shared envelope protects every possible blend, including a full quartet.
    ceiling = np.abs(audio).sum(axis=0).max(axis=1)
    peaks = maximum_filter1d(ceiling, round(SR * 0.026))
    limiter = uniform_filter1d(np.maximum(1, peaks / 0.88), round(SR * 0.020))
    audio /= limiter[None, :, None]
    mix = audio.sum(axis=0)
    print("Full ensemble", round(pyloudnorm.Meter(SR).integrated_loudness(mix), 1), "LUFS",
          round(20 * math.log10(np.max(np.abs(mix))), 1), "dBFS")
    # The preview draws the score before a user gesture loads the recording.
    rms = np.sqrt(np.mean(audio.reshape(4, DURATION * 20, -1) ** 2, axis=2))
    levels = np.rint(100 * rms / rms.max()).astype(int).tolist()
    score = {"levels": levels, "notes": notes[1:]}
    args.out.with_suffix(".json").write_text(json.dumps(score, separators=(",", ":")) + "\n")
    wav = BytesIO()
    sf.write(wav, np.concatenate(audio), SR, format="WAV", subtype="PCM_24")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", "pipe:0", "-codec:a", "libmp3lame",
                    "-b:a", "128k", "-write_xing", "1", "-metadata", "title=feat. Fifty Over", str(args.out)],
                   input=wav.getvalue(), check=True)


if __name__ == "__main__":
    main()
