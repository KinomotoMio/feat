function createReview({ $, all, tr, el, text, paint, hello, preview }) {
  const votes = ["PASS", "HOLD"];
  const ballots = all("[data-reviewer]");
  let next, file = "repl", snapshot;
  const tabs = ["#repl-script", "#hello-script", "#recipe"];
  const focus = element => element.focus({ preventScroll: true });

  // Only the public tool names are presented. The actors keep their evidence.
  function showCalls(tools) {
    const detail = $("#call-detail");
    detail.hidden = true;
    const notes = {
      submit: tr("Each reviewer calls submit once. Both get a receipt. Neither sees the other report.",
        "两位评审各调一次 submit。各自收到回执，彼此看不到报告。"),
      choose: tr("The gate asks you to hold or invite an arbiter. Work pauses here until you reply.",
        "分歧交给你处理。choose 会等待你答复，直接暂缓或请第三位裁决。"),
      dispute: tr("The arbiter asks what went wrong. It receives only PASS_VS_HOLD.",
        "第三位调用 dispute 了解分歧，只能读到 PASS_VS_HOLD。"),
      rule: tr("The arbiter submits HOLD. This example resolves a split conservatively.",
        "第三位调用 rule 交回 HOLD。这段示例对分歧采取保守策略。"),
    };
    const buttons = [...new Set(tools)].map(tool => {
      const button = el("button", tool === "submit" ? "submit ×2" : tool);
      button.type = "button";
      button.dataset.tool = tool;
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-controls", detail.id);
      button.addEventListener("click", () => {
        const selected = button.getAttribute("aria-expanded") !== "true";
        for (const item of buttons) item.setAttribute("aria-expanded", String(item === button && selected));
        detail.hidden = !selected;
        detail.textContent = notes[tool];
      });
      return button;
    });
    $("#review-calls").replaceChildren(...buttons);
  }

  let step = 0;
  function walkthrough(key, events) {
    const model = scriptStory(key, tr, events);
    text("#review-title", model.title);
    text("#review-label", key === "hello" ? tr("Space · Local example", "Space · 本地示例")
      : tr("Space · Recording ", "Space · 协作实录 ") + key);
    text("#step-instruction", model.intro);
    const source = $("#source");
    const jump = $("#open-step");
    function select(i) {
      step = i;
      const { match, note, seq, result } = model.steps[i];
      buttons.forEach((b, j) => b.setAttribute("aria-pressed", String(i === j)));
      const line = [...source.children].find(s => s.textContent.includes(match));
      for (const child of source.children) child.classList.toggle("lit", child === line);
      source.scrollTop = line ? Math.max(0, line.offsetTop - source.clientHeight * .4) : 0;
      text("#step-note", note);
      const event = events.find(e => e.seq === seq);
      text("#sample-label", event ? "#" + event.seq + " · " + event.actor + " / " + event.topic : result[0]);
      text("#sample-value", JSON.stringify(event ? event.body : result[1]));
      jump.hidden = !event;
      if (event) {
        jump.textContent = tr("Open post #", "查看原记录 #") + seq + " ↗";
        jump.onclick = () => snapshot.inspect(seq);
      }
    }
    const buttons = model.steps.map(({ seq, action, name }, i) => {
      const button = el("button", "");
      button.type = "button";
      button.append(el("i", seq ? "#" + seq : "0" + (i + 1)), el("b", action), el("small", name));
      button.addEventListener("click", () => select(i));
      return button;
    });
    $("#sample-steps").replaceChildren(...buttons);
    select(step);
  }

  function draw(action = "") {
    const { side, recipe } = snapshot;
    const { lines, result, waiting, tools } = reviewSession(...votes, next);
    const calls = tools.length;
    const agreed = result.route === "consensus";
    const arbitrated = result.route === "arbitration";
    const accepted = result.verdict === "PASS";
    for (const [i, b] of ballots.entries()) {
      b.dataset.vote = votes[i];
      b.querySelector("strong").textContent = votes[i];
      const flip = votes[i] === "PASS" ? "HOLD" : "PASS";
      const title = b.querySelector(".who").textContent + " · " + votes[i] + tr(", switch to ", "，改投 ") + flip;
      b.setAttribute("aria-label", title);
      b.title = title;
    }
    $(".ballot").dataset.outcome = result.route ?? "pending";
    text("#decision-title", waiting ? tr("The reviewers disagree.", "两位评审意见不同。")
      : agreed ? accepted ? tr("Both pass the release.", "两票通过。") : tr("Both vote to hold.", "两票暂缓。")
      : arbitrated ? tr("The arbiter votes to hold.", "第三位裁决，暂缓发布。") : tr("You put the release on hold.", "你选择了暂缓发布。"));
    text("#decision-note", waiting ? tr("The group is waiting for your reply.", "这次工具调用正在等你答复。")
      : agreed ? tr("They agree, so no one else joins.", "意见一致，直接返回结果。")
      : arbitrated ? tr("The arbiter sees the split, never the private reports. Its rule is to hold.", "第三位只知道有分歧，拿不到原始证据。本例按保守规则暂缓。")
      : tr("The group closes without a third reviewer.", "小组结束，无需再邀请第三位。"));
    $("#hold").hidden = $("#invite").hidden = !waiting;
    $("#retry-review").hidden = waiting;
    if (!recipe && file === "side") file = "repl";
    $("#copy-reply").hidden = waiting || agreed || file !== "repl";
    const repl = file === "repl";
    $("#recipe").hidden = !recipe;
    text("#recipe", (side === "A" ? "triage" : "studio") + ".mjs");
    tabs.forEach((tab, i) => $(tab).setAttribute("aria-pressed", String(file === ["repl", "hello", "side"][i])));
    const label = repl ? "feat repl" : file === "hello" ? "hello.mjs" : $("#recipe").textContent;
    text("#filename", label + (preview ? tr(" · Preview", " · 预览") : ""));
    const content = repl ? lines.join("\n") : file === "hello" ? hello : recipe;
    const hot = action === "vote" ? [3] : agreed ? [3, lines.length] : [5, 6];
    const source = $("#source");
    paint(source, content, repl ? hot : []);
    if (action === "reply") source.scrollTop = source.scrollHeight;
    $(".review-console").hidden = !repl;
    $("#sample-answer").hidden = $("#story").hidden = repl;
    if (repl) {
      text("#review-label", tr("Code Mode · Release simulation", "Code Mode · 发布评审模拟"));
      text("#review-title", tr("Two votes. Your call.", "意见不合，谁来定？"));
      showCalls(tools);
    } else walkthrough(file === "hello" ? "hello" : side, snapshot.events);
    $("#repl-answer").hidden = !repl;
    text("#repl-stage", [waiting ? tr("Awaiting reply", "待答复") : tr("Result", "返回结果"), tr(calls + " calls", calls + " 次工具调用")].join(" · "));
    text("#repl-value", JSON.stringify(result));
    const pendingNote = preview
      ? tr("This simulation stays in the browser. The preview CLI accepts the same commands. Select a tool above to see what it shared.",
        "浏览器只模拟评审，不会发布。点工具名查看每一步传了什么。这段代码可在预览版 feat repl 运行。")
      : tr("Copy into a fresh feat repl at the repo root. Reply within two minutes in the CLI. Nothing deploys.",
        "在仓库根目录新开 feat repl，粘贴代码后需在两分钟内答复。示例不会实际发布。");
    text("#review-note", repl ? waiting
      ? pendingNote
      : !agreed ? tr("Already at q.args in the REPL? Copy the reply to continue. Select a tool above to see what it shared.",
        "终端已经运行到 q.args 了？复制答复就能继续。点上面的工具名，看看每一步传了什么。")
      : tr("Copy into a fresh feat repl at the repo root. This local exercise never deploys.", "在仓库根目录新开 feat repl 即可粘贴试跑。本地示例不会实际发布。")
      : file === "hello" ? tr("Run with feat run examples/hello.mjs. Only the first claim for this task succeeds.", "运行 feat run examples/hello.mjs。两次认领同一任务，只有第一次成功。")
      : tr("Original side " + side + " script. Running it starts two Gemini sessions via Antigravity and spends quota.",
          side + " 面实录的原始脚本。运行它会通过 Antigravity 启动两个 Gemini 会话并消耗额度。"));
  }

  function decide(answer) {
    next = answer;
    file = "repl";
    draw("reply");
    focus($("#retry-review"));
  }
  ballots.forEach((button, i) => button.addEventListener("click", () => {
    votes[i] = votes[i] === "PASS" ? "HOLD" : "PASS";
    next = undefined;
    file = "repl";
    draw("vote");
  }));
  $("#invite").addEventListener("click", () => decide("ARBITRATE"));
  $("#hold").addEventListener("click", () => decide("HOLD"));
  $("#retry-review").addEventListener("click", () => {
    votes.splice(0, 2, "PASS", "HOLD");
    next = undefined;
    file = "repl";
    draw();
    focus($("#invite"));
  });
  tabs.forEach((tab, i) => $(tab).addEventListener("click", () => {
    step = 0;
    file = ["repl", "hello", "side"][i];
    draw();
  }));
  return info => { snapshot = info; draw(); };
}
