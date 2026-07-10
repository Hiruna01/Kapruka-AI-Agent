import { NextResponse } from "next/server";
import { getAppSettings } from "@/lib/supabase/settings-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/settings — the PUBLIC app status, read by every client on load:
 *   { appEnabled, offlineMessage, anonDailyLimit, userDailyLimit }
 *
 * Drives the "we've temporarily paused" banner + disabled composer, and lets
 * the UI phrase the daily-limit copy. Nothing sensitive: limits and the notice
 * are user-facing by nature. Editing them is /api/admin/settings (admin-only).
 */
export async function GET(): Promise<Response> {
  const s = await getAppSettings();
  return NextResponse.json(
    {
      appEnabled: s.appEnabled,
      offlineMessage: s.offlineMessage,
      anonDailyLimit: s.anonDailyLimit,
      userDailyLimit: s.userDailyLimit,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
