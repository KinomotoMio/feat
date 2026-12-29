// Exercise the installed DeepSeek Harness through its ACP profile. The model
// endpoint, credentials, home directory and all MCP grants are local to this test.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const binary = process.env.FEAT_TEST_DSH;
const here = name => fileURLToPath(new URL(name, import.meta.url));

function reply(res, model, tool) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type, fields) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...fields }) + "\n\n");
  send("message_start", { message: {
    id: "msg_offline", type: "message", role: "assistant", model, content: [],
    stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 },
  } });
  send("content_block_start", { index: 0, content_block: tool
    ? { type: "tool_use", id: "call_local", name: tool, input: {} }
    : { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: tool
    ? { type: "input_json_delta", partial_json: JSON.stringify(tool.endsWith("__space_post")
      ? { topic: "cut", body: { at: 7683 }, expect: 0 } : { at: 7683 }) }
    : { type: "text_delta", text: "resolved locally" } });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } });
  send("message_stop", {});
  res.end();
}

test("DeepSeek Harness ACP routes scoped tools and resumes without the previous invitation", {
  skip: !binary && "set FEAT_TEST_DSH to an absolute dsh executable",
  timeout: 90000,
}, async t => {
  assert.ok(path.isAbsolute(binary));
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "feat-dsh-")));
  const cwd = path.join(home, "project");
  fs.mkdirSync(cwd);
  const calls = [];
  const server = http.createServer(async (req, res) => {
    if (req.url.split("?")[0] !== "/v1/messages") return res.writeHead(404).end();
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { model, messages, tools = [] } = JSON.parse(raw);
    const names = tools.map(tool => tool.name);
    const action = names.find(name => /__cut_on$|__space_post$/.test(name));
    const after = messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === "tool_result"));
    calls.push({ model, messages, names });
    reply(res, model, !after && action);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const env = {
    HOME: home, PATH: process.env.PATH, FEAT_HOME: path.join(home, ".feat"), FEAT_CORE: here("../target/debug/feat-core"),
    DSH_HOME: path.join(home, ".dsh"), DEEPSEEK_API_KEY: "local-test",
    DEEPSEEK_BASE_URL: "http://127.0.0.1:" + server.address().port,
  };
  const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
    [here("../bin/feat.mjs"), ...args], { env, cwd, timeout: 35000 })).stdout);
  await run("acp", "add", "deepseek", "--json", "--", binary, "--profile", "acp");
  const info = await run("acp", "probe", "deepseek", "--json");
  assert.equal(info.implementation, "deepseek-harness-acp");
  assert.equal(info.continue, "resume");
  const models = await run("models", "--agent", "deepseek", "--json");
  const selected = models.find(m => !m.isDefault && JSON.parse(m.id)[0] === "deepseek-official");
  assert.ok(selected);
  assert.equal(calls.length, 0);
  await assert.rejects(run("start", "untrusted", "--agent", "deepseek", "--read-only", "--json", "Read"), /read-only/);
  const cut = await run("run", "-e", `
    const g = await group({ timeoutMs: 25000 });
    const cuts = [];
    g.tool("cut_on", { schema: { at: "integer" }, run({actor}, {at}) {
      cuts.push({actor, at});
      return { receipt: "confirmed-local-cut" };
    } });
    g.tool("private_notes", { run() { throw new Error("not granted"); } });
    await g.start({actor:"editor", name:"cut", agent:"deepseek", mode:"provider-defined",
      model: ${JSON.stringify(selected.id)}, tools:["cut_on"], maxCalls:1, prompt:"Pick a cut"});
    const [result] = await g.wait();
    return { cuts, state: result.state, events: g.scan().events };
  `);
  assert.equal(cut.state, "completed");
  assert.deepEqual(cut.cuts, [{ actor: "editor", at: 7683 }]);
  assert.deepEqual(cut.events.map(e => e.kind), ["call", "returned"]);
  assert.ok(calls.some(c => c.model === JSON.parse(selected.id)[1] && JSON.stringify(c.messages).includes("confirmed-local-cut")));
  assert.ok(calls.every(c => !c.names.some(name => name.includes("private_notes"))));
  const events = (await run("events", "cut", "--json")).events;
  assert.ok(events.some(e => e.kind === "tool" && e.tool.endsWith("__cut_on") && e.status === "completed"));
  const previous = calls.length;
  const next = await run("send", "cut", "--wait", "--json", "Recall the cut");
  assert.equal(next.text, "resolved locally");
  assert.ok(calls.length > previous);
  assert.ok(calls.slice(previous).some(c => JSON.stringify(c.messages).includes("confirmed-local-cut")));
  assert.ok(calls.slice(previous).every(c => !c.names.some(name => name.includes("feat_group_"))));
  const post = await run("run", "-e", `
    const s = await space("reel", {timeoutMs:25000});
    await s.start({actor:"timing", agent:"deepseek", mode:"provider-defined", prompt:"Post a cut", grant:{topics:["cut"], maxPosts:1}});
    await s.wait();
    return s.latest("cut");
  `);
  assert.equal(post.actor, "timing");
  assert.deepEqual(post.body, { at: 7683 });
});
