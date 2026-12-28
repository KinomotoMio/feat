// Poses are functions of musical time. Pausing and scrubbing don't have to
// replay earlier frames or reconstruct a queue of animation timers.
const swingBeat = 60 / 192;
const limit = x => Math.max(0, Math.min(1, x));
function ease(x) {
  const t = limit(x);
  return t * t * (3 - 2 * t);
}
const blend = (a, b, t) => a + (b - a) * t;

function noteAt(notes, ms) {
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid][0] <= ms) lo = mid + 1;
    else hi = mid;
  }
  const n = Math.max(0, lo - 1);
  const [onset, duration, midi] = notes[n];
  const elapsed = ms - onset;
  // The hand starts moving before the sound. The fingers close on the beat.
  const next = notes[n + 1];
  const until = next ? next[0] - ms : Infinity;
  const prep = ease(1 - until / 74);
  return {
    midi, pitch: blend(midi, next?.[2] ?? midi, prep),
    age: elapsed / 1000,
    hit: elapsed < 0 ? 0 : Math.exp(-elapsed / 83),
    hold: elapsed < 0 ? 0 : 1 - ease((elapsed - duration + 24) / 100),
    // The larger gestures wind up ahead of a note and settle more slowly.
    lift: blend(1 - ease(elapsed / 160), 1, ease(1 - until / 120)),
  };
}

export function levelIndex(seconds) {
  return Math.min(399, Math.floor(seconds * 20));
}

export function trioFrame(seconds, mix, score, overture = false) {
  const beat = seconds / swingBeat;
  const section = Math.min(3, Math.floor(seconds / 5));
  const coda = ease((seconds - 18.53) / .52) * (1 - ease((seconds - 19.28) / .64));
  const step = Math.min(3, Math.floor((seconds + .2) / 5));
  const shift = ease((seconds - step * 5 + .2) / .4);
  const voices = score.notes.map((notes, i) => {
    const before = mix[Math.max(step - 1, 0)][i + 1];
    const after = mix[step][i + 1];
    const gain = mix[section][i + 1];
    const level = score.levels[i + 1][levelIndex(seconds)] * .01;
    const note = noteAt(notes, seconds * 1000);
    const lead = blend(+(before === 1), +(after === 1), shift);
    const ready = blend(+(before > 0), +(after > 0), shift);
    const accent = level * gain;
    return {
      age: note.age, gain, lead, ready, accent,
      lift: note.lift * (.24 * ready + .76 * lead),
      pitch: blend(notes[0][2], note.pitch, ready),
      midi: ready ? note.midi : notes[0][2],
      // The musicians hear the same pulse with different phrasing. A handoff
      // starts on the upbeat, but a horn never emits a note before its cue.
      drive: overture ? .66 : (.12 + .24 * ready + .64 * lead) * (1 - ease((seconds - 19.45) / .55)),
      strike: gain * note.hit, breath: gain * note.hold,
    };
  });
  return { beat, coda, voices };
}

// Two fixed lengths for the upper and lower limb. The bend is solved from
// the player's shoulder/hip to a contact point on the instrument or floor.
export function joint([ax, ay], [bx, by], upper, lower, direction) {
  const dx = bx - ax, dy = by - ay;
  const d = Math.max(.0001, Math.hypot(dx, dy));
  const u = Math.max(Math.abs(upper - lower) + .01, Math.min(d, upper + lower - .01));
  const along = (upper * upper - lower * lower + u * u) / (2 * u);
  const height = direction * Math.sqrt(Math.max(0, upper * upper - along * along));
  return [ax + (along * dx - height * dy) / d, ay + (along * dy + height * dx) / d];
}
