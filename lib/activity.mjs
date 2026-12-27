// Run-local metadata only. Keep neither the arguments nor the tool results.
const CAPACITY = 4096;

export class Activity {
  #seq = 0;
  #buffer = [];
  #readers = new Set();
  #closed = false;

  emit(event) {
    if (this.#closed) return;
    const seq = ++this.#seq;
    this.#buffer[(seq - 1) % CAPACITY] = Object.freeze({ ...event, seq });
    for (const wake of this.#readers) wake();
  }

  close() {
    this.#closed = true;
    for (const wake of this.#readers) wake();
  }

  scan({ after = Math.max(0, this.#seq - CAPACITY) } = {}) {
    if (!Number.isSafeInteger(after) || after < 0 || after > this.#seq) throw new Error("invalid group cursor");
    const oldest = Math.max(0, this.#seq - CAPACITY);
    if (after < oldest) throw new Error(`group cursor expired. Resume with after ${oldest}`);
    const events = [];
    while (after < this.#seq && events.length < 128) events.push(this.#buffer[after++ % CAPACITY]);
    return { events, cursor: after, more: after < this.#seq };
  }

  async events({ after, timeoutMs = 0, signal } = {}) {
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647)
      throw new Error("invalid timeoutMs");
    const page = this.scan({ after });
    if (page.events.length || !timeoutMs || this.#closed) return page;
    await new Promise(resolve => {
      const wake = () => {
        clearTimeout(timer);
        this.#readers.delete(wake);
        signal?.removeEventListener("abort", wake);
        resolve();
      };
      const timer = setTimeout(wake, timeoutMs);
      this.#readers.add(wake);
      signal?.addEventListener("abort", wake, { once: true });
    });
    signal?.throwIfAborted();
    return this.scan({ after });
  }

  async *stream({ after, timeoutMs = 0, signal } = {}) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647)
      throw new Error("invalid timeoutMs");
    const stop = timeoutMs ? Date.now() + timeoutMs : Infinity;
    while (!signal?.aborted && Date.now() < stop) {
      let page;
      try {
        page = await this.events({ after, signal, timeoutMs: Math.max(0, Math.min(2_147_483_647, stop - Date.now())) });
      } catch (error) {
        if (signal?.aborted && error === signal.reason) return;
        throw error;
      }
      if (!page.events.length) return;
      for (const event of page.events) {
        if (signal?.aborted) return;
        yield event;
      }
      after = page.cursor;
    }
  }
}
