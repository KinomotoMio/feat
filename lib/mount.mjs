// A mount exists for one invitation only. Never put its token into a
// thread entry, a turn spec, a prompt, command-line arguments or a trace.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { lifetime } from "./lifetime.mjs";

export const MOUNT = Symbol("feat membership");
export const TOOLS = ["space_read", "space_latest", "space_post"];

export function mount(core, token, { canPost = true } = {}) {
  return {
    name: "feat_space_" + randomBytes(6).toString("hex"),
    command: core.command, args: ["mcp", core.dir], token,
    tools: canPost ? [...TOOLS] : TOOLS.filter(t => t !== "space_post"),
  };
}

export function groupMount(core, socket, token, tools) {
  return {
    name: "feat_group_" + randomBytes(6).toString("hex"),
    command: core.command, args: ["connect", socket], token, tools,
  };
}

export function acpServer({ name, command, args, token }) {
  return { name, command, args, env: [{ name: "FEAT_SPACE_TOKEN", value: token }] };
}

// A daemon may retain its per-thread config. Hand the token to just the
// first MCP process over a private, short-lived Unix socket. Restarting
// that server later cannot recover a credential from historical config.
export async function codexConfig({ name, command, args, token, tools = TOOLS }) {
  const signal = lifetime()?.signal;
  signal?.throwIfAborted();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feat-cap-"));
  const file = path.join(dir, "s");
  let redeemed = false;
  const server = net.createServer(socket => {
    socket.on("error", () => {});
    if (redeemed) return socket.destroy();
    redeemed = true;
    socket.end(token);
    close();
  });
  const timer = setTimeout(close, 60_000).unref();
  function close() {
    clearTimeout(timer);
    signal?.removeEventListener("abort", close);
    server.close(() => fs.rmSync(dir, { recursive: true, force: true }));
  }
  try {
    server.listen(file);
    await once(server, "listening");
    server.unref();
    signal?.throwIfAborted();
    signal?.addEventListener("abort", close, { once: true });
    // Codex separates discovery from consent. A delegated turn cannot ask a
    // human, so carry the invitation's exact grant into both lists. Leave
    // every other server and the thread's sandbox/approval policy alone.
    return { [`mcp_servers.${name}`]: {
      command, args, env: { FEAT_SPACE_SOCKET: file }, enabled_tools: tools,
      tools: Object.fromEntries(tools.map(tool => [tool, { approval_mode: "approve" }])),
    } };
  } catch (error) { close(); throw error; }
}

export function claudeArgs({ name, tools = TOOLS }) {
  return ["--allowedTools", ...tools.map(tool => `mcp__${name}__${tool}`)];
}

export function claudeServer({ name, command, args, token }) {
  return { [name]: { type: "stdio", command, args, env: { FEAT_SPACE_TOKEN: token } } };
}
