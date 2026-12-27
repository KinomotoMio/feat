// A private app-server socket. No real Codex installation or model call.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const bin = fileURLToPath(new URL("../bin/feat.mjs", import.meta.url));
const core = fileURLToPath(new URL("../target/debug/feat-core", import.meta.url));

for (const scenario of ["killed", "replaced", "closed"]) {
  test(`Codex guard targets only the confirmed turn when the owner is ${scenario}`, { timeout: 8000 }, async t => {
    const home = fs.mkdtempSync("/tmp/feat-guard-");
    const dir = path.join(home, "app-server-control");
    fs.mkdirSync(dir);
    const server = http.createServer();
    const wss = new WebSocketServer({ server });
    let connections = 0;
    const interrupts = [];
    let guardDone;
    const done = new Promise(resolve => { guardDone = resolve; });
    const threadId = "test-thread", turnId = "owned-turn";
    let mounted = false;
    wss.on("connection", ws => {
      const guard = ++connections > 1;
      if (guard) ws.once("close", guardDone);
      ws.on("message", async data => {
        const { id, method, params } = JSON.parse(data);
        if (!id) return;
        let result = {};
        if (method === "thread/start") {
          const key = Object.keys(params.config).find(k => k.startsWith("mcp_servers.feat_space_"));
          const socket = net.createConnection(params.config[key].env.FEAT_SPACE_SOCKET);
          await once(socket, "data");
          mounted = true;
          result = { thread: { id: threadId }, sandbox: { type: "readOnly" }, approvalPolicy: "never" };
        }
        if (method === "turn/start") result = { turn: { id: turnId } };
        if (method === "thread/read") {
          const id = scenario === "replaced" ? "later-turn" : turnId;
          result = { thread: { id: threadId, turns: [{ id, status: "inProgress", items: [] }] } };
        }
        if (method === "turn/interrupt") interrupts.push(params);
        ws.send(JSON.stringify({ id, result }));
      });
    });
    server.listen(path.join(dir, "app-server-control.sock"));
    await once(server, "listening");
    const code = `
      const s = await space("guard");
      await s.start({actor:"first", agent:"codex", prompt:"probe"});
      console.log("ready");
      ${scenario === "killed" ? "await s.wait()" : "await s.close()"}
    `;
    const cli = spawn(process.execPath, [bin, "run", "-e", code], {
      env: { ...process.env, FEAT_CORE: core, FEAT_HOME: home, CODEX_HOME: home },
      cwd: home, stdio: ["ignore", "pipe", "inherit"],
    });
    const exit = once(cli, "exit");
    t.after(() => {
      if (cli.exitCode == null && !cli.signalCode) cli.kill("SIGKILL");
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.close();
      fs.rmSync(home, { recursive: true, force: true });
    });
    const ready = await createInterface({ input: cli.stdout })[Symbol.asyncIterator]().next();
    assert.equal(ready.value, "ready");
    if (scenario === "killed") cli.kill("SIGKILL");
    const [status] = await exit;
    if (scenario !== "killed") assert.equal(status, 0);
    await done;
    assert.ok(mounted);
    assert.equal(connections, 2);
    assert.deepEqual(interrupts, scenario === "replaced" ? [] : [{ threadId, turnId }]);
  });
}
