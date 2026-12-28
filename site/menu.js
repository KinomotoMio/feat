// An interactive web view of the native panel. Only the jobs and the device
// adapter are simulated here. The CLI owns the policy and the Rust score.
function createMenu({ $, all, tr, el, text, label, player, jam, preview }) {
  const root = $("#menu");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bar = $("#menubar-icon");
  const popover = $("#popover");
  const volume = $("#music-volume");
  const panel = $("#original-mac");
  const bars = Array.from({ length: 16 }, () => el("i", ""));
  $(".meter").append(...bars);
  let request = 0, remembered = 52, demo, elapsed = 0, finished = false;
  let inView = true;
  const control = new Player({ volume: 52 }, {
    check() {},
    onState: draw, onLevel: levels, output: browserDevice,
  });

  // Printed contours continue the grooves of the record across the desktop.
  for (let i = 1; i <= 17; i++) {
    const contour = document.createElementNS("http://www.w3.org/2000/svg", "use");
    contour.setAttribute("href", "#shore");
    contour.setAttribute("y", i * 5);
    $("#contours").append(contour);
  }
  // All 18 grooves share one stroke. The four bends follow the bass,
  // low mids, high mids and treble measured in the actual mix.
  const shore = $("#shore");
  const bends = [0, 0, 0, 0];
  function landscape(frame) {
    const [a, b, c, d] = bends.map((v, i) => {
      const energy = frame ? Math.max(...frame.bands.slice(4 * i, 4 * i + 4)) / 100 : 0;
      bends[i] = frame ? v * .55 + energy ** 2 * .45 : 0;
      return Math.round(32 * bends[i]);
    });
    shore.setAttribute("d", `M-20 668Q112 ${604-a} 268 709 T563 ${729-b} Q790 ${579-c} 931 644T1150 667 Q1360 ${564-d} 1460 609V830H-20Z`);
  }
  function levels(frame) {
    if (reduced.matches || popover.hidden) return;
    landscape(frame);
    if (frame) popover.style.setProperty("--spin", frame.positionMs * .2 + "deg");
    popover.style.setProperty("--pulse", frame ? 1 - frame.beat % 1 : 0);
    text(".album-top", "SIDE " + "ABC"[styles.indexOf(root.dataset.style)] + (frame ? " · " + frame.bpm + " BPM" : ""));
    bars.forEach((b, i) => {
      const n = frame?.bands[i] ?? 0;
      b.style.height = Math.max(3, (n / 100) ** 1.8 * 39) + "px";
    });
  }

  function lineUp() {
    if (popover.hidden) return;
    const center = bar.offsetParent.offsetLeft + bar.offsetLeft + bar.offsetWidth / 2;
    popover.style.setProperty("--pin", center - popover.offsetLeft - popover.clientLeft + "px");
  }
  function setMeters() {
    control.meters(inView && !popover.hidden && !reduced.matches);
    if (reduced.matches || popover.hidden) {
      landscape(null);
      popover.style.removeProperty("--spin");
      popover.style.removeProperty("--pulse");
      bars.forEach(b => b.style.removeProperty("height"));
    }
  }
  function send(op, options) {
    const follows = op === "follow" || (op === "resume" && control.state.mode === "follow");
    if (op === "play" || (op === "resume" && !follows) || (follows && control.state.active)) {
      player.pause();
      jam.hush();
    }
    return control.apply({ v: 1, op, id: ++request, ...options });
  }

  function tasks(state) {
    const total = state.active;
    text("#mac-clock", new Date().toTimeString().slice(0, 5));
    text("#menubar-icon span", total || "");
    text("#job-count", total || "");
    text("#job-total", total === 0 ? tr("No active tasks", "暂无运行中的任务")
      : tr(total === 1 ? "1 agent" : total + " agents", total + " 个智能体"));
    const jobs = state.jobs.map(job => {
      const row = el("div", "");
      const name = el("b", job.name);
      const detail = job.agent === "codex" ? "Codex" : "Claude Code";
      const suffix = !job.calls ? "" : " · " + tr(job.calls + (job.calls === 1 ? " call" : " calls"), job.calls + " 次调用");
      const age = Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000));
      row.append(el("i", "›_"), name, el("small", detail + suffix), el("span", Math.floor(age / 60) + ":" + String(age % 60).padStart(2, "0")));
      return row;
    });
    $("#job-items").replaceChildren(...jobs);
  }

  function draw(state = control.state) {
    const { style, mode, status, active } = state;
    const busy = status === "playing" || status === "starting";
    const reset = !busy || style !== root.dataset.style || reduced.matches;
    root.dataset.style = style;
    root.dataset.status = status;
    root.toggleAttribute("data-running", Boolean(demo));
    if (reset) {
      if (status !== "paused") popover.style.removeProperty("--spin");
      levels(null);
      text(".album-top", "SIDE " + "ABC"[styles.indexOf(style)]);
    }
    const titles = {
      stopped: tr("Stopped", "已停止"), waiting: tr("Waiting for work", "等待协作"),
      starting: tr("Starting", "准备播放"), playing: tr("Playing", "播放中"),
      paused: tr("Paused", "已暂停"), error: tr("Audio unavailable", "音频不可用"),
    };
    text("#mac-status", titles[status]);
    const name = $('[data-genre="' + style + '"]').textContent;
    text(".album-title", name);
    all("[data-genre]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.genre === style)));
    $("#music-play use").setAttribute("href", busy ? "#pause" : "#play");
    $("#music-mute use").setAttribute("href", state.volume ? "#sound" : "#mute");
    $("#music-stop").disabled = $("#options-stop").disabled = mode === "off";
    $("#follow-work").checked = mode === "follow";
    volume.value = state.volume;
    volume.style.setProperty("--volume", state.volume + "%");
    text(".mac-controls output", state.volume + "%");
    label("#music-play", busy ? tr("Pause music", "暂停音乐") : tr("Play now", "立即播放"));
    label("#music-mute", state.volume ? tr("Mute music", "音乐静音") : tr("Unmute music", "取消音乐静音"));
    text("#try-menu span", demo ? tr("End review", "结束评审") : finished ? tr("Play again", "再试一次") : tr("Play a review", "试听一次协作"));
    $("#try-menu use").setAttribute("href", demo ? "#end-work" : "#play");
    const cmd = mode === "manual" ? "play" : "follow";
    text("#music-command", "feat music " + cmd + " " + style + " --volume " + state.volume);
    let note = preview ? tr("Browser demo · Music and the menu app are in preview.", "浏览器模拟 · 配乐与菜单栏功能尚在预览中。")
      : tr("Simulated tasks · Open the Mac app with npm run menubar.", "浏览器模拟任务 · 在 Mac 上运行 npm run menubar 打开菜单栏。");
    if (finished && status === "waiting") note = tr("Both reviews finished. Listening for the next task.", "两项评审已结束，等待下一次协作。");
    if (demo) {
      note = status === "starting" ? tr("Loading instruments…", "正在载入乐器采样…")
        : active === 2 ? tr("Both checks are running together.", "两位评审正在并行检查。")
        : elapsed < 3 ? tr("Codex is checking compatibility.", "Codex 开始检查兼容性。")
        : tr("Codex finished. Claude Code is still checking rollback.", "Codex 已完成，Claude Code 仍在检查回滚。");
      note = tr("Simulation · ", "模拟 · ") + note;
    }
    if (status === "error") note = tr("Sound unavailable. The task preview still works.", "声音暂不可用，仍可查看任务演示。");
    if ($("#music-note").textContent !== note) text("#music-note", note);
    tasks(state);
  }

  function options(open) {
    $("#mac-options").hidden = !open;
    $("#mac-more").setAttribute("aria-expanded", String(open));
  }
  function show(open) {
    options(false);
    popover.hidden = !open;
    bar.setAttribute("aria-expanded", String(open));
    setMeters();
    if (open) { draw(); lineUp(); }
  }

  // Compressed example of two independent feat start commands. Closing a job
  // exercises the same lease release as an agent exiting on the CLI.
  function end() {
    if (!demo) return;
    clearInterval(demo);
    demo = undefined;
    finished = true;
    reviewTimeline(control, elapsed, reviewDuration);
    draw();
  }
  function start() {
    show(true);
    elapsed = 0;
    finished = false;
    let began;
    demo = setInterval(() => {
      // A slow initial download must not consume the two-agent arrangement.
      if (!began) {
        if (control.state.status === "starting") return;
        began = Date.now();
      }
      const second = Math.floor((Date.now() - began) / 1000);
      if (second >= reviewDuration) return end();
      if (second === elapsed) return;
      const before = elapsed;
      elapsed = second;
      reviewTimeline(control, before, second, began);
      tasks(control.state);
    }, 200);
    reviewTimeline(control, -1, 0, Date.now());
    send("follow");
    if (matchMedia("(max-width: 875px)").matches && popover.getBoundingClientRect().bottom > innerHeight) {
      $(".mac").scrollIntoView({ block: "nearest", behavior: reduced.matches ? "instant" : "smooth" });
    }
  }
  $("#try-menu").addEventListener("click", () => demo ? end() : start());
  $("#music-play").addEventListener("click", () => {
    const { status } = control.state;
    send(["starting", "playing"].includes(status) ? "pause" : ["paused", "error"].includes(status) ? "resume" : "play");
  });
  $("#music-stop").addEventListener("click", () => send("stop"));
  $("#follow-work").addEventListener("change", e => send(e.target.checked ? "follow" : "stop"));
  volume.addEventListener("input", () => send("set", { volume: +volume.value }));
  $("#music-mute").addEventListener("click", () => {
    if (control.state.volume) remembered = control.state.volume;
    send("set", { volume: control.state.volume ? 0 : remembered });
  });
  all("[data-genre]").forEach(button => button.addEventListener("click", () => send("set", { style: button.dataset.genre })));
  bar.addEventListener("click", () => show(popover.hidden));
  $("#mac-more").addEventListener("click", () => options($("#mac-options").hidden));
  $("#options-stop").addEventListener("click", () => { send("stop"); options(false); $("#mac-more").focus(); });
  $("#options-close").addEventListener("click", () => { show(false); bar.focus(); });
  document.addEventListener("click", e => { if (!e.target.closest(".mac-head")) options(false); });
  popover.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!$("#mac-options").hidden) { options(false); $("#mac-more").focus(); }
    else { show(false); bar.focus(); }
  });
  $("#native-shot").addEventListener("click", () => panel.showModal());
  $("#close-mac").addEventListener("click", () => panel.close());
  panel.addEventListener("click", e => { if (e.target === panel) panel.close(); });
  const pause = () => {
    if (["playing", "starting"].includes(control.state.status)) send("pause");
  };
  player.beforePlay = jam.beforePlay = pause;
  window.addEventListener("pagehide", () => { end(); send("stop"); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { pause(); end(); }
  });
  reduced.addEventListener("change", () => { setMeters(); draw(); });
  setMeters();
  new IntersectionObserver(entries => {
    // A direct link can queue the initial offscreen state and the jump together.
    inView = entries.at(-1).isIntersecting;
    setMeters();
    if (inView) tasks(control.state);
  }).observe(root);
  const fit = new ResizeObserver(lineUp);
  // On a phone the bar spans the screen even as the task count moves its icon.
  fit.observe(bar);
  fit.observe($(".mac-bar"));
  fit.observe($(".mac"));
  lineUp();

  return () => {
    label(".menu-command .copy", tr("Copy music command", "复制音乐命令"));
    label("#music-volume", tr("Music volume", "音乐音量"));
    label("#music-stop", tr("Stop music and disarm follow", "停止音乐并关闭跟随"));
    label("#mac-more", tr("Options", "选项"));
    label("#menubar-icon", tr("Toggle feat menu", "展开或收起 feat 菜单栏"));
    label("#close-mac", tr("Close screenshot", "关闭截图"));
    const lang = tr("en", "zh");
    all("#original-mac img").forEach(img => {
      img.hidden = img.dataset.language !== lang;
      img.alt = tr("Lo-fi with two concurrent reviews in the macOS menu bar", "macOS 菜单栏正在播放 Lo-fi，两项评审同时运行");
    });
    draw();
  };
}
