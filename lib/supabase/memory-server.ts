import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import {
  emptyMemory,
  type MemoryOrder,
  type MemoryOrderItem,
  type MemoryRecipient,
  type MemoryState,
} from "@/lib/memory";
import {
  EXTRACT_MODEL,
  EXTRACTION_SYSTEM,
  applyFactsToMemoryState,
  isEmptyFacts,
  mergeCustomerData,
  mergeRecipientProfile,
  parseAndValidateExtraction,
  type ExtractedFacts,
} from "@/lib/memory-extract";
import type {
  CustomerProfileData,
  CustomerProfileRow,
  OrderHistoryItem,
  OrderHistoryRow,
  RecipientProfileData,
  RecipientRow,
} from "@/lib/supabase/memory";
import type {
  CheckoutProfile,
  CheckoutSaveProfile,
  SavedCustomer,
  SavedRecipient,
} from "@/lib/order";

/** How many recent orders to surface — recent history, not the whole archive. */
const RECENT_ORDERS = 3;
/** How many recipients (people the shopper gifts to) to carry. */
const MAX_RECIPIENTS = 8;

// ── Anonymous, session-scoped memory ────────────────────────────────────────
// Serverless instances are ephemeral, so this is best-effort within a warm
// instance's lifetime — exactly the "session-scoped in-memory object" we want
// for anonymous shoppers (nothing is persisted, nothing crosses users). It's
// the seam where in-session anonymous memory can later be written.
const anonStore = new Map<string, MemoryState>();

export function getAnonMemory(sessionId: string | null): MemoryState {
  if (!sessionId) return emptyMemory();
  let state = anonStore.get(sessionId);
  if (!state) {
    state = emptyMemory();
    anonStore.set(sessionId, state);
  }
  return state;
}

/**
 * Resolve the signed-in user id from an incoming request's bearer token, or
 * `null` for anonymous. Verifies the JWT against Supabase (network check) — we
 * never trust an unverified id from the client.
 */
