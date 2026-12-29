import { spawn } from "node:child_process";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { HOME } from "../store.mjs";
import { dial, lines, readSettings, write } from "./channel.mjs";
import { Player, validate } from "./player.mjs";

const help = `feat music — local playback and collaboration activity

  feat music follow [lofi|orchestra|bebop] [--volume 0..100]   keep playing as work changes the arrangement
  feat music play [style] [--volume 0..100]                    play independently of work
  feat music pause | resume | stop | status
  feat music style STYLE | volume 0..100
  feat music session                                          v1 JSON Lines on stdin/stdout

Use --json for a single command. Music is off until you choose play or follow.
Stop disarms follow. Volume is local to feat. Build audio with npm run build:audio.`;

async function connect(role, start) {
  let spawned = false, error, stale;
  const until = Date.now() + 5000;
  do {
    const { service } = readSettings();
    if (service) {
      const socket = dial(service, role);
      socket.on("error", () => socket.destroy());
      try { await once(socket, "connect"); return socket; }
      catch (cause) {
        socket.destroy();
        if (!["ENOENT", "ECONNREFUSED", "EPIPE"].includes(cause.code)) throw cause;
        stale = service.address;
      }
    }
    if (!start) return;
    if (!spawned) {
      const entry = fileURLToPath(new URL("./service.mjs", import.meta.url));
      const child = spawn(process.execPath, [entry, stale ?? ""], {
        cwd: os.homedir(), env: { ...process.env, FEAT_HOME: path.resolve(HOME) },
        detached: true, stdio: "ignore", windowsHide: true,
      });
      child.on("error", cause => { error = cause; });
      child.once("exit", code => { if (code) error = new Error("cannot start music controller. Check FEAT_HOME permissions"); });
      child.unref();
      spawned = true;
    }
    if (error) throw error;
    await delay(35);
  } while (Date.now() < until);
  throw new Error("music controller did not respond");
}

async function session() {
  const socket = await connect("session", true);
  const finish = () => socket.destroy();
  process.stdout.once("error", finish);
  process.stdout.once("close", finish);
  const ended = new Promise(resolve => socket.once("close", resolve));
  socket.pipe(process.stdout, { end: false });
  process.stdin.pipe(socket);
  await ended;
  process.stdin.unpipe(socket);
  process.stdin.pause();
}

function request(socket, command) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("no music controller reply")), 12_000);
    const finish = (error, state) => {
      clearTimeout(timeout);
      clearTimeout(poll);
      if (error) reject(error);
      else resolve(state);
    };
    let poll;
    socket.once("close", () => finish(new Error("music controller closed")));
    lines(socket, message => {
      if (message?.error) return finish(new Error(message.error.message));
      if (!message?.state || message.v !== 1) return finish(new Error("invalid music controller reply"));
      const { state } = message;
      if (["play", "follow", "resume"].includes(command.op)) {
        if (state.status === "error") return finish(new Error(state.error));
        if (state.status === "starting") {
          poll = setTimeout(() => write(socket, { v: 1, id: 2, op: "status" }), 65);
          return;
        }
      }
      finish(null, state);
    }, () => finish(new Error("oversized music reply")), 65_536);
    write(socket, command);
  });
}

function parse(args) {
  const words = [];
  const cmd = { v: 1, id: 1 };
  let json = false;
  const style = name => name === "lo-fi" ? "lofi" : name;
  const volume = n => /^\d{1,3}$/.test(n) ? Number(n) : NaN;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--json" && !json) json = true;
    else if (args[i] === "--volume" && !("volume" in cmd)) cmd.volume = volume(args[++i]);
    else words.push(args[i]);
  }
  cmd.op = words.shift() ?? "status";
  if (["play", "follow"].includes(cmd.op) && words.length) cmd.style = style(words.shift());
  else if (cmd.op === "style" || cmd.op === "volume") {
    if ("volume" in cmd) throw new Error("use --volume with play or follow");
    if (cmd.op === "style") cmd.style = style(words.shift());
    else cmd.volume = volume(words.shift());
    cmd.op = "set";
  } else if (!["play", "follow", "status", "pause", "stop", "resume"].includes(cmd.op)) {
    throw new Error("see feat music --help");
  }
  if (words.length) throw new Error("unexpected argument to feat music");
  validate(cmd);
  return { cmd, json };
}

export async function music(args) {
  if (args.length === 1 && ["help", "-h", "--help"].includes(args[0])) return console.log(help);
  if (args.length === 1 && args[0] === "session") return session();
  const { cmd, json } = parse(args);
  const socket = await connect("command", ["play", "follow", "set"].includes(cmd.op));
  let state;
  try {
    state = socket ? await request(socket, cmd) : new Player(readSettings(), { onState() {} }).apply(cmd);
  } finally { socket?.end(); }
  if (json) return console.log(JSON.stringify({ v: 1, ...state }));
  console.log([state.status, state.style, state.volume + "%", state.mode, state.active + " active"].join(" · "));
  if (state.error) console.error(state.error);
  for (const job of state.jobs) {
    const note = job.pending ? job.pending + " awaiting reply" : job.retry ? "retry " + job.retry : job.calls + " calls";
    console.log("  " + [job.name, job.agent ?? job.kind, note].join(" · "));
  }
}
