import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Server-only Supabase client — uses the SERVICE-ROLE key, which bypasses
 * row-level security. The `server-only` import above makes the build FAIL if
 * this module is ever pulled into a client bundle, so the key can never reach
 * the browser. Use it for trusted server work: seeding, admin tasks, and
 * (future) server-side memory reads keyed by a verified user id.
 *
 * NEVER import this from a "use client" component.
 */

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

/**
 * Create a fresh service-role client. No session is persisted (this is a
 * trusted backend caller, not a logged-in user). Throws if env is missing so
 * server routes fail loudly rather than silently doing nothing.
 */
export function getSupabaseServiceClient(): SupabaseClient {
  if (!url || !serviceRoleKey) {
    throw new Error(
      "Supabase service client unavailable: set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
