// Turns that feat hosts itself, for agents without a daemon that takes messages from a shell.
// Each turn runs in its own detached runner (<agent>-runner.mjs), which outlives the command that
// started it and exits with the turn. In ~/.feat/<agent>/<run>/:
//   <n>.json       what to run
//   <n>.jsonl      the agent's events, plus { type: "feat" } records from the runner
//   <n>.in.jsonl   requests to the runner: { id, op: "steer" | "stop", text }

import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { lifetime } from "./lifetime.mjs";
import { EventSource } from "./events.mjs";
import { HOME, brief, git, gitStatus, parseMaybe, requireDirectory, untracked } from "./store.mjs";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function readLines(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (err) { if (err.code === "ENOENT") return []; throw err; }
  return text.split("\n").flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
}

const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
export function readImage(file) {
  const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
  if (!type) throw new Error(`cannot attach ${file}; use png, jpg, gif or webp`);
  return { type, data: fs.readFileSync(file).toString("base64") };
}

const runId = (entry) => entry.run ?? entry.id;
const runDir = (entry) => path.join(HOME, entry.agent, runId(entry));
function turnNumbers(entry) {
  try { return fs.readdirSync(runDir(entry)).map((f) => Number(/^(\d+)\.json$/.exec(f)?.[1])).filter(Boolean).sort((a, b) => a - b); }
  catch { return []; }
}

function runnerAlive(entry, pid) {
  if (!pid) return false;
  // A reused pid must not pass for the runner, so check what the process is.
  const r = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  return r.status === 0 && r.stdout.includes(runId(entry));
}

// A stream owns its own tail reader. Keep an unfinished line (including a
// split UTF-8 character) on disk until the runner has written its newline.
export function tail(file, cache) {
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  if (cache.file !== file || size < cache.offset) Object.assign(cache, { file, offset: 0, events: [], steps: {} });
  if (size === cache.offset) return cache.events;
  const data = Buffer.alloc(size - cache.offset);
  const fd = fs.openSync(file, "r");
  try {
    const bytes = fs.readSync(fd, data, 0, data.length, cache.offset);
    const end = data.subarray(0, bytes).lastIndexOf(10) + 1;
    for (const line of data.toString("utf8", 0, end).split("\n")) {
      if (line) try { cache.events.push(JSON.parse(line)); } catch { /* as in readLines */ }
    }
    cache.offset += end;
    return cache.events;
  } finally { fs.closeSync(fd); }
}

export function readTurn(entry, n = turnNumbers(entry).at(-1), cache) {
  if (!n) return null;
  const file = path.join(runDir(entry), String(n));
  const read = () => cache ? tail(`${file}.jsonl`, cache) : readLines(`${file}.jsonl`);
  let events = read();
  let running = !events.some((e) => e.type === "feat" && "exit" in e);
  const pid = events.find((e) => e.type === "feat" && e.pid)?.pid;
  const starting = !pid && Date.now() - fs.statSync(`${file}.json`).mtimeMs < 10000;
  if (running && !starting && !runnerAlive(entry, pid)) { events = read(); running = false; }
  // Old logs also have a usable timestamp without rewriting every event.
  const lastActivityAt = entry.agent === "agy"
    ? fs.statSync(`${file}.jsonl`, { throwIfNoEntry: false })?.mtime.toISOString() : undefined;
  return { n, file, events, lastActivityAt, running };
}

