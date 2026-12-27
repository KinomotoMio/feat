import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const home = process.env.FEAT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "feat-space-"));
process.env.FEAT_CORE = fileURLToPath(new URL("../target/debug/feat-core", import.meta.url));
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));
const { Space, trace } = await import("../lib/space.mjs");
const { watch } = await import("../lib/watch.mjs");
const { EventSource } = await import("../lib/events.mjs");
const bin = fileURLToPath(new URL("../bin/feat.mjs", import.meta.url));
const cli = (...args) => execFileSync(process.execPath, [bin, ...args], { timeout: 10000, maxBuffer: 16 * 1024 * 1024, encoding:"utf8", stdio:"pipe" });

test("Code Mode closes on return and throw, and a new epoch reads the original trace", () => {
  const once = 'const s=await space("stable"); return await s.post("plan",{x:1},{id:"key",expect:0})';
  const first = JSON.parse(cli("run","-e",once));
  assert.throws(() => cli("run","-e",'const s=await space("stable"); await s.post("next",2); throw Error("boom")'), /boom/);
  assert.deepEqual(JSON.parse(cli("run","-e",once)),first);
  const events = JSON.parse(cli("trace","stable","--json"));
  assert.deepEqual(events.map(e => e.epoch),[1,2]);
  assert.equal(JSON.parse(cli("trace","stable","--after","1","--jsonl")).body, 2);
  assert.throws(() => cli("trace","../other"), /space name/);
  assert.throws(() => cli("trace","unknown"), /no space/);
  assert.throws(() => cli("run","-e",'await space("stable",{maxMembrs:1})'), /unknown field/);
});

test("conditional appends, concurrent traces and long reads share one host without head-of-line blocking", async t => {
  const s = await Space.open("loop");
  t.after(() => s.close());
  await assert.rejects(Space.open("loop"), { code:"BUSY" });
  const waiting = s.events({timeoutMs:3000,topic:"signal"});
  const cases = await Promise.allSettled(Array.from({length:16},(_,i)=>s.post("claim",i,{expect:0})));
  assert.equal(cases.filter(r=>r.status==="fulfilled").length,1);
  assert.ok(cases.filter(r=>r.reason).every(r=>r.reason.code==="CONFLICT" && r.reason.actual===1));
  await s.post("signal",true,{refs:[1]});
  assert.equal((await waiting).events[0].seq,2);
  assert.equal((await s.latest("claim")).seq,1);
  assert.equal((await trace("loop")).length,2);
  await Promise.all(Array.from({length:150},(_,i)=>s.post("many",i)));
  assert.equal((await trace("loop")).length,152);
  await assert.rejects(s.post("oversize","a".repeat(270000)),/exceeds/);
  assert.equal((await s.scan({after:152})).events.length,0);
});

class FakeTurn extends EventSource {
  name = "one";
  entry = {name:this.name, id:"test", agent:"codex"};
  live = 0;
  done = true;
  pollInterval() { return 10000; }
  subscribe() { this.live++; return () => this.live--; }
  snapshot() {
    return {turnId:"turn1",steps:[{kind:"message",text:"hi"}],result:this.done ? {state:"completed"} : null};
  }
}

test("watch resumes after an arbitrary yield, drains all posts and releases subscriptions on break", async t => {
  const s = await Space.open("cursor");
  t.after(() => s.close());
  for (let i=0;i<5;i++) await s.post("data",i);
  const turn = new FakeTurn();
  const rows = [];
  for await (const row of watch([turn,s])) {
    rows.push(row);
    if (rows.length === 2) break;
  }
  assert.equal(turn.live,0);
  const after = rows.at(-1).cursor;
  for await (const row of watch([s,turn],{after})) rows.push(row);
  assert.deepEqual(rows.filter(r=>r.source==="thread:one").map(r=>r.event.kind),["started","message","result"]);
  assert.deepEqual(rows.filter(r=>r.source==="space:cursor").map(r=>r.event.seq),[1,2,3,4,5]);
  assert.equal(turn.live,0);
  await assert.rejects(watch([turn],{after}).next(), /different sources/);
  await assert.rejects(watch([s,s]).next(),/duplicate/);
  turn.done = false;
  for await (const row of watch([turn,s],{timeoutMs:120})) assert.ok(row.cursor);
  assert.equal(turn.live,0);
});

test("watch cancellation and bad peer cursors detach quiet readers", async t => {
  const s = await Space.open("quiet");
  t.after(() => s.close());
  const control = new AbortController();
  const iter = watch([s],{signal:control.signal});
  const promise = iter.next();
  control.abort();
  assert.equal((await promise).done,true);
  const turn = new FakeTurn();
  turn.done = false;
  const slow = watch([s,turn]);
  await slow.next();
  await slow.return();
  assert.equal(turn.live,0);
  const broken = Buffer.from(JSON.stringify({"space:quiet":200,"thread:one":null})).toString("base64url");
  await assert.rejects(async () => { for await (const row of watch([turn,s],{after:broken})) void row; },/journal length/);
  assert.equal(turn.live,0);
});

