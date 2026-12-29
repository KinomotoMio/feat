// Isolated controllers, a real Rust group, and a local ACP peer. No sound
// device, macOS app, model account or provider quota is needed in CI.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const file = name => fileURLToPath(new URL(name, import.meta.url));
const bin = file("../bin/feat.mjs");
const until = async predicate => {
  const deadline = Date.now() + 8500;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("timeout: " + predicate);
    await delay(30);
  }
};

function setup(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === "darwin" ? "/tmp" : os.tmpdir(), "feat-music-")));
  const speaker = path.join(home, "output");
  const settings = path.join(home, "music.json");
  const log = path.join(home, "events.jsonl");
  fs.writeFileSync(speaker, `#!/usr/bin/env node
const fs = require("node:fs");
const record = v => fs.appendFileSync(process.env.METER_LOG, JSON.stringify(v) + "\\n");
record({open:process.pid});
let ready = false;
const input = require("node:readline").createInterface({input:process.stdin});
input.on("line", line => {
  const c = JSON.parse(line);
  record(c);
  if (!ready) console.log(JSON.stringify({ready:true}));
  ready = true;
  const bpm = {lofi:78,orchestra:96,bebop:192}[c.style];
  if (c.meters && c.playing) console.log(JSON.stringify({bands:Array(16).fill(17),bpm,beat:1,positionMs:100}));
});
input.on("close", () => record({close:process.pid}));
`, { mode: 0o755 });
  const options = { cwd: home, env: {
    ...process.env, FEAT_HOME: home, CODEX_HOME: home, METER_LOG: log,
    FEAT_CORE: file("../target/debug/feat-core"), FEAT_AUDIO: speaker,
  } };
  const children = [];
  function start(...args) {
    const child = spawn(process.execPath, [bin, ...args], options);
    children.push(child);
    return child;
  }
  const run = (...args) => execFileSync(process.execPath, [bin, ...args], { ...options, stdio: "pipe", encoding: "utf8", timeout: 12_000 });
  const music = (...args) => JSON.parse(run("music", ...args, "--json"));
  const current = () => fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings)) : {};
  const events = () => fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse) : [];
  function session() {
    const child = start("music", "session");
    const messages = [];
    const closed = once(child, "close");
    createInterface({ input: child.stdout }).on("line", line => messages.push(JSON.parse(line)));
    const send = async (op, fields = {}) => {
      const id = messages.length + 1;
      child.stdin.write(JSON.stringify({ v: 1, op, id, ...fields }) + "\n");
      await until(() => messages.some(m => m.id === id));
      return messages.find(m => m.id === id);
    };
    return { child, send, messages, closed, state: () => messages.findLast(m => m.event === "state")?.state };
  }

  t.after(async () => {
    for (const child of children) if (child.exitCode == null && !child.killed) child.kill();
    if (current().service) {
      try { music("stop"); } catch {}
      await until(() => !current().service);
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  return { home, options, speaker, start, run, music, current, events, session };
}

test("monitoring is optional and malformed CLI input has no side effects", t => {
  const { music, home, run } = setup(t);
  assert.equal(music("status").status, "stopped");
  assert.throws(() => music("play", "noise"), /choose lofi/);
  assert.throws(() => music("volume", "101"), /volume/);
  assert.throws(() => music("stop", "lofi"), /unexpected/);
  assert.match(run("music", "--help"), /session/);
  assert.ok(!fs.existsSync(path.join(home, "music.json")));
});

test("two menu clients share one output with the CLI, survive invalid input and release on EOF", { skip: process.platform === "win32" }, async t => {
  const { current, session, music, events } = setup(t);
  const a = session(), b = session();
  await until(() => a.state() && b.state());
  assert.equal(a.state().mode, "off");
  assert.equal(events().length, 0);
  assert.match((await a.send("play", { v: 2 })).error.message, /v1/);
  assert.equal((await a.send("subscribe", { meters: true })).state.mode, "off");
  assert.equal((await b.send("play", { style: "lofi", volume: 0 })).state.status, "starting");
  await until(() => a.state().status === "playing" && a.messages.some(m => m.event === "meter"));
  assert.ok(!b.messages.some(m => m.event === "meter"));
  assert.equal(music("style", "orchestra").style, "orchestra");
  await until(() => b.state().style === "orchestra" && a.state().style === "orchestra");
  assert.equal(music("pause").status, "paused");
  assert.equal((await b.send("resume")).state.status, "playing");
  assert.equal(events().filter(e => e.open).length, 1);
  assert.ok(!JSON.stringify(a.messages).includes(current().service.key));
  a.child.stdin.end();
  await a.closed;
  assert.equal(music("status").status, "playing");
  b.child.stdin.end();
  await b.closed;
  await until(() => !current().service && events().some(e => e.close));
  assert.deepEqual(current(), { style: "orchestra", volume: 0 });
});

test("follow covers detached turns, manual requests and abrupt group shutdown without leaking content", { skip: process.platform === "win32" }, async t => {
  const { run, session, start, music, events } = setup(t);
  run("acp", "add", "local", "--declares-read-only", "--", process.execPath, file("fixtures/agent.mjs"));
  const ui = session();
  await until(() => ui.state());
  assert.equal(music("follow", "bebop").status, "playing");
  run("start", "review", "--agent", "local", "--read-only", "SLOW CONFIDENTIAL_PROMPT");
  try {
    await until(() => ui.state().active === 1 && ui.state().status === "playing");
    const job = ui.state().jobs[0];
    assert.deepEqual([job.agent, job.name], ["local", "review"]);
    const processGroup = start("run", "-e", [
      "const g = await group({timeoutMs:15000})",
      'g.tool("secret", {manual:true, schema:{q:"string"}})',
      'await g.withTools({actor:"reader",tools:["secret"]}, ({call})=>call("secret",{q:"CONFIDENTIAL_ARG"}))',
    ].join("\n"));
    await until(() => ui.state().pending === 1);
    assert.equal(ui.state().active, 2);
    assert.equal(ui.state().jobs[0].calls, 1);
    assert.doesNotMatch(JSON.stringify([ui.messages, events()]), /CONFIDENTIAL|secret/);
    processGroup.kill("SIGKILL");
    await until(() => ui.state().active === 1 && ui.state().pending === 0);
    assert.equal(ui.state().status, "playing");
  } finally { run("stop", "review"); }
  await until(() => ui.state().active === 0 && ui.state().status === "playing");
  assert.equal(events().filter(e => e.open).length, 1);
  await until(() => events().at(-1).active === 0);
  assert.equal(events().at(-1).playing, true);
  assert.ok(!events().some(e => e.close));
  assert.equal(music("stop").status, "stopped");
  await until(() => events().some(e => e.close));
});

test("a late controller picks up an existing space, reconnects after client loss and clears activity on scope exit", { skip: process.platform === "win32" }, async t => {
  const { start, music, session, current } = setup(t);
  const task = start("run", "-e", [
    'const log = await space("sync", { timeoutMs: 22000 })',
    'process.stdout.write("ready\\n")',
    'await new Promise(resolve => process.stdin.once("data", resolve))',
    'await log.close()',
  ].join("\n"));
  await once(task.stdout, "data");
  const a = session();
  await until(() => a.state()?.jobs.some(x => x.name === "sync"));
  assert.equal((await a.send("follow")).state.mode, "follow");
  await until(() => a.state().status === "playing");
  const pid = current().service.pid;
  process.kill(pid, "SIGTERM");
  await a.closed;
  await until(() => !current().service);
  const b = session();
  await until(() => b.state()?.active === 1);
  assert.equal(b.state().status, "stopped");
  const done = once(task, "close");
  task.stdin.end("done\n");
  await done;
  await until(() => b.state().active === 0);
  music("stop");
});

test("a stale endpoint with a recycled PID does not block the monitor, even without an audio build", { skip: process.platform === "win32" }, async t => {
  const { home, speaker, session, current } = setup(t);
  fs.unlinkSync(speaker);
  fs.writeFileSync(path.join(home, "music.json"), JSON.stringify({
    style: "bebop", volume: 5,
    service: { pid: process.pid, key: "0".repeat(64), address: "/tmp/feat-music-missed/control" },
  }));
  const ui = session();
  await until(() => ui.state());
  assert.notEqual(current().service.pid, process.pid);
  assert.equal(ui.state().style, "bebop");
  assert.match((await ui.send("follow")).error.message, /build:audio/);
  assert.equal((await ui.send("status")).state.mode, "off");
  assert.equal((await ui.send("set", { volume: 0 })).state.volume, 0);
});

test("a detached Codex turn follows the index and returns to accompaniment on idle without loading its messages", { skip: process.platform === "win32" }, async t => {
  const { home, session, music } = setup(t);
  const dir = path.join(home, "app-server-control");
  fs.mkdirSync(dir);
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  let active = true;
  const requests = [];
  wss.on("connection", socket => socket.on("message", bytes => {
    const { id, method, params } = JSON.parse(bytes);
    if (id === undefined) return;
    requests.push([method, params]);
    const result = method === "thread/loaded/list" ? { data: ["private", "owned"] } :
      method === "thread/read" ? { thread: { status: { type: active ? "active" : "idle" }, preview: "PRIVATE_BODY" } } : {};
    socket.send(JSON.stringify({ id, result }));
  }));
  server.listen(path.join(dir, "app-server-control.sock"));
  await once(server, "listening");
  try {
    const ui = session();
    await until(() => ui.state());
    assert.equal((await ui.send("follow")).state.status, "starting");
    fs.writeFileSync(path.join(home, "threads.json"), JSON.stringify([{ id: "owned", name: "review", agent: "codex" }]));
    await until(() => ui.state().active === 1 && ui.state().status === "playing");
    assert.deepEqual(ui.state().jobs.map(j => [j.agent, j.name]), [["codex", "review"]]);
    assert.doesNotMatch(JSON.stringify(ui.messages), /PRIVATE_BODY|owned/);
    active = false;
    await until(() => ui.state().active === 0 && ui.state().status === "playing");
    assert.equal(music("status").active, 0);
    assert.ok(requests.some(([method]) => method === "thread/read"));
    for (const [method, params] of requests) {
      if (method === "thread/read") assert.deepEqual(params, { threadId: "owned", includeTurns: false });
      else assert.ok(["initialize", "thread/loaded/list"].includes(method));
    }
  } finally {
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    server.close();
  }
});

// A Swift toolchain stays optional even on macOS. Use the production client's
// bundle lookup and run against an actual CLI session and the silent device.
if (process.platform === "darwin" && process.env.FEAT_TEST_MENUBAR === "1") {
  test("the Swift menu client reads real CLI events, handles errors and controls the same player", t => {
    const { home, options, run, events } = setup(t);
    const app = path.join(home, "Probe.app/Contents");
    const probe = path.join(app, "MacOS/probe");
    fs.mkdirSync(path.dirname(probe), { recursive: true });
    execFileSync("plutil", ["-convert", "xml1", "-o", path.join(app, "Info.plist"), "-"], {
      input: JSON.stringify({ CFBundleExecutable: "probe", FeatNode: process.execPath, FeatCLI: bin }),
    });
    execFileSync("xcrun", ["swiftc", "-swift-version", "6", file("../apps/menubar/MusicClient.swift"),
      file("fixtures/MusicProbe.swift"), "-o", probe]);
    run("acp", "add", "local", "--declares-read-only", "--", process.execPath, file("fixtures/agent.mjs"));
    run("start", "review", "--agent", "local", "--read-only", "SLOW");
    try {
      execFileSync(probe, [], { ...options, timeout: 15_000, stdio: "inherit" });
      assert.equal(events().filter(e => e.open).length, 1);
      assert.ok(events().every(e => !e.playing || e.volume === 0));
    } finally { run("stop", "review"); }
  });
}