export async function resolveUserId(request: Request): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const auth = request.headers.get("authorization");
  const token = auth?.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : null;
  if (!token) return null;

  try {
    const supabase = getSupabaseServiceClient();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

// ── Projections: stored rows → memory state ─────────────────────────────────
// Carry the full useful contents of each row; drop only non-shopping internals
// (row ids, raw timestamps, placeholder product ids).

function projectRecipient(row: RecipientRow): MemoryRecipient {
  const p = row.profile ?? {};
  const out: MemoryRecipient = { name: row.name };
  if (row.relationship) out.relationship = row.relationship;
  if (row.city) out.city = row.city;
  if (p.preferences?.length) out.preferences = p.preferences;
  if (p.dietary?.length) out.dietary = p.dietary;
  if (p.allergies?.length) out.allergies = p.allergies;
  if (p.notes) out.notes = p.notes;
  return out;
}

function projectOrder(row: OrderHistoryRow): MemoryOrder {
  const rawItems: OrderHistoryItem[] = Array.isArray(row.items) ? row.items : [];
  // Keep every line of the order — name/qty/price. The stored `id` is a
  // placeholder, not a real Kapruka product_id, so we omit it to avoid the
  // agent calling tools with an invalid id (it re-searches by name to reorder).
  const items: MemoryOrderItem[] = rawItems.map((it) => ({
    name: it.name,
    qty: it.qty,
    price: it.price,
  }));
  const out: MemoryOrder = {
    items,
    ordered_at: (row.ordered_at ?? "").slice(0, 10) || "unknown",
  };
  if (row.order_ref) out.order_ref = row.order_ref;
  if (row.recipient_name) out.recipient_name = row.recipient_name;
  if (row.city) out.city = row.city;
  return out;
}

// ── customer_profile column ↔ logical-profile mapping (migration 0003) ───────
// The identity/PII fields live in real columns; the soft attributes stay in the
// `profile` jsonb. These helpers keep the rest of the file working on ONE logical
// CustomerProfileData object, so the split is invisible to merge/projection code.

/** Columns to select for the full logical profile. */
const CUSTOMER_COLUMNS = "full_name, default_phone, default_address, default_city, profile";

type CustomerRow = Pick<
  CustomerProfileRow,
  "full_name" | "default_phone" | "default_address" | "default_city" | "profile"
>;

/** Combine the promoted columns + the jsonb into one logical CustomerProfileData
 *  (plus the shopper's name, which lives only in a column). */
function rowToCustomer(row: CustomerRow | null): {
  data: CustomerProfileData;
  fullName: string | null;
} {
  const jsonb = (row?.profile ?? {}) as CustomerProfileData;
  const data: CustomerProfileData = {
    ...jsonb,
    ...(row?.default_city ? { default_city: row.default_city } : {}),
    ...(row?.default_address ? { default_address: row.default_address } : {}),
    ...(row?.default_phone ? { default_phone: row.default_phone } : {}),
  };
  return { data, fullName: row?.full_name ?? null };
}

/** Split a logical profile back into the promoted columns + the leftover jsonb. */
function customerToRow(data: CustomerProfileData): {
  default_phone: string | null;
  default_address: string | null;
  default_city: string | null;
  profile: CustomerProfileData;
} {
  const { default_phone, default_address, default_city, ...rest } = data;
  return {
    default_phone: default_phone ?? null,
    default_address: default_address ?? null,
    default_city: default_city ?? null,
    profile: rest, // preferences, sizes, brands, dietary
  };
}

/**
 * Load a signed-in user's memory via the SERVICE-ROLE client. RLS is bypassed
 * here (trusted server context, scoped explicitly by user_id), which keeps this
 * a single round-trip per table without needing the user's JWT downstream.
 */
export async function loadMemoryForUser(
  userId: string,
  opts: { includeOrders?: boolean } = {},
): Promise<MemoryState> {
  const { includeOrders = true } = opts;
  const supabase = getSupabaseServiceClient();
  const state = emptyMemory();

  // Order history is fetched only when the turn needs it (see wantsOrderHistory),
  // so most turns skip this read entirely — saving the query and the tokens.
  const ordersQuery = includeOrders
    ? supabase
        .from("order_history")
        .select("order_ref, items, recipient_name, city, ordered_at")
        .eq("user_id", userId)
        .order("ordered_at", { ascending: false })
        .limit(RECENT_ORDERS)
    : null;

  const [profileRes, recipientsRes, ordersRes] = await Promise.all([
    supabase
      .from("customer_profile")
      .select(CUSTOMER_COLUMNS)
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("recipients")
      .select("name, relationship, city, profile")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(MAX_RECIPIENTS),
    ordersQuery ?? Promise.resolve(null),
  ]);

  const { data: profile } = rowToCustomer(profileRes.data as CustomerRow | null);
  if (profileRes.data) {
    // Carry the whole profile — default city + address, preferences, brands,
    // sizes, dietary. (default_address is the customer's OWN address, used to
    // prefill their delivery; the system prompt forbids echoing it back.)
    state.customer = {
      ...(profile.default_city ? { default_city: profile.default_city } : {}),
      ...(profile.default_address ? { default_address: profile.default_address } : {}),
      ...(profile.preferences?.length ? { preferences: profile.preferences } : {}),
      ...(profile.brands?.length ? { brands: profile.brands } : {}),
      ...(profile.sizes && Object.keys(profile.sizes).length ? { sizes: profile.sizes } : {}),
      ...(profile.dietary?.length ? { dietary: profile.dietary } : {}),
    };
  }

  if (Array.isArray(recipientsRes.data)) {
    state.recipients = (recipientsRes.data as RecipientRow[]).map(projectRecipient);
  }

  if (ordersRes && Array.isArray(ordersRes.data)) {
    state.recentOrders = (ordersRes.data as OrderHistoryRow[]).map(projectOrder);
  }

  return state;
}

/**
 * One call for the route: signed-in → DB memory; anonymous → session memory.
 */
export async function loadMemory(
  request: Request,
  sessionId: string | null,
): Promise<MemoryState> {
  const userId = await resolveUserId(request);
  if (userId) return loadMemoryForUser(userId);
  return getAnonMemory(sessionId);
}

// ── MAGIC CHECKOUT: client-facing profile (prefill) ─────────────────────────
// A richer projection than <memory>: it carries the recipient's phone + address
// so the client can one-tap prefill the checkout panel. Returned to the SAME
// authenticated user it belongs to (their own data), so there's no "echo PII"
// concern — that rule is about the agent broadcasting it into chat.

function projectSavedRecipient(row: RecipientRow): SavedRecipient {
  const p = row.profile ?? {};
  const out: SavedRecipient = { name: row.name };
  if (row.relationship) out.relationship = row.relationship;
  if (row.city) out.city = row.city;
  if (row.phone) out.phone = row.phone;
  if (row.address) out.address = row.address;
  if (p.dietary?.length) out.dietary = p.dietary;
  if (p.allergies?.length) out.allergies = p.allergies;
  return out;
}

/** Load a signed-in user's saved profile + recipients (with delivery details). */
export async function loadCheckoutProfileForUser(
  userId: string,
): Promise<CheckoutProfile> {
  const supabase = getSupabaseServiceClient();
  const [profileRes, recipientsRes] = await Promise.all([
    supabase.from("customer_profile").select(CUSTOMER_COLUMNS).eq("user_id", userId).maybeSingle(),
    supabase
      .from("recipients")
      .select("name, relationship, city, phone, address, profile")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(MAX_RECIPIENTS),
  ]);

  const { data: profile, fullName } = rowToCustomer(profileRes.data as CustomerRow | null);
  let customer: SavedCustomer | null = null;
  if (profileRes.data) {
    customer = {
      // The shopper's real name now comes from the DB column (not just the
      // client's display name), so prefill never falls back to "Me".
      ...(fullName ? { name: fullName } : {}),
      ...(profile.default_city ? { default_city: profile.default_city } : {}),
      ...(profile.default_address ? { default_address: profile.default_address } : {}),
      ...(profile.default_phone ? { default_phone: profile.default_phone } : {}),
    };
  }

  const recipients = Array.isArray(recipientsRes.data)
    ? (recipientsRes.data as RecipientRow[]).map(projectSavedRecipient)
    : [];

  return { customer, recipients };
}

/** Anonymous fallback: names/cities from the session store (no phone/address —
 *  we never persist anonymous PII). */
export function getAnonCheckoutProfile(sessionId: string | null): CheckoutProfile {
  const state = getAnonMemory(sessionId);
  const customer: SavedCustomer | null = state.customer
    ? {
        ...(state.customer.default_city ? { default_city: state.customer.default_city } : {}),
        ...(state.customer.default_address
          ? { default_address: state.customer.default_address }
          : {}),
      }
    : null;
  const recipients: SavedRecipient[] = state.recipients.map((r) => ({
    name: r.name,
    ...(r.relationship ? { relationship: r.relationship } : {}),
    ...(r.city ? { city: r.city } : {}),
    ...(r.dietary?.length ? { dietary: r.dietary } : {}),
    ...(r.allergies?.length ? { allergies: r.allergies } : {}),
  }));
  return { customer, recipients };
}

/**
 * Persist the save-back profile after a successful checkout (signed-in only).
 * `self` updates the shopper's own default phone/address/city; `recipient`
 * upserts a saved recipient by name. Best-effort — a failed write never breaks
 * the order. This is the ONE place phone/address are stored.
 */
export async function saveCheckoutProfile(
  userId: string,
  save: CheckoutSaveProfile,
): Promise<void> {
  const supabase = getSupabaseServiceClient();

  if (save.scope === "self") {
    const { data } = await supabase
      .from("customer_profile")
      .select(CUSTOMER_COLUMNS)
      .eq("user_id", userId)
      .maybeSingle();
    const { data: existing } = rowToCustomer(data as CustomerRow | null);
    const merged: CustomerProfileData = { ...existing };
    if (save.phone) merged.default_phone = save.phone;
    if (save.address) merged.default_address = save.address;
    if (save.city) merged.default_city = save.city;
    await supabase.from("customer_profile").upsert(
      {
        user_id: userId,
        // The recipient name on a "for me" order IS the shopper's name — persist
        // it so the next checkout knows who they are.
        ...(save.name ? { full_name: save.name } : {}),
        ...customerToRow(merged),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    return;
  }

  // recipient scope — match by case-insensitive name, update or insert.
  const { data: rows } = await supabase
    .from("recipients")
    .select("id, name")
    .eq("user_id", userId)
    .ilike("name", save.name);
  const hit = (rows as Pick<RecipientRow, "id" | "name">[] | null)?.find(
    (x) => x.name.trim().toLowerCase() === save.name.trim().toLowerCase(),
  );
  const fields: Record<string, unknown> = {};
  if (save.phone) fields.phone = save.phone;
  if (save.address) fields.address = save.address;
  if (save.city) fields.city = save.city;

  if (hit) {
    await supabase
      .from("recipients")
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq("id", hit.id);
  } else {
    await supabase.from("recipients").insert({ user_id: userId, name: save.name, ...fields });
  }
}

// ── WRITE-BACK ──────────────────────────────────────────────────────────────

/** Persist validated facts to the DB (signed-in), merging not clobbering. */
async function persistFactsForUser(userId: string, facts: ExtractedFacts): Promise<void> {
  const supabase = getSupabaseServiceClient();

  if (facts.customer) {
    const { data } = await supabase
      .from("customer_profile")
      .select(CUSTOMER_COLUMNS)
      .eq("user_id", userId)
      .maybeSingle();
    const { data: existing } = rowToCustomer(data as CustomerRow | null);
    const merged = mergeCustomerData(existing, facts.customer);
    // Split back into columns + jsonb; full_name is left untouched (extraction
    // never produces a name, so an existing row keeps it on the upsert).
    await supabase.from("customer_profile").upsert(
      { user_id: userId, ...customerToRow(merged), updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
  }

  for (const r of facts.recipients ?? []) {
    // Match an existing recipient by name (case-insensitive); ilike with no
    // wildcards is an exact case-insensitive compare in Postgres.
    const { data: rows } = await supabase
      .from("recipients")
      .select("id, name, relationship, city, profile")
      .eq("user_id", userId)
      .ilike("name", r.name);
    const hit = (rows as RecipientRow[] | null)?.find(
      (x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase(),
    );
    const addProfile = {
      preferences: r.preferences,
      dietary: r.dietary,
      allergies: r.allergies,
    };

    if (hit) {
      const mergedProfile = mergeRecipientProfile(
        (hit.profile as RecipientProfileData) ?? {},
        addProfile,
      );
      const update: Record<string, unknown> = {
        profile: mergedProfile,
        updated_at: new Date().toISOString(),
      };
      if (!hit.relationship && r.relationship) update.relationship = r.relationship;
      if (!hit.city && r.city) update.city = r.city;
      await supabase.from("recipients").update(update).eq("id", hit.id);
    } else {
      await supabase.from("recipients").insert({
        user_id: userId,
        name: r.name,
        relationship: r.relationship ?? null,
        city: r.city ?? null,
        profile: mergeRecipientProfile({}, addProfile),
      });
    }
  }
}

/** Persist validated facts to the anonymous session object (in-memory). */
function persistFactsForSession(sessionId: string, facts: ExtractedFacts): void {
  const state = getAnonMemory(sessionId);
  applyFactsToMemoryState(state, facts);
}

/**
 * Extract durable facts from the latest exchange with a cheap Haiku call, then
 * validate + persist. Designed to run AFTER the user's reply has streamed, so it
 * never blocks the conversation. Swallows its own errors — write-back is a
 * best-effort enrichment, never a hard dependency of the chat.
 */
export async function extractAndPersistMemory(opts: {
  apiKey: string;
  userId: string | null;
  sessionId: string | null;
  userText: string;
  assistantText: string;
}): Promise<void> {
  const { apiKey, userId, sessionId, userText, assistantText } = opts;
  if (!userText.trim() || !assistantText.trim()) return;
  if (!userId && !sessionId) return;
  // Signed-in write-back needs the DB; anonymous only needs the session store.
  if (userId && !isSupabaseConfigured) return;

  let rawJson = "";
  try {
    const client = new Anthropic({ apiKey });
    const resp = await client.messages.create({
      model: EXTRACT_MODEL, // Haiku — cheap/fast, NOT the Sonnet chat brain
      max_tokens: 700,
      system: EXTRACTION_SYSTEM,
      messages: [
        {
          role: "user",
          content: `<exchange>\nCustomer: ${userText}\n\nConcierge: ${assistantText}\n</exchange>\n\nExtract durable facts as strict JSON.`,
        },
      ],
    });
    rawJson = resp.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
  } catch (err) {
    console.error("[memory] extraction (Haiku) call failed:", err);
    return;
  }

  // Deterministic validation BEFORE any write — never trust model output blind.
  const facts = parseAndValidateExtraction(rawJson);
  if (isEmptyFacts(facts)) return;
  console.log("[memory] write-back facts:", JSON.stringify(facts));

  try {
    if (userId) await persistFactsForUser(userId, facts);
    else if (sessionId) persistFactsForSession(sessionId, facts);
  } catch (err) {
    console.error("[memory] write-back persist failed:", err);
  }
}

/** An order to remember — built from a successful create_order. */
export interface OrderToRecord {
  order_ref: string;
  items: OrderHistoryItem[];
  recipient_name: string | null;
  city: string | null;
}

/**
 * Record a placed order into memory: signed-in → an `order_history` row;
 * anonymous → the session MemoryState's recent orders. Best-effort — callers
 * wrap it so a failed write never breaks the order response. order_history holds
 * no phone/address by schema, so nothing PII is persisted here.
 */
export async function recordOrder(opts: {
  userId: string | null;
  sessionId: string | null;
  order: OrderToRecord;
}): Promise<void> {
  const { userId, sessionId, order } = opts;
  if (!order.items.length) return;

  if (userId) {
    if (!isSupabaseConfigured) return;
    const supabase = getSupabaseServiceClient();
    await supabase.from("order_history").insert({
      user_id: userId,
      order_ref: order.order_ref,
      items: order.items,
      recipient_name: order.recipient_name,
      city: order.city,
      // ordered_at defaults to now()
    });
  } else if (sessionId) {
    const state = getAnonMemory(sessionId);
    state.recentOrders.unshift({
      order_ref: order.order_ref,
      items: order.items.map((it) => ({ name: it.name, qty: it.qty, price: it.price })),
      ...(order.recipient_name ? { recipient_name: order.recipient_name } : {}),
      ...(order.city ? { city: order.city } : {}),
      ordered_at: new Date().toISOString().slice(0, 10),
    });
    state.recentOrders = state.recentOrders.slice(0, RECENT_ORDERS);
  }
}
