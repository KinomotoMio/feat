// The CLI and installed skill read the same task-specific references.
import { readFileSync } from "node:fs";

const guides = {
  start: ["start", "Decide what to delegate and how to follow a running turn"],
  run: ["scripting", "React to events, compare results or work with existing threads"],
  repl: ["repl", "Keep live work open while you decide what to do next"],
  group: ["group", "Define tools, invite participants and test the rules offline"],
  space: ["space", "Share an ordered journal with durable evidence"],
  agents: ["agents", "Check provider capabilities and permission boundaries"],
  sessions: ["sessions", "Find, question or continue an earlier session"],
  images: ["image-generation", "Generate or edit images with a supported agent"],
};

export function guide(topic) {
  if (!topic) return Object.entries(guides).map(([name, [, summary]]) =>
    `feat guide ${name.padEnd(10)} ${summary}`).join("\n") + "\n";
  topic = Object.entries(guides).find(([, [file]]) => file === topic)?.[0] ?? topic;
  if (!Object.hasOwn(guides, topic)) throw new Error(`unknown guide ${topic}. Run feat guide for topics`);
  if (topic === "start")
    return readFileSync(new URL("../skills/feat/SKILL.md", import.meta.url), "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\s+/, "");
  return readFileSync(new URL(`../skills/feat/references/${guides[topic][0]}.md`, import.meta.url), "utf8");
}
