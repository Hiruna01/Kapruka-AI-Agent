/**
 * Memory WRITE-BACK: pure, client-safe extraction + validation + merge helpers.
 * After each turn a cheap Haiku call proposes durable facts as JSON; everything
 * here is deterministic and never trusts that output blind — it whitelists
 * fields, coerces types, strips anything PII-shaped, and merges (never clobbers)
 * into the stored profile. The Haiku call + DB writes live in
 * lib/supabase/memory-server (server-only); this module stays pure so it can be
 * reasoned about and unit-tested without a network or a database.
 */
import type {
  CustomerProfileData,
  OrderHistoryItem,
  RecipientProfileData,
} from "@/lib/supabase/memory";
import type { MemoryState } from "@/lib/memory";
import { isValidPhone, type CheckoutSaveProfile } from "@/lib/order";

/** The model used for extraction — cheap + fast, NOT the Sonnet chat brain. */
export const EXTRACT_MODEL = "claude-haiku-4-5";

// ── Extraction shape (what the validator returns) ───────────────────────────
export interface ExtractedCustomer {
  preferences?: string[];
  sizes?: Record<string, string>;
  brands?: string[];
  dietary?: string[];
  default_city?: string;
}
export interface ExtractedRecipient {
  name: string;
  relationship?: string;
  city?: string;
  preferences?: string[];
  dietary?: string[];
  allergies?: string[];
}
export interface ExtractedFacts {
  customer?: ExtractedCustomer;
  recipients?: ExtractedRecipient[];
}

/** System instruction for the Haiku extractor — strict JSON, durable only. */
export const EXTRACTION_SYSTEM = `You extract durable, reusable shopping facts from ONE customer↔concierge exchange for a Sri Lankan e-commerce concierge. Output STRICT JSON only — no markdown, no code fences, no prose.

Schema (include a key ONLY when you have a confident, lasting value for it):
{
  "customer": {
    "preferences": string[],            // lasting tastes/styles the SHOPPER stated about THEMSELVES
    "sizes": { "<item>": "<size>" },    // e.g. {"shirt":"M","shoe":"UK 9"}
    "brands": string[],                 // brands the shopper likes
    "dietary": string[],                // the shopper's OWN dietary needs
    "default_city": string              // the shopper's OWN usual delivery city
  },
  "recipients": [
    {
      "name": string,                   // REQUIRED — a person they shop FOR (e.g. "Amma")
      "relationship": string,           // e.g. "Mother"
      "city": string,
      "preferences": string[],
      "dietary": string[],
      "allergies": string[]
    }
  ]
}

Rules:
- Only DURABLE facts worth recalling next time — not one-off requests ("a cake for today"), not transient state, not names of products merely browsed.
- Attribute correctly: facts about the shopper go under "customer"; facts about someone they're buying for go in a "recipients" entry under that person's name.
- NEVER include phone numbers, street addresses, payment details, or order ids. (default_city is allowed; full addresses are NOT.)
- If the exchange holds nothing durable, return exactly {}.
- Output JSON only.`;

// ── deterministic cleaners ──────────────────────────────────────────────────
const MAX_ITEM_LEN = 80;
const MAX_ARRAY = 12;
const MAX_RECIPIENTS = 6;
// A run of 6+ digits looks like a phone/order number — never store it, even if
// the model slipped it into an allowed field.
const PII_DIGITS = /\d{6,}/;

function cleanStr(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (!s || s.length > MAX_ITEM_LEN || PII_DIGITS.test(s)) return undefined;
  return s;
}

function cleanStrArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of v) {
    const s = cleanStr(item);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= MAX_ARRAY) break;
  }
  return out.length ? out : undefined;
}

function cleanSizes(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    const key = cleanStr(k);
    const value = cleanStr(val);
    if (!key || !value) continue;
    out[key] = value;
    if (++n >= MAX_ARRAY) break;
  }
  return n ? out : undefined;
}

function pickDefined<T extends object>(obj: T): T | undefined {
  return Object.keys(obj).length ? obj : undefined;
}

/**
 * Parse the model's output and validate it down to ONLY the allowed fields and
 * shapes. Anything malformed, unknown, or PII-shaped is dropped. Returns `{}`
 * (via empty object) when nothing survives.
 */
