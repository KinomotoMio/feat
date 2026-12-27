// Hosts one turn of a Claude Code session; see runner.mjs.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { commandFor } from "./config.mjs";
import { hostTurn } from "./runner.mjs";
import { claudeArgs, claudeServer } from "./mount.mjs";

hostTurn(({ spec, content, record, exit, mount }) => {
  const args = mount ? [...spec.args, ...claudeArgs(mount)] : spec.args;
  const child = spawn(...commandFor("claude", args), { cwd: spec.cwd, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
  child.stdin.on("error", () => {});

  // Messages Claude has not picked up yet. A steer that arrives as the turn ends starts another
  // one, so the runner stays until every message has been echoed back.
  const pending = new Set();
  let finishing = false;
  let stopping = false;
  let grace;
  let setup;
  let setupError;

  const send = (message) => child.stdin.write(JSON.stringify(message) + "\n");
  const control = request => {
    setup = randomUUID();
    send({ type: "control_request", request_id: setup, request });
  };
  function say(blocks) {
    const uuid = randomUUID();
    pending.add(uuid);
    send({ type: "user", uuid, message: { role: "user", content: blocks }, parent_tool_use_id: null });
  }
  function finish() {
    if (finishing) return;
    finishing = true;
    child.stdin.end();
    setTimeout(() => child.kill("SIGTERM"), 15000).unref();
  }

  createInterface({ input: child.stdout }).on("line", (line) => {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    // Only the child MCP server needs the credential. Register it over
    // stdin, before any prompt, so Bash never inherits it in Claude's env.
    if (setup && event.type === "control_response" && event.response?.request_id === setup) {
      const { response, subtype } = event.response;
      if (subtype !== "success" || !response) {
        setupError = "Claude Code could not register the invited tools";
        finish();
      } else if (setup === initializing) {
        control({ subtype: "mcp_set_servers", servers: claudeServer(mount) });
      } else if (!Array.isArray(response.added) || !response.added.includes(mount.name)) {
        setupError = "Claude Code did not confirm the invited tools";
        finish();
      } else {
        setup = undefined;
        if (!stopping) say(content);
      }
      return;
    }
    if (event.type === "user" && event.isReplay) pending.delete(event.uuid);
    if (event.type === "system" && event.subtype === "api_retry") {
      // Keep the timing and error class, never the response body or account details.
      const { attempt, max_retries, retry_delay_ms, error_status, error, written_at } = event;
      record({
        type: "system", subtype: "api_retry", attempt, max_retries, retry_delay_ms, error_status,
        error: typeof error === "string" && /^[a-z0-9_]+$/.test(error) ? error : null,
        written_at: written_at ?? new Date().toISOString(),
      });
      return;
    }
    if (["user", "assistant", "result"].includes(event.type) || (event.type === "system" && event.subtype === "init")) record(event);
    clearTimeout(grace);
    if (event.type !== "result") return;
    if (!pending.size || stopping) finish();
    else grace = setTimeout(finish, 10000);
  });
  child.on("error", (err) => exit(null, err.code === "ENOENT" ? "the claude command was not found" : err.message));
  child.on("close", (code) => exit(code, setupError || stderr));

  if (mount) control({ subtype: "initialize", hooks: {}, sdkMcpServers: [] });
  else say(content);
  const initializing = setup;
  return {
    steer(text) {
      if (finishing || setup) return false;
      say([{ type: "text", text }]);
      return true;
    },
    stop() {
      if (finishing) return false;
      stopping = true;
      send({ type: "control_request", request_id: randomUUID(), request: { subtype: "interrupt" } });
      setTimeout(finish, 10000).unref();
      return true;
    },
    kill: () => child.kill("SIGTERM"),
  };
});
