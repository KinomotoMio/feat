#!/usr/bin/env node
// feat: delegate work to Codex, Claude Code and Antigravity, and reach the sessions they already have.

import fs from "node:fs";
import path from "node:path";
import { closeConnection } from "../lib/connection.mjs";
import * as codex from "../lib/threads.mjs";
import { listModels } from "../lib/models.mjs";
import { listAgyModels } from "../lib/agy.mjs";
import { listClaudeModels } from "../lib/claude.mjs";
import { quota } from "../lib/quota.mjs";
import { report } from "../lib/report.mjs";
import { trace } from "../lib/space.mjs";
import { runCode } from "../lib/script.mjs";
import { gateway } from "../lib/gateway.mjs";

const HELP = `feat — delegate work to coding agents and decide how they work together

  feat start <name> [prompt] [--agent name] [-f brief.md] [-C dir] [--worktree] [--from session] [-m model] [-e effort]
                   [--mode mode | --read-only] [--net] [--add-dir dir]... [-i image]... [--schema file.json] [--wait]
  feat ls [-n count] [--agent name] [--faded]   newest matching threads and their state
  feat models [--agent name] [--all] [--provider id]   models currently available
  feat quota [--agent name]        how much of each agent's allowance is left; spends nothing
  feat show <name|session> [-n 15] state and latest steps; also works on sessions feat did not start
  feat wait <name> [--timeout 30m] [--after cursor]  stream progress and print the result
  feat events <name> [--after cursor] [--timeout 5s]  read new events once (default: return immediately)
  feat result <name|session>       how the last turn ended
  feat steer <name> <text|-f file> add guidance to the running turn
  feat send <name> <text|-f file> [-i image]... [--schema file.json] [--wait]   a new turn on a stopped thread
  feat stop <name>                 interrupt the running turn
  feat ask <session> <question|-f file> [-m model] [-e effort] [--schema file.json] [--timeout 10m]
                                  ask any session without changing it
  feat diff <name> [--stat]        changes since the thread started
  feat fade <name|session>...      put sessions into their agent's own archive; they stay readable (Codex only)
  feat encore <name|session>...    bring archived sessions back; runs nothing
  feat forget <name>               drop it from feat's list (the agent keeps the session)
  feat run <script.mjs | - | -e code>   write coordination rules in trusted JavaScript
  feat guide [topic]               read feat guide start or find an example by topic
  feat repl                        keep Code Mode open and decide the next step as results arrive
  feat acp add NAME [--declares-read-only] -- COMMAND [ARG...]   register a trusted ACP agent
  feat acp list | probe NAME | remove NAME   manage ACP agents
  feat acp [--script file | --agent name] [-C root] [--timeout 10m]   serve ACP v1 on stdio
  feat trace <space> [--after seq] [--jsonl | --json | --html]   replay a collaboration journal
  feat music [follow|play|pause|resume|stop|status]   optional local soundtrack and menu controls
  feat report <text|-f file> [--thread name]   record a problem with feat itself in ~/.feat/reports/

  <session> is codex:<id>, claude:<id>, agy:<id>, a codex://threads/ link, an id as obelisk prints it, or a name.
  A lone - in place of the text reads it from standard input.
  Settings go in ~/.feat/config.json, one section per agent; README.md describes them.
  --mode takes the agent's own name for what it may do unasked:
      codex   read-only, workspace-write, approve-for-me, danger-full-access
      claude  plan, acceptEdits, auto, dontAsk, bypassPermissions
      agy     plan, accept-edits, auto
    Without it, ~/.feat/config.json decides, e.g. { "codex": { "mode": "workspace-write" } },
    then the agent's own configuration; one that would wait for approval becomes its automatic mode.
  wait, start --wait and send --wait accept --timeout 30m (default unlimited).
  Progress goes to stderr. --quiet prints just the result. --json prints a single result.
  --jsonl streams one JSON event per line (also for events). Resume via --after using an event cursor.
  AGY warns on stderr after 5m of silence; --warn-after 0 disables this.
  Wait exit codes: 0 completed, 1 failed/error, 2 interrupted, 124 timed out (task continues).
  --json prints machine-readable CLI results. feat acp reserves stdio for ACP.
  --agent takes codex, claude, agy or a registered ACP name. ACP read-only is provider-declared.
  Build groups, spaces and the ACP gateway with npm run build:core.`;

