# What differs between the agents

Read this before you pass `--mode`, `--net` or `--add-dir`, or when a thread was refused something.

## What each mode allows

| Agent | Mode | Effect |
|---|---|---|
| Codex | `danger-full-access` | No limits: any file, any network |
| Codex | `workspace-write` | Writes in its directory only, no network without `--net` |
| Codex | `approve-for-me` | As `workspace-write`, but Codex's own reviewer may let a command out |
| Claude Code | `bypassPermissions` | No limits |
| Claude Code | `auto` | Claude Code's reviewer decides; can write elsewhere and use the network |
| Claude Code | `acceptEdits` | Sandboxed: writes in its directory only, no network without `--net` |
| Antigravity | `auto` | Every command starts in a sandbox; Antigravity reviews the ones that need to leave it and runs those it finds safe |
| Antigravity | `accept-edits` | Edits files with its editing tool only; commands can write nothing and have no network |

`plan`, `dontAsk` (Claude Code) and `read-only` (Codex) keep the agents' own meaning.

- `--net` and `--add-dir` matter only in modes with a sandbox: Codex's `workspace-write` and `approve-for-me`, Claude Code's `acceptEdits`, and `--read-only`. Antigravity takes `--net` only in `auto`, which reaches the network by that review anyway.

## Claude Code

The user's own Claude settings still apply to writing threads, and `--schema`, `-i`, `-m` and `-e` work as they do for Codex. Claude Code cannot generate images. In Claude Code's sandbox on macOS, `--net` works for `git`, but the system `curl` can fail to verify some certificates and Node's `fetch` needs `NODE_USE_ENV_PROXY=1`.

## Antigravity

In `accept-edits`, builds and tests that write files fail. `--schema` is a request that the reply may not honour (check `parsed`), and the user's own `agy` permission rules still apply. A refused action ends its turn, which feat reports as `failed` with the action's name. Model ids from `feat models --agent agy` already include the effort. Without `-m` it uses the user's default model, so check which allowance that draws on.

## Registered ACP agents

Use `feat acp list` for trusted registrations. With a known provider, `feat acp probe NAME --json` starts that command and checks the handshake without sending a prompt. `feat models --agent NAME` opens an empty session, which the provider might retain. Pick an advertised model with `-m`. Effort and images require support from the selected provider.

For an installed DeepSeek Harness, register `feat acp add deepseek -- dsh --profile acp` once. Use `--agent deepseek`. Keep its model IDs intact, including the brackets and quotes. The standard profile uses its own permissions.

- `feat start TASK --agent NAME` uses the program's existing permissions. An ACP client can deny interactive requests but cannot sandbox the executable. Only rely on `--read-only` if the operator has configured the command to enforce it. Never add a read-only declaration just to make an invitation succeed.
- `group.start` and `space.start` require declared read-only by default. Use `mode: "provider-defined"` only when the user authorized that provider's permissions. It must support stdio MCP to use the invitation's tools. A topic grant limits journal writes, independently of filesystem permissions.
- Use `events`, `wait` and `stop`. A follow-up `send` requires load or resume. Generic ACP lacks portable `steer`, `ask`, forks and output schemas. Look for denied tools even when the provider returns a final message.
