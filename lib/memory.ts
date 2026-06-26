/**
 * MEMORY state block — what the concierge knows about the customer and the
 * people they shop for, across sessions. Mirrors buildCartContext (lib/cart)
 * and buildProductLedger (lib/products): injected into the messages array (NOT
 * the cached system prompt).
 *
 * This carries the FULL useful contents of the three memory tables so the model
 * can actually personalise (default city + address, sizes, brands, every line
 * of a past order, a recipient's relationship/allergies/notes). The only things
 * deliberately left out are non-shopping internals (row ids, raw timestamps,
 * placeholder product ids) — see lib/supabase/memory-server projections.
 */

export interface MemoryCustomer {
  default_city?: string;
  default_address?: string;
  preferences?: string[];
  brands?: string[];
  sizes?: Record<string, string>;
  dietary?: string[];
}

export interface MemoryRecipient {
  name: string;
  relationship?: string;
  city?: string;
  preferences?: string[];
  dietary?: string[];
  allergies?: string[];
  notes?: string;
}

export interface MemoryOrderItem {
  name: string;
  qty: number;
  price: number;
}

export interface MemoryOrder {
  order_ref?: string;
  items: MemoryOrderItem[];
  recipient_name?: string;
  city?: string;
  /** "YYYY-MM-DD" — the order date, no precise time. */
  ordered_at: string;
}

export interface MemoryState {
  customer: MemoryCustomer | null;
  recipients: MemoryRecipient[];
  recentOrders: MemoryOrder[];
}

export function emptyMemory(): MemoryState {
  return { customer: null, recipients: [], recentOrders: [] };
}

// Order history is the heaviest part of <memory> (full item lines per order) and
// is only useful when the customer is reordering, reviewing, or tracking past
// orders. We inject it ONLY when the latest message shows that intent — every
// other turn skips both the DB read and the tokens. Profile + recipients stay
// in every turn (small, and valuable for proactive personalisation).
const ORDER_INTENT =
  /\b(re-?order|order(?:s)? again|order again|same (?:order|as last|thing|one) again|same as (?:last|before)|last (?:order|time)|previous order|past orders?|order history|my orders?|recent orders?|track(?:ing)?|order status|order ref|what did i (?:order|buy|get)|ordered before|bought before|the usual|usual order)\b/i;

/** True when the user's message is about past orders (reorder / review / track). */
export function wantsOrderHistory(text: string): boolean {
  return ORDER_INTENT.test(text);
}

/**
 * A stable id for THIS browser tab session (sessionStorage — cleared when the
 * tab closes). Lets the server scope anonymous, in-session memory. Returns ""
 * during SSR.
 */
export function getClientSessionId(): string {
  if (typeof window === "undefined") return "";
  const KEY = "kapruka-session-id";
  try {
    let id = window.sessionStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID();
      window.sessionStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return "";
  }
}

// The agent makes its memory use VISIBLE: when a fact from <memory> actually
// shaped a reply (defaulted a city, honoured an allergy, prefilled the sender,
// suggested a reorder), it appends a hidden directive `[[recall:warm phrase]]`.
// Same contract as [[add_to_cart:ID]] / [[order_set:FIELD=VALUE]] — the client
// parses these, renders each phrase as a "🧠 Remembered" chip, and strips the
// markers before display.
const RECALL_DIRECTIVE = /\[\[\s*recall\s*:\s*([^\]]+?)\s*\]\]/gi;

/**
 * Pull `[[recall:TEXT]]` markers out of an assistant reply: returns the recall
 * phrases (in order, de-duped) and the text with the markers removed. Mirrors
 * parseCartDirectives / parseOrderDirectives.
 */
