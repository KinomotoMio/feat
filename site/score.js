// The two arrangements use a shared sample clock. Starting them together
// lets the listener change seats at any point without restarting a phrase.
(() => {
  "use strict";

  const tracks = JSON.parse(document.getElementById("score-audio")?.textContent || "{}");
  const decoded = new Map();
  const effects = new Map();
  const views = ["tape", "orchestra"];
  const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
  let personal, renderer;
  const duration = side => side === 2 ? personal.duration : side === 1 ? 15 : 35;
  const key = (side, view) => (side === 1 ? "b-" : "a-") + view;
  const envelope = (side, view) => side === 2 ? personal[view] : tracks.levels?.[key(side, view)];
  let context, master, run = null, pending = false, generation = 0;
  let muted = false, volume = .85, rate = 1, view = "tape", side = 0;
  let last = null, lastFx = -1;

  function output() {
    if (!master) return;
    master.gain.setTargetAtTime(muted ? 0 : volume, context.currentTime, .006);
  }

  function unlock() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error("This browser does not support Web Audio");
      context = new Audio({ latencyHint: "interactive" });
      master = context.createGain();
      master.gain.value = muted ? 0 : volume;
      master.connect(context.destination);
    }
    if (context.state === "running") return Promise.resolve();
    // Keep resume on the user-gesture stack, before decoding either track.
    return context.resume();
  }

  async function recording(data) {
    if (!data.startsWith("data:")) {
      const response = await fetch(data, { mode: "same-origin" });
      if (!response.ok) throw new Error("Recording unavailable (" + response.status + ")");
      return response.arrayBuffer();
    }
    const bytes = atob(data.slice(data.indexOf(",") + 1));
    const array = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) array[i] = bytes.charCodeAt(i);
    return array.buffer;
  }

  async function load(name) {
    if (!decoded.has(name)) {
      const data = tracks[name];
      if (!data) throw new Error("Missing recording " + name);
      const loading = recording(data).then(buffer => context.decodeAudioData(buffer)).catch(error => {
        decoded.delete(name);
        throw error;
      });
      decoded.set(name, loading);
    }
    return decoded.get(name);
  }

  // An original transport foley patch. Three impacts in a plastic housing
  // and, on seek or flip, the short deceleration of the two reel motors.
  function foley(name) {
    if (effects.has(name)) return effects.get(name);
    const motor = name === "seek" || name === "flip";
    const length = motor ? .245 : .115;
    const sr = context.sampleRate;
    const fx = context.createBuffer(1, Math.ceil(sr * length), sr);
    const data = fx.getChannelData(0);
    const release = name === "pause";
    const hits = release ? [[0, 920, .7], [.019, 402, .52], [.039, 233, .44]]
      : [[0, 275, .93], [.012, 382, .67], [motor ? .164 : .035, 739, .86]];
    const tau = Math.PI * 2;
    let seed = 831977, phase = 0, color = 0;
    for (let n = 0; n < data.length; n++) {
      const t = n / sr;
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      color += .31 * (noise - color);
      let sample = 0;
      for (const [at, hz, strength] of hits) {
        const x = t - at;
        if (x < 0) continue;
        const body = Math.sin(tau * hz * x) + .42 * Math.sin(tau * hz * 2.71 * x);
        sample += strength * (.112 * body * Math.exp(-169 * x)
          + (.26 * color + .075 * noise) * Math.exp(-392 * x));
      }
      if (motor) {
        const u = t / length;
        phase += tau * (427 + 1330 * Math.sin(Math.PI * u ** .63) ** 2) / sr;
        sample += (.026 * Math.sin(phase) + .013 * Math.sin(phase * 2.11) + .068 * color)
          * Math.sin(Math.PI * u) ** 1.62;
      }
      data[n] = sample;
    }
    effects.set(name, fx);
    return fx;
  }

  function click(name) {
    if (muted || !volume || context?.state !== "running" || context.currentTime - lastFx < .076) return;
    lastFx = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = foley(name);
    source.connect(master);
    source.start();
  }

  function position() {
    if (!run) return null;
    return clamp(run.start + Math.max(0, context.currentTime - run.when) * rate, 0, duration(side));
  }

  function stop() {
    if (!run) return;
    const now = context.currentTime;
    for (const { source, output } of run.channels) {
      output.gain.setTargetAtTime(0, now, .004);
      source.stop(now + .025);
    }
    run = null;
  }

  function pause() {
    const at = position();
    generation++;
    pending = false;
    if (at !== null) {
      last = { at, side };
      if (!document.hidden && at < duration(side) - .04) click("pause");
    }
    stop();
    return at;
  }

  function startChannels(buffers, when, start) {
    const channels = views.map((mode, i) => {
      const output = context.createGain();
      output.gain.value = 0;
      output.gain.setTargetAtTime(mode === view ? 1 : 0, when, .004);
      output.connect(master);
      if (side === 2) {
        return { output, source: playPart(context, buffers[0], output, personal[mode].notes, when, start, rate) };
      }
      const source = context.createBufferSource();
      source.buffer = buffers[i];
      source.playbackRate.value = rate;
      source.connect(output);
      source.start(when, Math.min(start, buffers[i].duration));
      return { source, output };
    });
    return { channels, buffers, when, start };
  }

  async function play(options = {}) {
    const stamp = ++generation;
    const prev = run ? { at: position(), side } : last;
    stop();
    pending = true;
    side = options.side === 2 && personal ? 2 : options.side === 1 ? 1 : 0;
    view = options.view === "orchestra" ? "orchestra" : "tape";
    rate = clamp(Number(options.rate) || 1, .5, 2);
    const start = clamp(Number(options.seconds) || 0, 0, duration(side));
    const action = prev && prev.side !== side ? "flip"
      : prev && Math.abs(start - prev.at) > .28 ? "seek" : "press";
    let timer;
    try {
      // A blocked resume can stay pending indefinitely. Let SessionPlayer
      // report the failure and continue the trace on its silent clock.
      const ready = Promise.all([unlock(), ...(side === 2 ? [load("palette")] : views.map(v => load(key(side, v))))]);
      const stalled = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Audio did not start in time")), 4000);
      });
      const [, ...buffers] = await Promise.race([ready, stalled]);
      if (stamp !== generation) return;
      click(action);
      const when = context.currentTime + .008;
      run = startChannels(buffers, when, start);
    } catch (error) {
      if (stamp === generation) throw error;
    } finally {
      clearTimeout(timer);
      if (stamp === generation) pending = false;
    }
  }

  function setView(next) {
    view = next === "orchestra" ? "orchestra" : "tape";
    if (run) run.channels.forEach(({ output }, i) => {
      output.gain.setTargetAtTime(views[i] === view ? 1 : 0, context.currentTime, .038);
    });
  }

  function setRate(next) {
    const value = clamp(Number(next) || 1, .5, 2);
    if (run) {
      run.start = position();
      run.when = Math.max(context.currentTime, run.when);
      if (side === 2) {
        const { buffers, when, start } = run;
        stop();
        rate = value;
        run = startChannels(buffers, when, start);
        return;
      }
      for (const { source } of run.channels) source.playbackRate.setValueAtTime(value, run.when);
    }
    rate = value;
  }

  // Thirty measurements per second from the actual ensembles before room
  // reflections. Interpolate in score time so muted playback is visual too.
  function strength(data, t) {
    if (!data || t === null) return 0;
    const f = t * 30, i = Math.floor(f);
    return ((data[i] || 0) * (1 - (f - i)) + (data[i+1] || 0) * (f - i)) / 100;
  }

  function levels() {
    const t = position();
    const values = envelope(side, view);
    if (side === 2) return Object.fromEntries([...values.meters].map(([actor, meter]) => [actor, strength(meter, t)]));
    const actors = side === 1 ? ["alto", "bass"] : ["alpha", "beta", "host"];
    return Object.fromEntries(actors.map(actor => [actor, strength(values?.[actor], t)]));
  }

  function waveform(which, mode, count) {
    const data = envelope(which, mode)?.mix;
    const width = clamp(Math.floor(Number(count) || 0), 0, 8192);
    return Array.from({ length: width }, (_, i) => {
      if (!data?.length) return 0;
      const from = Math.floor(i * data.length / width);
      const to = Math.max(from + 1, Math.floor((i + 1) * data.length / width));
      let peak = 0, sum = 0;
      for (let j = from; j < to; j++) {
        peak = Math.max(peak, data[j]);
        sum += data[j] ** 2;
      }
      return (.6 * peak + .4 * Math.sqrt(sum / (to - from))) / 100;
    });
  }

  window.featScore = {
    play, pause, setRate, setView, levels, waveform, position,
    bebopScore: tracks.bebopScore,
    // Reuse the existing recording assets, including in a file:// export.
    // No request, audio device or WASM heap until the listener presses play.
    async device() {
      const ready = unlock();
      renderer ??= Promise.all(["renderer", "palette", "bebop"].map(name => recording(tracks[name])))
        .then(parts => loadMusicRenderer(...parts))
        .catch(error => { renderer = undefined; throw error; });
      const [, api] = await Promise.all([ready, renderer]);
      return { context, api };
    },
    async bebop() {
      const [, buffer] = await Promise.all([unlock(), load("bebop")]);
      return { context, master, buffer };
    },
    arrange(events) {
      personal = arrange(events, tracks.samples);
      return [...personal.cast].map(([actor, [, en, zh]]) => [actor, en, zh]);
    },
    energy: () => strength(envelope(side, view)?.mix, position()),
    setMuted(value) { muted = Boolean(value); output(); },
    setVolume(value) { volume = clamp(Number(value) || 0); output(); },
    fx(name) {
      if (!["press", "seek", "flip", "pause"].includes(name) || muted || !volume) return;
      try {
        unlock().then(() => click(name)).catch(() => {});
      } catch { /* Mechanical sounds are optional. */ }
    },
  };
  window.addEventListener("pagehide", () => { if (pending || run) pause(); });
})();
