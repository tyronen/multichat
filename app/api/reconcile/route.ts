import { owner, command, checkOrigin, failure, json } from "@/lib/server";
import { generationCost } from "@/lib/openrouter";
import { safeCharge } from "@/lib/core";
import { z } from "zod";

const candidates = z.array(z.object({ id: z.uuid(), provider_id: z.string().min(1) })).max(5);

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const { db } = await owner();
    if (!process.env.OPENROUTER_API_KEY) return json({ reconciled: 0 });
    const batch = candidates.parse(await command(db, "reconcile_candidates"));
    let count = 0;
    for (const generation of batch) {
      try {
        const reportedUsage = await generationCost(generation.provider_id);
        const cost = safeCharge(reportedUsage?.total_cost);
        if (cost !== null) {
          await command(db, "reconcile", {
            generation_id: generation.id,
            cost,
            tokens: reportedUsage,
          });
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
