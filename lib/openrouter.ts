import "server-only";
import Decimal from "decimal.js";
import { AppError } from "./server";
import { estimateMaximum, inputUpperBound } from "./core";
import { modelFor } from "./models";
interface RemoteModel {
  id: string;
  context_length: number;
  pricing: {
    prompt: string;
    completion: string;
    request?: string;
    overrides?: { prompt?: string; completion?: string }[];
  };
}
let cache: { until: number; data: RemoteModel[] } | undefined;
export async function pricing(id: string) {
  if (!cache || cache.until < Date.now()) {
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
    if (!res.ok) throw new AppError("Could not verify model pricing. Please retry.", 503);
    cache = { data: (await res.json()).data, until: Date.now() + 15 * 60 * 1000 };
  }
  const remote = cache.data.find((m) => m.id === id);
  if (!remote) throw new AppError("This model is currently unavailable. Choose another model.");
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
export async function preflight(id: string, messages: { role: string; content: string }[]) {
  const model = modelFor(id);
  if (!model) throw new AppError("Choose a configured model.");
  const rates = await pricing(id);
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
  return (await res.json()).data;
}
