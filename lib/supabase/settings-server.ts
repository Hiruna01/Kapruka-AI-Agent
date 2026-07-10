import "server-only";
import { createHash } from "crypto";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { colomboToday } from "@/lib/delivery";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings";

/**
 * Server-only app settings + daily message-limit gate.
 *
 * Settings live in the single-row `app_settings` table (service-role only —
 * RLS with no public policies) and are cached in module scope for a short TTL
 * so the per-message gate doesn't cost a DB read every turn. Everything here
 * FAILS OPEN: a missing table (migration 0005 not applied) or a DB hiccup
 * degrades to defaults / no limit — the concierge never breaks because the
 * admin plumbing is unavailable.
 */

const SETTINGS_CACHE_TTL_MS = 30_000;

let cached: { at: number; settings: AppSettings } | null = null;

type SettingsRow = {
  anon_daily_limit: number;
  user_daily_limit: number;
  app_enabled: boolean;
  offline_message: string;
};

function rowToSettings(row: SettingsRow): AppSettings {
  return {
    anonDailyLimit: row.anon_daily_limit,
    userDailyLimit: row.user_daily_limit,
    appEnabled: row.app_enabled,
    offlineMessage: row.offline_message || DEFAULT_SETTINGS.offlineMessage,
  };
}

/**
 * Load the global settings, via a short module-scope cache (so an admin change
 * takes effect within ~30s on every warm instance). `fresh: true` skips the
 * cache — used by the admin page so it always edits the latest values.
 */
export async function getAppSettings(opts: { fresh?: boolean } = {}): Promise<AppSettings> {
  if (!isSupabaseConfigured) return DEFAULT_SETTINGS;
  if (!opts.fresh && cached && Date.now() - cached.at < SETTINGS_CACHE_TTL_MS) {
    return cached.settings;
  }
  try {
    const supabase = getSupabaseServiceClient();
    const { data, error } = await supabase
      .from("app_settings")
      .select("anon_daily_limit, user_daily_limit, app_enabled, offline_message")
      .eq("id", 1)
      .maybeSingle();
    if (error || !data) return DEFAULT_SETTINGS;
    const settings = rowToSettings(data as SettingsRow);
    cached = { at: Date.now(), settings };
    return settings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Persist an admin update and bust the cache. Returns the fresh settings. */
export async function updateAppSettings(
  patch: Partial<AppSettings>,
): Promise<AppSettings> {
  const supabase = getSupabaseServiceClient();
  const row: Record<string, unknown> = { id: 1 };
  if (patch.anonDailyLimit !== undefined) row.anon_daily_limit = patch.anonDailyLimit;
  if (patch.userDailyLimit !== undefined) row.user_daily_limit = patch.userDailyLimit;
  if (patch.appEnabled !== undefined) row.app_enabled = patch.appEnabled;
  if (patch.offlineMessage !== undefined) row.offline_message = patch.offlineMessage;

  // Return the row the WRITE itself produced (INSERT/UPDATE … RETURNING), not a
  // separate read-back: a fresh SELECT immediately after the upsert can hit a
  // pooled connection that doesn't yet see the commit (read-after-write race),
  // returning the stale value — which made the client snap the toggle back.
  const { data, error } = await supabase
    .from("app_settings")
    .upsert(row, { onConflict: "id" })
    .select("anon_daily_limit, user_daily_limit, app_enabled, offline_message")
    .single();
  if (error || !data) throw error ?? new Error("Settings upsert returned no row");

  const settings = rowToSettings(data as SettingsRow);
  cached = { at: Date.now(), settings }; // keep the cache in step with the write
  return settings;
}

// ── Identity ────────────────────────────────────────────────────────────────

/**
 * Resolve the caller's verified user id AND admin flag in one token check.
 * Admin is the `app_metadata.role === "admin"` claim on the VERIFIED Supabase
 * user (set from the dashboard, never client-writable) — the server-side
 * counterpart of the client's `useAuth().isAdmin`, safe to gate privileged
 * actions on.
 */
export async function resolveUserWithRole(
  request: Request,
): Promise<{ userId: string | null; isAdmin: boolean }> {
  if (!isSupabaseConfigured) return { userId: null, isAdmin: false };
  const auth = request.headers.get("authorization");
  const token = auth?.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : null;
  if (!token) return { userId: null, isAdmin: false };

  try {
    const supabase = getSupabaseServiceClient();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) return { userId: null, isAdmin: false };
    const meta = data.user.app_metadata as { role?: string } | undefined;
    return { userId: data.user.id, isAdmin: meta?.role === "admin" };
  } catch {
    return { userId: null, isAdmin: false };
  }
}

/** The verified admin's user id, or null (route replies 401/403). */
export async function requireAdmin(request: Request): Promise<string | null> {
  const { userId, isAdmin } = await resolveUserWithRole(request);
  return userId && isAdmin ? userId : null;
}

// ── Daily message counting ──────────────────────────────────────────────────

/** First client IP from the proxy chain (Vercel sets x-forwarded-for). */
export function clientIp(request: Request): string | null {
  const fwd = request.headers.get("x-forwarded-for");
  const first = fwd?.split(",")[0]?.trim();
  if (first) return first;
  return request.headers.get("x-real-ip")?.trim() || null;
}

/** IPs are counted by hash — we never store a raw address at rest. */
function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

/**
 * Count one message against the caller's identity and return today's HIGHEST
 * count. Signed-in → one `user:<id>` key. Anonymous → BOTH the session id and
 * the hashed IP, taking the max, so clearing localStorage alone doesn't reset
 * the allowance. Atomic via the `increment_usage` RPC (insert-or-increment,
 * returning the new count). Throws on DB failure — the caller fails open.
 */
export async function countMessage(opts: {
  userId: string | null;
  sessionId: string | null;
  ip: string | null;
}): Promise<number> {
  const { userId, sessionId, ip } = opts;
  const keys: string[] = userId
    ? [`user:${userId}`]
    : [
        ...(sessionId ? [`session:${sessionId.slice(0, 64)}`] : []),
        ...(ip ? [`ip:${hashIp(ip)}`] : []),
      ];
  // A caller with no identity signals at all still shares one bucket.
  if (keys.length === 0) keys.push("ip:unknown");

  const supabase = getSupabaseServiceClient();
  const day = colomboToday();
  let max = 0;
  for (const identity of keys) {
    const { data, error } = await supabase.rpc("increment_usage", {
      p_identity: identity,
      p_day: day,
    });
    if (error) throw error;
    const count = Number(data);
    if (Number.isFinite(count)) max = Math.max(max, count);
  }
  return max;
}
