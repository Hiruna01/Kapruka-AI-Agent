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
  if (!draft.sender.name.trim()) m.push("your name (sender)");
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
    sender: { name: draft.sender.name.trim(), anonymous: draft.sender.anonymous },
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
  return (
    "<order_draft>\n" +
    "Checkout is in progress. Help the user complete the order: ask for ONE missing field " +
    "at a time in a natural order, and never ask for something already filled. NEVER echo " +
    "back the phone or address values. When the user provides a detail, confirm briefly and " +
    "append a directive [[order_set:FIELD=VALUE]] (allowed FIELDs: recipient.name, " +
    "recipient.phone, delivery.address, delivery.city, delivery.date, delivery.location_type, " +
    "delivery.instructions, sender.name, sender.anonymous, gift_message). For delivery.city use " +
    "a canonical Kapruka city. Confirm the whole order before the user presses 'Create pay link' " +
    "— never imply you placed the order yourself. Do not re-list the full order in prose.\n" +
    `Filled: ${filled.length ? filled.join(", ") : "(none yet)"}\n` +
    `Missing: ${missing.length ? missing.join(", ") : "(none — ready to create the pay link)"}\n` +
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
