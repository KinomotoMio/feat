import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { loadMusicRenderer } from "../site/renderer.mjs";
import { Player, styles } from "../lib/music/player.mjs";
import { reviewDuration, reviewTimeline } from "../site/review-timeline.mjs";

const audio = name => fs.readFileSync(new URL("../site/assets/audio/" + name, import.meta.url));

test("the browser instrument uses local samples and changes the next phrase when a reviewer joins", async () => {
  const bytes = audio("renderer.wasm");
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  assert.doesNotMatch(bytes.toString("latin1"), /\/(?:Users|home|private\/tmp)\//);
  const synth = await loadMusicRenderer(bytes, audio("palette.mp3"), audio("bebop.mp3"));
  const tempos = { lofi: 78, orchestra: 96, bebop: 192 };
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
  assert.equal(player.state.status, "waiting");
  const began = Date.now() - reviewDuration * 1000;
  for (let tick = 0; tick <= reviewDuration; tick++) {
    reviewTimeline(player, tick - 1, tick, began);
    await Promise.resolve();
    if (tick === 11) {
      assert.deepEqual(player.state.jobs.map(j => [j.name, j.agent, j.calls]),
        [["rollback", "claude", 2], ["compatibility", "codex", 0]]);
    }
    if (tick === 14) assert.deepEqual(player.state.jobs.map(j => j.agent), ["claude"]);
    assert.equal(player.state.status, tick === reviewDuration ? "waiting" : "playing");
  }
  assert.deepEqual(events.filter((x, i) => x !== events[i - 1]), [0, 1, 2, 1, 0]);
});
