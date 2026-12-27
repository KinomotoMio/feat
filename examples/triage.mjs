const TICKETS = {
  T1: { line: "A4", code: "if (Date.now() - tok.issuedAtMs > cfg.ttlSec) return 401;", log: "now-issuedAtMs=1000, ttlSec=300 -> 401", fixId: "F1" },
  T2: { line: "Q7", code: "await queue.ack(id); await db.commit(tx);", log: "crash between ack and commit -> job lost", fixId: "F2" },
  T3: { line: "G2", code: "rateLimit({ burst: 2, refillPerSec: 1 })", log: "6 concurrent retries -> 4x 503", fixId: "F3" },
};
const ALERT = { rule: "Deploy F3 before F2 (F2 raises retries 6x); deploy F1 before F3 (auth healthcheck)." };
const BUGS = { T1: "ms_vs_sec", T2: "ack_before_commit", T3: "burst_too_low" };

const prompt = `Incident triage. Use ONLY space_read, space_latest, space_post; call NO shell, file, or other tools.
Tickets: T1 (auth 401), T2 (dropped job), T3 (retry 503).
1. Claim one or two different unclaimed tickets, making sure all three get covered as a team via space_post(topic:"claim:T1|T2|T3", body:{}, expect:0). On CONFLICT, claim another.
2. Call space_read(after:lastSeenSeq,timeoutMs:15000) for host "evidence:T*", then for each ticket you won post "finding:T*" with body:{ticket,line,bug,fixId} (bug in ms_vs_sec|ack_before_commit|burst_too_low) and refs:[evidenceSeq].
3. Only diagnose your claimed tickets. Once all 3 findings exist, either peer posts topic:"plan" (expect:0) with body:{order:["F1","F2","F3"],rev:1} and refs:[3 finding seqs].
4. Wait via space_read(timeoutMs:15000) for "canary_alert", then update topic:"plan" via CAS (expect:prevPlanSeq) with body:{order:[...],rev:2} obeying the alert and refs:[prevPlanSeq,alertSeq].
5. Once plan rev:2 obeys canary_alert, post topic:"signoff" with body:{planSeq,order} and refs:[planSeq], then poll space_read up to 2x until both peers sign off. Return JSON {planSeq,order}.`;

const s = await space(`triage-${Date.now()}`, { maxMembers: 2, maxConcurrent: 2, maxPosts: 7, timeoutMs: 120_000 });
const ac = new AbortController();
const released = new Set();
let alerted = false;

const router = (async () => {
  try {
    for await (const ev of s.stream({ signal: ac.signal })) {
      const m = /^claim:(T[123])$/.exec(ev.topic);
      if (m && !released.has(m[1])) {
        released.add(m[1]);
        await s.post(`evidence:${m[1]}`, TICKETS[m[1]], { refs: [ev.seq] });
      }
      if (ev.topic === "plan" && !alerted) {
        alerted = true;
        await s.post("canary_alert", ALERT, { refs: [ev.seq] });
      }
    }
  } catch (err) { if (err.name !== "AbortError") throw err; }
})();

// The same brief and write capabilities for both peers. Only the host can
// publish evidence or the canary alert. Neither claim owner is predetermined.
const grant = { topics: ["plan", "signoff", ...Object.keys(TICKETS).flatMap(id => ["claim:" + id, "finding:" + id])] };
const began = Date.now();
let results;
try {
  await Promise.all(["alpha", "beta"].map(actor => s.start({
    actor, agent:"agy", model: process.env.FEAT_DEMO_MODEL ?? "gemini-4-neon-low",
    grant, prompt, cwd:process.env.FEAT_DEMO_CWD,
  })));
  results = await s.wait();
} finally {
  ac.abort();
  await router;
}
const { events } = await s.scan({limit:128});
const by = topic => events.filter(e => e.topic === topic);
const plans = by("plan"), [initial,final] = plans, [alert] = by("canary_alert");
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const participants = ["alpha","beta"];
const owners = new Set();
const findings = [];
const correct = Object.entries(TICKETS).every(([id,ticket]) => {
  const [claim] = by("claim:" + id), [evidence] = by("evidence:" + id), [finding] = by("finding:" + id);
  if (!claim || !evidence || !finding) return false;
  owners.add(claim.actor);
  findings.push(finding.seq);
  return by(claim.topic).length === 1 && claim.expect === 0 && evidence.refs.includes(claim.seq) &&
    by(finding.topic).length === 1 && finding.actor === claim.actor && finding.refs.includes(evidence.seq) &&
    finding.body.line === ticket.line && finding.body.bug === BUGS[id] && finding.body.fixId === ticket.fixId;
});
const checks = {
  bothClaimed: participants.every(p=>owners.has(p)),
  diagnosesAndEvidence: correct,
  firstPlan: initial?.expect === 0 && equal(initial.body.order,["F1","F2","F3"]) && findings.every(n=>initial.refs.includes(n)),
  revisedAfterAlert: plans.length === 2 && alert?.seq > initial.seq && final.seq > alert.seq &&
    final.expect === initial.seq && final.refs.includes(alert.seq) && final.refs.includes(initial.seq),
  order: equal(final?.body.order,["F1","F3","F2"]),
  bothSignedOff: !!final && participants.every(a=>by("signoff").some(e=>e.actor === a && e.refs.includes(final.seq) && e.body.planSeq === final.seq)),
  withinBudget: participants.every(a=>events.filter(e=>e.actor === a).length <= 7) && Date.now()-began <= 120000 &&
    results.every(r=>r.state === "completed" && !r.commands.length && !r.filesChanged.length),
};
return {space:s.name,elapsedMs:Date.now()-began,checks,passed:Object.values(checks).every(Boolean),events};
