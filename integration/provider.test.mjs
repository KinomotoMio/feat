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
  selectable:{command:[...command,"select"]}, older:{command:[...command,"legacy"]},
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
  await assert.rejects(launch("fork","wrong",{from:first.name}),/cannot fork/);
});

test("generic providers accept only the permissions and capabilities they declare",async()=>{
  await assert.rejects(launch("unknown","x",{provider:"bad"}),/configured/);
  await assert.rejects(launch("unsupported","x",{model:"x"}),/did not advertise a selectable model/);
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

test("ACP uses advertised model and effort options, including grouped choices, on start and send", async () => {
  const image = path.join(cwd, "input.png");
  fs.writeFileSync(image, "fixture-image-contents");
  const args = { cwd, encoding: "utf8", timeout: 10000 };
  const models = JSON.parse(execFileSync(process.execPath, [bin, "models", "--agent", "selectable", "--json"], args));
  assert.deepEqual(models.map(m => [m.id, m.isDefault]), [["small", true], ["large", false]]);
  const t = await start({ name: "multimodal", agent: "selectable", prompt: "options", model: "large", effort: "high", images: [image], cwd });
  assert.deepEqual((await wait(t)).parsed, { model: "large", effort: "high", image: "image/png" });
  const dir = path.join(cwd, "acp", t.id);
  for (const file of fs.readdirSync(dir))
    assert.ok(!fs.readFileSync(path.join(dir, file), "utf8").includes(fs.readFileSync(image).toString("base64")));
  await t.send("options");
  assert.deepEqual((await wait(t)).parsed, { model: "large", effort: "high" });
  await t.send("options", { model: "small", images: [image] });
  assert.deepEqual((await wait(t)).parsed, { model: "small", effort: "low", image: "image/png" });
  const legacy = await start({ name:"first-gen", agent:"older", prompt:"options", model:"large", cwd });
  assert.equal((await wait(legacy)).parsed.model, "large");
  await assert.rejects(launch("image-denied", "options", {images:[image]}), /did not advertise image/);
  await assert.rejects(launch("invalid-model", "options", {provider:"selectable",model:"unknown"}), /has no model/);
  await assert.rejects(launch("invalid-effort", "options", {provider:"selectable",effort:"high"}), /no thought_level/);
});

test("ACP plans and rejected permissions are visible even if a provider ends silently", async () => {
  const t = await launch("planning", "plan");
  await wait(t);
  assert.match((await t.events()).events.find(e => e.kind === "plan").text, /check files/);
  await t.send("silent refusal");
  const result = await wait(t);
  assert.equal(result.state, "failed");
  assert.match(result.error, /needed approval.*dangerous/);
  assert.ok((await t.events()).events.some(e => e.kind === "tool" && e.status === "denied"));
});

test("space prompts describe the actual grant, standalone prompts remain untouched", async t => {
  const plain = await launch("standalone", "Read this source.");
  await wait(plain);
  const input = async member => (await member.peek()).steps.find(s => s.kind === "input").text;
  assert.equal(await input(plain), "Read this source.");
  const s = await Space.open("permissions", { maxPosts: 3 });
  t.after(() => s.close());
  const open = (actor, options = {}) => s.start({ actor, agent: "local", prompt: "Read this source.", cwd, ...options });
  const writer = await open("writer", { grant: { topics: ["finding"], maxPosts: 1 } });
  const reader = await open("reader", { grant: { topics: [] } });
  const normal = await open("normal");
  await s.wait();
  assert.match(await input(writer), /You may post once on "finding" only\./);
  assert.match(await input(reader), /This space is read-only for you/);
  assert.doesNotMatch(await input(reader), /space_post/);
  assert.match(await input(normal), /You may post up to 3 times\./);
  for (const turn of [writer, reader, normal]) {
    const prompt = await input(turn);
    assert.ok(prompt.endsWith("\n\nRead this source."));
    assert.doesNotMatch(prompt, /FEAT_SPACE|space_read\(|body \(object\)|Bebop/);
  }
  await assert.rejects(open("implicit", { agent: "unrestricted" }), /read-only policy/);
  await assert.rejects(open("both", { agent: "unrestricted", mode:"provider-defined", sandbox:"read" }), /either/);
  const explicit = await open("explicit", { agent: "unrestricted", mode: "provider-defined" });
  assert.equal((await wait(explicit)).mode, "provider-defined");
});

test("MCP lists the writable topics, hides unusable tools and still enforces writes", async t => {
  const s = await Space.open("catalog");
  t.after(() => s.close());
  const inspect = async (actor, grant, topic) => {
    const prompt = "CALL " + JSON.stringify([
      { name: "space_post", arguments: { topic, body: { accepted: false } } },
      { name: "space_read", arguments: {} },
    ]);
    const turn = await s.start({ actor, grant, agent: "local", prompt, cwd });
    const { tools, replies } = (await wait(turn)).parsed;
    assert.ok(replies[0].error);
    assert.deepEqual(tools.find(t => t.name === "space_read").inputSchema.properties.topic.enum, undefined);
    return { tools, remaining: replies[1].body.run.remainingPosts };
  };
  for (const [id, grant] of [{ topics: [] }, { maxPosts: 0 }].entries()) {
    const { tools, remaining } = await inspect("reader" + id, grant, "ready");
    assert.deepEqual(tools.map(t => t.name), ["space_read", "space_latest"]);
    assert.equal(remaining, 0);
  }
  const { tools, remaining } = await inspect("writer", { topics: ["note", "answer", "note"], maxPosts: 2 }, "other");
  assert.deepEqual(tools.find(t => t.name === "space_post").inputSchema.properties.topic.enum, ["answer", "note"]);
  assert.equal(remaining, 2);
  assert.deepEqual((await s.scan()).events, []);
});
