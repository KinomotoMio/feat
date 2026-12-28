import fs from "node:fs";
import { spawn } from "node:child_process";
import { nativeBinary } from "../core.mjs";
import { lines, write } from "./channel.mjs";

export function audioBinary() {
  const binary = nativeBinary("feat-audio", "FEAT_AUDIO", "build:audio");
  try { fs.accessSync(binary, fs.constants.X_OK); }
  catch { throw new Error("audio binary unavailable. Run npm run build:audio or check FEAT_AUDIO"); }
  return binary;
}

export function device({ ready, level, failed }) {
  const child = spawn(audioBinary(), [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let error = "", stopped = false, force;
  const startup = setTimeout(() => {
    error = "audio output took too long to open";
    child.kill("SIGKILL");
  }, 10_000);

  child.on("error", e => { error = e.message; });
  child.stdin.on("error", () => {});
  child.stderr.setEncoding("utf8").on("data", s => { error = (error + s).slice(-512); });
  child.once("close", () => {
    clearTimeout(startup);
    clearTimeout(force);
    if (!stopped) failed(error.trim() || "audio device disconnected");
  });
  lines(child.stdout, message => {
    if (stopped) return;
    if (message?.ready) {
      clearTimeout(startup);
      ready();
    } else if (message?.bands?.length === 16) {
      level(message);
    }
  }, () => child.kill());

  return {
    configure(c) { write(child.stdin, c); },
    close() {
      stopped = true;
      clearTimeout(startup);
      child.stdin.end();
      force = setTimeout(() => child.kill("SIGKILL"), 1500);
    },
  };
}
