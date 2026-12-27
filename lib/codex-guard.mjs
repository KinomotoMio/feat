// A passive owner of one confirmed Codex turn. No polling and no socket
// connection unless the parent disappears, aborts or misses its deadline.
import { createInterface } from "node:readline";
import { Connection } from "./connection.mjs";

const input = createInterface({ input: process.stdin });
let target, timer;
input.on("line", line => {
  if (line === "done") { target = null; return; }
  target = JSON.parse(line);
  if (target.deadline) timer = setTimeout(() => input.close(), Math.max(1, target.deadline - Date.now()));
});
input.once("close", async () => {
  clearTimeout(timer);
  process.stdin.destroy();
  if (!target) return;
  const { threadId, turnId } = target;
  let client;
  try {
    client = await Connection.open({ existingOnly: true });
    const { thread } = await client.request("thread/read", { threadId, includeTurns: true }, { timeoutMs: 3000 });
    const current = thread.turns.at(-1);
    if (current?.id !== turnId || current.status !== "inProgress") return;
    await client.request("thread/resume", { threadId, excludeTurns: true }, { timeoutMs: 3000 });
    await client.request("turn/interrupt", { threadId, turnId }, { timeoutMs: 3000 });
  } catch { /* The daemon may already have stopped. Never restart it here. */ }
  finally { client?.close(); }
});
