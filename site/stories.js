// Use source anchors so the examples can gain comments without moving a cue.
// A and B read the actual posts, including the actors and their original order.
function scriptStory(key, tr, events) {
  if (key === "hello") return {
    title: tr("One task. Two claims.", "同一个任务，认领两次？"),
    intro: tr("Both writes expect an empty topic. Select a step to follow the second attempt.",
      "两次认领都要求这个主题还没有记录。点开每一步，看看第二次为什么失败。"),
    steps: [
      { action: tr("Claim the task", "认领任务"), name: "expect: 0", match: "const first =",
        result: ["#1 · claim", { task: "fix queue" }],
        note: tr("The topic is empty. The first post gets sequence number 1.", "主题为空，第一次写入成功，得到序号 1。") },
      { action: tr("Try again", "再次认领"), name: "CONFLICT", match: 'task: "duplicate"',
        result: ["claim", { code: "CONFLICT" }],
        note: tr("Post #1 already exists. The second claim fails and takes no sequence number.",
          "已有第 1 条记录。第二次认领被拒绝，没有占用新序号。") },
      { action: tr("Link the next task", "接着检查重试"), name: "refs: [1]", match: 's.post("next"',
        result: ["#2 · next", { body: { task: "check retries" }, refs: [1] }],
        note: tr("The catch block writes a new topic and points back to the successful claim.",
          "脚本捕获冲突，把后续任务写到新主题里，引用第一次成功的认领。") },
    ],
  };
  const post = seq => events.find(e => e.seq === seq);
  if (key === "A") return {
    title: tr("Why did the plan change?", "计划为什么改了？"),
    intro: tr("Beta has a release plan. Step through the alert and the revision to see how the script checks their order.",
      "Beta 已经排好了发布顺序。点开告警和修订记录，看看脚本如何核对前后顺序。"),
    steps: [
      { seq: 10, action: tr("First plan", "初版计划"), name: post(10).body.order.join(" → "), match: "firstPlan:",
        note: tr("Beta cites all three findings in its first plan.", "Beta 引用了三条诊断结果，给出第一版计划。") },
      { seq: 11, action: tr("Canary alert", "灰度告警"), name: post(11).actor, match: 's.post("canary_alert"',
        note: tr("F2 multiplies retries by six. The host calls for F1, then F3, and only then F2.",
          "F2 会让重试次数变成六倍。主持方要求先部署 F1，再部署 F3，最后才能上 F2。") },
      { seq: 12, action: tr("Revised plan", "修订计划"), name: post(12).body.order.join(" → "), match: "revisedAfterAlert:",
        note: tr("Beta cites both the previous plan and the alert. Both reviewers then sign off.",
          "Beta 修改顺序，同时引用原计划和告警。随后两位评审都签字了。") },
    ],
  };
  return {
    title: tr("When can both play?", "几点一起录音？"),
    intro: tr("Each player knows only their own prices. Follow the posts that lead to the cheapest shared slot.",
      "两位乐手起初只知道自己的报价。沿着实录，看他们怎么挑出总价最低的共同档期。"),
    steps: [
      { seq: 2, action: tr("Share rates", "交换报价"), name: post(2).actor, match: '"08:00":',
        note: tr("Bass shares four quotes. Alto has already posted theirs under a different topic.",
          "Bass 给出四个报价。Alto 已经报过价，双方用的主题名甚至都不一样。") },
      { seq: 3, action: tr("Propose a time", "提出档期"), name: post(3).body.slot, match: "const choices =",
        note: tr("Alto proposes 09:00. The script independently compares every shared time.",
          "Alto 提议九点。脚本会独立计算所有共同档期的总价。") },
      { seq: 6, action: tr("Confirm the fee", "确认总价"), name: "3 + 2 = " + post(6).body.total, match: "optimum:",
        note: tr("Both players confirm the same time and price. The script checks them against the minimum.",
          "两位乐手确认了相同的时段和总价。脚本会核对他们是否选中了最低价。") },
    ],
  };
}
