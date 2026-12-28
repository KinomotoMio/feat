// A socket is a lease. Closing it (including process death) ends this
// activity. There is no event journal, no prompt data and no dependency on
// the optional audio binary. A missing or broken listener must never block work.
import fs from "node:fs";
import { dial, file, readSettings, write } from "./channel.mjs";

export function observe(identity) {
  let socket, ended = false, retry, flush;
  const info = { startedAt: Date.now(), calls: 0, pending: 0, retry: 0 };

  function offer() {
    if (ended) return;
    try {
      const service = fs.existsSync(file) && readSettings().service;
      if (service) {
        const meta = typeof identity === "function" ? identity() : identity;
        const peer = dial(service, "activity").unref();
        socket = peer;
        peer.on("error", () => peer.destroy());
        peer.on("close", () => {
          socket = null;
          if (!ended) retry = setTimeout(offer, 2000).unref();
        });
        write(peer, { ...info, ...meta });
        return;
      }
    } catch { /* An optional observer cannot fail a turn. */ }
    retry = setTimeout(offer, 2000).unref();
  }
  offer();

  return {
    update(fields) {
      if (ended) return;
      Object.assign(info, fields);
      if (socket && !flush) {
        // Bound status traffic even when a group completes hundreds of calls
        // in one tick. The cumulative counts survive a reconnect.
        flush = setTimeout(() => {
          flush = null;
          if (socket && !ended) write(socket, info);
        }, 50).unref();
      }
    },
    close() {
      ended = true;
      clearTimeout(retry);
      clearTimeout(flush);
      socket?.end();
    },
  };
}
