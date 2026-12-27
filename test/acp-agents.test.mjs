import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const file = name => fileURLToPath(new URL(name, import.meta.url));
const bin = file("../bin/feat.mjs");
const server = [process.execPath, file("../integration/fixtures/agent.mjs")];

function setup(t) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "feat-agents-")));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const options = { cwd, env: { ...process.env, FEAT_HOME: cwd }, timeout: 12000, encoding: "utf8", stdio: "pipe" };
  const run = (...args) => execFileSync(process.execPath, [bin, ...args], options);
  const config = path.join(cwd, "config.json");
  return { cwd, run, options, config };
}

test("register a provider once for direct use in the CLI, Code Mode, events and send", async t => {
  const { cwd, config, run } = setup(t);
  const original = { claude: { mode: "plan" }, agy: { command: ["my-wrapper"] } };
  fs.writeFileSync(config, JSON.stringify(original));
  const argv = [...server, "--a-secret-flag", "contains spaces", "--json", "--"];
  run("acp", "add", "local", "--declares-read-only", "--", ...argv);
  assert.deepEqual(JSON.parse(fs.readFileSync(config)).acp.providers.local, { command: argv, readOnly: true });
  assert.equal(fs.statSync(config).mode & 0o777, 0o600);
  assert.throws(() => run("acp", "add", "local", "--", ...server), /already configured/);
  assert.doesNotMatch(run("acp", "list"), /secret/);
  assert.deepEqual(JSON.parse(run("acp", "list", "--json")).at(-1), { name: "local", readOnly: true });
  const p = JSON.parse(run("acp", "probe", "local", "--json"));
  assert.equal(p.continue, "load");
  assert.equal(p.image, false);
  assert.equal(fs.existsSync(path.join(cwd, "threads.json")), false);
  const r = JSON.parse(run("start", "one", "--agent", "local", "--read-only", "hello", "--wait", "--json"));
  assert.deepEqual([r.agent, r.provider, r.text], ["acp", "local", "reply hello"]);
  assert.match(run("show", "one"), /acp\/local/);
  const events = JSON.parse(run("events", "one", "--json"));
  assert.ok(events.events.every(e => e.provider === "local"));
  assert.deepEqual(JSON.parse(run("events", "one", "--json", "--after", events.cursor)).events, []);
  assert.equal(JSON.parse(run("send", "one", "again", "--wait", "--json")).text, "reply again");
  const code = 'return (await start({agent:"local", name:"two", prompt:"hey"})).wait({pollMs: 20})';
  assert.equal(JSON.parse(run("run", "-e", code)).provider, "local");
  assert.deepEqual(JSON.parse(run("ls", "--agent", "local", "-n", "1", "--json")).map(t => t.name), ["two"]);
  assert.deepEqual(JSON.parse(run("ls", "--agent", "agy", "--json")), []);
  assert.throws(() => run("ls", "-n", "0"), /positive integer/);
  run("acp", "remove", "local");
  assert.deepEqual(JSON.parse(fs.readFileSync(config)), original);
  assert.throws(() => run("send", "one", "after removal"), /configured/);
  assert.equal(JSON.parse(run("result", "one", "--json")).text, "reply again");
  run("acp", "add", "local", "--declares-read-only", "--", ...server, "--other-account");
  assert.throws(() => run("send", "one", "wrong destination"), /command for local changed/);
  assert.equal(JSON.parse(run("result", "one", "--json")).turnId, "2");
  assert.doesNotMatch(fs.readFileSync(path.join(cwd, "threads.json"), "utf8"), /secret-flag|other-account/);
  run("acp", "remove", "local");
  run("acp", "add", "local", "--declares-read-only", "--", ...argv);
  assert.equal(JSON.parse(run("send", "one", "restored", "--wait", "--json")).text, "reply restored");
});

test("management is explicit and never hides built-ins or runs an unknown program on list", t => {
  const { run, config } = setup(t);
  for (const name of ["acp", "agy", "codex", "claude", "__proto__"])
    assert.throws(() => run("acp", "add", name, "--", "other"), /distinct ACP name/);
  assert.throws(() => run("acp", "add", "alias", "other"), /feat acp add/);
  assert.throws(() => run("acp", "add", "alias", "--read-only", "--", "other"), /feat acp add/);
  assert.ok(!fs.existsSync(config));
  run("acp", "add", "broken", "--", "./missing");
  assert.match(run("acp", "list"), /broken/);
  assert.throws(() => run("acp", "probe", "broken"), /command was not found/);
  assert.throws(() => run("start", "t", "--agent", "broken", "--read-only", "check"), /read-only policy/);
  assert.throws(() => run("start", "t", "--agent", "broken", "--provider", "other", "check"), /alone/);
  fs.writeFileSync(config, "{broken");
  assert.throws(() => run("acp", "remove", "broken"), /cannot read/);
  assert.equal(fs.readFileSync(config, "utf8"), "{broken");
});

test("concurrent registrations keep each other's changes", async t => {
  const { config, options } = setup(t);
  const names = Array.from({ length: 10 }, (_, i) => "agent-" + i);
  await Promise.all(names.map(name => promisify(execFile)(process.execPath, [bin, "acp", "add", name, "--", ...server], options)));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(config)).acp.providers).sort(), names);
});
