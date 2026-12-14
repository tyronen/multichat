import Decimal from "decimal.js";
import { MODEL_DEFINITIONS } from "./models.generated";
import { REASONING_EFFORTS, type ReasoningOption, type TokenPrices } from "./model-spec";

export {
  REASONING_EFFORTS,
  REASONING_OPTIONS,
  type ModelDefinition,
  type ReasoningEffort,
  type ReasoningOption,
} from "./model-spec";

// Owner's observed token mix from experimentation. These drive the picker estimate only;
// the server independently checks live pricing before every paid request.
export const MODEL_PRICE_INPUT_OUTPUT_RATIO = 3.48;
export const MODEL_PRICE_CACHE_HIT_RATE = 0.539;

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
  `Estimated USD per million total input + output tokens: ${MODEL_PRICE_INPUT_OUTPUT_RATIO}:1 ` +
  `input/output ratio, ${(MODEL_PRICE_CACHE_HIT_RATE * 100).toFixed(1)}% input cache hits. ` +
  "Prices from the OpenRouter catalogue at build time, excluding tool and cache-write fees. " +
  "Actual charges vary by provider, context and time.";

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
