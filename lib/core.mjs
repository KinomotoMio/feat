// One host process per open space or group. EOF gives Rust a reliable ownership
// boundary even when the Code Mode process disappears without a finally.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { HOME } from "./store.mjs";

export function nativeBinary(program, variable) {
  if (process.env[variable]) {
    if (!path.isAbsolute(process.env[variable])) throw new Error(`${variable} must be an absolute executable path`);
    return process.env[variable];
  }
  const target = fileURLToPath(new URL("../target/", import.meta.url));
  const name = process.platform === "win32" ? program + ".exe" : program;
  const binary = ["release", "debug"].map(profile => path.join(target, profile, name)).find(file => fs.existsSync(file));
  if (!binary) throw new Error(`build ${program} with npm run build:core, or set ${variable} to the absolute binary path`);
  return binary;
}

export function spaceDir(name) {
  if (typeof name !== "string" || !/^[A-Za-z0-9_-][\w.-]{0,95}$/.test(name)) throw new Error("use a space name of 1–96 letters, digits, underscores, dots or hyphens, without a leading dot");
  return path.resolve(HOME, "spaces", name);
}

export class Host {
  #child;
  #pending = new Map();
  #closed;
  #ended;
  #id = 0;

  #kind;
  get closed() { return this.#closed; }

  constructor(kind, args, onEvent) {
    this.#kind = kind;
    this.command = nativeBinary("feat-core", "FEAT_CORE");
    const child = this.#child = spawn(this.command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-2000); });
    child.stdin.on("error", err => this.#fail(err));
    child.on("error", err => this.#fail(err));
    this.#closed = new Promise(resolve => child.once("close", (code, signal) => {
      this.#fail(new Error(stderr.trim() || `feat-core exited (${signal ?? code})`));
      resolve();
    }));
    createInterface({ input: child.stdout }).on("line", line => {
      let reply;
      try { reply = JSON.parse(line); } catch { /* fail all on malformed responses */ }
      if (onEvent && reply?.event) {
        if (!this.#ended) onEvent(reply);
        return;
      }
      const task = this.#pending.get(reply?.id);
      if (!task) return this.#fail(new Error("invalid reply from feat-core"));
      this.#pending.delete(reply.id);
      if (reply.error) task.reject(Object.assign(new Error(reply.error.message), reply.error));
      else task.resolve(reply.result);
    });
  }

  #fail(error) {
    this.#ended ??= error;
    for (const task of this.#pending.values()) task.reject(this.#ended);
    this.#pending.clear();
    if (this.#child.exitCode == null && !this.#child.killed) this.#child.kill();
  }

  notify(op, params) {
    if (this.#ended) return;
    const line = JSON.stringify({ op, params }) + "\n";
    if (Buffer.byteLength(line) > 256 * 1024) throw new Error("notification exceeds 256 KiB");
    this.#child.stdin.write(line);
  }

  async request(op, params = {}, signal) {
    signal?.throwIfAborted();
    if (this.#ended) throw this.#ended;
    const id = ++this.#id;
    const line = JSON.stringify({ id, op, params }) + "\n";
    if (Buffer.byteLength(line) > 256 * 1024) throw new Error(`${this.#kind} request exceeds 256 KiB`);
    if (this.#pending.size >= 256) throw new Error(`too many outstanding ${this.#kind} requests`);
    // Cancellation is a notification, not another request. The core
    // acknowledges the original id once even when a post wins the race.
    const cancel = () => {
      if (!this.#ended && this.#pending.has(id))
        this.#child.stdin.write(JSON.stringify({ op: "cancel", params: { requestId: id } }) + "\n");
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const result = await new Promise((resolve, reject) => {
        this.#pending.set(id, { resolve, reject });
        this.#child.stdin.write(line);
      });
      signal?.throwIfAborted();
      return result;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  async close() {
    if (!this.#ended) {
      this.#ended = Object.assign(new Error(`${this.#kind} closed`), { code: "CLOSED" });
      this.#child.stdin.end();
    }
    const timeout = setTimeout(() => this.#child.kill("SIGKILL"), 6000);
    try { await this.#closed; } finally { clearTimeout(timeout); }
  }
}

export class Core extends Host {
  constructor(name, { existing = false } = {}) {
    const dir = spaceDir(name);
    if (existing && !fs.existsSync(path.join(dir, "space.sqlite3"))) throw new Error(`no space named ${name}`);
    super("space", ["host", dir]);
    this.dir = dir;
  }
}
