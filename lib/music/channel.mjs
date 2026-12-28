// One private controller per FEAT_HOME. The desktop app never opens this
// endpoint itself. Its public interface is the CLI's versioned stdio stream.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { HOME } from "../store.mjs";

export const file = path.join(HOME, "music.json");
export const styles = ["lofi", "orchestra", "bebop"];
export const validVolume = n => Number.isInteger(n) && n >= 0 && n <= 100;
export const defaults = ({ style, volume } = {}) => ({
  style: styles.includes(style) ? style : "lofi", volume: validVolume(volume) ? volume : 24,
});

export function readSettings() {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    const service = value?.service;
    if (service) {
      const { pid, key, address } = service;
      const pipe = process.platform === "win32"
        ? /^\\\\\.\\pipe\\feat-music-[a-f0-9]{32}$/
        : /^\/tmp\/feat-music-[a-zA-Z0-9]{6}\/control$/;
      if (!Number.isSafeInteger(pid) || pid < 1 || typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)
          || typeof address !== "string" || !pipe.test(address))
        throw new Error("invalid controller address");
    }
    return { ...defaults(value), service };
  } catch (error) {
    if (error.code === "ENOENT") return defaults();
    throw new Error("cannot read " + file + ": " + error.message);
  }
}

export function dial({ address, key }, role) {
  const socket = net.createConnection(address);
  socket.write(JSON.stringify({ key, role }) + "\n");
  return socket;
}

// Bound incomplete frames too. A stream of valid small lines in one chunk
// is allowed, a single oversized line ends only that connection.
export function lines(stream, receive, overflow, limit = 16_384) {
  let rest = "";
  stream.setEncoding("utf8");
  stream.on("data", function accept(chunk) {
    let from = 0;
    while (from < chunk.length) {
      const end = chunk.indexOf("\n", from);
      rest += chunk.slice(from, end < 0 ? undefined : end);
      if (Buffer.byteLength(rest) > limit) {
        stream.off("data", accept);
        return overflow();
      }
      if (end < 0) return;
      const line = rest;
      rest = "";
      from = end + 1;
      let value;
      try { value = JSON.parse(line); } catch { value = null; }
      receive(value);
    }
  });
}

export function write(stream, message) {
  if (stream.destroyed || stream.writableEnded) return;
  if (stream.writableLength > 256 * 1024) return stream.destroy();
  return stream.write(JSON.stringify(message) + "\n");
}
