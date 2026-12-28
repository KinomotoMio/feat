// Explicit browser suite. npm test does not require downloaded browsers.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium, webkit } from "playwright";
import { pages, render } from "../scripts/build-site.mjs";

const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
let directory, url;
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "feat-site-"));
  const index = path.join(directory, "index.html");
  await fs.writeFile(index, render());
  url = pathToFileURL(index).href;
});
after(async () => { if (directory) await fs.rm(directory, { recursive: true, force: true }); });

// A moving playhead alone can't prove that anything reached the speakers.
// Meter the actual final output, without replacing the AudioContext or clock.
function mountMeter() {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    if (this instanceof AudioBufferSourceNode && Math.abs(this.buffer?.duration - 80) < .1) {
      (window.stems ??= []).push(dest.gain);
    }
    if (dest === this.context.destination) {
      const meter = this.context.createAnalyser();
      const samples = new Float32Array(meter.fftSize);
      connect.call(this, meter);
      window.peak = () => {
        meter.getFloatTimeDomainData(samples);
        return Math.max(...samples.map(Math.abs));
      };
    }
    return connect.call(this, dest, ...rest);
  };
}

async function open(t, browser, { query = "?view=orchestra", mobile = false, silent = false } = {}) {
  const errors = [];
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: mobile,
    reducedMotion: mobile ? "reduce" : "no-preference",
    offline: true,
  });
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (/^https?:/.test(request.url())) errors.push(request.url().slice(0, 130));
  });
  if (silent) await page.addInitScript(() => { window.AudioContext = window.webkitAudioContext = undefined; });
  else await page.addInitScript(mountMeter);
  await page.goto(url + query);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function audit(page) {
  await page.addScriptTag({ path: axe });
  const issues = await page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] },
    });
    return result.violations.map(v => [v.id, v.nodes.map(n => n.target)]);
  });
  assert.deepEqual(issues, []);
}

const current = page => page.locator("#record").evaluate(e => JSON.parse(e.textContent));
const sound = page => page.waitForFunction(() => window.peak?.() > .003 && window.featScore.position() !== null);

