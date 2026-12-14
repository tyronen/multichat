// Stable model vocabulary shared by the runtime helpers and the catalogue generator.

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

export interface TokenPrices {
  inputPricePerMillion: number;
  cachedInputPricePerMillion: number;
  outputPricePerMillion: number;
}

export interface ModelDefinition extends TokenPrices {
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
