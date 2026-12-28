// An on-demand, per-user controller. One native output serves every shell
// and UI. No TCP ports, launch agent, login item or system volume changes.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import { writeJson } from "../store.mjs";
import { file, lines, readSettings, write } from "./channel.mjs";
import { device, audioBinary } from "./output.mjs";
import { watchCodex } from "./codex.mjs";
import { defaults, Player } from "./player.mjs";

const peers = new Map();
const sessions = new Map();
const key = randomBytes(32).toString("hex");
const directory = process.platform === "win32" ? null : fs.mkdtempSync("/tmp/feat-music-");
const address = directory ? directory + "/control" : "\\\\.\\pipe\\feat-music-" + randomBytes(16).toString("hex");
const service = { pid: process.pid, address, key };
let idle, pinned = false, stopped = false, player, finishCodex, current;
const hello = state => ({ v: 1, event: "state", state });
const server = net.createServer(peer);

function onState(state) {
  if (state.status === "error") { pinned = false; keepAlive(); }
  for (const client of sessions.keys()) write(client, hello(state));
}
function onLevel({ bands, beat, positionMs, bpm }) {
  for (const [client, meters] of sessions) {
    if (meters && !client.writableNeedDrain) write(client, { v: 1, event: "meter", bands, beat, positionMs, bpm });
  }
}

function keepAlive() {
  clearTimeout(idle);
  if (stopped || pinned || [...peers.values()].some(r => r === "session" || r === "command")) return;
  idle = setTimeout(shutdown, 1250);
}

function peer(socket) {
  if (stopped) return socket.destroy();
  let role;
  const handshake = setTimeout(() => socket.destroy(), 3000);
  socket.on("error", () => socket.destroy());
  socket.on("close", () => {
    clearTimeout(handshake);
    peers.delete(socket);
    if (stopped) return;
    if (role === "activity") player.activity(socket, null);
    if (sessions.delete(socket)) player.meters([...sessions.values()].some(Boolean));
    if (role !== "activity") keepAlive();
  });

  lines(socket, req => {
    if (stopped || socket.destroyed) return;
    if (!role) {
      if (req?.key !== key || !["session", "command", "activity"].includes(req.role)) return socket.destroy();
      clearTimeout(handshake);
      role = req.role;
      peers.set(socket, role);
      if (role === "session") {
        sessions.set(socket, false);
        write(socket, hello(player.state));
      }
      if (role !== "activity") keepAlive();
      return;
    }
    if (role === "activity") {
      if (!req || typeof req !== "object") return socket.destroy();
      player.activity(socket, req);
      return;
    }
    try {
      const state = player.apply(req);
      if (req.op === "subscribe" && role === "session") {
        sessions.set(socket, !!req.meters);
        player.meters([...sessions.values()].some(Boolean));
      }
      if (req.op === "stop") pinned = false;
      if (role === "command" && state.status !== "error" && ["play", "follow"].includes(req.op)) pinned = true;
      write(socket, { v: 1, id: req.id, state });
    } catch (error) {
      write(socket, { v: 1, id: Number.isSafeInteger(req?.id) ? req.id : null, error: { message: error.message } });
    }
  }, () => socket.destroy());
}

function shutdown() {
  if (stopped) return;
  stopped = true;
  clearTimeout(idle);
  finishCodex?.();
  player?.close();
  for (const socket of peers.keys()) socket.destroy();
  server.close(() => {
    if (directory) try { fs.rmdirSync(directory); } catch {}
  });
  if (current) {
    writeJson(file, () => {
      const previous = readSettings();
      return previous.service?.key === key ? defaults(player.state) : previous;
    });
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
try {
  server.listen(address);
  await once(server, "listening");
  // Publish only a listening socket. The index writer serializes competing
  // first requests, including a simultaneous menu launch and CLI command.
  writeJson(file, () => {
    const settings = readSettings();
    // The launcher may have found a dead socket with a recycled PID.
    // A concurrently published endpoint always wins over our stale one.
    if (settings.service && settings.service.address !== process.argv[2]) return settings;
    current = true;
    return { ...settings, service };
  });
  if (current) {
    player = new Player(readSettings(), { onState, onLevel, output: device, check: audioBinary });
    finishCodex = watchCodex((id, task) => player.activity(id, task));
    keepAlive();
  } else shutdown();
} catch (error) {
  shutdown();
  throw error;
}
