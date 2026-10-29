import { owner, command, checkOrigin, readJSON, failure, AppError } from "@/lib/server";
import { turnSchema } from "@/lib/validation";
import { preflight, pricing } from "@/lib/openrouter";
import { fillMissingTitle, nameConversation } from "@/lib/conversation-title";
import { readSSE, safeCharge } from "@/lib/core";
import { reasoningConfig } from "@/lib/models";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const { db } = await owner();
    const body = turnSchema.parse(await readJSON(req, 500000));
    if (!process.env.OPENROUTER_API_KEY)
      throw new AppError(
        "Add your OpenRouter key to the server environment to start chatting.",
        503,
      );
    const started = await command(db, "turn_begin", {
      conversation_id: body.conversation_id,
      version: body.version,
      request_id: body.request_id,
      model: body.model,
      content: body.content,
      reserve: process.env.MAX_TURN_USD ?? "0.50",
      daily_budget: process.env.DAILY_BUDGET_USD ?? "5",
      monthly_budget: process.env.MONTHLY_BUDGET_USD ?? "20",
    });
    if (started.duplicate)
      throw new AppError(
        "This request has already been accepted. Refresh the conversation to see its status.",
        409,
      );
    const gid: string = started.generation_id;
    let config: Awaited<ReturnType<typeof preflight>>;
    const messages = [{ role: "system", content: started.instructions }, ...started.messages];
    try {
      config = await preflight(body.model, messages);
    } catch (e) {
      await command(db, "finish", {
        generation_id: gid,
        status: "failed",
        content: "",
        cost: "0",
        error: e instanceof AppError ? e.message : "Unable to validate this request.",
      });
      throw e;
    }
    const encoder = new TextEncoder();
    const abort = new AbortController();
    let text = "";
    let providerId: string | undefined;
    let cost: string | null = null;
    let tokens: unknown = null;
    let called = false;
    const disconnected = () => abort.abort();
    req.signal.addEventListener("abort", disconnected, { once: true });
    const timeout = setTimeout(() => abort.abort(), 275000);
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
              abort.abort();
            }
          }
        };
        const save = async () => {
          const saved = await command(db, "checkpoint", {
            generation_id: gid,
            content: text,
            provider_id: providerId,
            cost,
            tokens,
          });
          lastCheckpoint = Date.now();
          if (!saved.active) abort.abort();
        };
        try {
          emit({ type: "start", generation_id: gid, version: started.version });
          called = true;
          const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            signal: abort.signal,
            headers: {
              Authorization: "Bearer " + process.env.OPENROUTER_API_KEY,
              "Content-Type": "application/json",
              "X-OpenRouter-Title": "MultiChat",
              "HTTP-Referer": "https://multichat-topaz.vercel.app",
              "X-OpenRouter-App-Visibility": "hidden",
            },
            body: JSON.stringify({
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
              provider: {
                allow_fallbacks: true,
                require_parameters: true,
                data_collection:
                  body.model === "meta/muse-spark-1.3-contributor" ? "allow" : "deny",
                max_price: {
                  prompt: Number(config.rates.prompt) * 1e6,
                  completion: Number(config.rates.completion) * 1e6,
                },
              },
            }),
          });
          if (!res.ok) {
            // HTTP rejection is not a successful generation. Do not expose upstream response bodies.
            if ([400, 401, 402, 403, 404, 413, 422, 429].includes(res.status)) cost = "0";
            throw new AppError(
              res.status === 402
                ? "OpenRouter credits are exhausted."
                : res.status === 429
                  ? "OpenRouter is busy. Please retry later."
                  : res.status === 401
                    ? "The server’s OpenRouter key was rejected."
                    : `OpenRouter rejected the request (${res.status}). Try another model or retry later.`,
            );
          }
          if (!res.body) throw new AppError("OpenRouter returned no response stream.");
          let sawFinish = false;
          for await (const data of readSSE(res.body)) {
            if (data === "[DONE]") {
              if (!sawFinish)
                throw new AppError("The model stream ended before a completion was confirmed.");
              completed = true;
              break;
            }
            let chunk;
            try {
              chunk = JSON.parse(data);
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
          if (abort.signal.aborted) throw new AppError("The response was interrupted.");
          const saved = await command(db, "finish", {
            generation_id: gid,
            status: "completed",
            content: text,
            provider_id: providerId,
            cost,
            tokens,
          });
          if (!saved.active)
            throw new AppError("This response was stopped or its conversation changed.");
          if (started.messages.length === 1 && started.messages[0].role === "user")
            await nameConversation(gid, started.messages[0].content, text, abort.signal, {
              command: (action, payload) => command(db, action, payload),
              pricing,
              fetch,
              key: process.env.OPENROUTER_API_KEY!,
              dailyBudget: process.env.DAILY_BUDGET_USD ?? "5",
              monthlyBudget: process.env.MONTHLY_BUDGET_USD ?? "20",
              turnLimit: process.env.MAX_TURN_USD ?? "0.50",
            });
          await fillMissingTitle(body.conversation_id, started.version, (action, payload) =>
            command(db, action, payload),
          );
          emit({ type: "done", generation_id: gid, cost });
        } catch (e) {
          const message = abort.signal.aborted
            ? "Response stopped or connection interrupted. Saved text is available when you reopen this chat."
            : e instanceof AppError
              ? e.message
              : "The response could not finish. Please refresh before retrying.";
          try {
            await command(db, "finish", {
              generation_id: gid,
              status: abort.signal.aborted ? "interrupted" : "failed",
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
          req.signal.removeEventListener("abort", disconnected);
          if (!closed) {
            try {
              controller.close();
            } catch {}
          }
        }
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "private, no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (e) {
    return failure(e);
  }
}
