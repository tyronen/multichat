import test from "node:test";
import assert from "node:assert/strict";
import {
  conversationCosts,
  costTotal,
  safeCharge,
  readSSE,
  inputUpperBound,
  estimateMaximum,
} from "../lib/core";
import { actionSchema, backupSchema, turnSchema } from "../lib/validation";
import type { Usage, Generation } from "../lib/types";

test("message edits require a version, target, and bounded nonempty text", () => {
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  const edit = {
    action: "message_edit",
    conversation_id: id,
    message_id: id,
    version: 2,
    content: " Revised question \n",
  };
  const parsed = actionSchema.parse(edit);
  assert.equal(parsed.action, "message_edit");
  if (parsed.action === "message_edit") assert.equal(parsed.content, "Revised question");
  for (const patch of [
    { content: " \n\t" },
    { content: "x".repeat(100001) },
    { content: null },
    { version: 0 },
    { version: undefined },
    { message_id: "invalid" },
  ]) {
    assert.equal(actionSchema.safeParse({ ...edit, ...patch }).success, false);
  }
});

test("charges survive message removal and pending cost is not zero", () => {
  const usage = [
    {
      generation_id: "deleted",
      cost: "0.000000123456",
      reserved: "0.5",
      created_at: "2026-10-17T10:00:00Z",
    },
    { generation_id: "retained", cost: "0.2", reserved: "0.5", created_at: "2026-10-17T10:01:00Z" },
    { generation_id: "pending", cost: null, reserved: "0.5", created_at: "2026-10-17T10:02:00Z" },
  ] as Usage[];
  const generations = [
    { id: "deleted", conversation_id: "a" },
    { id: "retained", conversation_id: "a" },
    { id: "pending", conversation_id: "a" },
  ] as Generation[];
  assert.deepEqual(costTotal(usage, generations, "a"), { amount: "0.200000123456", pending: 1 });
  assert.deepEqual(costTotal(usage, generations, "a", "2026-10-17T10:01:00Z"), {
    amount: "0.200000123456",
    pending: 0,
  });
  const timedGenerations = generations.map((generation, index) => ({
    ...generation,
    created_at: usage[index].created_at,
  }));
  const cumulative = conversationCosts([...usage].reverse(), timedGenerations, "a");
  assert.equal(cumulative.amount, "0.200000123456");
  assert.equal(cumulative.pending, 1);
  assert.deepEqual(cumulative.through.get("retained"), { amount: "0.200000123456", pending: 0 });
  assert.deepEqual(cumulative.through.get("pending"), { amount: "0.200000123456", pending: 1 });
});
test("cost validation preserves zero, rejects unknown, negative and nonfinite", () => {
  assert.equal(safeCharge(0), "0.000000000000");
  assert.equal(safeCharge("0.000001234567"), "0.000001234567");
  for (const v of [null, undefined, -1, Infinity, NaN, {}, "oops"])
    assert.equal(safeCharge(v), null);
});
test("stream parser handles fragmented UTF-8, comments, CRLF and usage after finish", async () => {
  const bytes = new TextEncoder().encode(
    ': keepalive\r\n\r\ndata: {"text":"🍃"}\r\n\r\ndata: {"usage":{"cost":0}}\n\ndata: [DONE]\n\n',
  );
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.slice(i, i + 3));
      c.close();
    },
  });
  const values = [];
  for await (const v of readSSE(stream)) values.push(v);
  assert.deepEqual(values, ['{"text":"🍃"}', '{"usage":{"cost":0}}', "[DONE]"]);
});
test("preflight bounds include Unicode bytes and output charges", () => {
  assert.ok(inputUpperBound([{ role: "user", content: "你好" }]) >= 6);
  assert.equal(estimateMaximum(1000, 8000, "0.000003", "0.000015").toFixed(), "0.123");
});
test("server validation rejects arbitrary models, empty turns, and oversized prompts", () => {
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  assert.equal(
    turnSchema.safeParse({
      conversation_id: id,
      version: 1,
      request_id: id,
      model: "evil/unbounded",
      content: "Hi",
    }).success,
    false,
  );
  assert.equal(
    turnSchema.safeParse({
      conversation_id: id,
      version: 1,
      request_id: id,
      model: "~z-ai/glm-latest",
      content: " ",
    }).success,
    false,
  );
  assert.equal(
    actionSchema.safeParse({
      action: "prompt_save",
      title: "x",
      instructions: "a".repeat(40001),
      starter: "",
    }).success,
    false,
  );
});
test("imports reject broken references and ignore ownership supplied by a backup", () => {
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  const data = {
    prompts: [],
    revisions: [],
    conversations: [],
    messages: [],
    generations: [],
    usage: [],
  };
  assert.equal(
    backupSchema.safeParse({
      format: "multichat-v1",
      data: {
        ...data,
        prompts: [{ id, title: "x", instructions: "", starter: "", version: 1, archived: false }],
      },
    }).success,
    false,
  );
  const parsed = backupSchema.parse({ format: "multichat-v1", data: { ...data, owner_id: id } });
  assert.equal("owner_id" in parsed.data, false);
});

test("prompt updates require a version while new prompts can omit it", () => {
  const prompt = { action: "prompt_save", title: "Prompt", instructions: "", starter: "" };
  const id = "c9fe8a58-a705-4e72-a34c-8b383c36e739";
  assert.equal(actionSchema.safeParse(prompt).success, true);
  assert.equal(actionSchema.safeParse({ ...prompt, id }).success, false);
  assert.equal(actionSchema.safeParse({ ...prompt, id, version: 1 }).success, true);
});

test("backup messages can only reference a generation in their own conversation", () => {
  const timestamp = "2026-11-27T00:00:00Z";
  const id = (sequence: number) => `c9fe8a58-a705-4e72-a34c-8b383c36e73${sequence}`;
  const prompt = { id: id(0), title: "Prompt", instructions: "", starter: "", version: 1 };
  const revision = { ...prompt, id: id(1), prompt_id: prompt.id, created_at: timestamp };
  const model = "~z-ai/glm-flash-latest";
  const conversations = [2, 3].map((sequence) => ({
    id: id(sequence),
    prompt_id: prompt.id,
    model,
    title: "Chat",
    created_at: timestamp,
    updated_at: timestamp,
  }));
  const generation = {
    id: id(4),
    conversation_id: conversations[0].id,
    prompt_revision_id: revision.id,
    model,
    status: "completed",
    created_at: timestamp,
  };
  const message = {
    id: id(5),
    conversation_id: conversations[0].id,
    generation_id: generation.id,
    seq: 1,
    role: "assistant",
    content: "An answer",
    created_at: timestamp,
  };
  const backup = {
    format: "multichat-v1",
    data: {
      prompts: [{ ...prompt, archived: false }],
      revisions: [revision],
      conversations,
      generations: [generation],
      usage: [],
      messages: [message],
    },
  };
  assert.equal(backupSchema.safeParse(backup).success, true);
  message.conversation_id = conversations[1].id;
  assert.equal(backupSchema.safeParse(backup).success, false);
});
