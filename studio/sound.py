"""Mixes narration, music and small paper sounds into one track per video.

Reads JSON lines on stdin, one job each: {"out", "duration", "bed", "voice": [{"wav","t"}], "events": [{"t","k"}]}
and answers each with a line of measurements. Usage: python sound.py <beds-dir>
"""
import json, sys
import numpy as np
import pyloudnorm as pyln
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

SR = 48000
meter = pyln.Meter(SR)
beds, clips = {}, {}
db = lambda x: 10 ** (x / 20)


def band(x, lo, hi):
    return sosfilt(butter(2, [lo, hi], "bandpass", fs=SR, output="sos"), x)


def effects():
    """Paper, pen, stamp and message sounds, made from noise and sines."""
    r = np.random.default_rng(11)
    t = lambda s: np.arange(int(s * SR)) / SR
    fx = {}
    x = t(0.4)
    n = r.standard_normal(len(x))
    grit = np.repeat(r.random(len(x) // 240 + 1), 240)[: len(x)] ** 2
    fx["tear"] = (band(n, 1200, 5200) * (0.35 + grit) * np.sin(np.pi * np.clip(x / 0.4, 0, 1)) ** 0.7, -27)
    x = t(0.09)
    fx["pop"] = (np.sin(2 * np.pi * (430 * x + 2300 * x**2)) * np.exp(-x * 42), -25)
    fx["tap"] = (np.sin(2 * np.pi * 210 * x) * np.exp(-x * 60) + 0.2 * band(r.standard_normal(len(x)), 800, 3000) * np.exp(-x * 120), -29)
    x = t(0.2)
    fx["stamp"] = (np.sin(2 * np.pi * (95 * x - 90 * x**2)) * np.exp(-x * 26) + 0.35 * band(r.standard_normal(len(x)), 300, 2400) * np.exp(-x * 90), -17)
    for k, d, lobes, lv in (("pen", 0.24, 1, -33), ("tick", 0.2, 2, -31), ("cross", 0.24, 2, -31), ("write", 0.42, 5, -36)):
        x = t(d)
        fx[k] = (band(r.standard_normal(len(x)), 2400, 7600) * np.abs(np.sin(np.pi * lobes * x / d)) ** 0.8, lv)
    out = {}
    for k, (x, lv) in fx.items():
        out[k] = x / np.max(np.abs(x)) * db(lv)
    return out


FX = effects()


def bed(name):
    if name not in beds:
        x, sr = sf.read(f"{sys.argv[1]}/{name}.wav", always_2d=True)
        assert sr == SR
        beds[name] = x * db(-36 - meter.integrated_loudness(x))
    return beds[name]


def playlist(names, n):
    """For long videos: one tune after another, each to its own ending, until the time is filled."""
    out, at, k = np.zeros((n, 2)), 0, 0
    while at < n:
        x = bed(names[k % len(names)])
        heard = np.nonzero(np.abs(x).max(axis=1) > db(-62))[0][-1] + int(0.7 * SR)
        x = x[:min(len(x), heard)]
        m = min(len(x), n - at)
        out[at:at + m] += x[:m]
        at, k = at + len(x), k + 1
    return out


def clip(path):
    if path not in clips:
        x, sr = sf.read(path)
        clips[path] = resample_poly(x, SR, sr)
    return clips[path]


def mix(job):
    n = int(job["duration"] * SR)
    voice = np.zeros(n)
    for v in job["voice"]:
        c, i = clip(v["wav"]), int(v["t"] * SR)
        m = min(len(c), n - i)
        voice[i:i + m] += c[:m]
    voice *= db(-17 - meter.integrated_loudness(voice))
    out = np.repeat(voice[:, None], 2, axis=1)
    if "beds" in job:
        b = playlist(job["beds"], n)
    else:
        b = bed(job["bed"])
        b = np.tile(b, (n // len(b) + 1, 1))[:n].copy()
    k = int(0.5 * SR)
    b[:k] *= np.linspace(0, 1, k)[:, None]
    k = min(n, int(1.4 * SR))
    b[-k:] *= np.linspace(1, 0, k)[:, None]
    out += b
    for e in job["events"]:
        x, i = FX.get(e["k"]), int(e["t"] * SR)
        if x is None or i >= n:
            continue
        m = min(len(x), n - i)
        out[i:i + m] += x[:m, None]
    out *= db(-15 - meter.integrated_loudness(out))
    top = db(-1.5)
    over = np.abs(out) > top * 0.8  # round off only the few loudest peaks
    knee = top * 0.8
    out[over] = np.sign(out[over]) * (knee + (top - knee) * np.tanh((np.abs(out[over]) - knee) / (top - knee)))
    sf.write(job["out"], out, SR, subtype="PCM_16")
    return {"lufs": round(float(meter.integrated_loudness(out)), 1), "peak": round(float(20 * np.log10(np.max(np.abs(out)))), 1)}


for line in sys.stdin:
    if line.strip():
        print(json.dumps(mix(json.loads(line))), flush=True)
