// Code Mode runs trusted local JavaScript with the permissions of its owner.
// Prompt text is data. It is never concatenated into executable source.
import { start, thread, ask, list, all, fade, encore, forget } from "./threads.mjs";
import { Group } from "./group.mjs";
import { Space } from "./space.mjs";
import { watch } from "./watch.mjs";

const AsyncFunction = (async () => {}).constructor;

export async function runCode(code, extra = {}) {
  const opened = new Set();
  const scoped = Type => (...args) => {
    extra.signal?.throwIfAborted();
    const opening = Type.open(...args);
    opened.add(opening);
    return opening;
  };
  const context = {
    start, thread, ask, list, all, fade, encore, forget, space: scoped(Space), group: scoped(Group), watch, ...extra,
  };
  // Keep directives such as "use strict" and allow older scripts to shadow new helpers.
  const fn = new AsyncFunction(...Object.keys(context), "return (async function () {\n" + code + "\n}).apply(undefined, arguments)");
  const cleanup = () => Promise.all([...opened].map(p => p.then(s => s.close(), () => {})));
  const cancel = () => cleanup().catch(() => {});
  extra.signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await fn(...Object.values(context));
  } finally {
    extra.signal?.removeEventListener("abort", cancel);
    await cleanup();
  }
}
