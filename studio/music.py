"""Writes the background music: eight quiet loops in the spirit of a shop radio.

Everything is composed here and played by the FluidR3 instruments (MIT licence), so no
platform can hold a claim on it. Usage: python music.py <out-dir> <soundfont.sf2>
"""
import os, random, subprocess, sys
import mido

OUT, SF2 = sys.argv[1], sys.argv[2]
NOTE = {n: i for i, n in enumerate(["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"])}
SHAPE = {  # rootless: third, fifth or sixth, seventh, ninth
    "maj9": (4, 7, 11, 14), "m9": (3, 7, 10, 14), "13": (4, 9, 10, 14), "m7": (3, 7, 10, 12),
    "maj7": (4, 7, 11, 12), "7": (4, 7, 10, 12), "6": (4, 7, 9, 14), "sus": (5, 7, 10, 14),
}
BEDS = {
    "corner-radio": dict(bpm=122, lead=24, bass=32, feel="bossa", chords=["D m9", "G 13", "C maj9", "A 7"]),
    "opening-time": dict(bpm=116, lead=4, bass=33, feel="soul", chords=["F maj9", "E m7", "D m9", "C maj9"]),
    "slow-tuesday": dict(bpm=104, lead=11, bass=32, feel="bossa", chords=["G maj9", "E m9", "A m9", "D 13"]),
    "order-pad": dict(bpm=126, lead=12, bass=32, feel="light", chords=["C 6", "A m7", "F maj7", "G sus"]),
    "back-room": dict(bpm=92, lead=4, bass=33, feel="soul", chords=["A m9", "D 13", "G maj9", "C maj9"]),
    "side-street": dict(bpm=118, lead=26, bass=32, feel="bossa", chords=["Eb maj9", "C m9", "F m9", "Bb 13"]),
    "sweeping-up": dict(bpm=110, lead=45, bass=32, feel="light", chords=["F 6", "D m7", "Bb maj7", "C sus"]),
    "last-customer": dict(bpm=88, lead=5, bass=33, feel="soul", chords=["Bb maj9", "G m9", "C m9", "F 13"]),
}
HITS = {"bossa": [0, 3, 6, 10, 12], "soul": [0, 5, 8, 13], "light": [0, 2, 3, 6, 8, 10, 11, 14]}
T = 480


def voicing(root, kind, last):
    """The same chord, moved so each note stays close to where the last chord left it."""
    want = [(root + i) % 12 for i in SHAPE[kind]]
    centre = sum(last) / len(last) if last else 62
    notes = []
    for pc in want:
        best = min((n for n in range(50, 76) if n % 12 == pc and n not in notes), key=lambda n: abs(n - centre))
        notes.append(best)
    return sorted(notes)


def compose(name, bpm, lead, bass, feel, chords, bars=32):
    rnd = random.Random(name)
    mid = mido.MidiFile(ticks_per_beat=T)
    ev = []  # (tick, message)
    put = lambda t, m: ev.append((max(0, int(t)), m))
    put(0, mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm)))
    for ch, prog in ((0, lead), (1, bass), (2, 11)):
        put(0, mido.Message("program_change", channel=ch, program=prog))
    put(0, mido.Message("program_change", channel=9, program=40 if feel != "light" else 0))
    for ch, vol, pan in ((0, 92, 52), (1, 96, 64), (2, 58, 84), (9, 62, 70)):
        put(0, mido.Message("control_change", channel=ch, control=7, value=vol))
        put(0, mido.Message("control_change", channel=ch, control=10, value=pan))

    def note(ch, n, t, d, v, loose=9):
        t += rnd.uniform(-loose, loose)
        put(t, mido.Message("note_on", channel=ch, note=n, velocity=max(1, min(110, int(v + rnd.uniform(-6, 6))))))
        put(t + d, mido.Message("note_off", channel=ch, note=n))

    e, last = T / 2, None
    for pair in range(bars // 2):  # two bars to a chord pattern, sixteen eighths
        t0 = pair * 8 * T
        for half in (0, 1):
            r, kind = chords[(pair * 2 + half) % len(chords)].split()
            root, start = NOTE[r], t0 + half * 4 * T
            last = v = voicing(root, kind, last)
            for h in HITS[feel]:
                if h // 8 != half:
                    continue
                long = 1.7 if feel == "soul" else 0.85
                if feel == "light":
                    k = HITS[feel].index(h)
                    note(0, v[(k * 2 + pair) % 4] + (12 if k % 3 == 2 else 0), t0 + h * e, e * 0.9, 58)
                else:
                    for i, n in enumerate(v):
                        note(0, n, t0 + h * e + i * (9 if feel == "bossa" else 5), e * long, 54 if h % 8 else 60, 5)
            low = 36 + root % 12 if root % 12 >= 4 else 48 + root % 12
            fifth = low + 7 if low + 7 <= 55 else low - 5
            for pos, n, d, vel in ((0, low, 2.6, 70), (3, fifth, 0.8, 52), (4, fifth, 2.6, 64), (7, low, 0.8, 50)):
                if feel == "soul" and pos in (3, 7) and rnd.random() < 0.6:
                    continue
                note(1, n, start + pos * e, e * d, vel, 6)
            for i in range(8):
                note(9, 82 if feel != "light" else 70, start + i * e, 60, 46 if i % 2 == 0 else 30, 5)
            if feel == "soul":
                for i, n, vel in ((0, 36, 52), (2, 38, 34), (5, 36, 40), (6, 38, 34)):
                    note(9, n, start + i * e, 90, vel, 5)
            elif feel == "bossa":
                for i in (0, 4):
                    note(9, 36, start + i * e, 90, 40, 5)
        if feel == "bossa":
            for h in HITS["bossa"]:
                note(9, 37, t0 + h * e, 60, 34, 5)
        if pair % 4 == 3:  # one small answer from the vibes every eight bars
            for i, (pos, k) in enumerate(((9, 3), (11, 2), (12, 3), (14, 1))):
                note(2, last[k] + 12, t0 + pos * e, e * 1.8, 46 - i * 3)
    track = mido.MidiTrack()
    mid.tracks.append(track)
    now = 0
    for t, m in sorted(ev, key=lambda x: (x[0], x[1].type == "note_on")):
        track.append(m.copy(time=t - now))
        now = t
    path = f"{OUT}/{name}.mid"
    mid.save(path)
    wav = f"{OUT}/{name}.wav"
    subprocess.run(["fluidsynth", "-ni", "-q", "-r", "48000", "-g", "0.7", "-F", wav, SF2, path], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return wav, bars * 4 * 60 / bpm


os.makedirs(OUT, exist_ok=True)
for name, spec in BEDS.items():
    wav, secs = compose(name, **spec)
    print(name, round(secs, 1), "s")
