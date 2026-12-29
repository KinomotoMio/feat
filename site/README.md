# Let coding agents improvise

打开 [Bebop](https://kinomotomio.github.io/feat/?lang=zh)，播放时试着让 API 也能直接请教数据库。原先接力的两个声部会一起加入。再关掉 API 对网关的提问权限，看看还缺哪条证据。

```sh
npm ci
npm run site
```

Open [Bebop](http://127.0.0.1:4173/) to change the rules of a simulated timeout investigation. For a real recording, open [the change of plan](http://127.0.0.1:4173/?post=10) and press Play. For a Chinese tour, open [the duet on tape](http://127.0.0.1:4173/?view=tape&side=b&lang=zh&post=3). The preview binds to loopback. Set `PORT` to change the port. `npm run build:site` writes a portable `dist/index.html` with music, fonts, animations, traces and example scripts embedded. Open it directly from disk. No server, agent account or network is needed to play it.

## Change the rules

The [Bebop example](bebop.mjs) runs one small investigation in the browser. No model credentials, remote calls or evaluation of script text are involved. Pick the first participant, choose any of six directed grants, then move the gateway reserve above or below 800 ms. Each participant shares one fact and asks all available peers. Peers in one round run concurrently. Each participant joins at most once. Without all three facts the script leaves the question open.

Save the displayed script as `bebop.mjs`. In a checkout with the group runtime and a built core, `feat run bebop.mjs` routes the same calls through Rust and local MCP participants. [The integration test](../integration/bebop.test.mjs) verifies all 192 starting positions and grant sets against both implementations. This example makes no changes to a running agent's grants. Editing the page runs a fresh simulation and remixes the current phrase.

Click a participant in the round diagram to locate its grants in the runnable script. The highlighted round follows the music. Switching grants updates the diagram, the mix and the script together.

## Review a release

In [the release simulation](https://kinomotomio.github.io/feat/?lang=zh#code), change either vote and compare a unanimous release, a manual hold and arbitration. Click a tool name to see what crosses the boundary. The browser displays a transcript without invoking an agent. [The integration test](../integration/review-preview.test.mjs) compares every decision, pending request and tool sequence with a real `feat repl` running [the example](../examples/snippets/release.mjs).

In a checkout with the group runtime, build the core and paste the displayed code into a fresh `feat repl` at the repository root. If you stopped at `q.args`, use **Copy reply** within two minutes to continue in the same REPL. Nothing deploys. Switch to `hello.mjs` to step through a conflict or choose the current recording's script to follow a real post back to its code and journal. The sample scripts remain intact when copied.

## Try the menu bar

[Play a review](https://kinomotomio.github.io/feat/?lang=zh#menu) to hear a 20-second simulation. Codex checks compatibility, Claude Code joins at three seconds and takes over at fourteen. At twenty seconds the last reviewer leaves and the accompaniment continues. Change style or volume to get the corresponding CLI command. Manual playback continues independently of those simulated jobs. The browser never connects to a local feat service.

The interactive panel follows [the SwiftUI view](../apps/menubar/Panel.swift). **See native app** opens a screenshot of that view at eleven seconds with the same example jobs. To refresh both language versions, run `node scripts/snapshot-menubar.mjs` on a Mac with a Retina display, Swift 6 and `cwebp`. This renders offscreen and keeps the user's CLI session untouched.

## Listening and reading

Each section fills at least one screen, including its navigation or player. When you stop between two screens, the page gently settles in the direction you were scrolling. Small nudges, long sections and code panes scroll freely. Open a link to a section to land there immediately. Enable **Reduce Motion** in your system settings to skip both alignment and transitions.

- **Bebop** opens with a short silent phrase. Press Play for the 20-second theme. Watch the musicians trade leads or follow the level meters beside the routing controls. The closing phrase brings back everyone the script reached.
- **Tape** plays a single timeline. **Orchestra** separates speakers into parts and connects each post to its sources. Both views follow the same playhead. Select the instrument or tape buttons while playing to crossfade.
- **A** replays [incident triage](../examples/triage.mjs). **B** replays [a studio booking](../examples/studio.mjs). Each session came from two Antigravity sessions running Gemini. The examples use simulated tasks. The [posts](../examples/traces) are the records from those runs.
- **Play** starts sound on a user gesture. Use the slider, mute, replay speed or the previous and next buttons. Focus the timeline and press an arrow key to step by one post. Home and End move to the ends. Leaving the tab pauses playback. Reduced motion keeps the stage still.
- **One post lasts one bar** at 96 BPM, or 2.5 seconds at normal speed. Original journal timestamps and the editorial replay clock are independent. Select a post to inspect its JSON, jump to the sources or save all the posts. The player never runs example scripts.

The [listening guide and score sources](SCORE.md) cover the arrangements, instrumental samples and render process. The cassettes and animated stage are original Blender renders. The [Bebop trio](trio.js) is drawn in Canvas. The original AI-generated cover stays in place for reduced motion and browsers without Canvas. The page includes the license notices for Bricolage Grotesque, DM Sans and IBM Plex Mono.

## Public demo

`npm run build:pages` writes a clean `dist/pages/` for [GitHub Pages](https://kinomotomio.github.io/feat/). Publish only this directory on the independent `gh-pages` branch. The build accepts no private trace. It embeds the two example journals, the interactive examples, native screenshots and scripts, loads recordings and the menu renderer on play and keeps media URLs relative to the project path. Its quickstart targets the public CLI on `main`. Update the preview copy in `app.js` when the collaboration runtime is published.

## Listen to your own space

```sh
feat trace NAME --html > session.html
feat trace NAME --after 5 --jsonl > excerpt.jsonl
```

Use a space name returned by a script. The first command makes an offline page that opens on C. In Tape or Orchestra, choose **Open local trace** below the score to load JSON or JSONL as side C. Try [the four-post review](../examples/traces/review.json) without a build or an agent account if you already have the page. The file is parsed locally and stays in the tab. Loading another file replaces C. A and B remain available.

The exporter embeds the selected posts verbatim as data, including code and any sensitive information the participants wrote. Check the file before sharing. No recipe or access grant is read from an imported file. The reader accepts 1–512 ordered journal posts, up to 32 different speakers and at most 8 MiB. Larger spaces can still be exported as JSONL. Use `--after` for a shorter selection. A reference to a post before the excerpt retains its number and cannot be followed. `?post=12` always selects the original sequence number, including for excerpts.

## Browser verification

```sh
npx playwright install chromium webkit
npm run test:browser
```

These tests use offline pages in Chromium and WebKit. They check section heights, score alignment, deep links, reversible scrolling and reduced motion. They also sample Web Audio output and check pause, seek, mute, speed, source links, decision paths, style changes, player handoffs, keyboard navigation and silent fallback. They do not test physical speakers.
