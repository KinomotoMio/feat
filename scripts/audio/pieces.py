"""Agents in concert. Two short scores in 4/4, at 96 bpm.

Bass notes, inner voices and melody are concert pitch. Times are beats
relative to the beginning of each measure. The fourth field adjusts dynamics.
"""

# fmt: off
# Triage. Two four-bar phrases give way to a proposal and its interruption.
# The plan in bar 10, E G A, returns as E A G in bar 12.
A_BASS = [
    ("D2","A2","C3"), ("Bb1","F2","A2"), ("G1","D2","F2"), ("A1","E2","C#3"),
    ("C2","G2","A2"), ("Bb1","F2","C3"), ("G1","D2","B2"), ("E2","Bb2","A1"),
    ("G1","D2","F2"), ("C2","G2","E2"), ("C#2","G2","Bb2"), ("D2","A2","F2"),
    ("G1","D2","A1"), ("D2","A2","D3"),
]
A_KEYS = [
    "F3 A3 C4 E4", "F3 A3 C4 D4", "F3 Bb3 D4 A4", "G3 A3 C#4 E4",
    "F3 A3 D4 E4", "F3 A3 C4 D4", "F3 B3 D4 A4", "G3 Bb3 D4 E4",
    "F3 Bb3 D4 A4", "E3 G3 A3 D4", "G3 Bb3 C#4 E4", "F3 A3 C4 E4",
    "F3 A3 Bb3 D4", "F#3 A3 B3 E4",
]
A_ANSWER = "G3 B3 C#4 F#4"
A_MELODY = [
    [(0,"D5",.66,1),(.75,"A4",.23,-2),(1,"C5",.36,-1),(1.5,"F5",.85),
     (2.5,"E5",.32,-2),(3,"D5",.62)],
    [(.25,"C5",.43,-2),(.75,"D5",.75),(1.75,"A4",.65),(2.5,"F4",.36,-1),(3.25,"D4",.48,-3)],
    [(0,"G4",.63),(1,"Bb4",.34),(1.5,"D5",.36),(2,"A5",.7,1),(2.75,"G5",.22,-1),
     (3,"F5",.36,-1),(3.5,"D5",.36,-2)],
    [(0,"E5",.9),(.99,"C#5",.38),(1.5,"Bb4",.67,-1),(2.25,"A4",.43,-2),
     (3,"E4",.22,-3),(3.25,"A4",.19,-2),(3.5,"C#5",.24)],
    [(0,"D5",.66,1),(.75,"A4",.23,-1),(1,"C5",.36),(1.5,"A5",.91,1),
     (2.5,"G5",.32),(3,"F5",.64)],
    [(0,"E5",.45),(.5,"D5",.69),(1.5,"A4",.65),(2.5,"C5",.34,-1),(3,"D5",.72)],
    [(0,"B4",.41,-1),(.5,"D5",.33),(1,"G5",.73),(1.75,"A5",.19),
     (2,"B5",.96,1),(3.25,"A5",.43)],
    [(0,"G5",.61),(.75,"E5",.45),(1.5,"D5",.4),(2,"C#5",.68),
     (2.75,"E5",.17),(3,"F5",.36),(3.5,"E5",.28)],
    [(0,"D5",.65),(.75,"Bb4",.22,-2),(1,"G4",.37,-2),(1.5,"A4",.37,-1),
     (2,"Bb4",.34),(2.5,"D5",.38),(3,"G5",.62)],
    [(0,"E5",.69), (1,"G5",.65), (2,"A5",1.37,1)],
    [(0,"Bb5",.25),(.5,"G5",.21),(1,"C#5",.75,-2),(2.5,"E4",.3,-5),(3,"G4",.31,-4),(3.5,"C#5",.28,-2)],
    [(0,"E5",.69), (1,"A5",.65), (2,"G5",.63), (2.75,"F5",.48), (3.5,"D5",.38)],
    [(0,"G5",.7),(.75,"F5",.42),(1.5,"D5",.33),(2,"E5",.87),
     (3,"C#5",.32),(3.5,"A4",.35)],
    [(0,"D5",1.81,1),(.5,"F#5",.31,-4),(.99,"A5",.27,-3),(1.5,"D6",.88,-2)],
]

