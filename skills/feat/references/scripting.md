# Code Mode

`feat run FILE`, `feat run -` and `feat run -e '…'` run trusted local JavaScript with top-level `await`. Return the part you need as JSON. To keep bindings and live invitations across decisions, use `feat repl` and see `feat guide repl`.

On Node 20.12+, `await import("./helper.mjs")` resolves beside the script file, or in the current working directory for `-e` and stdin. Node 20 can emit a VM loader warning on stderr. Keep prompts and other untrusted input out of executable source.

A script can inspect an existing turn and leave it running. This one waits for the next command failure, final answer or a 15-second timeout.

```js
const t = thread("review");
for await (const e of t.stream({ timeoutMs: 15_000 })) {
  if (e.kind === "command" && e.status === "failed") return e;
  if (e.kind === "result" || e.kind === "timeout") return e;
}
```

`watch([a, b])` merges streams from threads, groups and spaces. It yields `{source, event, cursor}`. To resume, pass `{after: cursor}` with the same sources. Breaking the loop detaches readers. Watching a mix drains group and space events after the last watched thread finishes.

For private tools and live decisions see `feat guide group`. For a durable shared journal see `feat guide space`. Both own their invited turns. A standalone `start` continues after the script returns.

## Start independent work

```bash
feat run - <<'EOF'
const { readFileSync } = await import("node:fs");
const pieces = ["queue", "store"].map(name =>
  start({ name, prompt: readFileSync(`briefs/${name}.md`, "utf8"), worktree: true,
          schema: { type: "object", properties: { summary: { type: "string" }, risks: { type: "array", items: { type: "string" } } },
                    required: ["summary", "risks"], additionalProperties: false } }));
const threads = await Promise.all(pieces);
const results = await all(threads.map(t => () => t.wait()), { limit: 3 });
return results.map(r => ({ name: r.name, state: r.state, report: r.parsed, git: r.gitStatus }));
EOF
```

Each script run is a new process. Write a complete script for each round instead of re-running an edited earlier one, which would start its threads again. Each thread needs a unique name.

## Respond while a turn runs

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

- `start({ name, prompt, agent?: string, cwd?, worktree?, from?, model?, effort?, mode?, sandbox?: "write" | "read", network?, addDirs?, images?, schema? })` returns a thread handle as soon as the agent accepts the work. `mode` is `--mode`. Instead of it, `sandbox: "read"` is `--read-only`, and `sandbox: "write"` requests a built-in agent’s workspace mode (for Antigravity that is `accept-edits`, with the limits below). `images` attaches local image files, as `-i` does on the command line.
- For a registered ACP agent use `start({ name, prompt, agent: "reviewer" })` or `s.start({ actor, prompt, agent: "reviewer" })`. Look up `feat acp list` first. Model, effort, images and follow-up turns depend on advertised capabilities. See [provider permissions](agents.md#registered-acp-agents).
- `ask(session, question, { model, effort, schema, images, timeoutMs })` returns `{ from, state, text, parsed, error }`.
- `fade(nameOrId)` archives a finished thread and `encore(nameOrId)` brings it back; `list({ archived: true })` lists the archived ones.
- `thread(nameOrId)` returns a handle to a thread feat started earlier. `list()` returns active and completed threads with their state. Use `list({ limit: 5, agent: "agy" })` for the newest matching threads.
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
