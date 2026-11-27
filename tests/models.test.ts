import assert from "node:assert/strict";
import test from "node:test";
import {
  blendedPricePerMillion,
  DEFAULT_MODEL,
  MODELS,
  reasoningConfig,
  reasoningOptionsFor,
} from "../lib/models";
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
  assert.equal(MODELS[0].estimatedPricePerMillion.toFixed(3), "0.044");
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

test("added models pass conversation and turn validation with exact OpenRouter IDs", () => {
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  for (const model of [
    "xiaomi/mimo-v2.6-flash",
    "~z-ai/glm-flash-latest",
    "~deepseek/deepseek-flash-latest",
    "qwen/qwen3.8-flash",
    "moonshotai/kimi-k3.1-pro",
    "meta/muse-spark-1.3",
    "meta/muse-ember",
    "qwen/qwen4-max",
    "google/gemini-3.8-flash",
    "google/gemini-4-hydrogen",
    "~openai/gpt-sol-latest",
    "~openai/gpt-terra-latest",
    "~openai/gpt-luna-latest",
    "~anthropic/claude-haiku-latest",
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

test("replaced models cannot start new conversations or turns", () => {
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  for (const model of [
    "meta/muse-spark-1.3-contributor",
    "qwen/qwen3.8-max-0902",
    "moonshotai/kimi-k3",
    "google/gemini-4-argon",
  ]) {
    assert.equal(
      actionSchema.safeParse({ action: "conversation_create", prompt_id: id, model }).success,
      false,
    );
    assert.equal(
      turnSchema.safeParse({
        conversation_id: id,
        version: 1,
        request_id: id,
        model,
        content: "Hello",
      }).success,
      false,
    );
  }
});

test("reasoning options start with the least effort and respect mandatory reasoning", () => {
  assert.deepEqual(reasoningOptionsFor("~z-ai/glm-flash-latest"), ["low", "high", "max"]);
  assert.deepEqual(reasoningOptionsFor("meta/muse-spark-1.3"), [
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(reasoningOptionsFor("~deepseek/deepseek-pro-latest"), [
    "none",
    "low",
    "high",
    "max",
  ]);
  assert.deepEqual(reasoningOptionsFor("moonshotai/kimi-k3.1-pro"), ["none", "low", "high", "max"]);
  assert.deepEqual(reasoningOptionsFor("qwen/qwen4-max"), ["none", "low", "high", "xhigh"]);
  assert.deepEqual(reasoningOptionsFor("google/gemini-3.8-flash"), ["low", "medium", "high"]);
  for (const id of ["xiaomi/mimo-v2.6-pro", "xiaomi/mimo-v2.6-flash", "qwen/qwen3.8-flash"])
    assert.deepEqual(reasoningOptionsFor(id), ["off", "on"]);
  // A model can allow disabling without advertising 'none' as an effort.
  const optional = MODELS.find((m) => m.id === "moonshotai/kimi-k3.1-pro")!;
  const original = optional.reasoningEfforts;
  try {
    optional.reasoningEfforts = ["high", "low"];
    assert.deepEqual(reasoningOptionsFor(optional.id), ["none", "low", "high"]);
  } finally {
    optional.reasoningEfforts = original;
  }
  assert.deepEqual(reasoningOptionsFor("unknown/model"), []);
});

test("turn validation rejects unsupported reasoning and defaults to the least option", () => {
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  const turn = { conversation_id: id, version: 1, request_id: id, content: "Hello" };
  for (const model of MODELS) {
    const options = reasoningOptionsFor(model.id);
    assert.equal(turnSchema.parse({ ...turn, model: model.id }).reasoning, options[0]);
    for (const reasoning of options)
      assert.equal(turnSchema.safeParse({ ...turn, model: model.id, reasoning }).success, true);
    for (const reasoning of ["none", "off", "on", "medium", "ultra", { enabled: false }]) {
      if (!options.some((option) => option === reasoning))
        assert.equal(turnSchema.safeParse({ ...turn, model: model.id, reasoning }).success, false);
    }
  }
});

test("OpenRouter reasoning config distinguishes disabling, enabling and explicit effort", () => {
  assert.deepEqual(reasoningConfig("none"), { enabled: false });
  assert.deepEqual(reasoningConfig("off"), { enabled: false });
  assert.deepEqual(reasoningConfig("on"), { enabled: true });
  assert.deepEqual(reasoningConfig("minimal"), { effort: "minimal" });
  assert.deepEqual(reasoningConfig("high"), { effort: "high" });
  assert.deepEqual(reasoningConfig("max"), { effort: "max" });
});
