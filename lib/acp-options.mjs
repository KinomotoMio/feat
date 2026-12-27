// ACP v1 session options may use a provider-specific id and grouped choices.
// Do not guess a model, invoke a slash command, or change permission modes.
import path from "node:path";
import { connectAcp } from "./acp.mjs";
import { providerFor } from "./config.mjs";
import { requireDirectory } from "./store.mjs";

function select(session, category) {
  const options = session.configOptions ?? [];
  const field = options.find(o => o.category === category) ?? options.find(o => !o.category && o.id === category);
  if (field && (!field.type || field.type === "select")) {
    return {
      id: field.id, current: field.currentValue,
      choices: (field.options ?? []).flatMap(item => item.options ?? [item]),
    };
  }
  // Older ACP adapters only expose the experimental SessionModelState.
  if (category === "model" && session.models?.availableModels) {
    return {
      legacy: true, current: session.models.currentModelId,
      choices: session.models.availableModels.map(m => ({ ...m, value: m.modelId })),
    };
  }
}

export async function configure(client, sessionId, session, { provider, model, effort }) {
  for (const [category, value] of [["model", model], ["thought_level", effort]]) {
    if (value == null) continue;
    const field = select(session, category);
    if (!field) throw new Error(`${provider} did not advertise a selectable ${category}. Configure it in the provider command or omit ${category === "model" ? "-m" : "-e"}.`);
    if (!field.choices.some(item => item.value === value)) {
      const hint = category === "model" ? `see feat models --agent ${provider}` : "choose " + field.choices.map(item => item.value).join(", ");
      throw new Error(`${provider} has no ${category} ${value}. ${hint}`);
    }
    if (field.current === value) continue;
    if (field.legacy) {
      await client.request("session/set_model", { sessionId, modelId: value });
    } else {
      const reply = await client.request("session/set_config_option", { sessionId, configId: field.id, value });
      // Changing the model can replace the entire set of effort choices.
      if (reply.configOptions) session = { ...session, configOptions: reply.configOptions };
      const applied = reply.configOptions && select(reply, category)?.current;
      if (applied != null && applied !== value) throw new Error(`${provider} did not apply ${category} ${value}`);
    }
  }
}

// The model catalog belongs to a session, not the initialize response.
// Open an empty one only when the caller explicitly requests model discovery.
export async function listProviderModels(name, directory) {
  const cwd = path.resolve(directory ?? ".");
  requireDirectory(cwd, "Use -C to select an existing directory.");
  const { command, args } = providerFor(name);
  const client = await connectAcp(command, args, { cwd });
  let session;
  try {
    session = await client.request("session/new", { cwd, mcpServers: [] });
    const model = select(session, "model");
    if (!model) throw new Error(`${name} did not advertise a model catalog. Use its configured default.`);
    return model.choices.map(item => ({
      id: item.value, displayName: item.name, description: item.description, isDefault: item.value === model.current,
    }));
  } finally {
    if (session?.sessionId && client.capabilities.sessionCapabilities?.close)
      await client.request("session/close", { sessionId: session.sessionId }, 5000).catch(() => {});
    await client.close();
  }
}
