import { checkOrigin, failure, json } from "@/lib/server";
import { claimHandoff } from "@/lib/auth/handoff";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    return json(await claimHandoff());
  } catch (e) {
    return failure(e);
  }
}
