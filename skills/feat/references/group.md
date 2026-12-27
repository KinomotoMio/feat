# Give someone a tool

Use `group()` when a participant needs a specific action or a private answer. Give each actor just the tools it can call. A tool is a JavaScript closure. It can access a test fixture, consult a peer or change what happens next. The host chooses what crosses that boundary.

## Try the rule without a model

Run this in `feat run -`. Two local participants use the same Rust permissions and MCP calls as real agents. Only the host sees both choices.

```js
const team = await group({ maxMembers: 2, maxCalls: 1 });
const ballots = new Map();
team.tool("vote", {
  description: "Submit your independent assessment once.",
  schema: { choice: ["ship", "hold"] },
  run({ actor }, { choice }) {
    ballots.set(actor, choice);
    return { received: true };
  }
});
await Promise.all(["ship", "hold"].map((choice, i) =>
  team.withTools({ actor: "reader" + i, tools: ["vote"] },
    ({ call }) => call("vote", { choice }))));
return { unanimous: new Set(ballots.values()).size === 1 };
```

## Invite an agent

Replace the local participants and return statement above with the following. This spends provider quota. An invited agent needs stdio MCP. Read-only is the default. Check `feat guide agents` for ACP permissions.

```js
await team.start({ actor: "reviewer", agent: "claude", tools: ["vote"],
  prompt: "Check the deadline calculation in retry.js. Call vote once, then show your evidence." });
const [result] = await team.wait();
return { state: result.state, choice: ballots.get("reviewer") ?? null, evidence: result.text };
```

- `team.start` returns an ordinary thread. Each actor name is used once. Omitting `tools` adds nothing to the prompt. Grants last one turn. New tools are available to future invitations only.
- `team.tool(name, { description, schema, run })` accepts letters, digits and underscores in names up to 32 characters, starting with a letter. Use `string`, `integer`, `number`, `boolean`, `object`, `array`, a typed array like `string[]`, or a list of allowed strings. Mark optional keys as `"note?"`. Validate nested data yourself.
- Return a JSON object. Arguments and results each have a 64 KiB limit. `run({actor, signal, callId}, args)` gets the authenticated actor separately. Calls can overlap. Record a claim before your first await. Honor aborts, especially before side effects. Cancellation cannot undo work. Exceptions stay local. Use `group({ onError(error, meta) { … } })` for diagnostics.
- Use `manual: true` in place of `run` to decide later. See `feat guide repl`. `team.events({after, timeoutMs, signal})` returns a page with numeric cursor. `team.stream()` follows requests until close. Events contain call metadata only. A fresh reader starts at the oldest of the last 4,096 events. An explicit expired cursor raises an error. A `returned` event means the core accepted the reply for delivery. Providers may retain inputs and outputs.
- Defaults are `maxMembers: 8` total, `maxConcurrent: 4`, `maxCalls: 64` per invitation, `timeoutMs: 600000`, `callTimeoutMs: 30000`. A member can have a smaller `maxCalls`. Keep a slot free if a handler may invite a peer. `team.wait()` includes later starts. Await local callbacks separately. `team.close()` cancels pending work. A group ends when its host exits.
- Use `npm run build:core` in the feat checkout on macOS or Linux. A group creates no blackboard. Handlers run with the host's permissions even if the member is read-only. Never pass model text to a shell or evaluator.
