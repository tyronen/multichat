import { owner, command, checkOrigin, readJSON, failure, AppError } from "@/lib/server";
import { turnSchema } from "@/lib/validation";
import { preflight, pricing } from "@/lib/openrouter";
import { openChatTurn } from "@/lib/chat-turn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const { db } = await owner();
    const body = turnSchema.parse(await readJSON(req, 500000));
    const key = process.env.OPENROUTER_API_KEY;
    if (!key)
      throw new AppError(
        "Add your OpenRouter key to the server environment to start chatting.",
        503,
      );
    return await openChatTurn(body, req.signal, {
      command: (action, payload) => command(db, action, payload),
      preflight,
      pricing,
      fetch,
      key,
      turnLimit: process.env.MAX_TURN_USD ?? "0.50",
      dailyBudget: process.env.DAILY_BUDGET_USD ?? "5",
      monthlyBudget: process.env.MONTHLY_BUDGET_USD ?? "20",
    });
  } catch (e) {
    return failure(e);
  }
}
