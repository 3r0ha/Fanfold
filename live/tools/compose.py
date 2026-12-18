"""Rebuild Fanfold's three instrumental cues with Python, numpy, scipy and LAME.

Run python3 live/tools/compose.py. No samples, soundfonts or network needed.
Each piece is eight bars. Events and effects wrap onto the next cycle, so
releases, reverb, and the beat before the downbeat survive the loop point.
"""

import math
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy import signal
from scipy.io import wavfile

RATE = 48000
TAU = math.tau
TRACKS = Path(__file__).resolve().parents[1] / "public" / "tracks"


def tone(phase):
    return np.sin(TAU * phase)


def filt(x, hz, kind="lowpass", order=2):
    return signal.sosfilt(
        signal.butter(order, hz, kind, fs=RATE, output="sos"), x, axis=0
    )


def rms(x):
    return np.sqrt(np.mean(x * x))


def envelope(t, rise, fall):
    return np.minimum(t / rise, 1) * np.minimum((t[-1] - t) / fall, 1)


def synth(voice, note, t):
    freq = 440 * 2 ** ((note - 69) / 12)
    ph = t * freq
    if voice == "bass":
        attack = np.exp(-15 * t)
        wave = tone(ph) + (0.28 + 0.3 * attack) * tone(ph * 2) + 0.19 * tone(ph * 3)
        return np.tanh(wave * 1.24) * envelope(t, 0.006, 0.042)
    if voice == "keys":
        # Tine with a short, slightly inharmonic strike and drifting pickup.
        p = ph + 0.11 * np.exp(-9 * t) * tone(ph * 3.012)
        wave = 0.67 * tone(p) + 0.33 * tone(ph * 0.998) + 0.16 * tone(2.003 * ph)
        return (
            wave
            * envelope(t, 0.008, 0.085)
            * np.exp(-1.35 * t)
            * (0.93 + 0.07 * tone(4.2 * t))
        )
    if voice == "bell":
        p = ph + 0.207 * np.exp(-15 * t) * tone(ph * 1.998)
        wave = tone(p) + 0.22 * tone(2.01 * ph) + 0.087 * tone(4.98 * ph)
        return wave * envelope(t, 0.005, 0.085) * np.exp(-4.1 * t)
    if voice == "pad":
        wave = (
            tone(ph + 0.06 * tone(0.75 * t))
            + 0.44 * tone(ph * 1.998)
            + 0.23 * tone(ph * 3)
        )
        return wave * envelope(t, 0.19, 0.45) * 0.74
    # Finite partials with a slow vibrato, a second detuned oscillator and
    # separate amplitude and harmonic envelopes for the synthwave voices.
    p = ph + 0.044 * tone(4.7 * t) * (1 - np.exp(-6 * t))
    decay = {"lead": 2, "brass": 4, "pluck": 13}[voice]
    bright = np.exp(-decay * t)
    wave = 0.59 * tone(p) + 0.41 * tone(0.996 * ph)
    for partial in range(2, 13):
        wave += ((0.2 + 0.65 * bright) / partial) * tone(ph * partial + 0.014 * partial)
    if voice == "pluck":
        wave *= np.exp(-6 * t)
    return wave * envelope(t, 0.012 if voice == "lead" else 0.004, 0.052)


