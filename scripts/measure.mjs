// Compare the two supported entry points, not just serde or a pipe.
// No model calls. Keep one open host for each set of sequential writes.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("../target/release", import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "feat-measure-"));
process.env.FEAT_HOME = home;
process.env.FEAT_CORE = path.join(here, "feat-core");

function report(route, samples) {
  samples.sort((a, b) => a - b);
  const us = q => Math.round(samples[Math.ceil(q * samples.length) - 1] / 100) / 10;
  console.log(JSON.stringify({ route, count: samples.length, medianUs: us(.5), p95Us: us(.95) }));
}

try {
  const { Space } = await import("../lib/space.mjs");
  const native = path.join(here, "examples", "measure");
  report("Rust Space::post", JSON.parse(execFileSync(native, [], { encoding: "utf8" })));
  const space = await Space.open("measure");
  try {
    const samples = [];
    const body = "x".repeat(1022);
    for (let i = 0; i < 100; i++) await space.post("sample", body);
    for (let i = 0; i < 1000; i++) {
      const start = process.hrtime.bigint();
      await space.post("sample", body);
      samples.push(Number(process.hrtime.bigint() - start));
    }
    report("Code Mode space.post", samples);
  } finally {
    await space.close();
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
