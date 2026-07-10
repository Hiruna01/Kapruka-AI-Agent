import { NextResponse } from "next/server";
import { validateSettingsPatch } from "@/lib/settings";
import {
  getAppSettings,
  requireAdmin,
  updateAppSettings,
} from "@/lib/supabase/settings-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/settings — the full editable settings (fresh, cache-skipped).
 * PUT /api/admin/settings — update limits / kill switch / offline message.
 *
 * BOTH verbs re-verify admin SERVER-SIDE from the bearer token (requireAdmin —
 * the app_metadata.role claim on the verified Supabase user). The client's
 * `useAuth().isAdmin` only gates the UI; it is never trusted here.
 */

export async function GET(request: Request): Promise<Response> {
  const adminId = await requireAdmin(request);
  if (!adminId) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }
  return NextResponse.json(await getAppSettings({ fresh: true }));
}

export async function PUT(request: Request): Promise<Response> {
  const adminId = await requireAdmin(request);
  if (!adminId) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const patch = validateSettingsPatch(body);
  if (!patch) {
    return NextResponse.json({ error: "No valid settings fields." }, { status: 400 });
  }

  try {
    const settings = await updateAppSettings(patch);
    console.log(`[/api/admin/settings] updated by ${adminId}:`, JSON.stringify(patch));
    return NextResponse.json(settings);
  } catch (err) {
    console.error("[/api/admin/settings] update failed:", err);
    return NextResponse.json(
      { error: "Couldn't save settings — is migration 0005 applied?" },
      { status: 500 },
    );
  }
}
