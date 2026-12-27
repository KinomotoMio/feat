// wait() must return all admitted members' results, even if a separate
// application fails. Its caller already handles each start() rejection.
class Group {
  joining = new Set();
  members = [];
  async start(open) {
    const ticket = open();
    this.joining.add(ticket);
    try { this.members.push(await ticket); }
    finally { this.joining.delete(ticket); }
  }
  async wait() {
    await Promise.allSettled(this.joining);
    return Promise.all(this.members.map(member => member.done));
  }
}

export { Group };
