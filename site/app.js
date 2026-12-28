(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const { sessions, hello, preview } = JSON.parse($("#sessions").textContent);
  const root = document.documentElement;
  const query = new URLSearchParams(location.search);
  const mobile = matchMedia("(max-width: 675px)");
  let chinese = (query.get("lang") ?? root.lang.split("-")[0]) === "zh";
  let cast = sessions[2] ? window.featScore.arrange(sessions[2].events) : null;
  const requested = ["a", "b", "c"].indexOf(query.get("side")?.toLowerCase());
  let side = sessions[requested] ? requested : cast ? 2 : 0;
  let position = 0;
  const tr = (en, zh) => chinese ? zh : en;
  const id = () => ["triage", "studio", "trace"][side];
  const letter = () => "ABC"[side];
  const local = () => side === 2;
  let indexes, speakers;
  const shorten = (text, limit) => {
    const chars = Array.from(text.replace(/\s+/gu, " ").trim());
    return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : chars.join("");
  };
  const excerpt = body => {
    if (typeof body === "string" && body.trim()) return body;
    for (const field of ["summary", "text", "message", "impact", "actual", "reason", "quote", "title"]) {
      if (typeof body?.[field] === "string" && body[field].trim()) return body[field];
    }
    return JSON.stringify(body);
  };
  const clock = t => Math.floor(t / 60) + ":" + pad(Math.floor(t % 60)) + (Number.isInteger(t) ? "" : ".5");
  const highlight = () => local()
    ? Math.max(0, events().findIndex(e => e.refs.some(seq => indexes.has(seq))))
    : side ? 2 : 9;
  const events = () => sessions[side].events;
  const pad = n => String(n).padStart(2, "0");
  const elapsed = i => events()[i].at - events()[0].at;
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

  // One short caption per measure. The longer reading and raw posts are below.
  const captions = [
    [
      ["Beta takes the case of the missing jobs.", "Beta 认领了任务丢失的问题。"],
      ["The queue says done. The database hasn’t saved the job.", "队列已确认，数据库却还没保存任务。"],
      ["Alpha investigates a rejected token.", "Alpha 接手令牌被拒的问题。"],
      ["A five-minute token fails after one second.", "五分钟有效的令牌，一秒就失效了。"],
      ["Beta finds the fix. Save first, then acknowledge.", "Beta 找到了修法。先保存，再确认。"],
      ["Beta picks up the last case. Retries are failing.", "Beta 接手最后一项，排查重试失败。"],
      ["Six retries at once. Only two get through.", "六个请求同时重试，只有两个通过。"],
      ["Alpha spots it. Milliseconds compared to seconds.", "Alpha 发现秒和毫秒混用了。"],
      ["Beta locates the bottleneck in the rate limiter.", "Beta 把瓶颈定位到了限流器。"],
      ["First rollout plan · {order}", "第一版发布顺序　{order}"],
      ["Canary alert. F2 will trigger six times the retries.", "灰度告警。F2 会让重试量增至六倍。"],
      ["Revised plan · {order}", "调整发布顺序　{order}"],
      ["Beta signs off on revision #12.", "Beta 确认第 12 条里的新版方案。"],
      ["Both agents agree · {order}", "双方达成一致　{order}"],
    ],
    [
      ["Alto offers four times for a recording session.", "Alto 提出了四个录音时段。"],
      ["Bass shares a second price list.", "Bass 发来了另一份价目表。"],
      ["Alto finds the best deal. 09:00 for a total of 5.", "Alto 算出 09:00 最便宜，合计 5。"],
      ["Bass picks 09:00 and opens a topic called agreement.", "Bass 也选 09:00，发起确认。"],
      ["Alto confirms, citing both proposals.", "Alto 引用双方的提议，确认时间。"],
      ["Bass agrees. They’ll record at 09:00.", "Bass 同意。录音定在 09:00。"],
    ],
  ];

  function parts() {
    if (local()) return cast.map(([name, en, zh]) => [name, tr(en, zh)]);
    return side
      ? [["alto", tr("Winds", "木管")], ["bass", tr("Low strings", "低弦")]]
      : [["alpha", tr("Upper strings", "高弦")], ["beta", tr("Low strings", "低弦")], ["@host", tr("Percussion", "打击乐")]];
  }

  const player = new SessionPlayer({
    view: query.get("view") === "tape" ? "tape" : "orchestra",
    side, count: events().length, onChange: update, onError(error) { $("#notice").hidden = !error; },
  });
  // A direct link to a recorded event or a personal export always opens
  // its score. The interactive experiment has a separate transport.
  let bebop = query.get("view") === "bebop" || (
    !cast && !query.has("view") && !query.has("post") && !query.has("side") && location.hash !== "#replay"
  );
  const jam = createJam({ $, all, tr, el, text, label, player, preview, paint });
  const bar = SessionPlayer.bar;
  const orchestra = () => player.view === "orchestra";
  const seek = $("#seek");
  const stage = $(".sculpture");
  const band = $(".band");
  const rootStyle = root.style;
  const list = $(".list");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let bars = [], notes = [], lanes = [], drawLinks;
  const beats = all(".beat i");
  let lastTime = -1, lastBar = -1, lastBeat = -1;
  let displayed;
  const onAir = () => player.playing || player.seconds > 0;
  band.style.setProperty("--cutout", 'url("' + $(".band img").src + '")');

  function waveform() {
    const count = Math.max(18, Math.floor($(".peaks").clientWidth / 4.4));
    const values = player.waveform(count);
    const max = Math.max(.15, ...values);
    bars = values.map(value => {
      const node = el("i", "");
      node.style.height = Math.round(6 + 90 * (value / max) ** 2.58) + "%";
      return node;
    });
    $(".peaks").replaceChildren(...bars);
    lastBar = -1;
    progress();
  }

  function progress() {
    const pct = player.seconds / player.duration;
    const played = (pct * 100).toFixed(3) + "%";
    $(".peaks").style.setProperty("--played", played);
    const step = Math.floor(bars.length * pct);
    if (step !== lastBar) {
      bars.forEach((b, i) => b.classList.toggle("past", i < step));
      lastBar = step;
    }
    if (orchestra()) $(".measures").style.setProperty("--played", played);
    const seconds = player.ended ? player.duration : Math.floor(player.seconds);
    if (lastTime !== seconds) {
      text(".time", clock(seconds) + " / " + clock(player.duration));
      lastTime = seconds;
    }
    if (!seek.matches(":active")) seek.value = player.seconds.toFixed(2);
    const current = events()[position];
    const beat = player.playing && !reduced.matches ? Math.floor(player.seconds / bar * 4) % 4 : -1;
    if (beat !== lastBeat) {
      beats.forEach((note, i) => note.classList.toggle("lit", i <= beat));
      lastBeat = beat;
    }
    if (!orchestra() || reduced.matches) return;
    const levels = player.levels();
    const lights = [0, 0, 0];
    speakers.forEach(([actor], index) => {
      const level = !local() && actor === "@host" ? levels.host : levels[actor];
      const power = typeof level === "number" ? level : 0;
      const value = power * .54 + (current.actor === actor ? .37 : 0);
      lights[index % 3] = Math.max(lights[index % 3], value);
      lanes[index]?.style.setProperty("--level", power.toFixed(2));
    });
    lights.forEach((value, i) => stage.style.setProperty("--part-" + i, value.toFixed(2)));
  }

  function controls() {
    const active = player.playing;
    root.dataset.playing = String(active);
    rootStyle.setProperty("--speed", (.88 / player.rate) + "s");
    const toggle = active ? tr("Pause", "暂停") : player.ended ? tr("Play again", "再次播放")
      : onAir() ? tr("Resume", "继续播放") : tr("Play session", "播放实录");
    $(".caption").classList.toggle("on-air", onAir());
    text("#listen span", toggle);
    all(".toggle use").forEach(node => node.setAttribute("href", active ? "#pause" : "#play"));
    label(".toggle", toggle);
    all(".mute use").forEach(node => node.setAttribute("href", player.muted ? "#mute" : "#sound"));
    all(".volume-level").forEach(input => { input.value = player.muted ? 0 : player.volume * 100; });
    label(".mute", player.muted ? tr("Unmute", "取消静音") : tr("Mute", "静音"));
    label(".volume-level", tr("Volume", "音量"));
    text(".speed", player.rate + "×");
    label(".speed", tr("Change playback speed", "切换播放速度"));
  }

  function focusRow() {
    const active = notes[position];
    if (!active) return;
    const container = orchestra() ? $(".scroll") : list;
    const box = active.getBoundingClientRect();
    const frame = container.getBoundingClientRect();
    if (orchestra() && local()) {
      const chart = list.getBoundingClientRect();
      if (box.top < chart.top + 8 || box.bottom > chart.bottom - 8)
        list.scrollTop += box.top - chart.top - (chart.height - box.height) / 2;
    }
    if (orchestra() || mobile.matches) {
      if (box.left < frame.left + 12 || box.right > frame.right - 12)
        container.scrollLeft += box.left - frame.left - (frame.width - box.width) / 2;
    } else {
      container.scrollTop += box.top - frame.top - (frame.height - box.height) / 2;
    }
  }

  function jump(i) {
    player.seek(Math.min(latest(), Math.max(0, i)) * bar, { keepPlaying: false });
  }

  function eventButton(event, i) {
    const button = el("button", "");
    button.type = "button";
    button.title = "#" + event.seq + " · " + event.actor + " / " + event.topic;
    button.setAttribute("aria-label", button.title);
    button.addEventListener("click", () => jump(i));
    button.addEventListener("keydown", e => {
      const offset = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (!offset) return;
      e.preventDefault();
      jump(i + offset);
      notes[position].focus({ preventScroll: true });
    });
    return button;
  }

  function drawPosts() {
    displayed = undefined;
    list.replaceChildren();
    notes = events().map(eventButton);
    drawLinks = undefined;
    lanes = [];
    if (!orchestra()) {
      notes.forEach((row, i) => {
        const event = events()[i];
        row.append(el("small", pad(event.seq)), el("span", event.actor), el("b", event.topic));
      });
      list.append(...notes);
      return;
    }
    const cast = speakers;
    const n = events().length, pitch = 68;
    const names = el("div", "", "names");
    const scroll = el("div", "", "scroll");
    const score = el("div", "", "measures");
    list.append(names, scroll);
    scroll.append(score);
    score.style.setProperty("--measures", n);
    score.style.setProperty("--players", cast.length);
    lanes = cast.map(([actor, instrument], i) => {
      const lane = el("div", "", "lane");
      lane.dataset.part = i % 3;
      lane.title = actor;
      lane.append(el("strong", actor), el("small", instrument), el("i", ""));
      names.append(lane);
      return lane;
    });

    // The rows are speakers and each column is one bar. A tie always points
    // back to a real event in refs, including references on the same row.
    const svg = name => document.createElementNS("http://www.w3.org/2000/svg", name);
    const lines = svg("svg");
    lines.setAttribute("aria-hidden", "true");
    lines.setAttribute("viewBox", "0 0 " + n * 80 + " " + cast.length * pitch);
    lines.setAttribute("preserveAspectRatio", "none");
    score.append(lines);
    const rowOf = i => cast.findIndex(([name]) => name === events()[i].actor);
    notes.forEach((note, i) => {
      const row = rowOf(i);
      note.dataset.part = row % 3;
      const seq = pad(events()[i].seq);
      note.textContent = seq.length > 4 ? "…" + seq.slice(-3) : seq;
      note.classList.toggle("long-number", seq.length > 3);
      note.style.left = ((i + .5) / n * 100) + "%";
      note.style.top = ((row + .5) / cast.length * 100) + "%";
      score.append(note);
    });

    const edges = events().flatMap((event, end) => event.refs
      .filter(ref => indexes.has(ref)).map(ref => ({ start: indexes.get(ref), end })));
    const dense = edges.length > Math.min(192, n * 2);
    if (dense) text("#how", tr("Showing direct references for this post. Focus a reference below to isolate its line.",
      "仅显示与当前记录直接相关的连线。聚焦下方的引用编号，可以单独查看这条连线。"));
    function draw({ start, end }) {
      const x = (start + .5) * 80, y = (rowOf(start) + .5) * pitch;
      const u = (end + .5) * 80, v = (rowOf(end) + .5) * pitch;
      const mid = (x + u) / 2;
      const path = svg("path");
      const bend = rowOf(end) ? 37 : -37;
      const curve = v === y
        ? [x + (u-x)*.25, y + bend, u - (u-x)*.25, v + bend] : [mid,y,mid,v];
      path.setAttribute("d", "M " + x + " " + y + " C " + curve.join(" ") + " " + u + " " + v);
      path.setAttribute("vector-effect", "non-scaling-stroke");
      path.classList.toggle("selected", end === position);
      path.classList.toggle("forward-ref", start === position);
      return path;
    }
    drawLinks = ref => {
      const visible = ref !== undefined
        ? edges.filter(e => e.end === position && e.start === indexes.get(ref))
        : dense ? edges.filter(e => e.end === position || e.start === position) : edges;
      lines.classList.toggle("dense", visible.length > 10);
      lines.replaceChildren(...visible.map(draw));
    };
  }

  function display() {
    const current = events()[position];
    const part = speakers.findIndex(([name]) => name === current.actor);
    $(".cue").dataset.part = part % 3;
    text("#voice", "#" + pad(current.seq) + "   " + current.actor + "  ·  " + (orchestra() ? speakers[part][1] : current.topic));
    text("#line", local() ? shorten(excerpt(current.body), 84) : tr(...captions[side][position]).replace("{order}", current.body.order?.join(" → ")));
    seek.setAttribute("aria-valuetext", "#" + current.seq + " · " + current.actor + " · " + current.topic);
    text("#actor", "#" + pad(current.seq) + "   " + current.actor + "  /  " + current.topic);
    text("#at", (elapsed(position) >= 0 ? "+" : "") + (elapsed(position) / 1000).toFixed(3) + " s");
    text("#progress", pad(position + 1) + " / " + pad(events().length));
    all(".back").forEach(b => { b.disabled = position === 0; });
    all(".forward").forEach(b => { b.disabled = position === latest(); });
    text(".summary", local() ? shorten(excerpt(current.body), 380) : tr(...annotations[side][position]));
    text("#record", JSON.stringify(current, null, 2));
    $(".refs").replaceChildren(current.refs.length ? tr("References", "引用") : tr("No earlier references", "未引用其他记录"));
    for (const ref of current.refs) {
      const button = el("button", "#" + ref);
      button.type = "button";
      if (indexes.has(ref)) {
        const source = events()[indexes.get(ref)];
        button.title = source.actor + " · " + source.topic;
        if (orchestra()) {
          for (const name of ["mouseenter", "focus"]) button.addEventListener(name, () => drawLinks?.(ref));
          for (const name of ["mouseleave", "blur"]) button.addEventListener(name, () => drawLinks?.());
        }
        button.addEventListener("click", () => { jump(indexes.get(ref)); notes[position].focus({ preventScroll: true }); });
      } else {
        button.disabled = true;
        button.append(tr(" (outside excerpt)", "（节选之外）"));
      }
      $(".refs").append(button);
    }
    notes.forEach((note, i) => {
      note.setAttribute("aria-current", String(i === position));
      note.classList.toggle("cited", current.refs.includes(events()[i].seq));
    });
    drawLinks?.();
    lanes.forEach(lane => lane.classList.toggle("selected", lane.firstChild.textContent === current.actor));
    $(".inspector article").scrollTop = 0;
    $("#record").scrollTop = 0;
    focusRow();
  }

  function update(force = true) {
    if (force) controls();
    if (force || position !== player.index) {
      position = player.index;
      const post = events()[position];
      text("#credits", onAir() ? "#" + pad(post.seq) + " " + post.topic
        : local() ? tr(speakers.length + " voices · " + events().length + " posts", speakers.length + " 个声部 · " + events().length + " 条记录")
        : tr("2 agents · " + events().length + " posts", "2 位成员 · " + events().length + " 条记录"));
      if (displayed !== post) display();
      displayed = post;
    }
    progress();
  }

  const copyLabel = button => button.id === "copy-reply" ? tr("Copy reply", "复制答复") : tr("Copy", "复制");
  // Keep exact newlines for copy and download, including multiline templates.
  function paint(pre, source, active = []) {
    const tokens = /\/\/[^\n]*|"(?:[^"\\]|\\.)*"|`[^`]*`|\b(?:await|const|let|if|for|of|try|catch|finally|return|throw|new|async|while|break|in)\b/g;
    let from = 0, line;
    pre.replaceChildren();
    function append(chunk, cls) {
      for (const [i, part] of chunk.split("\n").entries()) {
        if (i || !line) {
          if (line) pre.append("\n");
          line = el("span", "", "source-line");
          const n = pre.childElementCount + 1;
          line.dataset.line = n;
          if (active.includes(n)) line.classList.add("lit");
          pre.append(line);
        }
        if (part) line.append(cls ? el("span", part, cls) : part);
      }
    }
    for (const token of source.matchAll(tokens)) {
      append(source.slice(from, token.index));
      const kind = token[0].startsWith("//") ? "comment" : /^["`]/.test(token[0]) ? "string" : "keyword";
      append(token[0], kind);
      from = token.index + token[0].length;
    }
    append(source.slice(from));
    pre.scrollTop = 0;
  }

  const review = createReview({ $, all, tr, el, text, paint, hello, preview });
  const menu = createMenu({ $, all, tr, el, text, label, player, jam, preview });
  function code() {
    review({ side: letter(), recipe: sessions[side].recipe, events: events(),
      inspect(seq) { if (bebop) changeView(player.view); jump(indexes.get(seq)); },
    });
    if (preview) {
      text("#requirements", tr("Try the public CLI with Node.js 20+ and Git. It runs Codex, Claude Code and Antigravity. Custom tools, the REPL, shared spaces, ACP providers and music are in preview.",
        "准备好 Node.js 20+ 和 Git，试试公开版 CLI。它能调度 Codex、Claude Code 和 Antigravity。自定义工具、REPL、共享空间、自定义 ACP 接入和菜单栏配乐仍在预览中。"));
      text("#install", "git clone --single-branch --branch main https://github.com/KinomotoMio/feat.git\ncd feat\nnpm ci\nnode bin/feat.mjs --help");
      return text("#live", tr("This prints the available commands without starting an agent. You can play both recordings here without an account.",
        "这些命令只会安装依赖、显示帮助，不会启动智能体。两场录音都可以直接在这里播放，无需登录。"));
    }
    text("#requirements", tr("With Node.js 20+, Rust and Cargo installed, run these commands from the feat checkout. This example tries to claim the same task twice. It runs without a model or API key.",
      "准备好 Node.js 20+、Rust 和 Cargo。在 feat 仓库根目录执行下面的命令。示例会故意重复认领一次任务，无需登录，也不会调用模型。"));
    text("#install", "npm ci\nnpm run build:core\nnode bin/feat.mjs run examples/hello.mjs");
    if (bebop) {
      text("#requirements", tr("In a feat checkout with Node.js 20+, Rust and Cargo, try your own version of the demo. The script uses local participants and needs no API key.",
        "准备好 Node.js 20+、Rust 和 Cargo，把上面的脚本保存为 feat 仓库里的 bebop.mjs。参与者都在本机运行，无需 API 密钥。"));
      text("#install", "npm ci\nnpm run build:core\nnode bin/feat.mjs run bebop.mjs");
      return text("#live", tr("Save the script above as bebop.mjs in the checkout. Use feat guide group to replace a local participant with an agent.",
        "运行 feat guide group，了解怎样把本地参与者换成真正的编程智能体。"));
    }
    if (local()) {
      return $("#live").replaceChildren(
        tr("To make a self-contained replay from your own space, use ", "为自己的协作空间生成离线回放，可以使用 "),
        el("code", "feat trace NAME --html > session.html"),
        tr(". Check the posts for private content before sharing.", "。分享前请检查记录中是否含有私密内容。"));
    }
    const example = el("code", "node bin/feat.mjs run examples/" + id() + ".mjs");
    $("#live").replaceChildren(tr("For a new side " + letter() + " run, sign in to Antigravity and use ",
      "要重新运行 " + letter() + " 面的实验，请先登录 Antigravity，然后执行 "), example,
      tr(". This starts two Gemini sessions and uses your quota.", "。这会开启两个 Gemini 会话并消耗你的额度。"));
  }

  function render({ changeSide = false } = {}) {
    speakers = parts();
    indexes = new Map(events().map((e, i) => [e.seq, i]));
    root.toggleAttribute("data-has-trace", Boolean(cast));
    root.lang = chinese ? "zh-CN" : "en";
    root.dataset.side = letter().toLowerCase();
    root.dataset.view = bebop ? "bebop" : player.view;
    document.title = bebop ? tr("feat. — Let coding agents improvise", "feat. — 让智能体即兴协作")
      : tr("feat. — Coding agents in concert", "feat. — 让智能体一起合奏");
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
    label("#seek", tr("Seek in session", "跳转播放位置"));
    const to = "ABC"[(side + 1) % sessions.length];
    label("#flip", orchestra() ? tr("Play or pause the orchestra", "播放或暂停乐团") : tr("Flip to side " + to, "翻到 " + to + " 面"));
    label(".mode", tr("Arrangement", "编排视图"));
    $(".mode-icon").setAttribute("href", orchestra() ? "#ensemble" : "#tape");
    $(".track").title = tr("Inspect the session", "查看协作记录");
    $("meta[name='theme-color']").content = bebop ? "#ffcf42" : orchestra() ? "#111426" : "#c5e3f3";
    all("[data-mode]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode === root.dataset.view)));
    all(".face").forEach((face, i) => face.setAttribute("aria-hidden", String(i !== side)));
    text(".swap span", tr("Side " + to, to + " 面"));
    text(".side-id", " / " + letter());
    all("[data-pick]").forEach((b, i) => {
      b.hidden = !sessions[i];
      b.setAttribute("aria-pressed", String(i === side));
      b.setAttribute("aria-label", tr("Side " + b.textContent, b.textContent + " 面"));
    });
    $("#trace-name").hidden = !local();
    if (local()) {
      const name = sessions[side].name || "Mixtape";
      const displayName = name.replace(/-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "").replace(/[-_]+/g, " ").trim();
      text("#trace-name", name);
      const cue = events()[highlight()];
      const count = events().length;
      const links = events().reduce((n, e) => n + e.refs.filter(r => indexes.has(r)).length, 0);
      text(".sleeve", tr("Your session, scored from its posts. Follow each voice and listen for the replies when someone cites a peer.",
        "把你的协作记录演成一首曲子。每位发言者都有自己的声部，被引用时会在乐团里回应。"));
      text("#track", tr("Local trace", "本地实录"));
      const title = Array.from(displayName).length > 24 || !displayName ? tr("Your session.", "你的协作实录。")
        : displayName[0].toUpperCase() + displayName.slice(1);
      text("#title", title);
      const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
      text("#brief", tr(plural(speakers.length, "part") + ", " + plural(count, "post") + ", " + plural(links, "reference") + ". Each bar starts with the author. Up to three cited voices answer in the orchestra.",
        speakers.length + " 个声部，" + count + " 条记录，" + links + " 次引用。每小节由发言者起奏，乐团中最多有三个被引用的声部回应。"));
      text("#moment span", links ? tr("Hear the reply at #" + cue.seq, "从第 " + cue.seq + " 条听回应")
        : tr("Play this session", "播放这场协作"));
    } else {
      text("#track", side ? tr("Studio booking", "录音预约") : tr("Incident triage", "故障排查"));
      text("#title", side ? tr("Find a time.", "敲定录音时间。") : tr("Change the plan.", "临时调整方案。"));
      text("#brief", side
        ? tr("Two Gemini sessions know only their own rates. Without a shared format or a moderator, can they agree on the cheapest recording slot?", "两个 Gemini 会话各自只有一份报价表。没有约定消息格式，也没有主持人，它们能商量出最便宜的录音时段吗？")
        : tr("Two Gemini sessions claim three simulated incidents. After the first rollout plan, a script injects a new constraint. Follow the revision from #10 to #12.", "两个 Gemini 会话自主认领三项模拟故障。第一版方案出炉后，脚本加入新的发布约束。从第 10 条到第 12 条，可以看到调整的全过程。"));
      text("#moment span", side ? tr("Hear the duet from #3", "从第 3 条听二重奏")
        : tr("Hear the plan change from #10", "从第 10 条听发布顺序的变化"));
    }
    text("#how", orchestra()
      ? tr("Each row is a speaker. Pick a post to see which earlier posts it cites.", "每一行代表一位发言者。点选记录，查看它引用了哪些证据。")
      : tr("Read the posts in order or jump back along a reference.", "按时间顺序阅读，也可以沿着引用回到早先的记录。"));
    text("#arrange", orchestra() ? tr("Tape view", "切到磁带") : tr("Orchestra view", "切到乐团"));
    drawPosts();
    all(".copy span").forEach(span => { span.textContent = copyLabel(span.parentElement); });
    lastTime = -1;
    if (changeSide) player.setSide(side, events().length);
    seek.max = player.duration;
    update();
    waveform();
    code();
    menu();
    if (bebop) jam.render();
  }

  function changeView(view) {
    if (root.dataset.view === view) return;
    root.removeAttribute("data-turning");
    bebop = view === "bebop";
    if (bebop) player.pause();
    else {
      jam.pause();
      player.setView(view);
    }
    render();
  }

  function flip(next = (side + 1) % sessions.length) {
    root.toggleAttribute("data-turning", !orchestra() && (side === 1 || next === 1));
    side = next;
    render({ changeSide: true });
  }

  for (const link of all('a[href="#replay"]')) {
    link.addEventListener("click", () => { if (bebop) changeView(player.view); });
  }
  window.addEventListener("hashchange", () => {
    if (location.hash === "#replay" && bebop) changeView(player.view);
    if (location.hash === "#lab" && !bebop) changeView("bebop");
  });
  stage.addEventListener("click", () => orchestra() ? player.toggle() : flip());
  $("#moment").addEventListener("click", () => player.seek(highlight() * bar, { keepPlaying: true }));
  $(".swap").addEventListener("click", () => flip());
  $("#arrange").addEventListener("click", () => changeView(orchestra() ? "tape" : "orchestra"));
  all("[data-mode]").forEach(b => b.addEventListener("click", () => changeView(b.dataset.mode)));
  all("[data-pick]").forEach((b, i) => b.addEventListener("click", () => { if (side !== i && sessions[i]) flip(i); }));
  $("#locale").addEventListener("click", () => { chinese = !chinese; render(); });
  all(".back").forEach(b => b.addEventListener("click", () => player.seek((position - 1) * bar)));
  all(".forward").forEach(b => b.addEventListener("click", () => player.seek((position + 1) * bar)));
  all(".toggle").forEach(b => b.addEventListener("click", () => player.toggle()));
  all(".mute").forEach(b => b.addEventListener("click", () => player.setMuted(!player.muted)));
  all(".volume-level").forEach(input => input.addEventListener("input", () => player.setVolume(Number(input.value) / 100)));
  seek.addEventListener("input", () => player.preview(Number(seek.value)));
  seek.addEventListener("change", () => player.commit(Number(seek.value)));
  seek.addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "Home" || e.key === "End") player.seek(e.key === "Home" ? 0 : player.duration, { keepPlaying: false });
    else player.seek((position + (e.key === "ArrowLeft" ? -1 : 1)) * bar);
  });
  $(".speed").addEventListener("click", () => {
    player.setRate(player.rate === 1 ? 2 : player.rate === 2 ? .5 : 1);
  });
  $("#open").addEventListener("click", () => $("#file").click());
  const fileStatus = $("#file-status");
  $("#file").addEventListener("change", async () => {
    const input = $("#file");
    const [file] = input.files;
    if (!file) return;
    input.value = "";
    $("#open").disabled = true;
    try {
      if (file.size > replayLimits.bytes) throw Error("File exceeds 8 MiB");
      const events = parseTrace(await file.text());
      player.pause();
      cast = window.featScore.arrange(events);
      sessions[2] = { events, name: file.name.replace(/\.(?:jsonl?|ndjson)$/i, "") };
      flip(2);
      fileStatus.textContent = tr("Loaded side C locally. Press Play to hear your session.", "已将记录载入 C 盘。点击播放即可收听。");
      $("#moment").focus();
    } catch {
      fileStatus.textContent = tr("Open a feat trace JSON or JSONL file with 1–512 posts, up to 32 speakers and 8 MiB.",
        "请使用 feat trace 导出的 JSON 或 JSONL 文件，含 1 至 512 条记录、最多 32 位发言者，文件不超过 8 MiB。");
    } finally {
      fileStatus.hidden = false;
      $("#open").disabled = false;
    }
  });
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
      const range = document.createRange();
      range.selectNodeContents(target);
      if (button.id === "copy-reply") {
        const reply = [...target.children].find(line => line.textContent.startsWith("await s.team.reply"));
        range.setStartBefore(reply);
      }
      try {
        await navigator.clipboard.writeText(range.toString());
        span.textContent = tr("Copied", "已复制");
      } catch {
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        span.textContent = tr("Text selected", "已选中文本");
      }
      button.classList.add("feedback");
      clearTimeout(reset);
      reset = setTimeout(() => {
        span.textContent = copyLabel(button);
        button.classList.remove("feedback");
      }, 1800);
    });
  }
  render();
  enableSnap(all("#top, .paper, #code, #menu, #start"), reduced);
  const startPost = Number(query.get("post"));
  if (indexes.has(startPost)) jump(indexes.get(startPost));
  // Let the browser place a deep link before enabling smooth in-page navigation.
  window.addEventListener("pageshow", () => {
    requestAnimationFrame(() => root.removeAttribute("data-loading"));
  }, { once: true });
  new ResizeObserver(() => { waveform(); focusRow(); }).observe($(".timeline"));
  document.fonts.ready.then(focusRow);
})();
