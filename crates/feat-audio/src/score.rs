//! Arrange one bar ahead of the next sample. A flurry of agent messages
//! can change the next phrase, never restart the clock or fire a sound per token.
use crate::bank::{Bank, CLIP, RATE, Stereo, TAKE, at};
use crate::{Control, Style};

#[derive(Clone, Copy)]
enum Part {
    Violin,
    Clarinet,
    Flute,
    Horn,
    Cello,
    Harp,
    Marimba,
    Piano,
    Bass,
    Strings,
    Cellos,
    Bells,
    Oboe,
    Timpani,
    Keys,
    Kick,
    Sub,
    Hat,
    Snare,
}
use Part::*;

// Slot order and reference pitches in palette.json.
const ROOT: [i16; 19] = [
    74, 67, 76, 60, 55, 65, 67, 65, 40, 71, 52, 83, 70, 46, 65, 36, 40, 60, 60,
];

// Bass, close voicing, top colour. Two different routes back to D minor.
const CHORDS: [[i16; 6]; 16] = [
    [38, 57, 60, 65, 69, 76],
    [43, 59, 62, 65, 69, 74],
    [36, 55, 59, 64, 67, 74],
    [41, 57, 60, 64, 67, 72],
    [34, 57, 62, 65, 69, 72],
    [40, 55, 58, 62, 67, 74],
    [33, 55, 61, 64, 70, 76],
    [38, 57, 62, 65, 69, 76],
    [41, 57, 60, 64, 69, 72],
    [36, 55, 59, 64, 67, 74],
    [43, 58, 62, 65, 69, 74],
    [38, 57, 60, 65, 69, 76],
    [39, 58, 62, 65, 67, 74],
    [34, 57, 60, 65, 69, 74],
    [33, 55, 61, 64, 70, 76],
    [38, 57, 62, 65, 69, 74],
];
const SHAPES: [[usize; 4]; 6] = [
    [3, 4, 5, 4],
    [4, 3, 2, 3],
    [5, 4, 3, 2],
    [2, 3, 4, 3],
    [4, 5, 4, 2],
    [3, 2, 3, 5],
];

// Guide tones from Fifty Over, two changes per bar. A mallet player can
// take a chorus over the recorded rhythm and bass without doubling a horn.
const GUIDE: [[i16; 4]; 16] = [
    [62, 67, 71, 68],
    [67, 63, 69, 65],
    [65, 69, 71, 63],
    [67, 70, 69, 63],
    [62, 67, 71, 74],
    [70, 67, 63, 69],
    [68, 72, 74, 68],
    [67, 70, 69, 66],
    [68, 63, 62, 67],
    [67, 72, 66, 65],
    [65, 70, 64, 69],
    [67, 70, 69, 63],
    [65, 69, 71, 63],
    [67, 70, 69, 65],
    [62, 67, 69, 63],
    [62, 65, 67, 62],
];

struct Note {
    part: Part,
    // Negative age includes the delay until the note begins.
    age: f64,
    step: f64,
    span: f64,
    release: f64,
    gains: Stereo,
}

pub struct Score {
    style: Style,
    rate: f64,
    beat: f64,
    bar: u64,
    frame: u64,
    last_activity: u64,
    was_active: bool,
    notes: Vec<Note>,
    stems: [f32; 4],
    target: [f32; 4],
    take_pos: f64,
}

impl Score {
    pub fn new(rate: u32, style: Style) -> Self {
        Self {
            style,
            rate: rate.into(),
            beat: rate as f64 * 60. / style.bpm() as f64,
            bar: 0,
            frame: 0,
            last_activity: 0,
            was_active: false,
            notes: Vec::with_capacity(96),
            stems: [0.; 4],
            target: [0.; 4],
            take_pos: 0.,
        }
    }
    pub fn reset(&mut self, style: Style) {
        self.style = style;
        self.beat = self.rate * 60. / style.bpm() as f64;
        self.bar = 0;
        self.frame = 0;
        self.last_activity = 0;
        self.was_active = false;
        self.notes.clear();
        self.stems.fill(0.);
        self.take_pos = 0.;
    }
    pub fn position(&self) -> (u64, f32) {
        (self.frame, (self.frame as f64 / self.beat % 4.) as f32)
    }

    fn note(&mut self, part: Part, tick: f64, key: i16, length: f64, gain: f32, pan: f32) {
        let root = ROOT[part as usize];
        let delta = if key == 0 {
            0
        } else {
            (key - root).clamp(-12, 12)
        };
        let step = (RATE as f64 / self.rate) * (delta as f64 / 12.).exp2();
        let span = (self.beat * length).min((CLIP - 1) as f64 / step);
        self.notes.push(Note {
            part,
            age: -tick * self.beat,
            step,
            span,
            release: (span * 0.32).min(self.rate * 0.32),
            gains: [gain * (1. - pan).sqrt(), gain * (1. + pan).sqrt()],
        });
    }

