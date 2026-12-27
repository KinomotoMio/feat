// This function is also the body of the downloadable Code Mode script.
// Keep it self-contained. No source text is executed by the page.
async function investigate(group, first, links, reserve) {
  const team = await group({ maxMembers: 3, maxCalls: 2 });
  const facts = { api: 900, gateway: reserve, db: 100 };
  const known = {};
  const rounds = [];
  const next = new Set([first]);

  for (const name of Object.keys(facts)) {
    team.tool("ask_" + name, {
      run() {
        next.add(name);
        return { queued: true };
      }
    });
  }

  while (next.size) {
    const batch = [...next].filter(id => !(id in known)).sort();
    if (!batch.length) break;
    next.clear();
    rounds.push(batch);
    await Promise.all(batch.map(actor => {
      const tools = links[actor].map(id => "ask_" + id);
      return team.withTools({ actor, tools }, async ({ call }) => {
        known[actor] = facts[actor];
        await Promise.all(tools.map(tool => call(tool)));
      });
    }));
  }

  const missing = Object.keys(facts).filter(id => !(id in known));
  const overrun = missing.length ? null : known.gateway + known.db - known.api;
  return { rounds, missing, overrun };
}

export function bebopScript({ first, links, reserve }) {
  const names = Object.keys(links).map(id => "  " + id + ": " + JSON.stringify(links[id]));
  const body = investigate.toString().split("\n").slice(1, -1).map(line => line.slice(2));
  return [
    "// feat run bebop.mjs",
    "const first = " + JSON.stringify(first) + ";",
    "const links = {", names.join(",\n"), "};",
    "const reserve = " + reserve + ";", "", ...body,
  ].join("\n");
}

// The preview uses local participants. Only feat run contacts the Rust host.
export function previewBebop({ first, links, reserve }) {
  const handlers = new Map();
  const group = () => ({
    tool(name, { run }) { handlers.set(name, run); },
    withTools({ tools }, member) {
      return member({ call(name) {
        if (!tools.includes(name)) throw Error("Not invited to call " + name);
        return handlers.get(name)();
      } });
    },
  });
  return investigate(group, first, links, reserve);
}
