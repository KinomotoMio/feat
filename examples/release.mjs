// feat run examples/release.mjs, or try the manual branch in feat repl.
const { openRelease } = await import("./snippets/release.mjs");
const decisions = [];
for (const a of ["PASS", "HOLD"]) {
  for (const b of ["PASS", "HOLD"]) {
    const { team, done } = await openRelease(group, a, b);
    const result = await done;
    const { events } = await team.events();
    const arbitrations = events.filter(e => e.kind === "call" && e.tool === "dispute").length;
    decisions.push({ checks: [a, b], ...result, arbitrations });
  }
}
return decisions;
