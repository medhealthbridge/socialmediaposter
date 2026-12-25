"""Speaks each scene once and remembers it.

Reads a JSON list of {"key", "segments"} on stdin. For every key not already in the cache it
writes <key>.wav and <key>.json, which says when each word and each segment starts.
Model: Kokoro-82M (Apache 2.0), run locally. Usage: python voice.py <cache-dir> [voice] [speed]
"""
import json, os, re, sys, warnings

warnings.filterwarnings("ignore")
import numpy as np
import soundfile as sf
import torch

torch.set_num_threads(int(os.environ.get("VOICE_THREADS", "2")))
RATE = 24000


def clean(s):
    """What is read aloud, where the written form would be misread."""
    s = s.replace("’", "'").replace("“", '"').replace("”", '"').replace("…", "...").replace("–", ", ")
    s = re.sub(r"(?<=\d):00(?=\s*(am|pm)\b)", "", s)
    return s


def speak(pipe, voice, speed, text):
    """Audio for a passage plus (text, start, end) for each token, in order."""
    audio, tokens, off = [], [], 0.0
    for r in pipe(text, voice=voice, speed=speed, split_pattern=None):
        a = r.audio.numpy()
        for t in r.tokens or []:
            tokens.append((t.text, None if t.start_ts is None else t.start_ts + off, None if t.end_ts is None else t.end_ts + off))
        audio.append(a)
        off += len(a) / RATE
    return np.concatenate(audio), tokens


def timings(text, tokens, total):
    """Start and end of every space-separated word, found by walking the tokens through the text."""
    spans, pos = [], 0
    for tok, s, e in tokens:
        i = text.find(tok, pos)
        if i < 0:
            continue
        pos = i + len(tok)
        if s is not None and e is not None and re.search(r"\w", tok):
            spans.append((i, pos, s, e))
    words = []
    for m in re.finditer(r"\S+", text):
        hit = [(s, e) for a, b, s, e in spans if a < m.end() and b > m.start()]
        words.append([m.group(), min(h[0] for h in hit) if hit else None, max(h[1] for h in hit) if hit else None, m.start()])
    prev = 0.0
    for i, w in enumerate(words):
        if w[1] is None:
            nxt = next((x[1] for x in words[i + 1:] if x[1] is not None), total)
            w[1], w[2] = prev, nxt
        prev = w[2]
    return words


def main():
    cache = sys.argv[1]
    voice = sys.argv[2] if len(sys.argv) > 2 else "af_heart"
    speed = float(sys.argv[3]) if len(sys.argv) > 3 else 1.05
    os.makedirs(cache, exist_ok=True)
    jobs = [j for j in json.load(sys.stdin) if not os.path.exists(f"{cache}/{j['key']}.json")]
    if not jobs:
        return
    from kokoro import KPipeline
    pipe = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")
    for n, j in enumerate(jobs, 1):
        parts = [clean(s) for s in j["segments"]]
        text = " ".join(parts)
        audio, tokens = speak(pipe, voice, speed, text)
        words = timings(text, tokens, len(audio) / RATE)
        a = max(0.0, words[0][1] - 0.05)
        b = min(len(audio) / RATE, words[-1][2] + 0.14)
        clip = audio[int(a * RATE):int(b * RATE)].copy()
        k = int(0.012 * RATE)
        clip[:k] *= np.linspace(0, 1, k)
        clip[-k * 4:] *= np.linspace(1, 0, k * 4)
        starts, at = [], 0
        for p in parts:
            starts.append(at)
            at += len(p) + 1
        segs = [next(w[1] for w in words if w[3] >= s) - a for s in starts]
        shown = " ".join(j["segments"]).split()
        out = [{"w": shown[i] if len(shown) == len(words) else w[0], "s": round(max(0, w[1] - a), 3), "e": round(max(0, w[2] - a), 3)} for i, w in enumerate(words)]
        sf.write(f"{cache}/{j['key']}.wav", clip, RATE, subtype="PCM_16")
        with open(f"{cache}/{j['key']}.tmp", "w") as f:
            json.dump({"dur": round(len(clip) / RATE, 3), "segs": [round(max(0, s), 3) for s in segs], "words": out}, f)
        os.replace(f"{cache}/{j['key']}.tmp", f"{cache}/{j['key']}.json")
        if n % 25 == 0 or n == len(jobs):
            print(f"voice {n}/{len(jobs)}", flush=True)


main()
