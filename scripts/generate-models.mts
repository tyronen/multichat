import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Decimal from "decimal.js";
import { format, resolveConfig } from "prettier";
import { z } from "zod";
import { REASONING_EFFORTS, type ModelDefinition, type ReasoningEffort } from "../lib/model-spec";

const CATALOGUE_URL = "https://openrouter.ai/api/v1/models";
const MODELS_FILE = new URL("../models.txt", import.meta.url);
const OUTPUT_FILE = new URL("../lib/models.generated.ts", import.meta.url);

// Keep owner answers short enough that a runaway generation cannot spend the whole turn budget.
const MAX_OUTPUT_TOKENS = 8192;

const rate = z.string().refine((value) => {
  try {
    const parsed = new Decimal(value);
    return parsed.isFinite() && parsed.gte(0);
  } catch {
    return false;
  }
});

const catalogueEntry = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  context_length: z.number().int().positive(),
  pricing: z.object({
    prompt: rate,
    completion: rate,
    input_cache_read: rate.optional(),
  }),
  top_provider: z
    .object({ max_completion_tokens: z.number().int().positive().nullish() })
    .nullish(),
  reasoning: z
    .object({
      mandatory: z.boolean().optional(),
      supported_efforts: z.array(z.string()).optional(),
      default_effort: z.string().nullish(),
    })
    .nullish(),
});

const catalogue = z.object({ data: z.array(z.unknown()) });

function perMillion(value: string, id: string, field: string) {
  const amount = new Decimal(value);
  if (!amount.isFinite() || amount.isNegative())
    throw new Error(`Invalid ${field} price for ${id}`);
  return amount.times(1_000_000).toNumber();
}

function splitName(rawName: string, id: string) {
  const separator = rawName.indexOf(": ");
  if (separator === -1) return { provider: id.replace(/^~/, "").split("/")[0], name: rawName };
  return { provider: rawName.slice(0, separator), name: rawName.slice(separator + 2) };
}

function reasoningEntry(raw: z.infer<typeof catalogueEntry>, id: string) {
  const efforts = raw.reasoning?.supported_efforts ?? [];
  for (const effort of efforts)
    if (!REASONING_EFFORTS.includes(effort as ReasoningEffort))
      throw new Error(`Unknown reasoning effort "${effort}" for ${id}`);
  const defaultEffort = raw.reasoning?.default_effort ?? null;
  if (defaultEffort !== null && !efforts.includes(defaultEffort))
    throw new Error(`Default reasoning effort "${defaultEffort}" is not supported by ${id}`);
  return {
    reasoningMandatory: raw.reasoning?.mandatory ?? false,
    reasoningEfforts: efforts as ReasoningEffort[],
    defaultReasoningEffort: defaultEffort as ReasoningEffort | null,
  };
}

function definition(raw: z.infer<typeof catalogueEntry>): ModelDefinition {
  const { provider, name } = splitName(raw.name, raw.id);
  const inputPricePerMillion = perMillion(raw.pricing.prompt, raw.id, "input");
  return {
    id: raw.id,
    name,
    provider,
    description: raw.description ?? "",
    ...reasoningEntry(raw, raw.id),
    inputPricePerMillion,
    cachedInputPricePerMillion: raw.pricing.input_cache_read
      ? perMillion(raw.pricing.input_cache_read, raw.id, "cached input")
      : inputPricePerMillion,
    outputPricePerMillion: perMillion(raw.pricing.completion, raw.id, "output"),
    maxOutput: Math.min(
      MAX_OUTPUT_TOKENS,
      raw.top_provider?.max_completion_tokens ?? MAX_OUTPUT_TOKENS,
    ),
    context: raw.context_length,
  };
}

function literal(model: ModelDefinition) {
  return [
    "  {",
    `    id: ${JSON.stringify(model.id)},`,
    `    name: ${JSON.stringify(model.name)},`,
    `    provider: ${JSON.stringify(model.provider)},`,
    `    description: ${JSON.stringify(model.description)},`,
    `    reasoningMandatory: ${model.reasoningMandatory},`,
    `    reasoningEfforts: [${model.reasoningEfforts.map((effort) => JSON.stringify(effort)).join(", ")}],`,
    `    defaultReasoningEffort: ${model.defaultReasoningEffort ? JSON.stringify(model.defaultReasoningEffort) : "null"},`,
    `    inputPricePerMillion: ${JSON.stringify(model.inputPricePerMillion)},`,
    `    cachedInputPricePerMillion: ${JSON.stringify(model.cachedInputPricePerMillion)},`,
    `    outputPricePerMillion: ${JSON.stringify(model.outputPricePerMillion)},`,
    `    maxOutput: ${model.maxOutput},`,
    `    context: ${model.context},`,
    "  },",
  ].join("\n");
}

async function modelIds() {
  const text = await readFile(MODELS_FILE, "utf8");
  const ids = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  if (!ids.length) throw new Error("models.txt lists no model IDs");
  if (new Set(ids).size !== ids.length) throw new Error("models.txt lists a duplicate model ID");
  return ids;
}

async function catalogueEntries() {
  const response = await fetch(CATALOGUE_URL, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`OpenRouter catalogue returned HTTP ${response.status}`);
  const parsed = catalogue.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error("OpenRouter catalogue returned an unexpected response");
  return parsed.data.data;
}

async function main() {
  const ids = await modelIds();
  const entries = await catalogueEntries();
  const byId = new Map<string, unknown>();
  for (const entry of entries)
    if (entry && typeof entry === "object" && "id" in entry && typeof entry.id === "string")
      byId.set(entry.id, entry);

  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) throw new Error(`OpenRouter no longer lists: ${missing.join(", ")}`);

  const models = ids.map((id) => definition(catalogueEntry.parse(byId.get(id))));
  const raw = [
    "// Generated by `npm run models:generate` from models.txt and",
    `// ${CATALOGUE_URL}. Do not edit by hand.`,
    "",
    'import type { ModelDefinition } from "./model-spec";',
    "",
    "export const MODEL_DEFINITIONS: ModelDefinition[] = [",
    ...models.map(literal),
    "];",
    "",
  ].join("\n");
  const options = await resolveConfig(fileURLToPath(OUTPUT_FILE));
  const source = await format(raw, { ...options, parser: "typescript" });
  const current = await readFile(OUTPUT_FILE, "utf8").catch(() => "");
  if (current === source) {
    console.log(`models.txt is up to date (${models.length} models)`);
    return;
  }
  await writeFile(OUTPUT_FILE, source);
  console.log(`Generated ${models.length} models in lib/models.generated.ts`);
}

await main();
