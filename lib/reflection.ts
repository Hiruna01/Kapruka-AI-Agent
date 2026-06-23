/**
 * Gated REFLECTION — a cheap, deterministic safety check for high-stakes turns.
 *
 * Scope: the ONLY buffered path is the checkout/confirm step (see `decidePreGate`).
 * That turn renders no product carousel, so holding its prose for the safety check
 * is invisible. The gifting/recommendation path is deliberately NOT gated — buffering
 * a turn that renders a carousel shoves the cards around on screen, and the agent
 * already honours a recipient's allergy/dietary from <memory> proactively, so the
 * backstop adds little there. On a checkout candidate the draft is generated WITHOUT
 * streaming, a single Haiku call screens it for concrete conflicts, and — only if a
 * conflict is found — the main Sonnet agent does ONE revise pass before anything
 * reaches the user.
 *
 * This module is pure and client-safe (no network, no DB): the Haiku call and
 * the buffer→revise orchestration live in the route. Everything here is the
 * deterministic glue — gate detection, payload shaping, and strict validation of
 * the model's verdict — so it can be reasoned about and unit-tested in isolation.
 */
import type { MemoryState } from "@/lib/memory";

/** The model that runs the reflection check — cheap/fast, NOT the Sonnet brain. */
export const REFLECTION_MODEL = "claude-haiku-4-5";

/** System instruction for the Haiku safety check — strict JSON, conflicts only. */
export const REFLECTION_SYSTEM = `You are a safety check for a shopping/gift recommendation. Given the constraints and the items being recommended, return STRICT JSON only: {ok: boolean, issue: string|null, fix: string|null}. Flag ONLY concrete conflicts: (1) an item conflicts with a recipient allergy or dietary restriction, (2) the cart/order total exceeds a stated budget, (3) an item duplicates a recent order. No concrete conflict → ok:true, issue:null, fix:null. Never invent constraints not given. issue = one short phrase; fix = one short instruction. JSON only, no prose.`;

/** Which high-stakes path triggered reflection. */
export type ReflectionKind = "gifting" | "order";

/** One item being recommended this turn (a product card, or a cart line). */
export interface ReflectionItem {
  name: string;
  tags?: string[];
}

/** Exactly the payload the Haiku check is given (mirrors REFLECTION_SYSTEM). */
export interface ReflectionInput {
  recipient_allergies: string[];
  recipient_dietary: string[];
  budget: number | null;
  recent_order_names: string[];
  recommending: ReflectionItem[];
  draft_text: string;
}

/** The validated verdict. `ok:false` is actionable only with an issue/fix. */
export interface ReflectionVerdict {
  ok: boolean;
  issue: string | null;
  fix: string | null;
}

/**
 * The upfront pre-gate decision: what kind of high-stakes turn this is, plus the
 * constraint inputs gathered from memory + the conversation. `null` = not a
 * candidate → the route streams live, exactly as the default path.
 */
export interface ReflectionGate {
  kind: ReflectionKind;
  recipientAllergies: string[];
  recipientDietary: string[];
  budget: number | null;
  recentOrderNames: string[];
}

// ── recipient signals ───────────────────────────────────────────────────────

/** Union every recipient's allergies + dietary restrictions from memory. */
export function collectRecipientConstraints(memory: MemoryState): {
  allergies: string[];
  dietary: string[];
} {
  const allergies = new Set<string>();
  const dietary = new Set<string>();
  for (const r of memory.recipients) {
    for (const a of r.allergies ?? []) if (a.trim()) allergies.add(a.trim());
    for (const d of r.dietary ?? []) if (d.trim()) dietary.add(d.trim());
  }
  return { allergies: Array.from(allergies), dietary: Array.from(dietary) };
}

/** Distinct product names across the customer's recent orders (for dup-checks). */
export function recentOrderNames(memory: MemoryState): string[] {
  const names = new Set<string>();
  for (const o of memory.recentOrders) {
    for (const it of o.items) if (it.name?.trim()) names.add(it.name.trim());
  }
  return Array.from(names);
}

// ── budget detection ────────────────────────────────────────────────────────
// "under 5000", "budget 10,000", "less than Rs 5000", "no more than 8000", and
// the Tanglish/Sinhala "5000 ට අඩුවෙන්" / "5000 ta aduwen".
const BUDGET_RE =
  /\b(?:under|below|less than|max(?:imum)?|budget(?:\s*(?:of|is|:))?|within|up to|no more than|cheaper than|max\.?)\s*(?:rs\.?|lkr|rupees?)?\s*([\d][\d,]*)/i;
