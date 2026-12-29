# Local music and activity

Music starts off. Choose a style, start work in any terminal using the same `FEAT_HOME` and stop listening whenever you like. No model call, browser or web service is needed for playback.

```sh
npm run build:audio
feat music follow lofi --volume 20
feat music status
feat music style bebop
feat music pause
feat music resume
feat music stop
```

Use `feat music play orchestra` to listen independently of work. `feat music volume 0` mutes only feat. Volume ranges from 0 to 100 and starts at 24. Add `--json` to a single command for a flat snapshot with `v: 1`. A status query alone leaves an idle controller off.

| Mode | Behavior |
| --- | --- |
| `off` | Stop playback and disable follow. An open client can still show tasks. |
| `manual` | Play the solo arrangement independently of task activity. |
| `follow` | Start with accompaniment. Add parts as participants join and return to accompaniment when the last one leaves. Pause survives new tasks until resumed. |

A terminal `play` or `follow` stays armed when the terminal closes. Use `feat music stop` to disarm it. Playback started only from interactive sessions ends shortly after the last session disconnects. Clean shutdown remembers style and volume. A new controller always starts disarmed.

## What changes the music

- **Lo-fi** at 78 BPM starts with electric keys and a light pulse. Work brings in the backbeat, a moving bass line and melody.
- **Orchestra** at 96 BPM starts with strings and harp. Woodwinds take the lead as work begins. More participants bring in additional parts.
- **Bebop** at 192 BPM keeps the rhythm section and walking bass going between tasks. The horns trade solos during work and a marimba takes a later chorus.

Parts enter and leave on bar boundaries. A turn observed entirely between two downbeats gets one bar of response. A tool burst never resets the tempo. The [source recordings](../site/SCORE.md) are bundled at build time. The renderer receives counts and playback settings only.

The CLI observes open Code Mode groups and spaces, hosted turns from Claude Code, Antigravity and registered ACP agents, and Codex turns started through feat. An open group or space counts as active even while awaiting input. Detached Codex status is sampled from an existing daemon for indexed, loaded threads, so short turns can pass between checks. Starting a monitor does not start Codex. Standalone Rust programs and unrelated shell processes are outside this view.

## macOS menu bar

On macOS 13+ with a Swift 6 toolchain, run `npm run menubar` to build and open `dist/feat.app`. Use `npm run build:menubar` to build only. The `f.` menu bar icon shows the active task count beside it. A pending reply takes priority, so `!2` means two group calls need your answer. Click the icon for the four most urgent tasks, time, retry and call counts, music controls and a live spectrum. Closing the panel unsubscribes from meters. Reduce Motion disables the animation.

The app starts `feat music session` and talks over its standard streams. It contains no audio engine, provider adapter or task store. This local build records the current Node executable and checkout paths for Finder. Rebuild it if either moves. It adds no login item. Use the same `FEAT_HOME` for the shell and the app. Finder normally uses the default home.

The CLI is shared across platforms. The optional Rust 1.89+ audio build uses the system's default output device and its native build dependencies. On Linux include the ALSA development files and pkg-config. Set `FEAT_AUDIO` to an absolute executable path to override the binary. Neither the core workspace nor a normal CLI install compiles audio or Swift. The menu build skips other operating systems.

[Try the interactive preview](https://kinomotomio.github.io/feat/?lang=zh#menu) in a browser. It uses two simulated tasks, the shared playback policy and a WebAssembly build of the same Rust renderer. Its controls affect only the current page. Choose **See native app** to compare it with the SwiftUI panel.

## Session contract v1

Spawn `feat music session` once and keep stdin open. Read UTF-8 JSON Lines from stdout. The first line is a state event, even without an audio binary. For a short, silent check run the following in a POSIX shell.

```sh
printf '%s\n' '{"v":1,"id":1,"op":"status"}' \
  '{"v":1,"id":2,"op":"subscribe","meters":true}' | feat music session
```

Every request has `v: 1`, a nonnegative safe integer `id` and an `op`. Use distinct IDs for outstanding requests. One request fits in 16 KiB including JSON encoding, excluding the newline. Oversized requests disconnect that client. Extra request fields are rejected.

| Operation | Other fields |
| --- | --- |
| `status` | None |
| `subscribe` | `meters` boolean, defaults to false. Only affects the caller. |
| `play`, `follow` | Optional `style` and `volume` |
| `set` | At least one of `style` or `volume`. Leaves the mode unchanged. |
| `pause`, `resume`, `stop` | None |

Wire styles are `lofi`, `orchestra` and `bebop`. Volume is an integer. A reply echoes the ID and carries `state` or `error.message`. Unrecoverable IDs become `null`. State changes are broadcast and can precede the matching reply. Clients should ignore unknown response fields, handle EOF and request meters again when reconnecting.

```jsonl
{"v":1,"event":"state","state":{"style":"lofi","volume":24,"mode":"off","status":"stopped","active":0,"agents":0,"pending":0,"jobs":[]}}
{"v":1,"id":1,"state":{"style":"lofi","volume":24,"mode":"off","status":"stopped","active":0,"agents":0,"pending":0,"jobs":[]}}
{"v":1,"id":3,"error":{"message":"volume must be an integer from 0 to 100"}}
```

- `status` is `stopped`, `starting`, `playing`, `paused` or `error`. Idle follow reports `playing` with `active: 0`. A device failure includes `state.error`. Acknowledge `starting` and wait for the next state to confirm playback.
- `active` counts all activities, `agents` only agent turns and `pending` all manual calls awaiting a reply. `jobs` contains up to 32 rows prioritized by pending calls, retries and recency. Each row has `kind` (`agent`, `group` or `space`), `name`, optional `agent`, `startedAt` (Unix milliseconds), `calls`, `pending` and `retry`. Counts depend on provider support. Names are visible to clients. Prompts, tool arguments, replies and provider credentials are omitted.
- A subscribed client can receive `event: "meter"` during playback, up to about 15 times a second. `bands` holds 16 pre-volume levels from 0 to 100, low to high. `bpm` is the tempo, `beat` the fractional position in a four-beat bar starting at zero and `positionMs` the position in the current arrangement. Slow clients may miss frames.

```jsonl
{"v":1,"event":"meter","bands":[62,65,73,51,64,55,46,35,36,32,24,18,12,6,5,3],"bpm":78,"beat":1.3,"positionMs":1000}
```

The controller, discovery file, private pipe and device process are implementation details. A new client needs only this CLI contract. Use `npm run test:audio` for offline rendering checks and `npm run test:all` for CLI and lifecycle tests. On macOS, `FEAT_TEST_MENUBAR=1 npm run test:all` also compiles the Swift client and exercises it against the real CLI, a local ACP fixture and a silent test device.
