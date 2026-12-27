// A mount exists for one invitation only. Never put its token into a
// thread entry, a turn spec, a prompt, command-line arguments or a trace.
import { randomBytes } from "node:crypto";

export const MOUNT = Symbol("feat space membership");
export const TOOLS = ["space_read", "space_latest", "space_post"];

export function mount(core, token) {
  return {
    name: "feat_space_" + randomBytes(6).toString("hex"),
    command: core.command, args: ["mcp", core.dir], token,
  };
}

export function acpServer({ name, command, args, token }) {
  return { name, command, args, env: [{ name: "FEAT_SPACE_TOKEN", value: token }] };
}

export function codexConfig({ name, command, args, token }) {
  return { [`mcp_servers.${name}`]: { command, args, env: { FEAT_SPACE_TOKEN: token }, enabled_tools: TOOLS } };
}

export function claudeArgs({ name }) {
  return ["--allowedTools", ...TOOLS.map(tool => `mcp__${name}__${tool}`)];
}

export function claudeServer({ name, command, args, token }) {
  return { [name]: { type: "stdio", command, args, env: { FEAT_SPACE_TOKEN: token } } };
}
