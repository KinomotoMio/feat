// Merge push notifications, incremental thread tails, group calls and space journals.
// There is no global clock across providers. A cursor describes only events
// the consumer has actually seen, never the prefetched item from a peer.
import { Group } from "./group.mjs";
import { Space } from "./space.mjs";

function encode(positions) {
  return Buffer.from(JSON.stringify(positions)).toString("base64url");
}

function resume(keys, after) {
  if (after == null) return Object.fromEntries(keys.map(key => [key, null]));
  let saved;
  try { saved = JSON.parse(Buffer.from(after, "base64url").toString()); } catch {}
  if (!saved || typeof saved !== "object" || encode(saved) !== after ||
      Object.keys(saved).length !== keys.length || keys.some(k => !Object.hasOwn(saved, k)))
    throw new Error("invalid watch cursor or different sources");
  return saved;
}

/** A space or group by itself stays open. In a mixed watch, drain the journals and
 * detach when the last watched turn finishes. Break never stops a turn. */
export async function* watch(sources, { after, timeoutMs = 0, signal } = {}) {
  if (!Array.isArray(sources) || !sources.length) throw new Error("watch requires sources");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) throw new Error("invalid watch timeoutMs");
  const entries = sources.map(source => {
    const kind = source instanceof Space ? "space" : source instanceof Group ? "group" : "thread";
    if (!source?.name || typeof source.stream !== "function") throw new Error("expected a thread, space or group");
    return { source, log: kind !== "thread", key: kind + ":" + source.name };
  });
  const keys = entries.map(e => e.key);
  if (new Set(keys).size !== keys.length) throw new Error("duplicate watch source");
  const positions = resume(keys, after);
  let threads = entries.filter(e => !e.log).length;
  const control = new AbortController();
  const queue = [];
  let wake;
  const stop = () => { control.abort(); wake?.(); };
  if (signal?.aborted) return;
  signal?.addEventListener("abort", stop, { once: true });
  const timer = timeoutMs && setTimeout(stop, timeoutMs);
  const push = item => { queue.push(item); wake?.(); };
  const advance = (entry, event) => {
    positions[entry.key] = entry.log ? event.seq : event.cursor;
    return { source: entry.key, event, cursor: encode(positions) };
  };

  // One outstanding item per source supplies backpressure. Do not race an
  // ever-growing chain of promises against long-lived quiet threads.
  const workers = entries.map(async entry => {
    try {
      const options = { signal: control.signal, after: positions[entry.key] ?? undefined };
      for await (const event of entry.source.stream(options)) {
        if (control.signal.aborted) return;
        await new Promise(next => push({ entry, event, next }));
        if (control.signal.aborted) return;
      }
      push({ entry, done: true });
    } catch (error) { push({ entry, error }); }
  });

  let finished = 0;
  try {
    while (!control.signal.aborted && finished < entries.length) {
      if (!queue.length) await new Promise(resolve => { wake = resolve; });
      wake = undefined;
      if (control.signal.aborted) break;
      const item = queue.shift();
      if (Object.hasOwn(item, "error")) throw item.error;
      if (item.done) {
        finished++;
        if (!item.entry.log && --threads === 0) {
          for (const entry of entries.filter(e => e.log)) {
            let page;
            do {
              try {
                page = await entry.source.scan({ after: positions[entry.key] ?? undefined });
              } catch (error) {
                // A space may reach its own deadline before the last thread.
                if (error?.code === "CLOSED") break;
                throw error;
              }
              for (const event of page.events) {
                if (control.signal.aborted) return;
                yield advance(entry, event);
              }
            } while (page.more && !control.signal.aborted);
          }
          return;
        }
        continue;
      }
      try { yield advance(item.entry, item.event); }
      finally { item.next(); }
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    stop();
    for (const item of queue) item.next?.();
    await Promise.all(workers);
  }
}
