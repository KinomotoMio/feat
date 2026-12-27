// ACP v1 does not define a standard sandbox, a fork, or a steer operation.
// Only explicitly configured, trusted provider commands are launched.
import { randomUUID } from "node:crypto";
import { MOUNT } from "./mount.mjs";
import { providerFor } from "./config.mjs";
import { steps, summarize } from "./acp-events.mjs";
import { HostedThread, readImage, startTurn } from "./turns.mjs";

export function validate(options, expected) {
  const provider = providerFor(options.provider, expected);
  if (options.from) throw new Error("generic ACP cannot fork with --from. Use send on a resumable thread");
  if (options.schema) throw new Error("generic ACP does not support an output schema");
  if (options.mode && options.sandbox) throw new Error("choose either an ACP mode or read-only");
  if ((options.mode && options.mode !== "provider-defined") || options.network || options.addDirs?.length || (options.sandbox && options.sandbox !== "read"))
    throw new Error("configure sandbox and permissions in the trusted ACP provider command");
  if (options.sandbox === "read" && !provider.readOnly)
    throw new Error("the ACP provider has no declared read-only policy. Configure a read-only command and set readOnly in acp.providers");
  return {
    mode: provider.readOnly ? "provider-declared-read-only" : "provider-defined",
    providerFingerprint: provider.fingerprint,
  };
}

function begin(entry, text, previous, { images = [], model, effort, [MOUNT]: mount }) {
  const content = images.map(file => {
    const { type, data } = readImage(file);
    return { type: "image", mimeType: type, data };
  });
  content.push({ type: "text", text });
  const spec = {
    provider: entry.provider, providerFingerprint: entry.providerFingerprint, readOnly: entry.mode === "provider-declared-read-only",
    session: entry.session, content, model: model ?? entry.model, effort: effort ?? (model ? undefined : entry.effort),
  };
  return startTurn(entry, spec, { label: entry.provider, previous, mount });
}

export async function startSession(entry, options, save) {
  const { provider, providerFingerprint, mode, model, effort } = options;
  Object.assign(entry, { provider, providerFingerprint, mode, model, effort, run: randomUUID() });
  save();
  const events = await begin(entry, options.prompt, 0, options);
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
    const sandbox = this.entry.mode === "provider-declared-read-only" ? "read" : undefined;
    validate({ ...opts, provider: this.label, sandbox }, this.entry.providerFingerprint);
    return begin(this.entry, text, last.n, opts);
  }
}