class Mix:
    def __init__(self, bpm, swing):
        self.beat = 60 / bpm
        self.swing = swing
        self.n = round(32 * self.beat * RATE)
        self.rng = np.random.default_rng(bpm)
        self.dry, self.keys, self.echo = [np.zeros((self.n, 2)) for _ in range(3)]
        self.pump = np.ones(self.n)

    def start(self, tick):
        shuffle = self.swing if tick % 2 == 1 else 0
        return round((tick + shuffle) * self.beat * RATE / 4) % self.n

    def place(self, bus, tick, mono, level, pan=0):
        pos = self.start(tick)
        side = np.array([math.sqrt(1 - pan), math.sqrt(1 + pan)]) * level
        x = mono[:, None] * side
        head = min(self.n - pos, len(x))
        bus[pos : pos + head] += x[:head]
        bus[: len(x) - head] += x[head:]

    def hit(self, tick, drum, volume=1):
        times = {"kick": 0.41, "snare": 0.26, "hat": 0.066, "open": 0.238, "rim": 0.137}
        t = np.arange(round(times[drum] * RATE)) / RATE
        air = self.rng.standard_normal(len(t))
        pan = self.rng.uniform(-0.25, 0.25)
        if drum == "kick":
            ph = 49 * t + 1.63 * (1 - np.exp(-55 * t)) + 0.43 * (1 - np.exp(-390 * t))
            y = 0.67 * np.tanh(1.7 * tone(ph)) * np.exp(-8.1 * t)
            y += 0.11 * filt(air, 4100) * np.exp(-240 * t)
            pan = 0
            idx = (self.start(tick) + np.arange(len(t))) % self.n
            self.pump[idx] = np.minimum(self.pump[idx], 1 - 0.68 * np.exp(-11 * t))
        elif drum == "snare":
            y = (
                0.286
                * (tone(182 * t + 0.42 * (1 - np.exp(-70 * t))) + 0.35 * tone(333 * t))
                * np.exp(-24 * t)
            )
            # Uneven flams of filtered noise.
            env = np.exp(-16 * t)
            for onset in (0.009, 0.017, 0.031):
                env += np.where(t > onset, 0.69 * np.exp(-93 * (t - onset)), 0)
            y += 0.23 * filt(air, (1120, 9200), "bandpass") * env
        elif drum == "rim":
            y = (
                0.24
                * (tone(485 * t) + 0.64 * tone(827 * t) + 0.4 * tone(1820 * t))
                * np.exp(-72 * t)
            )
            y += 0.26 * filt(air, (1900, 9100), "bandpass") * np.exp(-105 * t)
        else:
            y = 0.102 * filt(air, (6800, 14800), "bandpass")
            y *= np.exp(-(22 if drum == "open" else 85) * t)
        self.place(self.dry, tick, y * envelope(t, 0.0009, 0.006), volume, pan)

    def note(self, tick, note, length, volume, voice="keys", pan=0):
        t = np.arange(round(length * self.beat * RATE / 4)) / RATE
        bus = self.echo if voice in ("lead", "bell", "pluck") else self.keys
        self.place(bus, tick, synth(voice, note, t), volume, pan)

    def chord(self, tick, notes, length, volume, voice="keys"):
        for i, note in enumerate(notes):
            self.note(tick + i * 0.019, note, length, volume, voice, (-1) ** i * 0.36)

    def line(self, tick, notes, volume, voice="bell"):
        for delay, note, length in notes:
            self.note(
                tick + delay,
                note,
                length,
                volume * self.rng.uniform(0.87, 1),
                voice,
                0.12,
            )

    def finish(self, space):
        lead = self.echo.copy()
        for i, amount in enumerate((0.33, 0.16, 0.09), 1):
            p = np.roll(self.echo, self.start(3 * i), axis=0)
            lead[:, i % 2] += amount * filt(p[:, (i + 1) % 2], 3100)
        room = self.keys * 0.45 + lead
        # Diffuse reflections via circular convolution.
        t = np.arange(self.n) / RATE
        for c in range(2):
            impulse = filt(self.rng.standard_normal(self.n), (325, 5600), "bandpass")
            impulse *= (t > 0.027) * np.exp(-4.7 * t)
            response = np.fft.rfft(impulse / np.linalg.norm(impulse))
            room[:, c] = np.fft.irfft(response * np.fft.rfft(room[:, c]))
        stereo = self.dry + (self.keys + lead + space * room) * self.pump[:, None]
        # Wrap the master filter's memory around the start of the loop too.
        master = filt(np.concatenate([stereo[-RATE:], stereo]), 26, "highpass")[
            -self.n :
        ]
        # Bring out the upper partials of the keyboard on small speakers
        # while keeping bass and kick centered for a mono stream downmix.
        mono = master.mean(axis=1, keepdims=True)
        master += 0.56 * (master - mono)
        bins = np.fft.rfftfreq(self.n, 1 / RATE)
        shelf = 1 + 0.56 * bins**2 / (bins**2 + 1100**2)
        master = np.fft.irfft(np.fft.rfft(master, axis=0) * shelf[:, None], axis=0)
        return 0.845 * np.tanh(master * 0.182 / rms(master))


