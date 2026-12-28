# The music of feat

## Bebop · Fifty Over

Sixteen bars at 192 BPM make four five-second phrases. The piano, ride,
snare and kick keep time. A composite reed voice carries API, plucked bass
plays Gateway and trumpet plays DB. Every new round brings its participants
forward. Earlier players move into the accompaniment. The closing phrase
brings all reachable players together.

[The score](../scripts/audio/bebop.py) renders the four 20-second stereo
parts into one MP3 in rhythm, API, Gateway, DB order. Each has a 20 Hz
energy envelope for the timeline. [The player](jam.js) starts all four
on one Web Audio clock, schedules gain changes at phrase boundaries and
rebalances the live mix after an edit. The notes are composed in advance.
The choice of who plays each phrase comes from the simulated calls. A
change in reserve can change the verdict without changing the music.

The renderer also writes `bebop.json`. Its four level envelopes follow the
MP3 order. Three note lists record the reed, bass and trumpet parts as
`[onset in ms, duration in ms, MIDI pitch]`. Onsets include swing and timing
variation. The oboe doubles the reed, so it shares the same gesture.

[The animation](ensemble.mjs) takes its time and gains from the player.
The musicians prepare for a handoff just before it sounds. A silent part
has no accents. Seeking recomputes the pose directly from the score.
The opening flourish uses the closing phrase without fetching the MP3.

## Music in the menu bar

The menu preview shares [the CLI player](../lib/music/player.mjs) and [the Rust renderer](../crates/feat-audio/src/lib.rs) with the local app. The [review timeline](review-timeline.mjs) supplies example work. The renderer receives counts, activity and settings. It changes the arrangement at bar boundaries and reports 16 pre-fader levels. Those levels drive the record sleeve and the contours below it. Closing the popover or enabling reduced motion turns off metering.

On the first playback request, the page loads the checked-in WebAssembly module and the same `palette.mp3` and `bebop.mp3` used by the other players. The module decodes the samples once. [The Web Audio adapter](device.js) schedules stereo blocks at 48 kHz with a separate output gain for volume and mute. Starting another player pauses the current one.

After changing the Rust renderer or its locked dependencies, refresh the module and dependency notices with these commands.

```sh
rustup target add wasm32-unknown-unknown
npm run build:music-web
node --test test/music-web.test.mjs
```

Ordinary site builds and CLI installs need no WebAssembly toolchain.

## Tape and Orchestra

Each post gets one bar of 4/4 at 96 BPM. The music follows the replay clock.
The original timestamps stay in the trace. The two arrangements share every bar
line so a listener can switch between them in the middle of a phrase.

## Listening guide

**Side A · Incident triage · 35 seconds.** Alpha takes the high strings and
winds, beta the low strings and brass. The host punctuates their handoffs with
piano, mallets and percussion. Three notes represent the order of the plan.

| Post | Start | Cue |
| --- | --- | --- |
| 10 | 22.5 s | The first plan states E, G, A on consecutive beats. |
| 11 | 25 s | Tape slows into the alert. In Orchestra two sharp chords give way to tremolo and a snare roll. |
| 12 | 27.5 s | The same notes return in a new order, E, A, G. |
| 14 | 32.5 s | The minor third rises to F♯ and the players sign off in D major. |

**Side B · Studio booking · 15 seconds.** A swung duet trades a rising phrase
between alto's clarinet and flute and bass's cello and horn. The two parts
join for the last exchange and settle on C6/9.

Tape pairs electric keys and a synthesized rhythm section with acoustic
instruments. A little speed drift, saturation and hiss give it movement.
Orchestra opens out into a wider room with independent string, wind, brass
and percussion parts.

**Side C · Personal trace.** Each actor takes a seat on first appearance.
The host plays piano. Other actors cycle through nine acoustic parts. A topic
selects a four-note phrase. A guarded revision reverses the phrase. The last
bar resolves to D major. The author takes the downbeat. Up to three distinct
cited voices answer in reference order, one per remaining beat. Only posts
present in the excerpt can answer. Tape follows a single electric keys line.
The full set of references is always available in the inspector.

## Playback

For A and B the site embeds four stereo MP3s and `levels.json`. It works offline.
The first play gesture starts Web Audio and decodes both takes of the selected
side. `score.js` starts them together and crossfades the gains for a change of
view. A speed change moves pitch and tempo together, like a tape machine.
The transport clicks and short rewind sounds are synthesized in the browser.

The level file stores normalized RMS envelopes at 30 frames per second.
Each player's meter comes from its own part before the room effect. The mix
meter comes from the final master. Muting leaves the visual cues running.

For C, [the arranger](arrange.mjs) schedules both parts in a rolling 2.5-second
window. A seek picks up notes already in progress at the new time. The player
decodes one stereo bank of 19 individual sounds. Its meters estimate energy
using the gain, pitch, release and measured envelope of each triggered note.
A long session needs no full-length decoded recording.

## Rebuilding the audio

The site uses the checked-in renders. To change the music, edit
[`pieces.py`](../scripts/audio/pieces.py) and run the renderer with
`uv`, `curl` and an FFmpeg build that includes `libmp3lame`.

```sh
uv run --python 3.12 scripts/audio/render.py --download
uv run --python 3.12 scripts/audio/render.py --palette
uv run --python 3.12 scripts/audio/bebop.py --download
```

The first render fetches about 253 MB into `target/score/samples` and verifies
each recording against [the manifest](../scripts/audio/samples.tsv). Later
runs can omit `--download`. Use `--track a-orchestra` to render a single take
or `--out` to audition a mix in another directory.

The melodies, arrangements, synthesizers and effects were written for feat.
Individual acoustic notes are from
[Versilian Chamber Orchestra 2 Community Edition](https://versilian-studios.com/vsco-community/)
under [CC0 1.0](https://github.com/sgossner/VSCO-2-CE/blob/52ceb8232052f43e60090dbdccc6eff7d0252ac2/LICENSE).
