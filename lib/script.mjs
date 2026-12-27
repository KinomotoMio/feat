// Code Mode runs trusted local JavaScript with the permissions of its owner.
// Prompt text is data. It is never concatenated into executable source.
import path from "node:path";
import vm from "node:vm";
import { AsyncLocalStorage } from "node:async_hooks";
import * as modules from "node:module";
import { pathToFileURL } from "node:url";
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

// AsyncFunction attributes its own imports to this module. Scope the
// correction to this invocation, never to a helper imported by the script.
const scriptOrigin = new AsyncLocalStorage();
async function runFrom(filename, body, context) {
  const origin = pathToFileURL(filename).href;
  const fn = new AsyncFunction(...Object.keys(context), body + "\n//# sourceURL=" + origin);
  const hooks = modules.registerHooks({
    resolve(specifier, options, next) {
      if (options.parentURL === import.meta.url && scriptOrigin.getStore() === origin) {
        return next(specifier, { ...options, parentURL: origin });
      }
      return next(specifier, options);
    },
  });
  try {
    return await scriptOrigin.run(origin, () => fn(...Object.values(context)));
  } finally {
    hooks.deregister();
  }
}

export function runCode(code, extra = {}, filename = path.resolve("feat-stdin.mjs")) {
  return withCodeMode(context => {
    // Keep directives such as "use strict" and let older scripts shadow new helpers.
    const body = "return (async function () {\n" + code + "\n}).apply(undefined, arguments)";
    if (modules.registerHooks) return runFrom(filename, body, context);
    // Older Node releases only support file-relative dynamic imports here
    // with the main VM loader (20.12+), which may print a warning on stderr.
    const loader = vm.constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER;
    const fn = loader ? vm.compileFunction(body, Object.keys(context), {
      filename, lineOffset: -1, importModuleDynamically: loader,
    }) : new AsyncFunction(...Object.keys(context), body);
    return fn(...Object.values(context));
  }, extra);
}
