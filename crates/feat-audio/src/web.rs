//! A browser output for the same renderer. The two MP3s are already site
//! assets. Load their bytes once on demand and decode them with the native
//! gapless decoder, even on devices that use a different hardware rate.
use super::{BANDS, Bank, Control, Renderer, Style};
use std::cell::RefCell;

const RATE: u32 = 48_000;
const FRAMES: usize = RATE as usize / 15;
const HEADER: usize = 3 + BANDS;
const STYLES: [Style; 3] = [Style::Lofi, Style::Orchestra, Style::Bebop];

struct Preview {
    inputs: [Vec<u8>; 2],
    renderer: Option<Renderer>,
    output: [f32; HEADER + FRAMES * 2],
}

thread_local! {
    static PREVIEW: RefCell<Preview> = const { RefCell::new(Preview {
        inputs: [Vec::new(), Vec::new()],
        renderer: None,
        output: [0.; HEADER + FRAMES * 2],
    }) };
}

// The caller fills this span before the next call. No pointer supplied
// by JS is ever dereferenced by Rust.
#[unsafe(no_mangle)]
pub extern "C" fn input(slot: usize, bytes: usize) -> *mut u8 {
    PREVIEW.with_borrow_mut(|p| {
        let data = &mut p.inputs[slot];
        data.resize(bytes, 0);
        data.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn start(style: usize) -> bool {
    PREVIEW.with_borrow_mut(|p| {
        let bank = if let Some(previous) = p.renderer.take() {
            previous.bank
        } else {
            let [notes, band] = std::mem::take(&mut p.inputs);
            let Ok(bank) = Bank::from_mp3(notes, band) else {
                return false;
            };
            bank
        };
        p.renderer = Some(Renderer::with_bank(RATE, STYLES[style], bank));
        true
    })
}

// A single contiguous block of f32. The header contains position in ms,
// beat, tempo and 16 pre-fader bands. Audio follows in two planar channels.
#[unsafe(no_mangle)]
pub extern "C" fn render(style: usize, active: u16, activity: u32, meters: bool) -> *const f32 {
    PREVIEW.with_borrow_mut(|p| {
        let renderer = p.renderer.as_mut().expect("start first");
        let c = Control {
            style: STYLES[style],
            playing: true,
            volume: 100,
            active,
            activity: u64::from(activity),
            meters,
        };
        let (frame, beat) = renderer.position();
        p.output[0] = frame as f32 / 48.;
        p.output[1] = beat;
        p.output[2] = renderer.style().bpm() as f32;
        for i in 0..FRAMES {
            let [left, right] = renderer.sample(c);
            p.output[HEADER + i] = left;
            p.output[HEADER + FRAMES + i] = right;
        }
        if meters {
            for (level, band) in p.output[3..HEADER].iter_mut().zip(renderer.levels()) {
                *level = f32::from(band);
            }
        }
        p.output.as_ptr()
    })
}
