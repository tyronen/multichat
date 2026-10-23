import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function configured() {
  return !!(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY &&
    process.env.OWNER_EMAIL
  );
}
export async function supabase() {
  if (!configured()) throw new AppError("The app needs its Supabase and owner configuration.", 503);
  const jar = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => jar.getAll(),
        setAll(items) {
          for (const { name, value, options } of items)
            jar.set(name, value, {
              ...options,
              sameSite: "lax",
              secure: process.env.NODE_ENV === "production",
              httpOnly: true,
            });
        },
      },
    },
  );
}
export async function owner() {
  const db = await supabase();
  const { data, error } = await db.auth.getUser();
  if (error && error.status && error.status >= 500)
    throw new AppError(
      "Authentication is temporarily unavailable. The Supabase project may be paused.",
      503,
    );
  if (error || !data.user) throw new AppError("Please sign in.", 401);
  if (data.user.email?.toLowerCase() !== process.env.OWNER_EMAIL?.toLowerCase())
    throw new AppError("This app is private.", 403);
  return { db, user: data.user };
}
export async function command(
  db: Awaited<ReturnType<typeof supabase>>,
  action: string,
  payload: unknown = {},
) {
  const { data, error } = await db.rpc("pc_command", { action, payload });
  if (error) {
    if (error.code === "40001") throw new AppError(error.message, 409);
    if (error.code === "42501") throw new AppError("This app is private.", 403);
    if (
      error.code?.startsWith("PGRST") ||
      error.code?.startsWith("08") ||
      error.message === "fetch failed"
    )
      throw new AppError(
        "The database is unavailable. It may be paused; open the recovery controls to retry.",
        503,
      );
    throw new AppError(
      error.code === "P0001" ? error.message : "The database operation could not be completed.",
      400,
    );
  }
  return data;
}
export function requestOrigin(req: Request) {
  const url = new URL(req.url);
  url.host = req.headers.get("host") ?? url.host;
  if (process.env.VERCEL) url.protocol = "https:";
  return url.origin;
}
export function checkOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host") ?? new URL(req.url).host;
  let valid = false;
  try {
    const parsed = new URL(origin ?? "");
    valid =
      parsed.host === host &&
      ["http:", "https:"].includes(parsed.protocol) &&
      (!process.env.VERCEL || parsed.protocol === "https:");
  } catch {}
  if (!valid) throw new AppError("Request origin was rejected.", 403);
  if (req.headers.get("sec-fetch-site") === "cross-site")
    throw new AppError("Cross-site request rejected.", 403);
}
export async function readJSON(req: Request, max = 1024 * 1024): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new AppError("A request body is required.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > max) {
        await reader.cancel();
        throw new AppError("Request is too large.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AppError("Invalid JSON.");
  }
}
export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}
export function failure(e: unknown) {
  if (e instanceof AppError) return json({ error: e.message }, e.status);
  if (e instanceof ZodError) return json({ error: e.issues[0]?.message ?? "Invalid input." }, 400);
  return json(
    { error: "The service is unavailable. Please retry; if the problem persists, check Supabase." },
    503,
  );
}
