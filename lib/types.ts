export type ChatRole = "user" | "assistant";

/** One tool invocation the agent made — the tool name and the input it passed. */
export interface ToolUse {
  id: string;
  name: string;
  serverName: string;
  input: unknown;
}

/** One tool result the agent produced, kept in state to render later. */
export interface ToolResult {
  toolUseId: string;
  /** Which MCP tool produced this (e.g. "kapruka_search_products"). */
  toolName: string;
  isError: boolean;
  data: unknown;
}

/**
 * One line in the agent's "visible thinking" surface — a single activity (a tool
 * call, a memory recall, a reflection step) with its live state. Data-driven so
 * the same `AgentActivity` component can render search, delivery checks, and
 * (later) memory-recall chips / the reflection step.
 */
export type ActivityStatus = "active" | "done" | "error";

/**
 * Id of the server's instant "working" keep-alive activity — emitted the moment
 * the response stream opens (before the model's first token) so the channel is
 * confirmed live and flushed past any buffering proxy. It is a NETWORK signal,
 * not a visible step: the client shows its own ThinkingDots during the wait and
 * deliberately drops this id from the activity trail (no lingering checkmark).
 */
export const WORKING_ACTIVITY_ID = "working";

export interface Activity {
  /** Stable id — the tool-use id for tool activities; any unique key otherwise. */
  id: string;
  /** Warm, human-readable label ("Searching for blender…", "Checking delivery to Galle…"). */
  label: string;
  status: ActivityStatus;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  /** Tool calls the agent made this turn (input), for the debug I/O panel. */
  toolUses?: ToolUse[];
  /** Structured tool-result payloads (Kapruka products, etc.), assistant turns only. */
  toolResults?: ToolResult[];
  /** Click-to-pay link from a test-mode create_order. Shown as plain text, never paid. */
  payLink?: string | null;
  /** Rich pay-link card data (order summary + totals) for the in-chat placement. */
  payLinkOrder?: ChatPayLinkData;
  /** Live agent-activity surface — present while this turn streams. */
  activities?: Activity[];
  /** Memory-recall chips — warm phrases for facts from <memory> the agent
   *  actually used this turn (parsed from [[recall:…]]). Persist after the turn. */
  recalls?: string[];
  /** Magic Checkout: render the "Who's this for?" quick-action chips under this
   *  turn (parsed from [[recipient_chooser]]). */
  showRecipientChooser?: boolean;
  /** A user turn sent to the agent for context but NOT rendered (e.g. the
   *  "someone new" chip nudges the agent without showing a bubble). */
  hidden?: boolean;
  /** Magic Checkout (agent path): render the final-stage delivery calendar +
   *  "Place Order" button under this turn (parsed from [[delivery_calendar]]). */
  showDeliveryCalendar?: boolean;
  /**
   * Character index into `content` of the split between the agent's INTRO
   * (streamed before it searched) and its RECOMMENDATION (streamed after the
   * results came back). Set when the first product-bearing tool result arrives,
   * so the UI can render intro → carousel → recommendation in order. Undefined
   * when the turn produced no product carousel (then all text is the intro).
   */
  introLength?: number;
  /** True while the turn is still streaming in (drives thinking / activity / prose states). */
  streaming?: boolean;
  /** Suppress this turn's product carousel / detail cards — set when the agent
   *  judged the search results irrelevant (parsed from [[hide_products]]), so the
   *  UI never shows mismatched cards next to a "we don't have it" reply. */
  hideProducts?: boolean;
  /** Agent-curated carousel: render ONLY these product ids from this turn's
   *  search results (parsed from [[show_products:…]]). Set when SOME results fit
   *  but others are junk; the client drops the cards not listed here. Undefined
   *  or empty = show every card. */
  shownProductIds?: string[];
}

/**
 * One frame on the /api/chat stream (newline-delimited JSON). Mirrors the
 * Anthropic stream's distinct block types, delivered incrementally:
 *  • `text`        — an assistant text delta (token-by-token)
 *  • `tool_use`    — an mcp_tool_use block, with a derived human-readable label
 *  • `tool_result` — a complete mcp_tool_result block (never streamed piecewise)
 *  • `activity`    — a non-tool "visible thinking" step (e.g. the gated reflection
 *                    safety check), so a buffered turn never sits in dead air
 *  • `pay_link`    — a test-mode create_order checkout link
 *  • `done` / `error` — terminal frames
 */
