import { parseMaybe } from "./store.mjs";

/** Steps in the shape Codex threads use. */
export function steps(events, cache = {}) {
  const out = cache.out ??= [];
  const calls = cache.calls ??= new Map();
  let open = cache.open; // the message that further chunks belong to
  const chunk = (kind, text, id) => {
    if (open?.kind === kind && id === cache.messageId) open.text += text;
    else out.push(open = { kind, text });
    cache.messageId = id;
  };
  for (let i = cache.count ?? 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === "input") { open = null; out.push({ kind: "input", text: e.text }); continue; }
    if (e.type === "refused" && e.toolCallId) {
      open = null;
      const step = calls.get(e.toolCallId);
      if (step) step.status = "denied";
      else out.push({ kind: "tool", tool: e.title, status: "denied" });
      continue;
    }
    const u = e.type === "update" ? e.update : null;
    if (u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") chunk("message", u.content.text, u.messageId);
    else if (u?.sessionUpdate === "user_message_chunk" && u.content?.type === "text") chunk("input", u.content.text);
    else if (u?.sessionUpdate === "plan" && Array.isArray(u.entries)) {
      open = null;
      const text = u.entries.filter(entry => typeof entry?.content === "string")
        .map(entry => `[${entry.status}] ${entry.content}`).join("\n");
      if (text) out.push({ kind: "plan", text });
    } else if (/^tool_call/.test(u?.sessionUpdate ?? "")) {
      open = null;
      let step = calls.get(u.toolCallId);
      if (!step) {
        const input = u.rawInput ?? u.args;
        step = u.name === "call_mcp_tool" ? { kind: "tool", tool: input?.ToolName ? `${input.ServerName}.${input.ToolName}` : u.title ?? u.name }
          : u.kind === "execute" ? { kind: "command", command: u.rawInput?.CommandLine ?? u.title ?? "", exitCode: null }
          : u.kind === "edit" ? { kind: "files", paths: [] } : { kind: "tool", tool: u.name ?? u.title };
        calls.set(u.toolCallId, step);
        out.push(step);
      }
      if (step.kind === "files" && u.locations?.length) step.paths = u.locations.map((l) => l.path);
      if (step.kind === "command") step.exitCode = u.rawOutput?.exit_code ?? step.exitCode;
      if (step.status !== "denied" && (u.status || !step.status || step.exitCode))
        step.status = u.status === "failed" || step.exitCode ? "failed" : u.status === "completed" ? "completed" : "inProgress";
    }
  }
  cache.open = open;
  cache.count = events.length;
  return out;
}

const unfenced = (text) => parseMaybe(/^\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text ?? "")?.[1] ?? text) ?? undefined;

export function summarize(turn, label = "Antigravity") {
  const list = steps(turn.events);
  const own = turn.events.filter((e) => e.type === "feat");
  const began = own.find((e) => e.pid)?.at;
  const exit = own.find((e) => "exit" in e);
  const result = turn.events.findLast((e) => e.type === "result");
  const refused = turn.events.filter((e) => e.type === "refused").map((e) => e.title);
  const text = list.findLast((s) => s.kind === "message")?.text.trim() || null;
  // agy ends the turn quietly after a refusal, which must not pass for finished work.
  const cutShort = refused.length > 0 && list.at(-1)?.kind !== "message";
  const state = turn.running ? "running" : exit?.stopped || result?.stopReason === "cancelled" ? "interrupted"
    : result?.stopReason === "end_turn" && !cutShort ? "completed" : "failed";
  return {
    turnId: String(turn.n),
    state,
    text,
    structured: unfenced(text),
    error: state !== "failed" ? null : result?.error
      ?? (cutShort ? `${label} stopped because this needed approval, which nobody can give in an unattended thread: ${refused.join("; ")}` : null)
      ?? (result?.stopReason ? `${label} stopped: ${result.stopReason}` : exit?.stderr || `${label} ended without a result`),
    filesChanged: [...new Set(list.filter((s) => s.kind === "files" && s.status === "completed").flatMap((s) => s.paths))],
    commands: list.filter((s) => s.kind === "command").map(({ command, exitCode, status }) => ({ command, exitCode, status })),
    images: (turn.pictures ?? []).map(({ path, status }) => ({ path, status })),
    durationMs: exit?.at && began ? exit.at - began : null,
  };
}
