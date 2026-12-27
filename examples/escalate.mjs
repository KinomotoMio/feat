// FEAT_DEMO_CASE=solo|peer feat run examples/escalate.mjs
// Local by default. FEAT_EXAMPLE_AGENT opts in to one or two provider turns.
const agent = process.env.FEAT_EXAMPLE_AGENT;
const scenario = process.env.FEAT_DEMO_CASE ?? "peer";
if (!["solo", "peer"].includes(scenario)) throw Error("expected solo or peer");
const team = await group({ maxMembers: 2, maxConcurrent: 2, maxCalls: 2, callTimeoutMs: 90000, timeoutMs: 150000 });
const deadline = 900;
const known = scenario === "solo" ? 35 : null;
let reserve = known, answer, requested = false;

// The reviewer decides whether to ask. Only then does the host define the
// upstream tool and invite the second participant, while that call is open.
team.tool("ask_gateway", {
  description: "Ask the gateway owner for the reserve if it is missing.",
  async run({ signal }) {
    if (requested || reserve != null) return { available: reserve != null, reserve };
    requested = true;
    team.tool("supply", {
      description: "Report the reserve in milliseconds.",
      schema: { ms: "integer" },
      run(_, { ms }) {
        if (ms < 0 || ms > deadline || signal.aborted) return { accepted: false };
        reserve = ms;
        return { accepted: true };
      },
    });
    const peer = { actor: "gateway", tools: ["supply"], maxCalls: 1 };
    if (agent) {
      const t = await team.start({ ...peer, agent,
        prompt: "For a 900 ms deadline, reserve = Math.min(850, deadline). Call supply once with the result. No other tools." });
      if ((await t.wait({ signal }))?.state !== "completed") throw Error("upstream failed");
    } else {
      await team.withTools(peer, ({ call }) => call("supply", { ms: Math.min(850, deadline) }));
    }
    return { available: reserve != null, reserve };
  },
});
team.tool("conclude", {
  schema: { timeout: "integer", safe: "boolean" },
  run(_, result) { answer = result; return { received: true }; },
});

const lead = { actor: "reviewer", tools: ["ask_gateway", "conclude"] };
if (agent) {
  await team.start({ ...lead, agent, prompt:
    `deadline = 900 ms. ${known == null ? "The gateway knows the reserve." : "reserve = 35 ms."}
Compute timeout = Math.max(100, deadline - reserve) and safe = timeout + reserve <= deadline.
Only if a value is missing, use ask_gateway. Call conclude once. Use no other tools.` });
} else {
  await team.withTools(lead, async ({ call }) => {
    const amount = known ?? (await call("ask_gateway")).reserve;
    const timeout = Math.max(100, deadline - amount);
    return call("conclude", { timeout, safe: timeout + amount <= deadline });
  });
}
const turns = await team.wait();
const expected = scenario === "peer" ? { timeout: 100, safe: false } : { timeout: 865, safe: true };
if (turns.some(t => t.state !== "completed") || requested !== (known == null) ||
    answer?.timeout !== expected.timeout || answer?.safe !== expected.safe) throw Error("unverified decision");
return { ...answer, actors: requested ? 2 : 1, calls: (await team.events()).events.filter(e => e.kind === "call").map(e => e.tool) };
