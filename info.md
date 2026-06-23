# info.md — How the Kapruka Concierge works

A developer's map of the codebase: the end-to-end flow, then what every file does,
the data contracts, and the rules that aren't obvious from reading one file alone.
For *why* the project exists and product direction, see `CLAUDE.md`.

---

## 1. The big picture

A full-screen **3-pane UI** (decorative sidebar · center chat · product detail panel) talks
to two server routes. **`/api/chat`** runs the single-agent **ReAct loop**: Claude Sonnet 4.6
is the brain, the **Kapruka MCP** is the hands (the source of truth for all product / price /
delivery / order facts), and the React UI is the face that renders tool results as cards.
**`/api/product`** fetches one product's full detail for the right-hand panel when a card is
tapped (direct MCP call, with a connector fallback).

```
Browser (React)                 Next.js server                Anthropic + Kapruka
─────────────────               ───────────────               ───────────────────
ChatContainer  ──POST {messages}──▶  /api/chat/route.ts ──▶  Claude Sonnet 4.6
  (full history)                       (holds API key)          │  (mcp_servers connector)
       ▲                                    │                    ▼
       │                                    │              Kapruka MCP server
       │   { text, toolUses,                │              (runs tools server-side)
       └──── toolResults, payLink } ◀────────┘
       │
MessageList → bubbles + ProductCarousel (cards) + pay-link callout
```

