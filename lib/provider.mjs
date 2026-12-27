// ACP v1 does not define a standard sandbox, a fork, or a steer operation.
// Only explicitly configured, trusted provider commands are launched.
import { randomUUID } from "node:crypto";
import { MOUNT } from "./mount.mjs";
import { providerFor } from "./config.mjs";
import { steps, summarize } from "./acp-events.mjs";
import { HostedThread, startTurn } from "./turns.mjs";

export function validate(options) {
  const provider = providerFor(options.provider);
  if (options.from || options.model || options.effort || options.mode || options.network || options.addDirs?.length ||
      options.images?.length || options.schema || (options.sandbox && options.sandbox !== "read"))
    throw new Error("generic ACP accepts text only. Configure model, sandbox and permissions in the trusted provider command");
  if (options.sandbox === "read" && !provider.readOnly)
    throw new Error("the ACP provider has no declared read-only policy. Configure a read-only command and set readOnly in acp.providers");
  return provider.readOnly ? "provider-declared-read-only" : "provider-defined";
}

function begin(entry, text, previous, mount) {
  const spec = {
    provider: entry.provider, readOnly: entry.mode === "provider-declared-read-only",
    session: entry.session, content: [{ type: "text", text }],
  };
  return startTurn(entry, spec, { label: entry.provider, previous, mount });
}

export async function startSession(entry, options, save) {
  Object.assign(entry, { provider: options.provider, mode: options.mode, run: randomUUID() });
  save();
  const events = await begin(entry, options.prompt, 0, options[MOUNT]);
  // Provider IDs are opaque, possibly unsafe as paths or ambiguous across
  // providers. Keep the local UUID for the index and the run directory.
  const session = events.find(e => e.type === "session");
  if (!session) throw new Error("the ACP provider did not open a session");
  Object.assign(entry, { id: entry.run, session: session.id, canContinue: session.canContinue });
  save();
}

export class ProviderThread extends HostedThread {
  get label() { return this.entry.provider; }
  steps = steps;
  summarize(turn) { return summarize(turn, this.label); }

  async steer() {
    throw new Error("generic ACP has no portable mid-turn steer. Use a space, or stop and send a new turn");
  }

  begin(text, opts, last) {
    if (!this.entry.canContinue) throw new Error(`${this.label} did not advertise session/load or session/resume. Start a new thread`);
    validate({ ...opts, provider: this.label, sandbox: this.entry.mode === "provider-declared-read-only" ? "read" : undefined });
    return begin(this.entry, text, last.n);
  }
}