def drift():
    m = Mix(96, 0.145)
    changes = [
        (38, (53, 60, 64, 69)),
        (31, (53, 59, 64, 69)),
        (36, (52, 59, 62, 67)),
        (33, (55, 61, 64, 72)),
    ]
    motif = [
        [(2, 69, 2), (5, 72, 1.8), (7, 76, 3.8), (12, 74, 2), (14, 72, 2)],
        [(0, 71, 4), (6, 69, 1.5), (9, 67, 2), (11, 64, 4)],
        [(2, 67, 2), (5, 71, 2), (7, 74, 3.8), (13, 72, 1.8)],
        [(0, 69, 3), (6, 67, 1.8), (8, 64, 4), (14, 61, 1.5)],
    ]
    for bar in range(8):
        b = bar * 16
        root, chord = changes[bar % 4]
        if bar == 6:
            root, chord = 34, (53, 57, 60, 62)
        for t in (0, 6, 10 if bar % 2 else 9):
            m.hit(b + t, "kick", 0.9 if t else 1)
        for t in (4, 12):
            m.hit(b + t + 0.08, "snare", 0.89)
            m.hit(b + t + 0.04, "rim")
        for t in range(0, 16, 2):
            m.hit(
                b + t,
                "open" if t == 14 and bar % 2 else "hat",
                0.52 if t % 4 == 0 else 0.97,
            )
            if t in (2, 8, 12):
                m.hit(b + t + 1, "hat", 0.41)
        m.chord(b, chord, 5.3, 0.118)
        m.chord(b + 6, chord, 1.55, 0.085)
        m.chord(b + 9, chord, 4, 0.098)
        for t, n, l in [
            (0, root, 4.7),
            (6, root + 12, 1.5),
            (8, root + 7, 2.7),
            (11, root, 2.1),
            (14, root + 12, 1.45),
        ]:
            m.note(b + t, n, l, 0.266, "bass")
        line = motif[bar % 4]
        if bar == 4:
            line = [(1, 76, 1.6), (3, 77, 2), (6, 81, 3.7), (11, 76, 4)]
        if bar == 6:
            line = [(0, 72, 2), (3, 74, 2.4), (7, 77, 4), (13, 74, 2.7)]
        m.line(b, line, 0.19)
    return m.finish(0.215)


def orbit():
    m = Mix(120, 0)
    progression = [
        (38, (54, 57, 62, 64)),
        (33, (52, 57, 59, 61)),
        (40, (52, 56, 59, 66)),
        (30, (54, 57, 61, 64)),
    ]
    hook = [
        [(0, 69, 3.7), (4, 73, 1.9), (6, 76, 5.8), (12, 74, 3.7)],
        [(0, 73, 6), (8, 69, 2), (10, 71, 2), (12, 73, 3.7)],
        [(0, 71, 5.7), (6, 68, 4), (10, 66, 2), (12, 64, 3.8)],
        [(0, 66, 8), (10, 64, 1.9), (12, 69, 3.7)],
    ]
    for bar in range(8):
        b = bar * 16
        root, chord = progression[bar % 4]
        m.chord(b, chord, 16.3, 0.086, "brass")
        for q in range(4):
            t = b + 4 * q
            if not (bar == 7 and q == 3):
                m.hit(t, "kick")
                m.hit(t + 2, "open", 0.97)
            if q % 2:
                m.hit(t, "snare", 1.02)
            m.hit(t + 1, "hat", 0.51)
            m.hit(t + 3, "hat", 0.37)
            m.note(t, root, 1.9, 0.26, "bass")
            m.note(t + 2, root + 12 if q != 3 else root + 7, 1.65, 0.21, "bass")
            for j in (0, 1, 2, 3):
                m.note(
                    t + j,
                    chord[(j + q) % 4] + 12,
                    1.78,
                    0.082,
                    "pluck",
                    0.49 * (-1) ** j,
                )
        m.line(b, hook[bar % 4], 0.189, "lead")
        if bar >= 4:
            m.line(b, [(t, n - 12, l) for t, n, l in hook[bar % 4]], 0.077, "lead")
        if bar in (3, 7):
            for t in (13, 14, 15):
                m.hit(b + t, "snare", 0.19 + 0.13 * (t - 13))
    return m.finish(0.218)


