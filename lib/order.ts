import type { CartLine } from "@/lib/cart";
import type { KaprukaOrderResult } from "@/lib/types";

/**
 * The checkout draft — pure, React-free. ONE object, two editors: the form and
 * the agent both mutate this via `setDraftField` (the single write path). Shaped
 * to the real kapruka_create_order schema (confirmed via probe-tools-list):
 * cart + recipient + delivery + sender + optional gift_message.
 *
 * PII discipline: only a compact *status* (which fields are filled vs missing)
 * is fed back to the model each turn — never the actual phone/address values.
 */

export interface DraftCartItem {
  /** The orderable id — the cart line's variantId (specific selection). */
  product_id: string;
  quantity: number;
  /** Cake-only personalization (≤120 chars); omitted for non-cakes. */
  icing_text?: string;
}

export type LocationType = "house" | "apartment" | "office" | "other";

export interface DraftOrder {
  cart: DraftCartItem[];
  recipient: { name: string; phone: string };
  delivery: {
    address: string;
    city: string;
    location_type: LocationType;
    date: string;
    instructions?: string;
  };
  sender: { name: string; anonymous: boolean };
  gift_message?: string;
}

/** Optional profile used to seed the SENDER (the shopper) — never the recipient. */
export interface CustomerProfile {
  name?: string;
}

// ── Magic Checkout: saved profile for cross-session prefill ─────────────────
// The client fetches these from /api/memory and one-tap prefills the checkout
// panel. Carries the recipient's full delivery details (phone/address) — the
// whole point of "faster than the website". Saved only at an explicit checkout.

export interface SavedRecipient {
  name: string;
  relationship?: string;
  city?: string;
  phone?: string;
  address?: string;
  dietary?: string[];
  allergies?: string[];
}

export interface SavedCustomer {
  /** The shopper's own display name — filled client-side from auth. */
  name?: string;
  default_city?: string;
  default_address?: string;
  default_phone?: string;
}

export interface CheckoutProfile {
  customer: SavedCustomer | null;
  recipients: SavedRecipient[];
}

/** The user's pick at the "Who's this for?" chooser. */
export type RecipientChoice =
  | { kind: "self" }
  | { kind: "recipient"; name: string }
  | { kind: "new" };

/** What a one-tap prefill filled, for the panel's "🧠 Prefilled …" chip. */
export interface PrefillResult {
  draft: DraftOrder;
  summary: string | null;
}

export interface OrderError {
  code: string | null;
  message: string;
}

export interface DeliveryCity {
  name: string;
  aliases?: string[];
}

export function emptyDraft(): DraftOrder {
  return {
    cart: [],
    recipient: { name: "", phone: "" },
    delivery: { address: "", city: "", location_type: "house", date: "", instructions: "" },
    sender: { name: "", anonymous: false },
    gift_message: "",
  };
}

function clone(d: DraftOrder): DraftOrder {
  return {
    cart: d.cart.map((i) => ({ ...i })),
    recipient: { ...d.recipient },
    delivery: { ...d.delivery },
    sender: { ...d.sender },
    gift_message: d.gift_message,
  };
}

/** A cake line — perishable family; only these get an icing_text field. */
export function isCakeProduct(productId: string): boolean {
  return productId.toUpperCase().startsWith("CAKE");
}

/**
 * Sync the draft's `cart` from the live cart state, preserving any icing text
 * already entered for a still-present item. Uses the cart line's variantId as
 * the orderable product_id (the specific selection).
 */
export function syncDraftCart(draft: DraftOrder, lines: CartLine[]): DraftOrder {
  const prev = new Map(draft.cart.map((i) => [i.product_id, i]));
  return {
    ...clone(draft),
    cart: lines.map((l) => {
      const existing = prev.get(l.variantId);
      const item: DraftCartItem = { product_id: l.variantId, quantity: l.qty };
      if (existing?.icing_text) item.icing_text = existing.icing_text;
      return item;
    }),
  };
}

// ── The single write path (form + agent both call this) ───────────────────

const LOCATION_TYPES: LocationType[] = ["house", "apartment", "office", "other"];

/** Field paths the form and the agent may set. */
export const ORDER_FIELDS = [
  "recipient.name",
  "recipient.phone",
  "delivery.address",
  "delivery.city",
  "delivery.date",
  "delivery.location_type",
  "delivery.instructions",
  "sender.name",
  "sender.anonymous",
  "gift_message",
] as const;

