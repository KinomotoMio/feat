//! The optional device child. Only feat music owns this pipe. EOF releases
//! the output even if the controller was killed while audio was playing.
use cpal::{
    Device, FromSample, SampleFormat, SizedSample, Stream, StreamConfig,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use feat_audio::{BANDS, Control, Renderer};
use serde::Serialize;
use std::{
    io::{self, BufRead, Write},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Meter {
    bands: [u8; BANDS],
    position_ms: u64,
    beat: f32,
    bpm: u32,
}

fn open<T: SizedSample + FromSample<f32>>(
    device: &Device,
    config: &StreamConfig,
    mut control: Control,
    updates: mpsc::Receiver<Control>,
    levels: mpsc::SyncSender<Meter>,
    errors: mpsc::Sender<String>,
) -> Result<Stream, String> {
    let channels = config.channels as usize;
    let rate = config.sample_rate.0;
    let mut render = Renderer::new(rate, control.style)?;
    let mut count = 0;
    device
        .build_output_stream(
            config,
            move |buffer: &mut [T], _| {
                while let Ok(update) = updates.try_recv() {
                    control = update;
                }
                for out in buffer.chunks_exact_mut(channels) {
                    let [l, r] = render.sample(control);
                    if channels == 1 {
                        out[0] = T::from_sample((l + r) * 0.5);
                    } else {
                        out[0] = T::from_sample(l);
                        out[1] = T::from_sample(r);
                        out[2..].fill_with(|| T::from_sample(0.));
                    }
                }
                // Never write to a pipe on the audio thread. Meter frames may be
                // dropped when the client is slow or the popover is closed.
                if control.playing && control.meters {
                    count += buffer.len() / channels;
                    if count >= rate as usize / 15 {
                        count = 0;
                        let (frame, beat) = render.position();
                        let _ = levels.try_send(Meter {
                            bands: render.levels(),
                            position_ms: frame * 1000 / u64::from(rate),
                            beat,
                            bpm: render.style().bpm(),
                        });
                    }
                }
            },
            move |err| {
                let _ = errors.send(err.to_string());
            },
            None,
        )
        .map_err(|e| e.to_string())
}

fn say(value: impl Serialize) -> Result<(), String> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, &value).map_err(|e| e.to_string())?;
    out.write_all(b"\n")
        .and_then(|_| out.flush())
        .map_err(|e| e.to_string())
}

fn run() -> Result<(), String> {
    let (input, commands) = mpsc::sync_channel(16);
    thread::spawn(move || {
        for line in io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            let Ok(c) = serde_json::from_str::<Control>(&line) else {
                break;
            };
            if input.send(c).is_err() {
                break;
            }
        }
    });
    let mut c = commands.recv().map_err(|_| "missing initial control")?;
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("no default output device")?;
    let settings = device.default_output_config().map_err(|e| e.to_string())?;
    let config = settings.config();
    let (tx, rx) = mpsc::sync_channel(8);
    let (meters, frames) = mpsc::sync_channel(2);
    let (error, failure) = mpsc::channel();
    let stream = match settings.sample_format() {
        SampleFormat::F32 => open::<f32>,
        SampleFormat::I16 => open::<i16>,
        SampleFormat::U16 => open::<u16>,
        SampleFormat::I32 => open::<i32>,
        SampleFormat::F64 => open::<f64>,
        other => return Err(format!("unsupported output format {other:?}")),
    }(&device, &config, c, rx, meters, error)?;
    let mut awake = false;
    let mut pause_at = None;
    let mut dirty = false;
    if c.playing {
        stream.play().map_err(|e| e.to_string())?;
        awake = true;
    }
    say(serde_json::json!({"ready":true,"rate":config.sample_rate.0}))?;
    loop {
        if let Ok(error) = failure.try_recv() {
            return Err(error);
        }
        let interval = if c.playing && c.meters || pause_at.is_some() || dirty {
            25
        } else {
            500
        };
        match commands.recv_timeout(Duration::from_millis(interval)) {
            Ok(update) => {
                c = update;
                dirty = true;
                if c.playing {
                    pause_at = None;
                } else if awake && pause_at.is_none() {
                    pause_at = Some(Instant::now() + Duration::from_millis(160));
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                if awake {
                    c.playing = false;
                    let _ = tx.try_send(c);
                    thread::sleep(Duration::from_millis(145));
                }
                return Ok(());
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if dirty && (awake || c.playing) {
            if !awake {
                stream.play().map_err(|e| e.to_string())?;
                awake = true;
            }
            dirty = match tx.try_send(c) {
                Ok(()) => false,
                Err(mpsc::TrySendError::Full(_)) => true,
                Err(mpsc::TrySendError::Disconnected(_)) => {
                    return Err("audio device disconnected".into());
                }
            };
        } else if !awake {
            dirty = false;
        }
        if pause_at.is_some_and(|p| Instant::now() >= p) {
            stream.pause().map_err(|e| e.to_string())?;
            awake = false;
            pause_at = None;
        }
        while let Ok(frame) = frames.try_recv() {
            if c.meters && c.playing {
                say(frame)?;
            }
        }
    }
}

fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
