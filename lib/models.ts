import Decimal from "decimal.js";

// Checked-in USD per million token rates from https://openrouter.ai/api/v1/models.
// Catalogue checked 2026-10-20; base advertised rates, excluding tool/cache-write fees.
// The server independently checks live pricing before each paid request.
// Keep OpenRouter's leading '~' on family aliases so they track the latest model.
export const MODEL_PRICE_INPUT_OUTPUT_RATIO = 3.48;
export const MODEL_PRICE_CACHE_HIT_RATE = 0.539;

interface TokenPrices {
  inputPricePerMillion: number;
  cachedInputPricePerMillion: number;
  outputPricePerMillion: number;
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
  "Estimated USD per million total input + output tokens: 3.48:1 input/output ratio, 53.9% input cache hits. Prices checked 20 October 2026; excludes tool and cache-write fees. Actual charges vary by provider, context and time.";

export const MODELS = [
  {
    id: "~z-ai/glm-latest",
    name: "GLM Latest",
    provider: "Z.ai",
    description: "Latest GLM model",
    inputPricePerMillion: 0.079,
    cachedInputPricePerMillion: 0.055,
    outputPricePerMillion: 1.4,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "meta/muse-spark-1.3-contributor",
    name: "Muse Spark 1.3 Contributor",
    provider: "Meta",
    description: "Cost-efficient multimodal reasoning",
    inputPricePerMillion: 0.1,
    cachedInputPricePerMillion: 0.002,
    outputPricePerMillion: 0.2,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "~deepseek/deepseek-pro-latest",
    name: "DeepSeek Pro Latest",
    provider: "DeepSeek",
    description: "Latest DeepSeek Pro model",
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
    inputPricePerMillion: 0.239,
    cachedInputPricePerMillion: 0.21,
    outputPricePerMillion: 11.936,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "xiaomi/mimo-v2.6-pro",
    name: "MiMo v2.6 Pro",
    provider: "Xiaomi",
    description: "Latest MiMo Pro version",
    inputPricePerMillion: 0.435,
    cachedInputPricePerMillion: 0.0036,
    outputPricePerMillion: 0.87,
    maxOutput: 8192,
    context: 1050000,
  },
  {
    id: "google/gemini-3.8-flash",
    name: "Gemini 3.8 Flash",
    provider: "Google",
    description: "Fast reasoning and software engineering",
    inputPricePerMillion: 0.825,
    cachedInputPricePerMillion: 0.0825,
    outputPricePerMillion: 4.125,
    maxOutput: 8192,
    context: 1048576,
  },
  {
    id: "qwen/qwen3.8-max-0902",
    name: "Qwen 3.8 Max 0902",
    provider: "Qwen",
    description: "September 2 snapshot of Qwen 3.8 Max",
    inputPricePerMillion: 2,
    cachedInputPricePerMillion: 0.25,
    outputPricePerMillion: 6,
    maxOutput: 8192,
    context: 1000000,
  },
  {
    id: "qwen/qwen3.8-flash",
    name: "Qwen 3.8 Flash",
    provider: "Qwen",
    description: "Multimodal reasoning and coding assistance",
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
    inputPricePerMillion: 0.07,
    cachedInputPricePerMillion: 0.008,
    outputPricePerMillion: 0.5,
    maxOutput: 8192,
    context: 1048576,
  },
]
  .map((model) => ({
    ...model,
    estimatedPricePerMillion: blendedPricePerMillion(model).toNumber(),
  }))
  .sort((a, b) => a.estimatedPricePerMillion - b.estimatedPricePerMillion);
export const DEFAULT_MODEL = MODELS[0].id;
export function modelFor(id: string) {
  return MODELS.find((m) => m.id === id);
}
