# feat

English | [简体中文](README.zh-CN.md)

> **Claude feat. Codex**

Give a coding task to another agent in one command. When new evidence changes the plan, you or your agent can write the next step in a live JavaScript session. Ask for a second opinion, give a reviewer a private tool, or invent a way of working together that fits this task.

[Collaboration guide](docs/collaboration.md) · [Agent Client Protocol](docs/acp.md) · [Recorded sessions](site/README.md) · [Design notes](docs/architecture.md)

## How it works

- **Threads** keep their provider's session and permissions. Codex is the default. Choose `--agent claude` or `--agent agy` for Claude Code or Antigravity. These adapters support progress, steering, follow-up turns and session lookup. Use `--agent NAME` for a [registered ACP agent](docs/acp.md#connect-another-agent).
- **Code Mode** runs trusted JavaScript. Use `feat run` for a script and `feat repl` when you want to see results before deciding what to write next. Use `start` for independent threads, `group()` to define tools for individual participants, and `space()` for a shared journal. Follow any combination with `watch`.
- **The Rust core** enforces group permissions and deadlines. It orders posts and resolves competing writes in a local SQLite journal. It runs only while in use. Rust programs can link `feat-core` directly. The `feat-acp` gateway can host a native program or expose a Code Mode script to an editor.
- **Storage** follows the agent. Codex's app-server daemon owns its rollout history. feat starts the daemon on demand via its local control socket under `CODEX_HOME`. A detached runner keeps the event log for each hosted turn in `~/.feat/claude/`, `~/.feat/agy/` or `~/.feat/acp/`. The index lives in `threads.json` and blackboards in `spaces/` under that same feat home. Override it with `FEAT_HOME`.
- **Independent edits** can use `--worktree`. It checks out `HEAD` on `feat.<agent>/<name>` under `~/.feat/worktrees/<repo>-<name>`. Use `-i` to attach local images to supported agents.

## Requirements & setup

For ordinary threads, including ACP agents, install Node.js 20+ and the agent you want to use. To see the five most recent threads, run the following commands.

```bash
npm ci
npm link
feat ls -n 5
```

Skip `npm link` to use `node bin/feat.mjs` directly. For groups, shared spaces, trace export or serving ACP to an editor, install Rust 1.89+, Cargo and a C compiler for bundled SQLite. Rebuild the binaries after changing the Rust workspace.

```bash
npm run build:core
feat run examples/hello.mjs
```

