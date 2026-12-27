// Hosts one generic ACP or Antigravity turn. AGY's nonstandard prompt
// takeover, permission rules and config options stay local to that adapter.

import { connectAcp } from "./acp.mjs";
import { configure } from "./acp-options.mjs";
import { decider, openSession } from "./agy.mjs";
import { commandFor, providerFor } from "./config.mjs";
import { hostTurn } from "./runner.mjs";
import { acpServer } from "./mount.mjs";

const KEEP = new Set(["agent_message_chunk", "tool_call", "tool_call_update", "plan"]);

hostTurn(({ spec, content, record, exit, mount }) => {
  let client;
  let sessionId;
  let latest = 0;
  let over = false;
  const lifecycle = new AbortController();

  async function finish(result) {
    if (over) return;
    over = true;
    record({ type: "result", ...result });
    if (!spec.provider || client.capabilities.sessionCapabilities?.close)
      await client.request("session/close", { sessionId }, 5000).catch(() => {});
    await client.close();
    exit(0);
  }
  // A prompt sent while another is running takes the turn over: agy ends the earlier one at once.
  function say(prompt) {
    const n = ++latest;
    client.request("session/prompt", { sessionId, prompt }, 0).then(
      ({ stopReason }) => { if (n === latest) finish({ stopReason }); },
      (err) => { if (n === latest) finish({ error: err.message }); },
    );
  }

  (async () => {
    const provider = spec.provider && providerFor(spec.provider, spec.providerFingerprint);
    if (spec.readOnly && !provider?.readOnly) throw new Error("the provider's read-only policy has changed");
    const command = provider ? [provider.command, provider.args] : commandFor("agy", spec.args);
    client = await connectAcp(...command, {
      cwd: spec.cwd, signal: lifecycle.signal,
      onUpdate: (update, id) => { if (sessionId && id === sessionId && KEEP.has(update.sessionUpdate)) record({ type: "update", update }); },
      decide: provider ? request => {
        if (sessionId && request.sessionId === sessionId) {
          const { title, toolCallId } = request.toolCall;
          record({ type: "refused", title: title ?? "an action", toolCallId });
        }
        return null;
      } : decider(spec.open.mode, (title) => record({ type: "refused", title }), mount),
    });
    const mcpServers = mount ? [acpServer(mount)] : [];
    let id;
    if (provider) {
      if (content.some(block => block.type === "image") && !client.capabilities.promptCapabilities?.image)
        throw new Error(`${spec.provider} did not advertise image input. Omit -i or use an image-capable provider.`);
      const resume = client.capabilities.sessionCapabilities?.resume ? "session/resume"
        : client.capabilities.loadSession ? "session/load" : null;
      if (spec.session && !resume) throw new Error("ACP provider cannot reopen this session");
      const opened = await client.request(spec.session ? resume : "session/new", {
        cwd: spec.cwd, mcpServers, ...(spec.session && { sessionId: spec.session }),
      });
      id = spec.session ?? opened.sessionId;
      if (!id || typeof id !== "string") throw new Error("ACP provider returned an invalid session id");
      await configure(client, id, opened, spec);
      record({ type: "session", id, canContinue: Boolean(resume) });
    } else {
      spec.open.params.mcpServers = mcpServers;
      id = await openSession(client, spec.open);
      record({ type: "session", id });
    }
    record({ type: "input", text: content.filter((b) => b.type === "text").map((b) => b.text).join("\n") });
    sessionId = id;
    say(content);
  })().catch((err) => { client?.kill(); exit(1, err.message); });

  return {
    steer(text) {
      if (spec.provider || over || !sessionId) return false;
      record({ type: "input", text });
      say([{ type: "text", text }]);
      return true;
    },
    stop() {
      if (over || !sessionId) return false;
      client.notify("session/cancel", { sessionId });
      setTimeout(() => finish({ stopReason: "cancelled" }), 10000).unref();
      return true;
    },
    kill: () => lifecycle.abort(),
  };
});
