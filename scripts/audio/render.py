# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "soundfile==0.14.0", "pyloudnorm==0.2.0"]
# ///
"""Render the two scores from original note data and VSCO-2-CE single notes.

See site/SCORE.md for the recording credits and regeneration instructions.
"""

import argparse
import json
import math
import re
import subprocess
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.parse import quote

import numpy as np
import pyloudnorm
import soundfile as sf
from scipy import signal
from scipy.ndimage import maximum_filter1d, uniform_filter1d

SR = 44_100
BEAT = 60 / 96
METER = SR // 30
ROOT = Path(__file__).resolve().parents[2]
SNAPSHOT = "52ceb8232052f43e60090dbdccc6eff7d0252ac2"
SAMPLES = defaultdict(list)
TRACKS = ["a-tape", "a-orchestra", "b-tape", "b-orchestra"]
rng = np.random.default_rng(851)
TAU = math.tau
# instrument, position on stage (-1..1), apparent width, high cut, release
CHAIRS = {
    "Cs": (0.34, 0.65, 11300, 0.18),
    "Csp": (0.36, 0.68, 11800, 0.11),
    "Cp": (0.28, 0.62, 14000, 0.17),
    "Ct": (0.28, 0.68, 11500, 0.19),
    "Vp": (-0.46, 0.68, 15300, 0.14),
    "Vsp": (-0.51, 0.71, 14400, 0.12),
    "Vs": (-0.54, 0.76, 12200, 0.2),
    "Vt": (-0.5, 0.75, 12100, 0.2),
    "Va": (-0.04, 0.7, 12500, 0.21),
    "Vasp": (-0.14, 0.7, 11800, 0.13),
    "Bs": (0.22, 0.57, 8800, 0.23),
    "Bsp": (0.19, 0.57, 9000, 0.15),
    "Bass": (0.11, 0.58, 7300, 0.17),
    "Horn": (0.07, 0.46, 8100, 0.2),
    "Hurst": (0.08, 0.48, 8400, 0.11),
    "Trb": (0.32, 0.42, 8000, 0.19),
    "Trbst": (0.32, 0.44, 8100, 0.12),
    "Tpt": (0.28, 0.38, 7200, 0.17),
    "Tpst": (0.28, 0.42, 8100, 0.11),
    "Ob": (-0.06, 0.43, 9100, 0.13),
    "Cl": (0.11, 0.51, 10700, 0.15),
    "Clst": (0.11, 0.52, 12900, 0.09),
    "Fl": (-0.18, 0.56, 12700, 0.15),
    "Flst": (-0.18, 0.54, 15300, 0.1),
    "Pno": (-0.09, 0.89, 12700, 0.27),
    "Harp": (-0.34, 0.69, 13200, 0.4),
    "Glock": (0.48, 0.58, 16500, 0.59),
    "Marimba": (0.08, 0.62, 13300, 0.22),
    "Timp": (0.07, 0.72, 8200, 0.34),
    "Sh": (0.38, 0.53, 14600, 0.075),
    "SN": (-0.27, 0.56, 13100, 0.13),
    "BD": (0.01, 0.46, 11600, 0.33),
    "Wood": (-0.39, 0.36, 9700, 0.11),
    "Crash": (0.33, 0.81, 15700, 0.53),
    "Susp": (-0.37, 0.82, 15800, 0.46),
    "Keys": (-0.12, 0.9, 10800, 0.15),
    "Sine": (0.06, 0.51, 12400, 0.11),
    "Sub": (0, 0.03, 5200, 0.059),
    "Kick": (0, 0.08, 13100, 0.02),
    "Clap": (-0.03, 0.5, 14700, 0.02),
    "Hat": (0.32, 0.35, 15600, 0.02),
}
UNPITCHED = {"BD", "SN", "Sh", "Wood", "Crash", "Susp"}
SYNTH = {"Keys", "Sub", "Sine", "Kick", "Clap", "Hat"}
ONSET = {
    "Cl": 0.023,
    "Fl": 0.025,
    "Horn": 0.036,
    "Cs": 0.053,
    "Vs": 0.081,
    "Va": 0.073,
    "Bs": 0.068,
    "Vt": 0.047,
    "Ct": 0.033,
    "Ob": 0.034,
}


