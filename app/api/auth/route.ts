import { z } from "zod";
import {
  checkOrigin,
  failure,
  json,
  readJSON,
  supabase,
  AppError,
  requestOrigin,
} from "@/lib/server";
import {
  handoffEnabled,
  sendHandoffEmail,
  startGoogleHandoff,
  cancelHandoff,
} from "@/lib/auth-handoff";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const body = z
      .object({
        action: z.enum(["send", "verify", "logout", "google", "cancel_signin"]),
        email: z.email().optional(),
        token: z.string().trim().min(6).max(4096).optional(),
      })
      .parse(await readJSON(req, 8192));
    const db = await supabase();
    if (body.action === "logout") {
      await db.auth.signOut();
      await cancelHandoff().catch(() => {});
      return json({ ok: true });
    }
    if (body.action === "cancel_signin") {
      await cancelHandoff();
      return json({ ok: true });
    }
    if (body.action === "google")
      return json({ url: await startGoogleHandoff(req), handoff: true });
    if (body.email?.toLowerCase() !== process.env.OWNER_EMAIL?.toLowerCase())
      throw new AppError("This app is private.", 403);
    if (body.action === "send") {
      if (handoffEnabled()) {
        await sendHandoffEmail(req, body.email!);
        return json({ ok: true, handoff: true });
      }
      const { error } = await db.auth.signInWithOtp({
        email: body.email!,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: new URL("/auth/callback", requestOrigin(req)).toString(),
        },
      });
      if (error)
        throw new AppError(
          error.status === 429
            ? "Please wait before requesting another code."
            : "Sign-in email could not be sent. Check Supabase authentication and email settings.",
          error.status === 429 ? 429 : 503,
        );
      return json({ ok: true, handoff: false });
    }
    if (!body.token) throw new AppError("Enter the code from your email.");
    let verification;
    if (/^\d{6,10}$/.test(body.token)) {
      verification = await db.auth.verifyOtp({
        email: body.email!,
        token: body.token,
        type: "email",
      });
    } else {
      let url: URL;
      try {
        url = new URL(body.token);
      } catch {
        throw new AppError("Paste the complete sign-in link from your email, or enter its code.");
      }
      const hash = url.searchParams.get("token") ?? url.searchParams.get("token_hash");
      if (
        url.origin !== process.env.NEXT_PUBLIC_SUPABASE_URL ||
        url.pathname !== "/auth/v1/verify" ||
        !hash ||
        !/^[a-zA-Z0-9_-]{10,256}$/.test(hash)
      )
        throw new AppError("Use the sign-in link sent by this app.");
      verification = await db.auth.verifyOtp({ token_hash: hash, type: "email" });
    }
    const { data, error } = verification;
    if (!error && data.user?.email?.toLowerCase() !== process.env.OWNER_EMAIL?.toLowerCase()) {
      await db.auth.signOut();
      throw new AppError("This app is private.", 403);
    }
    if (error)
      throw new AppError("That link or code is invalid or expired. Request a fresh email.", 400);
    await cancelHandoff().catch(() => {});
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
