import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"feat-provider-")));
const here = file => fileURLToPath(new URL(file,import.meta.url));
const bin = here("../bin/feat.mjs");
process.env.FEAT_HOME = cwd;
process.env.FEAT_CORE = here("../target/debug/feat-core");
process.env.FEAT_ACP = here("../target/debug/feat-acp");
process.on("exit",()=>fs.rmSync(cwd,{recursive:true,force:true}));
const command = [process.execPath,here("./fixtures/agent.mjs")];
fs.writeFileSync(path.join(cwd,"config.json"),JSON.stringify({acp:{providers:{
  local:{command,readOnly:true}, unrestricted:{command},
  native:{command:[process.env.FEAT_ACP,"--root",cwd,"--",here("../target/debug/examples/notes")]},
}}}));
const { start, thread, ask } = await import("../lib/threads.mjs");
const { Space } = await import("../lib/space.mjs");
const launch = (name,prompt,extra={})=>start({agent:"acp",name,prompt,cwd,provider:"local",...extra});
const wait = t=>t.wait({timeoutMs:5000,pollMs:20});

test("generic ACP filters other sessions and load history, refuses permission and cancels",async()=>{
  const first = await launch("demo","one");
  assert.equal((await wait(first)).text,"reply one");
  const later = thread(first.name);
  await later.send("two");
  assert.equal((await wait(later)).text,"reply two");
  assert.doesNotMatch(JSON.stringify(await later.peek()),/old history|foreign data/);
  await later.send("permission");
  assert.equal((await wait(later)).text,"no");
  await later.send("SLOW");
  await assert.rejects(later.steer("wrong"),/no portable/);
  assert.equal(await later.interrupt(),true);
  assert.equal((await later.result()).state,"interrupted");
  await assert.rejects(ask(first.name,"read?"),/read-only fork/);
  await assert.rejects(launch("fork","wrong",{from:first.name}),/text only/);
});

test("generic providers accept only the permissions and capabilities they declare",async()=>{
  await assert.rejects(launch("unknown","x",{provider:"bad"}),/configured/);
  await assert.rejects(launch("unsupported","x",{model:"x"}),/text only/);
  await assert.rejects(launch("sandbox","x",{sandbox:"read",provider:"unrestricted"}),/read-only policy/);
  await assert.rejects(launch("proto","x",{agent:"__proto__"}),/agent must/);
  assert.throws(()=>thread("sandbox"),/no thread/);
});

test("a configured ACP member can use a space under scoped credentials", async t=>{
  const space = await Space.open("dynamic");
  t.after(()=>space.close());
  const a = await space.start({agent:"local",actor:"guest",prompt:"POST",cwd});
  assert.equal((await a.status()).provider,"local");
  assert.equal((await a.status()).mode,"provider-declared-read-only");
  const result = (await space.wait())[0];
  assert.equal(result.parsed.actor,"guest");
  assert.equal((await space.latest("ready")).body.text,"POST");
});

test("CLI talks directly to a Rust ACP handler and refuses a fabricated continuation",async()=>{
  const out = execFileSync(process.execPath,[bin,"start","rust","hello","--agent","acp","--provider","native","--wait","--json"],{cwd,timeout:10000});
  const result = JSON.parse(out);
  assert.match(result.text,/Saved note #1/);
  await assert.rejects(thread("rust").send("again"),/did not advertise/);
});