/** Run a turn in a detached runner. Returns once the agent has started on it. */
export async function startTurn(entry, spec, { env = process.env, label, previous = 0, mount }) {
  const owner = lifetime();
  owner?.signal.throwIfAborted();
  const dir = runDir(entry);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Claim the successor of the turn the caller observed as finished. Reading
  // the directory again here would allow a second sender to skip a live turn.
  const n = previous + 1;
  const file = path.join(dir, String(n));
  try {
    fs.writeFileSync(`${file}.json`, JSON.stringify({ ...spec, cwd: entry.cwd }), { mode: 0o600, flag: "wx" });
  } catch (err) {
    if (err.code === "EEXIST") throw new Error(`${entry.name} turn ${n} was already claimed; inspect feat show before retrying`);
    throw err;
  }
  const adapter = entry.agent === "agy" ? "acp" : entry.agent;
  const args = [fileURLToPath(new URL(`./${adapter}-runner.mjs`, import.meta.url)), dir, String(n)];
  if (mount || owner) args.push("--owned");
  let runner;
  try {
    runner = spawn(process.execPath, args, { cwd: entry.cwd, env, detached: true, stdio: mount || owner ? ["pipe", "ignore", "ignore"] : "ignore" });
    await once(runner, "spawn");
  } catch (err) {
    // No child ever ran. Drop only this claim, including the unsent message.
    // After spawn, keep the claim even on failure to avoid duplicate sends.
    fs.rmSync(`${file}.json`, { force: true });
    throw new Error(`could not launch ${label} in ${entry.cwd}: ${err.message}`, { cause: err });
  }
  if (mount || owner) {
    // Keep the input pipe open as a lifetime signal, even for detached
    // runners. An unscoped thread still outlives its launcher.
    owner?.track(runner);
    runner.stdin.on("error", () => {});
    runner.stdin.write(JSON.stringify({ mount, deadline: owner?.deadline ?? mount?.deadline }) + "\n");
    const close = () => runner.stdin.end();
    if (owner?.signal.aborted) close();
    else owner?.signal.addEventListener("abort", close, { once: true });
    runner.once("close", () => owner?.signal.removeEventListener("abort", close));
    runner.stdin.unref();
  }
  runner.unref();
  for (const deadline = Date.now() + 60000; ; await sleep(100)) {
    owner?.signal.throwIfAborted();
    const events = readLines(`${file}.jsonl`);
    if (events.some((e) => e.type !== "feat")) return events;
    const exit = events.find((e) => "exit" in e);
    if (exit) throw new Error(exit.stderr || `${label} exited with code ${exit.exit} before starting`);
    if (Date.now() > deadline) { try { process.kill(runner.pid); } catch {} throw new Error(`${label} did not start within 60s`); }
  }
}

export function discardTurns(entry) {
  if (readTurn(entry)?.running) throw new Error(`${entry.name} is still running; stop it first`);
  fs.rmSync(runDir(entry), { recursive: true, force: true });
}

/**
 * The handle on such a thread, matching the Codex one. A subclass provides `label`, `steps(events)`,
 * `summarize(turn)`, `begin(text, opts, lastTurn)` to start a turn, and for a session feat did not start,
 * `history()`: { title, cwd, list, state }.
 */
export class HostedThread extends EventSource {
  constructor(entry) {
    super();
    this.entry = entry;
    this.name = entry.name;
    this.id = entry.id;
    this.cwd = entry.cwd;
  }