def hush():
    m = Mix(80, 0.205)
    progression = [
        (31, (53, 58, 62, 69)),
        (39, (55, 58, 62, 65)),
        (34, (53, 57, 62, 65)),
        (41, (53, 57, 60, 62)),
    ]
    hook = [
        [(2, 74, 4), (7, 77, 2.6), (11, 81, 3.6)],
        [(0, 79, 6), (10, 77, 4)],
        [(2, 74, 3), (6, 72, 3), (10, 69, 4.5)],
        [(0, 65, 6), (9, 69, 2), (12, 72, 4)],
    ]
    for bar in range(8):
        b = bar * 16
        root, chord = progression[bar % 4]
        m.chord(b - 1, chord, 18, 0.086, "pad")
        m.chord(b + 7, chord, 5.5, 0.092)
        m.chord(b + 13, chord, 3.8, 0.051)
        for tick in (0, 7, 10) if bar % 2 == 0 else (0, 6, 9, 14):
            m.hit(b + tick, "kick", 0.76)
        for tick in (4, 12):
            m.hit(b + tick, "rim", 1.13)
            m.hit(b + tick + 0.055, "snare", 0.51)
        for tick in (0, 2, 3, 5, 6, 8, 9, 11, 14, 15):
            m.hit(b + tick, "hat", m.rng.uniform(0.38, 0.84))
        m.note(b, root, 6.7, 0.218, "bass")
        m.note(b + 7, root - 12 if root > 36 else root, 4.6, 0.192, "bass")
        if bar % 2:
            m.note(b + 13, root + 7, 2, 0.141, "bass")
        m.line(b, hook[bar % 4], 0.147)
        if bar >= 4:
            m.line(b + 2, [(t, n - 12, l) for t, n, l in hook[bar % 4]], 0.078, "keys")
    return m.finish(0.51)


def export(make):
    name = make.__name__
    data = make()
    # A two-millisecond cosine taper keeps MP3 filterbank edge padding from
    # adding a tick even when there is a sustained pickup across the seam.
    edge = (1 - np.cos(np.linspace(0, np.pi, RATE // 500))) / 2
    data[: len(edge)] *= edge[:, None]
    data[-len(edge) :] *= edge[::-1, None]
    with TemporaryDirectory() as d:
        src = Path(d) / "track.wav"
        decoded = Path(d) / "decoded.wav"
        mp3 = Path(d) / f"{name}.mp3"
        wavfile.write(src, RATE, np.rint(data * 32767).astype("<i2"))
        subprocess.run(
            [
                "lame",
                "--silent",
                "-V",
                "1",
                "--tt",
                name.title(),
                "--ta",
                "Fanfold",
                str(src),
                str(mp3),
            ],
            check=True,
        )
        subprocess.run(
            ["lame", "--silent", "--decode", str(mp3), str(decoded)], check=True
        )
        sr, pcm = wavfile.read(decoded)
        assert pcm.shape == data.shape and sr == RATE
        audio = pcm.astype(float) / 32768
        peak = np.max(np.abs(audio))
        seam = np.max(np.abs(audio[0] - audio[-1]))
        print(
            name,
            len(audio) / sr,
            "seconds",
            len(audio),
            "frames",
            20 * np.log10(peak),
            "dB peak",
            20 * np.log10(rms(audio)),
            "dB rms",
            seam,
            "loop step",
        )
        assert peak < 0.99 and seam < 0.05
        (TRACKS / mp3.name).write_bytes(mp3.read_bytes())


if __name__ == "__main__":
    TRACKS.mkdir(parents=True, exist_ok=True)
    for piece in (drift, orbit, hush):
        export(piece)
