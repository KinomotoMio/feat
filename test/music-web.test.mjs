import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { loadMusicRenderer } from "../site/renderer.mjs";
import { Player, styles } from "../lib/music/player.mjs";
import { reviewDuration, reviewTimeline } from "../site/review-timeline.mjs";

const audio = name => fs.readFileSync(new URL("../site/assets/audio/" + name, import.meta.url));
const tempos = { lofi: 78, orchestra: 96, bebop: 192 };

test("the browser instrument uses local samples and changes the next phrase when a reviewer joins", async () => {
  const bytes = audio("renderer.wasm");
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  assert.doesNotMatch(bytes.toString("latin1"), /\/(?:Users|home|private\/tmp)\//);
  const synth = await loadMusicRenderer(bytes, audio("palette.mp3"), audio("bebop.mp3"));
  assert.equal(synth.rate / synth.frames, 15);
  for (const [id, name] of styles.entries()) {
    const bpm = tempos[name];
    const bar = 15 * 4 * 60 / bpm;
    const total = Math.ceil(3 * bar);
    const solo = [];
    let peak = 0, energy = 0, changed = 0;
    synth.start(id);
    for (let i = 0; i < total; i++) {
      const { left, right, meter } = synth.render(id, 1, 1, true);
      assert.equal(meter.bpm, bpm);
      assert.ok(Math.abs(meter.positionMs - 1000 * i / 15) < .1);
      assert.equal(meter.bands.length, 16);
      energy = Math.max(energy, ...meter.bands);
      for (const channel of [left, right]) {
        assert.equal(channel.length, synth.frames);
        for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
      }
      solo.push(left.slice());
    }
    assert.ok(peak > .01 && peak <= 1 && energy > 0, name);
    synth.start(id);
    for (let i = 0; i < total; i++) {
      const jobs = i > 1 ? 2 : 1;
      const { left, meter } = synth.render(id, jobs, jobs, false);
      assert.equal(meter, null);
      if (i < Math.floor(bar)) assert.deepEqual(left, solo[i], name + " holds the first bar");
      else if (left.some((v, j) => v !== solo[i][j])) changed++;
    }
    assert.ok(changed > 0, name + " responds to the second agent");
  }
});

test("follow keeps time and returns to the same backing after the last exit", async () => {
  const synth = await loadMusicRenderer(audio("renderer.wasm"), audio("palette.mp3"), audio("bebop.mp3"));
  for (const [id, name] of styles.entries()) {
    const bar = (synth.rate / synth.frames) * 240 / tempos[name];
    const backing = [];
    synth.start(id);
    for (let i = 0; i < 5 * bar; i++) backing.push(synth.render(id, 0, 0, false).left.slice());

    // Enter and leave halfway through bars. Compare with uninterrupted idle
    // playback at the same sample positions, allowing time for notes to decay.
    let solo = 0, duet = 0, tail = 0;
    const peaks = [0, 0, 0, 0, 0];
    synth.start(id);
    for (const [i, reference] of backing.entries()) {
      const at = i / bar;
      const active = at < .5 ? 0 : at < 1.5 ? 1 : at < 2.5 ? 2 : 0;
      const { left, meter } = synth.render(id, active, at >= 1.5 ? 2 : active, true);
      assert.ok(Math.abs(meter.positionMs - 1000 * i / 15) < .1);
      if (i < Math.floor(bar)) assert.deepEqual(left, reference);
      const k = Math.floor(at);
      for (let j = 0; j < left.length; j++) {
        peaks[k] = Math.max(peaks[k], Math.abs(left[j]));
        const difference = Math.abs(left[j] - reference[j]);
        if (k === 1) solo = Math.max(solo, difference);
        if (k === 2) duet = Math.max(duet, difference);
        if (at >= 4.5) tail = Math.max(tail, difference);
      }
    }
    assert.ok(peaks.every(p => p > .01), name + " audible in every bar");
    assert.ok(solo > .01 && duet > .01, name + " adds voices during work");
    assert.ok(tail < .001, name + " returns to accompaniment, residual " + tail);

    // A short turn may only leave its activity counter at the next downbeat.
    synth.start(id);
    let reply = 0;
    for (const [i, reference] of backing.entries()) {
      const { left } = synth.render(id, 0, i > bar / 2 ? 1 : 0, false);
      if (i < Math.floor(bar)) assert.deepEqual(left, reference);
      if (i > bar && i < 2 * bar && left.some((v, j) => Math.abs(v - reference[j]) > .01)) reply++;
      if (i > 4 * bar) assert.ok(left.every((v, j) => Math.abs(v - reference[j]) < .001));
    }
    assert.ok(reply > 0, name + " responds to a turn shorter than one bar");
  }
});

test("the sample review advances from one to two participants and releases both jobs", async t => {
  const events = [];
  const player = new Player({}, {
    check() {}, onState(s) { events.push(s.active); },
    output({ ready }) {
      queueMicrotask(ready);
      return { configure() {}, close() {} };
    },
  });
  t.after(() => player.close());
  player.apply({ v: 1, id: 0, op: "follow" });
  assert.equal(player.state.status, "starting");
  const began = Date.now() - reviewDuration * 1000;
  for (let tick = 0; tick <= reviewDuration; tick++) {
    reviewTimeline(player, tick - 1, tick, began);
    await Promise.resolve();
    if (tick === 11) {
      assert.deepEqual(player.state.jobs.map(j => [j.name, j.agent, j.calls]),
        [["rollback", "claude", 2], ["compatibility", "codex", 0]]);
    }
    if (tick === 14) assert.deepEqual(player.state.jobs.map(j => j.agent), ["claude"]);
    assert.equal(player.state.status, "playing");
  }
  assert.deepEqual(events.filter((x, i) => x !== events[i - 1]), [0, 1, 2, 1, 0]);
});
