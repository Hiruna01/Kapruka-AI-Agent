import type {
  ChatMessage,
  KaprukaProduct,
  KaprukaProductDetail,
  ToolResult,
} from "@/lib/types";
import { formatPrice } from "@/lib/types";

/** The MCP tool whose results are rendered as a product carousel. */
export const SEARCH_TOOL = "kapruka_search_products";

/** The MCP tool whose result is rendered as a single product detail card. */
export const DETAIL_TOOL = "kapruka_get_product";

/**
 * Agent → client: suppress THIS turn's product cards. The Kapruka MCP search is
 * keyword-loose and can return items unrelated to what the customer asked for (a
 * "cooking oil" search surfacing a flower lamp, a "vegetable oil" search pulling
 * up fresh veggie packs). When NONE of the results genuinely match — or the
 * store simply doesn't carry the item — the agent appends `[[hide_products]]`,
 * and the client skips rendering the carousel / detail card so the cards never
 * contradict a "we don't have it" reply. Tracking timelines are unaffected.
 */
const HIDE_PRODUCTS_DIRECTIVE = /\[\[\s*hide_products\s*\]\]/gi;

/** True if the text carries a (possibly still-streaming) `[[hide_products]]` marker. */
export function hasHideProductsMarker(text: string): boolean {
  HIDE_PRODUCTS_DIRECTIVE.lastIndex = 0;
  return HIDE_PRODUCTS_DIRECTIVE.test(text);
}

/** Strip the `[[hide_products]]` marker, reporting whether it was present. */
export function parseHideProductsDirective(text: string): {
  hide: boolean;
  cleanedText: string;
} {
  HIDE_PRODUCTS_DIRECTIVE.lastIndex = 0;
  const hide = HIDE_PRODUCTS_DIRECTIVE.test(text);
  const cleanedText = text
    .replace(HIDE_PRODUCTS_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { hide, cleanedText };
}

/**
 * Agent → client: render ONLY these product ids from this turn's carousel. The
 * search is keyword-loose and usually mixes a few genuine matches in with junk
 * (a "flowers" search returning a rose bouquet AND a garden hose). The
 * deterministic `trimSearchResults` catches name-obvious junk, but the agent —
 * which sees every result and judges each against what the customer actually
 * asked for — is the finer filter. When SOME (not all) results fit, it appends
 * `[[show_products:id1,id2,…]]` and the client drops the cards it didn't list.
 * `[[hide_products]]` remains the "none of them fit" case; neither = show all.
 */
const SHOW_PRODUCTS_DIRECTIVE = /\[\[\s*show_products\s*:\s*([^\]]*?)\s*\]\]/gi;

/**
 * Parse a (possibly still-streaming) `[[show_products:…]]` marker into an id
 * whitelist and strip it from the text. Only a COMPLETE marker (with its closing
 * `]]`) matches, so a half-typed one never briefly hides cards that are about to
 * be listed. Multiple markers union. Returns `ids: null` when no complete,
 * non-empty marker is present → the client shows every card.
 */
