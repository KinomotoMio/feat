import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as modules from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openRelease, waitDecision } from "../examples/snippets/release.mjs";

const home = process.env.FEAT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "feat-guide-"));
const file = name => fileURLToPath(new URL(name, import.meta.url));
process.env.FEAT_CORE = file("../target/debug/feat-core");
const { Group } = await import("../lib/group.mjs");
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));
const command = (args, input, env) => execFileSync(process.execPath, [file("../bin/feat.mjs"), ...args], {
  cwd: home, env: { ...process.env, FEAT_EXAMPLE_AGENT: "", ...env }, timeout: 12000, input,
  encoding: "utf8", stdio: "pipe",
});
const blocks = topic => [...command(["guide", topic]).matchAll(/```js\n([\s\S]*?)\n```/g)].map(match => match[1]);

test("the installed guides give executable offline group and REPL examples", () => {
  const index = command(["guide"]);
  for (const [, topic] of index.matchAll(/feat guide (\w+)/g)) assert.ok(command(["guide", topic]).length);
  const start = command(["guide", "start"]);
  const skill = fs.readFileSync(file("../skills/feat/SKILL.md"), "utf8");
  assert.equal(start, skill.slice(skill.indexOf("# Working")));
  assert.doesNotMatch(start, /metadata:|version:|Bebop|Orchestra/i);
  assert.equal(command(["guide", "scripting"]), command(["guide", "run"]));
  assert.throws(() => command(["guide", "../SKILL"]), /unknown guide/);
  const [vote] = blocks("group");
  assert.deepEqual(JSON.parse(command(["run", "-"], vote)), { unanimous: false });
  const output = command(["repl"], blocks("repl").slice(0, 2).join("\n") + "\n.exit\n");
  assert.doesNotMatch(output, /Uncaught|Error:/);
  assert.match(output, /safe: false/);
  assert.match(output, /kind: 'returned'/);
  assert.equal(fs.existsSync(path.join(home, "threads.json")), false);
});

test("script imports resolve beside the file, or from cwd for inline code and stdin", () => {
  const dir = path.join(home, "with spaces");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(home, "id.mjs"), 'export default "cwd"');
  fs.writeFileSync(path.join(dir, "id.mjs"), 'export default "sibling"');
  const code = 'return (await import("./id.mjs")).default';
  fs.writeFileSync(path.join(dir, "run.mjs"), code);
  assert.equal(JSON.parse(command(["run", "with spaces/run.mjs"])), "sibling");
  assert.equal(JSON.parse(command(["run", "-e", code])), "cwd");
  assert.equal(JSON.parse(command(["run", "-"], code)), "cwd");
});

test("concurrent scripts, tool callbacks and nested imports keep independent origins after an exception", async () => {
  const { runCode } = await import("../lib/script.mjs");
  const script = `
    const team = await group({ maxCalls: 1 });
    team.tool("identify", { async run() {
      const label = (await import("./nested/info.mjs")).default;
      return { label, direct: (await import("./name.mjs")).default };
    } });
    return team.withTools({ actor: "reader", tools: ["identify"] }, ({ call }) => call("identify"));`;
  const files = ["alpha", "beta"].map(name => {
    const directory = path.join(home, name + " #1");
    fs.mkdirSync(path.join(directory, "nested"), { recursive: true });
    fs.writeFileSync(path.join(directory, "name.mjs"), 'export default "' + name + '"');
    fs.writeFileSync(path.join(directory, "nested/name.mjs"), 'export default "nested-' + name + '"');
    fs.writeFileSync(path.join(directory, "nested/info.mjs"), 'export default (await import("./name.mjs")).default');
    return path.join(directory, "handler.mjs");
  });
  const results = await Promise.all([
    runCode(script, {}, files[0]), runCode(script, {}, files[1]),
    assert.rejects(runCode('await import("./missing.mjs")', {}, files[1]), { code: "ERR_MODULE_NOT_FOUND" }),
  ]);
  assert.deepEqual(results.slice(0, 2), [
    { label: "nested-alpha", direct: "alpha" }, { label: "nested-beta", direct: "beta" },
  ]);
});

test("the script loader preserves application warnings", () => {
  const code = 'process.emitWarning("visible application warning"); return typeof (await import("node:path")).join';
  const result = spawnSync(process.execPath, [file("../bin/feat.mjs"), "run", "-e", code], {
    cwd: home, encoding: "utf8", timeout: 12000, env: { ...process.env, NODE_NO_WARNINGS: "0" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout), "function");
  assert.match(result.stderr, /visible application warning/);
  if (modules.registerHooks) assert.doesNotMatch(result.stderr, /USE_MAIN_CONTEXT_DEFAULT_LOADER/);
});

test("the same script can finish alone or invite a peer in response to missing information", () => {
  const exercise = (name, scenario) => JSON.parse(command(["run", file("../examples/" + name + ".mjs")], null, { FEAT_DEMO_CASE: scenario }));
  assert.deepEqual(exercise("escalate", "solo"), { timeout: 865, safe: true, actors: 1, calls: ["conclude"] });
  assert.deepEqual(exercise("escalate", "peer"), { timeout: 100, safe: false, actors: 2, calls: ["ask_gateway", "supply", "conclude"] });
  assert.deepEqual(exercise("blind"), { participants: 2, unanimous: true, confirmedFailures: 2, decision: "hold" });
  const decisions = exercise("release");
  assert.deepEqual(decisions.map(d => d.arbitrations), [0, 1, 1, 0]);
  assert.deepEqual(decisions.map(d => d.verdict), ["PASS", "HOLD", "HOLD", "HOLD"]);
});

test("only a disagreement can reach arbitration and the host can change course mid-call", async () => {
  for (const next of ["HOLD", "ARBITRATE"]) {
    const received = [];
    const { team, done } = await openRelease(Group.open, "PASS", "HOLD", {
      manual: true, callTimeoutMs: 3000, policy(brief) { received.push(brief); return "PASS"; },
    });
    const q = await waitDecision(team);
    assert.deepEqual(q.args, { type: "PASS_VS_HOLD" });
    assert.equal(await team.reply(q.callId, { next }), true);
    assert.equal(await team.reply(q.callId, { next }), false);
    const result = await done;
    assert.equal(result.verdict, next === "HOLD" ? "HOLD" : "PASS");
    assert.deepEqual(received, next === "HOLD" ? [] : [{ type: "PASS_VS_HOLD" }]);
    const events = team.scan().events;
    assert.deepEqual(events.slice(0, 4).map(e => e.kind), ["call", "call", "returned", "returned"]);
    assert.doesNotMatch(JSON.stringify([result, events]), /-private/);
  }
});
