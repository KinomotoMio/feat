import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const file = name => fileURLToPath(new URL(name, import.meta.url));
const home = process.env.FEAT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "feat-group-"));
process.env.FEAT_CORE = file("../target/debug/feat-core");
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));
const command = [process.execPath, file("./fixtures/agent.mjs")];
fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({
  acp: { providers: { fixture: { command, readOnly: true }, normal: { command } } },
  agy: { command },
}));
const { Group } = await import("../lib/group.mjs");
const { watch } = await import("../lib/watch.mjs");
const { runCode } = await import("../lib/script.mjs");
const prompt = (...calls) => "CALL " + JSON.stringify(calls.map(([name, args]) => ({ name, arguments: args })));
const base = { cwd: home, agent: "fixture" };

async function open(t, limits) {
  const team = await Group.open({ timeoutMs: 12000, ...limits });
  t.after(() => team.close());
  return team;
}

test("private ballots, independent MCP catalogs, incremental watch and no retained permissions", async t => {
  const team = await open(t);
  const votes = new Map();
  team.tool("vote", { schema: { choice: ["ship", "hold"], "reason?": "string" },
    run({ actor }, { choice }) { votes.set(actor, choice); return { accepted: true }; } });
  team.tool("tally", { run: () => ({ count: votes.size }) });
  const member = await team.start({ ...base, actor: "reader", tools: ["vote"],
    prompt: prompt(["vote", { choice: "hold", reason: "sensitive" }], ["tally"]) });
  const stream = watch([member, team]);
  const first = await stream.next();
  await stream.return();
  const rows = [first.value];
  for await (const row of watch([member, team], { after: first.value.cursor })) rows.push(row);
  const actions = rows.filter(r => r.source === "group:" + team.name).map(r => r.event);
  assert.deepEqual(actions.map(e => e.kind), ["call", "returned"]);
  assert.doesNotMatch(JSON.stringify(actions), /hold|sensitive|accepted/);
  assert.deepEqual(actions, (await team.events()).events);
  assert.deepEqual((await team.events({ after: actions[0].seq })).events, [actions[1]]);
  const [done] = await team.wait();
  assert.equal(done.state, "completed");
  assert.deepEqual(done.parsed.tools.map(t => t.name), ["vote"]);
  assert.deepEqual(done.parsed.tools[0].inputSchema.required, ["choice"]);
  assert.equal(done.parsed.tools[0].inputSchema.additionalProperties, false);
  assert.equal(done.parsed.replies[1].body.code, "DENIED");
  assert.equal(votes.get("reader"), "hold");
  const count = await team.withTools({ actor: "judge", tools: ["tally"] }, ({ call }) => call("tally"));
  assert.deepEqual(count, { count: 1 });
  await member.send(prompt(["vote", {choice: "ship"}]));
  assert.match((await member.wait()).text, /^reply CALL/);
  assert.equal(votes.get("reader"), "hold");
  assert.equal(fs.existsSync(path.join(home, "spaces")), false);
});

test("an authorized call can introduce a new actor and tool while wait is already running", async t => {
  const team = await open(t, { maxMembers: 2, maxConcurrent: 2 });
  const seen = [];
  team.tool("ask_peer", { async run({ actor }) {
    team.tool("answer", { schema: { value: "integer" }, run(ctx, args) {
      seen.push([ctx.actor, args.value]);
      return { ok: true };
    } });
    const peer = await team.start({ ...base, actor: "peer", tools: ["answer"], prompt: prompt(["answer", { value: 42 }]) });
    return { actor, state: (await peer.wait()).state };
  } });
  const first = team.start({ ...base, agent: "agy", actor: "lead", tools: ["ask_peer"], prompt: prompt(["ask_peer"], ["answer", { value: 0 }]) });
  const waiting = team.wait();
  const lead = await first;
  const results = await waiting;
  assert.equal(results.length, 2);
  const data = results.find(r => r.name === lead.name).parsed;
  assert.deepEqual(data.replies[0].body, { actor: "lead", state: "completed" });
  assert.equal(data.replies[1].body.code, "DENIED");
  assert.deepEqual(seen, [["peer", 42]]);
  assert.deepEqual((await team.events()).events.map(e => e.actor), ["lead", "peer", "peer", "lead"]);
});