  #requireOwn(action) {
    if (this.entry.foreign) throw new Error(`feat did not start ${this.id}, so it cannot ${action} it; use feat ask for a question, or feat start <name> --from ${this.entry.agent}:${this.id} to continue from it`);
  }

  #turn(cache) {
    const turn = this.id.startsWith("pending:") ? null : readTurn(this.entry, undefined, cache);
    if (turn && this.pictures) {
      turn.pictures = this.pictures(turn);
      const at = turn.pictures.at(-1)?.at;
      if (at > Date.parse(turn.lastActivityAt)) turn.lastActivityAt = new Date(at).toISOString();
    }
    return turn;
  }

  #startedTurn(cache) {
    const turn = this.#turn(cache);
    if (!turn) throw new Error(`task ${this.name} never started a ${this.label} session; inspect feat show`);
    return turn;
  }

  async #foreign() {
    const h = await this.history();
    this.cwd = this.entry.cwd = h.cwd;
    this.entry.title = h.title;
    return { ...brief(this.entry), state: h.state, turns: h.list.filter((s) => s.kind === "input").length, lastMessage: h.list.findLast((s) => s.kind === "message")?.text ?? null, filesChanged: [], steps: h.list };
  }

  async status() {
    if (this.entry.foreign) { const { steps, ...s } = await this.#foreign(); return s; }
    return this.#status(this.#turn());
  }

  #status(turn) {
    if (!turn) return { ...brief(this.entry), state: this.entry.startup ?? "none", turns: 0, lastMessage: this.entry.startupError ?? null };
    const r = this.summarize(turn);
    return {
      ...brief(this.entry), state: r.state,
      ...(this.entry.startup && { startup: this.entry.startup, startupError: this.entry.startupError }),
      ...(turn.lastActivityAt && { lastActivityAt: turn.lastActivityAt }),
      turns: turn.n, lastMessage: r.text ?? r.error, filesChanged: r.filesChanged,
    };
  }

  async peek(n = 15) {
    if (this.entry.foreign) { const s = await this.#foreign(); return { ...s, steps: s.steps.slice(-n) }; }
    const turn = this.#turn();
    return { ...this.#status(turn), steps: this.steps(turn?.events ?? []).slice(-n) };
  }

  async result() {
    if (this.entry.foreign) {
      const { state, lastMessage } = await this.status();
      if (state === "running") return null;
      return { ...brief(this.entry), state, text: lastMessage, parsed: parseMaybe(lastMessage), error: null, filesChanged: [], commands: [], images: [], durationMs: null, gitStatus: this.cwd && fs.existsSync(this.cwd) ? gitStatus(this.cwd) : null };
    }
    return this.#result(this.#startedTurn());
  }

  #result(turn) {
    if (turn.running) return null;
    const { structured, ...r } = this.summarize(turn);
    return { ...brief(this.entry), ...r, parsed: structured ?? parseMaybe(r.text), gitStatus: gitStatus(this.cwd) };
  }

  pollInterval(progress) { return progress ? 300 : 1000; }

  snapshot(progress, cache) {
    const turn = this.#startedTurn(cache);
    return {
      turnId: String(turn.n), result: this.#result(turn), lastActivityAt: turn.lastActivityAt, pictures: turn.pictures,
      steps: progress ? this.steps(turn.events, cache.steps) : [],
    };
  }

  async #request(op, text) {
    const turn = this.#turn();
    if (!turn?.running) return false;
    const id = randomUUID();
    fs.appendFileSync(`${turn.file}.in.jsonl`, JSON.stringify({ id, op, text }) + "\n", { mode: 0o600 });
    for (const deadline = Date.now() + 10000; Date.now() < deadline; await sleep(100)) {
      const now = readTurn(this.entry, turn.n);
      const ack = now.events.find((e) => e.ack === id);
      if (ack) return ack.ok;
      if (!now.running) return false;
    }
    throw new Error(`${this.name} did not acknowledge the request within 10s; inspect feat show before retrying`);
  }

  async steer(text) {
    this.#requireOwn("steer");
    if (!text?.trim()) throw new Error("guidance text is required");
    if (!(await this.#request("steer", text))) throw new Error(`${this.name} is not running; use send to start a new turn`);
  }

  async interrupt() {
    this.#requireOwn("stop");
    if (!(await this.#request("stop"))) return false;
    // The agent acknowledges at once but takes a moment to exit; a follow-up should find it stopped.
    await this.wait({ timeoutMs: 15000, pollMs: 100 });
    return true;
  }

  async send(text, opts = {}) {
    this.#requireOwn("add turns to");
    if (!text?.trim()) throw new Error("a message is required");
    const last = this.#startedTurn();
    if (last.running) throw new Error(`${this.name} is still running; steer it or wait`);
    requireDirectory(this.cwd, this.entry.agent === "acp"
      ? "Restore it before sending again, or start a new thread with -C."
      : `Restore it, or use feat start NEW --from ${this.name} -C DIR --read-only "..." to continue in a new thread.`);
    await this.begin(text, opts, last);
    return this;
  }

  diff({ stat = false } = {}) {
    this.#requireOwn("diff");
    return git(this.cwd, "diff", ...(stat ? ["--stat"] : []), this.entry.baseCommit ?? "HEAD", "--") + (stat ? "" : untracked(this.cwd));
  }
}
