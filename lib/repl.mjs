// A trusted local terminal owns this session. No server, history file or
// evaluation of provider text. Each expression can reuse live JS bindings.
import { once } from "node:events";
import { createInterface } from "node:readline";
import { start } from "node:repl";
import { PassThrough } from "node:stream";
import { withCodeMode } from "./script.mjs";

export function repl() {
  return withCodeMode(async helpers => {
    const terminal = !!process.stdin.isTTY && !!process.stdout.isTTY;
    const input = terminal ? process.stdin : new PassThrough();
    const shell = start({
      input, output: process.stdout, prompt: terminal ? "feat> " : "",
      terminal, ignoreUndefined: true, breakEvalOnSigint: true,
    });
    const install = () => Object.assign(shell.context, helpers);
    install();
    shell.on("reset", install);
    const done = once(shell, "exit");
    if (!terminal) await feed(shell, input);
    await done;
  });
}

// A pipe can deliver several commands in a single chunk. The terminal REPL
// queues keypresses during top-level await. For pipes, feed one physical
// line at a time and wait for the next primary or continuation prompt.
async function feed(shell, input) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let resume;
  let exited = false;
  const display = shell.displayPrompt.bind(shell);
  shell.displayPrompt = (...args) => { display(...args); resume?.(); };
  shell.once("exit", () => { exited = true; lines.close(); resume?.(); });
  try {
    for await (const line of lines) {
      await new Promise(resolve => { resume = resolve; input.write(line + "\n"); });
      if (exited) break;
    }
  } finally {
    input.end();
  }
}