test("argument checks, handler errors, oversized results and call limits are isolated", async t => {
  const errors = [];
  const team = await open(t, { onError: (error, context) => errors.push([context.actor, error.message]) });
  const fields = { tags: "string[]", access: ["read", "write"], "ok?": "boolean" };
  team.tool("tag", { schema: fields, run: ({ actor }, a) => ({ actor, ...a }) });
  fields.access.push("root");
  team.tool("oops", { run() { throw new Error("private details"); } });
  team.tool("big", { run: () => ({ data: "大".repeat(24000) }) });
  team.tool("empty", { run: () => {} });
  const data = { tags: ["ok"], access: "read" };
  await team.withTools({ actor: "worker", tools: ["tag", "oops", "big", "empty"], maxCalls: 8 }, async ({ call }) => {
    for (const args of [{}, { ...data, actor: "admin" }, { ...data, tags: [false] }, { ...data, access: "root" }])
      await assert.rejects(call("tag", args), { code: "INVALID" });
    for (const name of ["oops", "big", "empty"])
      await assert.rejects(call(name), { code: "HANDLER", message: "tool handler failed" });
    assert.deepEqual(await call("tag", data), { actor: "worker", ...data });
    await assert.rejects(call("tag", data), { code: "LIMIT" });
  });
  assert.deepEqual(errors[0], ["worker", "private details"]);
  assert.equal(errors.length, 3);
  assert.doesNotMatch(JSON.stringify(await team.events()), /private details|tags/);
});

test("calls can overlap, time out and abort without blocking peers or delivering a late result", async t => {
  const team = await open(t, { callTimeoutMs: 250 });
  let aborted = 0;
  team.tool("slow", { run: ({ signal }) => new Promise(resolve => {
    signal.addEventListener("abort", () => { aborted++; resolve({ late: true }); });
  }) });
  team.tool("fast", { run: () => ({ ok: true }) });
  await team.withTools({ actor: "work", tools: ["slow", "fast"] }, async ({ call }) => {
    const timeout = assert.rejects(call("slow"), { code: "TIMEOUT" });
    assert.deepEqual(await call("fast"), { ok: true });
    await timeout;
    assert.deepEqual(await call("fast"), { ok: true });
  });
  assert.equal(aborted, 1);
  assert.deepEqual((await team.events()).events.map(e => e.kind), ["call", "call", "returned", "cancelled", "call", "returned"]);
  const live = team.withTools({ actor: "again", tools: ["slow"] }, ({ call }) => call("slow"));
  const rejected = assert.rejects(live, { code: "CLOSED" });
  assert.equal((await team.events({ after: 6, timeoutMs: 2000 })).events[0].kind, "call");
  await Promise.all([team.close(), rejected]);
  assert.equal(aborted, 2);
  assert.throws(() => team.tool("later", {run(){}}), /closed/);
});

test("a blocked host cannot report a successful reply after Rust expires the call", async t => {
  const team = await open(t, { callTimeoutMs: 60 });
  let request;
  team.tool("busy", { run({ signal }) {
    request = signal;
    // No JS timer or socket callback can fire until the handler returns.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 155);
    return { ignored: true };
  } });
  await assert.rejects(team.withTools({ actor: "late", tools: ["busy"] },
    ({ call }) => call("busy")), { code: "TIMEOUT" });
  assert.equal(request.aborted, true);
  assert.deepEqual((await team.events()).events.map(e => e.kind), ["call", "cancelled"]);
});

test("empty grants add no prompt or mount, default provider policy and actor limits still hold", async t => {
  const team = await open(t, { maxConcurrent: 1 });
  team.tool("secret", { run() { throw Error(); } });
  await assert.rejects(team.start({ ...base, actor: "unknown", tools: ["missing"], prompt: "test" }), /unknown group tool/);
  await assert.rejects(team.start({ ...base, agent: "normal", actor: "denied", prompt: "test" }), /no declared read-only/);
  const bare = await team.start({ ...base, actor: "bare", prompt: "plain" });
  const [result] = await team.wait();
  assert.equal(result.text, "reply plain");
  const log = fs.readFileSync(path.join(home, "acp", bare.entry.run, "1.jsonl"), "utf8");
  assert.doesNotMatch(log, /MCP|feat_group|secret/);
  await assert.rejects(team.start({ ...base, actor: "bare", prompt: "again" }), { code: "DUPLICATE" });
  const explicit = await team.start({ ...base, agent: "normal", mode: "provider-defined", actor: "ok", prompt: "test" });
  assert.equal((await explicit.wait()).state, "completed");
});

