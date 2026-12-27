// Local participants use the real tool path. FEAT_EXAMPLE_AGENT opts in
// to two provider turns. Each gets a receipt and sees no other ballot.
const agent = process.env.FEAT_EXAMPLE_AGENT;
const team = await group({ maxMembers: 2, maxConcurrent: 2, maxCalls: 1, timeoutMs: 120000 });
const votes = new Map();
team.tool("assess", {
  description: "File one private assessment with a concrete input.",
  schema: { verdict: ["pass", "hold"], input: "integer", reason: "string" },
  run({ actor }, vote) {
    votes.set(actor, vote);
    return { recorded: true };
  },
});

const brief = `For every integer input timeout(ms) must return at least 1 and at most 500.
function timeout(ms) { return Math.min(500, ms || 100); }
Use only assess. After submitting, finish.`;
const actors = ["boundary", "counterexample"];
await Promise.all(actors.map((actor, i) => {
  const invitation = { actor, tools: ["assess"] };
  if (agent) return team.start({ ...invitation, agent, prompt: brief + (i ? " Try to disprove the claim." : " Trace the bounds.") });
  return team.withTools(invitation, ({ call }) => call("assess", i
    ? { verdict: "hold", input: -1, reason: "Negative integers are truthy." }
    : { verdict: "hold", input: -2, reason: "Only the upper bound is clamped." }));
}));
const turns = await team.wait();
if (votes.size !== actors.length || turns.some(t => t.state !== "completed")) throw Error("incomplete assessment");

// Verify the claim independently. A majority cannot overrule a counterexample.
const timeout = ms => Math.min(500, ms || 100);
const failures = [...votes.values()].filter(v => timeout(v.input) < 1 || timeout(v.input) > 500);
return {
  participants: votes.size,
  unanimous: new Set([...votes.values()].map(v => v.verdict)).size === 1,
  confirmedFailures: failures.length,
  decision: failures.length ? "hold" : "needs more evidence",
};
