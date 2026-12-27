# Decide while a turn is running

Use `feat repl` in a terminal you can keep open between tool calls. It is a local JavaScript REPL with the same helpers as `feat run`. Enter expressions, use top-level `await` and keep variables for later. Only type trusted code. Use `.exit` to close groups and spaces. Independent threads stay alive.

## A decision you can try offline

Enter these lines in one REPL. This is a local participant. The call stays open until you answer it, cancel it or its deadline passes.

```js
const team = await group({ callTimeoutMs: 120000 })
team.tool("check_budget", { manual: true, schema: { remainingMs: "integer" } })
const job = team.withTools({ actor: "reader", tools: ["check_budget"] }, ({ call }) => call("check_budget", { remainingMs: 50 })).catch(e => ({ error: e.code }))
const first = await team.events({ timeoutMs: 2000 })
team.pending()
```

Inspect the request. Suppose you now learn that the downstream service needs at least 100 ms. You can introduce that knowledge here, or ask a new participant to verify it first.

```js
const [q] = team.pending()
await team.reply(q.callId, { safe: q.args.remainingMs >= 100 })
await job
await team.events({ after: first.cursor })
```

`pending()` shows only unanswered manual requests. `reply` returns true once Rust accepts the answer for delivery. A late or duplicate answer returns false. A failed decision can be an ordinary reply such as `{ available: false }`.

## With a live agent

Start the team and define the tool as above. Use `team.start({actor, agent, tools, prompt})` to invite a real agent. Tell it when a question warrants calling the tool. Keep the thread handle. Check `team.pending()` or `await team.events({after, timeoutMs: 5000})`. Use `team.reply` before waiting for a turn that depends on your answer.

Reuse the cursor returned by the last page. Guessing a future sequence fails. To wait across unrelated activity, let the stream track the position.

```js
for await (const event of team.stream({ timeoutMs: 10000 })) {
  if (event.kind === "call" && team.pending().length) break
}
team.pending()
```

A new tool can serve a new participant immediately. Existing invitations retain their original grants. Reuse ordinary closures for rules you expect to change. Keep hard permission and cost limits outside the model's control. See `feat guide group` for tool definitions and `feat guide run` for thread methods.
