// Two different briefs. No shared topic names or routing in the host.
const s = await space(`studio-${Date.now()}`, {
  maxMembers: 2, maxConcurrent: 2, maxPosts: 7, timeoutMs: 120_000,
});
const offers = [
  { "09:00": 3, "10:00": 1, "11:00": 4, "14:00": 2 },
  { "08:00": 1, "09:00": 2, "11:00": 4, "14:00": 4 },
];
const actors = ["alto", "bass"];
await Promise.all(offers.map((fees, i) => s.start({
  actor: actors[i], agent: "agy", model: process.env.FEAT_DEMO_MODEL ?? "gemini-4-neon-medium",
  cwd: process.env.FEAT_DEMO_CWD,
  prompt: `Two musicians need one recording slot they can both attend at minimum combined fee. You are one of them. Your complete availability and fees are ${JSON.stringify(fees)}. The other musician knows their own. Agree with them using only the three space tools. No terminal, files, external tools or delegation. Invent the coordination protocol yourselves. Each has at most 7 posts. Prefer brief JSON, use refs when building on evidence. Use timeoutMs in space_read if waiting. In your final chat answer return only {"slot":"HH:MM","total":number} when agreed.`,
})));
const results = await s.wait();
const { events } = await s.scan();
const choices = Object.keys(offers[0]).filter(slot => slot in offers[1])
  .map(slot => ({ slot, total: offers[0][slot] + offers[1][slot] }))
  .sort((a, b) => a.total - b.total);
const checks = {
  optimum: results.every(r => r.state === "completed" &&
    r.parsed?.slot === choices[0].slot && r.parsed.total === choices[0].total),
  peersOnly: events.every(e => actors.includes(e.actor)),
  reciprocal: actors.every(actor => events.some(e => e.actor === actor &&
    e.refs.some(n => events[n - 1].actor !== actor))),
};
return { space: s.name, choices, checks, passed: Object.values(checks).every(Boolean), events };
