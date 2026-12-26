"""Listens to finished videos with a speech recogniser and compares what it hears with the script.

Usage: python check_audio.py <out-dir> <pack.json-like list on stdin: [{"no", "script": [..]}]>
Prints one line per video: the share of words that differ, and the differences themselves.
"""
import difflib, json, re, subprocess, sys
import numpy as np
from faster_whisper import WhisperModel
from num2words import num2words

SAME = {"ok": "okay", "colour": "color", "colours": "colors", "flavour": "flavor", "flavours": "flavors", "favourite": "favorite", "cancelling": "canceling", "realise": "realize", "apologise": "apologize", "mr": "mister", "mrs": "missus", "vs": "versus", "dr": "doctor", "neighbour": "neighbor", "centre": "center", "organised": "organized", "grey": "gray", "tyres": "tires", "programme": "program", "practise": "practice", "til": "till", "until": "till", "zip": "zipper"}


def words(s):
    s = s.lower().replace("’", "'").replace("%", " percent")
    s = re.sub(r"\$\s?([\d,]+)\.(\d\d)", lambda m: f"{m[1].replace(',', '')} dollars and {int(m[2])} cents", s)
    s = re.sub(r"\$\s?([\d,]+)", lambda m: f"{m[1].replace(',', '')} dollars", s)
    s = re.sub(r"(\d),(\d{3})", r"\1\2", s)
    s = re.sub(r"(\d+):(\d\d)", lambda m: f"{m[1]} {'' if m[2] == '00' else m[2]}", s)
    s = re.sub(r"(\d+)(st|nd|rd|th)\b", lambda m: num2words(int(m[1]), to="ordinal"), s)
    s = re.sub(r"\d+", lambda m: num2words(int(m[0])) if len(m[0]) < 4 or m[0][:2] not in ("19", "20") else num2words(int(m[0]), to="year"), s)
    s = re.sub(r"[-–—/]", " ", s)
    out = [SAME.get(w, w) for w in re.sub(r"[^a-z' ]", " ", s).split() if w != "and"]
    return [w.strip("'") for w in out if w.strip("'")]


def main():
    out_dir = sys.argv[1]
    model = WhisperModel("base.en", device="cpu", compute_type="int8", cpu_threads=int(sys.argv[2]) if len(sys.argv) > 2 else 2)
    total = wrong = 0
    for p in json.load(sys.stdin):
        pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", f"{out_dir}/{p['no']:04d}/video.mp4", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], check=True, capture_output=True).stdout
        segs, _ = model.transcribe(np.frombuffer(pcm, np.float32), language="en", beam_size=1, condition_on_previous_text=False, vad_filter=False)
        a, b = words(" ".join(p["script"])), words(" ".join(s.text for s in segs))
        # joined words ("sixty four" / "sixtyfour", "to night" / "tonight") are the same sound
        diff = [(" ".join(a[i:j]), " ".join(b[k:l])) for op, i, j, k, l in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if op != "equal"]
        diff = [d for d in diff if d[0].replace(" ", "") != d[1].replace(" ", "")]
        n = sum(max(len(x.split()), len(y.split())) for x, y in diff)
        total += len(a); wrong += n
        print(f"#{p['no']} {100 * n / len(a):.0f}%  " + "; ".join(f"{x or '-'} > {y or '-'}" for x, y in diff), flush=True)
    print(f"ALL: {100 * wrong / max(1, total):.1f}% of {total} words differ")


if __name__ == "__main__":
    main()
