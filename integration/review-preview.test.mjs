import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { reviewSession } from "../site/review.mjs";

test("every interactive release decision matches a real feat repl conversation", { skip: process.platform === "win32" }, t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "feat-review-"));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const env = { ...process.env, FEAT_HOME: home, FEAT_CORE: fileURLToPath(new URL("../target/debug/feat-core", import.meta.url)) };
  for (const a of ["PASS", "HOLD"]) for (const b of ["HOLD", "PASS"]) {
    for (const next of a === b ? [null] : ["ARBITRATE", "HOLD"]) {
      const { lines, result, tools } = reviewSession(a, b, next);
      const pending = reviewSession(a, b);
      const script = [...lines];
      const trace = "JSON.stringify(s.team.scan().events.filter(e => e.kind === 'call').map(e => e.tool))";
      if (next) script.splice(5, 0, "JSON.stringify(q.args)", trace);
      script.pop();
      script.push("JSON.stringify(await s.done)", trace, ".exit", "");
      const actual = execFileSync(process.execPath, ["bin/feat.mjs", "repl"], {
        cwd: fileURLToPath(new URL("../", import.meta.url)), env,
        input: script.join("\n"), encoding: "utf8", timeout: 10_000,
      });
      const inspect = value => "'" + JSON.stringify(value) + "'";
      const expected = next ? [inspect(pending.result), inspect(pending.tools), "true"] : [];
      assert.deepEqual(actual.trim().split("\n"), [...expected, inspect(result), inspect(tools)]);
    }
  }
});