const BUDGET_RE_LOCAL = /([\d][\d,]*)\s*(?:ට|ta)\s*(?:අඩුවෙන්|aduwen|adu)/i;

/** First budget cap found scanning the given texts (pass latest-first). */
export function detectBudget(texts: string[]): number | null {
  for (const t of texts) {
    const m = t.match(BUDGET_RE) ?? t.match(BUDGET_RE_LOCAL);
    if (m) {
      const n = parseInt(m[1].replace(/,/g, ""), 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

// ── checkout / confirm intent (the order pre-gate) ──────────────────────────
const CHECKOUT_RE =
  /\b(check ?out|place (?:the |my )?order|confirm (?:the |my )?order|create (?:the )?(?:pay|payment) ?link|pay ?link|complete (?:the |my )?(?:order|purchase)|order now|buy now|finali[sz]e|confirm order|place it|order eka(?:k)? (?:confirm|place|dann?a))\b/i;

/** True when the message asks to check out / confirm an order. */
export function wantsCheckout(text: string): boolean {
  return CHECKOUT_RE.test(text);
}

/**
 * Decide whether this turn is a reflection CANDIDATE, from memory + the
 * conversation, BEFORE the agent runs. Returns the gate (with constraint inputs)
 * or `null` to take the default live-stream path.
 *
 * ONLY the checkout/confirm step is gated: the cart is non-empty AND the message
 * asks to check out. That turn renders no carousel, so buffering its prose for
 * the safety check is invisible. (The gifting/recommendation path is intentionally
 * not gated — buffering a turn that renders product cards shoves them around on
 * screen, and the agent already honours recipient allergies/dietary from <memory>.
 * The `ReflectionKind` union keeps "gifting" as a documented, re-enableable mode.)
 */
export function decidePreGate(opts: {
  memory: MemoryState;
  userText: string;
  userTexts: string[];
  cartCount: number;
}): ReflectionGate | null {
  const { memory, userText, userTexts, cartCount } = opts;

  if (cartCount > 0 && wantsCheckout(userText)) {
    const { allergies, dietary } = collectRecipientConstraints(memory);
    return {
      kind: "order",
      recipientAllergies: allergies,
      recipientDietary: dietary,
      budget: detectBudget(userTexts),
      recentOrderNames: recentOrderNames(memory),
    };
  }

  return null;
}

/** Stable activity id for the reflection "visible thinking" step. */
export const REFLECTION_ACTIVITY_ID = "reflection";

/**
 * The warm, specific status line shown while a buffered turn is being screened —
 * so the gap between the product cards and the prose never reads as dead air.
 */
export function reflectionActivityLabel(gate: ReflectionGate): string {
  if (gate.kind === "order") return "Reviewing your order before checkout…";
  const cons = [...gate.recipientAllergies, ...gate.recipientDietary];
  return cons.length
    ? `Double-checking the picks for ${cons.slice(0, 2).join(" & ")}…`
    : "Double-checking these picks suit them…";
}

/** Cap on items sent to the check — bounds the Haiku token cost. */
const MAX_ITEMS = 24;

/** Shape the exact JSON payload the Haiku check expects. */
export function buildReflectionUserMessage(input: ReflectionInput): string {
  return JSON.stringify({
    recipient_allergies: input.recipient_allergies,
    recipient_dietary: input.recipient_dietary,
    budget: input.budget,
    recent_order_names: input.recent_order_names,
    recommending: input.recommending.slice(0, MAX_ITEMS),
    draft_text: input.draft_text,
  });
}

/**
 * Validate the Haiku output down to a trustworthy verdict. FAIL-OPEN: anything
 * malformed, or an `ok:false` with no concrete issue/fix, is treated as a pass —
 * a broken safety check must never block or degrade a real reply.
 */
export function parseReflectionVerdict(text: string): ReflectionVerdict {
  const pass: ReflectionVerdict = { ok: true, issue: null, fix: null };
  if (!text) return pass;

  const fenced = text.replace(/```(?:json)?/gi, "").trim();
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return pass;

  let raw: unknown;
  try {
    raw = JSON.parse(fenced.slice(start, end + 1));
  } catch {
    return pass;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return pass;

  const o = raw as Record<string, unknown>;
  const ok = typeof o.ok === "boolean" ? o.ok : true;
  const issue =
    typeof o.issue === "string" && o.issue.trim() ? o.issue.trim().slice(0, 200) : null;
  const fix =
    typeof o.fix === "string" && o.fix.trim() ? o.fix.trim().slice(0, 300) : null;

  // Only a genuine ok:false WITH something to act on triggers a revise.
  if (ok === false && (issue || fix)) return { ok: false, issue, fix };
  return pass;
}
