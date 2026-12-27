import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { render } from "../scripts/build-site.mjs";

const read = name => fs.readFileSync(new URL("../examples/" + name, import.meta.url), "utf8");

test("the offline replay bundles the real journals, runnable scripts, artwork and font notices", () => {
  const html = render();
  assert.ok(!/<script[^>]+\bsrc=|src="assets\/|url\(assets\/|<!-- sessions -->/.test(html));
  assert.equal(html.match(/data:image\/webp;base64,/g)?.length, 3);
  assert.equal(html.match(/data:font\/woff2;base64,/g)?.length, 3);
  assert.ok(html.includes("SIL OPEN FONT LICENSE"));
  const data = JSON.parse(html.match(/<script type="application\/json" id="sessions">(.*?)<\/script>/s)[1]);
  assert.equal(data.hello, read("hello.mjs").trim());
  for (const [index, id] of ["triage", "studio"].entries()) {
    const { events, recipe } = data.sessions[index];
    assert.deepEqual(events, JSON.parse(read("traces/" + id + ".json")));
    assert.equal(recipe, read(id + ".mjs").trim());
    assert.equal(events.length, [14, 6][index]);
    for (const [i, event] of events.entries()) {
      assert.equal(event.seq, i + 1);
      assert.ok(event.refs.every(ref => ref > 0 && ref < event.seq));
    }
  }
});