for (const engine of [chromium, webkit]) {
  test(engine.name() + " plays the landing page", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());

    await t.test("public demo works under /feat/ with on-demand audio and the main-only quickstart", async t => {
      const files = pages();
      const base = "https://pages.test/feat/";
      const page = await browser.newPage({ reducedMotion: "reduce" });
      t.after(() => page.close());
      page.setDefaultTimeout(8000);
      const requests = [], errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        const key = url.pathname.slice("/feat/".length) || "index.html";
        if (!url.href.startsWith(base) || !files.has(key)) {
          errors.push(url.href);
          return route.abort();
        }
        requests.push(key);
        const types = { html: "text/html", mp3: "audio/mpeg", mp4: "video/mp4", webp: "image/webp", woff2: "font/woff2" };
        return route.fulfill({ body: files.get(key), contentType: types[path.extname(key).slice(1)] });
      });
      await page.addInitScript(mountMeter);
      await page.goto(base + "?lang=zh");
      assert.match(await page.locator("#requirements").textContent(), /预览/);
      assert.match(await page.locator("#install").textContent(), /--single-branch --branch main/);
      assert.doesNotMatch(await page.locator("#install").textContent(), /build:core/);
      assert.ok(!requests.some(file => file.endsWith(".mp3")));
      assert.equal(await page.locator("#jam-play").isVisible(), true);
      await page.locator("#jam-play").click();
      await page.waitForFunction(() => window.peak?.() > .003);
      assert.equal(requests.filter(file => file.endsWith(".mp3")).length, 1);
      await page.locator("[data-mode=orchestra]").click();
      await page.waitForFunction(() => window.peak() < .001);
      await page.locator("#listen").click();
      await sound(page);
      await page.locator("[data-pick='1']").click();
      await sound(page);
      await page.locator("#locale").click();
      assert.match(await page.locator("#filename").textContent(), /Preview/);
      assert.equal(requests.filter(file => file.endsWith(".mp3")).length, 5);
      assert.deepEqual(errors, []);
    });

    await t.test("Bebop moves silently, follows the clock and holds a paused or scrubbed pose", async t => {
      const page = await open(t, browser, { query: "?view=bebop&lang=zh" });
      const art = page.locator("#jam-art canvas");
      await art.waitFor();
      const pose = () => art.evaluate(canvas => {
        const sample = document.createElement("canvas");
        sample.width = 60;
        sample.height = 48;
        const ctx = sample.getContext("2d");
        ctx.drawImage(canvas, 0, 0, 60, 48);
        return ctx.getImageData(0, 0, 60, 48).data.reduce((h, x) => (h * 31 + x) | 0, 0);
      });
      const seek = value => page.locator("#jam-seek").evaluate((e, value) => {
        e.value = value;
        e.dispatchEvent(new Event("input"));
        e.dispatchEvent(new Event("change"));
      }, value);
      const initial = await pose();
      await page.waitForTimeout(180);
      assert.notEqual(await pose(), initial);
      assert.equal(await page.evaluate(() => !!window.peak), false);
      assert.equal(await page.locator("#jam-seek").inputValue(), "0");

      await page.locator("#jam-art").click();
      await page.waitForFunction(() => window.peak?.() > .003 && +document.querySelector("#jam-seek").value >= .2);
      const live = await pose();
      await page.waitForFunction(() => +document.querySelector("#jam-seek").value >= .6);
      assert.notEqual(await pose(), live);
      await page.locator("#jam-play").click();
      const paused = await pose();
      await page.waitForTimeout(180);
      assert.equal(await pose(), paused);

      await seek(12);
      const phrase = await pose();
      assert.notEqual(phrase, paused);
      await seek(5.8);
      assert.notEqual(await pose(), phrase);
      await seek(12);
      assert.equal(await pose(), phrase);
      await page.locator("[data-from=gateway][data-to=db]").evaluate(e => e.click());
      await page.waitForFunction(() => document.querySelector("#jam-voice").textContent.includes("二重奏"));
      assert.notEqual(await pose(), phrase);

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.locator("#jam-art img").waitFor();
      assert.equal(await art.isVisible(), false);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await art.waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => document.querySelector("#jam-art canvas").width < 600);
      assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
    });

    await t.test("Bebop mixes only reachable participants and exports the rules on screen", async t => {
      const page = await open(t, browser, { query: "", mobile: true });
      const text = selector => page.locator(selector).textContent();
      const tap = selector => page.locator(selector).tap();
      await audit(page);
      assert.equal(await page.locator("#jam-art img").isVisible(), true);
      assert.equal(await page.locator("#jam-art canvas").isVisible(), false);
      assert.equal(await text("#participants"), "API → Gateway → DB");
      assert.equal(await text("#verdict"), "50 ms over");
      await tap("#jam-play");
      assert.match(await text("#jam-line"), /900 ms/);
      assert.ok(await page.locator("#jam-voice").isVisible());
      await page.waitForFunction(() => window.peak?.() > .003 && window.stems?.length === 4);
      await page.waitForFunction(() => window.stems[1].value > .9 && window.stems[2].value === 0);
      await tap("#jam-mute");
      await page.waitForFunction(() => window.peak() < .001);
      await tap("#jam-mute");
      await page.waitForFunction(() => window.peak() > .003);
      await tap("[data-from=api][data-to=db]");
      assert.equal(await text("#participants"), "API → DB + Gateway");
      await page.locator("#jam-seek").evaluate(el => {
        el.value = "6";
        el.dispatchEvent(new Event("input"));
        el.dispatchEvent(new Event("change"));
      });
      await page.waitForFunction(() => window.stems.length === 8 && window.stems[6].value > .9 && window.stems[7].value > .9);
      await tap("[data-from=api][data-to=gateway]");
      await page.waitForFunction(() => window.stems[6].value < .01 && window.stems[7].value > .9);
      assert.equal(await text("#verdict"), "Open question");
      assert.match(await text("#evidence"), /Gateway/);
      assert.match(await text("#jam-script"), /api: \["db"\]/);
      await tap("#lab-play");
      await page.waitForFunction(() => window.peak() < .001);
      await tap("[data-from=db]:not([data-to])");
      assert.equal(await text("#participants"), "DB");
      await tap("#restore");
      await page.locator("#reserve").press("Home");
      assert.equal(await text("#verdict"), "100 ms to spare");
      assert.match(await text("#jam-script"), /reserve = 700;/);
      const saving = page.waitForEvent("download");
      await tap("#save-script");
      const file = await saving;
      assert.equal(file.suggestedFilename(), "bebop.mjs");
      assert.equal(await fs.readFile(await file.path(), "utf8"), (await text("#jam-script")) + "\n");
      await tap("#locale");
      assert.equal(await text("#verdict"), "剩余 100 ms");
      for (const width of [320, 390, 768, 1024, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
      }
      await tap(".jam-code a.start-link");
      assert.ok(await page.locator("#replay").isVisible());
      await tap("[data-mode=bebop]");
      assert.equal(await text("#verdict"), "剩余 100 ms");
    });

    await t.test("Bebop falls back to the interactive script without audio", async t => {
      const page = await open(t, browser, { silent: true, query: "?view=bebop" });
      await page.locator("#jam-play").click();
      await page.locator("#jam-error").waitFor();
      await page.locator("[data-from=api][data-to=gateway]").click();
      assert.equal(await page.locator("#verdict").textContent(), "Open question");
    });

    await t.test("audible first click, both mixes, seeking, mute, flip, end and restart", async t => {
      const page = await open(t, browser);
      const click = selector => page.locator(selector).click();
      await audit(page);
      assert.equal(await page.evaluate(() => window.featScore.position()), null);
      await click("#listen");
      await sound(page);
      await page.waitForFunction(() => window.featScore.position() > .2);
      const time = await page.evaluate(() => window.featScore.position());
      await click("[data-mode=tape]");
      await page.waitForFunction(time => window.featScore.position() > time + .35, time);
      await sound(page);
      assert.equal(await page.locator("#concert").evaluate(e => e.paused), true);
      await click(".deck .mute");
      await page.waitForFunction(() => window.peak() < .00001);
      await click(".deck .mute");
      await sound(page);

      const box = await page.locator("#seek").boundingBox();
      await page.mouse.move(box.x + box.width * .08, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * .68, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      await sound(page);
      assert.equal((await current(page)).seq, 10);
      await click("[data-mode=orchestra]");
      await click("#listen");
      assert.equal(await page.evaluate(() => window.featScore.position()), null);
      await click("#moment");
      await sound(page);
      await page.waitForFunction(() => document.querySelector("#voice").textContent.includes("@host"));
      assert.equal((await current(page)).topic, "canary_alert");
      await click("[data-pick='1']");
      await sound(page);
      assert.equal((await current(page)).actor, "alto");
      await click(".speed");
      assert.equal(await page.locator(".speed").textContent(), "2×");
      await page.locator(".list button").last().click();
      await click(".transport .toggle");
      await sound(page);
      await page.waitForFunction(() => document.documentElement.dataset.playing === "false");
      assert.equal(await page.locator("#seek").inputValue(), "15");
      assert.equal((await current(page)).body.total, 5);
      await click(".transport .toggle");
      await sound(page);
      assert.equal((await current(page)).seq, 1);
    });

    await t.test("the tape and stage trade places without a blank frame, even on side B", async t => {
      const page = await open(t, browser, { query: "?view=tape&side=b" });
      const scenes = await page.evaluate(async () => {
        const band = document.querySelector(".band");
        const tape = document.querySelector(".face.side-b");
        const state = () => [band, tape].map(n => {
          const style = getComputedStyle(n);
          return style.visibility === "visible" && Number(style.opacity) > 0;
        });
        const frames = [state()];
        for (const view of ["orchestra", "tape"]) {
          document.querySelector("[data-mode=" + view + "]").click();
          frames.push(state());
          for (const a of document.getAnimations()) {
            if (a instanceof CSSTransition) a.finish();
          }
          await new Promise(requestAnimationFrame);
          frames.push(state());
        }
        return frames;
      });
      assert.deepEqual(scenes[0], [false, true]);
      assert.deepEqual(scenes[2], [true, false]);
      assert.deepEqual(scenes[4], [false, true]);
      assert.ok(scenes.every(s => s.some(Boolean)));
    });

    await t.test("small-screen score, references, localization, JSON and script", async t => {
      const page = await open(t, browser, { query: "?lang=zh&post=12", mobile: true });
      await audit(page);
      assert.equal((await current(page)).expect, 10);
      assert.match(await page.locator("#line").textContent(), /F1 → F3 → F2/);
      await page.locator(".refs button").last().tap();
      assert.equal((await current(page)).seq, 11);
      await page.locator("#seek").press("ArrowLeft");
      assert.equal((await current(page)).seq, 10);
      await page.locator("#listen").tap();
      await sound(page);
      assert.equal(await page.locator("#concert").evaluate(e => e.paused), true);
      await page.locator("#listen").tap();
      await page.locator("#locale").tap();
      assert.equal(await page.locator("html").getAttribute("lang"), "en");
      await page.locator("[data-mode=tape]").tap();
      await page.locator("#flip").tap();
      assert.equal(await page.locator(".list button").count(), 6);
      const pending = page.waitForEvent("download");
      await page.locator("#export").tap();
      const download = await pending;
      assert.deepEqual(JSON.parse(await fs.readFile(await download.path(), "utf8")),
        JSON.parse(await fs.readFile(new URL("../examples/traces/studio.json", import.meta.url), "utf8")));
      await page.locator("#recipe").tap();
      assert.equal(await page.locator("#source").textContent(),
        (await fs.readFile(new URL("../examples/studio.mjs", import.meta.url), "utf8")).trim());
      for (const width of [320, 390, 675, 676, 820, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 850 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
      }
    });

    await t.test("personal audio, changing arrangements, rates, seek, partial traces and malformed imports", async t => {
      const page = await open(t, browser, { query: "?lang=zh&view=orchestra", mobile: true });
      const events = JSON.parse(await fs.readFile(new URL("../examples/traces/review.json", import.meta.url), "utf8"));
      const load = text => page.locator("#file").setInputFiles({
        name: "my-take.jsonl", mimeType: "application/x-ndjson", buffer: Buffer.from(text),
      });
      assert.equal(await page.locator("[data-pick='2']").isVisible(), false);
      await load(events.map(e => JSON.stringify(e)).join("\n"));
      await page.locator("html[data-side=c]").waitFor();
      await audit(page);
      assert.equal(await page.locator(".lane").count(), 2);
      assert.equal(await page.locator(".measures path").count(), 2);
      assert.equal(await page.locator("#seek").getAttribute("max"), "10");
      await page.locator("#moment").tap();
      await page.waitForFunction(() => window.featScore.position() > 5.38);
      await sound(page);
      assert.equal((await current(page)).seq, 3);
      await page.locator(".speed").tap();
      await page.waitForFunction(() => window.featScore.position() > 5.7);
      await sound(page);
      await page.locator("#arrange").tap();
      await sound(page);
      await page.locator(".transport .mute").tap();
      await page.waitForFunction(() => window.peak() < .00001);
      await page.locator(".transport .mute").tap();
      await sound(page);
      await page.locator(".list button").first().tap();
      await page.waitForFunction(() => window.peak() < .00001);
      assert.equal((await current(page)).seq, 1);
      await page.locator("#listen").tap();
      await page.waitForFunction(() => window.featScore.position() > .42);
      await sound(page);
      for (const i of [1, 0, 2]) {
        await page.locator("[data-pick='" + i + "']").tap();
        await page.waitForFunction(() => window.featScore.position() > .61);
        await sound(page);
      }
      await page.locator("#listen").tap();
      await page.locator("[data-mode=orchestra]").tap();
      const tag = "</script><img src=x onerror=window.bad=true>";
      const part = [
        { ...events[0], actor: "mix", body: null, seq: 1200 },
        { ...events[1], actor: "__proto__", topic: tag, seq: 1710, refs: [16, 1200], body: tag },
      ];
      await load(JSON.stringify(part));
      await page.waitForFunction(() => document.querySelector("#seek").max === "5");
      await page.locator(".list button").last().tap();
      assert.equal(await page.locator(".refs button").first().isDisabled(), true);
      assert.equal(await page.locator(".summary").textContent(), tag);
      assert.equal(await page.evaluate(() => window.bad), undefined);
      await page.locator(".refs button").last().tap();
      assert.deepEqual(await current(page), part[0]);
      await load("[]");
      await page.locator("#file-status").filter({ hasText: "512" }).waitFor();
      assert.deepEqual(await current(page), part[0]);
      await page.locator("#listen").tap();
      await page.waitForFunction(() => window.featScore.position() > .4);
      await sound(page);
    });

    await t.test("large embedded excerpts highlight direct paths and keep the last speaker in frame", async t => {
      const page = await open(t, browser, { mobile: true });
      const events = Array.from({ length: 512 }, (_, i) => ({
        seq: i + 1400, at: i * 2345, epoch: 1, actor: "voice-" + (i % 32),
        topic: "x".repeat(120), body: { text: "a".repeat(1024) },
        refs: Array.from({ length: Math.min(i, 32) }, (_, j) => 1399 + i - j),
      }));
      const file = path.join(directory, engine.name() + ".html");
      await fs.writeFile(file, render({ name: "</script><img src=x onerror=window.bad=true>", events }));
      await page.setViewportSize({ width: 320, height: 700 });
      await page.goto(pathToFileURL(file).href + "?post=1911");
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.locator("html").getAttribute("data-side"), "c");
      assert.equal((await current(page)).seq, 1911);
      assert.equal(await page.evaluate(() => window.bad), undefined);
      assert.equal(await page.locator(".measures path").count(), 32);
      assert.deepEqual(await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const frame = rect(".list");
        const cell = rect(".list button[aria-current=true]");
        return [cell.left >= frame.left, cell.right <= frame.right, cell.top >= frame.top, cell.bottom <= frame.bottom];
      }), [true, true, true, true]);
      await page.locator(".refs button").first().focus();
      assert.equal(await page.locator(".measures path").count(), 1);
      await page.locator(".refs button").first().press("Enter");
      assert.equal((await current(page)).seq, 1910);
      assert.equal(await page.locator(".measures path").count(), 33);
      assert.equal(await page.locator(".time").textContent(), "21:15 / 21:20");
    });

    await t.test("audio unavailable is visible and doesn't stall the replay", async t => {
      const page = await open(t, browser, { silent: true, query: "?view=tape&side=b" });
      await page.locator("#listen").click();
      await page.locator("#notice").waitFor({ state: "visible" });
      await page.waitForFunction(() => Number(document.querySelector("#seek").value) > .15);
      await page.locator("#listen").click();
      assert.equal(await page.locator("html").getAttribute("data-playing"), "false");
    });
  });
}
