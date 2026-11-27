import Decimal from "decimal.js";
import type { Generation, Usage } from "./types";
export function costTotal(
  usage: Usage[],
  generations?: Generation[],
  conversationId?: string,
  through?: string,
) {
  const ids =
    generations && conversationId
      ? new Set(generations.filter((g) => g.conversation_id === conversationId).map((g) => g.id))
      : null;
  const entries = usage.filter(
    (u) => (!ids || ids.has(u.generation_id)) && (!through || u.created_at <= through),
  );
  return {
    amount: entries.reduce((s, u) => s.plus(u.cost ?? 0), new Decimal(0)).toFixed(),
    pending: entries.filter((u) => u.cost === null).length,
  };
}

export function conversationCosts(
  usage: Usage[],
  generations: Generation[],
  conversationId?: string,
) {
  const byTime = (left: { created_at: string }, right: { created_at: string }) =>
    left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : 0;
  const turns = generations.filter((turn) => turn.conversation_id === conversationId).sort(byTime);
  const ids = new Set(turns.map((turn) => turn.id));
  const charges = usage.filter((charge) => ids.has(charge.generation_id)).sort(byTime);
  const through = new Map<string, { amount: string; pending: number }>();
  let amount = new Decimal(0);
  let pending = 0;
  let next = 0;

  function add(charge: Usage) {
    if (charge.cost === null) pending++;
    else amount = amount.plus(charge.cost);
  }

  for (const turn of turns) {
    while (next < charges.length && charges[next].created_at <= turn.created_at)
      add(charges[next++]);
    through.set(turn.id, { amount: amount.toFixed(), pending });
  }
  while (next < charges.length) add(charges[next++]);
  return { amount: amount.toFixed(), pending, through };
}

export function money(value: string | number) {
  return "$" + new Decimal(value).toFixed(4);
}
export function safeCharge(value: unknown): string | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  try {
    const n = new Decimal(value);
    return n.isFinite() && n.gte(0) ? n.toFixed(12) : null;
  } catch {
    return null;
  }
}
// UTF-8 bytes + message framing are a deliberately conservative preflight estimate.
// OpenRouter remains authoritative about exact tokenisation and context errors.
export function inputUpperBound(messages: { role: string; content: string }[]) {
  return messages.reduce((n, m) => n + new TextEncoder().encode(m.content).length + 32, 128);
}
export function estimateMaximum(input: number, output: number, prompt: string, completion: string) {
  return new Decimal(prompt).mul(input).plus(new Decimal(completion).mul(output));
}
export async function* readSSE(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let index;
      while ((index = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const data = block
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (data) yield data;
      }
      if (done) {
        if (buffer.startsWith("data:")) yield buffer.slice(5).trim();
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
