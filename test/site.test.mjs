import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { parseTrace, validateTrace } from "../site/trace.mjs";
import { arrange } from "../site/arrange.mjs";
import { joint, trioFrame } from "../site/ensemble.mjs";
import { pages, render } from "../scripts/build-site.mjs";
import { snapTarget } from "../site/snap.mjs";

const read = name => fs.readFileSync(new URL("../examples/" + name, import.meta.url), "utf8");

test("screen alignment follows a half swipe, permits nudges and never catches a long section", () => {
  const target = (from, top) => snapTarget([0, 900, 1800, 2700, 4050, 4950], 900, from, top);
  assert.equal(target(0, 450), 900);
  assert.equal(target(900, 450), 0);
  assert.equal(target(0, 65), undefined);
  assert.equal(target(900, 835), undefined);
  assert.equal(target(0, 1010), 900);
  assert.equal(target(1800, 790), 900);
  assert.equal(target(0, 1680), 1800);
  assert.equal(target(1800, 2340), undefined);
  assert.equal(target(2700, 3600), undefined);
  assert.equal(target(4050, 3600), undefined);
  assert.equal(target(0, 0), undefined);
});

test("the tab and the menu preview share the macOS template artwork", () => {
  const mark = fs.readFileSync(new URL("../assets/feat.svg", import.meta.url), "utf8").trim();
  for (const html of [render(), pages().get("index.html")]) {
    const favicon = html.match(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/)[1];
    assert.ok(decodeURIComponent(favicon).includes(mark));
    const button = html.match(/<button [^>]*id="menubar-icon"[^>]*>(.*?)<\/button>/s)[1];
    assert.ok(button.replace(' aria-hidden="true"', "").includes(mark));
  }
});

