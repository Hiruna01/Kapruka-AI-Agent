import type { KaprukaPrice, KaprukaProduct } from "@/lib/types";
import { formatPrice } from "@/lib/types";
import { cleanProductName } from "@/lib/products";

/**
 * The shopping cart — pure, React-free logic. The cart is client-side state
 * owned by ChatContainer (the single source of truth); there is NO MCP/agent
 * tool for mutating it. The cart only reaches the MCP at checkout, via
 * `kapruka_create_order`. Adds happen on explicit user action only; edits and
 * removes are UI-only. The model sees a compact summary each turn
 * (`buildCartContext`), mirroring `buildProductLedger` in lib/products.ts.
 */

export interface CartLine {
  /** Dedupe key — the chosen variant id, or the product id when there's no variant. */
  variantId: string;
  productId: string;
  name: string;
  /** Human-readable variant label ("1kg", "Grey Printed / XL"); "" when none. */
  variantName: string;
  unitPrice: KaprukaPrice;
  qty: number;
  /** Rendered exactly as the MCP returned it — never reconstructed. */
  imageUrl: string;
}

/** A line to add — everything but the quantity (defaults to 1, or increments). */
export type CartLineInput = Omit<CartLine, "qty">;

/**
 * Add a line. If the same `variantId` is already in the bag, increment its
 * quantity rather than duplicating the row.
 */
export function addLine(
  cart: CartLine[],
  line: CartLineInput,
  qty = 1,
): CartLine[] {
  const i = cart.findIndex((l) => l.variantId === line.variantId);
  if (i === -1) return [...cart, { ...line, qty }];
  return cart.map((l, idx) => (idx === i ? { ...l, qty: l.qty + qty } : l));
}

/** Remove a line entirely. */
export function removeLine(cart: CartLine[], variantId: string): CartLine[] {
  return cart.filter((l) => l.variantId !== variantId);
}

/** Set an explicit quantity; a quantity of 0 (or less) removes the line. */
export function setQty(
  cart: CartLine[],
  variantId: string,
  qty: number,
): CartLine[] {
  if (qty <= 0) return removeLine(cart, variantId);
  return cart.map((l) => (l.variantId === variantId ? { ...l, qty } : l));
}

/** Total number of items in the bag (sum of quantities) — for the badge. */
export function cartCount(cart: CartLine[]): number {
  return cart.reduce((n, l) => n + l.qty, 0);
}

/** Sum of unitPrice.amount × qty. Cart prices are assumed one currency (LKR). */
export function cartSubtotal(cart: CartLine[]): number {
  return cart.reduce((sum, l) => sum + l.unitPrice.amount * l.qty, 0);
}

/** The subtotal as a displayable price, or null when the bag is empty. */
export function cartSubtotalPrice(cart: CartLine[]): KaprukaPrice | null {
  if (cart.length === 0) return null;
  return { amount: cartSubtotal(cart), currency: cart[0].unitPrice.currency };
}

/** Build a (variant-less) cart line from a product — for card / verbal adds. */
export function lineFromProduct(p: KaprukaProduct): CartLineInput {
  return {
    variantId: p.id,
    productId: p.id,
    // Chat-delivered products arrive pre-cleaned, but products from other
    // paths (/api/product panel adds) may still carry the feed's HTML junk.
    name: cleanProductName(p.name),
    variantName: "",
    unitPrice: p.price,
    imageUrl: p.image_url,
  };
}

// The agent can't mutate the cart (no cart tool by design). Instead, when the
// user EXPLICITLY asks to add an item, it appends a hidden directive of the form
// `[[add_to_cart:<product_id>]]` to its reply. The client parses these, commits
// the add from its own product state, and strips the markers before display.
const ADD_DIRECTIVE = /\[\[\s*add_to_cart\s*:\s*([^\]]+?)\s*\]\]/gi;

/**
 * Pull `[[add_to_cart:ID]]` markers out of an assistant reply: returns the
 * referenced product ids and the text with the markers removed (whitespace
 * tidied). Adds are still user-initiated — the model only emits a marker when
 * the user explicitly asked to add something.
 */
export function parseCartDirectives(text: string): {
  productIds: string[];
  cleanedText: string;
} {
  const productIds: string[] = [];
  let match: RegExpExecArray | null;
  ADD_DIRECTIVE.lastIndex = 0;
  while ((match = ADD_DIRECTIVE.exec(text)) !== null) {
    const id = match[1].trim();
    if (id) productIds.push(id);
  }
  const cleanedText = text
    .replace(ADD_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { productIds, cleanedText };
}

/** A line's label: "Name (variant)" or just "Name". */
function lineLabel(l: CartLine): string {
  return l.variantName ? `${l.name} (${l.variantName})` : l.name;
}

/**
 * The compact `<cart>` context block appended to each user turn — mirrors
 * `buildProductLedger`. Only variantId/name/qty/unit price reach the model;
 * never full product payloads. Returns null when the bag is empty.
 */
export function buildCartContext(cart: CartLine[]): string | null {
  if (cart.length === 0) return null;
  const rows = cart
    .map(
      (l) =>
        `  - ${l.variantId} · ${lineLabel(l)} · qty ${l.qty} · ${formatPrice(l.unitPrice)} each`,
    )
    .join("\n");
  const subtotal = formatPrice(cartSubtotalPrice(cart) as KaprukaPrice);

  return (
    "<cart>\n" +
    "The user's current shopping bag. The drawer already shows it visually, so do " +
    "NOT re-list it in prose — a brief one-line confirmation only. You may answer " +
    '"what\'s in my bag?" and reason about the subtotal/budget from this. Only add ' +
    "items when the user explicitly asks; never add on your own initiative. Do not " +
    "mention this block.\n\n" +
    rows +
    `\n  Subtotal (delivery confirmed at checkout): ${subtotal}` +
    "\n</cart>"
  );
}
