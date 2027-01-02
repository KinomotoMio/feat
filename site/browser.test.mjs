// Explicit browser suite. npm test does not require downloaded browsers.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium, webkit } from "playwright";
import { reviewSession } from "./review.mjs";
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
  const disconnect = AudioNode.prototype.disconnect;
  const outputs = new Map();
  AudioNode.prototype.disconnect = function (...args) {
    if (!args.length || args[0] === this.context.destination) outputs.delete(this);
    return disconnect.apply(this, args);
  };
  AudioNode.prototype.connect = function (dest, ...rest) {
    if (this instanceof AudioBufferSourceNode && Math.abs(this.buffer?.duration - 80) < .1) {
      (window.stems ??= []).push(dest.gain);
    }
    if (dest === this.context.destination) {
      const meter = this.context.createAnalyser();
      const samples = new Float32Array(meter.fftSize);
      connect.call(this, meter);
      outputs.set(this, () => {
        meter.getFloatTimeDomainData(samples);
        return Math.max(...samples.map(Math.abs));
      });
      window.peaks = () => [...outputs.values()].map(read => read());
      window.peak = () => Math.max(0, ...window.peaks());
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
        const types = { html: "text/html", mp3: "audio/mpeg", mp4: "video/mp4", webp: "image/webp", woff2: "font/woff2", wasm: "application/wasm" };
        return route.fulfill({ body: files.get(key), contentType: types[path.extname(key).slice(1)] });
      });
      await page.addInitScript(mountMeter);
      await page.goto(base + "?lang=zh");
      assert.match(await page.locator("#requirements").textContent(), /Rust/);
      assert.match(await page.locator("#install").textContent(), /--single-branch --branch main/);
      assert.match(await page.locator("#install").textContent(), /build:core/);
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
      assert.doesNotMatch(await page.locator("#filename").textContent(), /Preview/);
      assert.equal(requests.filter(file => file.endsWith(".mp3")).length, 5);
      assert.ok(!requests.some(file => file.endsWith(".wasm")));
      await page.locator("#try-menu").click();
      await page.waitForFunction(() => window.peaks()[0] < .001 && window.peaks()[1] > .003);
      assert.equal(requests.filter(file => file.endsWith(".wasm")).length, 1);
      assert.match(await page.locator("#menu").getAttribute("data-status"), /playing/);
      assert.equal(await page.locator("#popover").evaluate(e => e.style.getPropertyValue("--spin")), "");
      await page.locator("#try-menu").click();
      assert.equal(await page.locator("#job-items").textContent(), "");
      await page.waitForFunction(() => window.peak() > .003);
      await page.locator("#music-stop").click();
      await page.waitForFunction(() => window.peak() < .001);
      assert.deepEqual(errors, []);
    });

    await t.test("screens fit the viewport, with room for stacked controls on phones", async t => {
      const page = await open(t, browser, { query: "?view=bebop&lang=zh" });
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const [width, height] of [[1280, 640], [1440, 900], [1920, 1080], [768, 1024], [390, 844], [844, 390]]) {
        await page.setViewportSize({ width, height });
        const screens = await page.evaluate(() => {
          const bounds = q => document.querySelector(q).getBoundingClientRect();
          const top = q => bounds(q).top;
          return [top(".paper") + scrollY, top("#code") - top(".paper"), bounds("#code").height,
            bounds("#menu").height, bounds("footer").bottom - top("#start")];
        });
        const stacked = width < 740 || height < 600;
        for (const [i, size] of screens.entries()) {
          assert.ok(size >= height - 1 && ((stacked && i > 0) || size <= height + 1),
            width + "x" + height + " screen " + (i + 1) + " measured " + size);
        }
        if (width === 390) {
          assert.ok(screens[1] > height && screens[2] > height);
          assert.ok(Math.abs(screens[3] - height) <= 1);
        }
      }
      await page.setViewportSize({ width: 1280, height: 720 });
      const positions = await page.evaluate(() => {
        const top = () => document.querySelector(".votes").getBoundingClientRect().top + scrollY;
        const initial = top();
        document.querySelector("#invite").click();
        return [initial, top()];
      });
      assert.ok(Math.abs(positions[0] - positions[1]) < 1);
      await page.locator("[data-mode=orchestra]").click();
      for (const height of [640, 900]) {
        await page.setViewportSize({ width: 1280, height });
        const aligned = await page.evaluate(() => {
          const center = e => e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2;
          const lanes = [...document.querySelectorAll(".lane")];
          const notes = [...document.querySelectorAll(".measures button")];
          return notes.length > 0 && notes.every(n => Math.abs(center(n) - center(lanes[n.dataset.part])) < 1);
        });
        assert.ok(aligned);
      }
    });

    await t.test("deep links land directly and entrances follow the scroll in both directions", async t => {
      const page = await open(t, browser, { query: "?lang=zh#menu" });
      await page.waitForSelector("html:not([data-loading])");
      assert.ok(Math.abs((await page.locator("#menu").boundingBox()).y) < 1);
      const seek = fraction => page.evaluate(f => {
        const title = document.querySelector("#review-title");
        scrollTo({ top: title.offsetTop - innerHeight * (1 - f), behavior: "instant" });
      }, fraction);
      const moving = () => getComputedStyle(document.querySelector("#review-title")).translate !== "none";
      await seek(.06);
      await page.waitForFunction(moving);
      await seek(.45);
      await page.waitForFunction(() => getComputedStyle(document.querySelector("#review-title")).translate === "none");
      await seek(.06);
      await page.waitForFunction(moving);
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await page.evaluate(moving), false);
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), "auto");
    });

    await t.test("wheel gestures settle in either direction without catching nested code or reduced motion", async t => {
      const page = await open(t, browser, { query: "?lang=zh" });
      const at = y => page.waitForFunction(y => Math.abs(scrollY - y) <= 1, y);
      await page.mouse.move(40, 420);
      await page.mouse.wheel(0, 450);
      await at(900);
      await page.locator("#jam-script").hover();
      await page.mouse.wheel(0, 90);
      await page.waitForFunction(() => document.querySelector("#jam-script").scrollTop > 0);
      await at(900);
      await page.mouse.move(40, 420);
      await page.mouse.wheel(0, -450);
      await at(0);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.mouse.wheel(0, 450);
      await at(450);
      // Wait beyond the quiet interval to rule out a delayed correction.
      await page.waitForTimeout(350);
      assert.ok(Math.abs(await page.evaluate(() => scrollY) - 450) <= 1);
    });

    await t.test("a batched visibility change leaves the visible musicians and meters running", async t => {
      const page = await open(t, browser, { query: "?view=bebop" });
      // Reproduce a jump that reports both states together, independent of
      // whether the browser happens to batch the two frames on this run.
      await page.addInitScript(() => {
        window.IntersectionObserver = class extends IntersectionObserver {
          constructor(callback, options) {
            super((entries, observer) => {
              const last = entries.at(-1);
              const previous = { target: last.target, isIntersecting: !last.isIntersecting };
              callback([previous, ...entries], observer);
            }, options);
          }
        };
      });
      await page.reload();
      await page.locator("#jam-art.animated").waitFor();
      await page.locator("#try-menu").click();
      await page.waitForFunction(() => document.querySelector(".album-top").textContent.includes("78 BPM"));
      await page.waitForFunction(() => [...document.querySelectorAll(".meter i")].some(b => b.offsetHeight > 4));
    });

    await t.test("a decision reveals exactly the REPL commands and tools on that branch", async t => {
      const page = await open(t, browser, { query: "?lang=zh#code", mobile: true });
      const text = selector => page.locator(selector).textContent();
      const tap = selector => page.locator(selector).tap();
      const check = async (a, b, next) => {
        const { lines, tools, result, waiting } = reviewSession(a, b, next);
        assert.equal(await text("#source"), lines.join("\n"));
        assert.equal(await text("#repl-value"), JSON.stringify(result));
        assert.match(await text("#repl-stage"), new RegExp(String(tools.length)));
        assert.equal(await page.locator("#invite").isVisible(), waiting);
        assert.deepEqual(await page.locator("#review-calls button").evaluateAll(list => list.map(b => b.dataset.tool)),
          [...new Set(tools)]);
      };
      await check("PASS", "HOLD");
      await tap("#invite");
      await check("PASS", "HOLD", "ARBITRATE");
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
        value: { async writeText(text) { window.copied = text; } },
      }));
      await tap("#copy-reply");
      assert.equal(await page.evaluate(() => window.copied), 'await s.team.reply(q.callId, { next: "ARBITRATE" })\n\nawait s.done');
      await tap(".live-source .copy");
      assert.equal(await page.evaluate(() => window.copied), await text("#source"));
      await tap("[data-tool=dispute]");
      assert.match(await text("#call-detail"), /PASS_VS_HOLD/);
      await tap("#locale");
      assert.match(await text("#decision-title"), /arbiter/);
      await check("PASS", "HOLD", "ARBITRATE");
      await tap("#retry-review");
      assert.equal(await page.locator("#copy-reply").isVisible(), false);
      await tap("#hold");
      await check("PASS", "HOLD", "HOLD");
      await tap("[data-reviewer=compatibility]");
      await check("HOLD", "HOLD");
      await tap("[data-reviewer=rollback]");
      await check("HOLD", "PASS");
      await tap("[data-reviewer=compatibility]");
      await check("PASS", "PASS");
      await tap("#hello-script");
      assert.equal(await text("#source"), (await fs.readFile(new URL("../examples/hello.mjs", import.meta.url), "utf8")).trimEnd());
      assert.equal(await page.locator("#repl-answer").isVisible(), false);
      assert.equal(await page.locator(".ballot").isVisible(), false);
      await page.locator("#sample-steps button").nth(1).tap();
      assert.match(await text("#source .lit"), /duplicate/);
      assert.match(await text("#sample-value"), /CONFLICT/);
      await page.locator("#sample-steps button").last().tap();
      assert.match(await text("#source .lit"), /first.seq/);
      await tap("#repl-script");
      await check("PASS", "PASS");
      assert.equal(await page.evaluate(() => !!window.peak), false);
      await audit(page);
    });

    await t.test("source cues lead to the right recorded post on either side", async t => {
      const page = await open(t, browser, { query: "?view=bebop&lang=zh" });
      await page.locator("#recipe").click();
      for (const [side, ids] of [["triage", [10, 11, 12]], ["studio", [2, 3, 6]]]) {
        const journal = JSON.parse(await fs.readFile(new URL("../examples/traces/" + side + ".json", import.meta.url), "utf8"));
        const source = (await fs.readFile(new URL("../examples/" + side + ".mjs", import.meta.url), "utf8")).trim();
        if (side === "studio") await page.locator("[data-pick='1']").click();
        for (const [i, seq] of ids.entries()) {
          await page.locator("#sample-steps button").nth(i).click();
          assert.equal(await page.locator("#source").textContent(), source);
          assert.equal(await page.locator("#source .lit").count(), 1);
          assert.deepEqual(JSON.parse(await page.locator("#sample-value").textContent()), journal[seq - 1].body);
        }
        await page.locator("#open-step").click();
        assert.deepEqual(await current(page), journal[ids.at(-1) - 1]);
        assert.equal(await page.locator("#replay").isVisible(), true);
      }
      await audit(page);
    });

    await t.test("menu playback follows two jobs, responds to controls and yields to both hero players", async t => {
      const page = await open(t, browser, { query: "?lang=zh#menu" });
      const text = selector => page.locator(selector).textContent();
      const press = selector => page.locator(selector).click();
      const coast = () => page.locator("#shore").getAttribute("d");
      const still = await coast();
      const audible = () => page.waitForFunction(() => window.peak?.() > .003);
      const quiet = () => page.waitForFunction(() => window.peak() < .001);
      const status = state => page.locator('#menu[data-status="' + state + '"]').waitFor();
      const tempo = bpm => page.waitForFunction(bpm => document.querySelector(".album-top").textContent.includes(bpm + " BPM"), bpm);
      assert.equal(await page.evaluate(() => !!window.peak), false);
      await press("#try-menu");
      await status("playing");
      await audible();
      await tempo(78);
      await page.waitForFunction(still => document.querySelector("#shore").getAttribute("d") !== still, still);
      await page.waitForFunction(() => [...document.querySelectorAll(".meter i")].some(b => b.offsetHeight > 4));
      assert.ok(await page.locator("#follow-work").isChecked());
      assert.match(await text("#job-items"), /Codex/);
      await press("#music-mute");
      await quiet();
      assert.match(await text("#music-command"), /--volume 0$/);
      await press("#music-mute");
      await audible();
      await press("[data-genre=orchestra]");
      await tempo(96);
      await press("[data-genre=bebop]");
      await tempo(192);
      await page.locator("#music-volume").press("ArrowRight");
      assert.equal(await text("#music-command"), "feat music follow bebop --volume 53");
      await page.locator("#job-items div").nth(1).waitFor();
      assert.match(await text("#job-items"), /Claude Code/);
      assert.equal(await text("#job-count"), "2");
      await press("#menubar-icon");
      assert.equal(await page.locator("#popover").isVisible(), false);
      await audible();
      await press("#menubar-icon");
      await press("#music-play");
      await status("paused");
      await quiet();
      await press("#music-play");
      await audible();
      await press("#try-menu");
      await status("playing");
      assert.equal(await text("#job-items"), "");
      assert.equal(await text("#mac-status"), "伴奏中");
      assert.equal(await text("#music-command"), "feat music follow bebop --volume 53");
      await audible();
      await press("#music-stop");
      await status("stopped");
      await quiet();
      assert.equal(await coast(), still);
      await press("#music-play");
      await audible();
      assert.equal(await text("#music-command"), "feat music play bebop --volume 53");
      await press("#jam-play");
      await status("paused");
      await page.waitForFunction(() => window.peaks()[0] > .003 && window.peaks().slice(1).every(p => p < .001));
      await press("#music-play");
      await status("playing");
      await page.waitForFunction(() => window.peaks()[0] < .001 && window.peaks().at(-1) > .003);
      await press("[data-mode=orchestra]");
      await press("#listen");
      await status("paused");
      await sound(page);
      await press("#music-play");
      await page.waitForFunction(() => window.peaks()[0] < .001 && window.peaks().at(-1) > .003);
      await press("#music-stop");
      await quiet();
      await status("stopped");
      assert.equal(await page.locator("#follow-work").isChecked(), false);
      await press("#follow-work");
      await status("playing");
      await audible();
      assert.equal(await text("#mac-status"), "伴奏中");
      await press("#mac-more");
      await press("#options-stop");
      await status("stopped");
      await quiet();
      await audit(page);
    });

    await t.test("the menu works without a sound device and links to the actual localized Swift panel", async t => {
      const page = await open(t, browser, { query: "?lang=zh#menu", mobile: true, silent: true });
      await page.locator("#try-menu").tap();
      await page.locator("#menu[data-status=error]").waitFor();
      assert.match(await page.locator("#music-note").textContent(), /声音/);
      assert.match(await page.locator("#job-items").textContent(), /Codex/);
      await page.waitForFunction(() => {
        const icon = document.querySelector("#menubar-icon").getBoundingClientRect();
        const panel = document.querySelector("#popover");
        const tip = panel.getBoundingClientRect().left + panel.clientLeft + parseFloat(panel.style.getPropertyValue("--pin"));
        return Math.abs(icon.left + icon.width / 2 - tip) < 1;
      });
      await page.locator("#try-menu").tap();
      await page.locator("#music-stop").tap();
      for (const language of ["zh", "en"]) {
        if (language === "en") await page.locator("#locale").tap();
        await page.locator("#native-shot").tap();
        const shot = page.locator("#original-mac img:visible");
        assert.equal(await shot.getAttribute("data-language"), language);
        assert.deepEqual(await shot.evaluate(async img => {
          await img.decode();
          return [img.naturalWidth, img.naturalHeight];
        }), [716, 954]);
        await page.keyboard.press("Escape");
        await page.locator("#original-mac").waitFor({ state: "hidden" });
      }
      await audit(page);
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
      const codeTop = () => page.locator("#jam-script").evaluate(e => e.getBoundingClientRect().top + scrollY);
      const initialTop = await codeTop();
      await tap("[data-from=api][data-to=db]");
      assert.equal(await text("#participants"), "API → DB + Gateway");
      assert.ok(Math.abs(await codeTop() - initialTop) < 1);
      assert.equal(await page.locator("#call-map .call-round").count(), 2);
      assert.equal(await page.locator("#call-map .call-round").last().locator("button").count(), 2);
      const script = await text("#jam-script");
      await tap("#call-map [data-voice=db]");
      assert.match(await text("#jam-script .lit"), /db: \[\]/);
      assert.equal(await text("#jam-script"), script);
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