# Studio. A short call and response, converging on a six-nine chord.
B_BASS = [
    ("F2","C3","E3"),("Bb1","F2","Ab2"),("E2","B2","D3"),
    ("A1","E2","C#3"),("D2","A2","G1"),("C2","G2","C3"),
]
B_KEYS = [
    "F3 A3 C4 E4 G4","D3 Ab3 C4 G4","G3 B3 D4 F#4","G3 C#4 E4 F#4",
    "F3 A3 C4 E4","E3 A3 D4 G4",
]
B_ANSWER = "F3 B3 D4 E4"
B_MELODY = [
    [(0,"A4",.48),(.5,"C5",.29,-2),(1,"E5",.28,-1),(1.5,"G5",.87,1),
     (2.5,"E5",.44),(3,"C5",.79,-1)],
    [(.5,"D5",.33,-2),(1,"F5",.58),(1.75,"D5",.17,-1),
     (2,"C5",.73),(3,"Ab4",.43,-2),(3.5,"G4",.42,-2)],
    [(0,"B4",.44),(.5,"D5",.26,-1),(1,"F#5",.27,-1),(1.5,"B5",.9),
     (2.5,"A5",.42,-1),(3,"G5",.71,-1)],
    [(0,"F#5",.43),(.5,"E5",.71),(1.5,"C#5",.67),(2.5,"B4",.67,-1),(3.5,"A4",.36,-1)],
    [(0,"F4",.47),(.5,"A4",.35),(1,"C5",.21,-1),(1.5,"E5",.45),
     (2,"D5",.75),(3,"B4",.24,-2),(3.5,"G4",.26,-1)],
    [(0,"C5",1.75),(.46,"E5",.26,-4),(1,"G5",.31,-3),(1.5,"D6",.75,-2)],
]
# fmt: on


def rhythm(m, seat, i, light, last):
    # A brushed snare on B, a drier close kit on A. The canary cuts the groove.
    kick = [[0, 1.5, 2.75], [0, 0.75, 2.5, 3.75], [0, 1.75, 2.5], [0, 1.5, 2.25, 2.75]][i % 4]
    if light:
        kick = [0, 1.5, 2.75] if i % 2 == 0 else [0, 2.25, 3.5]
    if last or (m.a and i == 10):
        kick = [0] if last else [0, 0.5]
    for t in kick:
        m.note(seat, "Kick", t, 0, 0.68, (-12 if not light else -15) - (0 if t == 0 else 1.6))
    if last or (m.a and i in (5, 10)):
        return
    for t in [1, 3]:
        m.note(seat, "Clap", t, 0, 0.43, -17 if not light else -26, offset=0.011)
        m.note(
            seat,
            "SN",
            t,
            0,
            0.5,
            -21 if not light else -24,
            variant="mp_" if not light else "p_1",
            offset=0.007,
        )
        m.note(seat, "Wood", t, 0, 0.14, -29 if not light else -24, offset=0.004)
    for t in [0.75, 2.75, 3.75]:
        if (i + t) % 3 < 2:
            m.note(seat, "SN", t, 0, 0.28, -32, variant="pp_1")
    for t in range(8):
        opened = t == 7 and i % 2
        m.note(
            seat,
            "Hat",
            t * 0.5,
            0,
            0.45 if opened else 0.21,
            (-33 if light else -30) + (3 if t % 2 else 0),
            layer=3 if opened else 1,
        )
        m.note(seat, "Sh", t * 0.5 + 0.25, 0, 0.3, (-33 if light else -34) + (3 if t % 2 else 0))
    if i in (3, 7, 9, 12) and not light:
        for j in range(3):
            m.note(seat, "SN", 3.25 + j * 0.25, 0, 0.18, -28 + j * 2, variant="mp_")


