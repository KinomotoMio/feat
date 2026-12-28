// Delegated threads: start them, look at them, steer them, collect results.
// The Codex side is here; claude.mjs and agy.mjs give the other agents' sessions the same handle.

import fs from "node:fs";
import path from "node:path";
import * as agy from "./agy.mjs";
import * as claude from "./claude.mjs";
import * as acp from "./provider.mjs";
import { chooseMode, configuredProviders } from "./config.mjs";
import { MOUNT, codexConfig } from "./mount.mjs";
import { guardCodex, lifetime } from "./lifetime.mjs";
import { EventSource } from "./events.mjs";
import { connection } from "./connection.mjs";
import { observe } from "./music/activity.mjs";
import { discardTurns } from "./turns.mjs";
import { brief, findEntry, git, gitStatus, makeWorktree, parseMaybe, readIndex, requireDirectory, untracked, updateIndex } from "./store.mjs";

// Features that make Codex wait for an answer from whoever is watching. A delegated
// thread usually has nobody watching, so it would wait forever.
const THREAD_CONFIG = { "features.default_mode_request_user_input": false };

function userInput(text, images = []) {
  return [
    ...images.map((p) => ({ type: "localImage", path: path.resolve(p) })),
    { type: "text", text, text_elements: [] },
  ];
}

const READ_ONLY = { sandbox: "read-only", approvalPolicy: "never" };
const CODEX_MODES = {
  "read-only": READ_ONLY,
  "workspace-write": { sandbox: "workspace-write", approvalPolicy: "never" },
  "approve-for-me": { sandbox: "workspace-write", approvalPolicy: "on-request", approvalsReviewer: "auto_review" },
  "danger-full-access": { sandbox: "danger-full-access", approvalPolicy: "never" },
};

/**
 * The mode a thread ended up in, and the settings every turn of it repeats, so that a thread which
 * Codex reloads later does not pick up other defaults. `effective` is what Codex reported on start.
 */
