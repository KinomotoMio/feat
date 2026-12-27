import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawn } from "node:child_process";
import { once, EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { client, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"feat-acp-")));
const file = path.join(root,"fixture.mjs");
const here = relative => fileURLToPath(new URL(relative, import.meta.url));
const env = {
  ...process.env, FEAT_HOME: root, FEAT_CORE: here("../target/debug/feat-core"), FEAT_ACP: here("../target/debug/feat-acp"),
};
process.on("exit", () => fs.rmSync(root,{recursive:true,force:true}));
fs.writeFileSync(path.join(root,"config.json"),JSON.stringify({agy:{command:[process.execPath,here("./fixtures/agent.mjs")]}}));
fs.writeFileSync(file,`
  const s = await space("run-" + input.sessionId);
  const event = await s.post("editor", { prompt:input.prompt, turn:input.turn });
  console.log("script logs are not protocol messages");
  emit("turn " + input.turn + " / " + event.seq + " ");
  if (input.prompt === "slow") {
    await new Promise(resolve => signal.addEventListener("abort", resolve, {once:true}));
    return;
  }
  if (input.prompt === "fail") throw new Error("broken script");
  return input.prompt;
`);

async function connect(t,args = ["--script",file], extra = {}) {
  const native = args === "native";
  const command = native ? [env.FEAT_ACP, "--root", root, "--", here("../target/debug/examples/notes")]
    : [process.execPath,here("../bin/feat.mjs"),"acp","-C",root,...args];
  const child = spawn(command[0],command.slice(1),{env:{...env,...extra},stdio:["pipe","pipe","pipe"]});
  const output = [], receive = new EventEmitter();
  let stderr = "";
  child.stderr.on("data", chunk=>{ stderr += chunk; });
  const stream = ndJsonStream(Writable.toWeb(child.stdin),Readable.toWeb(child.stdout));
  const connection = client({name:"feat-test"}).onNotification("session/update",({params})=>{
    output.push(params);
    receive.emit(params.sessionId,params.update);
  }).connect(stream);
  const closed = once(child,"exit");
  const kill = () => child.kill("SIGKILL");
  t.signal.addEventListener("abort",kill);
  t.after(async () => {
    t.signal.removeEventListener("abort",kill);
    child.stdin.end();
    const timeout = setTimeout(kill,3000);
    const [code] = await closed;
    clearTimeout(timeout);
    connection.close();
    assert.equal(code,0,stderr);
  });
  const {agent} = connection;
  const hello = await agent.request("initialize",{protocolVersion:PROTOCOL_VERSION,clientInfo:{name:"test",version:"0"},clientCapabilities:{}});
  assert.equal(hello.protocolVersion,1);
  assert.equal(hello.agentInfo.name,"feat");
  assert.ok(hello.agentCapabilities.sessionCapabilities.close);
  const open = async(params={})=>(await agent.request("session/new",{cwd:root,mcpServers:[],...params})).sessionId;
  const prompt = (sessionId,text)=>agent.request("session/prompt",{sessionId,prompt:[{type:"text",text}]});
  const chunks = id => output.filter(r=>r.sessionId === id).map(r=>r.update.content.text);
  return {agent,open,prompt,chunks,receive,child};
}

test("official ACP client sees ordered chunks, durable turns and independent sessions", {timeout:12000},async t=>{
  const {open,prompt,chunks,agent} = await connect(t);
  const a = await open(), b = await open();
  assert.notEqual(a,b);
  const text = '"; throw Error("must stay data") // 中文';
  const result = await Promise.all([prompt(a,text),prompt(b,"second")]);
  assert.deepEqual(result.map(r=>r.stopReason),["end_turn","end_turn"]);
  assert.deepEqual(chunks(a),["turn 1 / 1 ",text]);
  assert.deepEqual(chunks(b),["turn 1 / 1 ","second"]);
  await prompt(a,"again");
  assert.deepEqual(chunks(a).slice(-2),["turn 2 / 2 ","again"]);
  await agent.request("session/close",{sessionId:a});
  await assert.rejects(prompt(a,"after close"));
});

test("ACP rejects untrusted mounts, paths, competing prompts and unsupported input", {timeout:12000},async t=>{
  const {open,prompt,agent,receive} = await connect(t);
  await assert.rejects(open({cwd:path.dirname(root)}));
  await assert.rejects(open({cwd:"."}));
  await assert.rejects(open({mcpServers:[{name:"arbitrary",command:"untrusted",args:[],env:[]}]}));
  const a = await open();
  await assert.rejects(prompt(a,"  "));
  await assert.rejects(agent.request("session/prompt",{sessionId:a,prompt:[{type:"image",mimeType:"image/png",data:"AA=="}]}));
  const first = once(receive,a);
  const pending = prompt(a,"slow");
  await first;
  const other = await open();
  assert.equal((await prompt(other,"while waiting")).stopReason, "end_turn");
  await assert.rejects(prompt(a,"duplicate"));
  await agent.notify("session/cancel",{sessionId:a});
  assert.equal((await pending).stopReason,"cancelled");
  await assert.rejects(prompt(a,"fail"));
  assert.equal((await prompt(a,"recovered")).stopReason,"end_turn");
});

test("an editor can continue a read-only hosted session", {timeout:12000},async t=>{
  const {open,prompt,chunks} = await connect(t,["--agent","agy"]);
  const id = await open();
  assert.equal((await prompt(id,"one")).stopReason,"end_turn");
  assert.equal((await prompt(id,"two")).stopReason,"end_turn");
  assert.equal(chunks(id).join(""),"reply onereply two");
});

test("a handler deadline ends only the affected turn", {timeout:12000},async t=>{
  const {open,prompt} = await connect(t,["--script",file,"--timeout","1s"]);
  const session = await open();
  await assert.rejects(prompt(session,"slow"));
  assert.equal((await prompt(session,"after timeout")).stopReason,"end_turn");
});

test("a native Rust ACP handler can use the journal without Node in the agent process", {timeout:12000},async t=>{
  const {open,prompt,chunks} = await connect(t,"native");
  const session = await open();
  await prompt(session,"one");
  await prompt(session,"two");
  assert.deepEqual(chunks(session),[1,2].map(n=>"Saved note #"+n+" in notes-"+session+"."));
});

test("a delayed hosted cancellation drains before the editor can continue", {timeout:15000}, async t=>{
  const {open,agent,prompt,receive} = await connect(t,["--agent","agy"],{DELAY_CANCEL_MS:"4000"});
  const id = await open();
  const ready = once(receive,id);
  const job = prompt(id,"SLOW");
  await ready;
  await agent.notify("session/cancel",{sessionId:id});
  assert.equal((await job).stopReason,"cancelled");
  assert.equal((await prompt(id,"next")).stopReason,"end_turn");
});

test("editor EOF still cancels the detached provider", {timeout:12000},async t=>{
  const {setTimeout:delay} = await import("node:timers/promises");
  const marker = path.join(root,"eof-cancelled");
  const {open,prompt,receive,child} = await connect(t,["--agent","agy"],{CANCEL_MARKER:marker});
  const id = await open();
  const ready = once(receive,id);
  const job = prompt(id,"SLOW").catch(()=>null);
  await ready;
  child.stdin.end();
  for(let n=0;n<100&&!fs.existsSync(marker);n++) await delay(50);
  assert.equal(fs.readFileSync(marker,"utf8"),"stopped");
  await job;
});
