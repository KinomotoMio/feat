# Agent Client Protocol

feat can be the agent an editor starts, or the client of another local agent. These roles are independent. Editors speak [ACP v1](https://agentclientprotocol.com/) over stdin and stdout. Invited turns use MCP for shared blackboards and [custom group tools](collaboration.md#define-what-a-participant-can-do).

## Run feat from an editor

Build the gateway with `npm ci` and `npm run build:core`. Give the editor an executable and fixed arguments. The exact configuration file depends on the editor. Here is an argv example for an existing checkout.

```json
{
  "command": "/absolute/path/to/feat",
  "args": ["acp", "--agent", "codex", "-C", "/absolute/path/to/project", "--timeout", "10m"]
}
```

Use `npm link` to make the CLI available or supply the absolute Node executable and prepend the absolute path of `bin/feat.mjs` to the arguments. A CLI installed through a version manager may not be on the editor's PATH. Do not pipe ordinary prompts to `feat acp`. It waits for ACP messages.

- `--agent codex` is the default. `claude` and `agy` also work. The adapter opens one read-only thread per editor session, forwards text as it arrives and continues that thread on the next prompt. This can spend provider quota.
- `--script /absolute/path/to/file.mjs` runs a fixed, trusted Code Mode handler per turn. The script receives `input` with `sessionId`, `cwd`, `turn` and `prompt`. The first turn is 1. Call `emit(string)` for each chunk. Return a string or a JSON-serializable value for an optional final chunk. `signal` records cancellation. Console output goes to stderr. Reserve stdout for the gateway.
- `-C` restricts session working directories to an existing root, defaulting to the launch directory. The requested path must be absolute. The gateway resolves symlinks and checks the path again before starting the handler. This limits directory selection. Programs and scripts still run with the operating system privileges of the user.
- `--timeout` applies per prompt. The default is ten minutes. Cancellation closes the handler's input pipe. Cleanup can take up to another 16 seconds. A cancelled prompt returns `cancelled`. A handler failure or deadline returns an ACP error.

The gateway handles `initialize`, `session/new`, `session/prompt`, `session/cancel` and `session/close` and streams `agent_message_chunk` through `session/update`. Different sessions can run concurrently. A session accepts only one active prompt. Use the same live connection for follow-ups. The gateway does not advertise load or resume across connections. It rejects editor-provided MCP servers, additional directories, custom system prompts and non-text content. It offers no editor file or terminal tools.

## Review a snippet

[review.mjs](../examples/review.mjs) accepts up to 8 KiB of code as plain text. Both entry points use two read-only Gemini sessions through Antigravity. Use only code you can share with that provider. The [sample](../examples/snippets/join.js) is a deliberately incomplete reduction of the admission race, not the implementation in `lib/space.mjs`.

```bash
feat run examples/review.mjs < examples/snippets/join.js
feat acp --script examples/review.mjs -C "$PWD" --timeout 3m
```

For the second command, have an ACP editor start it and send the snippet as its prompt. The script launches both reviewers in a new empty working directory and asks them to use only the three space tools. Each provider still controls which tools its model can use. A recorded command or file change prevents a complete review. The text itself is never evaluated by the host.

Each reviewer can make up to five posts. Topics, candidate defects and test inputs are their choices. One makes a claim about a literal quote on one line. The other must refer directly to the claim and supply a concrete input, expected behavior and hand trace. A script validates these fields. If the other reviewer disagrees, the original and the challenge both remain in the report. Claims on nearby lines are never merged by proximity.

`corroborated` means a second actor agrees with this precise claim. `contested` means a peer disputes it. `unverified` includes unsupported claims, uncertain votes and incomplete runs. `rejected` contains the sequence numbers of malformed posts. These are static observations. Write a real test to determine whether the behavior follows. No submission is automatically applied.

ACP displays joins, posts, references and turn completions while the review runs. The script reserves the last 15 seconds of its 150-second space for cleanup. A slow peer yields a partial report with `complete: false`. Read `feat trace NAME --json` to inspect the journal. The CLI form emits the report as JSON. Override the example model with `FEAT_DEMO_MODEL` when needed.

### Check a real disagreement with the machine

The [recorded review](../examples/traces/review.json) contains two independent claims about the same line and two cross-checks. Both peers noticed that the example takes a snapshot of the joining set. One hand trace predicts that rejecting the first ticket and immediately resolving the second loses a result. [An executable test](../test/review.test.mjs) shows that the same-turn schedule returns the result. Delaying the second resolution to a later turn reproduces the loss. [The shared roster](../lib/roster.mjs) rechecks the roster and [its integration tests](../integration/space.test.mjs) cover late admission.

## Connect another agent

Register a trusted local program that speaks ACP v1 over stdio. The CLI saves the exact argument array in `~/.feat/config.json` and never evaluates a shell command. The arguments after `--` belong to the agent. Use its own login or environment for credentials. See [OpenCode's ACP instructions](https://opencode.ai/docs/acp/) for one supported harness.

```bash
feat acp add opencode -- opencode acp
feat acp list
feat acp probe opencode --json
feat start check --agent opencode "Summarize the test layout"
feat wait check
```

`list` reads local settings only. `probe` starts the command, checks initialization and exits without opening a session or sending a prompt. The program can still read its configuration and contact its own services. Use `feat acp remove opencode` to remove the registration. Existing threads stay readable. New threads bind to a fingerprint of the configured program and arguments. Reusing a name with a different command blocks `send` until the original command is restored. This check cannot detect a different login or a change to the executable at the same path.

The first example uses the provider's own permissions. To register a command which already restricts writes, use `feat acp add reviewer --declares-read-only -- /absolute/path/to/my-agent acp --read-only`. Replace the command and flags with the provider's actual configuration. You can also edit the equivalent settings directly.

```json
{
  "acp": {
    "providers": {
      "reviewer": {
        "command": ["/absolute/path/to/my-agent", "acp", "--read-only"],
        "readOnly": true
      }
    }
  }
}
```

```bash
feat start opinion --agent reviewer --read-only "Review the input handling"
feat events opinion --json
feat wait opinion --jsonl
```

Use the same name in Code Mode, including `await s.start({ actor: "review", agent: "reviewer", prompt })`. The explicit `--agent acp --provider reviewer` spelling still works. Events and results identify the transport as `agent: "acp"` and include `provider: "reviewer"`.

`readOnly` is the operator's declaration about the command. It does not add a sandbox. Omit it for providers with no declared restriction. feat refuses `--read-only` and default invitations to groups and spaces for such a provider. When you explicitly trust a provider with its own permissions, use `s.start({ agent: "opencode", actor: "worker", mode: "provider-defined", prompt })`. That command can write or use the network according to its configuration. Generic ACP requests for interactive permission are denied, and no filesystem or terminal capabilities are offered. Trust the program you configure. Prefer absolute paths. A provider can run tools without asking the client.

Run `feat models --agent reviewer` when you need a model ID. ACP advertises the catalog on a session, so this opens an empty session without sending a prompt. A provider may retain that session. Use `-m` for a listed model, `-e` for an advertised thought level and `-i` for images on providers that accept them. feat applies model selection before checking the available thought levels. Unsupported options fail before prompting.

Use `events` or `wait` for messages, tool calls, permission refusals and plan updates. `stop` sends cancellation. A follow-up `send` requires `session/resume` or `session/load`. Continuation filters out replayed messages. Generic adapters do not provide mid-turn steering, forks, `ask`, schema constraints or a portable sandbox. To use space or group tools, the provider also needs to start the stdio MCP server supplied at session creation. A provider that ignores MCP cannot participate through text alone.

### DeepSeek Harness

Use the [ACP profile](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/acp/acp/README.md) of an installed and signed-in DeepSeek Harness. Register it once. The last two commands spend model quota.

```bash
feat acp add deepseek -- dsh --profile acp
feat acp probe deepseek --json
feat models --agent deepseek --json
feat start cut --agent deepseek --wait "Suggest a title for a short film about a programmer working late."
feat send cut --wait "Shorten that title to four words."
```

Omit `-m` to keep the profile default. To select a different entry, pass its complete `id` as a single argument. The harness can advertise two providers with the same display name. Check `image` on the probe before attaching a file.

The standard profile controls its own permissions. When those permissions are appropriate, opt in for that invitation. The example below grants one call to a temporary tool and verifies that the call arrived.

```js
const groupForCut = await group({ timeoutMs: 90000 });
let title;
groupForCut.tool("suggest", {
  schema: { title: "string" },
  run(_, args) {
    title = args.title;
    return { received: true };
  },
});
await groupForCut.start({
  agent: "deepseek", mode: "provider-defined", actor: "viewer",
  tools: ["suggest"], maxCalls: 1,
  prompt: "Use suggest once to title a film about a programmer working late.",
});
const [turn] = await groupForCut.wait();
if (turn.state !== "completed" || !title) throw new Error(turn.error ?? "No title received");
return { title };
```

The tool grant ends with this turn. A later `send` can resume the conversation, but it does not renew the grant.

## Use a native handler

To run the sample without Node, build the Rust binaries and configure the editor to launch the following program with the indicated environment. Choose an absolute, private `FEAT_HOME`.

```bash
cargo build --locked --workspace --bins --examples
FEAT_HOME="$HOME/.feat" ./target/debug/feat-acp --root "$PWD" -- ./target/debug/examples/notes
```

[notes.rs](../crates/feat-core/examples/notes.rs) saves each prompt as a post in a per-session space and returns its sequence. Replace the command after `--` to use a different trusted program. The gateway starts a new child with a fixed argv for each prompt.

1. Read one newline-terminated JSON object, `{"sessionId":"…","cwd":"/…","turn":1,"prompt":"…"}`. Prompts are limited to 1 MiB. Do not wait for EOF to begin work. EOF during processing signals cancellation.
2. Write and flush one newline-delimited `{"text":"…"}` object per chunk, each line at most 1 MiB including the newline. For a failure send `{"error":"…"}`. Use stderr for diagnostic messages.
3. Exit zero after the final chunk. Keep any durable state in the journal. A handler should clean up its own descendants on cancellation.

## Verify interoperability

Run `npm run test:integration` for the TypeScript SDK, concurrent sessions, cancellation, a native handler, a trusted script and the generic client.

To include an installed OpenCode 1.x harness, set `FEAT_TEST_OPENCODE` to its absolute executable path. The [optional integration test](../integration/opencode.test.mjs) uses an isolated home and a loopback model with canned replies. It exercises image input, model selection, incremental reads, session history, cancellation, an MCP post and a private bid through a custom tool. It was verified with OpenCode 1.19.6.

```bash
FEAT_TEST_OPENCODE="$(command -v opencode)" npm run test:integration
```

The [DeepSeek Harness test](../integration/deepseek.test.mjs) also uses an isolated home and a local model endpoint. It verifies model selection, a private tool, event delivery, a journal post and grant expiry on resume. It was verified with `dsh 0.2.3-alpha.3`.

```bash
FEAT_TEST_DSH="$(command -v dsh)" npm run test:integration
```