Key point: **the server is stateless.** The browser holds the conversation and replays
the whole transcript on every turn. Anthropic runs the MCP tool loop *server-side* (we
don't execute tools ourselves) — a single `messages.create` call does search → reason →
reply.

Two cross-cutting mechanics layered on top of that loop:
- **Prompt caching** — `/api/chat` puts a `cache_control` breakpoint on the system prompt.
  Prefix order is `tools → system → messages`, so this caches the tools+system prefix
  (re-read at ~0.1× on later turns). Verify via `usage.cache_read_input_tokens`.
- **Product-memory ledger** — the browser drops structured tool results when it replays
  history (text only), so the model would forget what it showed. To fix that cheaply, a
  compact `id·name·price·stock` index of recent carousels + clicked products is appended to
  each user turn (`buildProductLedger`), letting the model resolve "the 3rd one" / "the one
  I clicked". Only id/name/price reach the model — never the full payload.

---

## 2. Lifecycle of one message

1. User types in **`MessageInput`** → calls `onSend(text)`.
2. **`ChatContainer.sendMessage`** appends the user turn to `messages` state, builds the
   **entire history** as `{ messages: [{role, content}, …] }`, and **appends the product
   ledger** (`buildProductLedger`) to the last user turn's content, then POSTs to `/api/chat`.
3. **`route.ts`** validates the body, calls `client.beta.messages.create` with:
   - model `claude-sonnet-4-6`, the system prompt **wrapped in a `cache_control` block**,
   - `mcp_servers: [{ type:"url", url:"https://mcp.kapruka.com/mcp", name:"kapruka" }]`,
   - `tools: [{ type:"mcp_toolset", mcp_server_name:"kapruka" }]` (required by the new version),
   - beta header **`mcp-client-2025-11-20`**.
4. Anthropic connects to the Kapruka MCP, discovers its 7 tools, lets Claude call them
   (e.g. `kapruka_search_products`), and returns one message whose `content` is a mix of
   `text`, `mcp_tool_use`, and `mcp_tool_result` blocks.
5. **`lib/mcp-parse.ts`** splits that into `{ text, toolUses, toolResults }` **by block
   type** (never by index). Each tool result's JSON payload is parsed once.
6. The route detects a `create_order` call (test-mode guard: logs a warning, extracts the
   `checkout_url`) and responds with `{ text, toolUses, toolResults, payLink }`.
7. Back in **`ChatContainer`**, the assistant turn (text + toolResults + payLink) is added
   to state. **`MessageList`** renders it: a short markdown bubble, then a **`ProductCarousel`**
   for any search result, then the pay-link callout / collapsible raw tool data.
8. Tapping a card → `onSelect(product)` → **opens the right-hand detail panel** (it no longer
   sends a chat message). See §2b.

### 2b. Lifecycle of a card tap → detail panel

1. **`ProductCard`** click → `MessageList` → `ChatContainer.openDetail(product)`.
2. `openDetail` records the click in `viewedProducts` (for the ledger), opens the panel, and
   **paints it instantly** from the `KaprukaProduct` already in state (name, image, price,
   rating). If the product is in the per-session `detailCache`, it shows the full detail
   immediately and skips the network.
3. Otherwise it POSTs `{ id, name }` to **`/api/product`**, which:
   - **Fast path:** `getProductDirect` (`lib/kapruka-mcp.ts`) — a raw Streamable-HTTP JSON-RPC
     call to `kapruka_get_product` (`{ params: { product_id, response_format:'json' } }`),
     ~1s, no LLM.
   - **Fallback:** if the direct call throws (e.g. Cloudflare 403 from a serverless IP), it
     calls Claude + the MCP connector to fetch the same detail.
4. The panel fills the heavy fields — real `description`, `variants` (weight selector shown
   only when >1 variant; price tracks the selected variant) — and the result is cached by id.
   A request-id guard ignores out-of-order responses when cards are tapped rapidly.

---

## 3. File-by-file

### `app/` — routes, layout, styling
- **`app/api/chat/route.ts`** — the agent endpoint. POST-only, Node runtime. Reads
  `ANTHROPIC_API_KEY`, validates `{messages}`, calls Claude + Kapruka MCP (connector beta
  `mcp-client-2025-11-20`, `MCP_SERVERS` + `MCP_TOOLS` toolset, system prompt wrapped in
  `cache_control`), logs `usage` every call, runs the create_order test-mode guard, returns
  the parsed `ChatResponse`. The system prompt enforces "talk less" + explains `<shown_products>`.
- **`app/api/product/route.ts`** — the detail-panel endpoint. POST `{ id, name }`. **Direct
  MCP `get_product`** first (`getProductDirect`); on failure falls back to the Anthropic MCP
  connector. Returns `{ detail: KaprukaProductDetail | null }`. Read-only; never orders.
- **`app/layout.tsx`** — root layout. Loads the fonts (**Fraunces** → `--font-display`,
  **Hanken Grotesk** → `--font-sans`) and sets `<body>` to the brand background/text tokens.
- **`app/page.tsx`** — now just renders `<ChatContainer/>` (the full app shell lives there).
- **`app/globals.css`** — **single source of truth for the theme.** Defines the `--kap-*`
  CSS variables, the page's radial wash, `@layer components` helpers `.kap-card` /
  `.kap-card-interactive`, and scroll helpers `.scroll-soft` / `.no-scrollbar`. Re-skin here only.

### `components/` — the UI (all `"use client"`)
- **`ChatContainer.tsx`** — the **app shell + state owner.** Lays out the three panes
  (`Sidebar` · center `main` · `ProductDetailPanel`) and owns both round trips: the chat
  (`messages`/`isLoading`/`error`, `sendMessage` — appends the ledger, drops tool results) and
  the detail panel (`selectedId`, `preview`, `detail`, `detailCache`, `viewedProducts`,
  `openDetail`/`closeDetail`). `newConversation` clears all of it.
- **`Sidebar.tsx`** *(new)* — left nav rail, **mostly decorative** (logo, nav, recents,
  profile). The one live control is "New conversation". `hidden lg:flex`.
- **`ChatHeader.tsx`** — header for the **center pane** ("Shopping concierge · Sri Lanka",
  online pip, a decorative bag button; brand logo shows on mobile where the sidebar is hidden).
- **`MessageList.tsx`** — the scrollable transcript. User/assistant bubbles, empty/hero state
  with suggestion chips, typing indicator, error banner, pay-link callout, collapsible "Tool
  data", and a `ProductCarousel` (with a "Handpicked for you" header) per search result. Passes
  `selectedProductId` down to highlight the open card.
- **`MessageInput.tsx`** — the composer: quick-prompt chips (Gift ideas / Delivery / Cakes)
  above an auto-growing textarea + gold send button. Enter sends, Shift+Enter newline.
- **`ProductDetailPanel.tsx`** *(new)* — the right pane. Paints instantly from `preview`, fills
  heavy fields from `product` (real `description`, variant-driven weight selector shown only
  when >1, price tracks the variant). In-flow column on `lg`, slide-in drawer below. Delivery
  note is **neutral** (no fabricated "same-day"). "Add to bag" is **decorative**.
- **`Markdown.tsx`** — brand-styled markdown. **Links render as non-clickable text** (no
  accidental checkout URLs).
- **`ProductCard.tsx`** — one product card (redesigned): exact `image_url` (placeholder on
  404), 2-line name, category, price + struck `compare_at_price`, real rating pill / low-out
  stock badge, decorative save-heart + "Add to bag". Click → `onSelect(id)` opens the panel;
  highlights when it's the selected product. **Never renders `summary`.**
- **`ProductCarousel.tsx`** — horizontal row of cards: swipe on mobile, chevrons + edge fades
  on desktop, hidden scrollbar, Framer Motion stagger. Threads `selectedId`, fires `onSelect`.

### `lib/` — types and pure logic (no React)
- **`lib/types.ts`** — the **canonical data contracts**: chat types (`ChatMessage`,
  `ChatResponse`, `ToolResult`, `ProductDetailResponse`) and Kapruka commerce types
  (`KaprukaProduct`, `KaprukaProductDetail`, `KaprukaVariant`, `KaprukaPrice`,
  `KaprukaOrderResult`, currency / stock unions). Also exports **`formatPrice`**.
- **`lib/mcp-parse.ts`** — parses an Anthropic response **by block type**: `parseMessage`,
  `parseKaprukaResult` (single-parse a result payload), `extractPayLink`, `CREATE_ORDER_TOOL`.
- **`lib/kapruka-mcp.ts`** *(new)* — **direct** server-side Kapruka MCP client (raw JSON-RPC
  over Streamable HTTP): `getProductDirect(productId)` does initialize → notifications/initialized
  → `tools/call kapruka_get_product`. Bypasses the LLM for the deterministic detail lookup.
  **Throws** on unreachable/blocked (Cloudflare 403 from serverless) so callers fall back.
- **`lib/products.ts`** — `productsFromResult(toolResult)` (product array for a search result,
  else `null`), and **`buildProductLedger(messages, viewed)`** → the compact `<shown_products>`
  index (recent 2 carousels with positions + clicked products; id·name·price·stock only).

### `scripts/` — one-off diagnostics (not part of the app)
- **`scripts/probe-mcp.ts`** — raw MCP call to confirm the `search_products` request/response
  shape. `npx tsx scripts/probe-mcp.ts`.
- **`scripts/probe-tools-list.ts`** — **read-only**; lists all tools and dumps the
  `create_order` schema *without ever placing an order*.
- **`scripts/probe-output.json`** — a saved successful probe run (ground truth for the
  product shape). Note: the live endpoint is behind Cloudflare, so probes 403 from
  datacenter/CI IPs — run from a normal machine.

### Root config & assets
- **`public/kapruka-logo.png`** — the Kapruka brand mark (purple square + gold smile), used in
  the sidebar and the mobile header.
- **`tailwind.config.ts`** — maps the `--kap-*` CSS vars to named Tailwind tokens
  (`kapruka-purple`, `kapruka-gold`, `on-purple`, `muted-text`, plus legacy `accent`/`ink`/…),
  the type scale (`text-display`/`title`/`heading`/…), brand-tinted shadows, radii.
- **`package.json`** — deps: `@anthropic-ai/sdk`, `react-markdown` + `remark-gfm`,
  `framer-motion`, `next`/`react`. Scripts: `dev`, `build`, `probe`.
- **`.env.local`** (not committed) — `ANTHROPIC_API_KEY`. Supabase keys are placeholders for
  later. See `.env.local.example`.

---

## 4. Data contracts (what crosses the wire)

```ts
// Browser → POST /api/chat
{ messages: Array<{ role: "user" | "assistant"; content: string }> }

// /api/chat → Browser
{
  text: string,                              // assistant's spoken reply (markdown)
  toolUses: { id, name, serverName, input }[],
  toolResults: { toolUseId, toolName, isError, data }[],  // data = parsed MCP payload
  payLink: string | null,                    // present only when create_order ran
}
```

A `kapruka_search_products` result's `data` is `{ results: KaprukaProduct[], next_cursor,
applied_filters }`. `KaprukaProduct.price` is `{ amount, currency }` with `amount` in major
units (whole rupees for LKR).

```ts
// Browser → POST /api/product           // Browser ← /api/product
{ id: string, name?: string }            { detail: KaprukaProductDetail | null }
```

The **product ledger** appended to the last `/api/chat` user turn looks like:

```
<shown_products>
Most recent product carousel (numbers are the positions the user sees):
  1. Rich Chocolate Truffle Cake · Rs 4,250 · id=CAKE00KA001783 · in stock
  2. ...
