# Agents in concert

从第 10 条开始播放，听计划里的三个音。第 11 条插入灰度告警，第 12 条重新排列这三个音。播放途中可以在磁带与乐团之间切换，点选一条记录可以查看原文和引用。

```sh
npm ci
npm run site
```

Open [the change of plan](http://127.0.0.1:4173/?post=10) and press Play. For a Chinese tour, open [the duet on tape](http://127.0.0.1:4173/?view=tape&side=b&lang=zh&post=3). The preview binds to loopback. Set `PORT` to change the port. `npm run build:site` writes a portable `dist/index.html` with music, fonts, animations, traces and example scripts embedded. Open it directly from disk. No server, agent account or network is needed to play it.

## Listening and reading

- **Tape** plays a single timeline. **Orchestra** separates speakers into parts and connects each post to its sources. Both views follow the same playhead. Select the instrument or tape buttons while playing to crossfade.
- **A** replays [incident triage](../examples/triage.mjs). **B** replays [a studio booking](../examples/studio.mjs). Each session came from two Antigravity sessions running Gemini. The examples use simulated tasks. The [posts](../examples/traces) are the records from those runs.
- **Play** starts sound on a user gesture. Use the slider, mute, replay speed or the previous and next buttons. Focus the timeline and press an arrow key to step by one post. Home and End move to the ends. Leaving the tab pauses playback. Reduced motion keeps the stage still.
- **One post lasts one bar** at 96 BPM, or 2.5 seconds at normal speed. Original journal timestamps and the editorial replay clock are independent. Select a post to inspect its JSON, jump to the sources or save all the posts. The player never runs example scripts.

The [listening guide and score sources](SCORE.md) cover the arrangements, instrumental samples and render process. The cassettes and animated stage are original Blender renders. The page includes the license notices for Bricolage Grotesque, DM Sans and IBM Plex Mono.

## Browser verification

```sh
npx playwright install chromium webkit
npm run test:browser
```

These tests use offline pages in Chromium and WebKit. They sample Web Audio output, check pause, seek, mute, speed and view changes, and exercise keyboard navigation, mobile layout, reduced motion and silent fallback. They do not test physical speakers.
