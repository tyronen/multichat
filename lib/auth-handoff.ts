import "server-only";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { z } from "zod";
import { AppError, supabase, requestOrigin } from "./server";
import { pkceHandoffClient } from "./auth-handoff-client";
import {
  HANDOFF_COOKIE,
  HANDOFF_COOKIE_PATH,
  HANDOFF_TTL_SECONDS,
  handoffCredential,
  newHandoff,
  openHandoff,
  parseHandoffCookie,
  proofHash,
  sealHandoff,
  validAttempt,
} from "./auth-handoff-crypto";

export function handoffEnabled() {
  return !!process.env.AUTH_HANDOFF_SECRET;
}
function secret() {
  const value = process.env.AUTH_HANDOFF_SECRET;
  if (!value) throw new AppError("Sign-in handoff is not configured.", 503);
  return value;
}
async function handoffRpc(action: string, payload: unknown) {
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const { data, error } = await client.rpc("pc_auth_handoff", {
    action,
    payload,
    credential: handoffCredential(secret()),
  });
  if (error) throw new AppError("Sign-in is temporarily unavailable. Please try again.", 503);
  return data;
}
function cookieOptions() {
  return {
    path: HANDOFF_COOKIE_PATH,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    maxAge: HANDOFF_TTL_SECONDS,
  };
}
export async function cancelHandoff() {
  const jar = await cookies();
  const attempt = parseHandoffCookie(jar.get(HANDOFF_COOKIE)?.value);
  jar.set(HANDOFF_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  if (attempt && handoffEnabled())
    await handoffRpc("cancel", { id: attempt.id, proof_hash: proofHash(attempt.proof) });
}
export async function sendHandoffEmail(req: Request, email: string) {
  await cancelHandoff();
  const attempt = newHandoff();
  let persisted = false;
  const client = pkceHandoffClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {},
    async (snapshot) => {
      await handoffRpc("create", {
        id: attempt.id,
        proof_hash: proofHash(attempt.proof),
        verifier: sealHandoff(secret(), attempt.id, snapshot),
      });
      persisted = true;
    },
  );
  const redirect = new URL("/auth/callback", requestOrigin(req));
  redirect.searchParams.set("attempt", attempt.id);
  try {
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, emailRedirectTo: redirect.toString() },
    });
    if (error)
      throw new AppError(
        error.status === 429
          ? "Please wait before requesting another email."
          : "Sign-in email could not be sent. Please try again.",
        error.status === 429 ? 429 : 503,
      );
    if (!persisted)
      throw new AppError("Sign-in could not be prepared. Please request a fresh email.", 503);
    (await cookies()).set(HANDOFF_COOKIE, attempt.id + "." + attempt.proof, cookieOptions());
  } catch (e) {
    if (persisted)
      await handoffRpc("cancel", { id: attempt.id, proof_hash: proofHash(attempt.proof) }).catch(
        () => {},
      );
    throw e;
  }
}
export async function startGoogleHandoff(req: Request) {
  await cancelHandoff();
  const attempt = newHandoff();
  let persisted = false;
  const client = pkceHandoffClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {},
    async (snapshot) => {
      await handoffRpc("create", {
        id: attempt.id,
        proof_hash: proofHash(attempt.proof),
        verifier: sealHandoff(secret(), attempt.id, snapshot),
      });
      persisted = true;
    },
  );
  const redirect = new URL("/auth/callback", requestOrigin(req));
  redirect.searchParams.set("attempt", attempt.id);
  try {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: redirect.toString(), queryParams: { prompt: "select_account" } },
    });
    if (error || !data.url || !persisted)
      throw new AppError("Google sign-in could not start. Please try again.", 503);
    (await cookies()).set(
      HANDOFF_COOKIE,
      attempt.id + "." + attempt.proof + ".google",
      cookieOptions(),
    );
    return data.url;
  } catch (e) {
    if (persisted)
      await handoffRpc("cancel", { id: attempt.id, proof_hash: proofHash(attempt.proof) }).catch(
        () => {},
      );
    throw e;
  }
}
export async function completeHandoff(id: string, code: string, flowId?: string) {
  if (!validAttempt(id) || !code || code.length > 2048) throw new AppError("Invalid sign-in link.");
  const attempt = await handoffRpc("verifier", { id });
  if (attempt.status === "ready") return;
  if (attempt.status !== "pending" || !attempt.verifier)
    throw new AppError("This sign-in request expired.");
  const snapshot = z
    .record(z.string(), z.string())
    .parse(openHandoff(secret(), id, attempt.verifier));
  const client = pkceHandoffClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    snapshot,
  );
  const { data, error } = await client.auth.exchangeCodeForSession(
    code,
    flowId ? { flowId } : undefined,
  );
  if (error || !data.session)
    throw new AppError("This sign-in link is invalid or has already been used.");
  const verified = await client.auth.getUser(data.session.access_token);
  if (
    verified.error ||
    verified.data.user?.email?.toLowerCase() !== process.env.OWNER_EMAIL?.toLowerCase()
  ) {
    await client.auth.signOut();
    throw new AppError("This app is private.", 403);
  }
  const saved = await handoffRpc("complete", {
    id,
    session: sealHandoff(secret(), id, {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    }),
  });
  if (!saved.ok) throw new AppError("This sign-in request expired.");
}
export async function claimHandoff() {
  const jar = await cookies();
  const attempt = parseHandoffCookie(jar.get(HANDOFF_COOKIE)?.value);
  if (!attempt || !handoffEnabled()) return { status: "idle" };
  const result = await handoffRpc("claim", {
    id: attempt.id,
    proof_hash: proofHash(attempt.proof),
  });
  if (result.status === "pending")
    return attempt.method === "google"
      ? { status: "pending", method: "google" }
      : { status: "pending", email: process.env.OWNER_EMAIL, method: "email" };
  if (result.status !== "ready" || !result.session) {
    jar.set(HANDOFF_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
    return { status: "expired" };
  }
  const tokens = z
    .object({ access_token: z.string().min(1), refresh_token: z.string().min(1) })
    .parse(openHandoff(secret(), attempt.id, result.session));
  const client = await supabase();
  const { data, error } = await client.auth.setSession(tokens);
  jar.set(HANDOFF_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  if (error || data.user?.email?.toLowerCase() !== process.env.OWNER_EMAIL?.toLowerCase()) {
    await client.auth.signOut();
    throw new AppError("Sign-in could not finish. Please request a fresh email.", 401);
  }
  return { status: "ready" };
}

// A GET from an email preview/scanner must never approve the requesting device.
// Keep the returned OAuth code in this email browser until an explicit POST.
const APPROVAL_COOKIE = "multichat-signin-approval";
function approvalOptions() {
  return { ...cookieOptions(), path: "/auth", sameSite: "lax" as const };
}
export async function stageHandoffApproval(id: string, code: string, flowId?: string) {
  if (!validAttempt(id) || !code || code.length > 2048) throw new AppError("Invalid sign-in link.");
  const sealed = sealHandoff(secret(), id, {
    purpose: "email-approval",
    code,
    flowId,
    expires: Date.now() + HANDOFF_TTL_SECONDS * 1000,
  });
  (await cookies()).set(APPROVAL_COOKIE, id + "." + sealed, approvalOptions());
}
async function readApproval() {
  const value = (await cookies()).get(APPROVAL_COOKIE)?.value ?? "";
  const dot = value.indexOf(".");
  const id = value.slice(0, dot);
  if (dot < 0 || !validAttempt(id)) return null;
  try {
    const data = z
      .object({
        purpose: z.literal("email-approval"),
        code: z.string().min(1).max(2048),
        flowId: z.string().optional(),
        expires: z.number(),
      })
      .parse(openHandoff(secret(), id, value.slice(dot + 1)));
    return data.expires > Date.now() ? { id, ...data } : null;
  } catch {
    return null;
  }
}
export async function hasHandoffApproval() {
  return !!(await readApproval());
}
export async function approveHandoff() {
  const approval = await readApproval();
  (await cookies()).set(APPROVAL_COOKIE, "", { ...approvalOptions(), maxAge: 0 });
  if (!approval) throw new AppError("This sign-in link expired.");
  await completeHandoff(approval.id, approval.code, approval.flowId);
}
