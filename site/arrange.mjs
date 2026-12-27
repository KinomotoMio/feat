// One pitched sample per instrument. Every part has a register, a seat in
// the stereo image and an answer it can play when a post is cited.
const instruments = [
  ["Vsp", "Violin", "小提琴"], ["Cl", "Clarinet", "单簧管"], ["Horn", "Horn", "圆号"],
  ["Fl", "Flute", "长笛"], ["Cp", "Cello", "大提琴"], ["Marimba", "Marimba", "马林巴"],
  ["Ob", "Oboe", "双簧管"], ["Harp", "Harp", "竖琴"], ["Vs", "Strings", "弦乐"],
];
// Bass note followed by chord tones in the middle register.
const changes = [
  [38,62,65,69,76], [43,62,64,67,71], [36,60,64,67,71], [41,60,65,69,76],
  [34,62,65,69,70], [40,62,64,67,70], [45,61,64,67,69], [38,62,66,69,76],
];
const beat = .625;
const barLength = beat * 4;

function melody(topic) {
  let h = 0;
  for (const c of topic) h = (Math.imul(h, 31) + c.codePointAt(0)) >>> 0;
  return [[1, 2, 3, 2], [3, 2, 4, 3], [2, 1, 2, 3], [3, 2, 1, 4]][h % 4];
}

function newPart(duration, cast) {
  const frames = Math.ceil(duration * 30);
  return { notes: [], mix: new Float32Array(frames),
    meters: new Map([...cast.keys()].map(actor => [actor, new Float32Array(frames)])) };
}

export function arrange(events, bank) {
  const cast = new Map(), authors = new Map();
  let player = 0;
  for (const { actor, seq } of events) {
    authors.set(seq, actor);
    if (!cast.has(actor)) cast.set(actor, actor === "@host" ? ["Pno", "Piano", "钢琴"]
      : instruments[player++ % instruments.length]);
  }
  const duration = events.length * barLength;
  const tape = newPart(duration, cast), orchestra = newPart(duration, cast);
  for (const [i, event] of events.entries()) {
    const left = events.length - i;
    const chord = changes[left <= 2 ? 8 - left : i % 8];
    const last = left === 1;
    const answers = [...new Set(event.refs.flatMap(seq => authors.has(seq) ? [authors.get(seq)] : []))];
    const tune = [...melody(event.topic)];
    if (event.expect > 0) tune.reverse();
    if (last) tune.splice(0, 4, 3, 2, 4, 1);

    function note(part, inst, tick, key, length, gain, actor) {
      const sample = bank[inst];
      const pitch = key ?? sample.pitch;
      // Fold notes into a natural register before transposing the sample.
      const semitones = pitch - sample.pitch;
      const ratio = 2 ** (semitones / 12 - Math.round(semitones / 12));
      const at = (i * 4 + tick) * beat;
      const span = Math.min(1.96 / ratio, length * beat, duration - at);
      const fade = Math.min(span * .41, .24);
      const meter = part.meters.get(actor);
      part.notes.push({ at, span, fade, ratio, gain, offset: sample.start, actor, inst });
      for (let frame = Math.ceil(at * 30); frame < (at + span) * 30 && frame < part.mix.length; frame++) {
        const t = (frame / 30 - at);
        const strength = sample.levels[Math.floor(t * ratio * 30)] * gain * Math.min(1, (span - t) / fade);
        part.mix[frame] = Math.hypot(part.mix[frame], strength);
        if (meter) meter[frame] = Math.max(meter[frame], strength);
      }
    }

    // Common ground in both arrangements. Leave space for the replies.
    const bass = chord[0];
    note(orchestra, "Bsp", 0, bass, 1.7, .58);
    note(orchestra, "Cs", .03, chord[1] - 12, 2.46, .32);
    note(orchestra, "Vs", .06, chord[3], 2.26, .22);
    note(orchestra, "Harp", .49, chord[2], 1.5, .39);
    note(orchestra, "Bsp", 2, last ? bass : chord[3] - 24, 1.62, .46);
    note(orchestra, "Vs", 2.06, chord[2], 1.91, .28);
    if (event.expect > 0) note(orchestra, "Timp", 0, bass, 1.6, .45);
    if (last || answers.length) note(orchestra, "Glock", last ? 3 : 1.5, chord[1] + 12, 1.24, .19);

    note(tape, "Sub", 0, bass, 1.55, .62);
    note(tape, "Sub", 1.76, chord[3] - 24, .55, .4);
    note(tape, "Sub", 2.5, bass, 1.36, .55);
    for (const tick of [0, 2.53]) note(tape, "Kick", tick, null, .68, .71);
    for (const tick of [1, 3]) note(tape, "Clap", tick + .025, null, .51, .25);
    for (const tick of [.55, 1.57, 2.56, 3.58]) note(tape, "Hat", tick, null, .26, .13);
    for (const tick of [.03, 1.57, 2.56]) {
      for (let k = 1; k <= 3; k++) note(tape, "Keys", tick + k * .014, chord[k], 1.26, .3);
    }
    for (const [tick, tone] of tune.entries()) {
      const actor = answers[tick - 1] ?? event.actor;
      const [instrument] = cast.get(actor);
      const key = chord[tone];
      note(orchestra, instrument, tick, key, tick === 0 ? 1.6 : 1.22, tick === 0 ? .84 : .66, actor);
      note(tape, "Keys", tick + (tick === 2 ? .04 : 0), key, 1.34, .63, event.actor);
      if (tick === 0 || tick === 3) note(tape, "Marimba", tick, key, 1.06, .42, event.actor);
    }
  }
  for (const part of [tape, orchestra]) {
    part.notes.sort((a, b) => a.at - b.at);
    // Bring unmastered parts close to the recorded mixes, leaving peak headroom.
    for (const n of part.notes) n.gain *= part === tape ? 1.27 : 1.32;
  }
  return { duration, cast, tape, orchestra };
}

// Schedule just ahead of the playhead. A seek can land in a sustained note,
// even when it crosses a bar line. Never allocate a full-length PCM buffer.
export function playPart(context, bank, output, notes, when, start, rate) {
  let cursor = 0;
  const sources = new Set();
  function queue() {
    const now = Math.max(context.currentTime, when);
    const t = start + (now - when) * rate;
    while (cursor < notes.length && notes[cursor].at < t + 2.5) {
      const { at, span, fade, ratio, gain, offset } = notes[cursor++];
      const passed = Math.max(0, t - at);
      if (span - passed < .012) continue;
      const source = context.createBufferSource();
      source.buffer = bank;
      source.playbackRate.value = rate * ratio;
      const shape = context.createGain();
      source.connect(shape).connect(output);
      const from = Math.max(now, when + (at - start) / rate);
      const to = from + (span - passed) / rate;
      const sustain = Math.max(from + .003, to - fade / rate);
      const volume = gain * Math.min(1, (span - passed) / fade);
      shape.gain.setValueAtTime(0, from);
      shape.gain.linearRampToValueAtTime(volume, from + .003);
      shape.gain.setValueAtTime(volume, sustain);
      shape.gain.linearRampToValueAtTime(0, to);
      sources.add(source);
      source.onended = () => sources.delete(source);
      source.start(from, offset + passed * ratio);
      source.stop(to);
    }
  }
  queue();
  const timer = setInterval(queue, 160);
  return { stop(at) {
    clearInterval(timer);
    for (const s of sources) s.stop(at);
    sources.clear();
  } };
}
