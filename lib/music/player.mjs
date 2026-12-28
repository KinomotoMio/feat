// Device-independent session policy shared by the CLI and the interactive demo.
export const styles = ["lofi", "orchestra", "bebop"];
export const validVolume = n => Number.isInteger(n) && n >= 0 && n <= 100;
export const defaults = ({ style, volume } = {}) => ({
  style: styles.includes(style) ? style : "lofi", volume: validVolume(volume) ? volume : 24,
});

const commands = new Map([
  ["play", ["style", "volume"]], ["follow", ["style", "volume"]], ["set", ["style", "volume"]],
  ["pause", []], ["resume", []], ["stop", []], ["status", []], ["subscribe", ["meters"]],
]);

export function validate(request) {
  if (request?.v !== 1) throw new Error("expected music protocol v1");
  if (!Number.isSafeInteger(request.id) || request.id < 0) throw new Error("expected a nonnegative request id");
  const fields = commands.get(request.op);
  if (!fields) throw new Error("unknown music operation");
  if (Object.keys(request).some(k => !["v", "id", "op", ...fields].includes(k))) throw new Error("unexpected music option");
  if ("style" in request && !styles.includes(request.style)) throw new Error("choose lofi, orchestra or bebop");
  if ("volume" in request && !validVolume(request.volume)) throw new Error("volume must be an integer from 0 to 100");
  if (request.op === "set" && !("style" in request || "volume" in request)) throw new Error("set requires style or volume");
  if ("meters" in request && typeof request.meters !== "boolean") throw new Error("meters must be boolean");
}

function label(s) {
  return typeof s === "string" ? s.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 96).toWellFormed() : "";
}
const count = n => Number.isSafeInteger(n) && n > 0 ? Math.min(1e6, n) : 0;

// The only projection crossing the public boundary. No tool arguments,
// results, session IDs, user directories or free-form agent messages.
function row(input, previous) {
  const { kind, name, agent, startedAt } = previous ?? input;
  if (!["group", "agent", "space"].includes(kind)) return;
  return {
    kind, name: label(name), ...(kind === "agent" && { agent: label(agent) }),
    startedAt: Number.isSafeInteger(startedAt) && startedAt > 0 ? Math.min(Date.now(), startedAt) : Date.now(),
    calls: count(input.calls), pending: count(input.pending), retry: count(input.retry),
  };
}

export class Player {
  #jobs = new Map();
  #activity = 0;
  #engine;
  #ready = false;
  #release;
  #error;
  #meters = false;
  #mode = "off";
  #paused = false;
  #settings;
  #output;
  #check;
  #onState;
  #onLevel;

  constructor(settings, { onState, onLevel, output, check }) {
    this.#settings = defaults(settings);
    this.#output = output;
    this.#check = check;
    this.#onState = onState;
    this.#onLevel = onLevel;
  }

  get #status() {
    return this.#error ? "error" : this.#mode === "off" ? "stopped" : this.#paused ? "paused"
      : this.#mode === "follow" && !this.#jobs.size ? "waiting" : this.#ready ? "playing" : "starting";
  }

  get state() {
    const jobs = [...this.#jobs.values()];
    return {
      ...this.#settings, mode: this.#mode, status: this.#status, ...(this.#error && { error: this.#error }),
      active: jobs.length, agents: jobs.filter(j => j.kind === "agent").length,
      pending: jobs.reduce((n, j) => n + j.pending, 0),
      jobs: jobs.sort((a, b) => b.pending - a.pending || b.retry - a.retry || b.startedAt - a.startedAt).slice(0, 32),
    };
  }

  activity(key, input) {
    if (input === null) {
      if (!this.#jobs.delete(key)) return;
    } else {
      const previous = this.#jobs.get(key);
      const job = row(input, previous);
      if (!job) return;
      if (!previous || job.calls !== previous.calls) this.#activity++;
      this.#jobs.set(key, job);
    }
    this.#sync();
  }

  meters(enabled) {
    if (this.#meters === enabled) return;
    this.#meters = enabled;
    this.#configure();
  }

  apply(request) {
    validate(request);
    const { op, style, volume } = request;
    if (op === "status" || op === "subscribe") return this.state;
    if ((op === "pause" || op === "resume") && this.#mode === "off") throw new Error("start play or follow first");
    if (op === "play" || op === "follow") {
      this.#check();
      this.#mode = op === "play" ? "manual" : "follow";
    }
    if (op === "stop") {
      this.#mode = "off";
      this.close();
    }
    if (op !== "set") {
      this.#paused = op === "pause";
      this.#error = undefined;
    }
    if (style !== undefined) this.#settings.style = style;
    if (volume !== undefined) this.#settings.volume = volume;
    this.#sync();
    return this.state;
  }

  #sync() {
    const needsMusic = this.#mode === "manual" || (this.#mode === "follow" && this.#jobs.size > 0);
    if (needsMusic && !this.#error) {
      clearTimeout(this.#release);
      this.#release = null;
      if (!this.#engine && !this.#paused) {
        try {
          this.#engine = this.#output({
            ready: () => { this.#ready = true; this.#onState(this.state); },
            level: frame => { if (this.#meters && this.#status === "playing") this.#onLevel(frame); },
            failed: reason => {
              this.#engine = undefined;
              this.#ready = false;
              this.#error = reason;
              this.#onState(this.state);
            },
          });
        } catch (error) { this.#error = error.message; }
      }
    } else if (this.#engine && !this.#release) {
      // Leave a little time for a handoff. Silence is immediate, the same
      // output can resume at the current beat during the grace period.
      this.#release = setTimeout(() => this.close(), 1000);
    }
    this.#configure();
    this.#onState(this.state);
  }

  #configure() {
    if (!this.#engine) return;
    const { agents, active, status } = this.state;
    this.#engine.configure({
      ...this.#settings, playing: status === "playing" || status === "starting",
      active: Math.min(65535, agents || active), activity: this.#activity, meters: this.#meters,
    });
  }

  close() {
    clearTimeout(this.#release);
    this.#release = null;
    this.#engine?.close();
    this.#engine = undefined;
    this.#ready = false;
  }
}
