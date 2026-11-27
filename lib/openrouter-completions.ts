interface CompletionRequest {
  fetch: typeof fetch;
  key: string;
  signal: AbortSignal;
  rates: { prompt: string; completion: string };
  body: Record<string, unknown>;
}

export function requestCompletion({ fetch, key, signal, rates, body }: CompletionRequest) {
  return fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal,
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      "X-OpenRouter-Title": "MultiChat",
      "HTTP-Referer": "https://multichat-topaz.vercel.app",
      "X-OpenRouter-App-Visibility": "hidden",
    },
    body: JSON.stringify({
      ...body,
      provider: {
        allow_fallbacks: true,
        require_parameters: true,
        data_collection: "deny",
        max_price: {
          prompt: Number(rates.prompt) * 1e6,
          completion: Number(rates.completion) * 1e6,
        },
      },
    }),
  });
}

export function rejectedWithoutCharge(status: number) {
  return [400, 401, 402, 403, 404, 413, 422, 429].includes(status);
}
