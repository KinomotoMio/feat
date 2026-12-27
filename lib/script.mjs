// Code Mode runs trusted local JavaScript with the permissions of its owner.
// Prompt text is data. It is never concatenated into executable source.
import { start, thread, ask, list, all, fade, encore, forget } from "./threads.mjs";
import { Group } from "./group.mjs";
import { Space } from "./space.mjs";
import { watch } from "./watch.mjs";

const AsyncFunction = (async () => {}).constructor;

// A file, an editor request and an interactive session share one lifetime
// boundary. Independent threads keep running after this scope has returned.
export async function withCodeMode(run, extra = {}) {
  const opened = new Set();
  let closed = false;
  const scoped = Type => (...args) => {
    extra.signal?.throwIfAborted();
    if (closed) throw new Error("Code Mode session closed");
    const opening = Type.open(...args);
    opened.add(opening);
    const release = () => opened.delete(opening);
    opening.then(s => s.closed.then(release, () => {}), release);
    return opening;
  };
  const context = {
    start, thread, ask, list, all, fade, encore, forget, space: scoped(Space), group: scoped(Group), watch, ...extra,
  };
  const cleanup = () => {
    closed = true;
    return Promise.all([...opened].map(p => p.then(s => s.close(), () => {})));
  };
  const cancel = () => cleanup().catch(() => {});
  extra.signal?.addEventListener("abort", cancel, { once: true });
  try {
    extra.signal?.throwIfAborted();
    return await run(context);
  } finally {
    extra.signal?.removeEventListener("abort", cancel);
    await cleanup();
  }
}

export function runCode(code, extra = {}) {
  return withCodeMode(context => {
    // Keep directives such as "use strict" and let older scripts shadow new helpers.
    const fn = new AsyncFunction(...Object.keys(context), "return (async function () {\n" + code + "\n}).apply(undefined, arguments)");
    return fn(...Object.values(context));
  }, extra);
}