def tape(m):
    lead, low, meter = ("alpha", "beta", "host") if m.a else ("alto", "bass", "bass")
    roots, chords, tunes, turn = (
        (A_BASS, A_KEYS, A_MELODY, A_ANSWER) if m.a else (B_BASS, B_KEYS, B_MELODY, B_ANSWER)
    )
    for i, (bass, chord, line) in enumerate(zip(roots, chords, tunes)):
        m.bar = i
        first, fifth, end = bass
        final = i == len(tunes) - 1
        change = i in (7, 12) if m.a else i == 4
        alert = m.a and i == 10
        if m.a:
            m.drive = [1.12, 0.97, 1.0, 0.94, 1.15, 0.92, 0.98, 1.08, 1.09, 1.16, 1.0, 1.31, 1.26, 1.06][i]
        rhythm(m, meter, i, not m.a, final)

        if m.a:
            bassline = [
                (0, first, 0.61, 1),
                (0.75, first, 0.21, -2),
                (1.5, fifth, 0.34),
                (2, first, 0.54),
                (2.75, end, 0.52, -1),
                (3.5, fifth, 0.32, -1),
            ]
            if i % 2:
                bassline = [
                    (0, first, 0.95),
                    (1.25, first, 0.24, -1),
                    (1.75, fifth, 0.33),
                    (2.5, end, 0.38),
                    (3, first, 0.48),
                    (3.75, fifth, 0.17, -2),
                ]
        else:
            bassline = [(0, first, 1.31), (1.5, fifth, 0.44), (2, end, 0.72, -1), (3, fifth, 0.65)]
        if change:
            bassline = [x for x in bassline if x[0] < 1.7] + [(2, end, 0.94), (3.5, end, 0.39, -2)]
        if final:
            bassline = [(0, first, 2.09), (1.5, end, 0.99, -3)]
        if alert:
            bassline = [(0, first, 0.31), (0.5, fifth, 0.21), (1, first, 0.22)]
        m.run(low, "Sub", bassline, -14 if m.a else -18)
        m.run(low, "Cp" if m.a else "Bass", bassline, -19 if m.a else -16, transpose=12 if m.a else 0)

        shapes = [(0, 0.72), (1.5, 0.44), (2.75, 0.83)] if i % 2 == 0 else [(0, 1.66), (2.5, 0.79)]
        if not m.a:
            shapes = [(0, 1.39), (1.75, 0.42), (2.5, 0.9)] if i % 2 == 0 else [(0, 1.4), (2, 1.47)]
        if change:
            shapes = [(0, 1.3), (2, 1.06), (3.5, 0.24)]
        if final:
            shapes = [(0, 2.45)]
        if alert:
            shapes = [(0, 0.22), (0.5, 0.22), (1, 0.47)]
        for t, d in shapes:
            voicing = turn if change and t >= 2 else chord
            m.chord(meter, "Keys", t, voicing, d, -18 if m.a else -15.5, verb=0.62)
            m.chord(meter, "Pno", t, voicing, d * 0.86, -28 if m.a else -26, layer=1, verb=0.52)
        if m.a:
            # Mallets doubling the electric keyboard, a dry answering horn.
            m.run(lead, "Sine", line, -19 if i not in (4, 9, 11) else -21)
            m.run(meter, "Marimba", line, -20.5, transpose=-12, pan=0.09)
            m.run(lead, "Flst", line, -23 if i not in (4, 9, 11) else -18)
            if i in (0, 2, 4, 7, 9, 11, 12):
                m.run(low, "Hurst", line, -22, transpose=-12, layer=2)
            elif i in (1, 3, 5, 6, 8):
                m.run(lead, "Cl", line, -20, transpose=-12, layer=2)
            if i in (4, 6, 7, 8, 9, 11, 12, 13):
                m.run(lead, "Vs", [n for n in line if n[2] > 0.48], -22, layer=1)
            if i in (0, 2, 4, 7, 9, 11, 13):
                m.run(meter, "Glock", [n for n in line if n[0] == 0 or n[0] == 1.5], -31, transpose=12)
            if alert:
                m.note(meter, "Crash", 0, 0, 1.75, -24, variant="mp_")
                m.chord(meter, "Pno", 0, "C#2 G2 C#3 E4", 0.76, -17)
                m.chord(low, "Hurst", 0, "G3 Bb3 C#4", 0.24, -19)
                m.chord(low, "Hurst", 0.5, "G3 Bb3 C#4", 0.25, -20)
                m.chord(lead, "Vt", 1.1, "G4 Bb4 C#5", 2.53, -22, roll=True)
                m.note(meter, "Susp", 2.2, 0, 1.76, -25, variant="mp", roll=True)
            if i in (4, 11, 13):
                m.note(meter, "Susp", 0, 0, 2.24, -26 if not final else -29, variant="mp")
            if i == 5:
                m.run(meter, "Pno", line, -18, layer=2)
                m.note(meter, "SN", 3, 0, 0.34, -20, variant="mp_")
                m.note(meter, "Hat", 3.5, 0, 0.32, -24, layer=3)
            if i in (1, 3, 5, 8, 10):
                arp = chord.split()
                for j in range(4):
                    m.note(meter, "Harp", 3 + j * 0.25, arp[j], 1.08, -24 + j * 0.75, detune=12)
        else:
            m.run(lead, "Cl", line, -17, layer=2)
            m.run(lead, "Sine", line, -23)
            m.run(lead, "Marimba", line, -25.5)
            if i in (0, 2, 4, 5):
                m.run(lead, "Flst", [n for n in line if n[0] < 1.7], -22)
            if i in (1, 3, 5):
                m.run(low, "Hurst", line, -24, transpose=-12)
            m.note(low, "Susp", 0, 0, 2.68, -31, variant="mp")
            if i in (1, 3):
                arp = chord.split()
                for j in range(len(arp)):
                    m.note(lead, "Harp", 2.75 + j * 0.25, arp[j], 0.96, -24 + j * 0.8, detune=12)


