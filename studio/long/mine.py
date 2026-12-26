"""Fits your own recording to a video's pages.

You read the script aloud in one go, on a phone if you like. This finds where each page is, keeps the last try when you
said something twice, shortens long silences, and writes 01.wav/01.json, 02.wav/02.json ... for long/render.mjs.
A story of your own between two pages stays in: the page before it waits on screen, and what you said becomes its captions.
Reads the script's pages on stdin: [[part, part], ...]. Usage: python mine.py <recording> <out-dir>
"""
import json, os, re, subprocess, sys, wave
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from check_audio import words as plain

RATE = 48000
CLEAN = "highpass=f=80,afftdn=nf=-28,acompressor=threshold=-22dB:ratio=2.5:attack=6:release=140"


def decode(path, rate, filters=None):
    cmd = ["ffmpeg", "-v", "error", "-i", path, "-vn", *(["-af", filters] if filters else []), "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"]
    return np.frombuffer(subprocess.run(cmd, check=True, capture_output=True).stdout, np.float32)


def line_up(script, heard, starts):
    """For every script token, the heard token it goes with, or -1. Among equal choices it takes the later one: the last try."""
    n, m = len(script), len(heard)
    ids = {}
    a, b = (np.array([ids.setdefault(t, len(ids)) for t in x]) for x in (script, heard))
    near = {}
    for t in ids:
        if len(t) >= 4:
            near.setdefault(t[:4], []).append(ids[t])
    group = np.arange(len(ids))
    for g in near.values():
        group[g] = g[0]
    late = np.arange(m) * 1e-5
    col = np.arange(m + 1) * 0.02
    H = np.full(m + 1, 0.0) - np.concatenate([[0], np.full(m, 0.1)]) - col * 0.05  # talking before the first page costs next to nothing
    F = np.full(m + 1, -1e9)
    how, origin, opened = np.zeros((n + 1, m + 1), np.int8), np.zeros((n + 1, m + 1), np.int32), np.zeros((n + 1, m + 1), bool)
    how[0, 1:] = 2
    for i in range(1, n + 1):
        same = b == a[i - 1]
        score = np.where(same, 2.0, np.where(group[b] == group[a[i - 1]], 1.2, -1.5)) + late
        M = np.concatenate([[-1e9], H[:-1] + score])
        up = H - 1.0
        keep = F - 0.5
        opened[i] = up >= keep
        F = np.maximum(up, keep)
        best = np.maximum(M, F)
        how[i] = np.where(M >= F, 0, 1)
        cost = 0.4 if i == n or starts[i] else 2.0
        lift = best + col
        top = np.maximum.accumulate(lift)
        # the latest column that holds the running best
        at = np.maximum.accumulate(np.where(lift >= top, np.arange(m + 1), 0))
        E = np.full(m + 1, -1e9)
        E[1:] = top[:-1] - cost - col[1:]
        origin[i, 1:] = at[:-1]
        skip = E > best
        how[i][skip] = 2
        H = np.where(skip, E, best)
    out = [-1] * n
    i, j = n, m
    while i > 0:
        h = how[i, j]
        if h == 2:
            j = origin[i, j]
        elif h == 0:
            if script[i - 1] == heard[j - 1] or group[ids[script[i - 1]]] == group[ids[heard[j - 1]]]:
                out[i - 1] = j - 1
            i, j = i - 1, j - 1
        else:
            while not opened[i, j]:
                i -= 1
            i -= 1
    return out


def listen(source, memo, quiet, length):
    """Every word in the recording with its start and end, by a speech recognizer that runs on this machine.
    It hears one stretch between pauses at a time: given a longer piece it tidies up, and leaves out what was said twice."""
    from faster_whisper import WhisperModel

    ears = int(os.environ.get("LISTEN_THREADS", "4"))
    model = WhisperModel("base.en", device="cpu", compute_type="int8", cpu_threads=1, num_workers=ears)
    x, spans, at = decode(source, 16000), [], 0.0
    for a, b in [q for q in quiet if q[1] - q[0] >= 0.4] + [(length, length)]:
        if a - at > 0.15:
            spans.append((max(0.0, at - 0.12), min(length, a + 0.12)))
        at = b

    def hear(span):
        t0, t1 = span
        segs, _ = model.transcribe(x[int(t0 * 16000):int(t1 * 16000)], language="en", beam_size=2, word_timestamps=True, condition_on_previous_text=False)
        return [[w.word.strip(), round(w.start + t0, 2), round(min(w.end + t0, t1), 2)] for s in segs for w in s.words]

    with ThreadPoolExecutor(ears) as pool:
        words = [w for part in pool.map(hear, spans) for w in part]
    json.dump(words, open(memo, "w"))


def silences(loud, speech):
    """Stretches of at least a fifth of a second with nobody talking."""
    hush = loud < min(max(np.percentile(loud, 8) * 2.5, speech * 0.05), speech * 0.2)
    edge = np.flatnonzero(np.diff(np.concatenate([[0], hush.astype(np.int8), [0]])))
    return [(a / 200, b / 200) for a, b in zip(edge[::2], edge[1::2]) if b - a >= 40]


