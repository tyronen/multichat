import Decimal from "decimal.js";

// Checked-in USD per million token rates from https://openrouter.ai/api/v1/models.
// Catalogue checked 2026-10-20; Kimi K3.1 Pro added/checked 2026-10-29.
// Requested replacements/additions checked 2026-11-16.
// Base advertised rates, excluding tool/cache-write fees.
// The server independently checks live pricing before each paid request.
// Keep OpenRouter's leading '~' on family aliases so they track the latest model.
export const MODEL_PRICE_INPUT_OUTPUT_RATIO = 3.48;
export const MODEL_PRICE_CACHE_HIT_RATE = 0.539;

interface TokenPrices {
  inputPricePerMillion: number;
  cachedInputPricePerMillion: number;
  outputPricePerMillion: number;
}

export const REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export const REASONING_OPTIONS = [...REASONING_EFFORTS, "off", "on"] as const;
export type ReasoningOption = (typeof REASONING_OPTIONS)[number];

interface ModelDefinition extends TokenPrices {
  id: string;
  name: string;
  provider: string;
  description: string;
  maxOutput: number;
  context: number;
  reasoningMandatory: boolean;
  reasoningEfforts: ReasoningEffort[];
  defaultReasoningEffort: ReasoningEffort | null;
}

// Price per million total (input + output) tokens for the owner's observed mix.
export function blendedPricePerMillion(prices: TokenPrices) {
  const input = new Decimal(prices.inputPricePerMillion)
    .times(new Decimal(1).minus(MODEL_PRICE_CACHE_HIT_RATE))
    .plus(new Decimal(prices.cachedInputPricePerMillion).times(MODEL_PRICE_CACHE_HIT_RATE));
  return input
    .times(MODEL_PRICE_INPUT_OUTPUT_RATIO)
    .plus(prices.outputPricePerMillion)
    .div(new Decimal(MODEL_PRICE_INPUT_OUTPUT_RATIO).plus(1));
}

export const MODEL_PRICE_DESCRIPTION =
  "Estimated USD per million total input + output tokens: 3.48:1 input/output ratio, 53.9% input cache hits. Prices checked 20 October 2026 (Kimi K3.1 Pro: 29 October; November additions/replacements: 16 November); excludes tool and cache-write fees. Actual charges vary by provider, context and time.";