def triage(m):
    if m.tape:
        return tape(m)
    return orchestra_a(m)


def studio(m):
    if m.tape:
        return tape(m)
    return orchestra_b(m)


# Triage orchestra. A low ostinato passes from celli to horns, answered by
# upper strings and winds. Mallets and piano state the host's rules.
def orchestra_a(m):
    top, low, cue = "alpha", "beta", "host"
    for i, (bass, chord, tune) in enumerate(zip(A_BASS, A_KEYS, A_MELODY)):
        m.bar = i
        m.shuffle = 0.006
        root, fifth, bridge = bass
        held = i in (7, 12)
        m.drive = [1.02, 0.88, 0.99, 0.95, 1.12, 0.98, 1.0, 1.13, 1.13, 1.12, 1.00, 1.26, 1.19, 1.24][i]
        inner = chord.split()
        phrase = tune if i < 13 else tune[:1]
        if i != 10:
            if i < 13:
                # Accented 3+3+2 rhythm in the lower strings.
                groove = [(0, root, 0.68), (1.5, fifth, 0.49, -1.5), (3, bridge, 0.49, -1)]
                if held:
                    groove = [(0, root, 0.99), (1.5, fifth, 0.45, -2), (2, bridge, 0.83), (3.5, bridge, 0.46)]
                m.run(low, "Bsp", groove, -16)
                m.run(low, "Csp", groove, -17, transpose=12)
                if i in (0, 2, 4, 7, 8, 9, 11, 12):
                    m.run(low, "Trbst", groove, -24, transpose=12, layer=3)
                if i in (2, 4, 6, 7, 8, 9, 11, 12):
                    m.note(low, "Bs", 0, root, 1.8 if held else 3.58, -22)
                if held:
                    m.note(low, "Bs", 2, bridge, 1.61, -20)
                if i % 2 == 0:
                    m.note(cue, "Timp", 0, root, 1.26, -17, detune=12, verb=0.6)
                # The upper strings answer in contrary motion.
                order = [2, 0, 1, 2, 3, 2, 3, 1] if i % 2 else [3, 1, 2, 3, 2, 0, 1, 2]
                for j, idx in enumerate(order):
                    note = A_ANSWER.split()[idx] if held and j >= 4 else inner[idx]
                    m.note(
                        top,
                        "Vasp",
                        j / 2,
                        note,
                        0.38,
                        -22 + (2 if j in (0, 3, 6) else -2),
                        layer=1 if i < 3 else 2,
                    )
                    if i > 1 and i != 5 and j % 2:
                        m.note(top, "Vsp", j / 2, note, 0.27, -25, detune=12, layer=1)
                    if i in (0, 1, 5):
                        m.note(cue, "Harp", j / 2, note, 0.52, -23, layer=2)
                    if i in (4, 6, 7, 8, 11, 12):
                        next_note = A_ANSWER.split()[3 - idx] if held and j >= 4 else inner[3 - idx]
                        m.note(low, "Csp", j / 2 + 0.25, next_note, 0.25, -24.5, detune=-12, layer=1)
                if i in (0, 1, 3, 5, 6, 9):
                    m.run(
                        low,
                        "Cp",
                        [(0.5, fifth, 0.44), (1.25, bridge, 0.23, -2), (2.25, fifth, 0.41), (3.5, fifth, 0.33)],
                        -21,
                        transpose=12,
                    )
                # Piano on the host's evidence drops, then sustain into a cadence.
                for tick in [0, 1.5, 3] if i in (1, 3, 6, 9) else [0]:
                    m.chord(cue, "Pno", tick, chord, 0.76, -21 if i in (1, 3, 6, 9) else -25, layer=2)
                if i in (0, 3, 4, 5, 7, 8, 9, 11, 12):
                    m.note(cue, "BD", 0, 0, 1.47, -20, variant="bdrum_f" if i > 7 else "muted_mf")
                sustained = 1.63 if held else 3.63
                if i >= 3 and i != 5:
                    m.note(low, "Cs", 0, inner[0], sustained, -22, layer=3)
                    m.note(top, "Va", 0, inner[2], sustained, -24, layer=2)
                if held:
                    m.note(low, "Cs", 2, "G3", 1.7, -20)
                    m.note(top, "Va", 2, "C#4", 1.7, -22)
                    m.note(low, "Trb", 2, "A2", 1.73, -21)
                if i in (0, 2, 4, 6, 9, 11, 13):
                    m.note(cue, "Susp", 0, 0, 2.21, -26 if i else -30, variant="mp")
            else:
                # Resolution. The third brightens for the final sign-off.
                m.note(cue, "BD", 0, 0, 2.7, -17, variant="bdrum_f")
                m.note(cue, "Timp", 0, "D3", 2.7, -18)
                m.note(cue, "Crash", 0, 0, 3.64, -26, variant="mp")
                m.note(low, "Bs", 0, "D2", 2.30, -17)
                m.note(low, "Trb", 0, "D3", 2.20, -15)
                m.chord(low, "Cs", 0, "F#3 A3", 2.35, -19)
                m.chord(top, "Va", 0, "F#4 A4", 2.52, -21)
                m.chord(low, "Horn", 0, "A3 F#4", 2.10, -20)
                m.chord(cue, "Pno", 0, "D2 A2 D3 F#3 E4 A4", 2.6, -20)
                m.chord(top, "Vs", 0, "F#5 A5", 2.6, -19)
                m.run(
                    cue,
                    "Harp",
                    [
                        (0, "D3", 2),
                        (0.25, "A3", 2),
                        (0.5, "F#4", 2),
                        (0.75, "D5", 1.85),
                        (1, "A5", 1.63),
                        (1.5, "D6", 1.1),
                    ],
                    -18,
                )
                m.run(top, "Fl", tune[1:], -18)
                m.run(cue, "Glock", [(0, "D6", 2), (1.5, "D7", 1.45)], -30)

            # Melody orchestrated around individual actors and hand-offs.
            if i in (0, 4, 5, 8, 9, 11, 12, 13):
                body = [n for n in phrase if n[2] >= 0.46]
                short = [n for n in phrase if n[2] < 0.46]
                m.run(low, "Horn", body, -13.9, transpose=-12)
                m.run(low, "Hurst", short, -15.6, transpose=-12, layer=2)
                if i in (0, 4, 8, 11, 12):
                    m.run(low, "Tpst", short, -24.1, layer=2)
                    m.run(low, "Tpt", body, -20.6, layer=1)
                m.run(top, "Vsp", phrase, -18.4, layer=2)
            if i in (1, 3, 6):
                m.run(cue, "Pno", phrase, -14.7)
                m.run(cue, "Marimba", phrase, -20.0, transpose=-12)
                m.run(cue, "Glock", phrase[::2], -30, transpose=12)
                m.run(top, "Cl", phrase, -17.8, transpose=-12)
                m.run(top, "Vp", phrase, -18.7)
            if i in (0, 2, 3, 5, 7, 9, 11, 13):
                m.run(top, "Fl", phrase, -16.7 if i in (2, 7, 13) else -20.9)
                m.run(top, "Flst", [n for n in phrase if n[2] < 0.48], -20)
                m.run(top, "Vs", [n for n in phrase if n[2] >= 0.48], -16.2, layer=2)
            if i in (2, 7, 9, 11):
                m.run(top, "Ob", phrase, -19.3, transpose=-12)
            if i in (4, 6, 7, 8, 9, 11, 12):
                m.note(cue, "SN", 1, 0, 0.48, -23, variant="mp")
                m.note(cue, "SN", 3, 0, 0.48, -22, variant="mp")
                for j in [0, 0.5, 1.5, 2, 2.5, 3.5]:
                    m.note(cue, "Sh", j, 0, 0.28, -32)
            if i in (1, 3, 5, 7, 9, 12):
                for j in range(5):
                    k = A_ANSWER.split() if held else inner
                    name = k[[0, 1, 2, 3, 0][j]]
                    m.note(cue, "Harp", 2.75 + j / 4, name, 0.81, -22 + j * 0.9, detune=12 if j == 4 else 0)
            if i in (3, 7, 9, 12):
                for j in range(6):
                    m.note(cue, "SN", 3 + j / 6, 0, 0.23, -33 + j * 1.65, variant="mp")
                m.chord(top, "Vt", 2.33, "E5 A5" if held else inner[-1], 1.49, -21, roll=True)
        else:
            # Alert. The tutti cuts away and leaves an exposed tap and tremolo.
            for hit, size in [(0, 0), (0.5, -2)]:
                m.note(cue, "BD", hit, 0, 0.51, -15 + size, variant="bdrum_f")
                m.note(cue, "Timp", hit, "C#3", 0.66, -17 + size)
                m.note(low, "Bsp", hit, "C#2", 0.34, -15 + size)
                m.note(low, "Trbst", hit, "C#3", 0.34, -14 + size)
                m.chord(low, "Hurst", hit, "G3 Bb3", 0.29, -16 + size)
                m.chord(top, "Vsp", hit, "E5 G5 Bb5", 0.26, -17 + size)
            m.note(cue, "Crash", 0, 0, 1.73, -22, variant="ff")
            m.chord(cue, "Pno", 0, "C#2 E3 G3 Bb4 C#5", 1.1, -16)
            m.chord(top, "Vt", 0.88, "C#5 Bb5", 2.96, -19, roll=True)
            m.note(low, "Ct", 1.08, "G3", 2.5, -20, roll=True)
            m.run(cue, "Glock", tune[:3], -23, transpose=12)
            m.run(cue, "Pno", tune[3:], -17)
            m.run(top, "Clst", tune[3:], -21)
            for j in range(11):
                m.note(cue, "SN", 2.5 + j / 8, 0, 0.18, -36 + j * 1.4, variant="mp")


