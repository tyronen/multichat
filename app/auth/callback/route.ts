import { NextResponse } from "next/server";
import { supabase, requestOrigin, checkOrigin, AppError } from "@/lib/server";
import { stageHandoffApproval, approveHandoff, handoffEnabled } from "@/lib/auth-handoff";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function redirect(req: Request, path: string) {
  return NextResponse.redirect(new URL(path, requestOrigin(req)), {
    status: 303,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const attempt = url.searchParams.get("attempt");
  const flowId = url.searchParams.get("sb_flow_id") ?? undefined;
  if (attempt && handoffEnabled()) {
    try {
      await stageHandoffApproval(attempt, code ?? "", flowId);
      return redirect(req, "/auth/approve");
    } catch {
      return redirect(req, "/auth/complete?failed=1");
    }
  }
  if (code) {
    try {
      const db = await supabase();
      const { error } = await db.auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
      if (!error) return redirect(req, "/");
    } catch {}
  }
  return redirect(req, "/?auth_error=1");
}

export async function POST(req: Request) {
  try {
    checkOrigin(req);
  } catch {
    return redirect(req, "/auth/complete?failed=origin");
  }
  try {
    await approveHandoff();
    return redirect(req, "/auth/complete");
  } catch (e) {
    return redirect(
      req,
      e instanceof AppError && e.status < 500
        ? "/auth/complete?failed=1"
        : "/auth/complete?failed=unavailable",
    );
  }
}
