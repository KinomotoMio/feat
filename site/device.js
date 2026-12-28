// A Web Audio output for lib/music/player.mjs. The WebAssembly module runs
// the CLI renderer at 48 kHz. Two short buffers of lookahead keep edits
// responsive. The fader is on the output bus so mute never waits in a queue.
function browserDevice({ ready, level, failed }) {
  let context, api, gain, config, next = 0, closed = false, awake = false;
  const queue = new Map();
  const style = () => styles.indexOf(config.style);

  function fill() {
    if (closed || !awake) return;
    while (queue.size < 3) {
      const { left, right, meter } = api.render(style(), config.active, config.activity, config.meters);
      const buffer = context.createBuffer(2, api.frames, api.rate);
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(right, 1);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      const at = Math.max(context.currentTime + .006, next);
      next = at + buffer.duration;
      const timer = meter && setTimeout(() => {
        if (queue.has(source) && config.meters) level(meter);
      }, (at - context.currentTime) * 1000);
      queue.set(source, timer);
      source.onended = () => {
        clearTimeout(timer);
        source.disconnect();
        if (queue.delete(source)) fill();
      };
      source.start(at);
    }
  }

  function silence() {
    awake = false;
    if (!gain) return;
    const bus = gain;
    gain = null;
    bus.gain.setTargetAtTime(0, context.currentTime, .012);
    for (const [source, timer] of queue) {
      clearTimeout(timer);
      source.stop(context.currentTime + .065);
    }
    queue.clear();
    next = 0;
    setTimeout(() => bus.disconnect(), 100);
  }

  function update() {
    if (!api || closed) return;
    if (!config.playing) return silence();
    if (!awake) {
      gain = context.createGain();
      gain.gain.value = 0;
      gain.connect(context.destination);
      awake = true;
    }
    gain.gain.setTargetAtTime(config.volume / 100, context.currentTime, .008);
    fill();
  }

  window.featScore.device().then(device => {
    if (closed) return;
    ({ context, api } = device);
    api.start(style());
    update();
    ready();
  }).catch(() => {
    if (closed) return;
    silence();
    failed("Audio unavailable");
  });
  return {
    configure(c) { config = c; update(); },
    close() { closed = true; silence(); },
  };
}