def orchestra_b(m):
    # An acoustic, lightly swung chamber duet. The two sides trade the
    # four-note call and double each other for the final confirmation.
    lead, low = "alto", "bass"
    m.swing8 = 0.074
    m.shuffle = 0.021
    for i, (bass, chord, tune) in enumerate(zip(B_BASS, B_KEYS, B_MELODY)):
        m.bar = i
        root, fifth, end = bass
        k = chord.split()
        if i < 5:
            walk = [(0, root, 0.86), (1, fifth, 0.65, -2), (2, end, 0.78, -1), (3, fifth, 0.64, -2)]
            if i == 4:
                walk = [
                    (0, root, 0.76),
                    (1, fifth, 0.36, -2),
                    (1.5, "A1", 0.35, -4),
                    (2, end, 0.78),
                    (3, "B1", 0.68, -1),
                ]
            m.run(low, "Bass", walk, -15.2)
            m.run(low, "Cp", walk, -19, transpose=12)
            for tick, d in [(0, 0.96), (1.5, 0.33), (2.5, 0.47), (3.5, 0.33)]:
                voices = B_ANSWER if i == 4 and tick >= 2 else chord
                m.chord(low, "Pno", tick, voices, d, -22.5, layer=1)
                if tick > 0:
                    m.chord(lead, "Vp", tick, " ".join(voices.split()[-2:]), d, -24)
            for j in range(4):
                m.note(low, "Sh", j + 0.5, 0, 0.29, -34)
            for j in (1, 3):
                m.note(low, "Wood", j, 0, 0.26, -32)
                m.note(low, "SN", j, 0, 0.33, -31, variant="pp_")
            if i in (0, 2):
                m.run(lead, "Cl", tune, -16, layer=2)
                m.run(lead, "Flst", tune[:3], -17.4)
                m.run(lead, "Fl", tune[3:], -21)
                m.run(lead, "Harp", tune, -22.5)
                m.note(low, "Cs", 1.72, k[1], 1.89, -19)
                m.note(lead, "Va", 1.94, k[2], 1.74, -23)
                m.note(lead, "Glock", 1.5, tune[3][1], 1.93, -28, detune=12)
            elif i in (1, 3):
                m.run(low, "Horn", [n for n in tune if n[2] > 0.37], -16.3, transpose=-12)
                m.run(low, "Hurst", [n for n in tune if n[2] <= 0.37], -17.9, transpose=-12)
                m.run(low, "Cs", tune, -19, transpose=-12)
                m.run(lead, "Clst", tune, -20.8)
                m.note(lead, "Va", 0, k[1], 2.92, -23)
                m.note(lead, "Vs", 0, k[2], 3.52, -21, detune=12, layer=1)
                for j in range(4):
                    m.note(lead, "Harp", 2.65 + j * 0.25, k[j], 1.3, -22 + j * 0.7, detune=12)
            else:
                m.run(lead, "Cl", tune, -17)
                m.run(low, "Horn", tune, -20, transpose=-12)
                m.run(lead, "Flst", tune, -21)
                m.run(lead, "Vsp", tune, -18)
                m.run(low, "Cp", tune, -20, transpose=-12)
                for j in range(2):
                    m.note(low, "Cs", 2 * j, "F3", 1.69, -18.5)
                    m.note(lead, "Vs", 2 * j, "A4" if not j else "B4", 1.73, -21)
                for j in range(5):
                    m.note(low, "SN", 3 + j / 6, 0, 0.21, -37 + j, variant="pp_")
        else:
            m.note(low, "Bass", 0, root, 2.37, -14)
            m.note(low, "Bs", 0, root, 2.2, -19.8)
            m.chord(low, "Cs", 0, "E3 G3", 2.46, -19)
            m.note(low, "Horn", 0, "E4", 2.4, -18)
            m.note(lead, "Cl", 0, "C5", 2.12, -16.8)
            m.chord(lead, "Vs", 0, "G4 E5", 2.4, -19, layer=1)
            m.chord(low, "Pno", 0, "C3 G3 E4 A4 D5", 2.79, -19)
            m.run(lead, "Fl", tune[1:], -21)
            m.run(
                lead,
                "Harp",
                [
                    (0, "C3", 1.76),
                    (0.25, "G3", 2),
                    (0.5, "E4", 2),
                    (0.75, "C5", 2),
                    (1, "G5", 2),
                    (1.5, "D6", 1.47),
                ],
                -18,
            )
            m.note(lead, "Glock", 1.5, "D6", 1.42, -26)
            m.note(low, "Susp", 0, 0, 2.93, -31, variant="mp")