function codexLimits(effective, { sandbox, network = false, addDirs = [] }) {
  let { approvalPolicy, approvalsReviewer } = effective;
  let policy = effective.sandbox;
  const reviewed = () => approvalPolicy !== "never" && approvalsReviewer !== "user";
  if (sandbox === "read") policy = { type: "readOnly", networkAccess: network };
  else if (approvalPolicy !== "never" && !reviewed()) {
    // The user's own setting would wait for them; let Codex review those requests instead.
    ({ approvalPolicy, approvalsReviewer } = CODEX_MODES["approve-for-me"]);
    if (policy.type !== "workspaceWrite") policy = { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  }
  if (policy.type === "workspaceWrite") policy = { ...policy, networkAccess: policy.networkAccess || network, writableRoots: [...new Set([...(policy.writableRoots ?? []), ...addDirs.map((d) => path.resolve(d))])] };
  const mode = { readOnly: "read-only", dangerFullAccess: "danger-full-access", workspaceWrite: reviewed() ? "approve-for-me" : "workspace-write" }[policy.type] ?? policy.type;
  return { mode, limits: { approvalPolicy, approvalsReviewer, sandboxPolicy: policy } };
}

async function sessionDir(id) {
  const { thread } = await (await connection()).request("thread/read", { threadId: id });
  if (!fs.existsSync(thread.cwd)) throw new Error(`the session's directory ${thread.cwd} no longer exists; pass the directory to work in`);
  return thread.cwd;
}

/** Codex copies only sessions that are not archived; say how to bring one back. */
const request = (conn, method, params) => conn.request(method, params).catch((err) => {
  throw /is archived/.test(err.message) ? new Error(`session ${params.threadId} is archived; feat encore codex:${params.threadId} brings it back`) : err;
});

/** Start a new delegated thread and its first turn. Returns as soon as the agent accepts it. */
export async function start(opts) {
  const { name, prompt, model, effort, schema } = opts;
  if (!name || !/^[\w.-]+$/.test(name)) throw new Error("a name of letters, digits, '.', '-' or '_' is required");
  if (!prompt) throw new Error("a prompt is required");
  const source = opts.from ? resolveSession(opts.from) : null;
  let agent = opts.agent ?? source?.agent ?? "codex";
  if (agent !== "codex" && !Object.hasOwn(HOSTED, agent)) {
    if (!Object.hasOwn(configuredProviders(), agent))
      throw new Error(`agent must be codex, claude, agy or a configured ACP provider. Unknown name ${JSON.stringify(agent)}. See feat acp list`);
    if (opts.provider) throw new Error("use the configured agent name alone, or --agent acp --provider NAME");
    opts = { ...opts, agent: "acp", provider: agent };
    agent = "acp";
  }
  if (opts.provider && agent !== "acp") throw new Error("--provider on start requires --agent acp");
  if (source && source.agent !== agent) throw new Error(`a ${source.agent} session cannot be continued by ${agent}; ask it with feat ask and put the answer in the prompt`);
  const from = source?.id;
  const policy = agent === "acp" ? acp.validate(opts) : { mode: chooseMode(agent, opts) };
  const { mode } = policy;
  const baseDir = path.resolve(opts.cwd ?? (from ? await (HOSTED[agent]?.sessionDir ?? sessionDir)(from) : "."));
  requireDirectory(baseDir, "Pass an existing directory with -C. Nothing was started.");
  const entry = { name, agent, id: `pending:${name}`, cwd: baseDir, ...(from && { from }), startup: "starting", createdAt: new Date().toISOString() };
  const save = () => updateIndex(entries => entries.map(e => e.name === name ? { ...entry } : e));
  updateIndex(entries => {
    if (entries.some(e => e.name === name)) throw new Error(`a thread named ${name} already exists; choose another name or feat forget ${name}`);
    return [...entries, entry];
  });
  try {

    let cwd = baseDir;
    let worktree = null;
    if (opts.worktree) {
      worktree = makeWorktree(cwd, name, agent);
      cwd = worktree.dir;
    }

    entry.cwd = cwd;
    if (worktree) entry.worktree = { branch: worktree.branch, repo: worktree.repo };
    try { entry.baseCommit = git(cwd, "rev-parse", "HEAD"); } catch {}
    save();
    if (HOSTED[agent]) await HOSTED[agent].startSession(entry, { ...opts, ...policy }, save);
    else await startCodex();

    delete entry.startup;
    save();
    const t = handle(entry);
    const notes = [worktree?.note, entry.note].filter(Boolean);
    if (notes.length) t.note = notes.join("; ");
    return t;
  } catch (err) {
    entry.startup = "failed-or-unknown";
    entry.startupError = err.message;
    try { save(); } catch (saveError) { err.message += `; recording failure: ${saveError.message}`; }
    throw new Error(`${err.message}; task ${name} retained at ${entry.cwd} (id ${entry.id}). Inspect with feat show before retrying; the request may have been accepted.`);
  }

  async function startCodex() {
    const { cwd } = entry;
    const conn = await connection();
    // A fork carries the source session's whole conversation and leaves the source as it was.
    const started = await request(conn, from ? "thread/fork" : "thread/start", {
      ...(from && { threadId: from, excludeTurns: true }),
      cwd,
      model: model ?? null,
      ...(opts.sandbox === "read" ? READ_ONLY : CODEX_MODES[mode]),
      config: opts[MOUNT] ? { ...THREAD_CONFIG, ...await codexConfig(opts[MOUNT]) } : THREAD_CONFIG,
    });
    const id = started.thread.id;
    Object.assign(entry, { id, model: started.model });
    save(); // before anything else can fail, so the thread stays reachable
    if (!started.sandbox) throw new Error("Codex did not report the sandbox this thread runs in; update Codex");
    Object.assign(entry, codexLimits(started, opts));
    save();
    await conn.request("thread/name/set", { threadId: id, name: `feat. ${name}` }).catch(() => {});

    lifetime()?.signal.throwIfAborted();
    const startedTurn = await conn.request("turn/start", {
      threadId: id,
      input: userInput(prompt, opts.images),
      ...entry.limits,
      effort: effort ?? null,
      outputSchema: schema ?? null,
    });
    guardCodex(id, startedTurn?.turn?.id);
    if (startedTurn?.turn?.id && conn.daemon) entry.daemon = { ...conn.daemon, turnId: startedTurn.turn.id };
  }
}

// Agents whose turns feat hosts itself.
const HOSTED = { claude: { ...claude, Thread: claude.ClaudeThread }, agy: { ...agy, Thread: agy.AgyThread }, acp: { ...acp, Thread: acp.ProviderThread } };
const handle = (entry) => new (HOSTED[entry.agent]?.Thread ?? Thread)(entry);

/** The agent a new thread would run on when it continues from `ref`. */
export const agentOf = (ref) => (ref ? resolveSession(ref).agent : "codex");

/** A handle on a thread feat started, by name or id, or a read-only one on any other session. */
export function thread(ref) {
  const id = SESSION.exec(ref ?? "")?.[2];
  const entry = findEntry(id ?? ref);
  if (entry) return handle(entry);
  if (!id) throw new Error(`no thread named ${ref}; \`feat ls\` lists them`);
  return handle({ ...resolveSession(ref), name: id, cwd: null, foreign: true });
}

const SESSION = /^(codex:(?:\/\/threads\/)?|[\w-]+:)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

/**
 * Which agent's session a reference means: codex://threads/<id>, codex:<id>, claude:<id>, agy:<id>,
 * the ids obelisk prints (config-<hash>:<id> is Claude Code), a bare id, or a feat thread's name.
 */
function resolveSession(ref) {
  const [, prefix, id] = SESSION.exec(ref ?? "") ?? [];
  if (prefix?.startsWith("codex:")) return { agent: "codex", id };
  if (/^(claude|config-[0-9a-f]+):$/.test(prefix ?? "")) return { agent: "claude", id };
  if (/^(agy|antigravity):$/.test(prefix ?? "")) return { agent: "agy", id };
  if (prefix || (!id && /^[\w-]+:/.test(ref ?? ""))) throw new Error(`feat works with Codex, Claude Code and Antigravity sessions, not ${ref}`);
  const entry = ref && findEntry(id ?? ref);
  if (entry?.id.startsWith("pending:")) throw new Error(`task ${entry.name} has no confirmed session`);
  if (entry) return { agent: entry.agent ?? "codex", id: entry.id };
  if (id) return { agent: claude.findSession(id) ? "claude" : agy.hasAgySession(id) ? "agy" : "codex", id };
  throw new Error(`no session ${ref ?? ""}; pass its id, a codex://threads/ link, or the name of a thread feat started`);
}

const ASK_PREFACE = `Another agent is asking about this conversation. You are a temporary, read-only copy of it; nothing here reaches the original session.
Answer from what was said and done above. Read files only if the answer depends on what they contain now. Do not continue the earlier work.
Separate what was decided or verified from what was only proposed. If the conversation does not contain the answer, say so. Answer in the language of the question.

Question:
`;

/**
 * Ask any session a question without touching it: the question goes to a read-only fork that
 * is neither stored nor listed. Works while the session is running.
 */
export async function ask(ref, question, { model, effort, schema, images, timeoutMs = 600000 } = {}) {
  if (!question?.trim()) throw new Error("a question is required");
  const { agent, id: sourceId } = resolveSession(ref);
  if (agent === "acp") throw new Error("generic ACP has no portable read-only fork for ask");
  if (HOSTED[agent]) return HOSTED[agent].askSession(sourceId, ASK_PREFACE + question, { model, effort, schema, images, timeoutMs });
  const conn = await connection();
  let fork;
  try {
    fork = await request(conn, "thread/fork", {
      threadId: sourceId,
      ephemeral: true,
      excludeTurns: true,
      approvalPolicy: "never",
      sandbox: "read-only",
      model: model ?? null,
      config: THREAD_CONFIG,
    });
  } catch (err) {
    if (/no rollout found/.test(err.message)) err.message += "; it is not among the Claude Code or Antigravity sessions feat can see either. A session its agent has deleted cannot be asked or continued, even if a history search still has its text";
    throw err;
  }
  const forkId = fork.thread.id;
  const { thread: source } = await conn.request("thread/read", { threadId: sourceId });

  // Codex does not store an ephemeral thread, so its reply exists only in these events.
  const items = [];
  let settle;
  const ended = new Promise((resolve) => { settle = resolve; });
  const stop = conn.listen((method, params) => {
    if (params?.threadId !== forkId) return;
    if (method === "item/completed") items.push(params.item);
    if (method === "turn/completed") settle({ turn: params.turn });
  });
  const timer = setTimeout(() => settle({ failure: "timeout" }), timeoutMs);
  const pulse = setInterval(() => { if (!conn.alive) settle({ failure: "closed" }); }, 1000);
  const observer = observe({ kind: "agent", agent: "codex", name: "ask" });
  try {
    const started = await conn.request("turn/start", {
      threadId: forkId,
      input: userInput(ASK_PREFACE + question, images),
      sandboxPolicy: { type: "readOnly", networkAccess: false },
      effort: effort ?? null,
      outputSchema: schema ?? null,
    });
    const { turn, failure } = await ended;
    if (failure === "closed") throw new Error("connection to Codex closed before it answered; the original session is unaffected");
    if (failure === "timeout") {
      await conn.request("turn/interrupt", { threadId: forkId, turnId: started.turn.id }).catch(() => {});
      throw new Error(`no answer within ${Math.round(timeoutMs / 1000)}s; the original session is unaffected`);
    }
    const { state, text, error, commands, durationMs } = summarizeTurn({ ...turn, items });
    return {
      from: { agent: "codex", id: sourceId, title: source.name ?? null, cwd: source.cwd, updatedAt: new Date(source.updatedAt * 1000).toISOString() },
      state, text, parsed: parseMaybe(text), error, commands, durationMs,
    };
  } finally {
    clearTimeout(timer);
    observer.close();
    clearInterval(pulse);
    stop();
    if (conn.alive) await conn.request("thread/unsubscribe", { threadId: forkId }).catch(() => {});
  }
}

/** Every thread feat started, newest first, with its current state. */
export async function list({ archived = false, agent, limit } = {}) {
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error("list limit must be a positive integer");
  const entries = readIndex().reverse().filter(e => {
    const kind = e.agent ?? "codex";
    if (archived === true && kind !== "codex") return false;
    return !agent || agent === kind || (kind === "acp" && agent === e.provider);
  });
  const rows = [];
  const count = limit ?? entries.length;
  // Archive status lives in Codex. Fill gaps from older entries only if
  // some of the first batch were hidden. Keep the original newest-first order.
  for (let i = 0; i < entries.length && rows.length < count;) {
    const batch = entries.slice(i, i + (count - rows.length));
    i += batch.length;
    const loaded = await Promise.all(batch.map(e => handle(e).status().catch(err => ({
      ...brief(e), state: `unreadable: ${err.message}`,
    }))));
    for (const row of loaded) if (archived === "all" || Boolean(row.archived) === archived) rows.push(row);
  }
  return rows;
}

// Codex moves the file of an archived session; it reports nothing else about it.
const isArchived = (t) => /[\\/]archived_sessions[\\/]/.test(t.path ?? "");
const NO_ARCHIVE = {
  acp: "Generic ACP has no portable archive operation",
  claude: "Claude Code has no archive for command-line sessions",
  agy: "Antigravity archives only from its own screen: run agy agentview, select the conversation and press F3",
};

export const fade = (ref) => archive(ref);
export const encore = (ref) => archive(ref, { restore: true });

/** Put a session into its agent's own archive, or take it out again. feat keeps no archive itself. */
async function archive(ref, { restore = false } = {}) {
  const { agent, id } = resolveSession(ref);
  if (agent !== "codex") throw new Error(`${NO_ARCHIVE[agent]}. Nothing was changed`);
  const conn = await connection();
  const { thread: t } = await conn.request("thread/read", { threadId: id, includeTurns: true });
  const what = { ...brief(findEntry(id) ?? { name: id, id, cwd: t.cwd, foreign: true, title: t.name }), archived: !restore };
  if (isArchived(t) === !restore) return { ...what, changed: false };
  if (!restore && t.turns.at(-1)?.status === "inProgress") throw new Error(`${what.name} is still running; stop it or wait before archiving it`);
  try { await conn.request(restore ? "thread/unarchive" : "thread/archive", { threadId: id }); }
  catch (err) { throw /active writer/.test(err.message) ? new Error(`${what.name} is open in another app, such as the Codex app; close it there or archive it there`) : err; }
  return { ...what, changed: true };
}

export function forget(ref) {
  const entry = findEntry(ref);
  if (!entry) throw new Error(`no thread named ${ref}`);
  if (entry.startup === "starting") throw new Error("cannot forget a task while start is in progress");
  if (HOSTED[entry.agent] && (entry.run || !entry.id.startsWith("pending:"))) discardTurns(entry);
  updateIndex(entries => entries.filter((e) => e.id !== entry.id));
  return brief(entry);
}

function summarizeTurn(turn) {
  const items = turn?.items ?? [];
  const messages = items.filter((i) => i.type === "agentMessage" && i.text);
  const files = new Set();
  for (const i of items) if (i.type === "fileChange") for (const c of i.changes) files.add(c.path);
  return {
    turnId: turn?.id ?? null,
    state: turn?.status ?? "none",
    text: messages.at(-1)?.text ?? null,
    error: turn?.error?.message ?? null,
    filesChanged: [...files],
    commands: items
      .filter((i) => i.type === "commandExecution")
      .map((i) => ({ command: i.command, exitCode: i.exitCode ?? null, status: i.status })),
    // Codex saves generated images under ~/.codex/generated_images/<thread>/; `result` holds
    // the image data itself and is left out.
    images: items
      .filter((i) => i.type === "imageGeneration")
      .map((i) => ({ path: i.savedPath ?? null, status: i.status, revisedPrompt: i.revisedPrompt, failure: i.failure ?? null })),
    durationMs: turn?.durationMs ?? null,
  };
}

function step(item) {
  switch (item.type) {
    case "agentMessage": return item.text ? { kind: "message", text: item.text } : null;
    case "plan": return item.text ? { kind: "plan", text: item.text } : null;
    case "webSearch": return { kind: "tool", tool: "webSearch", status: item.status };
    case "dynamicToolCall": return { kind: "tool", tool: item.tool, status: item.status };
    case "collabAgentToolCall": return { kind: "tool", tool: item.tool, status: item.status };
    case "commandExecution": return { kind: "command", command: item.command, exitCode: item.exitCode ?? null, status: item.status };
    case "fileChange": return { kind: "files", paths: item.changes.map((c) => c.path), status: item.status };
    case "mcpToolCall": return { kind: "tool", tool: `${item.server}.${item.tool}`, status: item.status };
    case "imageGeneration": return { kind: "image", path: item.savedPath ?? null, status: item.status };
    case "userMessage": return { kind: "input", text: item.content.map((c) => c.text ?? `[${c.path ?? c.type}]`).join(" ") };
    default: return null;
  }
}

// Codex persists concurrent tool calls in completion order. Use their
// native identity to match a live notification to the eventual result.
function eventStep(item) {
  const s = step(item);
  if (s && item.id && ["command", "files", "tool", "image"].includes(s.kind)) s.index = item.id;
  return s;
}

function interruption(entry, turn, current) {
  const before = entry.daemon;
  if (turn?.status !== "interrupted" || !before || before.turnId !== turn.id || !current) return {};
  const changed = ["version", "pid", "processStartTime"].some(k => before[k] != null && current[k] != null && before[k] !== current[k]);
  if (!changed) return {};
  const describe = d => `v${d.version ?? "?"} PID ${d.pid ?? "?"} (started ${d.processStartTime ?? "unknown"})`;
  return { diagnostic: `Codex daemon changed since turn start: ${describe(before)} → ${describe(current)}. A restart may have interrupted this turn. Check the work before retrying.` };
}

export class Thread extends EventSource {
  constructor(entry) {
    super();
    this.entry = entry;
    this.name = entry.name;
    this.id = entry.id;
    this.cwd = entry.cwd;
  }

  async #read() {
    if (this.id.startsWith("pending:")) throw new Error(`task ${this.name} has no confirmed Codex thread; inspect feat show and the saved startup record`);
    const conn = await connection();
    const { thread } = await conn.request("thread/read", { threadId: this.id, includeTurns: true });
    if (this.entry.foreign) {
      this.cwd = this.entry.cwd = thread.cwd;
      this.entry.title = thread.name ?? null;
    }
    return { ...thread, ...interruption(this.entry, thread.turns.at(-1), conn.daemon) };
  }

  // feat neither knows how such a session is being used nor should change it behind its user's back.
  #requireOwn(action) {
    if (this.entry.foreign) throw new Error(`feat did not start ${this.id}, so it cannot ${action} it; use feat ask for a question, or feat start <name> --from ${this.id} to continue from it`);
  }

  // Codex reports a turn that another process is still running as interrupted.
  #turnState(t, state) {
    return this.entry.foreign && state === "interrupted" && t.status?.type === "notLoaded" ? "interrupted, or still running in another app" : state;
  }

  // Loading the thread into the daemon also subscribes this connection to its events.
  async #load() {
    const conn = await connection();
    await conn.request("thread/resume", { threadId: this.id, excludeTurns: true });
    return conn;
  }

  async #activeTurnId() {
    const last = (await this.#read()).turns.at(-1);
    return last?.status === "inProgress" ? last.id : null;
  }

  /** Where the thread stands now: running, waiting, or how its last turn ended. */
  async status() {
    if (this.id.startsWith("pending:")) return { ...brief(this.entry), state: this.entry.startup, turns: 0, lastMessage: this.entry.startupError };
    return this.#status(await this.#read());
  }

  #status(t) {
    const last = summarizeTurn(t.turns.at(-1));
    const flags = t.status?.type === "active" ? t.status.activeFlags : [];
    return {
      ...brief(this.entry),
      state: last.state === "inProgress" ? (flags.length ? flags.join(",") : "running") : this.#turnState(t, last.state),
      ...(this.entry.startup && { startup: this.entry.startup, startupError: this.entry.startupError }),
      ...(isArchived(t) && { archived: true }),
      ...(t.diagnostic && { diagnostic: t.diagnostic }),
      turns: t.turns.length,
      lastMessage: last.text,
      filesChanged: last.filesChanged,
    };
  }

  /** The latest steps of the current or last turn. */
  async peek(n = 15) {
    if (this.id.startsWith("pending:")) return { ...(await this.status()), steps: [] };
    const t = await this.#read();
    const turn = t.turns.at(-1);
    return { ...this.#status(t), steps: (turn?.items ?? []).map(step).filter(Boolean).slice(-n) };
  }

  /** How the last turn ended; null while it is still running. */
  async result() {
    return this.#result(await this.#read());
  }

  #result(t) {
    const r = summarizeTurn(t.turns.at(-1));
    if (r.state === "inProgress") return null;
    r.state = this.#turnState(t, r.state);
    if (t.diagnostic) r.diagnostic = t.diagnostic;
    return { ...brief(this.entry), ...r, parsed: parseMaybe(r.text), gitStatus: gitStatus(this.cwd) };
  }

  pollInterval(progress) { return progress ? 2000 : 15000; }

  async snapshot(progress, cache) {
    // The daemon can restart mid-read. Never retry the underlying turn/start.
    const t = await this.#read().catch(err => {
      if (err.message !== "connection to Codex closed") throw err;
      return this.#read();
    });
    const turn = t.turns.at(-1);
    const steps = progress ? (turn?.items ?? []).map(eventStep).filter(Boolean) : [];
    const live = [];
    if (cache.started && turn?.status === "inProgress") {
      for (const item of turn.items ?? []) cache.started.delete(item.id);
      for (const notice of cache.started.values()) {
        if (notice.turnId === turn.id) live.push(notice.step);
      }
    }
    return { turnId: turn?.id ?? null, result: this.#result(t), steps, live };
  }

  async subscribe(wake, progress, cache) {
    this.#requireOwn("watch");
    const conn = await this.#load();
    cache.started = new Map();
    // Coalesce bursts of delta notifications into a single read.
    let timer;
    const stop = conn.listen((method, params) => {
      if (params?.threadId !== this.id) return;
      if (progress && method === "item/started" && params.item?.id) {
        const s = eventStep(params.item);
        if (s?.index) cache.started.set(params.item.id, { turnId: params.turnId, step: s });
      }
      if (method === "turn/completed") wake();
      else if (progress && method.startsWith("item/") && !timer) {
        timer = setTimeout(() => { timer = null; wake(); }, 150);
      }
    });
    return () => { clearTimeout(timer); stop(); };
  }

  /** Add guidance to the running turn without stopping it. */
  async steer(text) {
    this.#requireOwn("steer");
    const turnId = await this.#activeTurnId();
    if (!turnId) throw new Error(`${this.name} is not running; use send to start a new turn`);
    const conn = await this.#load();
    await conn.request("turn/steer", { threadId: this.id, input: userInput(text), expectedTurnId: turnId });
  }

  /** Stop the running turn. The thread stays and can be continued with send. */
  async interrupt() {
    this.#requireOwn("stop");
    const turnId = await this.#activeTurnId();
    if (!turnId) return false;
    const conn = await this.#load();
    await conn.request("turn/interrupt", { threadId: this.id, turnId });
    return true;
  }

  /** Start a new turn on a thread that is not running, e.g. a correction after review. */
  async send(text, { schema, effort, model, images } = {}) {
    this.#requireOwn("add turns to");
    if (await this.#activeTurnId()) throw new Error(`${this.name} is still running; steer it or wait`);
    const conn = await this.#load();
    lifetime()?.signal.throwIfAborted();
    const started = await conn.request("turn/start", {
      threadId: this.id,
      input: userInput(text, images),
      ...this.entry.limits,
      outputSchema: schema ?? null,
      effort: effort ?? null,
      model: model ?? null,
    });
    guardCodex(this.id, started?.turn?.id);
    if (started?.turn?.id && conn.daemon) {
      const daemon = { ...conn.daemon, turnId: started.turn.id };
      this.entry.daemon = daemon;
      updateIndex(entries => entries.map(e => e.id === this.id ? { ...e, daemon } : e));
    }
    return this;
  }

  /** Changes since the recorded starting commit, including subsequent commits. */
  diff({ stat = false } = {}) {
    this.#requireOwn("diff");
    return git(this.cwd, "diff", ...(stat ? ["--stat"] : []), this.entry.baseCommit ?? "HEAD", "--") +
      (stat ? "" : untracked(this.cwd));
  }
}

// filesChanged only lists Codex's patch edits; a file written by a shell command shows up here.
/** Run promises or thunks with at most `limit` at once; results keep their order. */
export async function all(tasks, { limit = 3 } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("limit must be a positive integer");
  const results = new Array(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      const t = tasks[i];
      results[i] = await (typeof t === "function" ? t() : t);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}
