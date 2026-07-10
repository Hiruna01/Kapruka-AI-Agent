/**
 * App settings — pure, client-safe types + validation for the admin-editable
 * global config: the kill switch (app on/off + offline message) and the daily
 * message limits (anonymous vs signed-in). The DB reads/writes and the per-turn
 * usage gate live in lib/supabase/settings-server.ts (server-only); this module
 * stays pure so the admin page and the API routes share one shape + validator.
 */

export interface AppSettings {
  /** Messages per day for anonymous shoppers. */
  anonDailyLimit: number;
  /** Messages per day for signed-in shoppers (admins are exempt). */
  userDailyLimit: number;
  /** Kill switch — false pauses the concierge for everyone but admins. */
  appEnabled: boolean;
  /** The small notice shown while the app is paused. */
  offlineMessage: string;
}

export const DEFAULT_OFFLINE_MESSAGE =
  "We've paused the concierge for a moment — please check back soon.";

/** Used when the settings table is missing/unreachable — the app fails open. */
export const DEFAULT_SETTINGS: AppSettings = {
  anonDailyLimit: 5,
  userDailyLimit: 7,
  appEnabled: true,
  offlineMessage: DEFAULT_OFFLINE_MESSAGE,
};

const LIMIT_MIN = 0;
const LIMIT_MAX = 1000;
const MESSAGE_MAX_LEN = 300;

function cleanLimit(v: unknown): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(LIMIT_MAX, Math.max(LIMIT_MIN, Math.round(n)));
}

/**
 * Validate an admin settings update down to the allowed fields and ranges.
 * Returns only the fields that survived; null when nothing valid was sent.
 */
export function validateSettingsPatch(raw: unknown): Partial<AppSettings> | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const patch: Partial<AppSettings> = {};

  const anon = cleanLimit(o.anonDailyLimit);
  const user = cleanLimit(o.userDailyLimit);
  if (anon !== undefined) patch.anonDailyLimit = anon;
  if (user !== undefined) patch.userDailyLimit = user;
  if (typeof o.appEnabled === "boolean") patch.appEnabled = o.appEnabled;
  if (typeof o.offlineMessage === "string") {
    const msg = o.offlineMessage.trim().slice(0, MESSAGE_MAX_LEN);
    patch.offlineMessage = msg || DEFAULT_OFFLINE_MESSAGE;
  }

  return Object.keys(patch).length ? patch : null;
}
