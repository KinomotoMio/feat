import assert from "node:assert/strict";
import test from "node:test";
import net from "node:net";
import { Activity } from "../lib/activity.mjs";
import { mount, groupMount, claudeArgs, codexConfig, acpServer } from "../lib/mount.mjs";
import { decider } from "../lib/agy.mjs";
import { defineTool } from "../lib/tool.mjs";

test("all adapters mount only the custom tools granted to this turn", async () => {
  const mount = groupMount({ command: "/test" }, "/socket", "private-key", ["sign", "veto"]);
  const args = claudeArgs(mount);
  assert.deepEqual(args, ["--allowedTools", `mcp__${mount.name}__sign`, `mcp__${mount.name}__veto`]);
  const { args: launch, env } = acpServer(mount);
  assert.deepEqual(launch, ["connect", "/socket"]);
  assert.deepEqual(env, [{ name: "FEAT_SPACE_TOKEN", value: "private-key" }]);
  const config = await codexConfig(mount);
  const server = config["mcp_servers." + mount.name];
  assert.deepEqual(server.enabled_tools, ["sign", "veto"]);
  assert.doesNotMatch(JSON.stringify(config), /private-key|space_post/);
  let key = "";
  for await (const data of net.createConnection(server.env.FEAT_SPACE_SOCKET)) key += data;
  assert.equal(key, mount.token);
  assert.deepEqual(server.tools, { sign: { approval_mode: "approve" }, veto: { approval_mode: "approve" } });
  assert.equal(server.default_tools_approval_mode, undefined);
  const allow = {kind:"allow_once", optionId:"1"};
  const decide = (ToolName, more) => decider("default", () => {}, mount)({
    toolCall: { name: "call_mcp_tool", kind: "execute", args: {ServerName: mount.name, ToolName, ...more} },
    options: [allow],
  });
  assert.equal(decide("sign"), allow);
  assert.equal(decide("space_post"), null);
  assert.equal(decide("veto", { ServerName: "someone_else" }), null);
  assert.equal(decide("veto", { leaveSandbox: true }), null);
});

test("a read-only journal never allowlists the posting tool", async () => {
  const attachment = mount({ command: "/test", dir: "/space" }, "private-key", { canPost: false });
  assert.deepEqual(attachment.tools, ["space_read", "space_latest"]);
  const config = await codexConfig(attachment);
  const server = config["mcp_servers." + attachment.name];
  for await (const _ of net.createConnection(server.env.FEAT_SPACE_SOCKET)) {}
  assert.deepEqual(server.enabled_tools, ["space_read", "space_latest"]);
  assert.deepEqual(server.tools, { space_read: { approval_mode: "approve" }, space_latest: { approval_mode: "approve" } });
  assert.equal(server.default_tools_approval_mode, undefined);
  assert.ok(claudeArgs(attachment).every(arg => !arg.includes("space_post")));
  const decide = decider("default", () => {}, attachment);
  assert.equal(decide({
    toolCall: { name: "call_mcp_tool", kind: "execute", args: { ServerName: attachment.name, ToolName: "space_post" } },
    options: [{ kind: "allow_once", optionId: "1" }],
  }), null);
});

test("tool definitions are closed, portable and reject typos before launching a member", () => {
  const spec = { run() {} };
  for (const name of ["--bad", "a b", "mcp.name", "0abc", "x".repeat(33)]) assert.throws(() => defineTool(name, spec));
  for (const schema of [{ key:"str" }, {key:[]}, {key:"string","key?":"integer"}, {"a?b":"array"}])
    assert.throws(() => defineTool("ask", { ...spec, schema }));
  assert.throws(() => defineTool("ask", { description:"hello" }), /run function/);
  const tool = defineTool("ask", { ...spec, schema: { "message?": "string", "count": "integer", "options":"object" } });
  assert.equal(tool.check({ count: 1, options: {} }), undefined);
  assert.match(tool.check({ count: 1.2, options: {} }), /count/);
  assert.match(tool.check({ count: 1, options: [] }), /options/);
  assert.match(tool.check(JSON.parse('{"__proto__":1}')), /unexpected/);
});

test("run-local readers handle close, abort, paging and expired cursors explicitly", async () => {
  const activity = new Activity();
  const abort = new AbortController();
  const rejected = assert.rejects(activity.events({ timeoutMs: 1000, signal: abort.signal }), { name: "AbortError" });
  abort.abort();
  await rejected;
  assert.equal((await activity.stream({signal: abort.signal}).next()).done, true);
  await assert.rejects(activity.stream({timeoutMs: -1}).next(), /invalid/);
  for (let i = 0; i < 4098; i++) activity.emit({ kind:"call" });
  assert.throws(() => activity.scan({ after: 0 }), /expired/);
  assert.throws(() => activity.scan({ after: 1 }), /expired/);
  assert.equal(activity.scan().events[0].seq, 3);
  const stream = activity.stream();
  assert.equal((await stream.next()).value.seq, 3);
  await stream.return();
  const page = await activity.events({ after: 2 });
  assert.equal(page.more, true);
  assert.equal(page.cursor, 130);
  assert.equal(page.events[0].seq, 3);
  const quiet = activity.stream({ after: 4098 }).next();
  activity.close();
  assert.equal((await quiet).done, true);
});
