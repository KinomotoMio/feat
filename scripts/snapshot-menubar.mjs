// Optional macOS maintainer command. The public build uses checked-in images.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Player } from "../lib/music/player.mjs";
import { reviewTimeline } from "../site/review-timeline.mjs";
import { loadMusicRenderer } from "../site/renderer.mjs";

if (process.platform !== "darwin") throw Error("Rendering the native panel requires macOS");
const root = fileURLToPath(new URL("../", import.meta.url));
const audio = name => fs.readFileSync(path.join(root, "site/assets/audio", name));
const synth = await loadMusicRenderer(audio("renderer.wasm"), audio("palette.mp3"), audio("bebop.mp3"));

// Match the browser's review at 0:11. Only local fixture events reach Swift.
let mix, meter;
const player = new Player({ volume: 52 }, {
  onState() {}, check() {},
  output({ ready }) {
    queueMicrotask(ready);
    return { configure(value) { mix = value; } };
  },
});
player.apply({ v: 1, id: 1, op: "follow" });
const start = Date.now() - 11000;
reviewTimeline(player, -1, 0, start);
await Promise.resolve();
for (let i = 0; i <= 11 * 15; i++) {
  if (i && i % 15 === 0) reviewTimeline(player, i / 15 - 1, i / 15, start);
  meter = synth.render(0, mix.active, mix.activity, true).meter;
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "feat-panel-"));
try {
  const exe = path.join(tmp, "snapshot");
  execFileSync("xcrun", ["swiftc", "-swift-version", "6", "apps/menubar/MusicClient.swift",
    "apps/menubar/Panel.swift", "apps/menubar/Sleeve.swift", "scripts/PanelSnapshot.swift", "-o", exe],
    { cwd: root, stdio: "inherit" });
  for (const lang of ["en", "zh"]) {
    const png = path.join(tmp, lang + ".png");
    const state = structuredClone(player.state);
    const offset = Date.now() - start - 11000;
    for (const job of state.jobs) job.startedAt += offset;
    const input = JSON.stringify({ v: 1, event: "state", state }) + "\n" + JSON.stringify({ v: 1, event: "meter", ...meter });
    execFileSync(exe, [png, "-AppleLanguages", lang === "zh" ? "(zh-Hans)" : "(en)"], { input });
    execFileSync("cwebp", ["-quiet", "-lossless", "-z", "9", png, "-o", "site/assets/menu-" + lang + ".webp"], { cwd: root });
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