export function parseShowProductsDirective(text: string): {
  ids: string[] | null;
  cleanedText: string;
} {
  SHOW_PRODUCTS_DIRECTIVE.lastIndex = 0;
  const ids: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = SHOW_PRODUCTS_DIRECTIVE.exec(text)) !== null) {
    for (const raw of match[1].split(",")) {
      const id = raw.trim();
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  const cleanedText = text
    .replace(SHOW_PRODUCTS_DIRECTIVE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { ids: ids.length > 0 ? ids : null, cleanedText };
}

// ─────────────────────────────────────────────────────────────────────────
//  Search-result trim
//
//  The Kapruka search engine (site AND MCP — same backend) is keyword-loose: a
//  "blender" search returns potato ricers and veg choppers alongside actual
//  blenders. The agent's prose already judges relevance, but the carousel used
//  to render the raw list. This deterministic trim runs server-side in
//  /api/chat BEFORE the tool_result is emitted to the client, so junk cards
//  never render (and never flash). The MODEL still sees the full list (the
//  connector feeds it server-side before we see the result) — only the cards
//  and the <shown_products> ledger built from them are trimmed, which keeps
//  on-screen positions consistent with what the customer sees.
// ─────────────────────────────────────────────────────────────────────────

/** Never trim below this many cards — when few results match the query tokens
 *  by name, the naming is probably just unlike the query (synonyms), so show
 *  everything and let the agent's judgment / [[hide_products]] handle it. */
const TRIM_MIN_KEEP = 3;

// Filler that carries no product meaning if it survives into a query.
const QUERY_STOPWORDS = new Set([
  "a", "an", "the", "for", "and", "or", "of", "in", "on", "to", "with",
  "under", "below", "over", "rs", "lkr", "new", "best", "cheap", "good",
  "nice", "gift", "gifts", "set",
]);

/**
 * Curated synonym groups for Kapruka's dominant gift categories. Product NAMES
 * are marketing names — a "flowers" search returns "Bliss 16 Pink Roses", a
 * "cake" search returns "Floral Fantasy" — so a bare query-token name test drops
 * the genuine matches and the trim then bails out (keeping the whole list, junk
 * included). Mapping a category token to the words that ACTUALLY appear in those
 * names lets real matches survive the trim, which in turn lets the obvious junk
 * be dropped. Keep this conservative and high-signal: a loose synonym re-admits
 * junk. A query token that isn't a key here matches on the token itself.
 */
const CATEGORY_SYNONYMS: Record<string, string[]> = {
  flower: ["flower", "bloom", "bouquet", "rose", "lily", "orchid", "carnation",
    "tulip", "gerbera", "anthurium", "arrangement", "posy"],
  cake: ["cake", "gateau", "cheesecake", "cupcake", "pastry", "torte"],
  chocolate: ["chocolate", "choc", "truffle", "praline", "ferrero", "toblerone",
    "lindt", "cadbury"],
  perfume: ["perfume", "fragrance", "cologne", "scent", "edt", "edp"],
  tea: ["tea", "dilmah", "teabag"],
  wine: ["wine", "merlot", "cabernet", "chardonnay", "shiraz", "sauvignon"],
  toy: ["toy", "doll", "teddy", "lego", "puzzle", "figure"],
  fruit: ["fruit", "apple", "mango", "grape", "berry", "hamper", "basket"],
  watch: ["watch", "timepiece", "wristwatch"],
};

/** Core lowercase tokens of a search query (filler and 1-char noise dropped). */
function queryTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !QUERY_STOPWORDS.has(t));
}

/** Terms whose presence in a NAME counts as satisfying `token` — the token plus
 *  any curated category synonyms (singular/plural folded for the lookup). */
function acceptedTerms(token: string): string[] {
  const singular = token.endsWith("s") && token.length > 2 ? token.slice(0, -1) : token;
  return CATEGORY_SYNONYMS[token] ?? CATEGORY_SYNONYMS[singular] ?? [token];
}

/** True when `name` contains `term` (plural-tolerant both ways). */
function nameHasTerm(name: string, term: string): boolean {
  if (name.includes(term)) return true; // "blender" ⊂ "hand blenders"
  const singular = term.endsWith("s") ? term.slice(0, -1) : null;
  return singular !== null && singular.length >= 2 && name.includes(singular); // "roses" → "rose"
}

/** How many DISTINCT query concepts (each token via its synonym group) the name
 *  hits. 0 means the name is unrelated to everything the customer typed. */
function relevanceScore(name: string, tokens: string[]): number {
  const n = name.toLowerCase();
  let score = 0;
  for (const t of tokens) {
    if (acceptedTerms(t).some((term) => nameHasTerm(n, term))) score += 1;
  }
  return score;
}

/**
 * Trim a `kapruka_search_products` payload to the results whose NAME is relevant
 * to the query, so the carousel shows only plausible matches. Each result is
 * SCORED by how many query concepts (tokens, expanded through CATEGORY_SYNONYMS)
 * its name hits; anything scoring 0 is dropped. Original order is preserved — the
 * search already ranks by relevance and re-sorting on a crude score would hurt
 * merchandising. Conservative by design: returns the payload UNTOUCHED when the
 * query yields no usable tokens, the list is already small, NOTHING scores (the
 * concepts just aren't in any name — synonym-named goods, or a non-Latin query),
 * nothing would be dropped, or fewer than TRIM_MIN_KEEP results would survive
 * (the agent + [[show_products]] / [[hide_products]] remain the backstop there).
 * Never mutates the input. Pure + client-safe.
 */