// Reasoning metadata checked 29 October 2026 at https://openrouter.ai/api/v1/models.
// Requested replacements/additions checked 16 November 2026.
// Preserve OpenRouter's supported_efforts order and default_effort values.
// An empty list/null default means no discrete efforts are advertised, not no reasoning.
// Family aliases can change capabilities when their target model changes.
const MODEL_DEFINITIONS: ModelDefinition[] = [
  {
    id: "~z-ai/glm-latest",
    name: "GLM Latest",
    provider: "Z.ai",
    description: "Latest GLM model",
    reasoningMandatory: true,
    reasoningEfforts: ["max", "high", "low"],
    defaultReasoningEffort: "max",
    inputPricePerMillion: 0.079,
    cachedInputPricePerMillion: 0.055,
    outputPricePerMillion: 1.4,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "meta/muse-spark-1.3",
    name: "Muse Spark 1.3",
    provider: "Meta",
    description: "Multimodal reasoning and extended agent workflows",
    reasoningMandatory: true,
    reasoningEfforts: ["max", "xhigh", "high", "medium", "low", "minimal"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 1.25,
    cachedInputPricePerMillion: 0.15,
    outputPricePerMillion: 4.25,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "~deepseek/deepseek-pro-latest",
    name: "DeepSeek Pro Latest",
    provider: "DeepSeek",
    description: "Latest DeepSeek Pro model",
    reasoningMandatory: false,
    reasoningEfforts: ["max", "high", "low", "none"],
    defaultReasoningEffort: "high",
    inputPricePerMillion: 0.1307,
    cachedInputPricePerMillion: 0.13,
    outputPricePerMillion: 8,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "moonshotai/kimi-k3",
    name: "Kimi K3",
    provider: "MoonshotAI",
    description: "Multimodal reasoning and knowledge work",
    reasoningMandatory: false,
    reasoningEfforts: ["max", "high", "low", "none"],
    defaultReasoningEffort: "max",
    inputPricePerMillion: 0.239,
    cachedInputPricePerMillion: 0.21,
    outputPricePerMillion: 11.936,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "moonshotai/kimi-k3.1-pro",
    name: "Kimi K3.1 Pro",
    provider: "MoonshotAI",
    description: "Multimodal reasoning and long-horizon knowledge work",
    reasoningMandatory: false,
    reasoningEfforts: ["max", "high", "low", "none"],
    defaultReasoningEffort: "max",
    inputPricePerMillion: 2,
    cachedInputPricePerMillion: 0.2,
    outputPricePerMillion: 10,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "xiaomi/mimo-v2.6-pro",
    name: "MiMo v2.6 Pro",
    provider: "Xiaomi",
    description: "Latest MiMo Pro version",
    reasoningMandatory: false,
    reasoningEfforts: [],
    defaultReasoningEffort: null,
    inputPricePerMillion: 0.435,
    cachedInputPricePerMillion: 0.0036,
    outputPricePerMillion: 0.87,
    maxOutput: 8192,
    context: 1050000,
  },
  {
    id: "google/gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    provider: "Google",
    description: "Efficient reasoning, coding and agent workflows",
    reasoningMandatory: true,
    reasoningEfforts: ["xhigh", "high", "medium", "low"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 1.5,
    cachedInputPricePerMillion: 0.075,
    outputPricePerMillion: 7.5,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "qwen/qwen4-max",
    name: "Qwen4 Max",
    provider: "Qwen",
    description: "Flagship multimodal reasoning and coding",
    reasoningMandatory: false,
    reasoningEfforts: ["xhigh", "high", "low", "none"],
    defaultReasoningEffort: "high",
    inputPricePerMillion: 1.425,
    cachedInputPricePerMillion: 0.07125,
    outputPricePerMillion: 4.275,
    maxOutput: 8192,
    context: 1000000,
  },
  {
    id: "qwen/qwen3.8-flash",
    name: "Qwen 3.8 Flash",
    provider: "Qwen",
    description: "Multimodal reasoning and coding assistance",
    reasoningMandatory: false,
    reasoningEfforts: [],
    defaultReasoningEffort: null,
    inputPricePerMillion: 0.15,
    cachedInputPricePerMillion: 0.016,
    outputPricePerMillion: 0.47,
    maxOutput: 8192,
    context: 1000000,
  },
  {
    id: "~anthropic/claude-sonnet-latest",
    name: "Claude Sonnet Latest",
    provider: "Anthropic",
    description: "Latest Claude Sonnet model",
    reasoningMandatory: true,
    reasoningEfforts: ["max", "xhigh", "high", "medium", "low"],
    defaultReasoningEffort: "high",
    inputPricePerMillion: 2,
    cachedInputPricePerMillion: 0.1,
    outputPricePerMillion: 10,
    maxOutput: 8192,
    context: 1000000,
  },
  {
    id: "google/gemini-4-argon",
    name: "Gemini 4 Argon",
    provider: "Google",
    description: "Flagship reasoning and software engineering",
    reasoningMandatory: true,
    reasoningEfforts: ["high", "medium", "low"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 2,
    cachedInputPricePerMillion: 0.1,
    outputPricePerMillion: 10,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "xiaomi/mimo-v2.6-flash",
    name: "MiMo v2.6 Flash",
    provider: "Xiaomi",
    description: "MiMo Flash model",
    reasoningMandatory: false,
    reasoningEfforts: [],
    defaultReasoningEffort: null,
    inputPricePerMillion: 0.14,
    cachedInputPricePerMillion: 0.0028,
    outputPricePerMillion: 0.28,
    maxOutput: 8192,
    context: 1050000,
  },
  {
    id: "~z-ai/glm-flash-latest",
    name: "GLM Flash Latest",
    provider: "Z.ai",
    description: "Latest GLM Flash model",
    reasoningMandatory: true,
    reasoningEfforts: ["max", "high", "low"],
    defaultReasoningEffort: "max",
    inputPricePerMillion: 0.048,
    cachedInputPricePerMillion: 0.006,
    outputPricePerMillion: 0.16,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "~deepseek/deepseek-flash-latest",
    name: "DeepSeek Flash Latest",
    provider: "DeepSeek",
    description: "Latest DeepSeek Flash model",
    reasoningMandatory: false,
    reasoningEfforts: ["max", "high", "low", "none"],
    defaultReasoningEffort: "high",
    inputPricePerMillion: 0.07,
    cachedInputPricePerMillion: 0.008,
    outputPricePerMillion: 0.5,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "meta/muse-ember",
    name: "Muse Ember",
    provider: "Meta",
    description: "Efficient reasoning, coding and tool use",
    reasoningMandatory: true,
    reasoningEfforts: ["max", "xhigh", "high", "medium", "low", "minimal"],
    defaultReasoningEffort: "max",
    inputPricePerMillion: 0.1,
    cachedInputPricePerMillion: 0.004,
    outputPricePerMillion: 0.5,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "google/gemini-4-carbon",
    name: "Gemini 4 Carbon",
    provider: "Google",
    description: "Frontier reasoning, coding and agent workflows",
    reasoningMandatory: true,
    reasoningEfforts: ["high", "medium", "low"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 2.0,
    cachedInputPricePerMillion: 0.1,
    outputPricePerMillion: 10.0,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "~openai/gpt-sol-latest",
    name: "GPT Sol Latest",
    provider: "OpenAI",
    description: "Latest GPT Sol model",
    reasoningMandatory: true,
    reasoningEfforts: ["max", "xhigh", "high", "medium", "low"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 2.0,
    cachedInputPricePerMillion: 0.1,
    outputPricePerMillion: 10.0,
    maxOutput: 8192,
    context: 1050000,
  },
  {
    id: "~openai/gpt-terra-latest",
    name: "GPT Terra Latest",
    provider: "OpenAI",
    description: "Latest GPT Terra model",
    reasoningMandatory: false,
    reasoningEfforts: ["max", "xhigh", "high", "medium", "low", "none"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 1.0,
    cachedInputPricePerMillion: 0.05,
    outputPricePerMillion: 5.0,
    maxOutput: 8192,
    context: 1050000,
  },
  {
    id: "~openai/gpt-luna-latest",
    name: "GPT Luna Latest",
    provider: "OpenAI",
    description: "Latest GPT Luna model",
    reasoningMandatory: false,
    reasoningEfforts: ["max", "xhigh", "high", "medium", "low", "none"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 0.1,
    cachedInputPricePerMillion: 0.01,
    outputPricePerMillion: 0.5,
    maxOutput: 8192,
    context: 1050000,
  },
  {
    id: "~anthropic/claude-haiku-latest",
    name: "Claude Haiku Latest",
    provider: "Anthropic",
    description: "Latest Claude Haiku model",
    reasoningMandatory: false,
    reasoningEfforts: ["max", "xhigh", "high", "medium", "low", "none"],
    defaultReasoningEffort: "medium",
    inputPricePerMillion: 0.1,
    cachedInputPricePerMillion: 0.01,
    outputPricePerMillion: 0.5,
    maxOutput: 8192,
    context: 1000000,
  },
];

export const MODELS = MODEL_DEFINITIONS.map((model) => ({
  ...model,
  estimatedPricePerMillion: blendedPricePerMillion(model).toNumber(),
})).sort((a, b) => a.estimatedPricePerMillion - b.estimatedPricePerMillion);
export const DEFAULT_MODEL = MODELS[0].id;
export function modelFor(id: string) {
  return MODELS.find((m) => m.id === id);
}

// UI order is ascending; optional reasoning always includes a disable choice.
export function reasoningOptionsFor(id: string): ReasoningOption[] {
  const model = modelFor(id);
  if (!model) return [];
  if (!model.reasoningEfforts.length) return model.reasoningMandatory ? ["on"] : ["off", "on"];
  return REASONING_EFFORTS.filter((effort) =>
    effort === "none" ? !model.reasoningMandatory : model.reasoningEfforts.includes(effort),
  );
}

export function reasoningConfig(option: ReasoningOption) {
  if (option === "none" || option === "off") return { enabled: false };
  if (option === "on") return { enabled: true };
  return { effort: option };
}
