// No API keys or model calls. Try a first claim and a conflicting one.
const s = await space(`hello-${Date.now()}`);
const first = await s.post("claim", { task: "fix queue" }, { expect: 0 });
try {
  await s.post("claim", { task: "duplicate" }, { expect: 0 });
} catch (error) {
  if (error.code !== "CONFLICT") throw error;
  await s.post("next", { task: "check retries" }, { refs: [first.seq] });
}
return (await s.scan()).events;
