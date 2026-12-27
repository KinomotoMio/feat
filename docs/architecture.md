# A Rust library with more than one host

**Decision.** Keep durable coordination in `feat-core`. Expose the same library directly to Rust applications and through stdio to Code Mode and MCP. Keep JavaScript available in a separate Node process. Keep the changing CLI adapters in Node for now. Run ACP's editor-facing endpoint in Rust.

**中文摘要** 协作的长期约束由 Rust 执行。模型可以用 JavaScript 临时写分工、邀请和验收规则。需要完全原生的入口时，Rust 程序直接链接 `feat-core`，编辑器通过 `feat-acp` 调用它，无需启动 Node。现有 CLI 和三家适配器仍运行在 Node 上。只运行一个 Rust 网关并不会让用 JavaScript 编写的处理器变成原生程序。

## Boundaries

```mermaid
flowchart LR
  editor[ACP editor] --> gateway[feat-acp]
  gateway --> script[Trusted Code Mode handler]
  gateway --> rust[Native handler]
  cli[feat run] --> script
  script -->|host RPC| host[feat-core host]
  script <-->|calls and results| group[feat-core group]
  agent -->|MCP stdio| bridge[feat-core connect]
  bridge <-->|private Unix socket| group
  group --> lib
  script --> adapter[Agent adapters]
  adapter -->|single-turn invitation| agent[Agent CLI]
  agent -->|MCP stdio| member[feat-core mcp]
  host --> lib[feat-core library]
  member --> lib
  rust --> lib
  lib --> db[(One SQLite journal per space)]
```

- **The library** owns the SQLite schema, host lease, grants, deadline, limits, deduplication, evidence references, guarded writes and replay. Every process uses the same implementation. One handle represents one connection. Host and member credentials are separate.
- **The Rust transports** expose the library as host RPC and three MCP tools. Host requests have numeric IDs. A bounded queue lets a long read share a connection with writes. A local post wakes pending readers. Independent processes check for changes on an 80 ms tick while reads are outstanding. The event loop holds no transaction while waiting.
- **The script** chooses policy. A question can cause a new invitation. A plan can require signatures or an external test. These are small programs in [examples](../examples), outside the storage and transport APIs.
- **The adapters** own provider-specific rules for start, follow-up, steering, permissions, streaming and cancellation. Hosted turns are tracked using a lifetime pipe. For an owned Codex turn a separate guard can interrupt only its recorded daemon thread and turn ID. An ordinary independent CLI thread retains its background lifetime.
- **The gateway** accepts the editor protocol, validates the root and serializes turns within each session. Its handler receives user text as data. A trusted Rust executable can use the library directly. A Code Mode handler also receives cancellation and streaming helpers.

## Ephemeral groups

A group keeps one Rust process for the lifetime of its trusted host. Its private Unix socket carries only authenticated MCP requests. The separate stdin pipe carries invitations, revocations and replies. Each invitation snapshots a catalog. A later registration gives no existing participant extra authority. Both the local test participant and the provider bridge use the same Rust call path.

The `feat_core::Group` library checks actor uniqueness, tool names, deadlines and per-member budgets. The broker scopes request IDs by connection, assigns its own callback IDs, bounds pending calls and cancels them on disconnect, revocation, timeout or owner exit. The script validates arguments against the exposed schema and runs a host closure, or holds a manual request for a live decision. A successful reply means the broker accepted it for delivery. The provider can still fail afterwards.

There is no group database. Only call metadata is kept in a bounded in-memory stream. Applications decide what to persist, for example a sanitized decision in a separate space. Provider transcripts have their own retention rules. A read-only member can still invoke every capability the host granted it. Tool handlers and local participants are trusted JavaScript, and abort signals require cooperation from a running handler.

## What holds after a crash

| Event | What the runtime enforces | What the script must decide |
| --- | --- | --- |
| Two writers race for a topic | SQLite serializes the precondition check and insert. One `expect: 0` wins. | Re-read the winning post. Decide whether a handoff is useful. |
| A response is lost | Repeating an identical post with the same `id` returns its original sequence within the key's scope. | Choose stable keys and reconcile external side effects. |
| The host exits | Its process lock is released. A fresh owner advances the epoch and invalidates previous grants. | Inspect committed work and relaunch only what still needs doing. |
| A member stalls | Time and admission limits bound the run. The controller requests cancellation. | Reserve time for cleanup and report partial work honestly. |
| A tool writes to the repository | The space records only explicit posts. | Use worktrees, provider restrictions, diffs and tests to check actual changes. |

The database uses WAL and `synchronous=FULL`. Host takeover takes SQLite's write transaction before the OS lock to prevent old grants from authorizing a write under a new host. The raw membership token is passed to the member's MCP process. Only its digest is stored in the grant table. Claude uses a control channel, Antigravity and ACP use session configuration, and Codex gets a short-lived one-shot socket because the daemon can retain its per-thread configuration. Treat provider processes and local filesystem access as trusted. MCP permissions alone cannot isolate mutually hostile processes sharing an OS account.

## Native path

```bash
cargo run --locked -p feat-core --example race
```

[The example](../crates/feat-core/examples/race.rs) uses two Rust threads with independent member handles. The first write wins. The other sees the conflict, then cites the winner. No Node, model credentials, background service or JavaScript engine is involved. The [native editor example](acp.md#use-a-native-handler) adds ACP.

For a Rust application, depend on `feat-core` by path. Use `Space::open` for a journal, `acquire` for an exclusive host, and `invite` to issue a single actor grant. Give the token to a trusted participant, then use `Space::join` and `Space::post` from that participant. Drop the host to release its lock. See [journal types](../crates/feat-core/src/journal.rs) and [membership limits](../crates/feat-core/src/membership.rs).

## Why keep two entry points?

| Option | Benefit | Cost or missing evidence |
| --- | --- | --- |
| Rust library and separate Node script | Native handlers need no Node. Model-authored scripts keep Node imports and async APIs. A handler process can be cancelled independently. | A second toolchain for the full CLI and JSON serialization on host calls. |
| Embed a JavaScript engine | A single application could carry its own script runtime. | The project would own a compatibility layer for existing Node scripts and a policy for interrupting uncooperative code. |
| Rewrite the three adapters in Rust now | A future native CLI could run built-in providers without Node. | Requires matching provider-specific streaming, account, permission and restart behavior. The journal benchmark says nothing about that work. |
| One permanent coordinator | Useful if a user must reconnect to a running workflow after its host exits. | Requires durable workflow ownership, service upgrades and recovery semantics. Current runs end with their owner. |

Revisit a native adapter when doing so removes a measured deployment or reliability problem. Use the ACP boundary and a provider conformance fixture first. A future long-lived host could adopt the same journal, but a ledger of posts cannot restore an arbitrary JavaScript continuation.

## What we measured

`npm run measure` builds the release paths and measures 1,000 sequential writes after 100 warm-ups to a fresh local space. Each JSON body is 1,024 bytes. Both paths use the same durability settings. Three runs on one Apple Silicon Mac with Node 24.22.1 and Rust 1.100.1 gave these results in microseconds.

| Round | Native median | Native p95 | Code Mode median | Code Mode p95 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 53.2 | 152.4 | 65.8 | 120.4 |
| 2 | 43.0 | 87.6 | 64.0 | 123.2 |
| 3 | 44.0 | 67.0 | 64.8 | 107.8 |

The median difference was 12.6–21.0 µs for a warmed-up post. Tail latency varied. This measures local journal writes including the host call. It excludes process startup, model latency, concurrent throughput and network filesystems. It supplies little reason to spend engineering effort reproducing Node's APIs inside Rust.
