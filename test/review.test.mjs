import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Group } from "../examples/snippets/join.js";
import { runCode } from "../lib/script.mjs";

const script = fs.readFileSync(new URL("../examples/review.mjs", import.meta.url), "utf8");
const snippet = fs.readFileSync(new URL("../examples/snippets/join.js", import.meta.url), "utf8");
const claim = {
  kind: "claim", line: 13, quote: "Promise.allSettled(this.joining)",
  trigger: "one rejected start", impact: "wait rejects",
};
const check = {
  kind: "check", verdict: "agree", input: "one admitted and one rejected",
  expected: "returns admitted result", actual: "rejection",
};
const ok = { state: "completed", filesChanged: [], commands: [] };

async function review(posts, { prompt = snippet, other = ok } = {}) {
  const events = posts.map(([actor, body, refs = []], i) => ({ actor, body, refs, seq: i + 1 }));
  const output = [];
  let closed = false, cwd;
  const fake = {
    name: "fixture", deadline: Date.now() + 150_000,
    start(opts) {
      assert.equal(opts.sandbox, "read");
      assert.equal(opts.agent, "agy");
      assert.equal(opts.prompt.includes(prompt.split("\n")[0]), true);
      cwd = opts.cwd;
      assert.deepEqual(fs.readdirSync(cwd), []);
      return { name: opts.actor };
    },
    close() { closed = true; },
  };
  await runCode(script, {
    input: { prompt }, signal: new AbortController().signal,
    space: async (_, limits) => {
      assert.deepEqual(limits, { maxMembers: 2, maxConcurrent: 2, maxPosts: 5, timeoutMs: 150000 });
      return fake;
    },
    async *watch() {
      yield { source: "thread:a", event: { kind: "started" } };
      for (const event of events) yield { source: "space:fixture", event };
      yield { source: "thread:a", event: { kind: "result", result: ok } };
      if (other) yield { source: "thread:b", event: { kind: "result", result: other } };
    },
    emit: t => output.push(t),
  });
  assert.equal(closed, true);
  assert.equal(fs.existsSync(cwd), false);
  assert.match(output[0], /Starting/);
  assert.match(output[1], /joined/);
  assert.match(output.at(-2), /finished/);
  const fences = output.join("").split("```");
  assert.equal(fences.length, 3);
  return JSON.parse(fences[1].replace(/^json\n/, ""));
}

test("review counts only a cross-check of the precise claim, even on the same line", async () => {
  const result = await review([
    ["a", claim], ["b", claim], ["b", check, [1]],
    ["a", { kind: "question", text: "What about ``` in a snippet?" }],
  ]);
  assert.deepEqual(result.findings.map(f => f.status), ["corroborated", "unverified"]);
  assert.deepEqual(result.findings[0].checks.map(c => c.seq), [3]);
  assert.equal(result.questions[0].text, "What about ``` in a snippet?");
  assert.equal(result.complete, true);
});

test("review retains contradictions and downgrades partial runs", async () => {
  const a = await review([["a", claim], ["b", check, [1]], ["b", { ...check, verdict: "dispute" }, [1]]]);
  assert.equal(a.findings[0].status, "contested");
  const b = await review([["a", claim], ["b", check, [1]]], { other: { ...ok, state: "failed" } });
  assert.equal(b.complete, false);
  assert.equal(b.findings[0].status, "unverified");
  const partial = await review([["a", claim], ["b", check, [1]]], { other: null });
  assert.equal(partial.complete, false);
  assert.equal(partial.finished, 1);
  assert.equal(partial.findings[0].status, "unverified");
});

test("review rejects missing evidence, self-ratification and fabricated lines", async () => {
  const report = await review([
    ["a", claim], ["a", check, [1]], ["b", check, [2]], ["b", { ...claim, line: 12 }],
    ["b", { ...claim, quote: "madeUp()" }], ["b", check, [1, 2]], ["b", { ...check, actual: check.expected }, [1]],
  ]);
  assert.deepEqual(report.rejected, [2, 3, 4, 5, 6, 7]);
  assert.equal(report.complete, false);
  assert.equal(report.findings[0].status, "unverified");
});

test("review bounds input before starting any participants", async () => {
  await assert.rejects(review([], { prompt: " " }), /8 KiB/);
  await assert.rejects(review([], { prompt: "甲".repeat(3000) }), /8 KiB/);
});

// Run our checked-in reduction, never code or inputs supplied by an agent.
// The trace's first hand simulation leaves an important scheduling gap.
test("the recorded review identifies a real bug, but only with a sufficiently late second admission", async () => {
  const trace = JSON.parse(fs.readFileSync(new URL("../examples/traces/review.json", import.meta.url), "utf8"));
  const report = await review(trace.map(e => [e.actor, e.body, e.refs]));
  assert.deepEqual(report.findings.map(f => f.status), ["corroborated", "corroborated"]);

  async function exercise(later) {
    const group = new Group();
    let rejectFirst, resolveSecond;
    const first = group.start(() => new Promise((_, reject) => { rejectFirst = reject; })).catch(() => {});
    const waiting = group.wait();
    const second = group.start(() => new Promise(resolve => { resolveSecond = resolve; }));
    rejectFirst(new Error("no admission"));
    if (later) await new Promise(resolve => setImmediate(resolve));
    resolveSecond({ done: Promise.resolve("ok") });
    await Promise.all([first, second]);
    assert.equal(group.members.length, 1);
    return waiting;
  }

  assert.deepEqual(await exercise(false), ["ok"]); // both promises settle in one turn
  assert.deepEqual(await exercise(true), []); // reproduces the missed member
});