export function trimSearchResults(query: unknown, data: unknown): unknown {
  if (typeof query !== "string" || !data || typeof data !== "object") return data;
  const results = (data as { results?: unknown }).results;
  if (!Array.isArray(results) || results.length <= TRIM_MIN_KEEP) return data;
  const tokens = queryTokens(query);
  if (tokens.length === 0) return data;

  const scored = results.map((r) => {
    const name = (r as { name?: unknown } | null)?.name;
    return typeof name === "string" ? relevanceScore(name, tokens) : 0;
  });
  // Nothing scored — the query's concepts aren't in ANY name, so the trim can't
  // judge relevance here. Bail out and leave it to the agent's own filtering.
  if (!scored.some((s) => s > 0)) return data;

  const kept = results.filter((_, i) => scored[i] > 0);
  if (kept.length < TRIM_MIN_KEEP || kept.length === results.length) return data;
  return { ...(data as Record<string, unknown>), results: kept };
}

// ─────────────────────────────────────────────────────────────────────────
//  Product-name cleanup
//
//  Catalogue names arrive with HTML junk baked in UPSTREAM (Kapruka's own
//  feed): intact numeric entities ("&#233;"), MANGLED entities where the "&"
//  was swapped for an "n" before it reached the MCP ("Nescafn#201; Classic"
//  — originally "Nescaf&#201;" = "Nescafé"; probed live), and backticks
//  standing in for apostrophes ("Coffee Lover`s"). Repaired at the edges so
//  cards, cart lines, the ledger and order history all read clean. Surgical:
//  only the tight patterns below — never general text rewriting.
// ─────────────────────────────────────────────────────────────────────────

