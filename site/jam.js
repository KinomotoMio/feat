// Four consecutive stems in one file. Scheduling with the audio clock keeps
// their phase and the hand-offs intact even when rendering drops a frame.
class BebopPlayer {
  static length = 20;
  #run;
  #serial = 0;
  #frame;
  seconds = 0;
  playing = false;
  mix = [];

  constructor(change) {
    this.change = change;
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.pause(); });
    window.addEventListener("pagehide", () => this.pause());
  }

  arrange(mix) {
    this.mix = mix;
    if (!this.#run) return;
    const { context, channels, start } = this.#run;
    const now = context.currentTime;
    const part = Math.min(3, Math.max(0, Math.floor((now - start) / 5)));
    for (const [i, { gain }] of channels.entries()) {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(mix[part][i], now, .015);
      for (let j = part + 1; j < mix.length; j++) {
        gain.setTargetAtTime(mix[j][i], start + j * 5, .015);
      }
    }
  }

  async play() {
    if (this.playing) return;
    this.beforePlay?.();
    const serial = ++this.#serial;
    if (this.seconds === BebopPlayer.length) this.seconds = 0;
    this.playing = true;
    this.change();
    try {
      const { context, buffer, master } = await window.featScore.bebop();
      if (serial !== this.#serial) return;
      const output = context.createGain();
      output.connect(master);
      const at = context.currentTime + .015;
      const start = at - this.seconds;
      const channels = [], sources = [];
      this.#run = { context, output, channels, sources, start };
      for (let i = 0; i < 4; i++) {
        const source = context.createBufferSource();
        const channel = context.createGain();
        channel.gain.value = 0;
        source.buffer = buffer;
        source.connect(channel).connect(output);
        channels.push(channel);
        sources.push(source);
        source.start(at, i * BebopPlayer.length + this.seconds, BebopPlayer.length - this.seconds);
      }
      this.arrange(this.mix);
      const draw = () => {
        this.seconds = Math.min(BebopPlayer.length, Math.max(this.seconds, context.currentTime - start));
        if (this.seconds === BebopPlayer.length) return this.pause();
        this.change();
        this.#frame = requestAnimationFrame(draw);
      };
      draw();
    } catch {
      if (serial !== this.#serial) return;
      this.pause();
      this.change(true);
    }
  }

  pause() {
    if (!this.playing) return;
    this.#serial++;
    cancelAnimationFrame(this.#frame);
    this.playing = false;
    if (this.#run) {
      const { context, output, sources } = this.#run;
      output.gain.setTargetAtTime(0, context.currentTime, .005);
      for (const source of sources) source.stop(context.currentTime + .035);
      this.#run = null;
    }
    this.change();
  }
}

function createJam({ $, all, tr, el, text, label, player, preview, paint }) {
  const names = ["api", "gateway", "db"];
  const name = id => id === "gateway" ? tr("Gateway", "网关") : id.toUpperCase();
  const initial = () => ({ first: "api", links: { api: ["gateway"], gateway: ["db"], db: [] }, reserve: 850 });
  let settings = initial();
  const seek = $("#jam-seek");
  const clock = $("#jam-clock");
  const parts = $("#jam-parts");
  const play = new BebopPlayer(draw);
  const score = window.featScore.bebopScore;
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const trio = createTrio($("#jam-art"), play, score, motion);
  const meters = [];
  let cues = [], lastSample;
  let revision = 0, resume = false, lastState, lastSecond, lastPart;

  function draw(error = false) {
    trio.update();
    const at = play.seconds;
    const part = Math.min(3, Math.floor(at / 5));
    // The routing controls are often a full screen below the players.
    // Show each participant's own level here while editing the arrangement.
    const sample = levelIndex(at);
    if (play.playing && play.mix.length && motion.matches && sample !== lastSample) {
      meters.forEach((button, i) => {
        const energy = score.levels[i + 1][sample] * play.mix[part][i + 1];
        button.style.setProperty("--level", Math.min(1, energy / 65));
      });
      lastSample = sample;
    }
    if (lastPart !== part) {
      [...parts.children].forEach((p, i) => p.classList.toggle("current", i === part));
      [...$("#call-map").children].forEach((round, i) => {
        round.classList.toggle("sounding", i === part && !round.classList.contains("missing"));
      });
      if (cues[part]) {
        text("#jam-voice", cues[part][0]);
        text("#jam-line", cues[part][1]);
      }
      lastPart = part;
    }
    parts.style.setProperty("--now", (at * 5) + "%");
    if (!seek.matches(":active")) seek.value = at;
    if (lastSecond !== Math.floor(at)) {
      lastSecond = Math.floor(at);
      clock.textContent = "0:" + String(lastSecond).padStart(2, "0") + " / 0:20";
      const which = parts.children[part]?.textContent;
      seek.setAttribute("aria-valuetext", lastSecond + " s · " + which);
    }
    const state = play.playing ? "playing" : at === 20 ? "ended" : at ? "paused" : "idle";
    if (lastState === state && !error) return;
    lastState = state;
    $(".jam-caption").classList.toggle("playing", play.playing || at > 0);
    const action = play.playing ? tr("Pause", "暂停") : at === 20 ? tr("Play again", "再听一次") : tr("Play Bebop", "播放 Bebop");
    label(".jam-toggle", action);
    all(".jam-toggle span").forEach(span => { span.textContent = action; });
    all(".jam-toggle use").forEach(use => use.setAttribute("href", play.playing ? "#pause" : "#play"));
    document.documentElement.toggleAttribute("data-jamming", play.playing);
    if (error || play.playing) $("#jam-error").hidden = !error;
    label("#jam-mute", player.muted ? tr("Unmute", "取消静音") : tr("Mute", "静音"));
    $("#jam-mute use").setAttribute("href", player.muted ? "#mute" : "#sound");
  }

  function plot(rounds) {
    const instruments = { api: tr("Reeds", "木管"), gateway: tr("Bass", "低音提琴"), db: tr("Trumpet", "小号") };
    const facts = {
      api: tr("API · 900 ms deadline", "API 时限 900 ms"),
      gateway: tr("Gateway · " + settings.reserve + " ms reserved", "网关预留 " + settings.reserve + " ms"),
      db: tr("DB · 100 ms minimum", "数据库至少需要 100 ms"),
    };
    cues = [];
    const mix = [], phrases = [], active = new Set();
    for (let i = 0; i < 4; i++) {
      const lead = rounds[i];
      lead?.forEach(id => active.add(id));
      // A previous lead steps back. The closing phrase brings back everyone
      // who actually joined, even when a missing grant left someone out.
      const gains = [1, ...names.map(id => !active.has(id) ? 0
        : !lead || lead.includes(id) ? 1 : id === "gateway" ? .8 : .32)];
      mix.push(gains);
      const title = lead ? lead.map(name).join(" + ")
        : active.size === 1 ? name(settings.first)
        : active.size === 2 ? tr("Duo", "二重奏") : tr("Trio", "三重奏");
      const next = rounds[i + 1]?.map(name).join(" + ");
      const reply = next ? tr("Next up → ", "接下来 → ") + next : "";
      const voices = lead ? lead.map(id => instruments[id]).join(" + ") : title;
      const summary = lead ? [lead.map(id => facts[id]).join(" / "), reply].filter(Boolean).join(tr(". ", "。"))
        : $("#verdict").textContent + " · " + $("#evidence").textContent;
      cues.push([tr("Demo", "模拟") + " / 0" + (i + 1) + " · " + voices, summary]);
      const phrase = el("div", "");
      phrase.dataset.lead = lead?.length === 1 ? lead[0] : "all";
      const peaks = el("div", "");
      const levels = score.levels;
      for (let b = i * 100; b < (i + 1) * 100; b += 2) {
        const peak = Math.hypot(...levels.map((row, j) => gains[j] * Math.max(row[b], row[b + 1])));
        const bar = el("i", "");
        bar.style.height = Math.min(100, 5 + 95 * (peak / 112) ** 2) + "%";
        peaks.append(bar);
      }
      phrase.append(el("span", title), peaks);
      phrases.push(phrase);
    }
    parts.replaceChildren(...phrases);
    play.arrange(mix);
    lastSample = lastPart = lastSecond = -1;
    draw();
  }

  // The horizontal position is the actual round in the executable example.
  // A simultaneous invitation puts two names on the same beat.
  function mapCalls(rounds, missing) {
    const host = $("#call-map");
    const groups = rounds.map((round, i) => {
      const slot = el("div", "", "call-round");
      slot.append(el("small", tr("Beat ", "第 ") + (i + 1) + tr("", " 轮")));
      for (const id of round) {
        const key = el("button", name(id));
        key.dataset.voice = id;
        key.type = "button";
        const info = tr("Show the code for ", "查看对应代码 · ") + name(id);
        key.title = info;
        key.setAttribute("aria-label", info);
        key.addEventListener("click", () => point(4 + names.indexOf(id)));
        slot.append(key);
      }
      return slot;
    });
    if (missing.length) {
      const gap = el("div", "", "call-round missing");
      gap.append(el("small", tr("Missing", "未加入")));
      for (const id of missing) gap.append(el("span", name(id)));
      groups.push(gap);
    }
    host.replaceChildren(...groups);
  }

  function point(n) {
    const code = $("#jam-script");
    [...code.children].forEach((line, i) => line.classList.toggle("lit", i === n - 1));
    const line = code.children[n - 1];
    code.scrollTop = Math.max(0, line.offsetTop - code.clientHeight * .45);
  }

  async function update(line = 0) {
    const request = ++revision;
    for (const button of all("#routes button")) {
      const { from, to } = button.dataset;
      const selected = to ? settings.links[from].includes(to) : settings.first === from;
      button.setAttribute("aria-pressed", String(selected));
      button.setAttribute("aria-label", to ? tr(name(from) + " can ask " + name(to), name(from) + " 可以请教 " + name(to))
        : tr("Start with " + name(from), "从 " + name(from) + " 开始"));
      button.textContent = name(to || from);
    }
    $("#reserve").value = settings.reserve;
    text(".reserve output", settings.reserve + " ms");
    const source = bebopScript(settings);
    paint($("#jam-script"), source);
    $("#save-script").href = "data:text/javascript;charset=utf-8," + encodeURIComponent(source + "\n");
    const { rounds, missing, overrun } = await previewBebop(settings);
    if (request !== revision) return;
    mapCalls(rounds, missing);
    if (line) point(line);
    text("#participants", rounds.map(batch => batch.map(name).join(" + ")).join(" → "));
    const left = Math.abs(overrun);
    text("#verdict", missing.length ? tr("Open question", "证据不足")
      : overrun > 0 ? tr(left + " ms over", "超时 " + left + " ms")
      : overrun < 0 ? tr(left + " ms to spare", "剩余 " + left + " ms") : tr("Just in time", "刚好用满"));
    text("#evidence", missing.length
      ? tr("Still missing evidence from ", "尚缺数据 · ") + missing.map(name).join(" / ")
      : settings.reserve + " + 100 = " + (settings.reserve + 100) + tr(" ms against a 900 ms deadline", " ms，时限 900 ms"));
    plot(rounds);
  }

  for (const from of names) {
    const row = el("div", "", "route");
    for (const to of [null, ...names.filter(id => id !== from)]) {
      const button = el("button", "");
      button.type = "button";
      button.dataset.from = from;
      if (to) button.dataset.to = to;
      else meters.push(button);
      button.addEventListener("click", () => {
        if (!to) settings.first = from;
        else {
          const links = settings.links[from];
          settings.links[from] = links.includes(to) ? links.filter(id => id !== to) : [...links, to].sort();
        }
        update(to ? 4 + names.indexOf(from) : 2);
      });
      row.append(button);
    }
    $("#routes").append(row);
  }
  $("#reserve").addEventListener("input", event => { settings.reserve = Number(event.target.value); update(8); });
  $("#restore").addEventListener("click", () => { settings = initial(); update(); });
  $("#jam-mute").addEventListener("click", () => {
    player.setMuted(!player.muted);
    lastState = undefined;
    draw();
  });
  all(".jam-toggle").forEach(b => b.addEventListener("click", () => play.playing ? play.pause() : play.play()));
  seek.addEventListener("input", () => {
    const target = Number(seek.value);
    resume ||= play.playing;
    play.pause();
    play.seconds = target;
    draw();
  });
  seek.addEventListener("change", () => {
    if (resume && play.seconds < 20) play.play();
    resume = false;
  });

  return {
    set beforePlay(fn) { play.beforePlay = fn; },
    hush() { resume = false; play.pause(); },
    pause() { resume = false; trio.leave(); play.pause(); },
    render() {
      trio.enter();
      lastState = undefined;
      text("#jam-file", "bebop.mjs" + (preview ? tr(" · Preview", " · 预览") : ""));
      label("#jam-seek", tr("Seek in Fifty Over", "跳转到曲中位置"));
      text("#lab-note", tr("Each part follows one participant. This browser simulates the calls without a model. ",
        "每个参与者对应一个声部。浏览器在本地模拟工具调用，不会调用模型。") + (preview
        ? tr("The group() script needs the preview runtime. It is not on main yet.", "脚本需要支持 group() 的预览版，目前 main 尚未提供。")
        : tr("Save the script and run feat run bebop.mjs to try the same calls locally.", "保存脚本，运行 feat run bebop.mjs，即可在本机复现。")));
      update();
    },
  };
}
