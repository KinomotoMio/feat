// Every command is one complete expression accepted at the feat REPL.
// The browser only displays text. Integration tests replay every branch
// against examples/snippets/release.mjs and the Rust group host.
export function reviewSession(a, b, next) {
  const agree = a === b;
  const waiting = !agree && !next;
  const result = agree ? { verdict: a, route: "consensus" } : waiting ? { type: "PASS_VS_HOLD" }
    : { verdict: "HOLD", route: next === "ARBITRATE" ? "arbitration" : "operator" };
  const lines = [
    'const { openRelease, waitDecision } = await import("./examples/snippets/release.mjs")',
    "",
    'const s = await openRelease(group, "' + a + '", "' + b + '", { manual: true })',
  ];
  if (!agree) {
    lines.push("", "const q = await waitDecision(s.team)");
    if (waiting) lines.push("q.args");
    else lines.push('await s.team.reply(q.callId, { next: "' + next + '" })');
  }
  if (!waiting) lines.push("", "await s.done");
  const tools = ["submit", "submit"];
  if (!agree) {
    tools.push("choose");
    if (next === "ARBITRATE") tools.push("dispute", "rule");
  }
  return { lines, result, waiting, tools };
}