function parse(argv) {
  const flags = { addDir: [], image: [] };
  const rest = [];
  const value = { f: "file", C: "cwd", m: "model", e: "effort", n: "n", i: "image", "-script": "script", "-schema": "schema", "-timeout": "timeout", "-after": "after", "-warn-after": "warnAfter", "-add-dir": "addDir", "-thread": "thread", "-provider": "provider", "-from": "from", "-agent": "agent", "-mode": "mode" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { rest.push(...argv.slice(i + 1)); break; }
    if (a === "-e" && rest[0] === "run") { flags.code = argv[++i]; continue; }
    const key = a.startsWith("-") ? value[a.slice(1)] : undefined;
    if (["script", "provider", "agent", "cwd", "n", "model", "effort", "image"].includes(key) && (!argv[i+1] || argv[i+1].startsWith("--")))
      throw new Error(`${a} needs a value`);
    if (key === "after" && (!argv[i + 1] || argv[i + 1].startsWith("--"))) throw new Error("--after needs an event cursor");
    if ((key === "timeout" || key === "warnAfter") && !argv[i + 1]) throw new Error(`${a} needs a duration`);
    if (key === "addDir" || key === "image") flags[key].push(argv[++i]);
    else if (key) flags[key] = argv[++i];
    else if (a === "--worktree") flags.worktree = true;
    else if (a === "--read-only") flags.readOnly = true;
    else if (a === "--net") flags.net = true;
    else if (a === "--wait") flags.wait = true;
    else if (a === "--quiet") flags.quiet = true;
    else if (a === "--jsonl") flags.jsonl = true;
    else if (a === "--html") flags.html = true;
    else if (a === "--json") flags.json = true;
    else if (a === "--stat") flags.stat = true;
    else if (a === "--all") flags.all = true;
    else if (a === "--faded" || a === "--archived") flags.faded = true;
    else if (a === "-h" || a === "--help") flags.help = true;
    else if (/^-\S+$/.test(a)) throw new Error(`unknown option ${a}; see feat help, or put -- before text that starts with a dash`);
    else rest.push(a);
  }
  return { flags, rest };
}

function duration(s) {
  if (!s) return 0;
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(s);
  if (!m) throw new Error(`bad duration ${s}`);
  return Number(m[1]) * { ms: 1, s: 1e3, m: 6e4, h: 36e5 }[m[2] ?? "s"];
}

function text(flags, words) {
  const stdin = flags.file === "-" || (!flags.file && words.length === 1 && words[0] === "-");
  if (flags.file && !stdin) return fs.readFileSync(flags.file, "utf8");
  if (words.length && !stdin) return words.join(" ");
  if (stdin || !process.stdin.isTTY) return fs.readFileSync(0, "utf8");
  return "";
}

function schema(flags) {
  return flags.schema ? JSON.parse(fs.readFileSync(flags.schema, "utf8")) : undefined;
}

const clip = (s, n = 400) => (s && s.length > n ? s.slice(0, n) + "…" : s ?? "");

const agentLabel = s => s.provider ? `acp/${s.provider}` : s.agent;