def settle(words, quiet):
    """The recognizer hears the right words but smears their edges into the pauses. The pauses themselves are exact, so use those."""
    words = [["", 0.0, 0.0]] + [list(w) for w in words] + [["", 1e9, 1e9]]
    k = 0
    for a, b in quiet:
        while k + 2 < len(words) and words[k + 1][2] < a - 0.6:
            k += 1
        best = min(range(k, min(k + 12, len(words) - 1)), key=lambda i: (max(0.0, words[i][2] - a) if words[i][1] < a else 9 + words[i][1] - a) + (max(0.0, b - words[i + 1][1]) * 0.1 if words[i + 1][2] > b else 9 + b - words[i + 1][2]))
        if words[best][1] < a and words[best + 1][2] > b:
            words[best][2] = a
            words[best + 1][1] = b
    return words[1:-1]


def asides(gap, near):
    """The stretches between two pages that are your own words, and not a failed try at a page nearby."""
    ends = [k for k in range(1, len(gap)) if gap[k][1] - gap[k - 1][2] > 0.5] + [len(gap)]

    def again(span):
        said = [h[0] for h in gap[slice(*span)]]
        return sum(m.size for m in SequenceMatcher(None, said, near, autojunk=False).get_matching_blocks() if m.size > 2) >= 0.5 * len(said)

    return [s for s in zip([0] + ends, ends) if s[1] > s[0] and not again(s)]