const fixture = fileURLToPath(new URL("./fixtures/agent.mjs", import.meta.url));
fs.writeFileSync(path.join(home,"config.json"),JSON.stringify({
  agy:{command:[process.execPath,fixture]},
  acp:{providers:{blocked:{command:[process.execPath,fixture,"stall"],readOnly:true}}},
}));

test("admitted agents post via real MCP, retire, and release capacity for later admissions", async t => {
  const s = await Space.open("roster",{maxConcurrent:1,maxMembers:2});
  t.after(()=>s.close());
  const first = s.start({actor:"a",agent:"agy",prompt:"POST SLOW",cwd:home});
  const waiting = s.wait();
  const actor = await first;
  const posted = await s.events({timeoutMs:4000});
  assert.equal(posted.events[0].actor,"a");
  assert.deepEqual((await s.status()).active,["a"]);
  await assert.rejects(s.start({actor:"b",agent:"agy",prompt:"POST",cwd:home}), {code:"LIMIT"});
  await actor.interrupt();
  assert.equal((await waiting)[0].state,"interrupted");
  assert.deepEqual((await s.status()).retired,["a"]);
  await s.start({actor:"b",agent:"agy",prompt:"POST",cwd:home});
  const both = await s.wait();
  assert.equal(both[1].parsed.actor,"b");
  assert.deepEqual((await s.status()).retired,["a","b"]);
  await assert.rejects(s.start({actor:"c",agent:"agy",prompt:"POST",cwd:home}),{code:"LIMIT"});
});

test("killing a Code Mode host cancels its hosted member and leaves the journal recoverable", {timeout:15000}, async t=>{
  const {spawn} = await import("node:child_process");
  const {once} = await import("node:events");
  const {setTimeout:delay} = await import("node:timers/promises");
  const {createInterface} = await import("node:readline");
  const marker = path.join(home,"cancellation");
  const script = 'const s=await space("orphan");await s.start({actor:"peer",agent:"agy",prompt:"POST SLOW"});await s.events({timeoutMs:3000});console.log("ready");await s.wait()';
  const cli = spawn(process.execPath,[bin,"run","-e",script],{cwd:home,env:{...process.env,CANCEL_MARKER:marker},stdio:["ignore","pipe","inherit"]});
  t.after(()=>cli.kill());
  const ready = await createInterface({input:cli.stdout})[Symbol.asyncIterator]().next();
  assert.equal(ready.value,"ready");
  cli.kill("SIGKILL");
  await once(cli,"exit");
  for(let i=0;i<100 && !fs.existsSync(marker);i++) await delay(50);
  assert.equal(fs.readFileSync(marker,"utf8"),"stopped");
  const next = await Space.open("orphan");
  t.after(()=>next.close());
  assert.equal(next.epoch,2);
  assert.equal((await next.latest("ready")).actor,"peer");
});

test("failed starts release capacity and do not poison the replacement's wait",async t=>{
  const s = await Space.open("retry",{maxMembers:2,maxConcurrent:1});
  t.after(()=>s.close());
  await assert.rejects(s.start({agent:"wrong",actor:"missing",prompt:"test",cwd:home}),/agent must/);
  await s.start({agent:"agy",actor:"working",prompt:"POST",cwd:home});
  const results = await s.wait();
  assert.equal(results.length,1);
  assert.equal(results[0].state,"completed");
});

test("closing a run aborts a stalled provider handshake before its startup timeout", {timeout:5000},async()=>{
  const {setTimeout:delay} = await import("node:timers/promises");
  const s = await Space.open("handshake");
  const opening = s.start({agent:"acp",provider:"blocked",actor:"stuck",prompt:"test",cwd:home});
  const aborted = assert.rejects(opening,/abort/i);
  await delay(300);
  await s.close();
  await aborted;
});

test("the landing page quickstart handles contention offline", () => {
  const events = JSON.parse(cli("run", fileURLToPath(new URL("../examples/hello.mjs", import.meta.url))));
  assert.deepEqual(events.map(e => e.topic), ["claim", "next"]);
  assert.deepEqual(events[1].refs, [1]);
});

