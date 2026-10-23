import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanTitle,
  fallbackTitle,
  fillMissingTitle,
  nameConversation,
  TITLE_MODEL,
  titleMessages,
} from "../lib/conversation-title";
function fixture() {
  const calls: { action: string; payload: any }[] = [];
  const requests: any[] = [];
  return {
    calls,
    requests,
    deps: {
      key: "fixture",
      dailyBudget: "5",
      monthlyBudget: "20",
      turnLimit: "0.5",
      pricing: async () => ({
        prompt: "0.00000000392",
        completion: "0.000000143616",
        request: "0",
      }),
      command: async (action: string, payload: any) => {
        calls.push({ action, payload });
        return { generation_id: "title-1" };
      },
      fetch: (async (_url: any, init: any) => {
        requests.push(JSON.parse(init.body));
        return Response.json({
          id: "provider-title",
          usage: { cost: "0.000002" },
          choices: [
            { finish_reason: "stop", message: { content: "“Planning a Difficult Conversation.”" } },
          ],
        });
      }) as typeof fetch,
    },
  };
}
test("title uses the first exchange, exact cheap alias, and separate recorded charge", async () => {
  const f = fixture();
  await nameConversation(
    "chat-1",
    "Help me plan",
    "Let us begin",
    new AbortController().signal,
    f.deps,
  );
  assert.equal(f.requests[0].model, TITLE_MODEL);
  assert.equal(f.requests[0].max_tokens, 128);
  assert.deepEqual(JSON.parse(f.requests[0].messages[1].content), {
    user: "Help me plan",
    assistant: "Let us begin",
  });
  assert.equal(f.calls[1].action, "title_finish");
  assert.equal(f.calls[1].payload.title, "Planning a Difficult Conversation");
  assert.equal(f.calls[1].payload.cost, "0.000002000000");
});
test("duplicate or over-budget title is skipped before a paid call", async () => {
  const f = fixture();
  f.deps.command = async () => ({ skip: true }) as any;
  await nameConversation("chat", "u", "a", new AbortController().signal, f.deps);
  assert.equal(f.requests.length, 0);
  f.deps.pricing = async () => ({ prompt: "1", completion: "1", request: "0" });
  await nameConversation("chat", "u", "a", new AbortController().signal, f.deps);
  assert.equal(f.requests.length, 0);
});
test("title failure preserves unknown costs, and HTTP rejection records zero", async () => {
  const f = fixture();
  f.deps.fetch = async () => {
    throw new Error("timeout");
  };
  await nameConversation("chat", "u", "a", new AbortController().signal, f.deps);
  assert.equal(f.calls.at(-1)?.payload.cost, null);
  assert.equal(f.calls.at(-1)?.payload.title, undefined);
  f.deps.fetch = async () => new Response(null, { status: 429 });
  await nameConversation("chat", "u", "a", new AbortController().signal, f.deps);
  assert.equal(f.calls.at(-1)?.payload.cost, "0");
});
test("title inputs are bounded and malformed model output is discarded", () => {
  assert.equal(
    JSON.parse(titleMessages("u".repeat(20000), "a".repeat(20000))[1].content).user.length,
    6000,
  );
  assert.equal(cleanTitle("x".repeat(121)), undefined);
  assert.equal(cleanTitle({}), undefined);
  assert.equal(cleanTitle("  "), undefined);
});

test("free fallback gives bounded readable excerpts without requiring spaces", () => {
  assert.equal(
    fallbackTitle("  Help me\nplan a difficult conversation  "),
    "Help me plan a difficult conversation",
  );
  assert.equal(
    fallbackTitle("word ".repeat(20)),
    "word word word word word word word word word word word word…",
  );
  assert.equal(fallbackTitle("界".repeat(100)), "界".repeat(80) + "…");
  assert.equal(fallbackTitle("   "), "");
});
test("failed, skipped, and older missing titles get a free version-checked fallback", async () => {
  for (const generations of [
    [],
    [{ purpose: "title", status: "failed" }],
    [{ purpose: "title", status: "interrupted" }],
  ]) {
    const calls: { action: string; payload: any }[] = [];
    await fillMissingTitle("chat", 21, async (action, payload) => {
      calls.push({ action, payload });
      return {
        conversations: [{ id: "chat", title: "New conversation", version: 21 }],
        messages: [
          { role: "user", content: "Help me prepare for a difficult discussion" },
          { role: "assistant", content: "Let us plan" },
        ],
        generations,
      };
    });
    assert.deepEqual(calls.at(-1), {
      action: "conversation_update",
      payload: {
        conversation_id: "chat",
        version: 21,
        title: "Help me prepare for a difficult discussion",
      },
    });
  }
});
test("fallback preserves generated/custom titles, concurrent changes, and empty chats", async () => {
  for (const state of [
    {
      conversations: [{ id: "chat", title: "Preparing for a Difficult Discussion", version: 22 }],
      messages: [{ role: "user", content: "Help" }],
    },
    {
      conversations: [{ id: "chat", title: "My chosen title", version: 21 }],
      messages: [{ role: "user", content: "Help" }],
    },
    {
      conversations: [{ id: "chat", title: "New conversation", version: 22 }],
      messages: [{ role: "user", content: "Help" }],
    },
    { conversations: [{ id: "chat", title: "New conversation", version: 21 }], messages: [] },
  ]) {
    const calls: string[] = [];
    await fillMissingTitle("chat", 21, async (action) => {
      calls.push(action);
      return state;
    });
    assert.deepEqual(calls, ["state"]);
  }
});
test("a racing edit or database failure during fallback does not fail the answer", async () => {
  await assert.doesNotReject(
    fillMissingTitle("chat", 21, async (action) => {
      if (action === "state")
        return {
          conversations: [{ id: "chat", title: "New conversation", version: 21 }],
          messages: [{ role: "user", content: "Help" }],
        };
      throw new Error("Conversation changed on another device.");
    }),
  );
  await assert.doesNotReject(
    fillMissingTitle("chat", 21, async () => {
      throw new Error("Unavailable");
    }),
  );
});