def prepare(cache, download, only=None):
    """Load exactly the pinned round robins, even in a shared sample cache."""
    manifest = Path(__file__).with_name("samples.tsv").read_text().splitlines()

    if only is not None:
        manifest = [line for line in manifest if line.split("\t")[1] in only]

    def fetch(line):
        digest, alias, path = line.split("\t")
        file = cache / alias / Path(path).name
        if file.is_file() and sha256(file.read_bytes()).hexdigest() == digest:
            return alias, file
        if not download:
            raise SystemExit(f"Missing or corrupt {file}. Run again with --download.")
        url = f"https://raw.githubusercontent.com/sgossner/VSCO-2-CE/{SNAPSHOT}/{quote(path)}"
        data = subprocess.check_output(["curl", "-fsS", "--retry", "2", "--max-time", "60", url])
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"Unexpected contents for {path}")
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_bytes(data)
        return alias, file

    with ThreadPoolExecutor(max_workers=6) as pool:
        for alias, file in pool.map(fetch, manifest):
            SAMPLES[alias].append(file)


def pitch(name):
    if isinstance(name, (float, int, np.number)):
        return name
    return 12 * (int(name[-1]) + 1) + "C.D.EF.G.A.B".index(name[0]) + name.count("#") - name.count("b")


def filt(x, cutoff, kind="low", order=2):
    sos = signal.butter(order, cutoff, btype=kind, fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def rms(x):
    return np.sqrt(np.mean(x * x) + 1e-16)


def intensity(x):
    # Use the strongest 55 ms, not whole-file RMS. Decays can vary by seconds.
    n = min(int(SR * 0.055), len(x))
    power = np.mean(x[: SR * 2] ** 2, axis=1)
    return np.sqrt(np.max(uniform_filter1d(power, n)) + 1e-12)


@lru_cache(None)
def bank(inst):
    notes = []
    for f in sorted(SAMPLES[inst]):
        name = f.stem
        if inst in UNPITCHED:
            notes.append((f, 0, 0))
            continue
        if inst == "Timp":
            root = [41.5, 46.9, 49.4, 52.4, 54.2][int(name[7]) - 1]
        else:
            # This collection mostly numbers middle C as C3.
            note = re.search(r"_([A-G]#?\d)", name)[1]
            root = pitch(note) + (0 if inst in {"Harp", "Pno"} else 12)
        layer = re.search(r"_v(\d)", name)
        dyn = int(layer[1]) if layer else (1 if "_pp_" in name else 2)
        notes.append((f, root, dyn))
    assert notes, inst
    return notes


@lru_cache(72)
def sample(path):
    data, rate = sf.read(path, always_2d=True, dtype="float32")
    data = data[: rate * 5]
    if rate != SR:
        data = signal.resample_poly(data, SR, rate, axis=0)
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    # Preserve the acoustic attack but remove silence before it.
    energy = np.max(np.abs(data), axis=1)
    first = np.argmax(energy > 0.07 * energy.max())
    data = data[max(0, first - int(0.010 * SR)) :]
    return data / intensity(data)


def instrument(inst, key, colour, index, length, variant=None):
    choices = bank(inst)
    if inst in UNPITCHED:
        if variant:
            choices = [c for c in choices if variant in c[0].stem]
        assert choices, (inst, variant)
        f, root, _ = choices[index % len(choices)]
    else:
        distance = min(abs(note - key) for _, note, _ in choices)
        near = [c for c in choices if abs(c[1] - key) == distance]
        best = min(abs(c[2] - colour) for c in near)
        near = [c for c in near if abs(c[2] - colour) == best]
        f, root, _ = near[index % len(near)]
    # Small deviations avoid a machine-gun repeat on pulses and pizzicati.
    ratio = 2 ** ((key - root + rng.normal(0, 0.035)) / 12)
    raw = sample(f)[: math.ceil(length * SR * ratio) + 12]
    frac = Fraction(float(1 / ratio)).limit_denominator(620)
    return signal.resample_poly(raw, frac.numerator, frac.denominator, axis=0)


def synth(inst, key, length, colour):
    t = np.arange(round(SR * length)) / SR
    noise = rng.standard_normal(len(t))
    hz = 440 * 2 ** ((key - 69) / 12)
    p = TAU * hz * t
    if inst == "Kick":
        body = np.sin(TAU * (52 * t + 2.4 * (1 - np.exp(-67 * t)) + 0.19 * (1 - np.exp(-780 * t))))
        tone = np.tanh(1.5 * body) * np.exp(-10 * t) + 0.13 * noise * np.exp(-350 * t)
    elif inst == "Clap":
        shell = 0.79 * np.sin(TAU * 188 * t + 2 * (1 - np.exp(-59 * t))) + 0.32 * np.sin(TAU * 329 * t)
        tail = filt(filt(noise, 1400, "high"), 7900)
        clap = sum(np.exp(-np.abs(t - x) * 410) for x in [0.002, 0.009, 0.015, 0.021])
        tone = shell * np.exp(-29 * t) + tail * (0.93 * np.exp(-15 * t) + 0.67 * clap)
    elif inst == "Hat":
        edge = filt(noise, 8470, "high", 4)
        ring = sum(np.sign(np.sin(TAU * f * t)) for f in [3120, 5080, 7023, 9480])
        tone = (0.25 * ring + edge) * np.exp(-t * (14 if colour == 3 else 52))
    elif inst == "Sub":
        phase = p + 0.21 * (1 - np.exp(-109 * t))
        tone = np.tanh(
            1.5
            * (
                np.sin(phase)
                + 0.51 * np.sin(2 * phase) * np.exp(-2 * t)
                + 0.18 * np.sin(3 * phase) * np.exp(-4 * t)
            )
        )
        tone += (0.08 * np.sin(5 * phase) + 0.08 * noise) * np.exp(-91 * t)
        tone *= (1 - np.exp(-530 * t)) * np.exp(-0.69 * t)
    elif inst == "Keys":
        # Soft, tine-like strike and a slow, narrow stereo tremolo.
        core = np.sin(p + 0.37 * colour * np.exp(-4.8 * t) * np.sin(p * 2.008))
        tine = 0.24 * np.sin(p * 2.0007) * np.exp(-1.28 * t) + 0.16 * np.sin(p * 6.989) * np.exp(-9 * t)
        tone = (core + tine) * (1 - np.exp(-650 * t)) * np.exp(-1.3 * t)
        return tone[:, None] * (1 + 0.11 * np.sin((TAU * 4.17 * t)[:, None] + [-0.7, 0.7]))
    else:
        vibr = 0.32 * np.sin(TAU * 5.6 * t) * (1 - np.exp(-5 * t))
        ph = p + vibr + 0.93 * (np.exp(-63 * t))
        tone = np.sin(ph) + 0.19 * np.sin(2 * ph) * np.exp(-1.5 * t) + 0.21 * np.sin(3 * ph) * np.exp(-5 * t)
        tone *= (1 - np.exp(-121 * t)) * np.exp(-0.94 * t)
    out = np.repeat(tone[:, None], 2, axis=1)
    return out / intensity(out)


class Mix:
    def __init__(self, side, tape):
        self.tape = tape
        self.a = side == "a"
        self.name = side + ("-tape" if tape else "-orchestra")
        self.n = (35 if self.a else 15) * SR
        self.parts = defaultdict(lambda: np.zeros((self.n, 2), dtype=np.float32))
        self.send = np.zeros((self.n, 2), dtype=np.float32)
        self.rr = defaultdict(int)
        self.triggers = []
        self.bar = 0
        self.shuffle = 0.017 if self.a else 0.065
        self.swing8 = 0 if self.a else 0.062
        self.drive = 1.0

    def write(self, stem, start, x, send):
        i = int(start * SR)
        if i < 0:
            x = x[-i:]
            i = 0
        end = min(self.n, i + len(x))
        if i >= end:
            return
        self.parts[stem][i:end] += x[: end - i]
        self.send[i:end] += x[: end - i] * send

    def note(
        self,
        stem,
        inst,
        tick,
        name,
        dur,
        gain,
        *,
        layer=2,
        detune=0,
        pan=None,
        verb=None,
        variant=None,
        roll=False,
        offset=0,
        wobble=1,
    ):
        # Quarter-notes. One four-beat measure per collaboration journal entry.
        t = self.bar * 4 + tick
        skew = self.shuffle if round(tick * 4) % 2 else self.swing8 if round(tick * 2) % 2 else 0.0
        start = (t + skew) * BEAT + offset + rng.normal(0, 0.007 if inst not in SYNTH else 0.003) * wobble
        attack = start  # Musical onset before sample pre-roll.
        db = gain + rng.normal(0, 0.47) + 20 * math.log10(self.drive)
        key = pitch(name) + detune
        pos, width, cut, release = CHAIRS[inst]
        if pan is not None:
            pos = pan
        if inst in SYNTH and inst not in ("Keys", "Sine"):
            verb = 0.025 if verb is None else verb
        if verb is None:
            verb = 0.52 if inst in ("Bass", "Bsp", "Bs", "BD") else 0.89
        index = self.rr[inst, key]
        self.rr[inst, key] += 1
        duration = BEAT * dur
        length = duration + release
        if inst in SYNTH:
            data = synth(inst, key, length, layer)
        else:
            data = instrument(inst, key, layer, index, length, variant)
            start -= min(0.042, ONSET.get(inst, 0) * 0.7)
        data = data[: int(length * SR)]
        n = len(data)
        t = np.arange(n) / SR
        mono = data.mean(axis=1)[:, None]
        left_right = mono + width * (data - mono)
        stereo = left_right * np.sqrt([1 - pos, 1 + pos])
        cutoff = cut * (0.81 if self.tape else 1)
        if layer < 2:
            cutoff *= 0.82
        stereo = filt(stereo, cutoff)
        fade = np.clip(t / 0.0013, 0, 1) * np.clip((n / SR - t) / min(release, n / SR * 0.36), 0, 1) ** 1.65
        if inst in ONSET:
            # Long notes bloom slightly between the players' attacks.
            phase = np.clip(t / max(duration, 0.1), 0, 1)
            fade *= 0.77 + 0.28 * np.sin(phase * math.pi * 0.96) + 0.07 * phase
        if roll:
            fade *= 0.12 + 0.95 * (t / length) ** 2
        x = stereo * (fade * 10 ** (db / 20))[:, None]
        self.write(stem, start, x, verb)
        if inst == "Kick":
            self.triggers.append(max(0, start))
        return max(0, attack), duration, key

    def run(self, stem, inst, notes, gain, transpose=0, **opts):
        for step in notes:
            tick, key, length = step[:3]
            lift = step[3] if len(step) > 3 else 0
            self.note(stem, inst, tick, pitch(key) + transpose, length, gain + lift, **opts)

    def chord(self, stem, inst, tick, chord, dur, gain, *, strum=0.006, **opts):
        for i, name in enumerate(chord.split()):
            self.note(stem, inst, tick, name, dur, gain, offset=i * strum, **opts)

    def hall(self):
        # Independent reflections build a small scoring stage or a tall hall.
        tail = 0.91 if self.tape else 1.94
        t = np.arange(round(SR * tail)) / SR
        delay = 0.014 if self.tape else 0.026
        wet = np.zeros_like(self.send, dtype=np.float64)
        for channel in range(2):
            u = np.maximum(0, t - delay)
            wave = rng.standard_normal(len(t)) * np.exp(-6.8 * u / tail)
            wave *= np.minimum(1, u * 37)
            ir = filt(wave, 6400) + 1.6 * filt(wave, 1600)
            ir /= np.linalg.norm(ir)
            ir *= 0.21 if self.tape else 0.39
            for j in range(7):
                n = int((delay + j * 0.009 + rng.uniform(0.001, 0.007)) * SR)
                ir[n] += (0.042 if self.tape else 0.083) * (-0.84) ** j
            dry = self.send[:, channel] + 0.19 * self.send[:, 1 - channel]
            wet[:, channel] = signal.oaconvolve(filt(dry, 145, "high"), ir)[: self.n]
        return wet

    def finish(self, target, meters):
        full = sum(self.parts.values()) + self.hall()
        if self.tape:
            # The kick makes a little room, never enough to mask a note.
            env = np.ones(self.n)
            pulse = 1 - 0.22 * np.exp(-np.arange(int(SR * 0.4)) / (0.088 * SR))
            for moment in self.triggers:
                i = round(moment * SR)
                env[i : i + len(pulse)] *= pulse[: min(len(pulse), self.n - i)]
            full *= env[:, None]
            full = filt(full, 14800, order=3)
            full = np.tanh(full * 0.44) / 0.44
            # Small speed drift, predominantly in the upper range.
            t = np.arange(self.n) / SR
            drift = 0.00048 * np.sin(4.7 * t) + 0.000032 * np.sin(42 * t) + 0.000012 * np.sin(125 * t)
            for c in range(2):
                full[:, c] = np.interp(t + drift, t, full[:, c])
            noise = filt(rng.normal(size=full.shape), 8000)
            full += 0.00074 * filt(noise, 2000, "high")
            if self.a:
                # As the first plan fails, a deck briefly loses speed. The
                # transition ends on the next bar line with a fresh attack.
                end = int(SR * 25)
                size = int(SR * 0.46)
                pos = np.linspace(0, 1, size)
                at = size * (pos - pos**3 / 3)
                for c in range(2):
                    full[end - size : end, c] = np.interp(at, np.arange(size), full[end - size : end, c]) * (
                        1 - pos**5
                    )
            full += 0.19 * filt(full, 1900, "high")
        else:
            # Reduce low-mid room buildup. Brass, timpani and the very quiet
            # stick attacks need space on phone speakers as well as headphones.
            for hz, db, q in [(105, 2.7, 0.67), (465, -1.9, 0.86), (5380, 3.8, 0.54)]:
                b, a = signal.iirpeak(hz, q, SR)
                full += signal.lfilter(b, a, full, axis=0) * (10 ** (db / 20) - 1)
            full = 0.91 * full + 0.09 * full.mean(axis=1, keepdims=True)
        full = filt(full, 32, "high", 3)
        full[:150] *= np.linspace(0, 1, 150)[:, None]
        release = np.ones(self.n)
        release[-int(SR * 1.07) :] = np.sin(np.linspace(math.pi / 2, 0, int(SR * 1.07))) ** 2
        full *= release[:, None]
        # Gentle mastering bus compression and a short look-ahead peak limiter.
        power = uniform_filter1d(np.mean(full**2, axis=1), int(0.12 * SR))
        level = np.sqrt(np.maximum(1e-12, power))
        ceiling = np.quantile(level, 0.46)
        full *= (np.maximum(level / ceiling, 1) ** (-0.41 if self.tape else -0.29))[:, None]
        loud = pyloudnorm.Meter(SR)
        target_db = -15.0 if self.tape else -15.7
        for _ in range(3):
            full *= 10 ** ((target_db - loud.integrated_loudness(full)) / 20)
            peaks = maximum_filter1d(abs(full).max(axis=1), int(0.036 * SR))
            limiter = uniform_filter1d(np.maximum(1.0, peaks / 0.813), int(0.027 * SR))
            full /= limiter[:, None]

        def meter(x):
            frames = np.sqrt(np.mean(x.reshape(-1, METER, 2) ** 2, axis=(1, 2)))
            return (
                np.rint(100 * np.minimum(1, frames / max(1e-7, np.quantile(frames, 0.992))) ** 0.73)
                .astype(int)
                .tolist()
            )

        meters[self.name] = {role: meter(x * release[:, None]) for role, x in self.parts.items()}
        meters[self.name]["mix"] = meter(full)
        print(
            self.name,
            round(loud.integrated_loudness(full), 1),
            "LUFS",
            round(20 * np.log10(abs(full).max()), 2),
            "dBFS",
            "stereo",
            round(np.corrcoef(full.T)[0, 1], 3),
            flush=True,
        )
        wav = BytesIO()
        sf.write(wav, full, SR, format="WAV", subtype="PCM_24")
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-y",
                "-i",
                "pipe:0",
                "-codec:a",
                "libmp3lame",
                "-b:a",
                "128k",
                "-ar",
                str(SR),
                "-write_xing",
                "1",
                "-metadata",
                "title=feat. " + self.name,
                "-metadata",
                "album=Agents in concert",
                str(target / (self.name + ".mp3")),
            ],
            input=wav.getvalue(),
            check=True,
        )