export function parseAndValidateExtraction(text: string): ExtractedFacts {
  if (!text) return {};
  // Strip code fences / stray prose around the JSON, then take the outermost
  // object braces.
  const fenced = text.replace(/```(?:json)?/gi, "").trim();
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return {};

  let raw: unknown;
  try {
    raw = JSON.parse(fenced.slice(start, end + 1));
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;

  const facts: ExtractedFacts = {};

  // customer
  if (obj.customer && typeof obj.customer === "object" && !Array.isArray(obj.customer)) {
    const c = obj.customer as Record<string, unknown>;
    const customer: ExtractedCustomer = {};
    const preferences = cleanStrArray(c.preferences);
    const brands = cleanStrArray(c.brands);
    const dietary = cleanStrArray(c.dietary);
    const sizes = cleanSizes(c.sizes);
    const default_city = cleanStr(c.default_city);
    if (preferences) customer.preferences = preferences;
    if (brands) customer.brands = brands;
    if (dietary) customer.dietary = dietary;
    if (sizes) customer.sizes = sizes;
    if (default_city) customer.default_city = default_city;
    const kept = pickDefined(customer);
    if (kept) facts.customer = kept;
  }

  // recipients
  if (Array.isArray(obj.recipients)) {
    const recipients: ExtractedRecipient[] = [];
    for (const item of obj.recipients) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const name = cleanStr(r.name);
      if (!name) continue; // name is required
      const rec: ExtractedRecipient = { name };
      const relationship = cleanStr(r.relationship);
      const city = cleanStr(r.city);
      const preferences = cleanStrArray(r.preferences);
      const dietary = cleanStrArray(r.dietary);
      const allergies = cleanStrArray(r.allergies);
      if (relationship) rec.relationship = relationship;
      if (city) rec.city = city;
      if (preferences) rec.preferences = preferences;
      if (dietary) rec.dietary = dietary;
      if (allergies) rec.allergies = allergies;
      recipients.push(rec);
      if (recipients.length >= MAX_RECIPIENTS) break;
    }
    if (recipients.length) facts.recipients = recipients;
  }

  return facts;
}

export function isEmptyFacts(f: ExtractedFacts): boolean {
  return !f.customer && (!f.recipients || f.recipients.length === 0);
}

// ── merges (don't clobber) ──────────────────────────────────────────────────
const MERGE_CAP = 20;

/** Union two string lists, existing first, case-insensitive de-dupe, capped. */
export function unionStrings(
  existing: string[] | undefined,
  add: string[] | undefined,
): string[] | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of [...(existing ?? []), ...(add ?? [])]) {
    const key = s.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(s.trim());
    if (out.length >= MERGE_CAP) break;
  }
  return out.length ? out : undefined;
}

/**
 * Merge extracted customer facts into the stored profile WITHOUT clobbering:
 * arrays are unioned, sizes shallow-merged, default_city updated when given;
 * default_address (and anything else already stored) is preserved untouched.
 * Works for both the DB jsonb (CustomerProfileData) and the session MemoryState
 * customer — they share the same field shape.
 */
export function mergeCustomerData(
  existing: CustomerProfileData,
  add: ExtractedCustomer,
): CustomerProfileData {
  const out: CustomerProfileData = { ...existing };
  const preferences = unionStrings(existing.preferences, add.preferences);
  const brands = unionStrings(existing.brands, add.brands);
  const dietary = unionStrings(existing.dietary, add.dietary);
  if (preferences) out.preferences = preferences;
  if (brands) out.brands = brands;
  if (dietary) out.dietary = dietary;
  if (add.sizes) out.sizes = { ...(existing.sizes ?? {}), ...add.sizes };
  if (add.default_city) out.default_city = add.default_city;
  // out.default_address intentionally left as-is (never set from extraction).
  return out;
}

/** Merge recipient profile arrays (preferences/dietary/allergies); keep notes. */
export function mergeRecipientProfile(
  existing: RecipientProfileData,
  add: Pick<ExtractedRecipient, "preferences" | "dietary" | "allergies">,
): RecipientProfileData {
  const out: RecipientProfileData = { ...existing };
  const preferences = unionStrings(existing.preferences, add.preferences);
  const dietary = unionStrings(existing.dietary, add.dietary);
  const allergies = unionStrings(existing.allergies, add.allergies);
  if (preferences) out.preferences = preferences;
  if (dietary) out.dietary = dietary;
  if (allergies) out.allergies = allergies;
  return out;
}

/**
 * Apply validated facts to an anonymous session MemoryState IN PLACE (the anon
 * store holds the reference). Mirrors the DB merge: union arrays, fill missing
 * scalars, never clobber.
 */
export function applyFactsToMemoryState(state: MemoryState, facts: ExtractedFacts): void {
  if (facts.customer) {
    state.customer = mergeCustomerData(state.customer ?? {}, facts.customer);
  }
  for (const r of facts.recipients ?? []) {
    const hit = state.recipients.find(
      (x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase(),
    );
    if (hit) {
      hit.preferences = unionStrings(hit.preferences, r.preferences) ?? hit.preferences;
      hit.dietary = unionStrings(hit.dietary, r.dietary) ?? hit.dietary;
      hit.allergies = unionStrings(hit.allergies, r.allergies) ?? hit.allergies;
      if (!hit.relationship && r.relationship) hit.relationship = r.relationship;
      if (!hit.city && r.city) hit.city = r.city;
    } else {
      state.recipients.push({
        name: r.name,
        ...(r.relationship ? { relationship: r.relationship } : {}),
        ...(r.city ? { city: r.city } : {}),
        ...(r.preferences ? { preferences: r.preferences } : {}),
        ...(r.dietary ? { dietary: r.dietary } : {}),
        ...(r.allergies ? { allergies: r.allergies } : {}),
      });
    }
  }
}

/**
 * Strip the app's injected context blocks (<shown_products>, <cart>, …, <memory>)
 * from a user turn so only the human's actual words feed extraction.
 */
export function stripContextBlocks(text: string): string {
  const idx = text.search(
    /\n*\s*<(shown_products|cart|order_draft|order_receipt|memory)>/,
  );
  return (idx >= 0 ? text.slice(0, idx) : text).trim();
}

/** Strip hidden [[directive]] markers from assistant text before extraction. */
export function stripDirectiveMarkers(text: string): string {
  return text.replace(/\[\[[^\]]*\]\]/g, " ").replace(/\s{2,}/g, " ").trim();
}

// ── Magic Checkout: validate the save-back profile ──────────────────────────
// Unlike Haiku extraction (which strips phone/address as PII), this path DELI-
// BERATELY persists phone + address — but only because the user just placed an
// order with them. Still validated: phone must be a real SL mobile, address/city
// are trimmed + capped, scope is whitelisted, name is required.
const MAX_ADDRESS_LEN = 200;
const MAX_NAME_LEN = 80;

export function validateCheckoutProfile(raw: unknown): CheckoutSaveProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const scope = o.scope === "self" || o.scope === "recipient" ? o.scope : null;
  if (!scope) return null;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, MAX_NAME_LEN) : "";
  if (!name) return null;

  const out: CheckoutSaveProfile = { scope, name };
  if (typeof o.phone === "string" && isValidPhone(o.phone)) {
    out.phone = o.phone.replace(/[\s-]/g, "");
  }
  if (typeof o.address === "string" && o.address.trim()) {
    out.address = o.address.trim().slice(0, MAX_ADDRESS_LEN);
  }
  if (typeof o.city === "string" && o.city.trim()) {
    out.city = o.city.trim().slice(0, MAX_NAME_LEN);
  }
  return out;
}

const MAX_ORDER_ITEMS = 30;

/**
 * Validate client-supplied order line items down to the order_history shape
 * `{ id, name, qty, price }`. Never trusts the client blind: requires a name,
 * coerces qty (1–99) and price (≥0), caps the count. (order_history holds no
 * phone/address by schema, so there's no PII to strip here.)
 */
export function validateOrderItems(raw: unknown): OrderHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: OrderHistoryItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, 120) : "";
    if (!name) continue;
    const id = typeof o.id === "string" ? o.id.trim().slice(0, 80) : "";
    const qtyN = Number(o.qty);
    const qty = Number.isFinite(qtyN) ? Math.min(99, Math.max(1, Math.round(qtyN))) : 1;
    const priceN = Number(o.price);
    const price = Number.isFinite(priceN) && priceN >= 0 ? Math.round(priceN) : 0;
    out.push({ id, name, qty, price });
    if (out.length >= MAX_ORDER_ITEMS) break;
  }
  return out;
}
