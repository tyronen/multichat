import { owner, command, checkOrigin, failure, json } from "@/lib/server";
import { generationCost } from "@/lib/openrouter";
import { safeCharge } from "@/lib/core";
import type { State } from "@/lib/types";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const { db } = await owner();
    if (!process.env.OPENROUTER_API_KEY) return json({ reconciled: 0 });
    const state: State = await command(db, "state");
    let count = 0;
    const pending = new Set(state.usage.filter((u) => u.cost === null).map((u) => u.generation_id));
    for (const g of state.generations
      .filter(
        (g) =>
          pending.has(g.id) &&
          g.provider_id &&
          !g.imported &&
          !["pending", "streaming"].includes(g.status),
      )
      .slice(0, 5)) {
      try {
        const data = await generationCost(g.provider_id!);
        const cost = safeCharge(data?.total_cost);
        if (cost !== null) {
          await command(db, "reconcile", { generation_id: g.id, cost, tokens: data });
          count++;
        }
      } catch {
        /* Keep unknown charges pending. */
      }
    }
    return json({ reconciled: count });
  } catch (e) {
    return failure(e);
  }
}