def main():
    source, out = sys.argv[1], sys.argv[2]
    pages = json.load(sys.stdin)
    x = decode(source, RATE, CLEAN)
    loud = np.sqrt(np.convolve(x**2, np.ones(480) / 480, "same")[::240] + 1e-12)  # every 5 ms
    speech = np.percentile(loud, 90)
    quiet, memo = silences(loud, speech), f"{out}/heard.json"
    os.makedirs(out, exist_ok=True)
    if not (os.path.exists(memo) and os.path.getmtime(memo) > os.path.getmtime(source)):
        listen(source, memo, quiet, len(x) / RATE)
    heard = [(t, w[1], w[2], w[0]) for w in settle(json.load(open(memo)), quiet) for t in plain(w[0])]
    level = lambda t0, t1: loud[int(t0 * 200):max(int(t0 * 200) + 1, int(t1 * 200))]
    spoken = lambda h: level(h[1] - 0.05, h[2] + 0.05).max() > speech * 0.12  # the recognizer sometimes hears words in a silence

    # the script, as plain tokens that remember their page, part and word
    toks, starts, said = [], [], []
    for p, parts in enumerate(pages):
        k, fresh = 0, True
        for q, part in enumerate(parts):
            for w in part.split():
                said.append((p, q, k, w))
                for t in plain(w):
                    toks.append((t, len(said) - 1))
                    starts.append(fresh)
                    fresh = False
                fresh = fresh or bool(re.search(r"[.!?…][\"”’]?$", w))
                k += 1
            fresh = True
    match = line_up([t for t, _ in toks], [h[0] for h in heard], starts)

    when = {}
    for (t, w), j in zip(toks, match):
        if j >= 0:
            s, e, lo, hi = when.get(w, (1e9, 0, j, j))
            when[w] = (min(s, heard[j][1]), max(e, heard[j][2]), min(lo, j), max(hi, j))

    notes, missing = [], []
    stamp = lambda t: f"{int(t // 60)}:{int(t % 60):02d}"
    opening = [next((when[i][2] for i, s in enumerate(said) if s[0] == p and i in when), None) for p in range(len(pages))]
    for p in range(len(pages)):
        mine = [i for i, s in enumerate(said) if s[0] == p]
        got = [i for i in mine if i in when]
        if len(got) < 0.45 * len(mine):
            missing.append(p + 1)
            continue
        first, last = when[got[0]], when[got[-1]]
        before = heard[first[2] - 1][2] if first[2] else 0.0
        end, tail = last[3] + 1, last[1]  # the first word after this page, and when its last one ends
        own, nxt = [], next((j for j in opening[p + 1:] if j is not None), None)
        if nxt is not None and nxt > end:  # something was said before the next page
            gap = [h for h in heard[end:nxt] if spoken(h)]
            spans = asides(gap, [t for t, k in toks if said[k][0] in (p, p + 1)])
            if sum(b - a for a, b in spans) >= 12:  # a story. Anything shorter is a remark, like "okay, next one"
                own, skipped = gap[spans[0][0]:spans[-1][1]], spans[0][0]
                tail = own[-1][2]
                end = next(j for j in range(end, nxt + 1) if heard[j][1] >= tail - 0.01)
            elif sum(b - a for a, b in spans) > 1:
                notes.append(f"after page {p + 1}: left out \"{' '.join(h[3] for a, b in spans for h in gap[a:b])}\"")
        after = heard[end][1] if end < len(heard) else len(x) / RATE

        def hush(t0, t1):
            """The quietest moment between two times, as near to the middle as the silence allows."""
            if t1 - t0 < 0.02:
                return (t0 + t1) / 2
            v = level(t0, t1)
            good = np.nonzero(v <= max(v.min() * 2, speech * 0.03))[0]
            return t0 + good[np.argmin(np.abs(good - len(v) / 2))] / 200

        a = hush(max(before, first[0] - 0.22), first[0] - 0.0) if first[0] - before > 0.05 else (before + first[0]) / 2
        b = hush(tail, min(after, tail + 0.4)) if after - tail > 0.05 else (tail + after) / 2
        a, b = max(0.0, a), min(len(x) / RATE, b)
        drop = []
        for u, w in zip(got, got[1:]):
            j0, j1, e, s = when[u][3], when[w][2], when[u][1], when[w][0]
            between = [h for h in heard[j0 + 1:j1] if spoken(h)]
            extra = [h[0] for h in between]
            around = {t for t, k in toks if u - 25 <= k <= w + 25}
            if len(extra) > 1 and sum(t in around for t in extra) >= 0.6 * len(extra):
                c0, c1 = hush(e, min(s, e + 0.35)), hush(max(e, s - 0.3), s)
                if c1 - c0 > 0.1:
                    drop.append((c0, c1, 0.22))
                    notes.append(f"page {p + 1}: kept your last try at \"{' '.join(said[k][3] for k in range(w, min(w + 5, len(said))))}\"")
                    continue
            if extra and len(extra) > 2:
                notes.append(f"page {p + 1}: you added \"{' '.join(h[3] for h in between)}\", and it stays")
            if s - e > 0.85 and not extra:
                if np.percentile(level(e + 0.15, s - 0.1), 80) < speech * 0.12:
                    drop.append((e + 0.3, s - 0.25, 0.0))
                else:
                    notes.append(f"page {p + 1}: a sound at {stamp(e)} that isn't in the script. Have a listen")
        for u, w in zip([(0, 0, last[1])] + own, own):  # the silences in your story, and before it
            if w is own[0] and skipped:
                drop.append((hush(u[2], min(w[1], u[2] + 0.35)), hush(max(u[2], w[1] - 0.3), w[1]), 0.4))
            elif w[1] - u[2] > 0.85:
                drop.append((u[2] + 0.3, w[1] - 0.25, 0.0))
        if own:
            notes.append(f"page {p + 1}: your own story stays, {own[-1][2] - own[0][1]:.0f} seconds, from \"{' '.join(h[3] for h in own[:4])}\" to \"{' '.join(h[3] for h in own[-3:])}\"")
        run = []
        for i in mine + [None]:
            if i is not None and i not in when:
                run.append(said[i][3])
                continue
            if len(run) >= 4:
                notes.append(f"page {p + 1}: I didn't hear \"{' '.join(run)}\"")
            run = []

        fade = int(0.008 * RATE)
        pieces, at = [], a
        for c0, c1, pause in [*drop, (b, b, 0.0)]:
            y = x[int(at * RATE):int(c0 * RATE)].copy()
            k = min(fade, len(y) // 2)
            if k:
                y[:k] *= np.linspace(0, 1, k)
                y[-k:] *= np.linspace(1, 0, k)
            pieces += [y, np.zeros(int(pause * RATE), np.float32)]
            at = c1

        def moved(t):
            cut = 0.0
            for c0, c1, pause in drop:
                if t >= c1 - 0.02:
                    cut += c1 - c0 - pause
                elif t > c0:
                    return c0 - a - cut
            return t - a - cut

        words, end = [], 0.0
        for n, i in enumerate(mine):
            if i in when:
                s, e = moved(when[i][0]), moved(when[i][1])
            else:
                nxt = next((moved(when[k][0]) for k in mine[n:] if k in when), None)
                s = end
                e = end if nxt is None else end + (nxt - end) / 2
            s = max(s, end)
            e = max(e, s)
            words.append({"w": said[i][3], "s": round(s, 3), "e": round(e, 3)})
            end = e
        for u, h in zip([None] + own, own):
            if not u or u[1:] != h[1:]:  # one word can be two tokens
                s, e = max(moved(h[1]), end), max(moved(h[2]), end)
                words.append({"w": h[3], "s": round(s, 3), "e": round(e, 3)})
                end = e
        parts = [next(n for n, i in enumerate(mine) if said[i][1] == q) for q in range(len(pages[p]))]
        y = np.concatenate(pieces)
        with wave.open(f"{out}/{p + 1:02d}.wav", "wb") as f:
            f.setnchannels(1); f.setsampwidth(2); f.setframerate(RATE)
            f.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
        with open(f"{out}/{p + 1:02d}.json", "w") as f:
            json.dump({"dur": round(len(y) / RATE, 3), "segs": [words[n]["s"] for n in parts], "words": words}, f)
    for line in notes:
        print(line)
    if missing:
        sys.exit(f"I couldn't find page {', '.join(map(str, missing))} in the recording. Read {'it' if len(missing) == 1 else 'them'} again and join the files, or check that this is the right script.")


main()
