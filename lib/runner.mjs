// What every turn runner shares: its files, its requests from feat, and how it ends.
// Usage: node <agent>-runner.mjs <run dir> <turn number>; turns.mjs describes the files.

import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { tail } from "./turns.mjs";
import { readIndex } from "./store.mjs";
import { observe } from "./music/activity.mjs";

/** `start` launches the agent and returns { steer(text), stop() }, each false once the turn is over, and kill(). */
export function hostTurn(start) {
  const [dir, turn, member] = process.argv.slice(2);
  if (member !== "--owned") return run(start, dir, turn);
  const input = createInterface({ input: process.stdin });
  input.once("line", line => run(start, dir, turn, JSON.parse(line), input));
}

function run(start, dir, turn, { mount, deadline } = {}, input) {
  const at = (suffix) => path.join(dir, `${turn}.${suffix}`);
  const { content, ...spec } = JSON.parse(fs.readFileSync(at("json"), "utf8"));
  fs.writeFileSync(at("json"), JSON.stringify(spec)); // the message now lives in the agent's own history
  const observer = observe(() => {
    const run = path.basename(dir);
    const entry = readIndex().find(e => (e.run ?? e.id) === run);
    return { kind: "agent", agent: entry?.provider ?? path.basename(path.dirname(dir)), name: entry?.name ?? "ask" };
  });
  let retry = 0, calls = 0;
  const record = (event) => {
    const attempt = event.type === "system" && event.subtype === "api_retry"
      && Number.isSafeInteger(event.attempt) ? event.attempt : 0;
    const tools = event.type === "assistant" && Array.isArray(event.message?.content)
      ? event.message.content.filter(b => b?.type === "tool_use").length
      : +(event.update?.sessionUpdate === "tool_call");
    if (tools || retry !== attempt) {
      retry = attempt;
      calls += tools;
      observer.update({ calls, retry });
    }
    const line = JSON.stringify(event);
    fs.appendFileSync(at("jsonl"), (mount ? line.replaceAll(mount.token, "[redacted]") : line) + "\n", { mode: 0o600 });
  };
  record({ type: "feat", pid: process.pid, at: Date.now() });

  let stopped = false;
  let poll;
  const exit = (code, message = "") => {
    clearInterval(poll);
    record({ type: "feat", exit: code, stopped, stderr: message.trim(), at: Date.now() });
    observer.close();
    process.exit(0);
  };
  const agent = start({ spec, content, record, exit, mount });
  process.on("SIGTERM", () => agent.kill());
  if (input) {
    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (!agent.stop()) agent.kill();
      setTimeout(() => agent.kill(), 5000).unref();
    };
    input.once("close", stop);
    if (deadline) setTimeout(stop, Math.max(1, deadline - Date.now())).unref();
  }

  const inbox = {};
  poll = setInterval(() => {
    for (const { id, op, text: words } of tail(at("in.jsonl"), inbox).splice(0)) {
      if (!id || !["steer", "stop"].includes(op)) continue;
      const ok = op === "stop" ? stopped || agent.stop() : !stopped && agent.steer(words);
      if (op === "stop" && ok) stopped = true;
      record({ type: "feat", ack: id, op, ok });
    }
  }, 100);
}
