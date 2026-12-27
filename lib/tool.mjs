// A small closed schema for Code Mode. Discovery and dispatch use the same
// snapshot. Values are JSON data, never source, commands or actor identity.
const identifier = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const types = ["string", "integer", "number", "boolean", "object", "array"];

function field(type) {
  if (Array.isArray(type) && type.length && type.every(item => typeof item === "string"))
    return { type: "string", enum: [...new Set(type)] };
  if (types.includes(type)) return { type };
  if (typeof type === "string" && type.endsWith("[]") && types.includes(type.slice(0, -2)))
    return { type: "array", items: { type: type.slice(0, -2) } };
  throw new Error("use a JSON type, a typed array like string[], or a list of allowed strings");
}

function valid(schema, value) {
  switch (schema.type) {
    case "array": return Array.isArray(value) && (!schema.items || value.every(item => valid(schema.items, item)));
    case "object": return !!value && typeof value === "object" && !Array.isArray(value);
    case "integer": return Number.isSafeInteger(value);
    case "number": return Number.isFinite(value);
    case "string": return typeof value === "string" && (!schema.enum || schema.enum.includes(value));
    case "boolean": return typeof value === "boolean";
    default: return false;
  }
}

export function defineTool(name, { description = name, schema = {}, manual = false, run, ...rest } = {}) {
  if (typeof name !== "string" || !identifier.test(name)) throw new Error("use a tool name of 1–32 letters, digits or underscores starting with a letter");
  if (Object.keys(rest).length) throw new Error(`unknown option for ${name}: ${Object.keys(rest)[0]}`);
  if (typeof manual !== "boolean" || (manual ? run !== undefined : typeof run !== "function"))
    throw new Error(`${name} requires a run function or manual: true`);
  if (typeof description !== "string" || !description.trim()) throw new Error("expected a tool description");
  if (!valid({ type: "object" }, schema)) throw new Error("expected a schema object");
  const properties = Object.create(null);
  const required = [];
  for (const [key, type] of Object.entries(schema)) {
    const optional = key.endsWith("?");
    const fieldName = optional ? key.slice(0, -1) : key;
    if (!identifier.test(fieldName) || Object.hasOwn(properties, fieldName)) throw new Error(`invalid or duplicate field ${fieldName}`);
    properties[fieldName] = field(type);
    if (!optional) required.push(fieldName);
  }
  const inputSchema = { type: "object", properties, required, additionalProperties: false };
  return {
    definition: { name, description, inputSchema },
    run, manual,
    check(args) {
      if (Object.keys(args).some(key => !Object.hasOwn(properties, key))) return "unexpected argument";
      for (const key of required) if (!Object.hasOwn(args, key)) return `missing argument ${key}`;
      for (const [key, value] of Object.entries(args)) if (!valid(properties[key], value)) return `invalid argument ${key}`;
    },
  };
}

// Materialize once, so getters and custom serializers cannot change a result
// between the size check and the write to the owner pipe.
export function toolResult(value) {
  const json = JSON.stringify(value);
  if (!json?.startsWith("{") || Buffer.byteLength(json) > 65536)
    throw new Error("expected a JSON object of at most 64 KiB");
  return JSON.parse(json);
}
