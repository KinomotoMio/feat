// Ordinary delegated turns outlive the shell. Turns started for a group, a space or
// an editor request instead belong to the lifetime of that caller.
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const context = new AsyncLocalStorage();
export const lifetime = () => context.getStore();

// Keep cancellation scoped to the precise processes created for this
// request. A thread name can already have a different turn by shutdown.
export class Owner extends AbortController {
  #children = new Map();

  constructor(deadline) {
    super();
    this.deadline = deadline;
  }

  run(fn) { return context.run(this, fn); }

  track(child) {
    const closed = new Promise(resolve => {
      child.once("close", () => { this.#children.delete(child); resolve(); });
    });
    this.#children.set(child, closed);
  }

  async drain() {
    const closed = Promise.all(this.#children.values());
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out waiting for owned processes to exit")), 14_000);
    });
    try { await Promise.race([closed, timeout]); }
    finally { clearTimeout(timer); }
  }
}

// Never interrupt "the latest turn". Only an exact ID returned by the
// daemon is sufficient authority for an unattended interrupt.
export function guardCodex(threadId, turnId) {
  const owner = lifetime();
  if (!owner || !turnId) return;
  const guard = spawn(process.execPath, [fileURLToPath(new URL("./codex-guard.mjs", import.meta.url))],
    { detached: true, stdio: ["pipe", "ignore", "ignore"] });
  owner.track(guard);
  guard.on("error", error => console.error("could not guard Codex turn:", error.message));
  guard.stdin.on("error", () => {});
  guard.stdin.write(JSON.stringify({ threadId, turnId, deadline: owner.deadline }) + "\n");
  const stop = () => guard.stdin.end(owner.signal.reason === "settled" ? "done\n" : "");
  guard.once("close", () => owner.signal.removeEventListener("abort", stop));
  if (owner.signal.aborted) stop();
  else owner.signal.addEventListener("abort", stop, { once: true });
  guard.unref();
  guard.stdin.unref();
}
