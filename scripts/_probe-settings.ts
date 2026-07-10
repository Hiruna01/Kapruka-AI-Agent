/** THROWAWAY — replicate the route's exact full-row upsert. Delete after. */
import { loadEnvConfig } from "@next/env";
import { createClient } from "@supabase/supabase-js";

loadEnvConfig(process.cwd());
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

async function read() {
  const { data } = await db
    .from("app_settings")
    .select("id, anon_daily_limit, user_daily_limit, app_enabled, offline_message")
    .eq("id", 1)
    .maybeSingle();
  return JSON.stringify(data);
}

async function main() {
  console.log("before:", await read());

  // EXACT shape updateAppSettings builds for a full save:
  const row = {
    id: 1,
    anon_daily_limit: 5,
    user_daily_limit: 7,
    app_enabled: false,
    offline_message: "paused test",
  };
  const { data, error, status } = await db
    .from("app_settings")
    .upsert(row, { onConflict: "id" })
    .select();
  console.log("upsert status:", status, "error:", error?.message ?? "none", "returned:", JSON.stringify(data));

  console.log("after:", await read());

  await db.from("app_settings").upsert(
    { id: 1, app_enabled: true, offline_message: "We've paused the concierge for a moment — please check back soon." },
    { onConflict: "id" },
  );
  console.log("restored:", await read());
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