export type ChatStreamEvent =
  | { type: "text"; text: string }
  | { type: "tool_use"; toolUse: ToolUse; label: string }
  | { type: "tool_result"; result: ToolResult }
  | { type: "activity"; id: string; label: string; status: ActivityStatus }
  | { type: "pay_link"; url: string }
  /** Memory-chip phrases derived server-side when the reply clearly used
   *  <memory> but the agent forgot its own `[[recall:…]]` marker. The client
   *  always prefers the agent's own recalls when it emitted any. */
  | { type: "recall"; phrases: string[] }
  | { type: "done" }
  | {
      type: "error";
      message: string;
      /** Machine hint for the client: "app_disabled" → show the paused banner +
       *  disable the composer; "rate_limited" → show the daily-limit notice. */
      code?: "app_disabled" | "rate_limited";
    };

// ─────────────────────────────────────────────────────────────────────────
//  Kapruka commerce data — shapes confirmed against the live MCP
//  (scripts/probe-output.json for search, scripts/probe-tools-list.ts for
//  create_order). These are the single source of truth; every component and
//  the MCP parser consume them.
// ─────────────────────────────────────────────────────────────────────────

/** Currencies the Kapruka MCP can price in. Open-ended for forward-compat. */
export type KaprukaCurrency =
  | "LKR"
  | "USD"
  | "GBP"
  | "AUD"
  | "CAD"
  | "EUR"
  | (string & {});

/**
 * Stock band — a label, not a numeric count (e.g. "low", "out"). The
 * `(string & {})` keeps the literal hints in autocomplete while allowing any
 * string the API might return.
 */
export type KaprukaStockLevel = "low" | "out" | (string & {});

export interface KaprukaPrice {
  /** Major units — whole rupees for LKR, not cents. */
  amount: number;
  currency: KaprukaCurrency;
}

export interface KaprukaCategory {
  id: string;
  name: string;
  slug: string;
}

/** A product as returned by `kapruka_search_products` (response_format: 'json'). */
export interface KaprukaProduct {
  id: string;
  name: string;
  summary: string;
  price: KaprukaPrice;
  compare_at_price: number | null;
  in_stock: boolean;
  stock_level: KaprukaStockLevel;
  image_url: string;
  category: KaprukaCategory;
  rating: number | null;
  ships_internationally: boolean;
  url: string;
}

/** One purchasable variant of a detailed product. */
export interface KaprukaVariant {
  id: string;
  name: string;
  sku: string;
  price: KaprukaPrice;
  in_stock: boolean;
  stock_level: KaprukaStockLevel;
  // Shape varies by product: cakes carry `weight`, others may carry
  // type/subtype or nothing. All optional — never assume a field is present.
  attributes: {
    child_type?: string;
    child_subtype?: string;
    weight?: string;
  };
}

/**
 * A detailed product from `kapruka_get_product` — a search product plus the
 * heavy fields: a noisy marketing `description`, purchasable `variants`, and a
 * gallery of `images`.
 */
export interface KaprukaProductDetail extends KaprukaProduct {
  description: string;
  variants: KaprukaVariant[];
  images: string[];
  /** "plain" | "markdown" — how `description` is formatted, when provided. */
  description_format?: string;
  /**
   * `get_product` nests shipping here (search instead exposes a top-level
   * `ships_internationally`). Normalised back onto the top-level field in
   * `productDetailFromResult` so the UI can rely on one place.
   */
  shipping?: {
    ships_from?: string;
    ships_internationally?: boolean;
    restricted_countries?: string[];
  };
}

/** Shape the detail panel fetches back from POST /api/product. */
export interface ProductDetailResponse {
  detail: KaprukaProductDetail | null;
}

/** A placed order's data for the in-chat pay-link card (summary + totals). */
export interface ChatPayLinkData {
  url: string;
  orderRef: string;
  currency: KaprukaCurrency;
  itemsTotal: number;
  deliveryFee: number;
  addonsTotal: number;
  grandTotal: number;
  items: { name: string; qty: number; lineTotal: number }[];
  recipientName?: string;
  deliveryCity?: string;
  deliveryDate?: string;
}

/** A `kapruka_create_order` result (response_format: 'json'). */
export interface KaprukaOrderResult {
  checkout_url: string;
  order_ref: string;
  summary: {
    items_total: number;
    delivery_fee: number;
    addons_total: number;
    grand_total: number;
    currency: KaprukaCurrency;
  };
  expires_at: string;
}

const CURRENCY_PREFIX: Record<string, string> = {
  LKR: "Rs ",
  USD: "$",
  GBP: "£",
  EUR: "€",
  AUD: "A$",
  CAD: "C$",
};

/**
 * Render a Kapruka price for display:
 *   { amount: 2920, currency: "LKR" } → "Rs 2,920"
 * LKR shows whole rupees (no decimals, comma thousands); other currencies show
 * two decimals with their symbol. Unknown currencies fall back to a code prefix.
 */
export function formatPrice(price: KaprukaPrice): string {
  const { amount, currency } = price;
  const decimals = currency === "LKR" ? 0 : 2;
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
  const prefix = CURRENCY_PREFIX[currency] ?? `${currency} `;
  return `${prefix}${formatted}`;
}