function printStatus(s) {
  console.log(`${s.title ?? s.name}  ${agentLabel(s)}${s.mode ? ` ${s.mode}` : ""}  ${s.state}${s.archived ? ", faded" : ""}  turns=${s.turns}  ${s.cwd}${s.branch ? `  (${s.branch})` : ""}`);
  if (s.diagnostic) console.log(`  ${s.diagnostic}`);
  if (s.lastActivityAt) console.log(`  last activity: ${s.lastActivityAt}`);
  if (s.filesChanged?.length) console.log(`  files: ${s.filesChanged.join(", ")}`);
  if (s.lastMessage) console.log(`  last: ${clip(s.lastMessage, 300).replace(/\n/g, "\n        ")}`);
}

function formatStep(st) {
  const line = {
    message: () => `> ${clip(st.text, 300)}`,
    plan: () => `plan: ${clip(st.text, 300)}`,
    retry: () => {
      const cause = [st.httpStatus == null ? "no HTTP response" : `HTTP ${st.httpStatus}`, st.reason].filter(Boolean).join(" ");
      const next = st.retryAt ? ` (due ${new Date(st.retryAt).toISOString()})` : "";
      return `retry ${st.attempt}/${st.maxRetries ?? "?"}  ${cause}  delay ${st.delayMs / 1000}s${next}`;
    },
    command: () => `$ ${clip(st.command, 160)}${st.exitCode != null ? `  → ${st.exitCode}` : `  (${st.status})`}`,
    files: () => `~ ${st.paths.join(", ")} (${st.status})`,
    tool: () => `tool ${st.tool}${st.status ? ` (${st.status})` : ""}`,
    image: () => `image ${st.path ?? `(${st.status})`}`,
    input: () => `< ${clip(st.text, 200)}`,
  }[st.kind]();
  return line.replace(/\n/g, "\n    ");
}

function describeEvent(e) {
  if (e.kind === "started") return `${e.name}  ${agentLabel(e)}  turn ${e.turnId}`;
  if (e.kind === "idle") return `Last visible AGY activity: ${e.lastActivityAt}`;
  if (e.kind === "timeout") return "still running";
  if (e.kind === "result") return `${e.name}  ${e.result.state}${e.result.error ? `  ${e.result.error}` : ""}`;
  return formatStep(e);
}

function jsonLine(event) {
  console.log(JSON.stringify(event));
}

function printResult(r) {
  if (!r) return console.log("still running");
  console.log(`${r.name}  ${r.state}${r.durationMs ? `  ${Math.round(r.durationMs / 1000)}s` : ""}  ${r.cwd}`);
  if (r.diagnostic) console.log(r.diagnostic);
  if (r.error) console.log(`error: ${r.error}`);
  if (r.gitStatus?.length) console.log(`git: ${r.gitStatus.join(", ")}`);
  for (const img of r.images) console.log(`image: ${img.path ?? `not saved (${img.failure?.message ?? img.status})`}`);
  const failed = r.commands.filter((c) => c.exitCode && c.exitCode !== 0);
  if (failed.length) console.log(`failed commands: ${failed.map((c) => `${clip(c.command, 80)} → ${c.exitCode}`).join("; ")}`);
  if (r.text) console.log(`\n${r.text}`);
}

function printAnswer(r) {
  console.log(`from ${r.from.agent} ${r.from.id}  ${r.from.title ?? "(untitled)"}  (last active ${r.from.updatedAt.slice(0, 10)})`);
  if (r.state !== "completed") console.log(`${r.state}${r.error ? `: ${r.error}` : ""}`);
  if (r.text) console.log(`\n${r.text}`);
}

async function runScript(flags, file) {
  let code;
  if (flags.code != null) code = flags.code;
  else if (!file || file === "-") code = fs.readFileSync(0, "utf8");
  else code = fs.readFileSync(path.resolve(file), "utf8");
  const filename = flags.code == null && file && file !== "-" ? path.resolve(file) : undefined;
  const out = await runCode(code, {}, filename);
  if (out !== undefined) console.log(JSON.stringify(out, null, 2));
}

