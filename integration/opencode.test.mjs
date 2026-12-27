// Optional black-box test of a real ACP executable with an isolated home,
// a loopback model, and the actual MCP bridge. No credentials or remote model.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const binary = process.env.FEAT_TEST_OPENCODE;
const here = name => fileURLToPath(new URL(name, import.meta.url));

test("OpenCode ACP selects a model, streams, resumes, cancels and uses both journal and custom MCP tools", {
  skip: !binary && "set FEAT_TEST_OPENCODE to an absolute OpenCode 1.x executable",
  timeout: 90000,
}, async t => {
  assert.ok(path.isAbsolute(binary));
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "feat-oc-")));
  const cwd = path.join(home, "project");
  fs.mkdirSync(cwd);
  const calls = [];
  let release;
  const gotPrefix = new Promise(resolve => { release = resolve; });
  const server = http.createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { model, messages, tools = [] } = JSON.parse(raw);
    const post = tools.find(tool => tool.function.name.endsWith("_space_post"));
    const custom = tools.find(tool => tool.function.name.endsWith("_bid"));
    const afterTool = messages.at(-1).role === "tool";
    calls.push({ model, messages, tools: tools.map(t => t.function.name), topics: post?.function.parameters?.properties?.topic?.enum });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta, finish_reason = null) => res.write("data: " + JSON.stringify({
      id: "chatcmpl-local", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + "\n\n");
    send({ role: "assistant" });
    if ((post || custom) && !afterTool) {
      const args = custom ? { amount: 4 } : { topic: "ready", body: { source: "OpenCode" }, expect: 0 };
      send({ tool_calls: [{ index: 0, id: "call_local", type: "function",
        function: { name: (custom ?? post).function.name, arguments: JSON.stringify(args) } }] });
      send({}, "tool_calls");
    } else {
      send({ content: "part" });
      if (model === "large" && JSON.stringify(messages.at(-1)).includes("Hold for cancel")) return;
      if (model === "large") await Promise.race([gotPrefix, delay(12000, null, { ref: false })]);
      send({ content: afterTool ? " posted" : " two" });
      send({}, "stop");
    }
    res.end("data: [DONE]\n\n");
  });
  t.after(() => {
    release();
    server.closeAllConnections();
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  fs.writeFileSync(path.join(cwd, "opencode.json"), JSON.stringify({
    enabled_providers: ["mock"], model: "mock/tiny", small_model: "mock/tiny",
    provider: { mock: {
      npm: "@ai-sdk/openai-compatible", name: "Test",
      options: { baseURL: "http://127.0.0.1:" + server.address().port + "/v1", apiKey: "local-test" },
      models: { tiny: { name: "Tiny" }, large: { name: "Large", attachment: true, modalities: { input: ["text", "image"], output: ["text"] } } },
    } },
    permission: { "*": "deny", "feat_space_*": "allow", "feat_group_*": "allow" }, share: "disabled", autoupdate: false,
  }));
  const env = {
    HOME: home, PATH: process.env.PATH, FEAT_HOME: path.join(home, ".feat"), FEAT_CORE: here("../target/debug/feat-core"),
    OPENCODE_DISABLE_MODELS_FETCH: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_CLAUDE_CODE: "1",
    OPENCODE_DISABLE_SHARE: "1", OPENCODE_DISABLE_DEFAULT_PLUGINS: "1", OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
  };
  const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
    [here("../bin/feat.mjs"), ...args], { env, cwd, timeout: 35000 })).stdout);
  await run("acp", "add", "oc", "--json", "--declares-read-only", "--", binary, "acp", "--pure");
  assert.equal((await run("acp", "probe", "oc", "--json")).continue, "resume");
  const models = await run("models", "--agent", "oc", "--json");
  assert.equal(models.find(m => m.isDefault).id, "mock/tiny");
  assert.equal(calls.length, 0);
  const image = path.join(cwd, "pixel.png");
  fs.writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
  await run("start", "check", "--agent", "oc", "-m", "mock/large", "-i", image, "--read-only", "First input", "--json");
  const events = await run("run", "-e", `
    const t = thread("check");
    for await (const e of t.stream({timeoutMs: 15000})) if (e.kind === "message") return e;
    throw new Error("missing first chunk: " + JSON.stringify(await t.result()));
  `);
  release();
  assert.equal(events.text, "part");
  const rest = await run("run", "-e", `
    const output = [];
    for await (const e of thread("check").stream({after: ${JSON.stringify(events.cursor)}, timeoutMs: 15000})) output.push(e);
    return output;
  `);
  assert.ok(rest.some(e => e.kind === "message" && e.append && e.text === " two"));
  assert.equal(rest.at(-1).result.text, "part two");
  assert.ok(calls.some(c => c.model === "large" && JSON.stringify(c.messages).includes("data:image/png;base64,")));
  const second = await run("send", "check", "Second input", "--wait", "--timeout", "20s", "--json");
  assert.equal(second.text, "part two");
  assert.ok(calls.some(c => c.model === "large" && c.messages.some(m => m.role === "assistant")));
  await run("send", "check", "Hold for cancel", "--json");
  const interrupted = await run("run", "-e", `
    const t = thread("check");
    for await (const e of t.stream({timeoutMs: 10000})) {
      if (e.kind !== "message") continue;
      if (!await t.interrupt()) throw new Error("turn already ended");
      return t.result();
    }
    throw new Error("no progress before cancellation");
  `);
  assert.equal(interrupted.state, "interrupted");
  const post = await run("run", "-e", `
    const s = await space("team", {timeoutMs: 25000});
    await s.start({actor:"review", agent:"oc", prompt:"Post a result", grant:{topics:["ready"]}});
    await s.wait();
    return s.latest("ready");
  `);
  assert.equal(post.actor, "review");
  assert.deepEqual(post.body, { source: "OpenCode" });
  const writers = calls.filter(c => c.tools.some(name => name.endsWith("_space_post")));
  assert.ok(writers.length > 0);
  assert.ok(writers.every(c => JSON.stringify(c.topics) === '["ready"]'));

  const observer = await run("run", "-e", `
    const s = await space("team", { timeoutMs: 25000 });
    await s.start({ actor: "observer", agent: "oc", prompt: "Observe the result", grant: { maxPosts: 0 } });
    return (await s.wait())[0].state;
  `);
  assert.equal(observer, "completed");
  const readers = calls.filter(c => JSON.stringify(c.messages).includes("Observe the result"));
  // OpenCode also sends the prompt to its title generator without tools.
  assert.ok(readers.every(c => !c.tools.some(name => name.endsWith("_space_post"))));
  assert.ok(readers.some(c => c.tools.some(name => name.endsWith("_space_read")) &&
    c.tools.some(name => name.endsWith("_space_latest")) &&
    JSON.stringify(c.messages).includes("This space is read-only for you.")));

  const bid = await run("run", "-e", `
    const team = await group({ timeoutMs: 25000 });
    const bids = [];
    team.tool("bid", {
      schema: { amount: "integer" },
      run({actor}, {amount}) {
        bids.push({actor, amount});
        return { receipt: "accepted-offline" };
      },
    });
    team.tool("inspect_bids", { run() { return {bids}; } });
    await team.start({actor:"buyer", agent:"oc", tools:["bid"], maxCalls:1, prompt:"Submit one bid"});
    const [result] = await team.wait();
    return { bids, state: result.state, events: (await team.events()).events };
  `);
  assert.equal(bid.state, "completed");
  assert.deepEqual(bid.bids, [{ actor: "buyer", amount: 4 }]);
  assert.deepEqual(bid.events.map(e => e.kind), ["call", "returned"]);
  const requests = calls.filter(c => c.tools.some(name => name.endsWith("_bid")));
  assert.ok(requests.length >= 2);
  assert.ok(requests.some(c => JSON.stringify(c.messages).includes("One call total.")));
  assert.ok(requests.every(c => !c.tools.some(name => /inspect_bids|space_post/.test(name))));
  assert.ok(requests.some(c => JSON.stringify(c.messages).includes("accepted-offline")));
});
