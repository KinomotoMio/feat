// A cursor describes one reader's position in one turn. No shared read pointer,
// extra daemon or second copy of the transcript. Steps keep their position as
// tools finish and text grows. Only unfinished steps need a fingerprint.
import { createHash } from "node:crypto";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 16);
const encode = pos => Buffer.from(JSON.stringify(pos)).toString("base64url");

function resume(after, key, length) {
  if (after == null) return { key, next: 0, open: {}, pictures: [] };
  let p;
  try { p = JSON.parse(Buffer.from(after, "base64url").toString()); } catch {}
  if (!p || typeof after !== "string" || encode(p) !== after || !Number.isSafeInteger(p.next) || p.next < 0 ||
      !p.open || typeof p.open !== "object" || !Array.isArray(p.pictures) || typeof p.key !== "string")
    throw new Error("invalid event cursor");
  if (p.key !== key) throw new Error("event cursor belongs to another thread or turn; omit after to read the current turn");
  if (p.next > length) throw new Error("turn history has shrunk; omit after to read it again");
  return p;
}

function changes(entry, { turnId, steps, live = [], pictures = [], result }, after) {
  const { name, id, agent = "codex" } = entry;
  const meta = { name, agent, ...(entry.provider && { provider: entry.provider }), id, turnId, state: result?.state ?? "running" };
  const pos = resume(after, hash([agent, id, turnId]), steps.length);
  const events = [];
  const emit = event => events.push({ ...meta, ...event, cursor: encode(pos) });
  if (!after) emit({ kind: "started" });
  if (!pos.done) {
    // A Codex start notification can precede the corresponding history
    // item by minutes. Track it by ID without advancing the history cursor.
    for (let i = 0; i < steps.length + live.length; i++) {
      const step = i < steps.length ? steps[i] : live[i - steps.length];
      const index = step.index ?? i;
      const key = step.index == null ? i : "id-" + hash(step.index);
      const previous = pos.open[key];
      if (i < pos.next && !previous) continue;
      if (i < steps.length) pos.next = Math.max(pos.next, i + 1);
      if (step.kind === "input") continue;
      const digest = hash(step);
      const text = step.kind === "message" || step.kind === "plan";
      const pending = ["inProgress", "pending", "running", "started", "generating"].includes(step.status);
      if (!result && (i >= steps.length || pending || (text && i === steps.length - 1))) {
        pos.open[key] = [digest, text ? step.text.length : 0];
      } else delete pos.open[key];
      if (previous?.[0] === digest) continue;
      // An appended message carries only the suffix.
      if (text && previous && hash({ ...step, text: step.text.slice(0, previous[1]) }) === previous[0]) {
        emit({ ...step, index, text: step.text.slice(previous[1]), append: true });
      } else emit({ ...step, index });
    }
    // AGY writes these outside its event log, sometimes during a long tool call.
    for (const picture of pictures) {
      const key = hash(picture.path);
      if (pos.pictures.includes(key)) continue;
      pos.pictures.push(key);
      emit({ kind: "image", ...picture });
    }
    if (result) {
      pos.done = true;
      emit({ kind: "result", result });
    }
  }
  return { ...meta, cursor: encode(pos), events };
}

// Subclasses take a consistent snapshot of one turn. Codex also supplies a
// notification subscription. Polling covers missed notifications and reconnects.
export class EventSource {
  async *#pages({ after, timeoutMs = 0, pollMs, warnAfterMs = 0, onIdle, signal }, { once = false, progress = true } = {}) {
    if (signal?.aborted) return;
    if (this.entry.foreign) throw new Error(`feat did not start ${this.id}, so it cannot watch it; use feat show`);
    const cache = {};
    const interval = pollMs ?? this.pollInterval(progress);
    const deadline = timeoutMs ? Date.now() + timeoutMs : Infinity;
    let wake, dirty, warnedAt, turnId;
    const stop = once && !timeoutMs ? null : await this.subscribe?.(() => { dirty = true; wake?.(); }, progress, cache);
    const cancel = () => wake?.();
    signal?.addEventListener("abort", cancel);
    try {
      while (!signal?.aborted) {
        dirty = false;
        const snapshot = await this.snapshot(progress, cache);
        if (signal?.aborted) return;
        if (turnId != null && turnId !== snapshot.turnId)
          throw new Error("a new turn started while watching; read the current turn again");
        turnId = snapshot.turnId;
        const page = progress ? changes(this.entry, snapshot, after) : null;
        if (page) after = page.cursor;
        const done = snapshot.result != null;
        const expired = !done && Date.now() >= deadline;
        if (once && (!timeoutMs || page.events.length || done || expired)) {
          yield { page };
          return;
        }
        const at = snapshot.lastActivityAt;
        let warnAt = at && warnAfterMs && at !== warnedAt ? Date.parse(at) + warnAfterMs : Infinity;
        if (!done && !expired && Date.now() >= warnAt) {
          warnedAt = at;
          warnAt = Infinity;
          onIdle?.(at);
          if (page) page.events.push(marker(page, "idle", { lastActivityAt: at }));
        }
        if (expired && page) page.events.push(marker(page, "timeout"));
        if (done || expired || page?.events.length) yield { page, result: snapshot.result };
        if (done || expired || signal?.aborted) return;
        const delay = Math.min(interval, Math.min(deadline, warnAt) - Date.now());
        if (!dirty && delay > 0) await new Promise(resolve => {
          const timer = setTimeout(resolve, delay);
          wake = () => { clearTimeout(timer); resolve(); };
        });
        wake = undefined;
      }
    } finally {
      signal?.removeEventListener("abort", cancel);
      stop?.();
    }
  }

  /** One incremental read. A positive timeout waits for the first change. */
  async events(options = {}) {
    for await (const { page } of this.#pages(options, { once: true })) return page;
  }

  /** Break the loop to detach without cancelling the turn. */
  async *stream(options = {}) {
    for await (const { page } of this.#pages(options)) yield* page.events;
  }

  async wait(options = {}) {
    const { onEvent } = options;
    if (options.after != null && !onEvent) throw new Error("wait with after requires onEvent");
    for await (const { page, result } of this.#pages(options, { progress: !!onEvent })) {
      if (onEvent) for (const event of page.events) await onEvent(event);
      if (result) return result;
    }
    return null;
  }
}

function marker(meta, kind, extra) {
  const { events, ...header } = meta;
  return { ...header, kind, ...extra };
}
