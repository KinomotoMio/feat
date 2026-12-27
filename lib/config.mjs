// The user's settings for feat, in ~/.feat/config.json: one section per agent, every key optional.
//   { "codex":  { "mode": "workspace-write" },
//     "claude": { "mode": "auto", "configDirs": ["~/work-account"], "allowAccountSwitch": true },
//     "agy":    { "command": ["my-wrapper", "agy"] } }
//   mode                 what new threads may do unasked, in the agent's own words
//   command              what to run instead of the agent's usual command, with leading arguments
//   configDirs           more Claude Code configuration directories, one per account
//   allowAccountSwitch   let another signed-in Claude Code account continue a thread when its own cannot

import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { HOME, writeJson } from "./store.mjs";

export const CONFIG = path.join(HOME, "config.json");

/** Each agent's own names, without the modes that wait for a person to approve things. */
const MODES = {
  codex: ["read-only", "workspace-write", "approve-for-me", "danger-full-access"],
  claude: ["plan", "acceptEdits", "auto", "dontAsk", "bypassPermissions"],
  agy: ["plan", "accept-edits", "auto"],
};
// What `sandbox: "write"` in a script stands for: write in the directory, and nothing beyond it.
const SANDBOXED = { codex: "workspace-write", claude: "acceptEdits", agy: "accept-edits" };

function check(agent, mode, where) {
  if (!MODES[agent].includes(mode)) throw new Error(`${where}: ${JSON.stringify(mode)} is not a mode ${agent} can run unattended in; use ${MODES[agent].join(", ")}`);
  return mode;
}

const list = (value) => Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && v);
const SHARED = { mode: null, command: [list, "an array of strings, the program first"] };
const providers = value => value && typeof value === "object" && !Array.isArray(value) &&
  Object.entries(value).every(([key, spec]) => /^[\w.-]+$/.test(key) && spec && list(spec.command) &&
    Object.keys(spec).every(k => k === "command" || (k === "readOnly" && typeof spec.readOnly === "boolean")));
const KEYS = {
  codex: SHARED,
  claude: { ...SHARED, configDirs: [(v) => Array.isArray(v) && (!v.length || list(v)), "an array of paths"], allowAccountSwitch: [(v) => typeof v === "boolean", "true or false"] },
  agy: SHARED,
  acp: { providers: [providers, "a map of named { command: [program, ...args], readOnly?: boolean } providers"] },
};

/** One agent's section. The whole file is checked, so that a typo never silently does nothing. */
export function settings(agent) {
  return readConfig()[agent] ?? {};
}

function readConfig() {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(CONFIG, "utf8")); }
  catch (err) { if (err.code !== "ENOENT") throw new Error(`cannot read ${CONFIG}: ${err.message}`); }
  const object = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!object(raw)) throw new Error(`${CONFIG} must contain an object`);
  for (const [name, section] of Object.entries(raw)) {
    if (!Object.hasOwn(KEYS, name)) throw new Error(`${CONFIG}: ${JSON.stringify(name)} is not an agent; use ${Object.keys(KEYS).join(", ")}`);
    if (!object(section)) throw new Error(`${CONFIG}: ${name} must be an object`);
    for (const [key, value] of Object.entries(section)) {
      if (!Object.hasOwn(KEYS[name], key)) throw new Error(`${CONFIG}: ${name} has no setting ${JSON.stringify(key)}; use ${Object.keys(KEYS[name]).join(", ")}`);
      if (key === "mode") check(name, value, `${CONFIG}, ${name}.mode`);
      else if (!KEYS[name][key][0](value)) throw new Error(`${CONFIG}: ${name}.${key} must be ${KEYS[name][key][1]}`);
    }
  }
  return raw;
}

export function configuredProviders() {
  return settings("acp").providers ?? {};
}

export function changeProvider(name, spec) {
  if (!/^[a-zA-Z0-9][\w.-]*$/.test(name) || Object.hasOwn(KEYS, name))
    throw new Error("choose a distinct ACP name starting with a letter or digit, e.g. reviewer");
  writeJson(CONFIG, () => {
    if (fs.lstatSync(CONFIG, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error(`${CONFIG} is a symlink. Edit its target directly.`);
    const raw = readConfig();
    const section = raw.acp ??= {};
    const entries = section.providers ??= {};
    const found = Object.hasOwn(entries, name);
    if (spec) {
      if (found) throw new Error(`${name} is already configured. Remove it first or choose another name.`);
      if (!providers({ [name]: spec })) throw new Error("provide an ACP command after --");
      entries[name] = spec;
    } else {
      if (!found) throw new Error(`no ACP provider named ${name}`);
      delete entries[name];
      if (!Object.keys(entries).length) delete raw.acp;
    }
    return raw;
  });
}

export function providerFor(name, expected) {
  const providers = configuredProviders();
  if (!name || !Object.hasOwn(providers, name)) throw new Error(`choose an ACP --provider configured under acp.providers in ${CONFIG}. See feat acp list`);
  const { command: [program, ...args], readOnly } = providers[name];
  const command = program.replace(/^~(?=\/)/, os.homedir());
  // A name can be removed and reused for a different program. Bind a thread
  // to its configured argv without copying command arguments into its log.
  const fingerprint = createHash("sha256").update(JSON.stringify([command, ...args])).digest("base64url");
  if (expected && fingerprint !== expected)
    throw new Error(`ACP command for ${name} changed. Restore the original command or start a new thread.`);
  return { command, args, readOnly, fingerprint };
}

/** [program, ...arguments] that runs an agent's command with `args`. */
export function commandFor(agent, args = []) {
  const [program, ...leading] = settings(agent).command ?? [agent];
  return [program.replace(/^~(?=\/)/, os.homedir()), [...leading, ...args]];
}

/** The mode asked for, else the one in the settings, else null: follow the agent's own configuration. */
export function chooseMode(agent, { mode, sandbox }) {
  if (sandbox && sandbox !== "read" && sandbox !== "write") throw new Error(`sandbox must be "read" or "write", not ${JSON.stringify(sandbox)}`);
  if (mode && sandbox) throw new Error(`choose either a mode or ${sandbox === "read" ? "read-only" : `sandbox: "${sandbox}"`}, not both`);
  if (mode) return check(agent, mode, "mode");
  if (sandbox) return sandbox === "read" ? null : SANDBOXED[agent];
  return settings(agent).mode ?? null;
}

/** An agent's own setting, or its automatic mode when that setting would wait for a person. */
export const unattended = (agent, own) => (MODES[agent].includes(own) ? own : "auto");
