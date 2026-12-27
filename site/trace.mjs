// Shared by the CLI exporter and the offline file picker. Journal content is
// untrusted data, including actor names and topics. Never treat it as markup.
export const replayLimits = { posts: 512, actors: 32, bytes: 8 * 1024 * 1024 };

export function validateTrace(events) {
  const encoder = new TextEncoder();
  const size = s => encoder.encode(s).length;
  const name = s => typeof s === "string" && s && s.trim() === s && !/\p{Cc}/u.test(s) && size(s) <= 128;
  const natural = n => Number.isSafeInteger(n) && n >= 0;
  const numbers = new Set(), actors = new Set();
  if (!Array.isArray(events) || !events.length) throw Error("No journal posts");
  if (events.length > replayLimits.posts) throw Error("Replay supports up to 512 posts. Use --after to select a shorter excerpt.");
  let prev = 0, bytes = 1;
  for (const e of events) {
    if (!e || !natural(e.seq) || e.seq <= prev || !natural(e.at) || !natural(e.epoch) || !e.epoch
        || !name(e.actor) || !name(e.topic) || (e.id !== undefined && !name(e.id))
        || (e.expect !== undefined && (!natural(e.expect) || e.expect >= e.seq))
        || e.body === undefined || size(JSON.stringify(e.body)) > 16 * 1024) throw Error("Invalid journal post after #" + prev);
    if (!Array.isArray(e.refs) || e.refs.length > 32 || new Set(e.refs).size !== e.refs.length
        || e.refs.some(n => !natural(n) || !n || (n >= events[0].seq && !numbers.has(n)))) {
      throw Error("Invalid references at #" + e.seq);
    }
    bytes += size(JSON.stringify(e)) + 1;
    if (bytes > replayLimits.bytes) throw Error("Replay exceeds 8 MiB. Select a shorter excerpt.");
    actors.add(e.actor);
    if (actors.size > replayLimits.actors) throw Error("Replay supports up to 32 speakers");
    numbers.add(e.seq);
    prev = e.seq;
  }
  return events;
}

export function parseTrace(text) {
  let input;
  try { input = JSON.parse(text); }
  catch {
    const events = [];
    for (const line of text.matchAll(/[^\r\n]+/g)) {
      if (!line[0].trim()) continue;
      events.push(JSON.parse(line[0]));
      if (events.length > replayLimits.posts) break;
    }
    input = events;
  }
  return validateTrace(Array.isArray(input) ? input : input?.events ?? [input]);
}
