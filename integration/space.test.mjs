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
const cli = (...args) => execFileSync(process.execPath, [bin, ...args], { timeout: 10000, encoding:"utf8", stdio:"pipe" });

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