async function main() {
  const [cmd, ...argv] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "-h" || cmd === "--help") return console.log(HELP);
  if (cmd === "music") {
    const { music } = await import("../lib/music/cli.mjs");
    return music(argv);
  }
  if (cmd === "guide") {
    if (argv.length > 1) throw new Error("use feat guide [topic]");
    const { guide } = await import("../lib/guide.mjs");
    return process.stdout.write(guide(argv[0]));
  }
  if (cmd === "repl") {
    if (argv.length) throw new Error("use feat repl with no arguments");
    const { repl } = await import("../lib/repl.mjs");
    return repl();
  }
  if (cmd === "acp" && ["add", "list", "probe", "remove", "--help", "-h"].includes(argv[0])) {
    const { manage } = await import("../lib/acp-commands.mjs");
    return manage(argv);
  }
  const { flags, rest } = parse([cmd, ...argv]);
  rest.shift();
  const [name, ...words] = rest;
  const out = (value, human) => (flags.json ? console.log(JSON.stringify(value, null, 2)) : human(value));

  if (cmd === "acp") {
    const other = Object.keys(flags).filter(flag => !["script", "agent", "timeout", "cwd", "addDir", "image"].includes(flag));
    if (rest.length || other.length || flags.addDir.length || flags.image.length) throw new Error("feat acp uses stdio and accepts --agent or --script, -C and --timeout");
    return gateway({ ...flags, timeoutMs: duration(flags.timeout) });
  }
  if (flags.script) throw new Error("--script requires acp");
  if (flags.n != null && (!Number.isSafeInteger(Number(flags.n)) || Number(flags.n) <= 0))
    throw new Error("-n needs a positive integer");
  const waiting = cmd === "wait" || (["start", "send"].includes(cmd) && flags.wait);
  if (flags.quiet && !waiting) throw new Error("--quiet requires wait or --wait");
  if (flags.html && (cmd !== "trace" || flags.json || flags.jsonl || flags.quiet))
    throw new Error("--html requires trace and a single output format");
  if (flags.jsonl && !waiting && !["events","trace"].includes(cmd)) throw new Error("--jsonl requires events, wait, --wait or trace");
  if ([flags.json, flags.jsonl, flags.quiet].filter(Boolean).length > 1)
    throw new Error("choose one of --json, --jsonl and --quiet");
  if (flags.after && !["wait", "events", "trace"].includes(cmd)) throw new Error("--after requires wait, events or trace");
  if (cmd === "wait" && flags.after && (flags.quiet || flags.json)) throw new Error("wait --after requires progress or --jsonl");
  if (flags.warnAfter != null && !waiting) throw new Error("--warn-after requires wait or --wait");
  if (flags.timeout != null && !waiting && !["ask", "events"].includes(cmd)) throw new Error("--timeout requires events, wait, --wait or ask");
  // Validate before launching a turn.
  const timeoutMs = duration(flags.timeout);
  const warnAfterMs = duration(flags.warnAfter ?? "5m");
  async function waitFor(t) {
    let finishedOnAttach = false;
    const progress = event => {
      if (event.kind === "started" && cmd === "wait") finishedOnAttach = event.state !== "running";
      if (finishedOnAttach || event.kind === "result" || event.kind === "timeout" || event.kind === "idle") return;
      console.error(`[${new Date().toTimeString().slice(0, 8)}] ${describeEvent(event)}`);
    };
    const r = await t.wait({
      timeoutMs, warnAfterMs, after: flags.after,
      onEvent: flags.jsonl ? jsonLine : flags.quiet || flags.json ? undefined : progress,
      onIdle(lastActivityAt) {
        if (!flags.quiet && !flags.jsonl)
          console.error(`feat: ${t.name} is still running. Last visible AGY activity: ${lastActivityAt}. Check feat show ${t.name}.`);
      },
    });
    process.exitCode = !r ? 124 : r.state === "completed" ? 0 : r.state === "interrupted" ? 2 : 1;
    if (!flags.jsonl) return out(r, printResult);
  }

  switch (cmd) {
    case "models": {
      const catalogs = { codex: () => listModels({ includeHidden: flags.all, modelProvider: flags.provider }), claude: listClaudeModels, agy: listAgyModels };
      const agent = flags.agent ?? "codex";
      let models;
      if (Object.hasOwn(catalogs, agent)) models = await catalogs[agent]();
      else {
        if (agent !== "acp" && flags.provider) throw new Error("use the configured agent name alone");
        const { listProviderModels } = await import("../lib/acp-options.mjs");
        models = await listProviderModels(agent === "acp" ? flags.provider : agent, flags.cwd);
      }
      return out(models, (v) => {
        if (!v.length) return console.log("no models available");
        for (const model of v) {
          const marker = model.isDefault ? " *" : "";
          const efforts = model.supportedReasoningEfforts?.map((e) => e.reasoningEffort).join(", ") || "none advertised";
          console.log(`${model.id}${marker}  ${model.displayName || ""}`.trimEnd());
          if (model.description) console.log(`  ${model.description}`);
          if (model.supportedReasoningEfforts) console.log(`  reasoning: ${efforts}`);
          if (model.hidden) console.log("  hidden");
        }
      });
    }
    case "quota": {
      const accounts = await quota(flags.agent);
      if (accounts.every((a) => a.error)) process.exitCode = 1;
      return out(accounts, (v) => {
        for (const a of v) {
          console.log(a.agent + (a.account ? `  ${a.account}` : ""));
          if (a.error) console.log(`  could not be read: ${a.error}`);
          for (const w of a.windows ?? []) {
            const at = new Date(w.resetsAt ?? NaN);
            const resets = isNaN(at) ? w.resetsAt : at.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
            console.log(`  ${`${Math.round(w.leftPercent)}%`.padStart(4)} left  ${w.name}${resets ? `, resets ${resets}` : ""}`);
          }
        }
      });
    }
    case "start": {
      let model = flags.model;
      // Codex gets the catalog's current default; the others apply their own.
      if (!model && (flags.agent ?? codex.agentOf(flags.from)) === "codex") {
        const available = await listModels();
        model = available.find((candidate) => candidate.isDefault)?.id;
        if (!model) throw new Error("model catalog did not advertise a default model; pass -m explicitly");
      }
      const t = await codex.start({
        name,
        agent: flags.agent,
        provider: flags.provider,
        prompt: text(flags, words),
        cwd: flags.cwd,
        worktree: flags.worktree,
        from: flags.from,
        model,
        effort: flags.effort,
        mode: flags.mode,
        sandbox: flags.readOnly ? "read" : undefined,
        network: flags.net,
        addDirs: flags.addDir,
        images: flags.image,
        schema: schema(flags),
      });
      if (t.note) console.error(`note: ${t.note}`);
      if (flags.wait) return waitFor(t);
      const { mode, provider } = await t.status().catch(() => ({}));
      return out({ name: t.name, id: t.id, cwd: t.cwd, mode, provider }, (v) => console.log(`started ${v.name}  ${v.id}${v.mode ? `  (${v.mode})` : ""}\n  ${v.cwd}`));
    }
    case "ls": {
      const limit = flags.n && Number(flags.n);
      const archived = flags.faded ? true : limit ? false : "all";
      const all = await codex.list({ agent: flags.agent, archived, limit });
      const shown = archived === "all" ? all.filter(s => !s.archived) : all;
      const hidden = all.length - shown.length;
      out(shown, (v) => (v.length ? v.forEach(printStatus) : console.log(flags.faded ? "no faded threads" : "no threads")));
      if (hidden) console.error(`${hidden} faded; feat ls --faded shows them`);
      return;
    }
    // The plain words work too: they are what an agent tries first, and what Codex calls it.
    case "fade":
    case "archive":
    case "encore":
    case "unarchive": {
      const act = cmd === "fade" || cmd === "archive" ? codex.fade : codex.encore;
      if (!name) throw new Error(`name the threads or sessions to ${cmd}`);
      const done = [];
      for (const ref of [name, ...words]) {
        try { done.push(await act(ref)); }
        catch (err) { process.exitCode = 1; done.push({ name: ref, error: err.message }); }
      }
      return out(done, (v) => v.forEach((s) => (s.error ? console.error(`feat: ${s.name}: ${s.error}`) : console.log(`${s.changed ? "" : "already "}${s.archived ? "faded" : "back"}: ${s.title ?? s.name}`))));
    }
    case "show":
      return out(await codex.thread(name).peek(Number(flags.n ?? 15)), (v) => {
        printStatus(v);
        v.steps.forEach(st => console.log("  " + formatStep(st)));
      });
    case "events": {
      const page = await codex.thread(name).events({ after: flags.after, timeoutMs });
      if (flags.jsonl) return page.events.forEach(jsonLine);
      return out(page, ({ events, cursor }) => {
        for (const e of events) console.log(describeEvent(e));
        console.log(`cursor: ${cursor}`);
      });
    }
    case "wait":
      return waitFor(codex.thread(name));
    case "result":
      return out(await codex.thread(name).result(), printResult);
    case "steer":
      await codex.thread(name).steer(text(flags, words));
      return out({ steered: name }, () => console.log(`steered ${name}`));
    case "send": {
      if (flags.cwd) throw new Error("send keeps the thread's working directory. Use feat start with -C for a new thread.");
      const t = await codex.thread(name).send(text(flags, words), { schema: schema(flags), effort: flags.effort, model: flags.model, images: flags.image });
      if (t.note) console.error(`note: ${t.note}`);
      if (flags.wait) return waitFor(t);
      return out({ sent: name }, () => console.log(`new turn on ${name}`));
    }
    case "ask": {
      const answer = await codex.ask(name, text(flags, words), { model: flags.model, effort: flags.effort, schema: schema(flags), images: flags.image, ...(flags.timeout && { timeoutMs: duration(flags.timeout) }) });
      if (answer.state !== "completed") process.exitCode = 1;
      return out(answer, printAnswer);
    }
    case "stop": {
      const stopped = await codex.thread(name).interrupt();
      return out({ stopped }, () => console.log(stopped ? `interrupted ${name}` : `${name} was not running`));
    }
    case "diff":
      return console.log(codex.thread(name).diff({ stat: flags.stat }));
    case "forget":
      return out(codex.forget(name), (v) => console.log(`forgot ${v.name} (${v.agent} session ${v.id} remains)`));
    case "run":
      return runScript(flags, name);
    case "trace": {
      const after = Number(flags.after ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) throw new Error("trace --after requires a nonnegative sequence number");
      if (flags.html) {
        const { render } = await import("../scripts/build-site.mjs");
        const { replayLimits } = await import("../site/trace.mjs");
        const events = [];
        await trace(name, { after, onEvent(e) {
          if (events.length >= replayLimits.posts) throw new Error("Replay supports up to 512 posts. Use --after to select a shorter excerpt.");
          events.push(e);
        } });
        process.stdout.write(render({ name, events }));
        return;
      }
      const onEvent = flags.json ? undefined : flags.jsonl ? jsonLine : e => console.log(`#${e.seq}  ${e.actor}  ${e.topic}  ${JSON.stringify(e.body)}${e.refs.length ? "  ← " + e.refs.join(", ") : ""}`);
      const events = await trace(name, { after, onEvent });
      if (flags.json) console.log(JSON.stringify(events, null, 2));
      return;
    }
    case "report": {
      const file = await report({ text: text(flags, rest), thread: flags.thread });
      return out({ report: file }, () => console.log(`recorded ${file}`));
    }
    default:
      throw new Error(`unknown command ${cmd}\n\n${HELP}`);
  }
}

try {
  await main();
} catch (err) {
  console.error(`feat: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeConnection();
}
