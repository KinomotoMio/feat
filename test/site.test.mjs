import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { render } from "../scripts/build-site.mjs";

const read = name => fs.readFileSync(new URL("../examples/" + name, import.meta.url), "utf8");

test("the offline replay bundles the real journals, runnable scripts, artwork and font notices", () => {
  const html = render();
  assert.ok(!/<script[^>]+\bsrc=|src="assets\/|url\(assets\/|<!-- sessions -->/.test(html));
  assert.equal(html.match(/data:image\/webp;base64,/g)?.length, 4);
  assert.equal(html.match(/data:video\/mp4;base64,/g)?.length, 1);
  assert.equal(html.match(/data:audio\/mpeg;base64,/g)?.length, 4);
  const audio = JSON.parse(html.match(/<script type="application\/json" id="score-audio">(.*?)<\/script>/s)[1]);
  assert.equal(html.match(/data:font\/woff2;base64,/g)?.length, 3);
  assert.ok(html.includes("SIL OPEN FONT LICENSE"));
  const data = JSON.parse(html.match(/<script type="application\/json" id="sessions">(.*?)<\/script>/s)[1]);
  assert.equal(data.hello, read("hello.mjs").trim());
  for (const [index, id] of ["triage", "studio"].entries()) {
    const { events, recipe } = data.sessions[index];
    assert.deepEqual(events, JSON.parse(read("traces/" + id + ".json")));
    assert.equal(recipe, read(id + ".mjs").trim());
    assert.equal(events.length, [14, 6][index]);
    const actors = new Set(events.map(e => e.actor.replace(/^@/, "")));
    for (const arrangement of ["tape", "orchestra"]) {
      const name = (index ? "b-" : "a-") + arrangement;
      assert.match(audio[name], /^data:audio\/mpeg;base64,/);
      assert.deepEqual(new Set(Object.keys(audio.levels[name])), new Set([...actors, "mix"]));
      for (const levels of Object.values(audio.levels[name])) {
        assert.equal(levels.length, events.length * 2.5 * 30);
        assert.ok(levels.every(n => Number.isInteger(n) && n >= 0 && n <= 100));
        assert.ok(levels.some(n => n > 0));
      }
    }
    for (const [i, event] of events.entries()) {
      assert.equal(event.seq, i + 1);
      assert.ok(event.refs.every(ref => ref > 0 && ref < event.seq));
    }
  }
});