    fn phrase(&mut self, c: Control) {
        let bar = self.bar;
        let chord = CHORDS[(bar % 16) as usize];
        let change = c.activity != self.last_activity;
        self.last_activity = c.activity;
        // A whole turn can fit between two downbeats. Give it one bar
        // without replaying old activity when playback first starts.
        let brief_turn = bar > 0 && change && !self.was_active && c.active == 0;
        self.was_active = c.active > 0;
        let seats = if brief_turn { 1 } else { c.active };
        let turn = ((bar / 2) + (bar / 16) * 3).wrapping_add(c.activity);
        let line = SHAPES[(turn % SHAPES.len() as u64) as usize];
        let root = chord[0];
        match self.style {
            Style::Lofi => {
                let loose = if bar.is_multiple_of(2) { 0.043 } else { 0.026 };
                if seats == 0 {
                    // Keep the same changes and pocket. Leave the backbeat
                    // and melody open for the first participant.
                    self.note(Kick, 0., 0, 0.81, 0.55, 0.);
                    self.note(Sub, 0.01, root, 1.85, 0.31, 0.);
                    for (i, key) in chord[1..=4].iter().enumerate() {
                        let pan = i as f32 * 0.17 - 0.24;
                        self.note(Keys, 0.02 + i as f64 * 0.024, *key, 2.4, 0.21, pan);
                        self.note(Keys, 2.57 + i as f64 * 0.024, *key, 1.36, 0.15, pan);
                    }
                    self.note(Hat, 1.54 + loose, 0, 0.21, 0.16, 0.29);
                    self.note(Hat, 3.54 + loose, 0, 0.21, 0.19, 0.29);
                    return;
                }
                self.note(Kick, 0., 0, 0.81, 0.91, 0.);
                self.note(Kick, 2.52, 0, 0.68, 0.66, 0.);
                if bar % 4 == 3 || change {
                    self.note(Kick, 1.78, 0, 0.43, 0.53, 0.);
                }
                for beat in 0..4 {
                    let t = beat as f64;
                    let skip = beat == 2 && bar % 4 == 1;
                    if !skip {
                        self.note(
                            Hat,
                            t + 0.54 + loose,
                            0,
                            0.21,
                            [0.22, 0.28, 0.15, 0.31][beat],
                            0.29,
                        );
                    }
                    if beat % 2 == 0 {
                        self.note(Hat, t + 0.007, 0, 0.15, 0.12, 0.14);
                    }
                    if beat % 2 == 1 {
                        self.note(Snare, t + loose, 0, 0.44, 0.21, -0.12);
                    }
                }
                self.note(Sub, 0.01, root, 1.59, 0.44, 0.);
                self.note(
                    Sub,
                    2.51,
                    root + if bar.is_multiple_of(2) { 7 } else { 0 },
                    1.03,
                    0.39,
                    0.,
                );
                for (i, key) in chord[1..=4].iter().enumerate() {
                    let arp = i as f64 * 0.024;
                    let pan = i as f32 * 0.17 - 0.24;
                    self.note(Keys, 0.02 + arp, *key, 2.17, 0.22, pan);
                    self.note(Keys, 2.57 + arp, *key, 1.23, 0.137, pan);
                }
                if bar % 4 != 2 || change {
                    let voice = if turn % 3 == 2 { Marimba } else { Piano };
                    let swing = if bar.is_multiple_of(2) {
                        [0.56, 1.07, 1.82, 3.13]
                    } else {
                        [0.03, 1.58, 2.12, 3.57]
                    };
                    for (i, t) in swing.iter().enumerate() {
                        if i == 2 && seats == 1 && !change {
                            continue;
                        }
                        let octave = if i == 3 && line[i] < 4 { 12 } else { 0 };
                        let gain = if matches!(voice, Piano) { 0.50 } else { 0.26 };
                        self.note(
                            voice,
                            *t,
                            chord[line[i]] + octave,
                            1.39,
                            if i == 1 { gain * 1.23 } else { gain },
                            0.22,
                        );
                    }
                }
                if seats > 1 {
                    self.note(Harp, 1.53, chord[2], 1.13, 0.29, -0.39);
                    self.note(Harp, 3.57, chord[3], 0.83, 0.17, -0.39);
                }
            }
            Style::Orchestra => {
                if seats == 0 {
                    self.note(Cellos, 0.026, root + 12, 2.5, 0.37, 0.22);
                    self.note(Strings, 0.06, chord[4], 2.6, 0.27, -0.33);
                    self.note(Harp, 0.51, chord[2], 1.58, 0.25, -0.39);
                    self.note(Cellos, 1.92, chord[1] - 12, 2.42, 0.29, 0.22);
                    self.note(Strings, 2., chord[3], 2.4, 0.26, -0.26);
                    self.note(Harp, 3.02, chord[bar as usize % 2 + 3], 1.35, 0.21, 0.28);
                    return;
                }
                self.note(Bass, 0., root, 2., 0.53, 0.08);
                self.note(Cellos, 0.026, root + 12, 2.5, 0.43, 0.22);
                self.note(Strings, 0.06, chord[4], 2.6, 0.34, -0.33);
                self.note(Harp, 0.51, chord[2], 1.58, 0.29, -0.39);
                self.note(Cellos, 1.92, chord[1] - 12, 2.42, 0.31, 0.22);
                self.note(Strings, 2., chord[3], 2.4, 0.31, -0.26);
                if seats > 1 || bar % 4 > 1 {
                    self.note(Horn, 1.07, chord[2], 2.33, 0.21, 0.35);
                    self.note(Cello, 2.53, chord[3] - 12, 1.42, 0.29, 0.16);
                }
                let voice = [Clarinet, Flute, Violin, Oboe][(turn % 4) as usize];
                for (i, t) in [0., 1.53, 2.05, 3.04].iter().enumerate() {
                    if (bar.is_multiple_of(2) && i == 1) || (bar % 4 == 3 && i == 3) {
                        continue;
                    }
                    let mut key = chord[line[i]];
                    if key < 64 {
                        key += 12;
                    }
                    self.note(
                        voice,
                        *t,
                        key,
                        [1.89, 0.76, 1.37, 1.16][i],
                        if i == 0 { 0.48 } else { 0.36 },
                        -0.12,
                    );
                }
                if seats >= 3 && bar.is_multiple_of(4) {
                    self.note(Timpani, 0., root, 1.8, 0.33, 0.);
                }
                if change || bar % 8 == 7 {
                    self.note(Bells, 2.5, chord[4] + 12, 1.63, 0.16, 0.38);
                }
            }
            Style::Bebop => {
                if seats == 0 {
                    // The rhythm section and walking bass play through.
                    // The silent horns stay in phase with the next entrance.
                    self.target = [0.82, 0., 0.9, 0.];
                    return;
                }
                // All four parts keep running in phase. Let the two horns
                // trade fours, with a bass break and room for the tutti.
                let chorus = bar / 16;
                let solo = (bar / 4 + chorus).wrapping_add(c.activity.saturating_sub(1)) % 4;
                let back = if seats >= 3 {
                    0.63
                } else if seats == 2 {
                    0.35
                } else {
                    0.12
                };
                self.target = match solo {
                    0 => [0.96, 1., 0.86, back],
                    // Save the bass break for a settled phrase. Give a new
                    // arrival a clear entrance above the walking bass.
                    1 if !change => [0.91, back, 1., 0.12],
                    1 | 2 => [0.95, back, 0.84, 1.],
                    _ => [0.91, 0.87, 0.91, 0.86],
                };
                if chorus % 3 == 1 && bar % 16 < 12 {
                    self.target = [0.99, 0.09, 0.98, 0.06];
                    let tones = GUIDE[(bar % 16) as usize];
                    for (beat, key) in tones.into_iter().enumerate() {
                        let sync = (turn + beat as u64) % 3 == 1;
                        let t = beat as f64 + if sync { 0.61 } else { 0.0 };
                        if !sync && (beat == 1 || (beat == 3 && seats > 1)) {
                            self.note(Marimba, t + 0.61, key - 1, 0.52, 0.21, -0.14);
                        }
                        self.note(Marimba, t, key, 1.12, if sync { 0.34 } else { 0.44 }, -0.11);
                    }
                }
            }
        }
    }

