// A local program can exercise exactly the same MCP catalog and call path
// as a provider. No agent process, model quota or thread history is required.
import net from "node:net";
import { createInterface } from "node:readline";

export async function withMember(path, token, run) {
  const socket = net.createConnection(path);
  const controller = new AbortController();
  const pending = new Map();
  let next = 0;
  const closed = () => {
    if (controller.signal.aborted) return;
    const error = Object.assign(new Error("group member closed"), { code: "CLOSED" });
    controller.abort(error);
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  socket.on("error", closed);
  socket.once("close", closed);
  const input = createInterface({ input: socket });
  input.on("error", closed);
  input.on("line", line => {
    const { id, result, error } = JSON.parse(line);
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (error) request.reject(Object.assign(new Error(error.message), error));
    else request.resolve(result);
  });
  const send = (method, params, id) => {
    const line = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
    if (Buffer.byteLength(line) > 256 * 1024) throw new Error("MCP request exceeds 256 KiB");
    socket.write(line);
  };
  function request(method, params) {
    controller.signal.throwIfAborted();
    if (pending.size >= 8) throw new Error("too many outstanding local calls");
    const id = ++next;
    send(method, params, id);
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  }
  async function call(name, args = {}) {
    const { structuredContent, isError } = await request("tools/call", { name, arguments: args });
    if (isError) throw Object.assign(new Error(structuredContent.message), { code: structuredContent.code });
    return structuredContent;
  }
  try {
    socket.write(JSON.stringify(token) + "\n");
    await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "feat", version: "1" } });
    send("notifications/initialized", {});
    const { tools } = await request("tools/list", {});
    return await run({ call, tools, signal: controller.signal });
  } finally {
    closed();
    socket.destroy();
  }
}
