import { rejectedWithoutCharge, requestCompletion } from "./openrouter-completions";
import { z } from "zod";
import { AppError } from "./app-error";
import { fillMissingTitle, nameConversation } from "./conversation-title";
import { readSSE, safeCharge } from "./core";
import { reasoningConfig } from "./models";
import type { pricing, preflight } from "./openrouter";
import type { turnSchema } from "./validation";

const turnStart = z.union([
  z.object({ duplicate: z.literal(true) }),
  z.object({
    generation_id: z.uuid(),
    version: z.number().int(),
    instructions: z.string(),
    messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
  }),
]);
const activeResult = z.object({ active: z.boolean() });
const providerFrame = z.object({
  id: z.string().min(1).nullish(),
  usage: z.record(z.string(), z.unknown()).nullish(),
  error: z.unknown().optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        delta: z.object({ content: z.unknown().optional() }).nullish(),
      }),
    )
    .nullish(),
});

interface ChatTurnDependencies {
  command: (action: string, payload: Record<string, unknown>) => Promise<unknown>;
  preflight: typeof preflight;
  pricing: typeof pricing;
  fetch: typeof fetch;
  key: string;
  dailyBudget: string;
  monthlyBudget: string;
  turnLimit: string;
}

export async function openChatTurn(
  body: z.output<typeof turnSchema>,
  requestSignal: AbortSignal,
  deps: ChatTurnDependencies,
) {
  if (requestSignal.aborted) throw new AppError("The response was interrupted.", 409);
  const started = turnStart.parse(
    await deps.command("turn_begin", {
      conversation_id: body.conversation_id,
      version: body.version,
      request_id: body.request_id,
      model: body.model,
      content: body.content,
      reserve: deps.turnLimit,
      daily_budget: deps.dailyBudget,
      monthly_budget: deps.monthlyBudget,
    }),
  );
  if ("duplicate" in started)
    throw new AppError(
      "This request has already been accepted. Refresh the conversation to see its status.",
      409,
    );
  const gid = started.generation_id;
  const cancellation = new AbortController();
  const signal = AbortSignal.any([requestSignal, cancellation.signal]);
  const timeout = setTimeout(() => cancellation.abort(), 275000);
  let config: Awaited<ReturnType<typeof preflight>>;
  const messages = [{ role: "system", content: started.instructions }, ...started.messages];
  try {
    signal.throwIfAborted();
    config = await deps.preflight(body.model, messages, signal);
    signal.throwIfAborted();
  } catch (e) {
    clearTimeout(timeout);
    await deps.command("finish", {
      generation_id: gid,
      status: signal.aborted ? "interrupted" : "failed",
      content: "",
      cost: "0",
      error: signal.aborted
        ? "The response was interrupted."
        : e instanceof AppError
          ? e.message
          : "Unable to validate this request.",
    });
    if (signal.aborted) throw new AppError("The response was interrupted.", 409);
    throw e;
  }
  const encoder = new TextEncoder();
  let text = "";
  let providerId: string | undefined;
  let cost: string | null = null;
  let tokens: unknown = null;
  let called = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let lastCheckpoint = 0;
      let completed = false;
      const emit = (value: unknown) => {
        if (!closed) {
          try {
            controller.enqueue(encoder.encode("data: " + JSON.stringify(value) + "\n\n"));
          } catch {
            closed = true;
            cancellation.abort();
          }
        }
      };
      const save = async () => {
        const saved = activeResult.parse(
          await deps.command("checkpoint", {
            generation_id: gid,
            content: text,
            provider_id: providerId,
            cost,
            tokens,
          }),
        );
        lastCheckpoint = Date.now();
        if (!saved.active) cancellation.abort();
      };
      try {
        emit({ type: "start", generation_id: gid, version: started.version });
        signal.throwIfAborted();
        called = true;
        const response = await requestCompletion({
          fetch: deps.fetch,
          key: deps.key,
          rates: config.rates,
          signal,
          body: {
            model: body.model,
            reasoning: reasoningConfig(body.reasoning),
            messages,
            stream: true,
            stream_options: { include_usage: true },
            max_tokens: config.model.maxOutput,
            tools: [
              {
                type: "openrouter:web_search",
                parameters: {
                  max_uses: 4,
                  max_results: 5,
                  max_total_results: 10,
                  max_characters: 2000,
                },
              },
              {
                type: "openrouter:web_fetch",
                parameters: { max_uses: 4, max_content_tokens: 8000 },
              },
            ],
            // OpenRouter executes these tools. Stop conditions allow a final answer,
            // so the cost threshold is a loop stopping rule, not a hard spending cap.
            stop_server_tools_when: [
              { type: "step_count_is", step_count: 4 },
              { type: "max_cost", max_cost_in_dollars: Number(config.reserve) },
            ],
          },
        });
        if (!response.ok) {
          // HTTP rejection is not a successful generation. Do not expose upstream response bodies.
          if (rejectedWithoutCharge(response.status)) cost = "0";
          throw new AppError(
            response.status === 402
              ? "OpenRouter credits are exhausted."
              : response.status === 429
                ? "OpenRouter is busy. Please retry later."
                : response.status === 401
                  ? "The server’s OpenRouter key was rejected."
                  : `OpenRouter rejected the request (${response.status}). Try another model or retry later.`,
          );
        }
        if (!response.body) throw new AppError("OpenRouter returned no response stream.");
        let sawFinish = false;
        for await (const frame of readSSE(response.body)) {
          if (frame === "[DONE]") {
            if (!sawFinish)
              throw new AppError("The model stream ended before a completion was confirmed.");
            completed = true;
            break;
          }
          let chunk;
          try {
            chunk = providerFrame.parse(JSON.parse(frame));
          } catch {
            throw new AppError("The model sent an unreadable response.");
          }
          if (chunk.id && !providerId) {
            providerId = chunk.id;
            await save();
          }
          if (chunk.usage) {
            cost = safeCharge(chunk.usage.cost);
            tokens = chunk.usage;
          }
          if (chunk.error || chunk.choices?.[0]?.finish_reason === "error")
            throw new AppError("The model provider interrupted its response.");
          const delta = chunk.choices?.[0]?.delta?.content;
          if (typeof delta === "string") {
            text += delta;
            if (text.length > 500000)
              throw new AppError("The response exceeded the application’s size limit.");
            emit({ type: "delta", text: delta });
          }
          if (chunk.choices?.[0]?.finish_reason) sawFinish = true;
          if (Date.now() - lastCheckpoint > 1200) await save();
        }
        if (!completed && !sawFinish)
          throw new AppError("The connection ended before the response completed.");
        if (signal.aborted) throw new AppError("The response was interrupted.");
        const saved = activeResult.parse(
          await deps.command("finish", {
            generation_id: gid,
            status: "completed",
            content: text,
            provider_id: providerId,
            cost,
            tokens,
          }),
        );
        if (!saved.active)
          throw new AppError("This response was stopped or its conversation changed.");
        if (started.messages.length === 1 && started.messages[0].role === "user")
          await nameConversation(gid, started.messages[0].content, text, signal, deps);
        await fillMissingTitle(body.conversation_id, started.version, deps.command);
        emit({ type: "done", generation_id: gid, cost });
      } catch (e) {
        const message = signal.aborted
          ? "Response stopped or connection interrupted. Saved text is available when you reopen this chat."
          : e instanceof AppError
            ? e.message
            : "The response could not finish. Please refresh before retrying.";
        try {
          await deps.command("finish", {
            generation_id: gid,
            status: signal.aborted ? "interrupted" : "failed",
            content: text,
            provider_id: providerId,
            cost: called ? cost : "0",
            tokens,
            error: message,
          });
        } catch {
          /* Lease expiry recovers requests if the database is unavailable. */
        }
        emit({ type: "error", message });
      } finally {
        clearTimeout(timeout);
        if (!closed) {
          try {
            controller.close();
          } catch {}
        }
      }
    },
    cancel() {
      cancellation.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
