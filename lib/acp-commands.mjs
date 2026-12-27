// Manage trusted argv arrays locally. Only an explicit probe starts a program.
// No command arguments or environment values are echoed by list/probe.
import path from "node:path";
import { connectAcp } from "./acp.mjs";
import { argsFor } from "./agy.mjs";
import { changeProvider, commandFor, configuredProviders, providerFor } from "./config.mjs";
import { requireDirectory } from "./store.mjs";

const usage = `feat acp add NAME [--declares-read-only] -- COMMAND [ARG...]
feat acp list [--json]
feat acp probe NAME [-C DIR] [--json]
feat acp remove NAME

Choose a trusted ACP v1 stdio command. --declares-read-only means the
command itself already enforces that policy. It does not enable a sandbox.
Use feat start TASK --agent NAME "prompt" after registering a command.
feat acp --agent NAME or --script FILE serves an editor over stdio.`;

async function probe(name, cwd) {
  requireDirectory(cwd, "Use -C to select an existing directory.");
  const provider = name === "agy" ? null : providerFor(name);
  const [command, args] = provider ? [provider.command, provider.args] : commandFor("agy", argsFor({}));
  const client = await connectAcp(command, args, { cwd });
  try {
    const { info, capabilities } = client;
    return {
      name, protocolVersion: 1, implementation: info?.name, version: info?.version,
      image: capabilities.promptCapabilities?.image === true,
      continue: capabilities.sessionCapabilities?.resume ? "resume" : capabilities.loadSession ? "load" : null,
      close: Boolean(capabilities.sessionCapabilities?.close),
    };
  } finally { await client.close(); }
}

export async function manage([action, ...args]) {
  if (action === "--help" || action === "-h") return console.log(usage);
  const split = args.indexOf("--");
  const opts = split < 0 ? args : args.slice(0, split);
  const command = split < 0 ? [] : args.slice(split + 1);
  const json = opts.includes("--json");
  const readonly = opts.includes("--declares-read-only");
  const rest = opts.filter(v => v !== "--json" && v !== "--declares-read-only");
  const [name] = rest;
  const print = (obj, summary) => console.log(json ? JSON.stringify(obj, null, 2) : summary);
  if (action !== "add" && (split >= 0 || readonly)) throw new Error(usage);
  if (action === "list" && !rest.length) {
    const providers = [{ name: "agy", builtIn: true },
      ...Object.entries(configuredProviders()).map(([name, p]) => ({ name, readOnly: Boolean(p.readOnly) }))];
    return print(providers, providers.map(p => p.name + "  " +
      (p.builtIn ? "built-in" : p.readOnly ? "declared read-only" : "provider-defined")).join("\n"));
  }
  if (!name || name.startsWith("-")) throw new Error(usage);
  if (action === "probe" && (rest.length === 1 || (rest.length === 3 && rest[1] === "-C"))) {
    const p = await probe(name, path.resolve(rest[2] ?? "."));
    return print(p, [p.name, p.implementation, p.version, "ACP v1", "images=" + p.image,
      "continue=" + (p.continue ?? "no"), "close=" + p.close].filter(Boolean).join("  "));
  }
  if (rest.length !== 1) throw new Error(usage);
  if (action === "add" && command[0]) {
    if (command[0].includes("/") && !command[0].startsWith("~/")) command[0] = path.resolve(command[0]);
    changeProvider(name, { command, ...(readonly && { readOnly: true }) });
    return print({ added: name }, `Registered ${name}. Run feat acp probe ${name} to check the connection.`);
  }
  if (action === "remove") {
    changeProvider(name);
    return print({ removed: name }, `Removed ${name}. Existing thread logs are unchanged.`);
  }
  throw new Error(usage);
}