export type OrderField = (typeof ORDER_FIELDS)[number];

export function setDraftField(
  draft: DraftOrder,
  path: string,
  value: string,
): DraftOrder {
  const d = clone(draft);
  switch (path) {
    case "recipient.name":
      d.recipient.name = value;
      break;
    case "recipient.phone":
      d.recipient.phone = value;
      break;
    case "delivery.address":
      d.delivery.address = value;
      break;
    case "delivery.city":
      d.delivery.city = value;
      break;
    case "delivery.date":
      d.delivery.date = value;
      break;
    case "delivery.location_type":
      if ((LOCATION_TYPES as string[]).includes(value)) {
        d.delivery.location_type = value as LocationType;
      }
      break;
    case "delivery.instructions":
      d.delivery.instructions = value;
      break;
    case "sender.name":
      d.sender.name = value;
      break;
    case "sender.anonymous":
      d.sender.anonymous = /^(true|1|yes)$/i.test(value.trim());
      break;
    case "gift_message":
      d.gift_message = value;
      break;
    default:
      break; // ignore unknown paths
  }
  return d;
}

export function setDraftIcing(
  draft: DraftOrder,
  productId: string,
  text: string,
): DraftOrder {
  const d = clone(draft);
  d.cart = d.cart.map((i) =>
    i.product_id === productId ? { ...i, icing_text: text || undefined } : i,
  );
  return d;
}

// ── Validation ─────────────────────────────────────────────────────────────

// Sri Lanka mobile: +94 + 9 digits (E.164) or 0 + 9 digits (local).
const PHONE_RE = /^(\+94\d{9}|0\d{9})$/;

export function isValidPhone(phone: string): boolean {
  return PHONE_RE.test(phone.replace(/[\s-]/g, ""));
}

/** Resolve a typed city to its canonical Kapruka name (or null if unknown). */
export function canonicalCity(
  input: string,
  cities: DeliveryCity[],
): string | null {
  const q = input.trim().toLowerCase();
  if (!q) return null;
  for (const c of cities) {
    if (c.name.toLowerCase() === q) return c.name;
    if (c.aliases?.some((a) => a.toLowerCase() === q)) return c.name;
  }
  return null;
}

/** Human-labelled missing fields (in a natural asking order). */
export function draftMissing(draft: DraftOrder): string[] {
  const m: string[] = [];
  if (draft.cart.length === 0) m.push("an item in the bag");
  if (!draft.recipient.name.trim()) m.push("recipient name");
  if (!isValidPhone(draft.recipient.phone)) m.push("recipient phone");
  if (!draft.delivery.address.trim()) m.push("delivery address");
  if (!draft.delivery.city.trim()) m.push("delivery city");
  if (!draft.delivery.date.trim()) m.push("delivery date");
  // The sender ("from") is NOT a blocking field. On a self-order the sender is
  // the recipient (you're sending to yourself), so it defaults to the recipient
  // name at payload time (buildOrderPayload); in gifting it's prefilled from the
  // signed-in shopper. Either way the customer is never asked for it here.
  return m;
}

/** Human-labelled filled fields, complementing draftMissing. */
export function draftFilled(draft: DraftOrder): string[] {
  const f: string[] = [];
  if (draft.cart.length > 0) f.push(`${draft.cart.length} item(s)`);
  if (draft.recipient.name.trim()) f.push("recipient name");
  if (isValidPhone(draft.recipient.phone)) f.push("recipient phone");
  if (draft.delivery.address.trim()) f.push("delivery address");
  if (draft.delivery.city.trim()) f.push("delivery city");
  if (draft.delivery.date.trim()) f.push("delivery date");
  if (draft.sender.name.trim()) f.push("sender name");
  if (draft.gift_message?.trim()) f.push("gift message");
  return f;
}

// ── create_order payload ─────────────────────────────────────────────────