test("native long reads are bounded and abort frees their slots without interrupting writes", async t => {
  const s = await Space.open("cancel");
  t.after(() => s.close());
  const requests = Array.from({ length: 128 }, () => {
    const controller = new AbortController();
    const read = s.events({ timeoutMs: 12000, signal: controller.signal, topic: "later" });
    return { controller, aborted: assert.rejects(read, { name: "AbortError" }) };
  });
  await assert.rejects(s.events({ timeoutMs: 12000 }), { code: "LIMIT" });
  for (const { controller } of requests) controller.abort();
  await Promise.all(requests.map(r => r.aborted));
  const read = s.events({ timeoutMs: 5000, topic: "later" });
  const posted = await s.post("later", { ok: true });
  assert.deepEqual((await read).events, [posted]);
  const already = AbortSignal.abort();
  await assert.rejects(s.events({ signal: already }), { name: "AbortError" });
  assert.deepEqual((await s.scan()).events, [posted]);
});

test("a rejected invitation racing wait belongs to start, not to admitted turns", async t => {
  const s = await Space.open("parallel-failure", { maxMembers: 2 });
  t.after(() => s.close());
  const accepted = s.start({ actor: "peer", agent: "agy", prompt: "POST", cwd: home });
  const failed = assert.rejects(s.start({ actor: "bad", agent: "missing", prompt: "test", cwd: home }), /agent must/);
  const [member, , results] = await Promise.all([accepted, failed, s.wait()]);
  assert.deepEqual(results.map(r => r.name), [member.name]);
  assert.equal(results[0].state, "completed");
  assert.deepEqual((await s.status()).retired, ["bad", "peer"]);
});

test("closing and aborting quiet streams detach while direct reads report the reason", async t => {
  const s = await Space.open("quiet-close");
  t.after(() => s.close());
  const abort = new AbortController();
  const iterator = s.stream({ signal: abort.signal });
  const cancelled = iterator.next();
  await s.status();
  abort.abort();
  assert.equal((await cancelled).done, true);

  const closed = s.stream().next();
  const longRead = assert.rejects(s.events({ timeoutMs: 4000 }), { code: "CLOSED" });
  await s.status();
  await Promise.all([s.close(), s.close(), longRead]);
  assert.equal((await closed).done, true);
  await assert.rejects(s.post("late", {}), { code: "CLOSED" });
});

test("a quiet stream stops normally at the run deadline", { timeout: 5000 }, async () => {
  const s = await Space.open("quiet-expiry", { timeoutMs: 125 });
  try { assert.equal((await s.stream().next()).done, true); }
  finally { await s.close(); }
});

test("Code Mode preserves strict script semantics and lets scripts shadow added helpers", async () => {
  const { runCode } = await import("../lib/script.mjs");
  const result = await runCode('"use strict"; const watch = 1, space = 2; return [this === undefined, watch + space]');
  assert.deepEqual(result, [true, 3]);
});

test("the last thread can finish after a watched space has already closed", async () => {
  const s = await Space.open("mixed-close");
  try {
    const events = [];
    for await (const row of watch([s, new FakeTurn()])) {
      events.push(row.event.kind);
      if (events.length === 1) await s.close();
    }
    assert.deepEqual(events, ["started", "message", "result"]);
  } finally { await s.close(); }
});

test("wait includes a late admission even when its initial roster was already running", { timeout: 9000 }, async t => {
  const s = await Space.open("late-invite", { maxMembers: 2, maxConcurrent: 2 });
  t.after(() => s.close());
  const first = await s.start({ actor: "first", agent: "agy", prompt: "POST SLOW", cwd: home });
  await s.events({ timeoutMs: 2000 });
  const waiting = s.wait();
  // Hold the existing member until the new one has entered. The waiter
  // took its first snapshot before this second invitation was issued.
  const late = await s.start({ actor: "late", agent: "agy", prompt: "POST", cwd: home });
  await first.interrupt();
  const results = await waiting;
  assert.deepEqual(results.map(r => r.name), [first.name, late.name]);
  assert.deepEqual(results.map(r => r.state), ["interrupted", "completed"]);
});

test("trace --html includes a bounded slice of the named journal, with original sequence numbers", () => {
  cli("run", "-e", 'const s=await space("listen"); await s.post("a",1); await s.post("b","</script>",{refs:[1]})');
  const html = cli("trace", "listen", "--after", "1", "--html");
  assert.ok(html.trimEnd().endsWith("</html>"));
  const data = JSON.parse(html.match(/<script type="application\/json" id="sessions">(.*?)<\/script>/s)[1]);
  assert.equal(data.sessions[2].name, "listen");
  assert.deepEqual(data.sessions[2].events, JSON.parse(cli("trace","listen","--after","1","--json")));
  assert.throws(() => cli("trace","listen","--after","2","--html"), /No journal posts/);
  assert.throws(() => cli("trace","listen","--json","--html"), /single output format/);
  assert.throws(() => cli("list","--html"), /requires trace/);
});
