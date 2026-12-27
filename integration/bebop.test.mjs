import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { bebopScript, previewBebop } from "../site/bebop.mjs";

process.env.FEAT_CORE = fileURLToPath(new URL("../target/debug/feat-core", import.meta.url));
const { runCode } = await import("../lib/script.mjs");

test("every Bebop route agrees with Code Mode, including cycles and concurrent calls", async () => {
  const names = ["api", "gateway", "db"];
  for (const first of names) {
    for (let mask = 0; mask < 64; mask++) {
      let bit = 0;
      const links = Object.fromEntries(names.map(id => [id, names.filter(to => id !== to && (mask & (1 << bit++)))]));
      const reserve = [750, 800, 850][mask % 3];
      const config = { first, links, reserve };
      // In a graph of three actors every reachable peer is at most two hops away.
      const direct = links[first].slice().sort();
      const unseen = names.filter(id => id !== first && !direct.includes(id));
      const via = unseen.filter(id => direct.some(peer => links[peer].includes(id)));
      const missing = unseen.filter(id => !via.includes(id));
      const rounds = [[first], direct, via].filter(batch => batch.length);
      const expected = { rounds, missing, overrun: missing.length ? null : reserve - 800 };
      assert.deepEqual(await previewBebop(config), expected, JSON.stringify(config));
      assert.deepEqual(await runCode(bebopScript(config)), expected, JSON.stringify(config));
    }
  }
});
