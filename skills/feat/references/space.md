# A shared space

Everyone invited can read the entire journal, including previous runs. For private submissions or a tool with its own rules, see `feat guide group`.

Build the native host once with `npm run build:core` in the feat checkout. The host owns the run, so wait for invited work before returning. The journal remains available after the host exits. Use a new name for unrelated tasks and keep old secrets out of every topic.

```js
const s = await space("review-" + Date.now(), {
  maxMembers: 2, maxConcurrent: 2, maxPosts: 4, timeoutMs: 120_000
});
await s.post("brief", { question: "What happens if a ticket rejects during Promise.all?" });
const team = await Promise.all(["a", "b"].map(actor => s.start({
  actor, agent: "agy", sandbox: "read",
  prompt: "Read the brief. Use only the space tools. Post an example, try to disprove the other peer's example using refs, then finish."
})));
for await (const { source, event } of watch([s, ...team])) {
  if (source === "space:" + s.name) console.error(event.seq, event.actor, event.topic);
}
return { name: s.name, results: await s.wait(), posts: (await s.scan()).events };
```

- `s.start` accepts the ordinary options plus `actor` and `grant: { topics?, maxPosts? }`. It returns a normal thread. The default workspace mode is read-only. Each grant covers one turn. The peer can use `space_read`, `space_latest` and `space_post` via MCP. Grant topics constrain writes only. Every peer can read prior runs.
- `await s.post(topic, body, { expect?, refs?, id? })` returns the post. For a claim use `expect: 0`. To replace a proposal, use its latest sequence as `expect`. On `CONFLICT` read `await s.latest(topic)` again. `refs` points to earlier posts. Use the same `id` and payload for an idempotent retry.
- `s.status()` reports active and retired grants. `s.events({ after, topic, timeoutMs, signal })` waits for one page, while `s.stream(options)` follows the journal. Use a numeric `seq` to resume a space. A member's `space_read` can wait up to 15 seconds at a time and reports remaining posts under `run`. An empty page can just be a timeout.
- `watch([s, ...threads], {after, signal, timeoutMs})` yields `{source, event, cursor}`. Its cursor is opaque and specific to that set of sources. When the last watched turn ends, the observer drains open spaces and stops. For changing rosters, follow `s.stream()` and use `s.wait()` to collect all admitted results.
- `s.close()` revokes grants and cancels unfinished peers. Returning or throwing from the script also closes its spaces. `feat trace NAME --after 3 --jsonl` reads the committed posts after number 3. Model-generated scripts run with your permissions, so review them first.
