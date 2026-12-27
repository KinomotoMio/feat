// One trusted handler turn, started by feat-acp with a fixed argv and cwd.
// stdout belongs to the gateway. Logs, including script logs, go to stderr.
import fs from "node:fs";
import { Console } from "node:console";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { runCode } from "./script.mjs";
import { start, thread } from "./threads.mjs";
import { findEntry } from "./store.mjs";
import { closeConnection } from "./connection.mjs";

globalThis.console = new Console(process.stderr);
const control = new AbortController();
const { signal } = control;
const reader = createInterface({ input: process.stdin });
const incoming = once(reader, "line");
reader.once("close", () => control.abort());
process.once("SIGTERM", () => control.abort());
process.stdout.on("error", () => control.abort());

function emit(text) {
  signal.throwIfAborted();
  if (typeof text !== "string") throw new TypeError("emit expects text");
  process.stdout.write(JSON.stringify({ text }) + "\n");
}

async function delegate(input, agent) {
  const name = "acp-" + input.sessionId;
  const prior = findEntry(name);
  if (prior && (prior.cwd !== input.cwd || prior.agent !== agent ||
      (agent === "codex" ? prior.mode !== "read-only" : prior.sandbox !== "read")))
    throw new Error("incompatible thread for this ACP session");
  const t = prior ? await thread(name).send(input.prompt)
    : await start({ name, agent, prompt: input.prompt, cwd: input.cwd, sandbox: "read" });
  const stop = () => t.interrupt().catch(() => {});
  let stopping;
  const cancel = () => { stopping ??= stop(); };
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  let text = "";
  try {
    for await (const e of t.stream({ signal })) {
      if (e.kind === "message") {
        emit(e.text);
        text = e.append ? text + e.text : e.text;
      }
      if (e.kind === "result") {
        if (e.result.state !== "completed") throw new Error(e.result.error ?? e.result.state);
        if (!text && e.result.text) emit(e.result.text);
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await stopping;
  }
}

try {
  const [line] = await incoming;
  const input = JSON.parse(line);
  signal.throwIfAborted();
  const [mode, target] = process.argv.slice(2);
  if (mode === "--script") {
    const result = await runCode(fs.readFileSync(target, "utf8"), { input, emit, signal });
    if (result !== undefined) emit(typeof result === "string" ? result : JSON.stringify(result));
  } else if (mode === "--agent") {
    await delegate(input, target);
  } else throw new Error("expected a script or agent");
} catch (error) {
  if (!signal.aborted) process.stdout.write(JSON.stringify({ error: error.message }) + "\n");
  process.exitCode = 1;
} finally {
  await closeConnection();
  reader.close();
  process.stdin.destroy();
}
