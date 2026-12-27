(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const { sessions, hello } = JSON.parse($("#sessions").textContent);
  const root = document.documentElement;
  const query = new URLSearchParams(location.search);
  const mobile = matchMedia("(max-width: 675px)");
  let chinese = query.get("lang") === "zh";
  let side = query.get("side")?.toLowerCase() === "b" ? 1 : 0;
  let position = 0, timer, speed = 1, showRecipe = false;
  const tr = (en, zh) => chinese ? zh : en;
  const id = () => side ? "studio" : "triage";
  const letter = () => side ? "B" : "A";
  const events = () => sessions[side].events;
  const pad = n => String(n).padStart(2, "0");
  const elapsed = i => events()[i].at - events()[0].at;
  const time = i => "0:" + pad(Math.round(elapsed(i) / 1000));
  const latest = () => events().length - 1;
  const text = (selector, content) => { $(selector).textContent = content; };
  const label = (selector, value) => all(selector).forEach(el => {
    el.setAttribute("aria-label", value);
    el.title = value;
  });
  const el = (tag, value, cls) => {
    const node = document.createElement(tag);
    node.textContent = value;
    if (cls) node.className = cls;
    return node;
  };

  // Editorial summaries. Every original body, timestamp and reference is
  // available unchanged in the raw-event panel and in the JSON download.
  const annotations = [
    [
      ["Beta claims the dropped-job report. Only the first claim for T2 can succeed.", "Beta 认领了任务丢失的问题。T2 只接受第一次认领。"],
      ["The host shares the queue code. A crash between acknowledgment and commit loses the job.", "主持脚本给出了队列代码。确认消息后、提交数据前发生崩溃，就会丢掉任务。"],
      ["Alpha picks up T1, an authorization failure affecting fresh tokens.", "Alpha 认领了 T1，调查新签发的令牌为何被拒绝。"],
      ["The host posts the check that rejects a one-second-old token with a five-minute lifetime.", "主持脚本贴出校验逻辑。一个有效期为五分钟的令牌，一秒后就被拒绝。"],
      ["Beta traces the lost job to line Q7. Fix F2 changes when the queue is acknowledged.", "Beta 将任务丢失定位到 Q7。修复 F2 需要调整队列消息的确认时机。"],
      ["With T2 diagnosed, Beta claims the remaining report about retries.", "T2 已定位。Beta 接着认领了最后一个关于重试的问题。"],
      ["Six concurrent retries hit a burst limit of two. Four requests receive a 503.", "六个请求同时重试，瞬时上限只有两个，另外四个收到 503。"],
      ["Alpha finds a unit mismatch. The code compares milliseconds with seconds.", "Alpha 找到了单位错配。代码直接拿毫秒数和秒数比较。"],
      ["Beta identifies the low burst limit. All three findings now cite their evidence.", "Beta 确认瞬时上限过低。三项结论现在都有对应的证据。"],
      ["Beta proposes F1 → F2 → F3, citing the three findings.", "Beta 引用三份调查结论，提议按 F1 → F2 → F3 发布。"],
      ["A canary alert changes the constraints. F2 multiplies retries, so F3 must ship first.", "灰度告警改变了约束。F2 会导致重试激增，因此要先部署 F3。"],
      ["Beta revises the order to F1 → F3 → F2. The write succeeds only if #10 is still current.", "Beta 把顺序改成 F1 → F3 → F2。只有第 10 条仍是最新方案，修改才会成功。"],
      ["Beta signs off on the exact revision posted at #12.", "Beta 确认了第 12 条中的修订方案。"],
      ["Alpha signs the same revision. Both peers agree on F1 → F3 → F2.", "Alpha 确认了同一个版本。两名成员最终同意 F1 → F3 → F2。"],
    ],
    [
      ["Alto publishes four recording slots and their fees. Bass has a different price list.", "Alto 公布了四个录音时段和报价。Bass 拿到的是另一份价目表。"],
      ["Bass shares four offers on a different topic. Neither peer was given topic names.", "Bass 自己选了另一个话题，公布了四份报价。事先没人规定话题名称。"],
      ["Alto reads both lists and proposes 09:00 for a combined fee of 5.", "Alto 读过两份报价后，提议选择 09:00，合计费用为 5。"],
      ["Bass proposes the same slot and starts a new topic called agreement.", "Bass 提出相同的时间，并开了一个叫 agreement 的话题。"],
      ["Alto joins that topic and cites both proposals to confirm the booking.", "Alto 跟进这个话题，引用双方的提议确认时段。"],
      ["Bass confirms 09:00. A separate check ranks the shared slots at 5, 6 and 8.", "Bass 确认了 09:00。独立计算得出三个共同时段的费用依次为 5、6、8。"],
    ],
  ];

  function waveform() {
    const peaks = $(".peaks");
    const n = Math.max(18, Math.floor(peaks.clientWidth / 4.4));
    // One cluster per post. Bar height is derived from event size, not audio.
    const sizes = events().map(e => JSON.stringify(e).length);
    const max = Math.max(...sizes);
    peaks.replaceChildren(...Array.from({ length: n }, (_, i) => {
      const x = i * latest() / (n - 1);
      const envelope = (1 + Math.cos(x * Math.PI * 2)) / 2;
      const volume = sizes[Math.round(x)] / max;
      const bar = el("i", "");
      const jitter = Math.abs(Math.sin(23.48 * i) * .68 + .31 * Math.sin(81 * i));
      bar.style.height = Math.round(8 + (27 + 65 * envelope) * (.23 + .79 * jitter) * (.38 + .62 * volume)) + "%";
      return bar;
    }));
    progress();
  }

  function progress() {
    const pct = position / latest();
    $(".peaks").style.setProperty("--played", pct * 100 + "%");
    const bars = all(".peaks i");
    bars.forEach((bar, i) => bar.classList.toggle("past", i / (bars.length - 1) <= pct));
    $("#seek").value = position + 1;
    $("#seek").setAttribute("aria-valuetext", events()[position].seq + " / " + events().length + " · " + events()[position].topic);
    text(".time", time(position) + " / " + time(latest()));
    text("#progress", pad(position + 1) + " / " + events().length);
    all(".back").forEach(b => { b.disabled = position === 0; });
    all(".forward").forEach(b => { b.disabled = position === latest(); });
    text(".speed", speed + "×");
    label(".speed", tr("Change playback speed", "切换播放速度"));
  }

  function focusRow() {
    const list = $(".list");
    const active = list.children[position];
    if (mobile.matches) {
      list.scrollLeft = active.offsetLeft - list.firstElementChild.offsetLeft - (list.clientWidth - active.clientWidth) / 2;
    } else {
      list.scrollTop = active.offsetTop - list.firstElementChild.offsetTop - (list.clientHeight - active.clientHeight) / 2;
    }
  }

  function display() {
    const current = events()[position];
    text("#actor", "#" + pad(current.seq) + "   " + current.actor + "  /  " + current.topic);
    text("#at", "+" + (elapsed(position) / 1000).toFixed(3) + " s");
    text(".summary", tr(...annotations[side][position]));
    text("#record", JSON.stringify(current, null, 2));
    $(".refs").replaceChildren(current.refs.length ? tr("References", "引用") : tr("No earlier references", "未引用其他记录"));
    for (const ref of current.refs) {
      const button = el("button", "#" + ref);
      button.type = "button";
      button.addEventListener("click", () => { jump(ref - 1); $(".list").children[position].focus({ preventScroll: true }); });
      $(".refs").append(button);
    }
    all(".list button").forEach((b, i) => b.setAttribute("aria-current", String(i === position)));
    $(".inspector article").scrollTop = 0;
    $("#record").scrollTop = 0;
    focusRow();
    progress();
  }

  function playState(on) {
    clearTimeout(timer);
    timer = undefined;
    on &&= position < latest();
    if (on) {
      const wait = (events()[position + 1].at - events()[position].at);
      timer = setTimeout(() => { position++; display(); playState(true); }, Math.max(1750, Math.min(wait, 3750)) / speed);
    }
    root.dataset.playing = String(on);
    root.style.setProperty("--speed", (.88 / speed) + "s");
    const post = events()[position];
    text("#credits", position || on ? "#" + pad(post.seq) + " " + post.topic
      : tr("2 agents · " + events().length + " posts", "2 位成员 · " + events().length + " 条记录"));
    all(".toggle use").forEach(node => node.setAttribute("href", on ? "#pause" : "#play"));
    label(".toggle", on ? tr("Pause playback", "暂停回放") : tr("Play session", "播放实录"));
  }

  function jump(index) {
    position = Math.max(0, Math.min(latest(), index));
    playState(false);
    display();
  }

  function code() {
    text("#filename", (showRecipe ? id() : "hello") + ".mjs");
    const source = showRecipe ? sessions[side].recipe : hello;
    const pre = $("#source");
    const tokens = /\/\/[^\n]*|"(?:[^"\\]|\\.)*"|`[^`]*`|\b(?:await|const|let|if|for|of|try|catch|finally|return|throw|new|async)\b/g;
    let from = 0;
    pre.replaceChildren();
    for (const token of source.matchAll(tokens)) {
      pre.append(source.slice(from, token.index));
      const kind = token[0].startsWith("//") ? "comment" : /^["`]/.test(token[0]) ? "string" : "keyword";
      pre.append(el("span", token[0], kind));
      from = token.index + token[0].length;
    }
    pre.append(source.slice(from));
    pre.scrollTop = 0;
    text("#recipe", showRecipe ? tr("Back to hello.mjs", "返回 hello.mjs")
      : tr("View the side " + letter() + " script", "查看 " + letter() + " 面脚本") + " ↗");
    const example = el("code", "node bin/feat.mjs run examples/" + id() + ".mjs");
    $("#live").replaceChildren(tr("For a new side " + letter() + " run, sign in to Antigravity and use ",
      "要重新运行 " + letter() + " 面的实验，请先登录 Antigravity，然后执行 "), example,
      tr(". This starts two Gemini sessions and uses your quota.", "。这会开启两个 Gemini 会话并消耗你的额度。"));
  }

  function render() {
    root.lang = chinese ? "zh-CN" : "en";
    root.dataset.side = letter().toLowerCase();
    document.title = tr("feat. — Coding agents in concert", "feat. — 让智能体一起合奏");
    all("[data-zh]").forEach(node => {
      node.dataset.en ??= node.textContent;
      node.textContent = tr(node.dataset.en, node.dataset.zh);
    });
    text("#locale span", tr("中文", "EN"));
    label("#locale", tr("切换到中文", "Switch to English"));
    label("nav", tr("Main", "主导航"));
    label(".deck", tr("Session player", "协作回放播放器"));
    label(".sides", tr("Tape side", "磁带面"));
    label(".list", tr("Session posts", "协作记录列表"));
    label(".back", tr("Previous post", "上一条记录"));
    label(".forward", tr("Next post", "下一条记录"));
    label("#seek", tr("Go to post", "跳转到指定记录"));
    const to = side ? "A" : "B";
    label("#flip", tr("Flip to side " + to, "翻到 " + to + " 面"));
    all(".face").forEach((face, i) => face.setAttribute("aria-hidden", String(i !== side)));
    text(".swap span", tr("Side " + to, to + " 面"));
    text(".side-id", " / " + letter());
    all("[data-pick]").forEach((b, i) => {
      b.setAttribute("aria-pressed", String(i === side));
      b.setAttribute("aria-label", tr("Side " + b.textContent, b.textContent + " 面"));
    });
    text("#track", side ? tr("Studio booking", "录音预约") : tr("Incident triage", "故障排查"));
    text("#title", side ? tr("Find a time.", "敲定录音时间。") : tr("Change the plan.", "临时调整方案。"));
    text("#brief", side
      ? tr("Two Gemini sessions know only their own rates. Without a shared format or a moderator, can they agree on the cheapest recording slot?", "两个 Gemini 会话各自只有一份报价表。没有约定消息格式，也没有主持人，它们能商量出最便宜的录音时段吗？")
      : tr("Two Gemini sessions claim three simulated incidents. After the first rollout plan, a script injects a new constraint. Follow the revision from #10 to #12.", "两个 Gemini 会话自主认领三项模拟故障。第一版方案出炉后，脚本加入新的发布约束。从第 10 条到第 12 条，可以看到调整的全过程。"));
    $(".list").replaceChildren(...events().map((event, i) => {
      const row = el("button", "");
      row.type = "button";
      row.append(el("small", pad(event.seq)), el("span", event.actor), el("b", event.topic));
      row.addEventListener("click", () => jump(i));
      return row;
    }));
    all(".copy span").forEach(span => { span.textContent = tr("Copy", "复制"); });
    $("#seek").max = events().length;
    playState(false);
    display();
    waveform();
    code();
  }

  const flip = () => { side = 1 - side; position = 0; render(); };
  $("#flip").addEventListener("click", flip);
  $(".swap").addEventListener("click", flip);
  all("[data-pick]").forEach((b, i) => b.addEventListener("click", () => { if (side !== i) flip(); }));
  $("#locale").addEventListener("click", () => { chinese = !chinese; render(); });
  all(".back").forEach(b => b.addEventListener("click", () => jump(position - 1)));
  all(".forward").forEach(b => b.addEventListener("click", () => jump(position + 1)));
  all(".toggle").forEach(b => b.addEventListener("click", () => {
    if (position === latest()) jump(0);
    playState(!timer);
  }));
  $("#listen").addEventListener("click", () => { jump(0); playState(true); });
  $("#seek").addEventListener("input", e => jump(Number(e.target.value) - 1));
  $(".speed").addEventListener("click", () => {
    speed = speed === 1 ? 2 : speed === 2 ? .5 : 1;
    progress();
    playState(Boolean(timer));
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) playState(false); });
  $("#recipe").addEventListener("click", () => { showRecipe = !showRecipe; code(); });
  $("#export").addEventListener("click", () => {
    const link = el("a", "");
    link.download = "feat-" + id() + ".json";
    link.href = URL.createObjectURL(new Blob([JSON.stringify(events(), null, 2) + "\n"], { type: "application/json" }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  for (const button of all(".copy")) {
    let reset;
    button.addEventListener("click", async () => {
      const target = document.getElementById(button.dataset.target);
      const span = button.querySelector("span");
      try {
        await navigator.clipboard.writeText(target.textContent);
        span.textContent = tr("Copied", "已复制");
      } catch {
        const range = document.createRange();
        range.selectNodeContents(target);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        span.textContent = tr("Text selected", "已选中文本");
      }
      clearTimeout(reset);
      reset = setTimeout(() => { span.textContent = tr("Copy", "复制"); }, 1800);
    });
  }
  render();
  new ResizeObserver(() => { waveform(); focusRow(); }).observe($(".timeline"));
  document.fonts.ready.then(focusRow);
})();
