use std::io::{Cursor, ErrorKind};
use symphonia::core::{
    audio::SampleBuffer, codecs::DecoderOptions, errors::Error, formats::FormatOptions,
    io::MediaSourceStream, meta::MetadataOptions, probe::Hint,
};

pub type Stereo = [f32; 2];
pub const RATE: usize = 44_100;
pub const TAKE: usize = 20 * RATE;
pub const CLIP: usize = 2 * RATE;

// The player uses exactly the same takes as the offline replay. Gapless
// trimming matters because adjacent stems share an MP3 container.
pub struct Bank {
    pub notes: Vec<Stereo>,
    pub band: Vec<Stereo>,
}

impl Bank {
    #[cfg(not(target_arch = "wasm32"))]
    pub fn load() -> Result<Self, String> {
        Self::from_mp3(
            include_bytes!("../../../site/assets/audio/palette.mp3"),
            include_bytes!("../../../site/assets/audio/bebop.mp3"),
        )
    }

    pub fn from_mp3(
        notes: impl AsRef<[u8]> + Send + Sync + 'static,
        band: impl AsRef<[u8]> + Send + Sync + 'static,
    ) -> Result<Self, String> {
        Ok(Self {
            notes: decode(notes, 19 * CLIP)?,
            band: decode(band, 4 * TAKE)?,
        })
    }
}

fn decode(
    bytes: impl AsRef<[u8]> + Send + Sync + 'static,
    frames: usize,
) -> Result<Vec<Stereo>, String> {
    let input = MediaSourceStream::new(Box::new(Cursor::new(bytes)), Default::default());
    let mut hint = Hint::new();
    hint.with_extension("mp3");
    let mut file = symphonia::default::get_probe()
        .format(
            &hint,
            input,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(|e| e.to_string())?
        .format;
    let track = file.default_track().ok_or("missing audio track")?;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(frames);
    let mut samples = None;
    loop {
        let packet = match file.next_packet() {
            Ok(p) => p,
            Err(Error::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.to_string()),
        };
        let data = decoder.decode(&packet).map_err(|e| e.to_string())?;
        if data.spec().channels.count() != 2 || data.spec().rate != RATE as u32 {
            return Err("expected a 44.1 kHz stereo take".into());
        }
        let buffer = samples
            .get_or_insert_with(|| SampleBuffer::<f32>::new(data.capacity() as u64, *data.spec()));
        buffer.copy_interleaved_ref(data);
        out.extend_from_slice(buffer.samples().as_chunks::<2>().0);
    }
    if out.len() != frames {
        return Err(format!(
            "audio length mismatch: {} of {frames} frames",
            out.len()
        ));
    }
    Ok(out)
}

// Resampling never crosses a clip boundary.
#[inline]
pub fn at(sample: &[Stereo], t: f64) -> Stereo {
    let i = t as usize;
    let a = sample[i];
    let b = sample[(i + 1).min(sample.len() - 1)];
    let mix = (t - i as f64) as f32;
    [a[0] + (b[0] - a[0]) * mix, a[1] + (b[1] - a[1]) * mix]
}