def palette(target):
    """Pack two-second notes for the in-browser arranger, including their room tails."""
    instruments = {
        "Vsp": 74, "Cl": 67, "Fl": 76, "Horn": 60, "Cp": 55, "Harp": 65,
        "Marimba": 67, "Pno": 65, "Bsp": 40, "Vs": 71, "Cs": 52, "Glock": 83,
        "Ob": 70, "Timp": 46, "Keys": 65, "Kick": 36, "Sub": 40, "Hat": 60, "Clap": 60,
    }
    notes = []
    index = {}
    for inst, key in instruments.items():
        mix = Mix("b", inst in SYNTH)
        mix.note("solo", inst, 0, key, 1.96, 0, offset=0.05, wobble=0)
        note = (mix.parts["solo"] + mix.hall())[: 2 * SR]
        note *= min(0.17 / intensity(note), 0.8 / np.max(abs(note)))
        n = round(0.31 * SR)
        note[-n:] *= np.cos(np.linspace(0, math.pi / 2, n))[:, None] ** 2
        energy = np.sqrt(np.mean(note.reshape(-1, METER, 2) ** 2, axis=(1, 2)))
        index[inst] = {
            "start": 2 * len(notes),
            "pitch": key,
            "levels": np.rint(100 * np.minimum(energy / 0.17, 1)).astype(int).tolist(),
        }
        notes.append(note)
    wav = BytesIO()
    sf.write(wav, np.concatenate(notes), SR, format="WAV", subtype="PCM_24")
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-i", "pipe:0", "-c:a", "libmp3lame",
         "-b:a", "96k", "-write_xing", "1", str(target / "palette.mp3")],
        input=wav.getvalue(), check=True,
    )
    (target / "palette.json").write_text(json.dumps(index, separators=(",", ":")) + "\n")


def main():
    from pieces import studio, triage

    global rng
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--track", action="append", choices=TRACKS, help="Render only this track. Repeat to select more."
    )
    parser.add_argument("--out", type=Path, default=ROOT / "site/assets/audio")
    parser.add_argument("--cache", type=Path, default=ROOT / "target/score/samples")
    parser.add_argument(
        "--download", action="store_true", help="Fetch missing CC0 recordings (253 MB on first run)."
    )
    parser.add_argument("--palette", action="store_true", help="Render only the personal trace note bank.")
    args = parser.parse_args()
    prepare(args.cache, args.download)
    args.out.mkdir(exist_ok=True, parents=True)
    if args.palette:
        return palette(args.out)
    path = args.out / "levels.json"
    levels = json.loads(path.read_text()) if args.track and path.is_file() else {}
    for i, name in enumerate(TRACKS):
        if args.track and name not in args.track:
            continue
        rng = np.random.default_rng(851 + i)
        mix = Mix(name[0], name.endswith("tape"))
        if mix.a:
            triage(mix)
        else:
            studio(mix)
        mix.finish(args.out, levels)
    path.write_text(json.dumps(levels, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
