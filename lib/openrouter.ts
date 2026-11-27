import "server-only";
import Decimal from "decimal.js";
import { z } from "zod";
import { AppError } from "./app-error";
import { estimateMaximum, inputUpperBound } from "./core";
import { modelFor } from "./models";
const rate = z.string().refine((value) => {
  try {
    const decimal = new Decimal(value);
    return decimal.isFinite() && decimal.gte(0);
  } catch {
    return false;
  }
});
const modelPricing = z.object({
  context_length: z.number().int().positive(),
  pricing: z.object({
    prompt: rate,
    completion: rate,
    request: rate.optional(),
    overrides: z
      .array(z.object({ prompt: rate.optional(), completion: rate.optional() }))
      .nullish(),
  }),
});
const catalogue = z.object({ data: z.array(z.unknown()) });
let cache: { until: number; data: unknown[] } | undefined;
const pricingUnavailable = () => new AppError("Could not verify model pricing. Please retry.", 503);

export async function pricing(id: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!cache || cache.until < Date.now()) {
    const timeout = AbortSignal.timeout(12000);
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      cache: "no-store",
    });
    if (!res.ok) throw pricingUnavailable();
    const response = catalogue.safeParse(await res.json().catch(() => null));
    if (!response.success) throw pricingUnavailable();
    cache = { data: response.data.data, until: Date.now() + 15 * 60 * 1000 };
  }
  const entry = cache.data.find(
    (model) => model && typeof model === "object" && "id" in model && model.id === id,
  );
  if (!entry) throw new AppError("This model is currently unavailable. Choose another model.");
  const parsed = modelPricing.safeParse(entry);
  if (!parsed.success) throw pricingUnavailable();
  const remote = parsed.data;
  const rates = [remote.pricing, ...(remote.pricing.overrides ?? [])];
  return {
    context: remote.context_length,
    prompt: Decimal.max(
      ...rates.map((r) => new Decimal(r.prompt ?? remote.pricing.prompt)),
    ).toFixed(),
    completion: Decimal.max(
      ...rates.map((r) => new Decimal(r.completion ?? remote.pricing.completion)),
    ).toFixed(),
    request: remote.pricing.request ?? "0",
  };
}
export async function preflight(
  id: string,
  messages: { role: string; content: string }[],
  signal: AbortSignal,
) {
  const model = modelFor(id);
  if (!model) throw new AppError("Choose a configured model.");
  const rates = await pricing(id, signal);
  const input = inputUpperBound(messages);
  if (input + model.maxOutput > Math.min(model.context, rates.context))
    throw new AppError(
      "This conversation may exceed the model’s context. Rewind or select a larger-context model.",
    );
  const limit = new Decimal(process.env.MAX_TURN_USD ?? "0.50");
  const maximum = estimateMaximum(input, model.maxOutput, rates.prompt, rates.completion).plus(
    rates.request,
  );
  if (maximum.gt(limit))
    throw new AppError(
      "This request exceeds your per-turn spending limit. Shorten the conversation or select a cheaper model.",
    );
  return { model, rates, reserve: limit.toFixed(12) };
}
export async function generationCost(providerId: string) {
  const res = await fetch(
    "https://openrouter.ai/api/v1/generation?id=" + encodeURIComponent(providerId),
    {
      headers: { Authorization: "Bearer " + process.env.OPENROUTER_API_KEY },
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    },
  );
  if (!res.ok) return null;
  const result = z
    .object({ data: z.record(z.string(), z.unknown()) })
    .safeParse(await res.json().catch(() => null));
  return result.success ? result.data.data : null;
}