/** Decode one numeric codepoint, dropping controls/invalids instead of throwing. */
function safeChar(code: number): string {
  if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

/** Repair the known HTML junk in a catalogue product name. */
export function cleanProductName(name: string): string {
  return name
    // Intact entities: &#201; / &#xE9; / the common named few.
    .replace(/&#(\d{2,5});/g, (_, d: string) => safeChar(Number(d)))
    .replace(/&#x([0-9a-f]{2,5});/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    // The observed upstream mangle: "&" became "n" ("Nescafn#201;" → "Nescafé").
    // The "n#NNN;" shape glued into a word never occurs in real product copy.
    .replace(/n#(\d{2,4});/gi, (_, d: string) => safeChar(Number(d)))
    // Feed uses backticks as apostrophes ("Kid`s", "Lover`s").
    .replace(/`/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Clean the product name(s) inside a search / get_product tool payload before
 * it reaches the client (cards, cart, ledger). Non-mutating; anything that
 * isn't the expected shape passes through untouched.
 */
export function cleanResultNames(toolName: string, data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  if (toolName === SEARCH_TOOL) {
    const results = (data as { results?: unknown }).results;
    if (!Array.isArray(results)) return data;
    return {
      ...(data as Record<string, unknown>),
      results: results.map((r) => {
        const name = (r as { name?: unknown } | null)?.name;
        return typeof name === "string"
          ? { ...(r as Record<string, unknown>), name: cleanProductName(name) }
          : r;
      }),
    };
  }
  if (toolName === DETAIL_TOOL) {
    const name = (data as { name?: unknown }).name;
    if (typeof name !== "string") return data;
    return { ...(data as Record<string, unknown>), name: cleanProductName(name) };
  }
  return data;
}

/** Minimal runtime guard — trusts the confirmed shape, drops anything missing the essentials. */
function isProduct(value: unknown): value is KaprukaProduct {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  const price = p.price as Record<string, unknown> | undefined;
  return (
    typeof p.id === "string" &&
    typeof p.name === "string" &&
    !!price &&
    typeof price.amount === "number"
  );
}

/**
 * If a tool result is a `kapruka_search_products` payload, pull the product
 * array out of its `results` field (the confirmed key). Returns `null` for any
 * other tool, errored results, or empty/malformed payloads — so callers can
 * simply skip rendering a carousel.
 */
export function productsFromResult(result: ToolResult): KaprukaProduct[] | null {
  if (result.toolName !== SEARCH_TOOL || result.isError) return null;
  const data = result.data as { results?: unknown } | null;
  if (!data || !Array.isArray(data.results)) return null;
  const products = data.results.filter(isProduct);
  return products.length > 0 ? products : null;
}

/**
 * Fill the heavy fields a single-search-hit product lacks so it can render in
 * the detail card. Adds nothing invented — an empty description, no variants,
 * and the one image we already have; the card degrades to those gracefully.
 */
export function detailFromProduct(p: KaprukaProduct): KaprukaProductDetail {
  return {
    ...p,
    description: "",
    variants: [],
    images: p.image_url ? [p.image_url] : [],
  };
}

/**
 * If a tool result is a `kapruka_get_product` payload, return it as a product
 * detail (the MCP returns the product object directly — see `getProductDirect`).
 * Missing heavy fields are normalised to safe empties so the card never throws.
 * Returns `null` for any other tool, errored or malformed results.
 */
export function productDetailFromResult(
  result: ToolResult,
): KaprukaProductDetail | null {
  if (result.toolName !== DETAIL_TOOL || result.isError) return null;
  if (!isProduct(result.data)) return null;
  const p = result.data as KaprukaProductDetail;
  // get_product nests this under `shipping`; search exposes it top-level. Pin it
  // to the top-level field so the card reads one place.
  const ships =
    typeof p.ships_internationally === "boolean"
      ? p.ships_internationally
      : (p.shipping?.ships_internationally ?? false);
  return {
    ...p,
    ships_internationally: ships,
    description: typeof p.description === "string" ? p.description : "",
    variants: Array.isArray(p.variants) ? p.variants : [],
    images: Array.isArray(p.images) ? p.images.filter(Boolean) : [],
  };
}

// ─────────────────────────────────────────────────────────────────────────
//  Product-memory ledger
//
//  The full card payloads are NEVER replayed to the model (image URLs, SEO
//  `summary`, etc.). Instead we send a tiny reference index — id + name + price
//  + stock per product — so the model can resolve "the 3rd one" or "the cream I
//  clicked" and pass the right `id` to a tool. ~20 tokens per product.
// ─────────────────────────────────────────────────────────────────────────

/** Recent carousels kept in the ledger (older ones drop off — re-search if needed). */
const MAX_CAROUSELS = 2;
/** Cap on clicked/viewed products carried, to bound cost on long sessions. */
const MAX_VIEWED = 12;

function ledgerLine(p: KaprukaProduct): string {
  const stock = !p.in_stock
    ? "out of stock"
    : p.stock_level === "low"
      ? "low stock"
      : "in stock";
  return `${p.name} · ${formatPrice(p.price)} · id=${p.id} · ${stock}`;
}

/**
 * Build the compact `<shown_products>` context block from what the user has
 * seen: the most recent `MAX_CAROUSELS` search carousels (with their on-screen
 * positions) plus the products they've opened in the detail panel (most recent
 * first). Returns `null` when nothing has been shown yet.
 */
export function buildProductLedger(
  messages: ChatMessage[],
  viewed: KaprukaProduct[],
): string | null {
  const carousels: KaprukaProduct[][] = [];
  for (const m of messages) {
    // Mirror what the customer actually SEES: a turn the agent flagged as a
    // mismatch shows no carousel, and a curated turn ([[show_products:…]]) shows
    // only its whitelisted ids. Building the ledger from that same view keeps
    // next-turn position references ("the 3rd one") aligned with the screen.
    if (m.hideProducts) continue;
    const showSet =
      m.shownProductIds && m.shownProductIds.length > 0
        ? new Set(m.shownProductIds)
        : null;
    for (const r of m.toolResults ?? []) {
      let group = productsFromResult(r);
      if (!group) continue;
      if (showSet) group = group.filter((p) => showSet.has(p.id));
      if (group.length > 0) carousels.push(group);
    }
  }
  const recent = carousels.slice(-MAX_CAROUSELS);
  if (recent.length === 0 && viewed.length === 0) return null;

  const parts: string[] = [];
  recent.forEach((group, i) => {
    const label =
      i === recent.length - 1
        ? "Most recent product carousel"
        : "Earlier product carousel";
    const rows = group
      .map((p, idx) => `  ${idx + 1}. ${ledgerLine(p)}`)
      .join("\n");
    parts.push(`${label} (numbers are the positions the user sees):\n${rows}`);
  });

  if (viewed.length > 0) {
    const rows = viewed
      .slice(0, MAX_VIEWED)
      .map((p) => `  - ${ledgerLine(p)}`)
      .join("\n");
    parts.push(`Products the user opened/clicked (most recent first):\n${rows}`);
  }

  return (
    "<shown_products>\n" +
    "Products currently or recently shown to the user as cards. Resolve references " +
    'like "the 3rd one", "that cream", or "the shirt I clicked" using this list, and ' +
    "pass the matching id when calling a tool. Do NOT mention this block or re-list " +
    "these items back to the user.\n\n" +
    parts.join("\n\n") +
    "\n</shown_products>"
  );
}
