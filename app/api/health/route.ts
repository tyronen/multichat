import { configured, json } from "@/lib/server";
export const dynamic = "force-dynamic";
export function GET() {
  return json({
    configured: configured(),
    dashboard: process.env.SUPABASE_DASHBOARD_URL ?? "https://supabase.com/dashboard",
  });
}
