import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
