import test from "node:test";
import assert from "node:assert/strict";
import { blendedPricePerMillion, DEFAULT_MODEL, MODELS } from "../lib/models";
import { actionSchema, turnSchema } from "../lib/validation";

test("picker estimate weights cached input and output per million total tokens", () => {
  // 3.48M input + 1M output: 1.60428M uncached and 1.87572M cached input.
  const price = blendedPricePerMillion({
    inputPricePerMillion: 2,
    cachedInputPricePerMillion: 0.2,
    outputPricePerMillion: 10,
  });
  assert.equal(price.times(4.48).toFixed(6), "13.583704");
  assert.equal(price.toFixed(3), "3.032");
  const freeCache = blendedPricePerMillion({
    inputPricePerMillion: 2,
    cachedInputPricePerMillion: 0,
    outputPricePerMillion: 10,
  });
  assert.equal(freeCache.times(4.48).toFixed(6), "13.208560");
});

test("picker sorts by blended cost and defaults to the cheapest model", () => {
  assert.equal(DEFAULT_MODEL, MODELS[0].id);
  assert.equal(MODELS[0].id, "~z-ai/glm-flash-latest");
  assert.equal(MODELS[0].estimatedPricePerMillion.toFixed(3), "0.055");
  assert.equal(new Set(MODELS.map((m) => m.id)).size, MODELS.length);
  assert.ok(
    MODELS.every(
      (m, i) =>
        Number.isFinite(m.estimatedPricePerMillion) &&
        m.estimatedPricePerMillion >= 0 &&
        (!i || MODELS[i - 1].estimatedPricePerMillion <= m.estimatedPricePerMillion),
    ),
  );
});

test("new Flash models pass conversation and turn validation with exact OpenRouter IDs", () => {
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  for (const model of [
    "xiaomi/mimo-v2.6-flash",
    "~z-ai/glm-flash-latest",
    "~deepseek/deepseek-flash-latest",
    "qwen/qwen3.8-flash",
  ]) {
    assert.equal(
      actionSchema.safeParse({ action: "conversation_create", prompt_id: id, model }).success,
      true,
    );
    assert.equal(
      turnSchema.safeParse({
        conversation_id: id,
        version: 1,
        request_id: id,
        model,
        content: "Hello",
      }).success,
      true,
    );
  }
});
