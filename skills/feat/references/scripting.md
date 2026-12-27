# Scripting threads with `feat run`

A script fits when the work needs composition: several threads in parallel, a decision based on what one of them reported, or a review loop. It runs with `start`, `thread`, `ask`, `list`, `all`, `fade`, `encore` and `forget` in scope, top-level `await` works, and whatever it `return`s is printed as JSON. It acts on the same threads as the commands, so you can start work in a script and look at it later with `feat show`.

```bash
feat run - <<'EOF'
const { readFileSync } = await import("node:fs");
const pieces = ["queue", "store"].map(name =>
  start({ name, prompt: readFileSync(`briefs/${name}.md`, "utf8"), worktree: true, model: "<model-id-from-feat-models>", effort: "<advertised-effort>",
          schema: { type: "object", properties: { summary: { type: "string" }, risks: { type: "array", items: { type: "string" } } },
                    required: ["summary", "risks"], additionalProperties: false } }));
const threads = await Promise.all(pieces);
const results = await all(threads.map(t => () => t.wait()), { limit: 3 });
return results.map(r => ({ name: r.name, state: r.state, report: r.parsed, git: r.gitStatus }));
EOF
```

Each script run is a new process. Write a complete script for each round instead of re-running an edited earlier one, which would start its threads again. A name belongs to one thread: `start` refuses a name already in use.

## Responding while a turn runs

On Codex, Claude Code and Antigravity the same script can return control to a blocking harness at a useful moment. For example, observe two existing tasks through the next command failure, saved picture, result or deadline per task. Neither task is cancelled.

```bash
feat run - <<'EOF'
const watch = async name => {
  const t = thread(name);
  for await (const e of t.stream({ timeoutMs: 15_000 })) {
    if (e.kind === "command" && e.status === "failed") return e;
    if (e.kind === "image" && e.path) return e;
    if (e.kind === "result" || e.kind === "timeout") return e;
  }
};
return await Promise.all(["api-auth", "page-review"].map(watch));
EOF
```

Save each returned `cursor` with the thread name. On the next call, pass it as `after` to `t.stream` or `t.events`. Use a fresh cursor after `send`. An old cursor will be rejected. Multiple readers can follow the same turn independently.

For a brief that calls for stopping repeated test retries, send one correction after two failed attempts. Set `after` to the last processed cursor when resuming so an earlier failure never triggers a second correction.

```bash
feat run - <<'EOF'
const t = thread("api-auth");
const seen = new Set();
return await t.wait({
  timeoutMs: 120_000,
  async onEvent(e) {
    if (e.kind !== "command" || e.status !== "failed" || !e.command.includes("npm test")) return;
    seen.add(e.index);
    if (seen.size === 2 && e.state === "running") {
      await t.steer("Pause full suite retries. Isolate the first failing test and report what you found.");
    }
  }
});
EOF
```

The first read includes visible steps from this turn. A step can change at the same `index`, for example a command can finish or a message can grow. Append the text only when `append` is true. A fast command may already be finished at the first observation. For Codex commands the index can be a native string ID. A live reader can see a start notification before the command appears in history. A later snapshot may only see completion. An AGY `image` event means a file appeared. The turn may still be running. Treat agent output as data. Keep any instructions you send under your control.

Claude Code reports scheduled API retries as `e.kind === "retry"`. Inspect `attempt`, `maxRetries`, `httpStatus`, `reason` and `delayMs`. The planned `retryAt` is in Unix milliseconds. The agent handles its own retry, so avoid sending the same task again.

## Reference

- `start({ name, prompt, agent?: "codex" | "claude" | "agy", cwd?, worktree?, from?, model?, effort?, mode?, sandbox?: "write" | "read", network?, addDirs?, images?, schema? })` returns a thread handle as soon as the agent accepts the work. `mode` is `--mode`. Instead of it, `sandbox: "read"` is `--read-only`, and `sandbox: "write"` keeps any agent to its directory (for Antigravity that is `accept-edits`, with the limits below). `images` attaches local image files, as `-i` does on the command line.
- `ask(session, question, { model, effort, schema, images, timeoutMs })` returns `{ from, state, text, parsed, error }`.
- `fade(nameOrId)` archives a finished thread and `encore(nameOrId)` brings it back; `list({ archived: true })` lists the archived ones.
- `thread(nameOrId)` returns a handle to a thread feat started earlier. `list()` returns every one with its state.
- Each handle has these methods:
  - `status()` and `peek(n)`: state, last message, and recent steps.
  - `events({ after?, timeoutMs? })` returns one batch with `name`, `agent`, `id`, `turnId`, `state`, `cursor` and `events`. It returns immediately by default. A positive timeout waits for a change and returns an empty list if none arrives.
  - `stream({ after?, timeoutMs?, warnAfterMs? })` yields events until a result, timeout or early return. Save the last event's cursor to resume. Breaking the loop removes the listener.
  - `wait({ timeoutMs?, onEvent?, after?, warnAfterMs? })` returns the result or `null` on timeout. It awaits each callback before the next one. Use `after` with `onEvent`.
  - Every event carries the thread and turn identity, observed state, kind and cursor. `result` carries the complete result under `e.result`. A timeout leaves the turn running. Use `warnAfterMs` to get AGY idle events in scripts.
  - `result()`: how the last turn ended, or `null` while it runs.
  - `steer(text)`, `interrupt()` and `send(text, { schema, effort, model, images })`.
  - `diff({ stat })`: changes in the thread's directory since the thread started.
- A result has these fields:
  - `state`, `text`, `parsed` (the reply as JSON when you passed a `schema`) and `error`.
  - `filesChanged`: files changed with the agent's editing tools only.
  - `gitStatus`: what git sees, including files written by shell commands.
  - `commands`, each with its exit code, and `durationMs`.
  - `images`: generated images with their saved `path`, `revisedPrompt` and any `failure`.
- `all(tasksOrThunks, { limit })` runs thunks with bounded concurrency and keeps the order.
