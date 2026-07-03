/**
 * Seed the demo customer so judges can experience cross-session memory in one
 * click. Idempotent: re-running refreshes the rows without creating duplicates.
 *
 * Uses the SERVICE-ROLE key (bypasses RLS) — runs server-side only, never in
 * the browser. Run with:  npx tsx scripts/seed-demo.ts
 */
import { loadEnvConfig } from "@next/env";
import { createClient } from "@supabase/supabase-js";
import { DEMO_EMAIL, DEMO_PASSWORD } from "../lib/supabase/memory";

// Load .env / .env.local exactly like Next does.
loadEnvConfig(process.cwd());

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceRoleKey) {
  console.error(
    "Missing env. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.",
  );
  process.exit(1);
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Find the demo auth user by email, paging through the admin list. */
async function findDemoUserId(): Promise<string | null> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === DEMO_EMAIL);
    if (hit) return hit.id;
    if (data.users.length < 200) break;
  }
  return null;
}

async function ensureDemoUser(): Promise<string> {
  const existing = await findDemoUserId();
  if (existing) {
    // Reset the password too, so the documented DEMO_PASSWORD always works
    // even if the account predates it or was changed — keeps the seed
    // fully idempotent ("run it and the demo login just works").
    const { error } = await admin.auth.admin.updateUserById(existing, {
      password: DEMO_PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    console.log(`• Demo user already exists (${existing}) — password reset`);
    return existing;
  }
  const { data, error } = await admin.auth.admin.createUser({
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: "Nuwan Perera" },
  });
  if (error || !data.user) throw error ?? new Error("Failed to create demo user");
  console.log(`• Created demo user (${data.user.id})`);
  return data.user.id;
}

async function seed() {
  const userId = await ensureDemoUser();

  // 1) Customer profile — name/phone/address/city now in columns (migration 0003),
  //    soft attributes in the profile jsonb. The phone lets "For me" prefill fully.
  {
    const { error } = await admin.from("customer_profile").upsert(
      {
        user_id: userId,
        full_name: "Nuwan Perera",
        default_phone: "0772345678",
        default_address: "12 Temple Road, Kandy",
        default_city: "Kandy",
        profile: {
          preferences: ["dark chocolate", "minimal packaging"],
          sizes: { shirt: "M", shoe: "UK 9" },
          brands: ["Munchee"],
          dietary: ["no pork"],
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (error) throw error;
    console.log("• Seeded customer_profile (Nuwan Perera, Kandy, phone, prefers Munchee)");
  }

  // 2) Recipient — "Amma": eggless cakes + nut allergy. Reseed cleanly.
  {
    await admin.from("recipients").delete().eq("user_id", userId);
    const { error } = await admin.from("recipients").insert({
      user_id: userId,
      name: "Amma",
      relationship: "Mother",
      city: "Kandy",
      phone: "0718765432",
      address: "48 Lake Crescent, Kandy",
      profile: {
        preferences: ["eggless cakes", "fresh flowers"],
        dietary: ["eggless"],
        allergies: ["nuts"],
        notes: "Loves eggless ribbon cake. Never anything with nuts.",
      },
    });
    if (error) throw error;
    console.log("• Seeded recipient (Amma — eggless, nut allergy)");
  }

  // 3) One past order — so "order that again" recall works immediately.
  {
    await admin.from("order_history").delete().eq("user_id", userId);
    const { error } = await admin.from("order_history").insert({
      user_id: userId,
      order_ref: "KAP-DEMO-10241",
      items: [
        { id: "demo-cake-eggless-1kg", name: "Eggless Ribbon Cake (1kg)", qty: 1, price: 4500 },
        { id: "demo-roses-red-12", name: "Red Roses Bouquet (12)", qty: 1, price: 3200 },
      ],
      recipient_name: "Amma",
      city: "Kandy",
      ordered_at: new Date(Date.now() - 1000 * 60 * 60 * 24 * 42).toISOString(), // ~6 weeks ago
    });
    if (error) throw error;
    console.log("• Seeded order_history (1 past order for Amma)");
  }

  console.log(`\n✓ Demo seeded. Sign in with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

seed().catch((err) => {
  console.error("\nSeed failed:", err);
  process.exit(1);
});