export function parseRecallDirectives(text: string): {
  recalls: string[];
  cleanedText: string;
} {
  const recalls: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  RECALL_DIRECTIVE.lastIndex = 0;
  while ((match = RECALL_DIRECTIVE.exec(text)) !== null) {
    const phrase = match[1].trim();
    const key = phrase.toLowerCase();
    if (phrase && !seen.has(key)) {
      seen.add(key);
      recalls.push(phrase);
    }
  }
  const cleanedText = text
    .replace(RECALL_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { recalls, cleanedText };
}

// Magic Checkout: at the start of checkout the agent asks "Who's this for?" and
// appends `[[recipient_chooser]]`. The client renders quick-action chips ("For
// me", "For Amma", "Someone new") from the saved profile — the agent never needs
// to know the recipient names. Same hidden-directive contract as [[recall:…]].
const CHOOSER_DIRECTIVE = /\[\[\s*recipient_chooser\s*\]\]/gi;

/** Detect the `[[recipient_chooser]]` marker; strip it from displayed text. */
export function parseChooserDirective(text: string): {
  showChooser: boolean;
  cleanedText: string;
} {
  CHOOSER_DIRECTIVE.lastIndex = 0;
  const showChooser = CHOOSER_DIRECTIVE.test(text);
  const cleanedText = text
    .replace(CHOOSER_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { showChooser, cleanedText };
}

function customerHasData(c: MemoryCustomer | null): c is MemoryCustomer {
  if (!c) return false;
  return Boolean(
    c.default_city ||
      c.default_address ||
      c.preferences?.length ||
      c.brands?.length ||
      (c.sizes && Object.keys(c.sizes).length) ||
      c.dietary?.length,
  );
}

/** True when there's nothing worth telling the model about. */
export function isMemoryEmpty(m: MemoryState): boolean {
  return (
    !customerHasData(m.customer) &&
    m.recipients.length === 0 &&
    m.recentOrders.length === 0
  );
}

// ── compact serialisers ─────────────────────────────────────────────────────
// A tiny pseudo-JSON emitter: quoted strings, only non-empty fields, one line
// per top-level entry. Rich in content, lean in punctuation.

const q = (s: string) => `"${s.replace(/"/g, "'")}"`;
const strArr = (xs: string[]) => `[${xs.map(q).join(", ")}]`;

function strField(key: string, value: string | undefined): string | null {
  return value ? `${key}: ${q(value)}` : null;
}
function arrField(key: string, value: string[] | undefined): string | null {
  return value && value.length ? `${key}: ${strArr(value)}` : null;
}
function numField(key: string, value: number): string {
  return `${key}: ${value}`;
}
function sizesField(sizes: Record<string, string> | undefined): string | null {
  if (!sizes) return null;
  const entries = Object.entries(sizes).filter(([, v]) => v);
  if (!entries.length) return null;
  return `sizes: { ${entries.map(([k, v]) => `${k}: ${q(v)}`).join(", ")} }`;
}
function obj(fields: Array<string | null>): string {
  return `{ ${fields.filter(Boolean).join(", ")} }`;
}

function customerLine(c: MemoryCustomer): string {
  return `customer: ${obj([
    strField("default_city", c.default_city),
    strField("default_address", c.default_address),
    arrField("preferences", c.preferences),
    arrField("brands", c.brands),
    sizesField(c.sizes),
    arrField("dietary", c.dietary),
  ])}`;
}

function recipientObj(r: MemoryRecipient): string {
  return obj([
    strField("name", r.name),
    strField("relationship", r.relationship),
    strField("city", r.city),
    arrField("preferences", r.preferences),
    arrField("dietary", r.dietary),
    arrField("allergies", r.allergies),
    strField("notes", r.notes),
  ]);
}

function orderObj(o: MemoryOrder): string {
  const items = o.items.map((it) =>
    obj([strField("name", it.name), numField("qty", it.qty), numField("price", it.price)]),
  );
  return obj([
    strField("order_ref", o.order_ref),
    `items: [${items.join(", ")}]`,
    strField("recipient_name", o.recipient_name),
    strField("city", o.city),
    strField("ordered_at", o.ordered_at),
  ]);
}

/**
 * Emit the `<memory>` block, or `null` when there's nothing to say (so an
 * anonymous shopper with no memory gets no block at all — same as an empty cart).
 */
export function buildMemoryContext(memory: MemoryState): string | null {
  if (isMemoryEmpty(memory)) return null;

  const lines: string[] = [];
  if (customerHasData(memory.customer)) lines.push(customerLine(memory.customer));
  if (memory.recipients.length > 0) {
    lines.push(`recipients: [${memory.recipients.map(recipientObj).join(", ")}]`);
  }
  if (memory.recentOrders.length > 0) {
    lines.push(`recent_orders: [${memory.recentOrders.map(orderObj).join(", ")}]`);
  }

  if (lines.length === 0) return null;
  return `<memory>\n${lines.join("\n")}\n</memory>`;
}
