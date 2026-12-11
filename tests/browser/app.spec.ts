import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
const now = "2026-10-17T12:00:00.000Z";
function fixture() {
  const base = {
    id: randomUUID(),
    kind: "base",
    title: "Base",
    instructions: "",
    starter: "",
    version: 1,
    archived: false,
    created_at: now,
    updated_at: now,
  };
  const prompts = [
    base,
    ...["Everyday", "Thinking partner", "Writing desk", "Research", "Planning"].map((title, i) => ({
      id: randomUUID(),
      kind: "chat",
      title,
      instructions: [
        "Be a thoughtful, clear, and useful conversational partner. Answer directly.",
        "Help me think carefully. Explore assumptions and tradeoffs.",
        "Help me write and edit. Preserve my voice and use plain language.",
      ][i % 3],
      starter: "",
      version: 1,
      archived: false,
      created_at: now,
      updated_at: now,
    })),
  ];
  return {
    prompts,
    revisions: prompts.map((p) => ({ ...p, id: randomUUID(), prompt_id: p.id })),
    conversations: [] as any[],
    messages: [] as any[],
    generations: [] as any[],
    usage: [] as any[],
  };
}
async function setup(page: Page) {
  const state = fixture();
  await page.route("**/api/health", (r) =>
    r.fulfill({
      json: { configured: true, dashboard: "https://supabase.com/dashboard/project/test" },
    }),
  );
  await page.route("**/api/reconcile", (r) => r.fulfill({ json: { reconciled: 0 } }));
  await page.route("**/api/data**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: state });
      return;
    }
    const body = route.request().postDataJSON();
    if (body.action === "prompt_save") {
      let p = state.prompts.find((p) => p.id === body.id);
      if (p) {
        Object.assign(p, body, { version: p.version + 1 });
      } else {
        p = {
          kind: "chat",
          ...body,
          id: randomUUID(),
          version: 1,
          archived: false,
          created_at: now,
          updated_at: now,
        };
        state.prompts.push(p!);
      }
      state.revisions.unshift({ ...p!, id: randomUUID(), prompt_id: p!.id });
      await route.fulfill({ json: p });
      return;
    }
    if (body.action === "conversation_create") {
      const c = {
        id: randomUUID(),
        title: "New conversation",
        version: 1,
        prompt_id: body.prompt_id,
        model: body.model,
        created_at: now,
        updated_at: now,
      };
      state.conversations.push(c);
      await route.fulfill({ json: c });
      return;
    }
    if (body.action === "conversation_update") {
      const c = state.conversations.find((c) => c.id === body.conversation_id);
      Object.assign(c, body, { version: c.version + 1 });
      await route.fulfill({ json: c });
      return;
    }
    if (body.action === "rewind" || body.action === "message_edit") {
      const msg = state.messages.find((m) => m.id === body.message_id);
      const c = state.conversations.find((c) => c.id === body.conversation_id);
      if (body.version !== c.version) {
        await route.fulfill({
          status: 409,
          json: { error: "Conversation changed on another device. Reload and try again." },
        });
        return;
      }
      if (body.action === "message_edit") msg.content = body.content.trim();
      state.messages = state.messages.filter((m) => m.conversation_id !== c.id || m.seq <= msg.seq);
      c.version++;
      await route.fulfill({ json: { ok: true } });
      return;
    }
    await route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/turn", async (route) => {
    const body = route.request().postDataJSON();
    const c = state.conversations.find((c) => c.id === body.conversation_id);
    c.version++;
    const gid = randomUUID();
    const rev = state.revisions.find((r) => r.prompt_id === c.prompt_id)!;
    let seq = state.messages
      .filter((m) => m.conversation_id === c.id)
      .reduce((max, m) => Math.max(max, m.seq), 0);
    if (body.content) {
      c.title = body.content;
      state.messages.push({
        id: randomUUID(),
        conversation_id: c.id,
        seq: ++seq,
        role: "user",
        content: body.content,
        generation_id: null,
        created_at: now,
      });
    }
    state.messages.push({
      id: randomUUID(),
      conversation_id: c.id,
      seq: ++seq,
      role: "assistant",
      content: "A thoughtful **answer** for your notebook.",
      generation_id: gid,
      created_at: now,
    });
    state.generations.push({
      id: gid,
      conversation_id: c.id,
      model: body.model,
      prompt_revision_id: rev.id,
      status: "completed",
      created_at: now,
    });
    state.usage.push({
      generation_id: gid,
      cost: "0.0038",
      reserved: "0.5",
      created_at: now,
      tokens: null,
    });
    await route.fulfill({
      contentType: "text/event-stream",
      body: [
        { type: "start", generation_id: gid, version: c.version },
        { type: "delta", text: "A thoughtful **answer** for your notebook." },
        { type: "done", cost: "0.0038" },
      ]
        .map((x) => "data: " + JSON.stringify(x) + "\n\n")
        .join(""),
    });
  });
  return state;
}