export function buildOrderPayload(draft: DraftOrder): Record<string, unknown> {
  return {
    cart: draft.cart.map((i) => ({
      product_id: i.product_id,
      quantity: i.quantity,
      ...(i.icing_text?.trim() ? { icing_text: i.icing_text.trim() } : {}),
    })),
    recipient: {
      name: draft.recipient.name.trim(),
      phone: draft.recipient.phone.replace(/[\s-]/g, ""),
    },
    delivery: {
      address: draft.delivery.address.trim(),
      city: draft.delivery.city.trim(),
      location_type: draft.delivery.location_type,
      date: draft.delivery.date,
      ...(draft.delivery.instructions?.trim()
        ? { instructions: draft.delivery.instructions.trim() }
        : {}),
    },
    // Default the sender ("from") to the recipient on a self-order — the API
    // needs a name, and sending to yourself means you are both. Gifting prefills
    // the real shopper name upstream, so this fallback only bites self-orders.
    sender: {
      name: draft.sender.name.trim() || draft.recipient.name.trim(),
      anonymous: draft.sender.anonymous,
    },
    ...(draft.gift_message?.trim() ? { gift_message: draft.gift_message.trim() } : {}),
    currency: "LKR",
    response_format: "json",
  };
}

// ── create_order result parsing (object on success, "Error (...)" on fail) ──

const ERROR_RE = /^Error\s*(?:\(([^)]+)\))?:\s*([\s\S]*)$/i;

export function parseOrderResult(raw: unknown): {
  result: KaprukaOrderResult | null;
  error: OrderError | null;
} {
  if (typeof raw === "string") {
    const m = raw.match(ERROR_RE);
    if (m) return { result: null, error: { code: m[1] ?? null, message: (m[2] || raw).trim() } };
    return { result: null, error: { code: null, message: raw } };
  }
  if (raw && typeof raw === "object" && "checkout_url" in raw) {
    return { result: raw as KaprukaOrderResult, error: null };
  }
  return { result: null, error: { code: null, message: "No order confirmation returned." } };
}

/** Friendly message + the field to highlight, for each create_order error code. */
export function orderErrorInfo(error: OrderError): {
  message: string;
  field: "cart" | "recipient" | "address" | "city" | "date" | null;
} {
  switch (error.code) {
    case "empty_cart":
      return { message: "Your bag is empty — add an item before checking out.", field: "cart" };
    case "missing_field":
      return { message: "Some required details are missing — please complete the highlighted fields.", field: null };
    case "past_delivery_date":
    case "date_not_deliverable":
      return { message: "That delivery date won't work — please pick another date.", field: "date" };
    case "city_not_deliverable":
      return { message: "We can't deliver to that city — choose one from the suggestions.", field: "city" };
    case "product_out_of_stock":
      return { message: "An item just went out of stock — please remove it and try again.", field: "cart" };
    case "product_not_found":
      return { message: "An item is no longer available — remove or replace it.", field: "cart" };
    default:
      return { message: "Couldn't create the order. Please review your details and try again.", field: null };
  }
}

// ── Model context (compact, PII-free) ──────────────────────────────────────

/**
 * The `<order_draft>` block injected DURING checkout. Lists which fields are
 * filled vs missing and the subtotal — never the actual values. Tells the agent
 * to ask for one missing field at a time and to commit details via directives.
 */
export function buildDraftContext(draft: DraftOrder, subtotal: string): string {
  const missing = draftMissing(draft);
  const filled = draftFilled(draft);
  // The delivery DATE is collected on a calendar in chat — not by the agent —
  // so surface the other missing fields separately and tell the agent to finish
  // with [[delivery_calendar]] once they're all filled.
  const missingNoDate = missing.filter((m) => m !== "delivery date");
  const dateMissing = missing.includes("delivery date");
  return (
    "<order_draft>\n" +
    "Checkout is in progress (you lead it in chat). Collect any missing field below by asking " +
    "the customer for ALL of them together in ONE short message, and append one directive per " +
    "field [[order_set:FIELD=VALUE]] (allowed FIELDs: recipient.name, recipient.phone, " +
    "delivery.address, delivery.city, delivery.location_type, delivery.instructions, sender.name, " +
    "sender.anonymous, gift_message). NEVER echo back the phone or address values. Use a canonical " +
    "Kapruka city for delivery.city (verify via kapruka_list_delivery_cities). " +
    "DELIVERY DATE: never ASK for it in text and never invent one. If the customer EXPLICITLY states a " +
    "date, set it with [[order_set:delivery.date=YYYY-MM-DD]] (Asia/Colombo, today or later) so the " +
    "calendar preselects and re-checks it; otherwise leave it blank for the customer to pick on the " +
    "calendar. Once every OTHER field is filled, give a one-line summary (items, who " +
    "it's for, city — never the phone/address) and append [[delivery_calendar]] at the very END: the " +
    "app then shows a calendar that checks delivery availability and a 'Place Order' button that " +
    "creates the pay link. If the customer already mentioned a date, STILL append [[delivery_calendar]] " +
    "(it preselects and re-checks that date) — don't re-ask for it. Never call kapruka_create_order " +
    "yourself and never imply you placed the order.\n" +
    `Filled: ${filled.length ? filled.join(", ") : "(none yet)"}\n` +
    `Still need (besides date): ${missingNoDate.length ? missingNoDate.join(", ") : "(nothing — append [[delivery_calendar]] now)"}\n` +
    `Delivery date: ${dateMissing ? "to be picked on the calendar" : "provided (the calendar will re-check it)"}\n` +
    `Items: ${draft.cart.length} · Subtotal: ${subtotal}\n` +
    "</order_draft>"
  );
}

