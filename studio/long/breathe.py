"""Gives the narration time to breathe: a little silence after each sentence, more before each new point.

Reads a JSON list of {"key", "segments"} on stdin and writes <key><tag>.wav/.json beside <key>.wav/.json,
with every time moved along. Usage: python breathe.py <cache-dir> <tag> <seconds after a sentence> <seconds before a point>
"""
import json, os, re, sys

import numpy as np
import soundfile as sf

TITLES = {"mr.", "mrs.", "ms.", "dr.", "st."}


def quietest(x, a, b, rate):
    """The middle of the quietest hundredth of a second between two times."""
    n = rate // 100
    i, j = max(0, int(a * rate)), min(len(x), int(b * rate))
    if j - i <= n:
        return (i + j) // 2
    power = np.convolve(x[i:j] ** 2, np.ones(n), "valid")
    # among windows that are as good as silent, take the one nearest the middle of the gap
    good = np.nonzero(power <= max(power.min() * 4, 1e-7 * n))[0]
    return i + int(good[np.argmin(np.abs(good - (len(power) - 1) / 2))]) + n // 2


def main():
    cache, tag, after, before = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
    loud = []
    for j in json.load(sys.stdin):
        base = f"{cache}/{j['key']}"
        if os.path.exists(f"{base}{tag}.json"):
            continue
        x, rate = sf.read(f"{base}.wav", dtype="float32")
        r = json.load(open(f"{base}.json"))
        words = r["words"]
        firsts, n = set(), 0
        for s in j["segments"]:
            firsts.add(n)
            n += len(s.split())
        assert n == len(words), (j["key"], n, len(words))
        fade = int(0.006 * rate)
        out, last, shift = [], 0, 0.0
        moved, segs = [], []
        for i, w in enumerate(words):
            if i:
                p = words[i - 1]
                gap = before if i in firsts else after if re.search(r"[.!?…][\"”’]?$", p["w"]) and p["w"].lower() not in TITLES else 0
                if gap:
                    cut = quietest(x, max(p["s"] + 0.05, p["e"] - 0.03), w["s"] + 0.02, rate)
                    loud.append(float(np.sqrt(np.mean(x[max(0, cut - 120):cut + 120] ** 2))))
                    piece = x[last:cut].copy()
                    out_fade = fade if loud[-1] < 0.006 else 5 * fade  # two words said in one breath: let the first one die away
                    if len(piece) > 2 * out_fade:
                        piece[-out_fade:] *= np.linspace(1, 0, out_fade) ** 1.5
                        if last:
                            piece[:fade] *= np.linspace(0, 1, fade)
                    out += [piece, np.zeros(int(gap * rate), dtype="float32")]
                    last, shift = cut, shift + int(gap * rate) / rate
            if i in firsts:
                segs.append(round(w["s"] + shift, 3))
            moved.append({"w": w["w"], "s": round(w["s"] + shift, 3), "e": round(w["e"] + shift, 3)})
        tail = x[last:].copy()
        if last:
            tail[:fade] *= np.linspace(0, 1, fade)
        y = np.concatenate(out + [tail])
        sf.write(f"{base}{tag}.wav", y, rate, subtype="PCM_16")
        with open(f"{base}{tag}.tmp", "w") as f:
            json.dump({"dur": round(len(y) / rate, 3), "segs": segs, "words": moved}, f)
        os.replace(f"{base}{tag}.tmp", f"{base}{tag}.json")
    if loud:
        print(json.dumps({"cuts": len(loud), "loudest_db": round(20 * np.log10(max(loud) + 1e-9), 1), "over_-40": int(sum(20 * np.log10(v + 1e-9) > -40 for v in loud))}))


main()