test("editing a user message cancels safely or drops all later messages while keeping costs", async ({
  page,
}, info) => {
  const state = await setup(page);
  await page.goto("/");
  await page.getByLabel("Message", { exact: true }).fill("Original question");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator(".message.assistant")).toBeVisible();
  const c = state.conversations[0];
  state.messages.push(
    { ...state.messages[0], id: randomUUID(), seq: 3, content: "Later user message" },
    { ...state.messages[1], id: randomUUID(), seq: 4, content: "Later assistant message" },
  );
  await page.reload();
  await expect(page.locator(".message")).toHaveCount(4);
  await expect(
    page.locator(".message.assistant").getByRole("button", { name: "Edit message", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Edit message", exact: true }).first().click();
  await expect(page.getByRole("textbox", { name: "Edit message", exact: true })).toHaveValue(
    "Original question",
  );
  await page.getByRole("textbox", { name: "Edit message", exact: true }).fill("Cancelled change");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(state.messages).toHaveLength(4);
  expect(state.messages[0].content).toBe("Original question");

  await page.getByRole("button", { name: "Edit message", exact: true }).first().click();
  await page.getByRole("textbox", { name: "Edit message", exact: true }).fill(" \n ");
  await expect(page.getByRole("button", { name: "Save changes", exact: true })).toBeDisabled();
  await page
    .getByRole("textbox", { name: "Edit message", exact: true })
    .fill("Revised question\nWith more detail.");
  await page.screenshot({
    path: `test-results/${info.project.name}-message-edit.png`,
    fullPage: true,
  });
  const turnRequests: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/turn")) turnRequests.push(request.postDataJSON());
  });
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.locator(".message")).toHaveCount(2);
  await expect(page.locator(".message.user")).toContainText("Revised question");
  await expect(page.locator(".message.assistant")).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate a response", exact: true })).toHaveCount(
    0,
  );
  expect(state.messages[0].content).toBe("Revised question\nWith more detail.");
  expect(state.messages).toHaveLength(2);
  expect(state.usage).toHaveLength(2);
  expect(state.generations).toHaveLength(2);
  expect(turnRequests).toHaveLength(1);
  expect(turnRequests[0]).toMatchObject({
    model: "~z-ai/glm-flash-latest",
    reasoning: "low",
  });
  expect((turnRequests[0] as { content?: string }).content).toBeUndefined();
  await page.reload();
  await expect(page.locator(".message")).toHaveCount(2);
  await expect(page.locator(".message.user")).toContainText("Revised question");
  expect(c.version).toBe(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a rejected turn keeps the reason and draft after successful state refresh", async ({
  page,
}) => {
  const state = await setup(page);
  await page.route("**/api/turn", (route) =>
    route.fulfill({ status: 400, json: { error: "Daily spending limit reached." } }),
  );
  await page.route("**/api/data?conversation_id=*", (route) => {
    state.conversations[0].title = "Refreshed conversation";
    return route.fulfill({ json: state });
  });
  await page.goto("/");
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Keep this draft");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Refreshed conversation" })).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "Daily spending limit reached." }),
  ).toBeVisible();
  await expect(composer).toHaveValue("Keep this draft");
});

