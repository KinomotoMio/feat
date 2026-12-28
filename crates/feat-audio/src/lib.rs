//! Local-only audio rendering. Neither the renderer nor its device thread
//! receives any agent text. The same DSP runs on hardware and in tests.
mod bank;
mod score;
#[cfg(target_arch = "wasm32")]
mod web;
use bank::{Bank, Stereo};
use score::Score;
use std::f32::consts::TAU;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(
    not(target_arch = "wasm32"),
    derive(serde::Deserialize, serde::Serialize),
    serde(rename_all = "lowercase")
)]
pub enum Style {
    Lofi,
    Orchestra,
    Bebop,
}

impl Style {
    pub fn bpm(self) -> u32 {
        match self {
            Self::Lofi => 78,
            Self::Orchestra => 96,
            Self::Bebop => 192,
        }
    }
}

#[derive(Clone, Copy, Debug)]
#[cfg_attr(
    not(target_arch = "wasm32"),
    derive(serde::Deserialize),
    serde(deny_unknown_fields)
)]
pub struct Control {
    pub style: Style,
    pub playing: bool,
    pub volume: u8,
    pub active: u16,
    pub activity: u64,
    pub meters: bool,
}

pub const BANDS: usize = 16;

// A constant-Q bandpass bank. Measure the real pre-fader mix so the
// visualization is legible even with the app's output turned down.
#[derive(Clone, Copy)]
struct Filter {
    b: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
    power: f32,
}
impl Filter {
    fn new(bin: usize, rate: f32) -> Self {
        let hz = 53. * 2f32.powf(bin as f32 * 0.52);
        let w = TAU * hz.min(rate * 0.46) / rate;
        let alpha = w.sin() / 4.8;
        Self {
            b: alpha / (1. + alpha),
            a1: -2. * w.cos() / (1. + alpha),
            a2: (1. - alpha) / (1. + alpha),
            z1: 0.,
            z2: 0.,
            power: 0.,
        }
    }
    fn feed(&mut self, input: f32) {
        let x = input * self.b;
        let y = x + self.z1;
        self.z1 = self.z2 - self.a1 * y;
        self.z2 = -x - self.a2 * y;
        self.power += (y * y - self.power) * 0.00065;
    }
}

pub struct Renderer {
    bank: Bank,
    rate: f32,
    style: Style,
    score: Score,
    gate: f32,
    volume: f32,
    filters: [Filter; BANDS],
    delay: Vec<Stereo>,
    cursor: usize,
    low: Stereo,
}

impl Renderer {
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new(rate: u32, style: Style) -> Result<Self, String> {
        if !(8_000..=384_000).contains(&rate) {
            return Err("unsupported sample rate".into());
        }
        Ok(Self::with_bank(rate, style, Bank::load()?))
    }

    fn with_bank(rate: u32, style: Style, bank: Bank) -> Self {
        Self {
            bank,
            rate: rate as f32,
            style,
            score: Score::new(rate, style),
            gate: 0.,
            volume: 0.,
            filters: std::array::from_fn(|i| Filter::new(i, rate as f32)),
            delay: vec![[0.; 2]; rate as usize / 3],
            cursor: 0,
            low: [0.; 2],
        }
    }

    pub fn position(&self) -> (u64, f32) {
        self.score.position()
    }
    pub fn style(&self) -> Style {
        self.style
    }

    pub fn levels(&self) -> [u8; BANDS] {
        std::array::from_fn(|i| {
            let db = 10. * self.filters[i].power.max(1e-10).log10();
            ((db + 65. + i as f32 * 0.67) * 2.1).clamp(0., 100.) as u8
        })
    }

