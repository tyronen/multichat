import { owner, command, json, failure, checkOrigin, readJSON } from "@/lib/server";
import { actionSchema, backupSchema } from "@/lib/validation";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const { db } = await owner();
    const url = new URL(req.url);
    const exported = url.searchParams.has("export");
    const conversation_id = url.searchParams.get("conversation_id") ?? undefined;
    if (conversation_id && !/^[0-9a-f-]{36}$/i.test(conversation_id))
      return json({ error: "Invalid conversation." }, 400);
    const state = await command(db, exported ? "export" : "state", { conversation_id });
    return json(
      exported
        ? { format: "multichat-v1", exported_at: new Date().toISOString(), data: state }
        : state,
    );
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const { db } = await owner();
    const input = await readJSON(req, 10 * 1024 * 1024);
    if (input && typeof input === "object" && "format" in input) {
      const backup = backupSchema.parse(input);
      return json(await command(db, "import", backup.data));
    }
    const { action, ...payload } = actionSchema.parse(input);
    return json(await command(db, action, payload));
  } catch (e) {
    return failure(e);
  }
}