/** The minimal `<order_receipt>` block injected AFTER a successful order. */
export function buildReceiptContext(result: KaprukaOrderResult): string {
  const total = `${result.summary.currency} ${result.summary.grand_total}`;
  return (
    "<order_receipt>\n" +
    `Order placed in TEST MODE. order_ref: ${result.order_ref}; grand total: ${total}. ` +
    "Confirm briefly and warmly; the pay link is already shown in the UI. Do NOT collect " +
    "payment, do not repeat the address/phone, and do not place another order.\n" +
    "</order_receipt>"
  );
}

// ── Agent → draft directives ([[order_set:FIELD=VALUE]]) ───────────────────

const ORDER_DIRECTIVE = /\[\[\s*order_set\s*:\s*([a-z_.]+)\s*=\s*([\s\S]*?)\s*\]\]/gi;
const ALLOWED = new Set<string>(ORDER_FIELDS);

/**
 * Extract `[[order_set:FIELD=VALUE]]` directives the agent appended, returning
 * the allowed (field, value) pairs and the reply with markers stripped.
 */
export function parseOrderDirectives(text: string): {
  sets: Array<{ field: OrderField; value: string }>;
  cleanedText: string;
} {
  const sets: Array<{ field: OrderField; value: string }> = [];
  let match: RegExpExecArray | null;
  ORDER_DIRECTIVE.lastIndex = 0;
  while ((match = ORDER_DIRECTIVE.exec(text)) !== null) {
    const field = match[1].trim();
    const value = match[2].trim();
    if (ALLOWED.has(field)) sets.push({ field: field as OrderField, value });
  }
  const cleanedText = text
    .replace(ORDER_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { sets, cleanedText };
}

// ── Agent → client: place the order ([[place_order]]) ──────────────────────
// The agent never calls create_order itself (it can't see the recipient's saved
// phone/address). Instead, once the user confirms, it appends `[[place_order]]`
// and the CLIENT — which holds the full draft incl. PII — places the order via
// /api/order and drops the pay link into chat. Same hidden-directive contract.
const PLACE_ORDER_DIRECTIVE = /\[\[\s*place_order\s*\]\]/gi;

/** Detect the `[[place_order]]` marker; strip it from displayed text. */
export function parsePlaceOrderDirective(text: string): {
  placeOrder: boolean;
  cleanedText: string;
} {
  PLACE_ORDER_DIRECTIVE.lastIndex = 0;
  const placeOrder = PLACE_ORDER_DIRECTIVE.test(text);
  const cleanedText = text
    .replace(PLACE_ORDER_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { placeOrder, cleanedText };
}

// Agent path final stage: instead of asking for the date in text, the agent
// appends `[[delivery_calendar]]` and the chat renders a calendar (delivery
// availability check) + a "Place Order" button that creates the pay link.
const CALENDAR_DIRECTIVE = /\[\[\s*delivery_calendar\s*\]\]/gi;

/** Detect the `[[delivery_calendar]]` marker; strip it from displayed text. */
export function parseDeliveryCalendarDirective(text: string): {
  showCalendar: boolean;
  cleanedText: string;
} {
  CALENDAR_DIRECTIVE.lastIndex = 0;
  const showCalendar = CALENDAR_DIRECTIVE.test(text);
  const cleanedText = text
    .replace(CALENDAR_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { showCalendar, cleanedText };
}

// Agent → client: who the order is for. When the customer says "for me" / "for
// Amma" in chat (not via the chip), the agent appends [[checkout_for:self]] or
// [[checkout_for:<saved name>]]; the client then prefills the draft from the
// saved profile — the REAL name + phone + address + city — so the agent never
// has to ask for (or guess) the phone or name. Mirrors the chooser-chip prefill.
const CHECKOUT_FOR_DIRECTIVE = /\[\[\s*checkout_for\s*:\s*([^\]]+?)\s*\]\]/gi;

/** Extract the `[[checkout_for:TARGET]]` target ("self" or a recipient name). */
export function parseCheckoutForDirective(text: string): {
  target: string | null;
  cleanedText: string;
} {
  CHECKOUT_FOR_DIRECTIVE.lastIndex = 0;
  const m = CHECKOUT_FOR_DIRECTIVE.exec(text);
  const target = m ? m[1].trim() : null;
  const cleanedText = text
    .replace(CHECKOUT_FOR_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { target, cleanedText };
}

// ── Magic Checkout: one-tap prefill + save-back ─────────────────────────────

/** Apply a list of (field, value) pairs through the single write path, tracking
 *  which delivery/recipient labels got filled (for the prefill chip). */
function applyPrefill(
  draft: DraftOrder,
  pairs: Array<{ field: OrderField; value?: string; label?: string }>,
): PrefillResult {
  let d = draft;
  const filled: string[] = [];
  for (const { field, value, label } of pairs) {
    const v = value?.trim();
    if (!v) continue;
    d = setDraftField(d, field, v);
    if (label) filled.push(label);
  }
  const summary = filled.length ? filled.join(", ") : null;
  return { draft: d, summary };
}

/** "For me" — prefill the recipient + delivery + sender from the shopper's own
 *  saved profile. The shopper IS the recipient here. */
export function prefillForSelf(
  draft: DraftOrder,
  customer: SavedCustomer | null,
  displayName?: string | null,
): PrefillResult {
  const name = (customer?.name || displayName || "").trim();
  const res = applyPrefill(draft, [
    { field: "recipient.name", value: name, label: "name" },
    { field: "recipient.phone", value: customer?.default_phone, label: "phone" },
    { field: "delivery.address", value: customer?.default_address, label: "address" },
    { field: "delivery.city", value: customer?.default_city, label: "city" },
    { field: "sender.name", value: name },
  ]);
  return {
    draft: res.draft,
    summary: res.summary ? `Prefilled your ${res.summary}` : null,
  };
}

/** "For Amma" — prefill the recipient + delivery from a saved recipient, and the
 *  sender from the shopper's own name. */
export function prefillForRecipient(
  draft: DraftOrder,
  recipient: SavedRecipient,
  displayName?: string | null,
): PrefillResult {
  const res = applyPrefill(draft, [
    { field: "recipient.name", value: recipient.name, label: "name" },
    { field: "recipient.phone", value: recipient.phone, label: "phone" },
    { field: "delivery.address", value: recipient.address, label: "address" },
    { field: "delivery.city", value: recipient.city, label: "city" },
    { field: "sender.name", value: displayName ?? undefined },
  ]);
  const who = recipient.name.trim() || "their";
  return {
    draft: res.draft,
    summary: res.summary ? `Prefilled ${who}'s ${res.summary}` : null,
  };
}

/**
 * What the client asks the server to persist after a successful checkout, so the
 * NEXT order for the same person (or self) is one-tap. `self` updates the
 * shopper's own defaults; `recipient` upserts a saved recipient by name. Built
 * from the placed draft — phone/address are persisted ONLY here, on an explicit
 * order (never from Haiku extraction).
 */
export interface CheckoutSaveProfile {
  scope: "self" | "recipient";
  name: string;
  phone?: string;
  address?: string;
  city?: string;
}

/** Derive the save-profile from a placed draft. `self` when the recipient name
 *  matches the signed-in shopper, otherwise a named recipient. */
export function buildSaveProfile(
  draft: DraftOrder,
  displayName?: string | null,
): CheckoutSaveProfile {
  const name = draft.recipient.name.trim();
  const isSelf =
    Boolean(displayName) &&
    name.toLowerCase() === (displayName ?? "").trim().toLowerCase();
  return {
    scope: isSelf ? "self" : "recipient",
    name,
    phone: draft.recipient.phone.trim() || undefined,
    address: draft.delivery.address.trim() || undefined,
    city: draft.delivery.city.trim() || undefined,
  };
}
