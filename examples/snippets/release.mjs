// A local exercise. Nothing deploys. Each checker submits its own private
// evidence. A later arbitrator can see only the type of disagreement.
export async function openRelease(group, compatibility, rollback, {
  manual = false, policy = () => "HOLD", callTimeoutMs = 120000,
} = {}) {
  const verdicts = ["PASS", "HOLD"];
  if (![compatibility, rollback].every(v => verdicts.includes(v))) throw Error("expected PASS or HOLD");
  const team = await group({ maxMembers: 4, maxConcurrent: 2, maxCalls: 2, callTimeoutMs });
  const reports = new Map();
  let both;
  const ready = new Promise(resolve => { both = resolve; });
  team.tool("submit", {
    schema: { verdict: verdicts, evidence: "string" },
    async run({ actor, signal }, report) {
      reports.set(actor, report);
      if (reports.size === 2) both();
      await ready; // Neither receipt can arrive before both calls are in flight.
      signal.throwIfAborted();
      return { received: true };
    },
  });
  const submit = (actor, verdict) => team.withTools({ actor, tools: ["submit"], maxCalls: 1 },
    ({ call }) => call("submit", { verdict, evidence: actor + "-private" }));

  async function decide() {
    await Promise.all([submit("compatibility", compatibility), submit("rollback", rollback)]);
    const [a, b] = [...reports.values()];
    if (a.verdict === b.verdict) return { verdict: a.verdict, route: "consensus" };

    const type = "PASS_VS_HOLD";
    if (manual) {
      team.tool("choose", { manual: true, schema: { type: [type] } });
      const answer = await team.withTools({ actor: "gate", tools: ["choose"] },
        ({ call }) => call("choose", { type }));
      if (answer.next !== "ARBITRATE") return { verdict: "HOLD", route: "operator" };
    }
    team.tool("dispute", { run: () => ({ type }) });
    team.tool("rule", {
      schema: { verdict: verdicts },
      run(_, { verdict }) { return { verdict, route: "arbitration" }; },
    });
    return team.withTools({ actor: "arbiter", tools: ["dispute", "rule"] }, async ({ call }) => {
      const brief = await call("dispute");
      return call("rule", { verdict: await policy(brief) });
    });
  }
  const done = decide().finally(async () => {
    reports.clear();
    await team.close();
  });
  // In a REPL the host may inspect the request before awaiting the result.
  done.catch(() => {});
  return { team, done };
}

export async function waitDecision(team) {
  for await (const event of team.stream()) {
    if (event.tool === "choose" && event.kind === "call") return team.pending()[0];
  }
}
