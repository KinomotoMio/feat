// One-turn ownership is the same for a space and a group. Only the
// invitation decides what the member sees and which capabilities it gets.
import { MOUNT } from "./mount.mjs";
import { Owner } from "./lifetime.mjs";
import { start } from "./threads.mjs";

export class Roster {
  #kind;
  #prefix;
  #core;
  #invite;
  #timer;
  #closing;
  #members = new Map();
  #joining = new Set();
  #owners = new Set();

  constructor(kind, prefix, core, deadline, invite) {
    this.#kind = kind;
    this.#prefix = prefix;
    this.#core = core;
    this.#invite = invite;
    this.deadline = deadline;
    this.#timer = setTimeout(() => this.close().catch(() => {}), Math.max(1, deadline - Date.now()));
    this.#timer.unref();
    this.finished = core.closed.then(() => this.close());
    this.finished.catch(() => {});
  }

  get closed() { return !!this.#closing; }

  /** Start a single invited turn. Membership does not follow subsequent
   * send(), forks, or a later run. Unspecified permission defaults to read. */
  start(options) {
    const opening = this.#admit(options);
    this.#joining.add(opening);
    const remove = () => this.#joining.delete(opening);
    opening.then(remove, remove);
    return opening;
  }

  async #admit({ actor, name, prompt, ...request }) {
    if (this.#closing) throw new Error(`${this.#kind} closed`);
    actor ??= name;
    if (!actor || !prompt?.trim()) throw new Error(`${this.#kind}.start requires actor or name, and a prompt`);
    const { attachment, context, options } = await this.#invite(actor, request);
    if (this.#closing) throw new Error(`${this.#kind} closed`);
    const controller = new Owner(this.deadline);
    this.#owners.add(controller);
    const launch = () => start({
      ...options, name: name ?? `${this.#prefix}-${actor}`,
      ...(!options.mode && !options.sandbox && { sandbox: "read" }),
      prompt: context ? `${context}\n\n${prompt}` : prompt,
      ...(attachment && { [MOUNT]: { ...attachment, deadline: this.deadline } }),
    });
    let thread;
    try {
      thread = await controller.run(launch);
      controller.signal.throwIfAborted();
    } catch (error) {
      controller.abort();
      this.#owners.delete(controller);
      if (!this.#closing) await this.#core.request("revoke", { actor });
      await controller.drain();
      throw error;
    }
    const member = { thread, controller };
    this.#members.set(actor, member);
    member.done = this.#monitor(actor, member);
    // A failed admission has already been reported by start(). Only actual
    // members belong to wait(), so the host can launch a replacement.
    member.done.catch(() => {});
    return thread;
  }

  async #monitor(actor, member) {
    try {
      const t = member.thread;
      const result = await t.wait({ signal: member.controller.signal, timeoutMs: Math.max(1, this.deadline - Date.now()) });
      if (!result) {
        throw new Error(`${this.#kind} closed or deadline reached while waiting for ${actor}`);
      }
      member.controller.abort("settled");
      return result;
    } finally {
      member.controller.abort();
      this.#owners.delete(member.controller);
      if (!this.#closing) await this.#core.request("revoke", { actor });
    }
  }

  /** Include admissions that arrive while the current group is running.
   * Failed turns are results, just as they are for thread.wait(). */
  async wait() {
    for (;;) {
      // Wait for the roster to settle. Errors belong to the associated
      // start() call and must not discard the results of admitted peers.
      await Promise.allSettled(this.#joining);
      const results = await Promise.all([...this.#members.values()].map(m => m.done));
      if (!this.#joining.size && results.length === this.#members.size) return results;
    }
  }

  close() {
    this.#closing ??= Promise.resolve().then(() => this.#shutdown());
    return this.#closing;
  }

  async #shutdown() {
    clearTimeout(this.#timer);
    const owners = [...this.#owners];
    for (const controller of owners) controller.abort();
    // Invalidate grants immediately, even if draining a provider is slow.
    await Promise.all([this.#core.close(), ...owners.map(owner => owner.drain()), Promise.allSettled(this.#joining)]);
  }
}
