import assert from "node:assert/strict";
import { test } from "node:test";
import { PassThrough } from "node:stream";
import { lines } from "../lib/music/channel.mjs";
import { activeCodex } from "../lib/music/codex.mjs";
import { Player, validate } from "../lib/music/player.mjs";

const request = (op, fields) => ({ v: 1, id: 123, op, ...fields });

function setup(t) {
  const outputs = [], states = [], frames = [];
  const player = new Player({}, {
    onState: s => states.push(s), onLevel: f => frames.push(f), check() {},
    output(handlers) {
      const output = {
        ...handlers, updates: [], closed: false,
        configure(v) { this.updates.push(v); },
        close() { this.closed = true; },
      };
      outputs.push(output);
      return output;
    },
  });
  t.after(() => player.close());
  return { player, outputs, states, frames, send: (op, fields) => player.apply(request(op, fields)) };
}

test("follow respects pause, overlapping scopes, handoffs, per-app volume and a full stop", t => {
  const { player, outputs, send } = setup(t);
  assert.equal(send("follow", { style: "bebop", volume: 0 }).status, "starting");
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].updates[0].active, 0);
  assert.equal(outputs[0].updates[0].playing, true);
  player.activity(1, { kind: "agent", name: "review", agent: "claude", retry: 1 });
  const out = outputs[0];
  assert.equal(player.state.status, "starting");
  out.ready();
  assert.equal(player.state.status, "playing");
  assert.equal(out.updates[0].volume, 0);
  player.activity(2, { kind: "group", name: "team", pending: 1, calls: 5 });
  assert.equal(player.state.agents, 1);
  assert.equal(player.state.active, 2);
  assert.equal(player.state.jobs[0].name, "team");
  player.activity(1, null);
  assert.equal(send("pause").status, "paused");
  player.activity(3, { kind: "space", name: "triage" });
  assert.equal(send("set", { style: "orchestra", volume: 34 }).status, "paused");
  assert.equal(out.updates.at(-1).playing, false);
  assert.equal(send("resume").status, "playing");
  player.activity(2, null);
  assert.equal(player.state.status, "playing");
  player.activity(3, null);
  assert.equal(player.state.status, "playing");
  assert.equal(out.updates.at(-1).playing, true);
  assert.equal(out.updates.at(-1).active, 0);
  assert.equal(out.closed, false);
  player.activity(4, { kind: "group", name: "next" });
  assert.equal(player.state.status, "playing");
  assert.equal(outputs.length, 1);
  assert.equal(send("stop").status, "stopped");
  assert.equal(out.closed, true);
  player.activity(5, { kind: "group", name: "another" });
  assert.equal(outputs.length, 1);
  assert.equal(send("play").status, "starting");
  assert.equal(outputs.length, 2);
});

test("switching from manual to follow keeps the device and responds to work", t => {
  const { player, outputs, send } = setup(t);
  send("play");
  const out = outputs[0];
  out.ready();
  player.activity(1, { kind: "agent", name: "first" });
  player.activity(2, { kind: "agent", name: "second" });
  assert.deepEqual(out.updates.at(-1), out.updates[0]);
  assert.equal(send("follow").status, "playing");
  assert.equal(out.updates.at(-1).active, 2);
  send("pause");
  player.activity(1, null);
  player.activity(2, null);
  assert.equal(out.updates.at(-1).playing, false);
  assert.equal(send("resume").status, "playing");
  assert.equal(out.updates.at(-1).active, 0);
  assert.equal(outputs.length, 1);
});

test("state and audio get only allowlisted metadata, frame output is opt-in, device failure is recoverable", t => {
  const { player, outputs, states, frames, send } = setup(t);
  player.activity(1, { kind: "group", name: "trial", tool: "secret", args: "secret", token: "secret" });
  player.activity(2, { kind: "agent", name: "a\nb", agent: "acp", prompt: "secret", result: "secret" });
  assert.equal(send("status").jobs.find(j => j.kind === "agent").name, "ab");
  assert.equal(outputs.length, 0);
  send("play");
  const out = outputs[0];
  out.ready();
  out.level(1);
  player.meters(true);
  out.level(2);
  player.meters(false);
  out.level(3);
  assert.deepEqual(frames, [2]);
  assert.doesNotMatch(JSON.stringify(states), /secret/);
  assert.doesNotMatch(JSON.stringify(out.updates), /trial|secret|acp/);
  out.failed("no device");
  assert.equal(player.state.status, "error");
  assert.equal(player.state.error, "no device");
  assert.equal(send("resume").status, "starting");
  outputs[1].ready();
  assert.equal(player.state.status, "playing");
});

test("protocol v1 rejects malformed controls before making any change", t => {
  const { player, outputs } = setup(t);
  const before = player.state;
  for (const command of [
    null, { v: 2, op: "play", id: 2 }, request("play", { id: -1 }),
    request("play", { style: "tape" }), request("follow", { volume: 101 }), request("set", { volume: "30" }),
    request("stop", { path: "/tmp" }), request("subscribe", { meters: 1 }), request("reply"), request("set"),
  ]) assert.throws(() => player.apply(command));
  assert.deepEqual(before, player.state);
  assert.equal(outputs.length, 0);
  assert.doesNotThrow(() => validate(request("play", { volume: 100, style: "lofi" })));
});

test("UTF-8 can cross message boundaries, oversized lines cannot", () => {
  const stream = new PassThrough();
  const messages = [];
  lines(stream, m => messages.push(m), () => messages.push("closed"));
  const data = Buffer.from('{"v":"钢琴"}\nnull\n"a"\n');
  stream.write(data.subarray(0, 7));
  stream.write(data.subarray(7));
  stream.write("x".repeat(10_000));
  stream.end("y".repeat(10_000) + "\n42\n");
  assert.deepEqual(messages, [{ v: "钢琴" }, null, "a", "closed"]);
});

test("Codex observation filters other clients, handles paging and never requests turn content", async () => {
  const calls = [];
  const conn = { async request(op, args) {
    calls.push([op, args]);
    if (op === "thread/loaded/list") return args.cursor ? { data: ["owned", "expired"] } : { data: ["foreign", "old"], nextCursor: "p2" };
    if (args.threadId === "expired") throw new Error("gone");
    return { thread: { status: { type: args.threadId === "owned" ? "active" : "idle" } } };
  } };
  const active = await activeCodex(conn, new Map([["old", "prev"], ["owned", "current"], ["expired", "gone"]]));
  assert.deepEqual([...active], [["owned", "current"]]);
  assert.deepEqual(calls.filter(([op]) => op !== "thread/loaded/list"), ["old", "owned", "expired"].map(
    threadId => ["thread/read", { threadId, includeTurns: false }]));
});
