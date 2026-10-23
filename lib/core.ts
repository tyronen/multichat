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
