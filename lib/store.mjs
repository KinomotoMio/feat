// The thread index (~/.feat/threads.json) maps names to sessions, directories
// and provider options. Hosted turn logs and space journals live separately.

import fs from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const HOME = process.env.FEAT_HOME || path.join(os.homedir(), ".feat");
const INDEX = path.join(HOME, "threads.json");

export function readIndex() {
  try {
    const entries = JSON.parse(fs.readFileSync(INDEX, "utf8"));
    if (!Array.isArray(entries)) throw new Error("expected an array");
    return entries;
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw new Error(`cannot read ${INDEX}: ${err.message}`);
  }
}

const blocked = (err) => (["EPERM", "EACCES", "EROFS"].includes(err.code)
  ? new Error(`cannot write to ${HOME}. If you are an agent whose commands run in a sandbox, run feat outside it: feat has to record threads there and reach the other agents. If you cannot, tell the user so; nothing was started.`)
  : err);

// Publish an already populated directory. rename cannot replace a nonempty
// directory. A contender may remove only the unique marker it saw, so even
// two simultaneous recoveries cannot release a subsequent writer's lock.
function lockFile(file) {
  const lock = `${file}.lock`;
  const staging = fs.mkdtempSync(`${lock}.`);
  const owner = `${process.pid}-${path.basename(staging)}`;
  const deadline = Date.now() + 5000;
  try {
    fs.writeFileSync(path.join(staging, owner), "");
    for (;;) {
      try { fs.renameSync(staging, lock); break; }
      catch (err) {
        if (!["ENOTEMPTY", "EEXIST", "ENOTDIR"].includes(err.code)) throw blocked(err);
      }
      try {
        const [marker] = fs.readdirSync(lock);
        const pid = /^(\d+)-(?:threads|config|music)\.json\.lock\./.exec(marker)?.[1];
        if (pid) {
          try { process.kill(Number(pid), 0); }
          catch (err) {
            if (err.code === "ESRCH") { fs.unlinkSync(path.join(lock, marker)); continue; }
          }
        }
      } catch (err) {
        // A different contender got there first, or an older feat holds a plain file.
        if (err.code === "ENOENT") continue;
        if (err.code !== "ENOTDIR") throw err;
      }
      if (Date.now() >= deadline) throw new Error(`file locked: ${lock}; check other feat processes before removing a stale lock`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
  return () => {
    fs.unlinkSync(path.join(lock, owner));
    try { fs.rmdirSync(lock); }
    catch (err) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(err.code)) throw err; }
  };
}

// Keep the critical section synchronous and short; never hold it across RPC calls.
export function updateIndex(change) {
  writeJson(INDEX, () => change(readIndex()));
}

export function writeJson(file, change) {
  try { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.accessSync(HOME, fs.constants.W_OK); }
  catch (err) { throw blocked(err); }
  const release = lockFile(file);
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    const data = change();
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } finally { release(); }
  }
}

export function findEntry(ref) {
  const entries = readIndex();
  return entries.find((e) => e.name === ref) ?? entries.find((e) => e.id === ref || e.id.startsWith(ref));
}

// Old threads frequently point to cleaned-up worktrees or temporary folders.
// Reading their logs is still valid. Only check when starting work.
export function requireDirectory(cwd, advice) {
  try {
    if (fs.statSync(cwd).isDirectory()) return;
  } catch (err) {
    if (err.code !== "ENOENT" && err.code !== "ENOTDIR") throw err;
  }
  throw new Error(`working directory is missing or not a directory: ${cwd}. ${advice}`);
}

export function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function makeWorktree(cwd, name, agent) {
  const root = git(cwd, "rev-parse", "--show-toplevel");
  const dir = path.join(HOME, "worktrees", `${path.basename(root)}-${name}`);
  // Not feat/<name>: people name their own feature branches that way.
  const branch = `feat.${agent}/${name}`;
  git(root, "worktree", "add", "-b", branch, dir, "HEAD");
  const dirty = git(root, "status", "--porcelain");
  return { dir, branch, repo: root, note: dirty ? "uncommitted changes in the repository are not in the worktree" : null };
}

export function brief(e) {
  return { name: e.name, agent: e.agent ?? "codex", ...(e.agent === "acp" && { provider: e.provider }), id: e.id, cwd: e.cwd, ...((e.mode || e.sandbox === "read") && { mode: e.sandbox === "read" ? "read-only" : e.mode }), ...(e.foreign && { title: e.title, startedByFeat: false }), ...(e.from && { from: e.from }), ...(e.worktree && { branch: e.worktree.branch }) };
}

export function gitStatus(cwd) {
  try {
    return git(cwd, "status", "--short").split("\n").filter(Boolean);
  } catch {
    return null;
  }
}

export function untracked(cwd) {
  const files = git(cwd, "ls-files", "--others", "--exclude-standard");
  return files ? `\n# untracked\n${files}\n` : "";
}

export function parseMaybe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
