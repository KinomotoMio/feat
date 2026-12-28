// A detached Codex turn has no feat runner to hold a socket for it. Only
// inspect indexed threads loaded in an already-running daemon. Never resume
// a thread, request its turns, subscribe to messages or start the daemon.
import fs from "node:fs";
import path from "node:path";
import { Connection } from "../connection.mjs";
import { HOME, readIndex } from "../store.mjs";

export async function activeCodex(conn, entries) {
  const running = new Map();
  const request = (op, args) => conn.request(op, args, { timeoutMs: 2000 });
  let cursor;
  do {
    const page = await request("thread/loaded/list", { limit: 100, cursor });
    for (const id of page.data) {
      const name = entries.get(id);
      if (!name) continue;
      // A thread can unload between the two reads.
      const info = await request("thread/read", { threadId: id, includeTurns: false }).catch(() => null);
      if (info?.thread?.status?.type === "active") running.set(id, name);
    }
    cursor = page.nextCursor;
  } while (cursor);
  return running;
}

export function watchCodex(onChange) {
  const index = path.join(HOME, "threads.json");
  let timer, last, conn, stopped = false, busy = false, retry = 0;
  const active = new Map();
  async function tick() {
    if (busy || stopped) return;
    busy = true;
    try {
      const stat = fs.statSync(index, { throwIfNoEntry: false });
      const revision = stat && stat.ino + ":" + stat.mtimeMs;
      if (revision === last && !active.size && !retry) return;
      last = revision;
      const entries = new Map(readIndex()
        .filter(e => (e.agent ?? "codex") === "codex" && !e.id.startsWith("pending:"))
        .map(e => [e.id, e.name]));
      let now = new Map();
      if (entries.size) {
        if (!conn?.alive) conn = await Connection.open({ existingOnly: true });
        if (stopped) return;
        now = await activeCodex(conn, entries);
      }
      retry = 0;
      if (stopped) return;
      for (const id of active.keys()) if (!now.has(id)) {
        onChange(active.get(id), null);
        active.delete(id);
      }
      for (const [id, name] of now) if (!active.has(id)) {
        const key = {};
        active.set(id, key);
        onChange(key, { kind: "agent", name, agent: "codex", startedAt: Date.now() });
      }
    } catch {
      // Retry a transient restart once. Do not keep the music running for
      // vanished turns, or reconnect in a loop while Codex is off.
      if (retry++ > 0) {
        retry = 0;
        if (!stopped) for (const key of active.values()) onChange(key, null);
        active.clear();
      }
    } finally {
      if (stopped || (!active.size && !retry)) { conn?.close(); conn = undefined; }
      busy = false;
    }
  }
  tick();
  timer = setInterval(tick, 1250);
  return () => { stopped = true; clearInterval(timer); conn?.close(); };
}