    pub fn next(&mut self, bank: &Bank, c: Control) -> Stereo {
        // Absolute sample positions keep odd tempos and device rates in time.
        if self.frame >= (self.bar as f64 * self.beat * 4.).round() as u64 {
            self.phrase(c);
            self.bar += 1;
        }
        self.frame += 1;
        let mut sum = [0.; 2];
        if self.style == Style::Bebop {
            for (i, level) in self.stems.iter_mut().enumerate() {
                *level += (self.target[i] - *level) * (64. / self.rate as f32);
                let s = at(&bank.band[i * TAKE..(i + 1) * TAKE], self.take_pos);
                for k in 0..2 {
                    sum[k] += s[k] * *level;
                }
            }
            self.take_pos = (self.frame % (self.rate as u64 * 20)) as f64 * RATE as f64 / self.rate;
        }
        if !self.notes.is_empty() {
            self.notes.retain_mut(|n| {
                if n.age >= 0. {
                    let slot = n.part as usize * CLIP;
                    let s = at(&bank.notes[slot..slot + CLIP], n.age * n.step);
                    let amp = (n.age * 0.008).min((n.span - n.age) / n.release).min(1.) as f32;
                    for k in 0..2 {
                        sum[k] += s[k] * n.gains[k] * amp;
                    }
                }
                n.age += 1.;
                n.age < n.span
            });
        }
        sum
    }
}