Products the user opened/clicked (most recent first):
  - ...
</shown_products>
```

---

## 5. Rules that aren't obvious

- **Image URLs are sacred** — render `image_url` exactly; never construct/guess. 404s fall
  back to a neutral placeholder. (That's why we use `<img>`, not `next/image`.)
- **Never render `summary`** — it's SEO keyword soup, not a description.
- **MCP results are single-encoded** — `tool_result.content[0].text` is a JSON string; parse
  it once. `stock_level` is a string band ("low"/"out"), not a number.
- **Pay link is never live** — `create_order` makes a REAL guest order, so the checkout URL is
  shown as plain, non-clickable text under a "TEST MODE — do not pay" label. The route also
  console-warns (30 orders/hour cap). No payment step exists anywhere.
- **Only id/name/price go back to the model** — tapping a card opens the detail panel (it does
  not message the model); the full payload stays in React state. Cross-turn recall is the compact
  ledger, never the raw tool results.
- **Never fabricate commerce facts** — render only what the MCP returns: real rating / stock
  badges (no invented "Bestseller" tags), variant-driven weight selector (only when >1 variant),
  neutral delivery note. The detail panel renders the real `description`, never `summary`.
- **Direct MCP calls 403 from serverless** — `lib/kapruka-mcp.ts` works locally but Cloudflare
  blocks datacenter IPs; `/api/product` always falls back to the Anthropic connector.
- **MCP connector is 2025-11-20** — each `mcp_servers` entry needs a matching `mcp_toolset` in
  `tools`; the old `mcp-client-2025-04-04` (tool config on the server def) is deprecated.
- **Prompt caching** — the `cache_control` breakpoint on the system prompt caches the
  tools+system prefix (tools render first). The ledger sits in the volatile message region, so
  it doesn't break that cache.
- **Cross-session persistence still TODO** — in-session product recall is live (ledger), but
  refresh = gone. Supabase, auth, web search, and gifting-mode detection are not built.

---

## 6. Run it

```bash
# 1. set the key
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
# 2. dev server
npm run dev            # http://localhost:3000
# 3. confirm MCP shapes (from a normal network, not CI)
npx tsx scripts/probe-tools-list.ts
```

Checks before committing: `npx tsc --noEmit`, `npx next lint`, and `npx next build` (all pass).

---

## 7. What we've done so far (build log)

Reverse-chronological log of the substantive work, so a future session knows what shipped and
why. The agent loop + `/api/chat` + the product carousel pre-date this list.

- **Product-memory ledger** — `buildProductLedger` (`lib/products.ts`) appends a compact
  `id·name·price·stock` index (recent 2 carousels with positions + clicked products, tracked in
  `viewedProducts`) to each user turn, so the model can resolve "the 3rd one" / "the one I
  clicked" without re-sending full payloads. System prompt updated to keep replies to a brief
  intro and not re-list products. *Decision: bounded + always-on; only id/name/price to the model.*
- **MCP connector upgrade** — `mcp-client-2025-04-04` → **`mcp-client-2025-11-20`** in both
  routes; added the required `mcp_toolset` in `tools`. All 7 tools kept enabled (no allowlist).
- **Prompt caching** — `cache_control` breakpoint on the system prompt caches the tools+system
  prefix (~0.1× re-read). *Decision: scoped to tools+system; history caching left for later.*
- **Detail panel + `/api/product`** — card tap opens a right-hand `ProductDetailPanel`. Fetch is
  **direct MCP `get_product`** (`lib/kapruka-mcp.ts`) with an **Anthropic-connector fallback** for
  Cloudflare 403s; panel paints instantly from the search row, fills real `description`/`variants`,
  and is client-cached by id. *Decisions: wire to `get_product`, panel only on click, cart stays
  decorative for now, confirmed `get_product` arg is `product_id`.*
- **Frontend reskin → 3-pane shell** (from a Claude Design handoff) — added `Sidebar`
  (decorative) + `ProductDetailPanel`; repurposed `ChatHeader` to the center pane; `ChatContainer`
  became the shell; redesigned `ProductCard` (rating pill, save-heart, add-to-bag) and
  `ProductCarousel`; added quick-prompt chips to `MessageInput`; added `public/kapruka-logo.png`
  and `.no-scrollbar`. *Decisions: keep Fraunces+Hanken over the mockup's Inter Tight; sidebar &
  cart decorative; never fabricate facts (real rating/stock, variant-driven weight, neutral
  delivery note).*

Every step verified with `tsc --noEmit` + `next lint` + `next build`.
