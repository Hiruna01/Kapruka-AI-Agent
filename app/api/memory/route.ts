import { NextResponse } from "next/server";
import {
  getAnonCheckoutProfile,
  loadCheckoutProfileForUser,
  resolveUserId,
} from "@/lib/supabase/memory-server";
import type { CheckoutProfile } from "@/lib/order";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/memory
 *
 * Returns the caller's OWN saved checkout profile for Magic Checkout prefill:
 *   { customer: { default_city, default_address, default_phone } | null,
 *     recipients: [{ name, relationship, city, phone, address, dietary, allergies }] }
 *
 * Signed-in (verified bearer token) → from Supabase. Anonymous (session header)
 * → names/cities only from the in-session store (no PII persisted). Always 200
 * with an empty profile on any failure — prefill is enrichment, never required.
 */
export async function GET(request: Request): Promise<Response> {
  const empty: CheckoutProfile = { customer: null, recipients: [] };
  try {
    const userId = await resolveUserId(request);
    if (userId) {
      return NextResponse.json(await loadCheckoutProfileForUser(userId));
    }
    const sessionId = request.headers.get("x-kapruka-session");
    return NextResponse.json(getAnonCheckoutProfile(sessionId));
  } catch (err) {
    console.error("[/api/memory] load failed:", err);
    return NextResponse.json(empty);
  }
}
