// The menu and the Swift screenshot use the same clock and public job events.
// Advance through whole seconds, including jumps after a slow render.
export const reviewDuration = 20;
export function reviewTimeline(player, from, to, start) {
  if (to >= reviewDuration) {
    player.activity("compatibility", null);
    player.activity("rollback", null);
    return;
  }
  const job = (name, agent, offset) => player.activity(name, {
    kind: "agent", name, agent, startedAt: start + offset * 1000,
  });
  if (from < 0) job("compatibility", "codex", 0);
  if (from < 3 && to >= 3) job("rollback", "claude", 3);
  if (from < 14 && to >= 14) player.activity("compatibility", null);
  if (to >= 6 && Math.floor(to / 3) !== Math.floor(from / 3)) {
    player.activity("rollback", { calls: Math.floor(to / 3) - 1 });
  }
}