test("a stale message edit preserves the draft and leaves history intact", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/");
  await page.getByLabel("Message", { exact: true }).fill("Original question");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator(".message.assistant")).toBeVisible();
  await page.getByRole("button", { name: "Edit message", exact: true }).click();
  await page.getByRole("textbox", { name: "Edit message", exact: true }).fill("My unsaved edit");
  state.conversations[0].version++;
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText("Conversation changed on another device. Reload and try again."),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Edit message", exact: true })).toHaveValue(
    "My unsaved edit",
  );
  expect(state.messages).toHaveLength(2);
  expect(state.messages[0].content).toBe("Original question");
});
async function nav(page: Page, name: RegExp) {
  if (await page.getByRole("button", { name: "Open navigation", exact: true }).isVisible())
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
  await page.getByRole("button", { name }).click();
}

test("reasoning is below the model, resets to least, and is sent with each turn", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/");
  const model = page.getByRole("combobox", { name: "Model", exact: true });
  const reasoning = page.getByRole("combobox", { name: "Reasoning", exact: true });
  await expect(reasoning).toHaveValue("low");
  const modelBox = await model.boundingBox();
  const reasoningBox = await reasoning.boundingBox();
  expect(reasoningBox!.y).toBeGreaterThanOrEqual(modelBox!.y + modelBox!.height);
  for (const [id, options] of [
    ["meta/muse-spark-1.3", ["minimal", "low", "medium", "high", "xhigh", "max"]],
    ["meta/muse-ember", ["minimal", "low", "medium", "high", "xhigh", "max"]],
    ["qwen/qwen4-max", ["none", "low", "high", "xhigh"]],
    ["google/gemini-3.8-flash", ["low", "medium", "high"]],
    ["google/gemini-4-hydrogen", ["low", "medium", "high", "xhigh"]],
    ["~openai/gpt-sol-latest", ["low", "medium", "high", "xhigh", "max"]],
    ["~openai/gpt-terra-latest", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["~openai/gpt-luna-latest", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["~anthropic/claude-haiku-latest", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["~deepseek/deepseek-pro-latest", ["none", "low", "high", "max"]],
    ["moonshotai/kimi-k3.1-pro", ["none", "low", "high", "max"]],
    ["xiaomi/mimo-v2.6-pro", ["off", "on"]],
    ["qwen/qwen3.8-flash", ["off", "on"]],
    ["~z-ai/glm-flash-latest", ["low", "high", "max"]],
  ] as const) {
    await model.selectOption(id);
    await expect(reasoning.locator("option")).toHaveText([...options]);
    await expect(reasoning).toHaveValue(options[0]);
    await reasoning.selectOption(options.at(-1)!);
  }
  // Switching away and back must not restore the previous explicit choice.
  await model.selectOption("~deepseek/deepseek-pro-latest");
  await expect(reasoning).toHaveValue("none");
  await model.selectOption("~z-ai/glm-flash-latest");
  await expect(reasoning).toHaveValue("low");
  await reasoning.selectOption("high");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Use my selected effort");
  const turnRequest = page.waitForRequest((request) => request.url().endsWith("/api/turn"));
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  expect((await turnRequest).postDataJSON()).toMatchObject({
    model: "~z-ai/glm-flash-latest",
    reasoning: "high",
  });
  await expect(page.locator(".message.assistant")).toContainText("A thoughtful answer");
  await expect(reasoning).toHaveValue("high");
  // Model updates in an existing conversation also reset to the new least option.
  await model.selectOption("xiaomi/mimo-v2.6-flash");
  await expect(reasoning).toHaveValue("off");
  await expect(model).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("maths renders with local fonts and wide equations scroll without widening the chat", async ({
  page,
}, info) => {
  const state = await setup(page);
  const c = {
    id: randomUUID(),
    title: "Maths rendering",
    version: 1,
    prompt_id: state.prompts[1].id,
    model: "~z-ai/glm-flash-latest",
    created_at: now,
    updated_at: now,
  };
  state.conversations.push(c);
  const content =
    String.raw`Inline $x^2$ and \(\frac{1}{2}\).

\[\sum_{n=1}^{\infty} \frac{1}{n^2}=\frac{\pi^2}{6}\]

$$
${Array.from({ length: 30 }, (_, i) => `x_{${i}}`).join(" + ")}
$$

Long inline: $\text{${"a long inline equation ".repeat(20)}}$.

Code: ` +
    "`\\(literal\\)`" +
    String.raw` and invalid $\frac{1}{$.`;
  state.messages.push({
    id: randomUUID(),
    conversation_id: c.id,
    seq: 1,
    role: "assistant",
    content,
    generation_id: null,
    created_at: now,
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?chat=" + c.id);
  const reply = page.locator(".message.assistant .message-content");
  await expect(reply.locator(".katex")).toHaveCount(5);
  await expect(reply.locator(".katex-display")).toHaveCount(2);
  await expect(reply.locator("code")).toHaveText("\\(literal\\)");
  await expect(reply.locator(".katex-error")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() =>
      Array.from(document.fonts).some(
        (font) => font.family === "KaTeX_Main" && font.status === "loaded",
      ),
    ),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const chat = page.locator(".chat-scroll");
  expect(await chat.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const inline = reply.locator("p .katex").last();
  expect(await inline.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await inline.evaluate((el) => {
    el.scrollLeft = 100;
  });
  expect(await inline.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  const wide = reply.locator(".katex-display").last();
  expect(await wide.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await wide.evaluate((el) => {
    el.scrollLeft = 100;
  });
  expect(await wide.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  await page.screenshot({ path: `test-results/${info.project.name}-maths.png`, fullPage: true });
});

test("private login, recovery, and responsive layout", async ({ page }, info) => {
  await page.route("**/api/data**", (r) =>
    r.fulfill({ status: 401, json: { error: "Please sign in." } }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome to MultiChat." })).toBeVisible();
  await expect(page.getByLabel("Email address")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `test-results/${info.project.name}-login.png`, fullPage: true });
  await page.unroute("**/api/data**");
  await page.route("**/api/data**", (r) =>
    r.fulfill({ status: 503, json: { error: "Database unavailable; it may be paused." } }),
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "A moment to reconnect." })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open Supabase dashboard/ })).toBeVisible();
});

test("prompt edits, model switching, conversation costs, and regeneration", async ({
  page,
}, info) => {
  const state = await setup(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Choose a prompt" })).toBeVisible();
  const picker = page.getByLabel("Model", { exact: true });
  await expect(picker).toHaveValue("~z-ai/glm-flash-latest");
  await expect(picker.locator("option").first()).toHaveText("GLM Flash Latest · $0.04/Mtok");
  await expect(picker.locator('option[value="google/gemini-3.8-flash"]')).toHaveText(
    "Gemini 3.8 Flash · $1.25/Mtok",
  );
  await expect(picker.locator('option[value="google/gemini-4-argon"]')).toHaveCount(0);
  await expect(picker).toHaveAttribute(
    "title",
    /3\.48:1 input\/output ratio, 53\.9% input cache hits/,
  );
  for (const model of [
    "xiaomi/mimo-v2.6-flash",
    "~z-ai/glm-flash-latest",
    "~deepseek/deepseek-flash-latest",
    "qwen/qwen3.8-flash",
  ]) {
    await picker.selectOption(model);
    await expect(picker).toHaveValue(model);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `test-results/${info.project.name}-home.png`, fullPage: true });
  await page.getByLabel("Message", { exact: true }).fill("What makes a useful question?");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByText("This turn $0.0038", { exact: true })).toBeVisible();
  await expect(page.getByText("Conversation so far $0.0038", { exact: true })).toBeVisible();
  await page.getByLabel("Model", { exact: true }).selectOption("qwen/qwen4-max");
  await expect(page.getByLabel("Model", { exact: true })).toHaveValue("qwen/qwen4-max");
  await page.getByRole("button", { name: "Edit live prompt", exact: true }).click();
  await expect(
    page.getByText("Used by 1 conversation. Saving applies to their next turns."),
  ).toBeVisible();
  await page
    .getByLabel("Instructions", { exact: false })
    .fill("Ask clear questions and challenge my assumptions.");
  await page.getByRole("button", { name: "Save prompt", exact: true }).click();
  await expect(page.getByText(/Prompt saved. Linked conversations/)).toBeVisible();
  expect(state.prompts[1].version).toBe(2);
  await page.screenshot({ path: `test-results/${info.project.name}-prompts.png`, fullPage: true });
  await nav(page, /What makes a useful question/);
  await expect(page.getByText(/Live prompt, version 2/)).toBeVisible();
  const regenerated = page.waitForRequest(
    (request) => request.url().endsWith("/api/turn") && !(request.postDataJSON() as any).content,
  );
  await page.getByRole("button", { name: "Regenerate this response", exact: true }).click();
  await page.getByRole("button", { name: "Regenerate", exact: true }).click();
  expect((await regenerated).postDataJSON()).toMatchObject({
    model: "qwen/qwen4-max",
    reasoning: "none",
  });
  await expect(page.locator(".message.assistant")).toHaveCount(1);
  expect(state.usage.length).toBe(2);
  expect(state.messages.length).toBe(2);
  await nav(page, /Settings & usage/);
  await expect(page.getByText("$0.0076", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("actual API rejects unauthenticated and cross-origin calls", async ({ request }) => {
  const read = await request.get("/api/data");
  expect(read.status()).toBe(401);
  const write = await request.post("/api/data", {
    headers: { origin: "https://intruder.example" },
    data: { action: "conversation_create" },
  });
  expect(write.status()).toBe(403);
  const turn = await request.post("/api/turn", {
    headers: { origin: "http://127.0.0.1:3000" },
    data: {},
  });
  expect(turn.status()).toBe(401);
});

test("email-browser approval signs the requesting PWA in after a reload", async ({
  page,
  browser,
}, info) => {
  const state = fixture();
  let requested = false,
    approved = false,
    authenticated = false;
  let emails = 0;
  await page.route("**/api/data**", (r) =>
    r.fulfill(
      authenticated ? { json: state } : { status: 401, json: { error: "Please sign in." } },
    ),
  );
  await page.route("**/api/health", (r) =>
    r.fulfill({ json: { configured: true, dashboard: "https://supabase.com/dashboard" } }),
  );
  await page.route("**/api/reconcile", (r) => r.fulfill({ json: { reconciled: 0 } }));
  await page.route("**/api/auth", (r) => {
    const body = r.request().postDataJSON();
    expect(body.action).toBe("send");
    emails++;
    requested = true;
    return r.fulfill({ json: { ok: true, handoff: true } });
  });
  await page.route("**/api/auth/handoff", (r) => {
    if (approved) {
      authenticated = true;
      return r.fulfill({ json: { status: "ready" } });
    }
    return r.fulfill({
      json: requested ? { status: "pending", email: "owner@example.com" } : { status: "idle" },
    });
  });
  await page.goto("/");
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.getByRole("button", { name: "Send sign-in email", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check your email.", exact: true })).toBeVisible();
  await expect(page.getByText(/It can open in Gmail’s browser/)).toBeVisible();
  await expect(page.getByLabel("Sign-in link or code")).toHaveCount(0);
  // iOS may reload the PWA while Gmail is open: recover the pending attempt.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Check your email.", exact: true })).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue("owner@example.com");
  expect(emails).toBe(1);
  await page.screenshot({
    path: `test-results/${info.project.name}-signin-handoff.png`,
    fullPage: true,
  });
  const gmail = await browser.newContext();
  const emailPage = await gmail.newPage();
  await emailPage.route("**/auth/approve", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<html><form action="/auth/complete"><button>Approve sign-in</button></form></html>',
    }),
  );
  await emailPage.goto("http://127.0.0.1:3000/auth/approve");
  await emailPage.getByRole("button", { name: "Approve sign-in", exact: true }).click();
  await expect(
    emailPage.getByRole("heading", { name: "Sign-in approved.", exact: true }),
  ).toBeVisible();
  approved = true;
  await page.bringToFront();
  await expect(page.getByRole("heading", { name: "Choose a prompt" })).toBeVisible({
    timeout: 10000,
  });
  expect(emails).toBe(1);
  await gmail.close();
});

test("expired mobile sign-in asks for a fresh email", async ({ page }) => {
  let requested = false;
  await page.route("**/api/data**", (r) =>
    r.fulfill({ status: 401, json: { error: "Please sign in." } }),
  );
  await page.route("**/api/auth", (r) => {
    requested = true;
    return r.fulfill({ json: { ok: true, handoff: true } });
  });
  await page.route("**/api/auth/handoff", (r) =>
    r.fulfill({ json: { status: requested ? "expired" : "idle" } }),
  );
  await page.goto("/");
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.getByRole("button", { name: "Send sign-in email", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "This sign-in request expired." }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Use a different email or request a fresh link",
      exact: true,
    }),
  ).toBeVisible();
});

test("recent prompts share rows and editing has its own screen", async ({ page }, info) => {
  const state = await setup(page);
  const research = {
    id: randomUUID(),
    title: "Research conversation",
    prompt_id: state.prompts[4].id,
    model: "~z-ai/glm-flash-latest",
    version: 1,
    created_at: now,
    updated_at: now,
  };
  state.conversations.push(research, {
    ...research,
    id: randomUUID(),
    title: "Writing conversation",
    prompt_id: state.prompts[3].id,
    updated_at: "2026-10-18T12:00:00.000Z",
  });
  state.prompts[4].starter = "Find the relevant sources.";

  await page.goto("/");
  const cards = page.locator(".prompt-card");
  await expect(cards).toHaveText([
    "Writing desk",
    "Research",
    "Everyday",
    "Thinking partner",
    "Planning",
  ]);
  await expect(cards.last()).toBeInViewport({ ratio: 1 });
  const researchPrompt = page.getByRole("button", { name: "Research", exact: true });
  await researchPrompt.click();
  await expect(researchPrompt).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
    "Find the relevant sources.",
  );

  research.updated_at = "2026-10-19T12:00:00.000Z";
  await page.reload();
  await expect(cards.first()).toHaveText("Research");
  const boxes = await cards.evaluateAll((nodes) =>
    nodes.map((n) => {
      const r = n.getBoundingClientRect();
      return { x: r.x, y: r.y };
    }),
  );
  const firstRow = boxes.filter(({ y }) => y === boxes[0].y);
  expect(firstRow).toHaveLength(info.project.name === "iphone" ? 2 : 4);
  expect(firstRow[1].x).toBeGreaterThan(firstRow[0].x);
  await nav(page, /Prompt library/);
  await expect(page.locator(".prompt-list-item")).toHaveCount(6);
  await expect(page.getByLabel("Instructions", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "New prompt", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New prompt", exact: true })).toBeVisible();
  await expect(page.locator(".prompt-list-item")).toHaveCount(0);
  await page.getByRole("button", { name: "Prompt library", exact: true }).click();
  await page.getByRole("button", { name: /Planning.*conversations/ }).click();
  await expect(page.getByRole("heading", { name: "Edit prompt", exact: true })).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Planning");
  await expect(page.locator(".prompt-list-item")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const refreshFails of [false, true]) {
  test(`a turn scrolls to the sent text and reply opening, then stays put when refresh ${refreshFails ? "fails" : "is delayed"}`, async ({
    page,
  }) => {
    const state = await setup(page);
    const c = {
      id: randomUUID(),
      title: "Reading a long reply",
      version: 1,
      prompt_id: state.prompts[1].id,
      model: "qwen/qwen4-max",
      created_at: now,
      updated_at: now,
    };
    state.conversations.push(c);
    state.messages.push(
      {
        id: randomUUID(),
        conversation_id: c.id,
        seq: 1,
        role: "user",
        content: "An earlier question",
        generation_id: null,
        created_at: now,
      },
      {
        id: randomUUID(),
        conversation_id: c.id,
        seq: 2,
        role: "assistant",
        content: "Earlier context.\n\n".repeat(60),
        generation_id: null,
        created_at: now,
      },
    );
    // Deliver real SSE chunks on demand without calling a model or the live database.
    await page.addInitScript(() => {
      const originalFetch = window.fetch;
      (window as any).replyChunk = (event: unknown) => {};
      window.fetch = async (input, init) => {
        if (input === "/api/turn")
          return new Response(
            new ReadableStream({
              start(controller) {
                (window as any).replyChunk = (event: unknown) =>
                  controller.enqueue(
                    new TextEncoder().encode("data: " + JSON.stringify(event) + "\n\n"),
                  );
                (window as any).replyEnd = () => controller.close();
              },
            }),
            { headers: { "Content-Type": "text/event-stream" } },
          );
        return originalFetch(input, init);
      };
    });
    await page.goto("/?chat=" + c.id);
    const scroll = page.locator(".chat-scroll");
    await expect(page.getByText("An earlier question", { exact: true })).toBeVisible();
    await scroll.evaluate((el) => {
      el.scrollTop = 100;
    });
    const initial = await scroll.evaluate((el) => el.scrollTop);
    const userText = "Please continue.\n".repeat(60) + "End of my message.";
    await page.getByLabel("Message", { exact: true }).fill(userText);
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeVisible();
    const gid = randomUUID();
    const answer = {
      id: randomUUID(),
      conversation_id: c.id,
      seq: 4,
      role: "assistant",
      content: "",
      generation_id: gid,
      created_at: now,
    };
    state.messages.push(
      {
        id: randomUUID(),
        conversation_id: c.id,
        seq: 3,
        role: "user",
        content: userText,
        generation_id: null,
        created_at: now,
      },
      answer,
    );
    await page.evaluate(
      ({ gid, version }) => {
        (window as any).replyChunk({ type: "start", generation_id: gid, version });
      },
      { gid, version: c.version },
    );
    const user = page.locator(".message.user .message-content").last();
    await expect(user).toContainText("End of my message.");
    const thinking = page.locator(".live-response .thinking");
    await expect(thinking).toBeInViewport();
    await expect
      .poll(() =>
        thinking.evaluate((el) => {
          const viewport = el.closest(".chat-scroll")!.getBoundingClientRect();
          return viewport.bottom - el.getBoundingClientRect().bottom;
        }),
      )
      .toBeCloseTo(16, 0);
    const userEnd = await user.evaluate((el) => {
      const viewport = el.closest(".chat-scroll")!.getBoundingClientRect();
      const bottom = el.getBoundingClientRect().bottom;
      return bottom > viewport.top && bottom < viewport.bottom;
    });
    expect(userEnd).toBe(true);
    expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(initial);
    const waiting = await scroll.evaluate((el) => el.scrollTop);
    // Re-rendering while the model is thinking must not repeatedly drag us down.
    await scroll.evaluate((el) => {
      el.scrollTop -= 100;
    });
    await page.getByLabel("Message", { exact: true }).fill("A note while waiting");
    await expect(thinking).toHaveText("Thinking…");
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeCloseTo(waiting - 100, 0);
    // The very first, short chunk should be readable near the top immediately.
    await page.evaluate(() =>
      (window as any).replyChunk({ type: "delta", text: "New response.\n\n" }),
    );
    await expect(page.locator(".live-response")).toContainText("New response.");
    await expect
      .poll(() =>
        page
          .locator(".live-response > p")
          .first()
          .evaluate((el) => {
            return (
              el.getBoundingClientRect().top -
              el.closest(".chat-scroll")!.getBoundingClientRect().top
            );
          }),
      )
      .toBeCloseTo(16, 0);
    const opening = await scroll.evaluate((el) => el.scrollTop);
    await page.evaluate(() =>
      (window as any).replyChunk({ type: "delta", text: "New response.\n\n".repeat(59) }),
    );
    await expect(page.locator(".live-response > p")).toHaveCount(60);
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeCloseTo(opening, 0);
    // Even scrolling to the bottom manually must not turn automatic following back on.
    await scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const manual = await scroll.evaluate((el) => el.scrollTop);
    await page.evaluate(() =>
      (window as any).replyChunk({ type: "delta", text: "More arriving text.\n\n".repeat(40) }),
    );
    await expect(page.locator(".live-response")).toContainText("More arriving text.");
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeCloseTo(manual, 0);
    // Read midway through the new reply, beyond the height of the old history.
    // A brief removal of the reply would clamp this position to the old bottom.
    await scroll.evaluate((el) => {
      el.scrollTop +=
        el.querySelector(".live-response")!.getBoundingClientRect().top -
        el.getBoundingClientRect().top +
        900;
    });
    const reading = await scroll.evaluate((el) => el.scrollTop);
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let refreshRequested = false;
    await page.route("**/api/data**", async (route) => {
      refreshRequested = true;
      await refreshGate;
      await route.fulfill(
        refreshFails
          ? { status: 503, json: { error: "Connection unavailable." } }
          : { json: state },
      );
    });
    answer.content = "New response.\n\n".repeat(60) + "More arriving text.\n\n".repeat(40);
    // Sample every rendered frame, including the handoff, to catch transient jumps.
    await scroll.evaluate((el) => {
      const samples: number[] = [];
      (window as any).readingSamples = samples;
      const sample = () => {
        samples.push(el.scrollTop);
        (window as any).readingFrame = requestAnimationFrame(sample);
      };
      sample();
    });
    await page.evaluate(() => {
      (window as any).replyChunk({ type: "done" });
      (window as any).replyEnd();
    });
    await expect.poll(() => refreshRequested).toBe(true);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          let frames = 0;
          const next = () => {
            if (++frames === 10) resolve();
            else requestAnimationFrame(next);
          };
          requestAnimationFrame(next);
        }),
    );
    const duringRefresh = await scroll.evaluate((el) => el.scrollTop);
    releaseRefresh();
    expect(duringRefresh).toBeCloseTo(reading, 0);
    if (refreshFails) {
      await expect(
        page.getByRole("alert").filter({ hasText: "Connection unavailable." }),
      ).toBeVisible();
      await expect(page.locator(".live-response")).toContainText("More arriving text.");
      await expect(page.getByRole("button", { name: "Stop response", exact: true })).toHaveCount(0);
      // A later successful foreground refresh can adopt the saved copy.
      await page.unroute("**/api/data**");
      await page.route("**/api/data**", (route) => route.fulfill({ json: state }));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    }
    await expect(page.locator(".live-response")).toHaveCount(0);
    await expect(page.locator(".message.assistant").last()).toContainText("More arriving text.");
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeCloseTo(reading, 0);
    const samples = await page.evaluate(() => {
      cancelAnimationFrame((window as any).readingFrame);
      return (window as any).readingSamples as number[];
    });
    expect(Math.max(...samples.map((position) => Math.abs(position - reading)))).toBeLessThan(1);
  });
}

test("a fast first reply scrolls to its opening and keeps room below a short answer", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/");
  await page.getByLabel("Message", { exact: true }).fill("A long opening message.\n".repeat(60));
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByText("This turn $0.0038", { exact: true })).toBeVisible();
  const firstLine = page.locator(".message.assistant .message-content > p").first();
  await expect
    .poll(() =>
      firstLine.evaluate((el) => {
        return (
          el.getBoundingClientRect().top - el.closest(".chat-scroll")!.getBoundingClientRect().top
        );
      }),
    )
    .toBeCloseTo(16, 0);
  const scroll = page.locator(".chat-scroll");
  const reading = await scroll.evaluate((el) => el.scrollTop);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeCloseTo(reading, 0);
});