test("the offline replay bundles the real journals, runnable scripts, artwork and font notices", () => {
  const html = render();
  assert.ok(!/<script[^>]+\bsrc=|src="assets\/|url\(assets\/|<!-- sessions -->/.test(html));
  assert.equal(html.match(/data:image\/webp;base64,/g)?.length, 8);
  assert.equal(html.match(/data:video\/mp4;base64,/g)?.length, 1);
  assert.equal(html.match(/data:audio\/mpeg;base64,/g)?.length, 6);
  assert.equal(html.match(/data:application\/wasm;base64,/g)?.length, 1);
  const audio = JSON.parse(html.match(/<script type="application\/json" id="score-audio">(.*?)<\/script>/s)[1]);
  assert.equal(html.match(/data:font\/woff2;base64,/g)?.length, 3);
  assert.ok(html.includes("SIL OPEN FONT LICENSE"));
  assert.ok(html.includes("https://crates.io/api/v1/crates/symphonia-bundle-mp3/"));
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

test("the Pages build publishes only demo data and hashed, subpath-safe assets", () => {
  const files = pages();
  const html = files.get("index.html");
  assert.ok(files.has(".nojekyll"));
  assert.ok(files.has("LICENSE"));
  assert.doesNotMatch(html, /data:(?:video|audio|font|image\/webp)|\/Users\/|\/private\/tmp\/|\.feat\//);
  const data = JSON.parse(html.match(/<script type="application\/json" id="sessions">(.*?)<\/script>/s)[1]);
  assert.deepEqual(data.sessions.map(s => s.events), ["triage", "studio"].map(id => JSON.parse(read("traces/" + id + ".json"))));
  assert.equal(data.preview, true);
  const assets = [...files.keys()].filter(key => !["index.html", ".nojekyll", "LICENSE"].includes(key));
  assert.equal(assets.length, 19);
  for (const filename of assets) {
    assert.match(filename, /^assets\/(?:fonts\/|audio\/)?[\w-]+\.[a-f0-9]{12}\.(?:woff2|mp3|mp4|webp|wasm)$/);
    assert.ok(html.includes(filename), filename);
    assert.ok(files.get(filename).length > 0);
  }
});

const entry = { seq: 12, at: 12345, epoch: 1, topic: "session", actor: "mix", body: null, refs: [4] };
const next = { ...entry, seq: 21, expect: 12, actor: "__proto__", refs: [12] };
const samples = JSON.parse(fs.readFileSync(new URL("../site/assets/audio/palette.json", import.meta.url)));

test("an exported journal is data even when it contains markup and build placeholders", () => {
  const payload = "</script><script>window.bad=true</script><!-- audio -->$&";
  const events = [{ ...entry, topic: payload, body: { x: payload } }, next];
  const html = render({ name: payload, events });
  assert.ok(!html.includes(payload));
  const saved = JSON.parse(html.match(/<script type="application\/json" id="sessions">(.*?)<\/script>/s)[1]);
  assert.deepEqual(saved.sessions[2], { name: payload, events });
  assert.deepEqual(parseTrace(JSON.stringify(saved.sessions[2])), events);
  assert.deepEqual(parseTrace(events.map(e => JSON.stringify(e)).join("\r\n") + "\n"), events);
  assert.deepEqual(parseTrace(JSON.stringify(entry)), [entry]);
  assert.deepEqual(parseTrace(JSON.stringify(events)), events);
});

test("untrusted recordings validate ordering, shape, references, names and limits", () => {
  assert.throws(() => parseTrace(""), /No journal/);
  assert.throws(() => parseTrace("not a trace"));
  assert.throws(() => validateTrace([next, entry]));
  assert.throws(() => validateTrace([entry, entry]));
  for (const change of [
    { seq: -1 }, { epoch: 0 }, { seq: 1.5 }, { at: -1 }, { id: null }, { topic: "x\n" },
    { expect: -1 }, { expect: 21 }, { actor: "星".repeat(43) }, { actor: "" },
    { refs: null }, { refs: [12, 12] }, { refs: [15] }, { refs: [21] },
    { refs: [0] }, { body: undefined }, { body: "星".repeat(5600) },
  ]) assert.throws(() => validateTrace([entry, { ...next, ...change }]));
  const many = Array.from({ length: 513 }, (_, n) => ({ ...entry, seq: n+12 }));
  assert.throws(() => validateTrace(many), /512/);
  assert.throws(() => validateTrace(many.slice(0,33).map(e => ({ ...e, actor: String(e.seq) }))), /32/);
});

test("a citation voices the source on the next beat and preserves an independent tape", () => {
  const piece = arrange([entry, next], samples);
  assert.equal(piece.duration, 5);
  assert.deepEqual([...piece.cast.keys()], ["mix", "__proto__"]);
  const phrases = key => piece[key].notes.filter(n => n.actor && n.at >= 2.5);
  assert.deepEqual(phrases("orchestra").map(n => n.actor), ["__proto__", "mix", "__proto__", "__proto__"]);
  assert.equal(phrases("orchestra")[1].at, 3.125);
  assert.ok(phrases("tape").every(n => n.actor === "__proto__"));
  for (const part of [piece.tape, piece.orchestra]) {
    assert.equal(part.mix.length, 150);
    assert.ok(part.mix.some(n => n > 20));
    for (const n of part.notes) {
      assert.ok(n.at >= 0 && n.at + n.span <= 5.0001);
      assert.ok(n.span * n.ratio <= 1.961);
      assert.ok(samples[n.inst].levels.length === 60);
      assert.ok([...part.meters.values()].every(m => m.every(Number.isFinite)));
    }
  }
});

const bebop = JSON.parse(fs.readFileSync(new URL("../site/assets/audio/bebop.json", import.meta.url)));
const mix = [[1, 1, 0, 0], [1, .32, 1, 0], [1, .32, .8, 1], [1, 1, 1, 1]];

test("Bebop gestures follow the swung take and anticipate each handoff without playing early", () => {
  assert.equal(bebop.levels.length, 4);
  assert.ok(bebop.levels.every(row => row.length === 400 && row.every(n => n >= 0 && n <= 100)));
  assert.equal(bebop.notes.length, 3);
  const tutti = Array(4).fill([1, 1, 1, 1]);
  for (const [i, part] of bebop.notes.entries()) {
    let previous = -1;
    for (const [ms, duration, key] of part) {
      assert.ok(ms > previous && ms + duration <= 20000);
      assert.ok(duration > 0 && key > 0 && key < 128);
      const voice = trioFrame((ms + .1) / 1000, tutti, bebop).voices[i];
      assert.equal(voice.midi, key);
      assert.ok(voice.strike > .99);
      assert.equal(voice.breath, 1);
      previous = ms;
    }
    assert.ok(previous > 19000);
  }
  const pickup = trioFrame(9.96, mix, bebop).voices[2];
  assert.ok(pickup.ready > 0 && pickup.ready < 1);
  assert.equal(pickup.strike + pickup.breath + pickup.accent, 0);
  for (const [section, row] of mix.entries()) {
    const frame = trioFrame(section * 5 + .5, mix, bebop);
    assert.deepEqual(frame.voices.map(v => v.gain), row.slice(1));
    assert.deepEqual(frame.voices.map(v => v.lead), row.slice(1).map(gain => +(gain === 1)));
  }
  const solo = Array(4).fill([1, 0, 0, 1]);
  for (const time of [0, 4.99, 5, 10, 15, 19.1, 20]) {
    const frame = trioFrame(time, solo, bebop);
    for (const voice of frame.voices.slice(0, 2)) {
      assert.equal(voice.lead + voice.ready + voice.accent + voice.lift + voice.breath + voice.strike, 0);
    }
  }
});

test("articulated limbs keep their lengths and stay finite at the limits of their reach", () => {
  for (const side of [-1, 1]) {
    const [x, y] = joint([0, 0], [100, 0], 70, 60, side);
    assert.equal(Math.sign(y), side);
    assert.ok(Math.abs(Math.hypot(x, y) - 70) < 1e-6);
    assert.ok(Math.abs(Math.hypot(x - 100, y) - 60) < 1e-6);
    for (const reach of [0, .001, 10, 130, 180]) {
      assert.ok(joint([0, 0], [reach, 0], 70, 60, side).every(Number.isFinite));
    }
  }
});
