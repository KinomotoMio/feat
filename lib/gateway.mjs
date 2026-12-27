import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { nativeBinary } from "./core.mjs";

export async function gateway({ script, agent, cwd, timeoutMs }) {
  if (script && agent) throw new Error("choose --script or --agent for ACP");
  if (agent && !["codex", "claude", "agy"].includes(agent)) throw new Error("ACP backend must be codex, claude or agy");
  const target = script ? ["--script", fs.realpathSync(script)] : ["--agent", agent ?? "codex"];
  if (script && !fs.statSync(target[1]).isFile()) throw new Error("expected a trusted local script file");
  const args = ["--root", path.resolve(cwd ?? "."), ...(timeoutMs ? ["--timeout-ms", String(timeoutMs)] : []),
    "--", process.execPath, fileURLToPath(new URL("./acp-worker.mjs", import.meta.url)), ...target];
  const child = spawn(nativeBinary("feat-acp", "FEAT_ACP"), args, { stdio: "inherit" });
  const stop = () => child.kill("SIGTERM");
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", code => resolve(code ?? 1));
    });
  } finally {
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
  }
}