test("an agent can see its actual budget and receives only the task if it cannot call", async t => {
  const team = await open(t, { maxCalls: 2 });
  team.tool("review", { run() { return { ok: true }; } });
  const input = async (actor, maxCalls) => {
    const turn = await team.start({ ...base, actor, maxCalls, tools: ["review"], prompt: "Check the budget." });
    await turn.wait();
    return (await turn.peek()).steps.find(s => s.kind === "input").text;
  };
  assert.match(await input("full"), /use review on MCP feat_group_\w+ this turn\. Up to 2 calls total\./);
  assert.match(await input("limited", 1), /One call total\..*\n\nCheck the budget\.$/);
  assert.equal(await input("none", 0), "Check the budget.");
  await team.withTools({ actor: "offline", tools: ["review"], maxCalls: 0 }, async ({ tools, call }) => {
    assert.deepEqual(tools, []);
    await assert.rejects(call("review"), { code: "LIMIT" });
  });
});

test("Code Mode cleans up after errors, honors aborts and accepts old shadowed helper names", async () => {
  let saved;
  await assert.rejects(runCode('const t = await group(); save(t); throw new Error("stop")', { save(t) { saved = t; } }), /stop/);
  await assert.rejects(saved.start({actor: "later", prompt: "test"}), /closed/);
  const control = new AbortController();
  const done = await runCode('const t = await group(); const i = t.stream(); abort(); return i.next()', {
    signal: control.signal, abort() { control.abort(); },
  });
  assert.equal(done.done, true);
  await assert.rejects(Group.open({maxCall: 1}), /unknown field/);
  assert.equal(await runCode("const group = 3; return group"), 3);
});

test("manual decisions stay private, settle exactly once and expire before a late answer", async t => {
  const team = await open(t, { callTimeoutMs: 500 });
  team.tool("ask", { manual: true, schema: { question: "string" } });
  const result = team.withTools({ actor: "first", tools: ["ask"] }, ({ call }) => call("ask", {question:"private"}));
  const page = await team.events({ timeoutMs: 1500 });
  assert.doesNotMatch(JSON.stringify(page), /private/);
  const [request] = team.pending();
  assert.equal(request.args.question, "private");
  request.args.question = "changed";
  assert.equal(team.pending()[0].args.question, "private");
  await assert.rejects(team.reply(request.callId, 42), /JSON object/);
  const replies = await Promise.all([team.reply(request.callId, { ok: true }), team.reply(request.callId, { ok: false })]);
  assert.deepEqual(replies, [true, false]);
  assert.deepEqual(await result, { ok:true });
  assert.deepEqual(team.pending(), []);
  const second = team.withTools({ actor: "second", tools: ["ask"] }, ({ call }) => call("ask", {question:"private"}));
  await assert.rejects(second, { code: "TIMEOUT" });
  assert.equal(await team.reply(2, { late:true }), false);
  assert.deepEqual(team.pending(), []);
  assert.deepEqual(team.scan().events.map(e => e.kind), ["call", "returned", "call", "cancelled"]);
});

test("REPL keeps a live member across decisions, recovers from an exception and releases its group at EOF", async () => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const commands = [
    'const g = await group({timeoutMs: 6000})',
    'g.tool("decide", {manual: true, schema: {ms:"integer"}})',
    'const turn = await g.start({agent:"fixture",actor:"reader",tools:["decide"],prompt:' +
       JSON.stringify(prompt(["decide", {ms:50}])) + '})',
    'await g.events({timeoutMs:2000})',
    'const [req] = g.pending()',
    'throw Error("deliberate")',
    'g.tool("verify", { run: ({ actor }) => ({ actor, safe: req.args.ms >= 100 }) })',
    'const verdict = await g.withTools({actor:"gateway", tools:["verify"]}, ({call})=>call("verify"))',
    'await g.reply(req.callId, verdict)',
    'console.log("VERDICT", JSON.stringify((await turn.wait()).parsed.replies[0].body))',
    'await g.wait()',
  ];
  const cli = spawn(process.execPath, [file("../bin/feat.mjs"), "repl"], { cwd: home, timeout: 10000 });
  const exit = once(cli, "close");
  let output = "";
  for (const stream of [cli.stdout, cli.stderr]) stream.on("data", d => output += d);
  cli.stdin.end(commands.join("\n") + "\n");
  assert.equal((await exit)[0], 0, output);
  assert.match(output, /deliberate/);
  assert.match(output, /VERDICT {"actor":"gateway","safe":false}/);
});
