// Minimal ACP peer for offline end-to-end tests. Never calls a model.
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import fs from "node:fs";

const write = message => console.log(JSON.stringify({ jsonrpc:"2.0", ...message }));
const update = (sessionId, text) => write({method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
let mount, running, answer;
const select = process.argv.includes("select");
const legacy = process.argv.includes("legacy");
let model = "small", effort = "low";
function catalog() {
  const options = ["small", "large"].map(value => ({ value, name: value.toUpperCase() }));
  if (legacy) return { models: { currentModelId: model, availableModels: options.map(o => ({ modelId: o.value, name: o.name })) } };
  if (!select) return {};
  return { configOptions: [
    { id: "engine", category: "model", type: "select", currentValue: model, options: [{ group: "local", name: "Local", options }] },
    { id: "level", category: "thought_level", type: "select", currentValue: effort,
      options: (model === "large" ? ["low", "high"] : ["low"]).map(value => ({ value, name: value })) },
  ] };
}

async function viaMcp(text) {
  const child = spawn(mount.command,mount.args,{env:{...process.env,...Object.fromEntries(mount.env.map(e=>[e.name,e.value]))}});
  const it = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  async function call(id,method,params) {
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params}) + "\n");
    return JSON.parse((await it.next()).value).result;
  }
  try {
    await call(1,"initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"fixture",version:"0"}});
    if (text.startsWith("CALL ")) {
      const { tools } = await call(2,"tools/list",{});
      const replies = [];
      for (const params of JSON.parse(text.slice(5))) {
        const response = await call(3 + replies.length, "tools/call", params);
        replies.push({error: response.isError, body: response.structuredContent});
      }
      return {tools, replies};
    }
    const out = await call(2,"tools/call",{name:"space_post",arguments:{topic:"ready",body:{text}}});
    return out.structuredContent;
  } finally { child.stdin.end(); }
}

createInterface({input:process.stdin}).on("line", async line => {
  const {id,method,params:p,result} = JSON.parse(line);
  const ok = result=>write({id,result});
  if (!method) return answer?.(result);
  if (method === "initialize" && process.argv.includes("stall")) return;
  if (method === "initialize") return ok({protocolVersion:1,agentCapabilities:{loadSession:true,promptCapabilities:{image:select},sessionCapabilities:{close:{}}}});
  if (method === "session/new" || method === "session/load" || method === "session/resume") {
    mount = p.mcpServers?.[0];
    if (method === "session/load") update(p.sessionId,"old history");
    return ok({sessionId:p.sessionId ?? randomUUID(), ...catalog()});
  }
  if (select && method === "session/set_config_option") {
    if (p.configId === "engine") model = p.value;
    if (p.configId === "level" && model === "large") effort = p.value;
    return ok(catalog());
  }
  if (legacy && method === "session/set_model") {
    model = p.modelId;
    return ok({});
  }
  if (method === "session/cancel") {
    if (process.env.DELAY_CANCEL_MS) await new Promise(resolve => setTimeout(resolve, Number(process.env.DELAY_CANCEL_MS)));
    if (process.env.CANCEL_MARKER) fs.writeFileSync(process.env.CANCEL_MARKER,"stopped");
    return running?.({stopReason:"cancelled"});
  }
  if (["session/close","session/set_mode"].includes(method)) return ok({});
  if (method !== "session/prompt") return write({id,error:{code:-32601,message:"unsupported method"}});
  const text = p.prompt.at(-1).text.split("\n").at(-1);
  const say = response=>{update(p.sessionId,response);ok({stopReason:"end_turn"});};
  if (text === "options") return say(JSON.stringify({ model, effort, image: p.prompt[0]?.mimeType }));
  if (text === "plan") {
    write({ method: "session/update", params: { sessionId:p.sessionId, update:{sessionUpdate:"plan",
      entries: [{content:"check files", status:"in_progress", priority:"medium"}]} } });
    return say("done");
  }
  if (mount && (text.startsWith("POST") || text.startsWith("CALL "))) {
    const response = await viaMcp(text);
    if (!text.includes("SLOW")) return say(JSON.stringify(response));
  }
  if (text.includes("SLOW")) {
    running = ok;
    update(p.sessionId,"started");
    return;
  }
  if (text === "permission" || text === "silent refusal") {
    answer = response=>text === "permission" ? say(response.outcome.optionId ?? response.outcome.outcome) : ok({stopReason:"end_turn"});
    return write({id:99,method:"session/request_permission",params:{sessionId:p.sessionId,
      toolCall:{toolCallId:"1",kind:"execute",title:"dangerous"},options:[{optionId:"yes",name:"Allow",kind:"allow_once"},{optionId:"no",name:"No",kind:"reject_once"}]}});
  }
  update("not-this-session","foreign data");
  update(p.sessionId, "reply ");
  say(text);
});
