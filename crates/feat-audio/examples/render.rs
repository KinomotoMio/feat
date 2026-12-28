//! Offline audition. Pipe stereo f32le at 48 kHz to an encoder or analyzer.
use feat_audio::{Control, Renderer, Style};
use std::io::{self, Write};

fn main() -> Result<(), String> {
    let mut output = io::BufWriter::new(io::stdout().lock());
    let mut engine = Renderer::new(48_000, Style::Lofi)?;
    for style in [Style::Lofi, Style::Orchestra, Style::Bebop] {
        let n = 48_000 * 20;
        for i in 0..n {
            let active = 1 + i / (48_000 * 7);
            let c = Control {
                style,
                playing: i < n - 7200,
                volume: 90,
                active: active as u16,
                activity: active - 1,
                meters: true,
            };
            for sample in engine.sample(c) {
                output
                    .write_all(&sample.to_le_bytes())
                    .map_err(|e| e.to_string())?;
            }
            if i == n / 2 {
                eprintln!("{style:?} {:?}", engine.levels());
            }
        }
    }
    output.flush().map_err(|e| e.to_string())
}