    // The device callback does no file I/O, locking or allocation.
    pub fn sample(&mut self, c: Control) -> Stereo {
        if !c.playing || c.style != self.style {
            self.gate = (self.gate - 9. / self.rate).max(0.);
            if self.gate <= 0. {
                if c.style != self.style {
                    self.style = c.style;
                    self.score.reset(c.style);
                    self.low = [0.; 2];
                    self.delay.fill([0.; 2]);
                }
                return [0.; 2];
            }
        } else {
            self.gate = (self.gate + 4. / self.rate).min(1.);
        }
        let mut dry = self.score.next(&self.bank, c);
        if self.style != Style::Bebop {
            let echo = self.delay[self.cursor];
            let warm = self.style == Style::Lofi;
            let cut = if warm { 0.33 } else { 0.85 };
            let send = if warm { 0.105 } else { 0.145 };
            for k in 0..2 {
                self.low[k] += cut * (dry[k] - self.low[k]);
                self.delay[self.cursor][k] = self.low[k] + echo[1 - k] * 0.32;
                dry[k] = (self.low[k] + echo[1 - k] * send) * if warm { 1.28 } else { 0.91 };
            }
            self.cursor = (self.cursor + 1) % self.delay.len();
        } else {
            dry = dry.map(|s| s * 0.75);
        }
        if c.meters {
            for band in &mut self.filters {
                band.feed((dry[0] + dry[1]) * 0.5);
            }
        }
        self.volume += (f32::from(c.volume.min(100)) * 0.01 - self.volume) * (85. / self.rate);
        let gain = self.gate * self.volume;
        dry.map(|s| s.tanh() * gain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(style: Style) -> Control {
        Control {
            style,
            playing: true,
            volume: 80,
            active: 1,
            activity: 0,
            meters: true,
        }
    }

    #[test]
    fn each_style_makes_bounded_stereo_and_the_hardware_rate_drives_tempo() {
        for (rate, style) in [
            (44_100, Style::Lofi),
            (48_000, Style::Orchestra),
            (96_000, Style::Bebop),
        ] {
            let mut renderer = Renderer::new(rate, style).unwrap();
            let control = play(style);
            let (mut power, mut side) = (0f64, 0f64);
            for _ in 0..rate {
                let [l, r] = renderer.sample(control);
                assert!(l.abs() <= 0.801 && r.abs() <= 0.801);
                power += f64::from(l * l + r * r);
                side += f64::from((l - r).abs());
            }
            assert!(power > 1. && side > 1.);
            assert!(renderer.levels().iter().any(|n| *n > 25));
            let (frame, beat) = renderer.position();
            assert_eq!(frame, u64::from(rate));
            assert!((beat - style.bpm() as f32 / 60.).abs() < 1e-5);
        }
    }

    #[test]
    fn gain_ramps_pause_and_style_changes_leave_no_stuck_voice() {
        let mut render = Renderer::new(48_000, Style::Orchestra).unwrap();
        let mut c = play(Style::Orchestra);
        c.volume = 0;
        for _ in 0..32_000 {
            assert_eq!(render.sample(c), [0.; 2]);
        }
        assert!(render.levels().iter().any(|n| *n > 5));
        c.volume = 60;
        c.meters = false;
        let frozen = render.levels();
        for _ in 0..12_000 {
            render.sample(c);
        }
        assert_eq!(render.levels(), frozen);
        c.playing = false;
        for _ in 0..9_000 {
            render.sample(c);
        }
        let pause = render.position();
        for _ in 0..12_000 {
            assert_eq!(render.sample(c), [0.; 2]);
        }
        assert_eq!(render.position(), pause);
        c.playing = true;
        render.sample(c);
        assert_eq!(render.position().0, pause.0 + 1);
        c.style = Style::Bebop;
        for _ in 0..7_000 {
            render.sample(c);
        }
        assert_eq!(render.style(), Style::Bebop);
        assert!(render.position().0 < 7_000);
    }

    #[test]
    fn later_choruses_trade_parts_and_controller_messages_only_affect_the_next_bar() {
        let mut a = Renderer::new(24_000, Style::Bebop).unwrap();
        let mut b = Renderer::new(24_000, Style::Bebop).unwrap();
        let mut c = play(Style::Bebop);
        c.meters = false;
        let mut work = c;
        let mut different = 0;
        let mut first = Vec::new();
        for i in 0..24_000 * 42 {
            if i == 1_000 {
                work.activity = 1;
                work.active = 3;
            }
            let x = a.sample(c);
            let y = b.sample(work);
            assert!(x.iter().all(|s| s.is_finite()));
            if i < 30_000 {
                assert_eq!(x, y);
                first.push(x);
            } else if x != y {
                different += 1;
            }
            if i == 24_000 * 21 {
                assert_ne!(first[24_000], x);
            }
        }
        assert!(different > 24_000);
    }
}
