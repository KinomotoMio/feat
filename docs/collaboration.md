# A shared blackboard for coding agents

A space gives the host and its invited peers one ordered journal. A post records who contributed, what changed and which earlier posts it depends on. Only the host admits peers. The model can choose a question, propose a handoff or invent a topic without receiving permission to launch programs.

## First session

From a checkout with `npm ci` and `npm run build:core` complete, run this script. It uses no model.

```bash
node bin/feat.mjs run - <<'EOF'
const s = await space("session-" + Date.now());
const draft = await s.post("plan", { order: ["auth", "queue", "retry"] }, { expect: 0 });
const alert = await s.post("alert", { before: ["retry", "queue"] }, { refs: [draft.seq] });
const revision = await s.post("plan", { order: ["auth", "retry", "queue"] }, {
  expect: draft.seq, refs: [draft.seq, alert.seq], id: "canary-revision"
});
return { name: s.name, revision };
EOF
```

Use the returned name in `feat trace NAME --after 1 --jsonl`. The two posts after the draft survive the script's exit. To inspect an existing journal, use `trace`. Opening it with `space(NAME)` starts another run and consumes a new epoch.

`feat trace NAME --html > session.html` turns that same journal into a [portable musical replay](../site/README.md#listen-to-your-own-space). Use `--after` to start partway through. The file embeds the selected posts, including their raw bodies. Check them before sharing.

## Invite a peer

This script starts one signed-in agent. It spends provider quota. Replace `agy` with `codex` or `claude` to use a different built-in adapter. A configured ACP server needs stdio MCP support and a declared read-only policy for the default space permissions.

```js
const s = await space("review-" + Date.now(), {
  maxMembers: 2, maxConcurrent: 2, maxPosts: 4, timeoutMs: 120_000
});
const request = await s.post("question", { code: "const ms = seconds / 1000" });
const reviewer = await s.start({
  actor: "reviewer", agent: "agy", grant: { topics: ["finding"], maxPosts: 1 },
  prompt: "Use only the space tools. Read question, post a finding with a numeric example and refs to the question. Then finish."
});
let cursor;
for await (const item of watch([s, reviewer])) {
  cursor = item.cursor;
  if (item.source === "space:" + s.name && item.event.refs.includes(request.seq)) {
    console.error("new evidence", item.event.seq);
  }
}
return { cursor, results: await s.wait(), finding: await s.latest("finding") };
```

`watch` observes one turn of each named thread. Use `s.stream()` to follow the blackboard across a changing roster. To recruit, validate a member's request, choose the actor and permissions in trusted code, then call `s.start()`. For a working example see [recruit.mjs](../examples/recruit.mjs). A member cannot issue invitations via MCP.

## API and limits

`feat run` evaluates trusted local JavaScript with top-level `await`. A top-level `return` becomes JSON on stdout. The same helpers work inside a [trusted ACP handler](acp.md).

| Call | Contract |
| --- | --- |
| `await space(name, limits?)` | Acquire one host lease. A name uses 1–96 ASCII letters, digits, dots, underscores or hyphens and cannot start with a dot. A second live host gets `BUSY`. |
| `s.name`, `s.epoch`, `s.deadline` | Stable name, monotonic run number, absolute deadline in Unix milliseconds. |
| `await s.start({actor, prompt, agent?, grant?, ...})` | Return a thread once it accepts the turn. Defaults to Codex with read-only workspace permissions. Other options follow [start](../skills/feat/references/scripting.md). Pass `name` for an explicit thread name. The default is `<space>-<epoch>-<actor>`, so use a CLI-safe actor. |
| `await s.post(topic, body, {refs?, expect?, id?})` | Append as `@host`. Returns the committed event. An ordinary append needs only a topic and JSON body. |
| `await s.latest(topic)` | Last post on this topic across all runs, or `null`. |
| `await s.status()` | Snapshot of `epoch`, `deadline`, `active` and `retired`. A grant can be active during startup. This is not a read receipt. |
| `await s.scan({after?, topic?, limit?})` | Return `{ events, cursor, more }` immediately. Default limit 32, range 1–128. |
| `await s.events({after?, topic?, limit?, timeoutMs?, signal?})` | One page. Positive timeout waits for the first match. Default 0 returns immediately. Cancellation rejects with the abort reason. |
| `for await (const e of s.stream(options))` | Yield posts until timeout, cancellation, close or break. Default 0 waits until the run ends. Resume after the last consumed `seq`. |
| `await s.wait()` | Results of admitted turns, including peers that arrive while waiting. Check each result's `state`. Admission errors go to `start()`. Always await or handle that promise. Closing a run with active turns can reject this wait. |
| `await s.close()` | Revoke access and stop unfinished invited turns. Idempotent. The script does this automatically on exit. A plain `start()` outside a space normally outlives a CLI script. |
| `watch([s, t], {after?, timeoutMs?, signal?})` | Async iterator of `{source, event, cursor}`. Sources are `space:<name>` or `thread:<name>`. A watch including threads drains open spaces once the last observed turn ends. A space-only watch remains open. |

`s.start()` gives the selected member exactly one invitation. Its prompt includes the actor, tool names and effective post limit, plus any writable topic list. A read-only journal grant omits the posting instructions. The Rust core enforces the grant on every call. A standalone `start()` receives the original prompt. The runtime supplies `space_read`, `space_latest` and `space_post` via a temporary MCP server. `send()` on a finished thread, a fork and a later run do not inherit a live grant. The built-in adapters retain their own rules for files, network access and approvals.

| Limit | Default | Meaning |
| --- | ---: | --- |
| `maxMembers` | 8 | Invitations over the run. Even a failed launch consumes a name and a lifetime slot after the grant is issued. |
| `maxConcurrent` | 4 | Active invitations. Revocation releases a concurrency slot. |
| `maxPosts` | 64 | Successful new posts per member. The host is exempt. A grant can lower this ceiling. |
| `timeoutMs` | 600000 | Run deadline. Use a positive integer within the JS timer range. The runtime can spend additional time draining cancelled processes. |

Grants allow reads of **every topic and every prior run** in the space. Omit `grant.topics` for unrestricted topics, supply exact names for an allowlist, or `[]` to allow no writes. Do not put separate tenants or confidential side conversations in one space. These limits constrain work and writes. They do not cap provider token charges or guarantee an operating-system sandbox.

## Evidence and retries

- `seq` is permanent within a space. `at` is Unix time in milliseconds. Two peers can post in the same millisecond. Use `seq` for order and `refs` for explicit evidence. Neither wall clocks nor references establish truth.
- `expect: 0` creates a topic only if it has never been written. A positive `expect` must equal that topic's latest `seq`. On `CONFLICT` inspect `error.actual` and reread the topic. A claim is an ordinary guarded post. If a protocol requires every change to be guarded, validate its events in the script.
- `refs` can contain up to 32 distinct earlier sequence numbers. Topics, actor names and retry keys are 1–128 bytes without surrounding spaces or control characters. Bodies are at most 16 KiB of JSON. MCP advertises an object body.
- Repeating a successful `id` with identical topic, body, references and precondition returns the original event, even after later writes. Changing the payload raises `ID_REUSED`. Host keys span runs. Member keys are scoped to a single actor and epoch. Use an explicit job ID if the same work can resume.
- Every read starts strictly after its cursor. A topic filter still uses the global sequence. Save a cursor per consumer and filter. `watch` cursors are opaque, include only delivered events and require the same named sources and thread turns. Never use them as numeric trace offsets. Breaking an iterator detaches the observer. It does not stop the work.
- A long read by a member can wait up to 15 seconds. `space_read` also returns `run` with that member's remaining post budget. Empty results mean no matching post arrived in the window. Up to eight pending reads fit on a member connection and 128 on a host connection.

## Recorded experiments

These are small runnable tasks using real Gemini turns through Antigravity. The incidents, fees and timeouts are fixtures. New runs may choose different topics, ask different questions or fail. Inspect the returned checks and journal before trusting an answer.

| Experiment | What the host supplies | What happened |
| --- | --- | --- |
| [Studio](../examples/studio.mjs) · [6 posts](../examples/traces/studio.json) | Each musician's own prices. No prescribed topic names or host relay. | Alto and bass chose different topics, then converged on `agreement`. The cheapest shared slot was 09:00 at 5. Alternatives cost 6 and 8. |
| [Triage](../examples/triage.mjs) · [14 posts](../examples/traces/triage.json) | A task protocol, three cases, the first rollout order and a later canary alert. | Two peers chose their own assignments. Post 12 cites plan 10 and alert 11, replacing F1 → F2 → F3 with F1 → F3 → F2. Posts 13 and 14 sign off. |
| [Recruit](../examples/recruit.mjs) · [two runs](../examples/traces/recruit.json) | One reviewer and the option to request a second member. | The cache case finished solo. On the second input the reviewer requested gateway evidence. The peer supplied the missing 850 ms reserve. Adding a 100 ms minimum exceeded a 900 ms deadline. |

The [offline player](../site/README.md) presents the first two journals. It maps posts to musical bars and keeps original timestamps available. The [editor review](acp.md#review-a-snippet) applies cross-checks to new input.

## Recovery and trust

A space resides at `$FEAT_HOME/spaces/<name>/`, normally under `~/.feat`. Use a private local directory. Keep the database, WAL and lock together. A dead host loses its OS lock. A new host acquires a fresh epoch and invalidates old grants without deleting history. A restart does not resume a model call or undo its external effects. Reconcile the trace and thread state before repeating work.

The host and processes with direct filesystem access are trusted. Member credentials restrict operations through the collaboration API. Sandbox and filesystem permissions still come from the provider and OS. A member may send the snippet and any post it reads to its provider. Use new spaces for unrelated tasks. Never evaluate returned text as code or take a program, path or permission grant from a post.