This local example tries to claim one task twice, shows the conflict and cites the winning claim. It needs no account or model. The [web demo](https://kinomotomio.github.io/feat/) and [offline replays](site/README.md) are optional.

### Change the collaboration as the task changes

The following examples use local participants by default. Groups run on macOS and Linux. Unset `FEAT_EXAMPLE_AGENT` to ensure the examples stay offline.

```bash
feat guide
feat run examples/blind.mjs
FEAT_DEMO_CASE=solo feat run examples/escalate.mjs
FEAT_DEMO_CASE=peer feat run examples/escalate.mjs
feat run examples/release.mjs
```

A reviewer who already has the gateway reserve finishes alone. With the value missing, the same script creates a new tool, invites a second participant, and returns its evidence to the waiting reviewer. In the [release example](docs/collaboration.md#decide-in-the-middle), only a disagreement requires a decision. Try changing that decision live in `feat repl`. Node 20.12+ supports relative imports in scripts.

### Optional local music

Run `npm run build:audio` once, then `feat music follow lofi --volume 20` for continuous accompaniment that fills out as agents join. Switch with `feat music style orchestra` or `feat music style bebop`. Use `feat music stop` to turn it off. On macOS, `npm run menubar` builds and opens a native monitor and player using the [same CLI protocol](docs/music.md).

### Connect another agent

If OpenCode is installed, register its ACP command. Registration only updates local settings. A probe initializes the connection. The last command sends a prompt under OpenCode's own permissions and can spend quota.

```bash
feat acp add opencode -- opencode acp
feat acp probe opencode
feat start check --agent opencode --wait "Summarize the test layout"
```

For [DeepSeek Harness](docs/acp.md#deepseek-harness), register the installed `dsh` profile with `feat acp add deepseek -- dsh --profile acp`. Use `--agent deepseek` with the same commands.

Use `feat acp list` to see registered programs. Only add `--declares-read-only` if the command already enforces that restriction. A default group or space invitation requires this declaration and a provider that supports stdio MCP. See [ACP setup](docs/acp.md#connect-another-agent).

### Try the live examples

Sign in only to the providers you plan to use. The following commands launch Gemini sessions through Antigravity and use your allowance.

```bash
feat run examples/studio.mjs
feat run examples/triage.mjs
FEAT_DEMO_CASE=solo feat run examples/recruit.mjs
FEAT_DEMO_CASE=peer feat run examples/recruit.mjs
```

The last pair runs the same reviewer script on two inputs. Only the second recorded run recruited the gateway owner. [See the checks and raw events](docs/collaboration.md#recorded-experiments).

### Provider setup

- **Claude Code** signed in via `claude auth login`, for `--agent claude` and `claude:` sessions (checked against 2.1.354 on macOS). Sessions are looked up in `CLAUDE_CONFIG_DIR` and `~/.claude`; list any others under `claude.configDirs` (see [Settings](#settings))
- **Antigravity CLI** signed in via `agy login`, for `--agent agy` and `agy:` sessions (checked against 1.6.1 on macOS)
- **Codex CLI** signed in via `codex login` (prototype checked against `codex-cli` 0.162 on macOS/Linux)

### Development checks

`npm test` runs the JavaScript tests. `npm run test:all` adds the Rust suite, real child processes and ACP SDK interoperability without calling a model. The [site guide](site/README.md) covers browser tests and music.

## Modes

What a thread may do without asking goes by each agent's own names:

| Agent | Modes |
|---|---|
| Codex | `read-only`, `workspace-write`, `approve-for-me` (Codex reviews what leaves the sandbox), `danger-full-access` |
| Claude Code | `plan`, `acceptEdits` (commands run in Claude Code's sandbox), `auto`, `dontAsk`, `bypassPermissions` |
| Antigravity | `plan`, `accept-edits` (commands run in its sandbox and cannot write or use the network), `auto` (Antigravity reviews what leaves the sandbox) |

Set defaults in `~/.feat/config.json`:

```json
{ "codex": { "mode": "workspace-write" }, "claude": { "mode": "auto" } }
```

An agent you leave out follows its own configuration. **If you have set Codex to full access, its threads get full access too.** A configuration that waits for your approval becomes the agent's automatic mode. `feat start` and `feat show` print the mode in effect, and a thread keeps its mode for later turns.

## Settings

`~/.feat/config.json` has one section per agent (`codex`, `claude`, `agy`, `acp`). Every key is optional, and an unknown one is reported rather than ignored.

```json
{
  "codex": { "mode": "workspace-write" },
  "claude": { "configDirs": ["~/work-account"], "allowAccountSwitch": true },
  "agy": { "command": ["my-wrapper", "agy"] }
}
```

| Key | Agents | Meaning |
|---|---|---|
| `mode` | `codex`, `claude`, `agy` | What new threads may do without asking; see [Modes](#modes) |
| `command` | `codex`, `claude`, `agy` | What to run instead of the agent's usual command, as a program followed by leading arguments. For Claude Code it must respect `CLAUDE_CONFIG_DIR`, or `feat` cannot tell accounts apart |
| `configDirs` | `claude` | More Claude Code configuration directories, one per account |
| `allowAccountSwitch` | `claude` | When a thread's own account is signed out or has hit its limit, let `feat send` continue with another signed-in account. That account then receives the whole conversation. Off by default |
| `providers` | `acp` | Trusted [commands and read-only declarations](docs/acp.md#connect-another-agent) |

## Quick start

Start a task in its own git worktree, check on its progress, review the diff, and clean up:

```bash
# Start a background thread from a brief file in an isolated worktree
feat models                         # inspect current model IDs and effort options
feat start api-auth -f brief.md --worktree -m <model-id> -e <advertised-effort>

# Inspect active threads and recent steps
feat ls
feat show api-auth

# Nudge a running turn without interrupting it
feat steer api-auth "Keep backwards compatibility for existing session tokens"

# Wait for the turn to finish and inspect all changes since task start
feat wait api-auth
feat diff api-auth

# Ask for a follow-up turn on the same thread, or drop it from feat's index
feat send api-auth "Add a unit test for expired tokens" --wait
feat forget api-auth
```

## CLI reference

| Command | Description |
| --- | --- |
| `feat start <name> [prompt]` | Start a thread (`--agent name`, `-f file`, `-C dir`, `--worktree`, `--from session`, `-m model`, `-e effort`, `--mode mode`, `--read-only`, `--net`, `--add-dir dir`, `-i image`, `--schema file.json`, `--wait`). Without `-m`, it uses the current catalog default. |
| `feat ls [-n count] [--agent name]` | Show recent matching threads, newest first. Add `--faded` for archived threads |
| `feat models [--agent name] [--all] [--provider id]` | List the models an agent currently offers (`--all` includes Codex's hidden ones) |
| `feat quota [--agent name]` | Show how much of each agent's allowance is left, per signed-in account. Starts no turn |
| `feat show <name\|session> [-n 15]` | Show thread state and its latest `n` steps; also works on sessions `feat` did not start |
| `feat wait <name> [--timeout 30m]` | Stream progress until the current turn ends and print its result |
| `feat events <name> [--after cursor]` | Read a batch of changes for the current turn |
| `feat result <name>` | Print how the last turn ended |
| `feat steer <name> <text\|-f file>` | Add guidance to a running turn without stopping it |
| `feat send <name> <text\|-f file>` | Start a new turn on a stopped thread (`-i image`, `--schema file.json`, `-m`, `-e`, `--wait`) |
| `feat ask <session> <question\|-f file>` | Ask any session (`codex:<id>`, `claude:<id>`, `agy:<id>`, or a `codex://threads/` link) through a temporary read-only copy (`-m`, `-e`, `--schema`, `--timeout 10m`). The original is not changed. |
| `feat stop <name>` | Interrupt the running turn |
| `feat diff <name> [--stat]` | Show committed and uncommitted changes since the thread started |
| `feat fade <name\|session>...` | Put sessions into the agent's own archive, where they stay readable; `feat ls --faded` lists them. Codex only: Claude Code and Antigravity offer no command for it. `feat archive` does the same |
| `feat encore <name\|session>...` | Bring archived sessions back, without running anything. `feat unarchive` does the same |
| `feat forget <name>` | Remove the thread from `feat`'s index (Codex keeps the underlying thread) |
| `feat run <script.mjs \| - \| -e code>` | Run trusted code with `group`, `space`, `watch` and the [thread API](skills/feat/references/scripting.md) |
| `feat repl` | Keep Code Mode open across decisions |
| `feat guide [topic]` | Read the short delegation guide with `feat guide start`, or find an example by topic |
| `feat trace <space> [--after seq]` | Replay posts after a sequence. Choose `--json`, `--jsonl` or `--html` |
| `feat acp add NAME -- COMMAND ...` | Register a local command. Use `list`, `probe NAME` or `remove NAME` to manage it |
| `feat acp [--agent name \| --script file] [-C root]` | Serve [ACP v1](docs/acp.md) to an editor on stdio |
| `feat report <text\|-f file> [--thread name]` | Save a diagnostic report for `feat` itself under `~/.feat/reports/` |

Use `--json` for machine-readable CLI results. Prompts can be piped via stdin. Generic ACP agents also accept `--agent acp --provider NAME`. Model discovery with `feat models --agent NAME` opens an empty ACP session without sending a prompt. When serving an editor, `feat acp` reserves stdio for the protocol.

## Watching progress and reading changes

`feat wait`, `feat start --wait` and `feat send --wait` print progress on stderr and the final result on stdout. The clock shows local observation time. Attaching to a running task first shows steps already visible in this turn. Plain `wait` on an already finished turn prints just the result.

| Goal | Command |
|---|---|
| Result only | `feat wait api-auth --quiet` |
| One JSON result for scripts | `feat wait api-auth --json` |
| One JSON event per line through completion | `feat wait api-auth --jsonl` |
| Read one batch and return immediately | `feat events api-auth --json` |
| Read changes since the last batch, waiting up to five seconds | `feat events api-auth --after "$cursor" --timeout 5s --json` |
| Resume a live stream | `feat wait api-auth --after "$cursor" --jsonl` |

`events --json` returns `{ name, agent, id, turnId, state, cursor, events }`. The first read starts at the beginning of the current turn. Save `cursor` and pass it to `--after` next time. You can also save the cursor on any JSONL event. Readers are independent. Omit the old cursor after starting a new turn. A timed batch read with no changes succeeds with an empty events array.

Kinds include `started`, `message`, `plan`, `command`, `tool`, `files`, `image` and `result`. Waiting can also produce `idle` and `timeout`. Tools can update the same `index`. Append text when `append: true`. Events reflect changes between observations, so a short command may appear already completed. Codex can announce a command start only to live subscribers and add it to history when it finishes. To react during execution use `stream()`, `wait` or a timed batch read. AGY pictures are detected in the session directory and may appear well before the turn ends.

Claude Code emits a `retry` event when it schedules another API attempt. Check `attempt`, `maxRetries`, `httpStatus` (null without an HTTP response), `reason` and `delayMs`. The event time `at` and estimated next attempt `retryAt` are Unix timestamps in milliseconds. Retries keep the turn running. Use `result` for the final outcome.

### Reacting in Code Mode

Even if the outer REPL buffers output until exit, `feat run` can act on events locally. This script returns control on the first saved image, failed command, final result or 30-second deadline. Leaving the loop detaches the reader and lets the task continue.

```bash
feat run - <<'EOF_SCRIPT'
const t = thread("api-auth");
for await (const e of t.stream({ timeoutMs: 30_000 })) {
  if (e.kind === "image" && e.path) return e;
  if (e.kind === "command" && e.status === "failed") return e;
  if (e.kind === "result" || e.kind === "timeout") return e;
}
EOF_SCRIPT
```

Resume with `t.stream({ after: cursor })` or fetch one batch with `await t.events({ after: cursor, timeoutMs: 5000 })`. For a result plus live callbacks, use `t.wait({ onEvent: async e => { … } })`. All three agents share these methods. See [scripting examples](skills/feat/references/scripting.md).

### Waiting and exit codes

Wait defaults to no deadline. Exit codes are 0 (completed), 1 (failure or command error), 2 (interrupted) and 124 (wait timed out). With `--timeout 30m`, a timeout prints `still running` (`null` with `--json`, a `timeout` event with `--jsonl`) and leaves the task running.

For AGY, `show` displays the latest event log or image update. After five minutes without visible activity, a waiting command warns once. New activity resets the timer. Use `--warn-after 2m` to adjust it or `--warn-after 0` to disable it. A subagent may still be working.

Each Codex turn records the daemon version, PID and process start time when available. If these change and the turn is interrupted, `show`, `result` and wait results flag a possible restart. Check existing work before continuing.

## Scripting with `feat run`

When fanning out across parallel tasks, enforcing structured JSON output (`schema`), or running multi-step review loops, use `feat run`. Top-level `await` is supported, and any returned value is printed as JSON:

```bash
feat run - <<'EOF'
const jobs = ["queue", "store"].map((name) =>
  start({
    name,
    prompt: `Implement the ${name} module according to SPEC.md and run npm test.`,
    worktree: true,
    sandbox: "write",
    schema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        risks: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "risks"],
      additionalProperties: false,
    },
  })
);

const threads = await Promise.all(jobs);
const results = await all(threads.map((t) => () => t.wait()), { limit: 2 });
return results.map((r) => ({ name: r.name, state: r.state, report: r.parsed, git: r.gitStatus }));
EOF
```

### Let members work together

A standalone `start()` thread may outlive the script. An invitation through `s.start()` lasts for one turn. Use `await s.wait()` before returning. Leaving the script closes its spaces and cancels unfinished members. The journal remains readable. Review model-written scripts before running them with your local permissions.

See [collaboration primitives and limits](docs/collaboration.md), [editor integration](docs/acp.md) and [native Rust usage](docs/architecture.md).

## Agent skill

`feat guide start` prints the same brief an agent receives when it opens the skill. `feat guide` lists the longer examples by topic.

[`skills/feat/`](skills/feat/SKILL.md) packages `feat` as a reusable skill for coding agents (such as Claude Code, Antigravity, or Cursor), including guidance on writing self-contained briefs, worktree isolation, reviewing diffs, and [generating/editing raster images](skills/feat/references/image-generation.md).

Symlink it into your agent's skill directory to enable it:

```bash
# Example: Claude Code
ln -s "$(pwd)/skills/feat" ~/.claude/skills/feat

# Example: Antigravity
ln -s "$(pwd)/skills/feat" ~/.gemini/config/skills/feat
```

## Coming from cdx

`feat` was called `cdx`. To keep your threads and settings, run `mv ~/.cdx ~/.feat` while no thread is running, then `npm link` again and replace the skill's symlink. Branches are now named `feat.<agent>/<name>`; existing ones keep their names.

## Reliability notes

- **Other sessions are read-only:** For a session `feat` did not start, it can look (`show`, `result`), ask (`ask`), or start new work from it (`start --from`), but never steers, stops, or adds turns. Codex reports a session running in another app as interrupted; `show` marks that uncertainty. Codex will not delete a session while a thread made with `--from` still exists.
- **Built-in adapters**. A thread runs in the agent's own mode, chosen by `--mode`, then by your settings in `~/.feat/config.json`, then by your configuration of that agent (see [Modes](#modes)). `--read-only` and `ask` never write in the working directory, whatever the configuration says. Nobody is there to approve anything, so feat never leaves a thread waiting for it.
- **Baseline diffs:** New tasks record their starting `HEAD` commit; `feat diff` includes both subsequent commits and uncommitted working-tree changes. Older entries without a recorded baseline compare against `HEAD`. Diffs in shared directories may include other writers' changes.
- **Uncertain startups stay inspectable:** Failed or timed-out starts remain in `~/.feat/threads.json` (`pending:<name>` or `failed-or-unknown`) rather than being silently discarded. Check `feat show` / `feat result` before retrying or forgetting—a timed-out RPC may still have reached the daemon. Worktrees are retained for recovery.
- **Retries**. Ordinary Codex requests default to 30 seconds. Mutations are never automatically replayed. Supply an `id` when you may need to retry an identical post.
- **Concurrent writers**. A lock directory and atomic rename protect `threads.json`. feat recovers abandoned owner markers. Check for active writers before removing a legacy plain lockfile. Only one sender can claim a hosted turn number.

## License

[MIT](LICENSE)
