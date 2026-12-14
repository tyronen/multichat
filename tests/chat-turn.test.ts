import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { openChatTurn } from "../lib/chat-turn";
import { readSSE } from "../lib/core";
import { MODELS, reasoningOptionsFor } from "../lib/models";

function fixture() {
  const body = {
    conversation_id: randomUUID(),
    request_id: randomUUID(),
    version: 1,
    model: MODELS[0].id,
    reasoning: reasoningOptionsFor(MODELS[0].id)[0],
    content: "Next question",
  };
  const generationId = randomUUID();
  const calls: { action: string; payload: Record<string, unknown> }[] = [];
  const rates = { prompt: "0.000001", completion: "0.000002", request: "0", context: 10000 };
  const preflight = { model: MODELS[0], rates, reserve: "0.50" };
  const deps: Parameters<typeof openChatTurn>[2] = {
    key: "fixture",
    turnLimit: "0.50",
    dailyBudget: "5",
    monthlyBudget: "20",
    preflight: async () => preflight,
    pricing: async () => rates,
    fetch: async () => {
      assert.fail("Unexpected provider request");
    },
    command: async (action, payload) => {
      calls.push({ action, payload });
      if (action === "turn_begin") {
        return {
          generation_id: generationId,
          version: 2,
          instructions: "Explain",
          messages: [
            { role: "user", content: "Earlier question" },
            { role: "assistant", content: "Earlier answer" },
            { role: "user", content: body.content },
          ],
        };
      }
      return action === "title_context" ? null : { active: true };
    },
  };
  return { body, calls, deps, generationId, preflight };
}

function providerResponse() {
  return new Response(
    [
      { id: "fixture-generation", choices: [{ delta: { content: "Answer" } }] },
      { choices: [{ finish_reason: "stop" }], usage: { cost: "0.00012" } },
      "[DONE]",
    ]
      .map((chunk) => `data: ${typeof chunk === "string" ? chunk : JSON.stringify(chunk)}\n\n`)
      .join(""),
  );
}

async function events(response: Response) {
  assert.ok(response.body);
  return Array.fromAsync(readSSE(response.body), (data) => JSON.parse(data));
}

test("a request cancelled during preflight finishes without dispatch or a charge", async () => {
  const { body, calls, deps, generationId, preflight } = fixture();
  const request = new AbortController();
  let dispatched = false;
  deps.preflight = async (_model, _messages, signal) => {
    request.abort();
    assert.equal(signal.aborted, true);
    return preflight;
  };
  deps.fetch = async () => {
    dispatched = true;
    return new Response(null, { status: 400 });
  };
  await assert.rejects(openChatTurn(body, request.signal, deps), /response was interrupted/);
  assert.equal(dispatched, false);
  assert.deepEqual(
    calls.map(({ action }) => action),
    ["turn_begin", "finish"],
  );
  assert.equal(calls[1].payload.generation_id, generationId);
  assert.equal(calls[1].payload.status, "interrupted");
  assert.equal(calls[1].payload.cost, "0");
});

test("a completed turn persists provider metadata and the charge before emitting done", async () => {
  const { body, calls, deps, generationId } = fixture();
  deps.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    assert.equal(request.provider.data_collection, "deny");
    assert.equal(request.stream, true);
    return providerResponse();
  };
  const response = await openChatTurn(body, new AbortController().signal, deps);
  assert.deepEqual(await events(response), [
    { type: "start", generation_id: generationId, version: 2 },
    { type: "delta", text: "Answer" },
    { type: "done", generation_id: generationId, cost: "0.000120000000" },
  ]);
  assert.deepEqual(
    calls.map(({ action }) => action),
    ["turn_begin", "checkpoint", "finish", "title_context"],
  );
  assert.equal(calls[1].payload.provider_id, "fixture-generation");
  assert.equal(calls[2].payload.status, "completed");
  assert.equal(calls[2].payload.content, "Answer");
  assert.equal(calls[2].payload.cost, "0.000120000000");
});

test("failed final persistence emits an error while retaining reported charge metadata", async () => {
  const { body, calls, deps } = fixture();
  deps.fetch = async () => providerResponse();
  const command = deps.command;
  deps.command = async (action, payload) => {
    const result = await command(action, payload);
    if (action === "finish" && payload.status === "completed")
      throw new Error("database unavailable");
    return result;
  };
  const response = await openChatTurn(body, new AbortController().signal, deps);
  assert.deepEqual(
    (await events(response)).map((event) => event.type),
    ["start", "delta", "error"],
  );
  assert.equal(calls.at(-1)?.payload.status, "failed");
  assert.equal(calls.at(-1)?.payload.provider_id, "fixture-generation");
  assert.equal(calls.at(-1)?.payload.cost, "0.000120000000");
});
