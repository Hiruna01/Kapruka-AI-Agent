import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Browser Supabase client — uses the PUBLIC anon key only. Safe to import into
 * client components; the anon key is meant to reach the browser and all data
 * access is gated by row-level security (a signed-in user reads only their own
 * rows). The service-role key NEVER lives here — see `lib/supabase/server.ts`.
 *
 * Auth is OPTIONAL. If the Supabase env vars aren't set, this returns `null`
 * and the app keeps working as a fully anonymous concierge — nothing throws.
 */

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** True when the public Supabase env is configured (so the UI can show auth). */
export const isSupabaseConfigured = Boolean(url && anonKey);

let browserClient: SupabaseClient | null = null;

/**
 * Lazily create (and memoise) the browser client. Returns `null` when Supabase
 * isn't configured so callers can degrade gracefully to anonymous mode.
 */
export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (browserClient) return browserClient;

  browserClient = createClient(url!, anonKey!, {
    auth: {
      // Persist the session in the browser so memory survives reloads.
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return browserClient;
}
