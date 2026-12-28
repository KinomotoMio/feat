// Only settle a pair of full screens. A long review, an expanded journal
// or a stacked phone layout must remain readable at any scroll position.
export function snapTarget(edges, height, from, top) {
  const next = edges.findIndex(edge => edge > top);
  if (next < 1 || next >= edges.length - 1 || from === top) return;
  const a = edges[next - 1], b = edges[next];
  if (b - a > height + 1 || edges[next + 1] - b > height + 1) return;

  // Break a near tie in the direction of travel. Never undo the first
  // few wheel ticks, but ease back onto a boundary we just overshot.
  const down = top > from;
  const ahead = down ? b : a;
  const behind = down ? a : b;
  if (Math.abs(top - ahead) <= height * .56) return ahead;
  if ((down ? from < a : from > b) && Math.abs(top - behind) < height * .16) return behind;
}

export function enableSnap(sections, reduced) {
  let start, timer, touching = false, previous = scrollY;
  function cancel() {
    clearTimeout(timer);
    start = undefined;
  }
  function settle() {
    const from = start;
    cancel();
    if (from === undefined || from === scrollY || reduced.matches || window.visualViewport?.scale > 1) return;
    const edges = sections.map(el => Math.round(el.getBoundingClientRect().top + scrollY));
    edges.push(document.documentElement.scrollHeight);
    const top = snapTarget(edges, innerHeight, from, scrollY);
    if (top !== undefined && Math.abs(top - scrollY) > 1) scrollTo({ top, behavior: "smooth" });
  }
  function defer() {
    if (start === undefined || touching) return;
    clearTimeout(timer);
    timer = setTimeout(settle, 140);
  }
  function begin() {
    if (reduced.matches) return;
    // The compositor can move the page before a passive wheel listener runs.
    start ??= previous;
    defer();
  }

  // Let the browser handle momentum, anchors, focus and nested scrollers.
  // Only user-initiated page movement can arm a single correction.
  addEventListener("wheel", e => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return cancel();
    begin();
  }, { passive: true });
  addEventListener("touchstart", e => {
    cancel();
    touching = true;
    if (e.touches.length === 1) begin();
  }, { passive: true });
  addEventListener("touchend", e => { touching = e.touches.length > 0; defer(); });
  addEventListener("touchcancel", () => { touching = false; cancel(); });
  addEventListener("keydown", e => {
    if (e.key === "PageUp" || e.key === "PageDown") begin();
    else cancel();
  });
  for (const event of ["pointerdown", "click", "hashchange", "resize", "blur"]) addEventListener(event, cancel);
  addEventListener("scroll", () => { previous = scrollY; defer(); }, { passive: true });
}
