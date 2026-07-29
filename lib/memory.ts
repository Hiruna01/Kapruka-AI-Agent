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

// ── Recall backstop ─────────────────────────────────────────────────────────
//
// The agent is told to append `[[recall:…]]` whenever a <memory> fact shaped its
// reply, but that instruction competes with ~200 lines of other prompt and it
// does get skipped — the reply personalises correctly while the chip silently
// goes missing (exactly the feature we most want visible). So when a turn used
// memory and emitted NO recall of its own, we derive the chips ourselves.
//
// DELIBERATELY CONSERVATIVE: it only fires on high-signal, distinctive facts —
// allergies, dietary needs, a saved city, a favourite brand, a multi-word
// preference — and never on a term the customer themselves just used (then the
// agent is echoing them, not remembering). A missed chip is a small loss; a
// chip claiming a recall that never happened is fake chrome, which this app
// doesn't do.

const MAX_FALLBACK_RECALLS = 1;
const MIN_TERM_LENGTH = 3;

/** "nuts" → ["nuts", "nut"], so a reply saying "nut-free" still matches. */
function termVariants(term: string): string[] {
  const t = term.trim().toLowerCase();
  const out = [t];
  if (t.endsWith("s") && t.length > 3) out.push(t.slice(0, -1));
  return out.filter((v) => v.length >= MIN_TERM_LENGTH);
}

/**
 * Whole-word-ish containment, case- and punctuation-insensitive. The boundary
 * class is non-alphanumeric, so "nut" matches inside "nut-free" (a real phrasing
 * the agent uses) but not inside "nutmeg".
 */
function mentionsAny(haystack: string, terms: string[]): boolean {
  const hay = haystack.toLowerCase();
  return terms.some((t) => {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}('?s)?([^a-z0-9]|$)`, "i").test(hay);
  });
}

interface FallbackCandidate {
  /** Accepted spellings of the memory value; any match counts. */
  terms: string[];
  /** The chip text shown to the customer. */
  phrase: string;
  /** Lower sorts first — an allergy is a better chip than a saved city. */
  rank: number;
}

/**
 * Derive recall chips for a reply that demonstrably leaned on <memory> but
 * carried no `[[recall:…]]` of its own. `userText` is the customer's own latest
 * message — any fact THEY just mentioned is excluded, since repeating it back
 * isn't remembering.
 *
 * Pure and client-safe: same module as buildMemoryContext, testable in isolation.
 */
export function detectUsedMemoryFacts(
  replyText: string,
  memory: MemoryState,
  userText = "",
): string[] {
  if (!replyText.trim()) return [];

  const candidates: FallbackCandidate[] = [];

  // NOTE: free-text `preferences` are deliberately NOT candidates. They're the
  // most numerous facts but the least provable — a reply mentioning "fresh
  // flowers" to a florist query hasn't necessarily remembered anything. Only
  // constraints and identity-ish facts, which the agent could not have known
  // without memory, earn a chip.
  for (const r of memory.recipients) {
    const who = r.name.trim();
    if (!who) continue;
    for (const allergy of r.allergies ?? []) {
      const singular = allergy.trim().toLowerCase().replace(/s$/, "");
      candidates.push({
        terms: termVariants(allergy),
        phrase: `Remembered ${who}'s ${singular} allergy`,
        rank: 0,
      });
    }
    for (const diet of r.dietary ?? []) {
      candidates.push({
        terms: termVariants(diet),
        phrase: `Kept it ${diet.toLowerCase()} for ${who}`,
        rank: 1,
      });
    }
  }

  const c = memory.customer;
  if (c) {
    for (const diet of c.dietary ?? []) {
      candidates.push({
        terms: termVariants(diet),
        phrase: `Kept it ${diet.toLowerCase()}`,
        rank: 1,
      });
    }
    for (const brand of c.brands ?? []) {
      candidates.push({
        terms: termVariants(brand),
        phrase: `You usually pick ${brand}`,
        rank: 2,
      });
    }
    if (c.default_city) {
      candidates.push({
        terms: termVariants(c.default_city),
        phrase: `Delivering to ${c.default_city}, as usual`,
        rank: 3,
      });
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const cand of candidates.sort((a, b) => a.rank - b.rank)) {
    if (out.length >= MAX_FALLBACK_RECALLS) break;
    if (!mentionsAny(replyText, cand.terms)) continue;
    if (mentionsAny(userText, cand.terms)) continue; // they said it, not us
    const key = cand.phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cand.phrase);
  }
  return out;
}

// ── Recall chip policy ──────────────────────────────────────────────────────
//
// A recall is a MOMENT of recognition, not a status bar. Left to the prompt
// alone the agent swings between never chipping and chipping every turn — so
// the limits live here, deterministically, where they can't drift:
//
//   • at most ONE chip per turn,
//   • no chip longer than a glanceable phrase,
//   • and never the same fact twice in one conversation — EXCEPT at checkout,
//     where a saved address or an allergy re-earns its place because that's
//     the moment the memory actually pays off.

export const MAX_RECALL_CHIPS_PER_TURN = 1;
/** Longer than this reads as a data dump, not a chip (~6 words). */
export const MAX_RECALL_CHIP_LENGTH = 52;

/** Scaffolding words that carry no fact — ignored when comparing two chips. */
const CHIP_STOPWORDS = new Set([
  "remembered", "remember", "using", "used", "your", "yours", "her", "his",
  "their", "them", "the", "and", "for", "with", "of", "to", "it", "that",
  "this", "you", "usually", "pick", "picks", "kept", "keep", "loves", "love",
  "matches", "match", "preference", "preferences", "saved", "usual", "still",
  "are", "is", "in", "on", "as", "like", "likes", "delivering", "delivery",
]);

/** The distinctive words of a chip — what actually identifies the fact. */
function chipKey(phrase: string): Set<string> {
  return new Set(
    phrase
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !CHIP_STOPWORDS.has(w)),
  );
}

/**
 * Same underlying fact? Compared by CONTAINMENT, not equality, so a terse
 * "Remembered Amma's nut allergy" is recognised as a repeat of the earlier,
 * wordier "Matches Amma's love for eggless ribbon cake … and her nut allergy".
 */
function sameFact(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  let overlap = 0;
  for (const w of Array.from(a)) if (b.has(w)) overlap++;
  return overlap / Math.min(a.size, b.size) >= 0.6;
}

/**
 * Apply the chip policy to one turn's candidate phrases (whether they came from
 * the agent's own `[[recall:…]]` or the server backstop).
 *
 * `alreadyShown` is every chip rendered earlier in this conversation.
 * `isCheckoutTurn` lifts the repeat ban — see the note above.
 *
 * Pure: no React, no network, trivially testable.
 */
export function filterRecallChips(
  phrases: string[],
  opts: { alreadyShown: string[]; isCheckoutTurn?: boolean },
): string[] {
  // At checkout, past chips don't block a repeat — but we still never show the
  // same fact twice within the one turn.
  const blocked = opts.isCheckoutTurn ? [] : opts.alreadyShown.map(chipKey);
  const out: string[] = [];

  for (const phrase of phrases) {
    if (out.length >= MAX_RECALL_CHIPS_PER_TURN) break;
    const text = phrase.trim();
    if (!text || text.length > MAX_RECALL_CHIP_LENGTH) continue;
    const key = chipKey(text);
    if (key.size === 0) continue;
    if (blocked.some((prev) => sameFact(key, prev))) continue;
    blocked.push(key);
    out.push(text);
  }
  return out;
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
