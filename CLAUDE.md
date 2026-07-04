# CLAUDE.md — Kapruka Shopping Concierge

Brief project context for AI assistants working in this repo. Full detail lives in
`../Documents/v2-kapruka-shopping-concierge-project-brief.md` (what & why) and
`../Documents/kapruka-build-playbook.md` (how & when).

## What this is

An entry for the **Kapruka Agent Challenge** (applicant RNQ33, approved) — a beautiful,
full-screen **chat shopping concierge** for Kapruka.com (Sri Lanka's largest e-commerce
platform). One chat, **two adaptive modes**: default **self-shopping** and a standout
**gifting mode** (auto-detected from a mentioned recipient/occasion). Sinhala + Tanglish
capable. Deploy a live public URL; submit before **30 June 2026**. Prize: Apple M4 Mac Mini.

**Scoring is 50% look-and-feel** (Experience 30 + Visual 20, then Personality 15, Usefulness
15, Completeness 15, Creativity 5). Win on polish + personality + visible memory, not architecture.

## Stack

- **Frontend:** Next.js 14 (App Router) + TypeScript + Tailwind + Framer Motion + react-markdown.
  Fonts: **Hanken Grotesk** (body/UI) + **Fraunces** (display serif) via `next/font`. Premium aesthetic.
- **AI brain:** Claude Sonnet 4.6 (`claude-sonnet-4-6`, Anthropic Messages API) — best for Tanglish; native MCP support.
- **Tools:** Kapruka MCP via native connector (`mcp_servers` + an `mcp_toolset` in `tools`; beta
  `mcp-client-2025-11-20`). Anthropic web search = planned, **not yet wired**.
- **Server:** Next.js API routes (`/api/chat`, `/api/product`, `/api/describe`, `/api/delivery`, `/api/order`,
  `/api/cities`, `/api/memory`, `/api/chats`) — hold the API key, never in browser.
- **Memory/DB/Auth:** Supabase (Postgres + auth). **Real email/password registration** (full name + SL mobile at
  sign-up; the demo-login button is REMOVED) + **chat persistence** (restore the active chat on refresh + a sidebar
  history list). Memory is **fully live** (RLS'd `customer_profile`/`recipients`/`order_history` +
  `chat_sessions`/`chat_messages`): read into `<memory>`, Haiku write-back, recall chips, Magic Checkout prefill.
  See Current state.
- **Hosting:** Vercel (not yet deployed).

## Architecture

Single-agent **ReAct** loop on Claude with native MCP — no router, no multi-agent, no LangChain,
no RAG (deliberately rejected; the MCP *is* live retrieval). Brain = Claude, Hands = Kapruka MCP
(source of truth for ALL commerce facts), Face = the UI (renders tool results as cards/carousels).
**Hard tool boundary:** web search only for hours/holidays/inspiration — never product/price/delivery facts.

## Kapruka MCP

- Endpoint: `https://mcp.kapruka.com/mcp` · Streamable HTTP · **no auth.**
- Limits: 60 req/min per IP; 30 `create_order`/hour. 30-min read cache.
- 7 tools: `kapruka_search_products`, `kapruka_get_product`, `kapruka_list_categories`,
  `kapruka_list_delivery_cities`, `kapruka_check_delivery`, `kapruka_create_order`, `kapruka_track_order`.
- **Connector version:** beta `mcp-client-2025-11-20` (old `mcp-client-2025-04-04` is deprecated). Every
  server in `mcp_servers` MUST be referenced by exactly one `{ type:'mcp_toolset', mcp_server_name }` in
  `tools`; no `default_config`/`configs` = all tools enabled. SDK `@anthropic-ai/sdk` ≥ 0.104.
- **Gotcha:** tool args nest under a `params` object (e.g. `{ name, arguments: { params: { q, limit } } }`).
- **Gotcha:** `get_product` arg is `product_id` (not `id`), under `params`, with `response_format:'json'`.
- **Gotcha:** `get_product` returns `ships_internationally` **nested under `shipping`** (top-level only in
  search); variant `attributes.weight` may be `"0"` — treat `"0"`/empty as "no weight".
- **Gotcha:** `check_delivery` — `city` must be **canonical** ("Colombo 03", not "Colombo"); `product_id` is
  optional (only adds a `perishable_warning` for CAKE/FLOWER/COMBO). Success = object
  `{ available, rate, perishable_warning, next_available_date, … }`; **failures return a plain string**
  `"Error (code): …"` (e.g. `city_not_found`).
- **Gotcha:** `list_delivery_cities` with no `query` returns only the **first 25 cities (all "A")**; max
  `limit` 50, no pagination — you MUST pass a `query` (city autocomplete = query-as-you-type, see `/api/cities`).
- **Gotcha:** `create_order` cart item = `{ product_id, quantity, icing_text? }`; `product_id` is the
  **variant id** (confirmed working). Also needs `recipient` + `delivery` (canonical city + future `date`) +
  `sender`. Errors return as `"Error (code): …"` strings (empty_cart, city_not_deliverable, …).
- **Gotcha:** check_delivery/create_order/list_cities errors arrive **even when `isError` is set** — use
  `parseToolResultRaw` (`lib/kapruka-mcp.ts`, keeps the string) not `parseToolResult` (drops on isError).
- **Gotcha:** results are **single-encoded** — `tool_result.content[0].text` is a JSON string; parse it
  ONCE (not twice). Search payload key is `results`; `stock_level` is a string band ("low"/"out").
- **Gotcha:** pass `response_format: 'json'` to get structured data (default is `markdown`).
- **Gotcha (streaming):** in `client.beta.messages.stream`, `mcp_tool_use` input arrives as
  `input_json_delta` — accumulate it and emit one labelled `tool_use` at `content_block_stop`;
  `mcp_tool_result` is server-executed and delivered **whole** (emit complete, don't stream it).
  Parse results ONCE (`parseKaprukaResult`, single-encoded).
- **Gotcha (streaming):** the MCP connector can go **silent mid-stream** (no result, no `done`),
  hanging the client forever. `/api/chat` has an idle-timeout watchdog (`IDLE_TIMEOUT_MS`) that
  `stream.abort()`s and emits an `error` frame — keep it.
- `create_order` makes REAL guest orders → returns `{ checkout_url, order_ref, summary, expires_at }`.
  Treat as test mode: surface the pay link, never pay (see `PayLinkCallout`).
- Probe scripts (run from a normal machine — endpoint is behind Cloudflare): `scripts/probe-mcp.ts`
  (search shape) and `scripts/probe-tools-list.ts` (read-only; dumps `create_order` schema w/o ordering).
  To learn a tool's live shape, write a one-off `scripts/probe-*.ts`, run `npx tsx`, then **delete it**
  (the user's home IP passes Cloudflare; serverless/CI 403).
- **Direct MCP calls** (`lib/kapruka-mcp.ts`, raw JSON-RPC) are fast but **403 from serverless/CI IPs**
  (Cloudflare) — always pair with the Anthropic-connector fallback (see `/api/product`).

## Current state

See `info.md` for a full file-by-file walkthrough. In short — **the agent loop + a 3-pane UI are live**:

- **Theme ("Gold Thread" system):** logo-sampled brand colors — dark purple `#422A70` (NOT indigo) + logo gold
  `#FDD53C`, on a barely-warm ivory canvas `#FAF8F5` with a purple-tinted stage `#F1EFF6`, purple-ink `#241640`
  text and purple-tinted hairlines `#E7E4ED`, as named tokens in `globals.css` + `tailwind.config.ts`.
  **ONE color rule:** solid purple = every interactive control (buttons, send, add-to-bag, user bubble — NO
  gradients anywhere); **gold = the "thread"** (hairline accents: `.kap-thread` / `SectionRule`, crest ring, cart
  badge, thinking dot) **+ the pay CTAs only** (Place Order / Create pay link / Continue to payment — gold fill,
  `text-on-gold` deep purple). Fonts: **Hanken Grotesk** (body/UI) + **Fraunces** (display serif — sanctioned in
  exactly 3 places: welcome greeting, product names in detail views, section moments; never buttons/chips/sidebar).
  **Design-system law:** type only from the ladder (`display/title/heading/subheading/body-lg/body/caption/micro/
  overline/price` — no arbitrary `text-[…rem]`); radii three tiers (xl 12px controls · 2xl 16px cards · 3xl 24px
  sheets/composer; `rounded-lg` allowed on ≤32px icon buttons); icon stroke 1.7; shadows soft/card/lift only (no
  glow). Primitives in `components/ui/` — `Button` (primary/secondary/gold tiers), `Icon`, `SectionRule` (the
  self-drawing gold thread). **Keyboard focus is GLOBAL:** one `:focus-visible` outline rule in the globals
  base layer covers every button/link/input — don't add per-component focus rings. Brand mark =
  `public/kapruka-logo.png` everywhere (`BrandMark`). **Background:** the
  canvas is FLAT — `public/Background.png` stays UNUSED; don't re-add a pattern without an explicit ask. The old
  4 welcome-tile tint token pairs are DELETED (tiles are unified lavender medallions).
- **Chat bubbles:** the assistant's prose is **bubble-less** — set directly on the canvas (`AssistantText` in
  `MessageList`, plain ink text that hugs `w-fit` and grows with the streamed text; only the CUSTOMER gets a
  bubble, which de-ChatGPTs the transcript and makes product cards read as the room's furniture). The user's
  voice is a solid purple bubble on the right (`.kap-user-bubble` in globals.css — token-driven: it warms one
  step to `--kap-purple-hover` when the shell carries `data-mode="gifting"`, set by `ChatContainer`).
  Center chat column is a 750px reading measure (`max-w-conversation`), generous `gap-8`/`py-8` between turns.
  Utility surfaces (thinking dots, `AgentActivity`, tool I/O) remain subtle cards.
  **Ordered turn rendering:** the assistant's prose is split around the carousel — INTRO (streamed before the
  search) renders above the products, RECOMMENDATION (streamed after) below them. `ChatContainer` freezes the split
  at `message.introLength` (raw-content index, set when the first product-bearing tool result lands); `MessageRow`
  slices `displayText` into intro/body and renders intro → recall chips → activity → carousel → recommendation →
  pay-link/tool-I/O, each fading up in place (no reflow). Intro and body each own a `useTypewriter` (`AssistantText`)
  so the intro freezes when the cards land and the recommendation types in below. System prompt nudges the agent to
  lead with a one-line intro BEFORE searching and give its specific pick AFTER the cards.
- **Welcome screen** (`EmptyState` in `MessageList`): centered logo hero with a **personal, present** greeting.
  `CyclingGreeting` rotates multilingual welcomes (`ආයුබොවන් → Welcome → नमस्ते → வணக்கம்`) with a soft 3D
  `rotateX` tilt (`AnimatePresence mode="popLayout"`, ~0.85s eased; honors reduced-motion); the signed-in name
  (`useAuth().displayName`) is appended as a **STATIC sibling** that never re-animates, ending with `!`. Time of
  day from the Asia/Colombo clock drives the sub-question. **Restrained hero (Gold Thread pass):** the logo is a
  **circular crest** (`rounded-full`) with ONE gentle `kp-breathe` loop and a hairline **gold ring** — the old
  sparkle constellation, pulsing halo, and shimmer headline are DELETED (don't re-add ambient loops; kp-breathe
  is the app's only one). The question is plain Fraunces serif ink; under it the **gold thread makes its first
  appearance** — a `SectionRule` that draws itself once on arrival. The four entry tiles are **category cards**
  with UNIFIED lavender medallions (`bg-kapruka-purple-soft` + purple icon — category identity comes from the
  icon, not per-tile tints), two-line label (NO `truncate`), hover lift + purple hairline + sliding arrow. A
  quiet **trust strip** (Island-wide delivery · Real Kapruka catalogue · Secure checkout, purple-tinted stroked
  icons) sits below the tiles. The whole hero enters as one staggered cascade. Four **merchandised** entry tiles (custom stroked icons, **NO emoji**); the
  last tile is **memory-aware** (signed-in → "Reorder from your history" firing the order-history recall intent,
  else "Treat yourself"). The greeting uses `text-display` — the ladder's display step was RETUNED to the
  dialled-down hero size (clamp 1.9–2.6rem, weight 500), so don't re-add arbitrary hero sizes; the cycling span
  carries `aria-live="off"` (no screen-reader ping per cycle). Tagline is `text-ink/75` for contrast.
  `MessageInput` has a rotating multilingual placeholder; the composer has a `shadow-lift` rest + purple focus
  ring, a solid-purple send button, NO leading sparkle glyph (deleted decoration), and the in-brand disclaimer
  "Prices and stock come live from Kapruka. Orders are test-mode during the challenge."
- **First-visit intro modal** (`IntroNotice`, mounted in `ChatContainer` next to `SignInNudge`): a partial-screen,
  brand-led card over a **blurred dimmed backdrop** (`bg-ink/40 backdrop-blur-md`, click-outside / Esc / X / CTA all
  dismiss) shown **once per browser** to introduce the concierge + its features + the **demo-phase disclaimer**
  ("Orders are test-mode only"). Brand crest (circular logo + gold ring), Fraunces title, 5 stroked-icon feature
  rows (shop-by-chat · gifting · languages · delivery+tracking · remembers-you), purple "Start shopping" CTA (gold
  stays decorative). Dismissal persists in **localStorage**, key `kapruka-intro-seen:v1` (exported
  `hasSeenIntro()`/`markIntroSeen()`; **bump the `:vN` to re-show** after a feature update); private-mode `try/catch`
  → at most once per session. Shows to **anonymous AND signed-in** (it's a site intro, not an auth prompt); resolved
  after mount (700ms) so SSR/first paint match. **Reopenable anytime** via the sidebar footer "About this concierge"
  button (`Sidebar.onShowAbout` → `setIntroOpen(true)`, doesn't touch the seen-flag). Coordinated with `SignInNudge`
  via a `hold` prop (`hold={introOpen}`) so the two never stack — the nudge timer (re)starts only once the intro is
  dismissed. `role="dialog"`/`aria-modal`, reduced-motion → plain fade. No DB/auth dependency.
- **3-pane app shell** (`ChatContainer` = shell + state owner): a **light/white** `Sidebar` (left), center chat
  (`ChatHeader` + `MessageList` + `MessageInput`), right `ProductDetailPanel`. **The sidebar is honest** (no
  decorative badges/fake profile; the "Recent chats" list is REAL persisted history — see Chat persistence):
  `New conversation` is the tier-1 `ui/Button`; nav items fire REAL concierge actions via an `onPrompt` seam
  (Discover = home/new chat, "Gift ideas" + "Track an order" send prompts); the footer is **auth-aware**
  (`useAuth` + `AuthDialog` — signed-in shows the real name + sign-out, anonymous shows "Sign in · Save your
  chats"). Collapse toggle slides the rail (AnimatePresence width 0↔252); when hidden, a **`CollapsedRail`**
  (78px icon rail, lg+ only) mirrors it — both consume the SAME nav model/icons from `components/sidebar-nav.tsx`
  (`NAV`/`Glyph`/`PanelIcon`/`InfoIcon`), so edit nav items THERE, never in one rail. Mobile: a **SOLID white
  drawer** overlay (no translucency/blur) over a dimmed backdrop (opened from the header brand button); product
  panel = drawer.
- **`ChatHeader`:** NO fake status line (removed the green "online" pip + "Curating for you · Sri Lanka"); a live
  **mode chip** `Self-shopping ⇄ Gifting` driven by `detectMode` (`lib/mode.ts`, pure/client-safe — scans recent
  user turns for recipient/occasion cues incl. Sinhala/Tanglish; gifting is accented). Title de-duplicated to
  "Concierge", **mobile-only** (the sidebar carries the brand on desktop). **Gifting scene change:** when the
  mode flips to gifting, the chip label sets in Fraunces italic (a sanctioned signature-moment serif use) and a
  2px gold thread draws itself under the chip; `data-mode="gifting"` on the shell also warms the user bubble
  (see Chat bubbles). Right side = bag button ONLY; the
  `AccountMenu` sign-in/avatar was **REMOVED from the header this session** — sign-in/account now lives ONLY in the
  sidebar footer (killed the redundant top-right "Sign in" control).
- **`/api/chat` STREAMS** (`client.beta.messages.stream`) newline-delimited-JSON `ChatStreamEvent`s
  (`lib/types.ts`): `text` deltas, `tool_use` (with a human label from `lib/activity.ts`), whole
  `tool_result`, `pay_link`, `done`/`error`. `ChatContainer` reads the stream into a streaming
  assistant message; `MessageList` renders thinking → `AgentActivity` → typed prose. **`AgentActivity` is the
  gold-thread surface:** a 2px vertical thread draws itself once down the step column (only when >1 step) and
  every status marker renders inside a fixed 16px node column (pulsing gold = active, solid purple check = done)
  so nodes align on the rail — keep new states inside that column. **Prompt caching:** the system prompt carries a
  `cache_control` breakpoint, which (prefix order tools→system→messages) caches the tools+system prefix —
  re-read at ~0.1× on later turns. Verify via `usage.cache_read_input_tokens`.
- **Instant first feedback (no dead air):** the network-bound memory load + reflection pre-gate now run INSIDE
  the ReadableStream `start()` (NOT the POST body), so TTFB is instant. `start()` first emits a `working` activity
  (`WORKING_ACTIVITY_ID`, `lib/types.ts`; label `WORKING_LABEL` "Getting things ready…") shown as a visible thinking
  step, settled to done on the first text/tool/reflection frame (`settleWorking()`). Tool activity is emitted at
  `content_block_start` with a generic by-name label (`toolActivityLabel(name)` — input arg now optional) so the
  "tool using" state shows before the args stream, then refined to the args label at `content_block_stop`; the client
  `tool_use` handler UPSERTS by tool-use id (no duplicate). The Anthropic stream is created inside `start()` (local
  `s`, mirrored to outer `stream` for `cancel()`, which aborts only if it exists).
- **Search → cards:** `kapruka_search_products` → `ProductCarousel` of `ProductCard`s. **Tapping a card
  OPENS the detail panel** (it no longer sends a chat message). **Premium card aesthetic** (Apple/Stripe-style):
  4/5 image on a neutral surface with a blur-up skeleton + hairline; a **rating trust signal** (gold star, only
  when present) instead of a blanket badge; stock shown as **quiet conditional text** ("Low stock"/"Out of stock"),
  never an always-on urgency pill; **ink price** (`text-price` + tabular-nums) as the focal point; a solid
  **purple "Add to bag" CTA** (tier-1) with a bag icon; the old decorative save-heart is **REMOVED** (it did
  nothing — no fake chrome); category/`summary` never rendered. The shelf header's hairline rule ends in a short
  **gold tick** (the thread touching commerce); carousel prev/next are hover-revealed and off the image, and
  arrow keys walk focus card-to-card. Never invented "Bestseller"-style tags.
- **Server-side search trim (LIVE):** the loose Kapruka search (site + MCP share the backend) returns junk
  alongside real matches (a "blender" search → potato ricers). `trimSearchResults(query, data)`
  (`lib/products.ts`, pure) drops results whose NAME contains no query token (plural-tolerant, ANY-token,
  stopwords stripped) — applied in `/api/chat`'s `emitBlock` BEFORE the `tool_result` is emitted, so junk
  cards never render or flash. Conservative: untouched when the list is ≤3, no usable tokens, nothing would
  drop, or <3 would survive (`TRIM_MIN_KEEP` — synonym-named goods must not over-filter; the agent +
  `[[hide_products]]` stay the backstop). The MODEL still sees the full list (connector feeds it server-side
  first); the `<shown_products>` ledger builds from the trimmed view so position references stay consistent.
  `searchQueryById` maps the search tool_use id → its `q` arg. The system prompt now also tells the agent to
  pass `limit: 12` (over-fetch so enough survives the trim). Logs `search trim: q="…" N → M results`.
- **No mismatched cards (`[[hide_products]]`):** the MCP search is keyword-loose (a "cooking oil" search can return
  a flower lamp; "vegetable oil" → fresh veggie packs). The system prompt makes the agent query with CORE keywords
  only (strip filler/recipient/occasion words), judge relevance after each search, try ONE refined re-search, and —
  when nothing genuinely matches — reply honestly ("Kapruka doesn't have it"), offer an alternative, and append
  `[[hide_products]]` (`parseHideProductsDirective`/`hasHideProductsMarker`, `lib/products.ts`; `ChatMessage.hideProducts`).
  The client suppresses that turn's carousel/detail blocks (tracking timelines unaffected), detects the marker LIVE
  during streaming so junk cards never flash, and persists the flag in `lib/chats.ts` meta. Use ONLY when no result fits.
- **`/api/product`** powers the detail panel: **direct MCP `get_product`** (`lib/kapruka-mcp.ts`) first,
  **Anthropic-connector fallback** on Cloudflare 403. Panel paints instantly from the search row, then fills
  the real `description` + `variants` (weight selector only when >1 variant); client-cached by id. Delivery
  note is neutral (no fabricated "same-day"). **Multi-image gallery:** the panel renders ALL `detail.images`
  (main image + thumbnail strip; broken URLs drop out individually). **LLM-polished description:** a SEPARATE
  **`/api/describe`** route (Haiku 4.5, `lib/describe.ts` → `StructuredDescription {summary, highlights[]}`,
  fail-open `parseStructuredDescription`) reformats the noisy raw `description` into a summary + feature bullets —
  **only re-structuring facts in the source, never inventing**, stripping SKU/boilerplate. Kept separate from
  `/api/product` so images/variants paint instantly while the copy loads; client-cached by id (module-level Map in
  the panel); falls back to `cleanDescription` (raw, never `summary`) on any failure.
- **Inline product detail card** (`ProductDetailCard`): when the agent calls `kapruka_get_product` (or a
  search returns exactly 1), `MessageList` renders a horizontal in-transcript card — image wall + click-to-zoom
  **lightbox** (portalled to body), two-axis **Colour×Size** selector (`lib/variants.ts`; hex colours →
  swatches; UK/EU/numeric sizes detected), cleaned description (`lib/clean-description.ts`), **Fraunces serif
  title** (a sanctioned detail-view serif use, matching the panel), purple tier-1 CTA. `object-contain` on a
  neutral tile fixes mixed aspect ratios. Distinct from the right-hand `ProductDetailPanel` (deep dive; its
  delivery note sits under a `.kap-thread` hairline — the motif that continues into post-purchase tracking);
  both feed the cart.
- **Delivery tracking card** (`DeliveryTrackingCard`, `lib/tracking.ts`): a `kapruka_track_order` result →
  an in-chat timeline card (status chip, delivery-date banner, real `progress[]` steps as done/current + canonical
  muted FUTURE stages, items, recipient, capability flags). `trackingFromResult` normalizes the raw payload
  (`amount` string-OR-`{value,currency}`, HTML-junk phone like `…<BR`, ALL-CAPS names) and returns `null` for a
  non-JSON/errored/markdown result → graceful text fallback. `MessageList` renders it as a block (like the carousel/
  detail). System prompt: call track_order with `response_format:'json'` and reply ONE short line; the card carries
  detail. In-progress = purple chip/node, delivered = emerald, cancelled = rose; **completed connector segments are
  the gold thread** (gold fill, done nodes pale-gold with a purple check) — the thread literally traces the
  travelled path. Card width `max-w-[24rem]` matches the other in-chat cards. `lib/activity.ts`
  track label reads `order_number` (the real arg).
- **Cart is LIVE** (`lib/cart.ts`, `CartDrawer`, animated header badge): the client-side `cart` in
  `ChatContainer` is the source of truth; reaches the MCP only at checkout. UI add/qty/remove + a `<cart>`
  context block each turn. Adds are **user-initiated only**; the agent never adds on its own — but "order/buy
  this" COUNTS as the explicit ask (prompt rule: the agent emits `[[add_to_cart:ID]]` in the same message it
  starts checkout with, since orders place from the bag). A verbal `[[add_to_cart]]` commits **quietly** — the
  header badge + the agent's confirm line are the feedback; the drawer is NEVER auto-opened (old auto-open removed).
  In `finalize`, add-to-cart commits BEFORE `[[checkout_for]]` prefill (local `cartNow`), so a same-turn "order the
  first one" syncs a draft that already carries the item. **Product names are repaired at the edges**
  (`cleanProductName`/`cleanResultNames`, `lib/products.ts`): the upstream Kapruka feed bakes in HTML junk — intact
  numeric entities, an `&`→`n` mangle (`"Nescafn#201;"` = `Nescaf&#201;` = "Nescafé", probed live), backtick
  apostrophes — cleaned in `/api/chat`'s `emitBlock` (search + get_product payloads), `/api/product` (`withCleanName`),
  and `lineFromProduct`, so cards/cart/ledger/order-history all read clean. **Checkout honesty (prompt):** after
  `[[checkout_for:self]]` the agent must CHECK `<memory>` for `default_address` + `default_city` before appending
  `[[delivery_calendar]]` in the same message — if either is missing it asks for address+city instead (then calendar
  next turn), and it never says "using your saved address" / emits such a `[[recall]]` unless memory actually shows
  one (the old failure: fabricated recall + dead-end disabled Place Order for a first-time orderer with no saved
  address). `npm run seed:demo` now also RESETS the demo password on an existing user (idempotent login).
- **Checkout** (`CheckoutPanel`, `lib/order.ts`, `/api/order`, `/api/cities`): hybrid form-plus-chat — ONE
  `draftOrder` (create_order shape), two editors. Honest totals (subtotal always; fee only if the picker
  resolved one, else "calculated at checkout"); explicit **"Create pay link"** gate (or chat checkout after
  an explicit confirmation); success → shared `PayLinkCallout`. City field = **query-as-you-type** autocomplete.
  The pay-link success view has an **Edit order** action (`onEditOrder`, required prop on `CheckoutPanel`/
  `PayLinkCallout`; `ChatContainer` wires it to `() => setOrderResult(null)`, reopening the editable form).
  **Sender ("from") is NOT a required/asked field** — `draftMissing` no longer lists it (so neither the panel's
  `canSubmit` nor `FinalizeCheckout`'s `canPlace` block on it), and `buildOrderPayload` defaults
  `sender.name` to the **recipient name** when blank (a self-order sends to yourself, so you're both). Gifting
  still prefills the real shopper name upstream (`prefillForRecipient` / `ChatContainer` sender seed), and the
  panel keeps an editable sender field for signing a gift. System prompt: the agent never asks for a sender
  name (self → app fills it; gifting → prefilled), only touching `sender.name`/`anonymous` if the customer
  volunteers how to sign. Fixes the old dead-end where a self-order stalled on "Still needed: your name (sender)".
  **"Use my saved details" button (manual panel):** a premium one-tap prefill at the top of the form —
  lavender-soft card (`bg-kapruka-purple-soft`, 2xl radius) with a solid-purple bolt medallion, two-line label,
  hover-slide arrow (purple = interactive, gold stays the pay CTA). Props `canUseSavedInfo`/`onUseSavedInfo`
  on `CheckoutPanel`; `ChatContainer.handleUseSavedInfo` runs the SAME `prefillForSelf` as the "For me" chip on
  the current draft (name/phone/address/city + sender), sets the `prefillSummary` chip, doesn't open/close or
  message the agent. Shown only when the signed-in shopper has a saved `default_address`/`default_city`/
  `default_phone` (`hasSavedInfo`) AND at least one target field is still blank (`someFieldEmpty`) — hides once
  filled. Verified live (demo Nuwan/Kandy): tap → all fields fill, "✓ Kandy — deliverable" auto-resolves.
  **`checkoutProfile` is kept FRESH:** `refreshCheckoutProfile` (race-guarded by a monotonic `profileReq` ref)
  **returns** the fetched profile AND updates state; it refetches `GET /api/memory` on auth change, when the panel
  opens, and after a successful order (`orderResult` set — `/api/order` awaits `saveCheckoutProfile` before
  responding, so the just-saved address/city are committed). **The button handler `handleUseSavedInfo` is async and
  fetches at CLICK time**, prefilling from the returned profile directly — so it NEVER trusts possibly-stale
  `checkoutProfile` state (the definitive fix). Fixes same-session staleness: address/city are saved only at
  checkout save-back (registration saves name+phone only), so a client that loaded the profile before the address
  existed used to prefill just name+phone; now the click always pulls the latest DB row. Verified live: DB probe
  confirmed the row has address+city → click fires fresh `/api/memory` → all four fields fill + city auto-resolves.
- **Delivery** (`DeliveryDatePicker`, `/api/delivery`, `lib/delivery.ts`): themed calendar, past dates
  disabled (Asia/Colombo), validates via `check_delivery`, honest fee / perishable warning. Today's Colombo
  date is injected into the chat system prompt (a 2nd block AFTER the cache breakpoint) so the agent resolves
  any date phrasing → ISO. `app/delivery-test/` is a throwaway harness page.
- **Agent ↔ client-state pattern:** the agent can't mutate cart/draft directly, so it appends hidden
  directives — `[[add_to_cart:ID]]`, `[[order_set:FIELD=VALUE]]` — that the client parses, commits, and
  **strips from the displayed text**. `setDraftField` is the single write path (form + agent both use it).
- **Compact context blocks** (all mirror `buildProductLedger`, appended to the user turn): `<cart>`,
  `<order_draft>` (filled vs missing + subtotal, **never PII values**), one-shot `<order_receipt>` (order_ref
  + total). Phone/address stay in client state — never echoed turn-after-turn.
- **Product-memory ledger** (`buildProductLedger`, `lib/products.ts`): a compact `id·name·price·stock`
  index of the recent 2 carousels (with positions) + clicked products, appended to each user turn so the
  model resolves "the 3rd one" / "the one I clicked". System prompt tells it to give a brief intro and
  NOT re-list products in text. **Only id/name/price reach the model — never the full payload.**
- **Order test-mode guard:** the pay docket's gold CTA opens the real `checkout_url` (new tab) with a "Test
  mode — no payment is taken" footnote + server warning; never pay through it.
- **Tool I/O debug panel (ADMIN-ONLY):** `MessageList` shows a collapsible per-tool **Input+Output** panel under
  each assistant turn (the `ToolData` component). It is now gated to admin accounts —
  `showToolData = hasToolData && isAdmin` (`useAuth().isAdmin`), so regular + anonymous shoppers never see it (no
  empty tail either). See **Admin role**. NOTE: this is a presentational gate only — the raw `tool_result` JSON is
  still streamed to every client (the UI needs it to render cards), so a technical user can still read it in
  DevTools; true data isolation would require server-side payload stripping (out of scope, would break cards).
- **Supabase auth + memory schema (LIVE, optional):** two clients — browser anon (`lib/supabase/client.ts`,
  returns `null` when unconfigured so anonymous chat is untouched) and a `server-only` service-role client
  (`lib/supabase/server.ts`, never in a client bundle). `AuthProvider` (in `app/layout.tsx`) exposes
  `useAuth()`; header `AccountMenu` = sign-in pill / avatar menu; `AuthDialog` = **real email+password**, and
  sign-up ALSO collects **full name + SL mobile** (validated via `isValidPhone`) → written to
  `customer_profile.full_name`/`default_phone` by the just-authenticated **browser** client under RLS (best-effort,
  `signUp(email,pw,{fullName,phone})`). The **"Sign in as demo customer" button + `signInAsDemo` are REMOVED** (real
  auth only; `scripts/seed-demo.ts` kept as a dev-only seeder). **Auth model:** client localStorage session + a
  bearer token verified server-side (`resolveUserId`) — NOT `@supabase/ssr` cookies. **Email confirmation must be OFF**
  in Supabase Auth settings (sign-up assumes an immediate session). `SignInNudge` = a once-only, localStorage-dismissed
  prompt for anonymous users (now takes a `hold` prop, set to `introOpen`, so it defers while the first-visit
  `IntroNotice` is up — the two never stack). Schema in `supabase/migrations/0001_init_memory.sql` — `customer_profile` / `recipients` /
  `order_history`, **RLS on every table** (`auth.uid() = user_id`). Seed the demo account (Kandy + Munchee,
  recipient "Amma" eggless/nut-allergy, one past order) via `npm run seed:demo` (`scripts/seed-demo.ts`,
  service-role). Types + demo creds in `lib/supabase/memory.ts`. Supabase keys live in **`.env`** (auto-loaded
  by Next, NOT `.env.local`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (short new
  `sb_publishable_…` format), `SUPABASE_SERVICE_ROLE_KEY` (`sb_secret_…`, not a long JWT).
- **Admin role (LIVE):** admin status is the **`app_metadata.role === "admin"`** claim on the Supabase auth user —
  carried in the JWT (no DB call, NO schema change) and **not client-writable** (so a shopper can't self-promote;
  never use user-editable `user_metadata` for this). `AuthProvider` exposes `isAdmin` via `isAdminUser(user)`;
  `useAuth().isAdmin` is the single UI switch for admin affordances (currently just the Tool I/O panel — see Tool
  I/O debug panel). **Create an admin from the Supabase dashboard SQL editor** (not the registration page):
  `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role":"admin"}'::jsonb where email='…';` then
  the account must **sign out + back in** for a fresh JWT. **Future admin tools that DO something privileged** (not
  just show UI) MUST also re-verify admin **server-side** from the bearer token (extend `resolveUserId` /
  a `requireAdmin` helper) — the client `isAdmin` flag is fine for UI gating but spoofable for server actions.
- **Chat persistence (LIVE, signed-in only):** `chat_sessions` + `chat_messages` (migration `0004_chat_history.sql`,
  RLS `auth.uid()=user_id`; `chat_messages.id` = the client `ChatMessage.id` so a full-conversation sync **UPSERTs**
  idempotently — no seq/dedupe). `lib/chats.ts` = pure (de)serialize (`meta` jsonb carries
  `toolResults`/`recalls`/`introLength`/`payLinkOrder` so carousels/tracking/pay-link cards re-render; live-only
  flags like `showDeliveryCalendar`/`activities`/`streaming` are dropped). `lib/supabase/chats-server.ts` =
  `server-only` DB ops (`syncConversation`/`loadConversation`/`listConversations`, all ownership-verified by `user_id`).
  Routes: `app/api/chats` (POST sync + GET list) and `app/api/chats/[id]` (GET restore), identity via `resolveUserId`
  (bearer token) — anonymous = no-op (chats never persisted; history requires login). `ChatContainer` syncs the FULL
  conversation after each settled turn (gated by a change-signature; serialized via a promise chain so the session row
  is created exactly once), restores the active chat on sign-in/refresh (per-user `kapruka-active-chat:<userId>`
  localStorage key) behind a "Restoring your conversation…" overlay, and clears the transcript on sign-out.
  **Sidebar history list** ("Recent chats", signed-in only): `Sidebar` takes `sessions`/`activeChatId`/`onOpenChat`
  from `ChatContainer`; clicking loads that session into view (resets checkout/detail, keeps the cart). `New
  conversation` drops the active pointer so the next turn starts a fresh session. **Needs migration `0004` applied +
  email confirmation OFF** to populate (else `GET /api/chats` → empty list, no crash).
- **Memory → agent context (LIVE):** `/api/chat` loads memory server-side and appends a compact `<memory>`
  block to the **latest user turn** (into the messages array, NOT the cached system block — cache prefix stays
  byte-stable), mirroring `<cart>`/`<shown_products>`. Signed in → `loadMemoryForUser` (service client, RLS
  bypassed by explicit `user_id`) fetches `customer_profile` + recent `recipients` + latest 3 `order_history`;
  anonymous → a session-scoped in-memory object keyed by the `x-kapruka-session` header (ephemeral, per warm
  instance). Auth is verified per-request via the `Authorization: Bearer` token (`resolveUserId`, never trusts
  a client-supplied id). `buildMemoryContext` (`lib/memory.ts`, pure/client-safe) emits a `<memory>` pseudo-JSON
  block carrying the FULL useful row contents — `customer` (default_city/address, preferences, brands, sizes,
  dietary), `recipients` (name, relationship, city, preferences, dietary, allergies, notes), `recent_orders`
  (order_ref, every items line name/qty/price, recipient_name, city, ordered_at). Only non-shopping internals
  are dropped (row ids, raw timestamps, and the placeholder product `id` on order items — so the agent can't
  call tools with a non-Kapruka id; it reorders by name). Returns `null` when empty. DB fetch + projections
  live in `lib/supabase/memory-server.ts` (`server-only`). **Lazy order history:** `customer` + `recipients`
  inject every turn (small, high-value for proactive personalisation), but `recent_orders` (the heaviest part)
  is fetched + injected ONLY when the latest message shows reorder/review/track intent (`wantsOrderHistory`,
  `lib/memory.ts`) — `loadMemoryForUser(userId, { includeOrders })` skips the DB read otherwise. Tradeoff:
  the agent only surfaces past orders when asked, not proactively. The system prompt's context-blocks
  section documents `<memory>`: use it naturally to personalise, never dump it, customer's words override stale
  facts. `ChatContainer` sends the bearer token + session id on every `/api/chat` call.
- **Visible recall chips (LIVE):** when a `<memory>` fact actually shaped a reply, the agent appends a hidden
  `[[recall:warm phrase]]` directive (same contract as `[[add_to_cart:ID]]`/`[[order_set:…]]`). The client
  parses it (`parseRecallDirectives`, `lib/memory.ts`), strips the marker, and renders each phrase as a
  persistent "Remembered …" pill (a gold thread-node dot + phrase — NO emoji) via `MemoryRecall` (`components/MemoryRecall.tsx`, a sibling of
  `AgentActivity` — generic, so Phase-5 reflection can reuse it). Chips live on `ChatMessage.recalls`. The
  system prompt forbids inventing a recall for a fact it didn't use.
- **Memory write-back (LIVE):** after each reply streams (`done` already sent → never blocks the user),
  `/api/chat` fires a cheap **Haiku** extraction (`claude-haiku-4-5`, NOT Sonnet) over just the latest
  user+assistant exchange → strict JSON of durable facts. Output is **validated deterministically before any
  write** (`parseAndValidateExtraction`, `lib/memory-extract.ts`, pure/testable): whitelist allowed fields,
  coerce types, drop anything PII-shaped (a `\d{6,}` run is dropped; phone/address keys are never read).
  Persist by **merge, not clobber** — arrays unioned, scalars fill-if-missing: signed-in → `customer_profile`/
  `recipients` upsert (recipient matched by case-insensitive name; `extractAndPersistMemory`/
  `persistFactsForUser` in `lib/supabase/memory-server.ts`); anonymous → the session `MemoryState` in place.
  `default_address`/phone never written from extraction (full address stays in `draftOrder`). Verified e2e:
  facts extracted → validated → persisted → re-injected next turn (DB + session).
- **Order-history write-back (LIVE):** on a successful checkout, `/api/order` records the order into memory —
  signed-in → an `order_history` row; anonymous → the session `MemoryState`. Uses the **`order_ref` returned by
  `create_order`** (e.g. `ORD-20260622-…`; test-mode guest order, never paid) — or a generated `KAP-…` ref as
  fallback. Line items (`id/name/qty/price`) come from the client cart (the create_order payload only carries
  product_id+qty), validated server-side (`validateOrderItems`, `lib/memory-extract.ts`); `recipient_name`/`city`
  from the payload. No phone/address in `order_history` by schema. `recordOrder` (`memory-server.ts`) runs on
  both the direct-MCP and connector paths; `ChatContainer` sends `items` + bearer token + session id. Verified
  e2e: order placed → `order_history` row → re-injected as `recent_orders` in `<memory>` next turn (reorder).
  **Chat checkout path also covered:** when the agent calls `create_order` via `/api/chat`, the route captures
  the tool args + result (`captureCreateOrder`), enriches items from a cart snapshot the client sends in the
  request body (`resolveOrderItems` matches tool `product_id` → snapshot name/price), and calls the same
  `recordOrder` after `done` (non-blocking). (Form path verified live; chat path is code-complete + type-checks
  but its live run was blocked by an exhausted Anthropic credit balance — re-verify once credits are topped up.)
- **MCP reliability fix:** `/api/chat` sets `tool_choice: { type:'auto', disable_parallel_tool_use:true }` — the
  Kapruka MCP connector stalls when hit with simultaneous tool calls (the model fans out into parallel searches
  in gifting mode), silencing the stream until the idle watchdog aborts. Sequential tool use keeps it reliable;
  the system prompt also nudges toward one decisive search per turn. (Idle watchdog now 45s.)
- **Gated reflection (LIVE):** `/api/chat` runs a Draft→Reflect→Revise safety check ONLY on high-stakes
  turns; every other turn streams live, byte-for-byte the old path. Pre-gate (`decidePreGate`, `lib/reflection.ts`,
  pure/testable) fires on the **checkout/confirm step ONLY** — a non-empty cart + checkout intent
  (`wantsCheckout`). That turn renders no carousel, so buffering its prose is invisible. **The gifting/recommendation
  path is intentionally NOT gated:** buffering a turn that renders a product carousel shoved the cards around on
  screen (carousel mounts live, then the held text drops in above and pushes them down), and the agent already
  honours a recipient's allergy/dietary from `<memory>` proactively — so the backstop added little there. The
  `ReflectionKind` union keeps `"gifting"` as a documented, re-enableable mode (see "Buffer the carousel too" if
  it returns). On a candidate turn the route sets `bufferMode`: assistant **text is buffered, not streamed** (tool
  activity still forwards live), then a post-turn check confirms the cart is non-empty.
  If so, ONE cheap **Haiku** call (`claude-haiku-4-5`, `REFLECTION_SYSTEM`) screens the draft + cart items against
  `{recipient_allergies, recipient_dietary, budget, recent_order_names, recommending, draft_text}` → strict
  `{ok, issue, fix}` JSON, validated **fail-open** (`parseReflectionVerdict` — garbage/`ok:false`-without-issue
  = pass). `ok:true` → flush the original draft; `ok:false` → ONE revise pass on Sonnet with the note appended
  (`Your previous draft had a problem: {issue}; revise per: {fix}`) **and MCP tools dropped** (text-only — no
  re-search, no double `create_order`), streamed live. Never loops. `finalText` (revised or draft) feeds the
  existing memory write-back. Budget parsed from the convo incl. Tanglish "5000 ට අඩුවෙන්" (`detectBudget`);
  `needOrders` now also loads recent orders at checkout so the duplicate-order flag has data. Main system prompt
  untouched; the revise note is a transient appended message. **No dead air while buffering:** a new
  `{type:"activity", id, label, status}` stream frame (`lib/types.ts`) drives a visible "Reviewing your order before
  checkout…" line via the generic `AgentActivity` surface (`reflectionActivityLabel`) — emitted on the first
  buffered text delta, settled to done right before the (revised or original) prose streams. `ChatContainer`
  upserts it by id exactly like a tool activity.
- **Magic Checkout (LIVE):** one-tap, cross-session checkout prefill — "faster than the website." At checkout the
  agent asks **"Who's this for?"** and appends `[[recipient_chooser]]` (parsed by `parseChooserDirective`,
  `lib/memory.ts`; `ChatMessage.showRecipientChooser`); the client renders `RecipientChooser` chips — **For me**,
  one **For <name>** per saved recipient, **Someone new**. **Guests never see the chooser** (two layers): the
  prompt tells the agent to skip `[[recipient_chooser]]`/`[[checkout_for]]` when `<memory>` has no saved people
  (go straight to the bulk details ask), and `ChatContainer` commits `showRecipientChooser` only when
  `checkoutProfile` holds a real option (own customer row or ≥1 recipient) — a lone "Someone new" chip is noise,
  so it's suppressed client-side even if the agent slips. The chip list comes from a client-held `checkoutProfile`
  (`ChatContainer` fetches **`GET /api/memory`** on auth-change: own `default_city/address/phone` + saved recipients
  *with phone/address*). **Picking a chip does NOT open the panel** — it prefills the shared `draftOrder`
  (`prefillForSelf`/`prefillForRecipient`, `lib/order.ts`, pure, via `setDraftField`) and hands the AGENT a short
  message so it **drives checkout in chat** (asks only for what's missing — usually the date — does the delivery
  check, summarises, places). The chip passes its freshly-prefilled draft to `sendMessage(text, { draft, startCheckout })`
  so the agent's `<order_draft>` reflects it immediately. **Two synced paths:** the same `draftOrder` backs both the
  chat flow and the manual panel (opened from the cart), and `checkoutStarted` (not `checkoutOpen`) now gates
  `<order_draft>` injection + cart-sync, so the agent is "in checkout" whether or not the panel is visible. **"Someone
  new"** sends a *hidden* turn (`ChatMessage.hidden`, not rendered) so the agent asks for details directly with no
  user bubble (it asks for name/phone/address/city — NOT the date, which the calendar handles; sender is prefilled
  from the signed-in shopper). **The agent INFERS who it's for from natural phrasing** ("send it to my place", "for
  my mum", Sinhala/Tanglish "mata"/"mage gedarata") — never require a literal "for me"; the chooser is only the
  fallback when truly ambiguous. **Typed "for me"/"for Amma" (not the chip):** the agent appends
  `[[checkout_for:self]]` / `[[checkout_for:<saved name>]]` (parsed by `parseCheckoutForDirective`), and the client
  runs the SAME `prefillForSelf`/`prefillForRecipient` in `finalize` (real name + phone + address + city from the
  saved profile) — so the agent never asks for or guesses the phone/name (the old failure: it wrote `recipient.name`
  = "Me" and asked for the phone because `<memory>` deliberately omits both). The prefill runs BEFORE `[[order_set]]`
  in `finalize` so a same-turn date layers on top; any checkout directive also flips `checkoutStarted` on so the bag
  syncs into the draft. `submitOrder` also re-syncs the cart defensively (an agent path that skipped the chip could
  otherwise place an empty bag) and returns the real error so a failed placement is surfaced in chat. **Final stage = in-chat calendar + Place Order (`[[delivery_calendar]]`):** the agent
  never calls `kapruka_create_order` (it can't see the saved phone/address) and never asks for the date in text —
  once every OTHER field is ready it appends `[[delivery_calendar]]` (parsed by `parseDeliveryCalendarDirective`;
  `ChatMessage.showDeliveryCalendar`), and `MessageList` renders `FinalizeCheckout`: the same `DeliveryDatePicker` as
  the panel (picking a date checks availability via `/api/delivery`) + a **"Place Order"** button. If the customer
  gave a date earlier the agent sets it via `[[order_set:delivery.date=…]]` so the picker **preselects + auto-rechecks**
  it (the picker validates a non-empty `initialDate` on mount) — never re-asked. The button is gated on
  `deliveryResolved.available` (an `available`-only `DeliveryResolved` state) + all non-date fields present, and on
  click runs `placeOrderFromChat` → one shared `submitOrder` → `/api/order` → **drops a premium pay-link card into
  chat** (`ChatPayLinkCard`, fed `ChatMessage.payLinkOrder` = order summary + totals built from the result + cart +
  draft; rendered in the **assistant column** — not the full-width tail — so the in-chat chooser / calendar /
  pay-link cards all line up at the same width on mobile), keeping the panel's success view in sync via the shared
  `orderResult`. **ONE pay-link surface (`PayDocket`):** both pay-link cards are the same "docket on the thread" —
  a flat `kap-card` (max-w-[24rem]) where a vertical gold thread draws itself down the left margin connecting
  Order → Delivery → Payment nodes (the AgentActivity/tracking-timeline grammar), Fraunces "Pay link ready"
  header + mono ref, serif-italic gift note, `text-price` total, gold "Continue to payment". It lives in
  `PayLinkCallout.tsx` (exports `PayDocket` + `PayDocketView`; the default export adapts the panel's cart/result
  props) and `ChatPayLinkCard` is a thin adapter mapping `ChatPayLinkData` onto it — edit the docket ONCE there,
  never fork the two. (The old receipt-printer skeuomorphism — printer slot, torn edge, 1.45s print animation,
  hardcoded old-brand hex gradients — is deliberately DELETED; don't reintroduce it.) The old auto `[[place_order]]` directive is GONE (replaced by the button; a stray marker is just
  stripped). The panel chip shows `prefillSummary` (replaced the old `prefilledFromProfile` bool). **Save-back:** on a successful order, `ChatContainer`
  sends `buildSaveProfile(draft, displayName)` → `/api/order` validates (`validateCheckoutProfile`, real SL phone +
  trimmed address) and `saveCheckoutProfile` upserts — **self** → `customer_profile` defaults, **recipient** → the
  `recipients` row by name. So every signed-in checkout makes the next one one-tap. **PII exception:** this is the ONE
  path that persists phone/address (recipients now have `phone`/`address` columns — migration `0002`; profile gets
  `default_phone`) — only at an explicit checkout, NEVER from Haiku extraction (which still strips them), and the
  client `/api/memory` projection (not the agent's `<memory>`) is what carries them, so no extra PII reaches the LLM.
  Anonymous shoppers get names/cities only (no PII at rest). Demo seed gives Amma a Kandy phone+address.
  **`customer_profile` schema (migration `0003`):** the identity/PII fields — `full_name`, `default_phone`,
  `default_address`, `default_city` — are real **columns** (validated/queried/written at checkout); only the soft
  bag (`preferences`/`sizes`/`brands`/`dietary`) stays in the `profile` jsonb. `full_name` (new — previously only in
  auth `user_metadata`) means `loadCheckoutProfileForUser` returns the shopper's real name, so "For me" prefill never
  falls back to "Me". The column↔logical-profile split is encapsulated in `memory-server.ts` (`rowToCustomer` /
  `customerToRow` + `CUSTOMER_COLUMNS`); all consumers (agent `<memory>`, `SavedCustomer`, `mergeCustomerData`) still
  work on ONE logical `CustomerProfileData`, so nothing else changed. Self-checkout save-back writes `full_name` too.
- **Language-register few-shots (LIVE):** `lib/fewshots.ts` (pure) — `detectReplyLanguage(userTexts)` over the
  last 4 user turns (Sinhala Unicode range → `sinhala`; ≥2 romanized-Sinhala marker-word hits → `tanglish`;
  else `english`) picks a curated register block (`fewshotBlockFor`) injected into `/api/chat` as a **second
  system block with its OWN `cache_control`** — after the main prompt's breakpoint, before the (always-last,
  uncached) date block. English turns get NO block (zero extra tokens); only 3 byte-stable prefix variants
  exist, so each caches org-wide (~0.1× per turn after the first). The revise pass gets the block appended to
  its system string so a revised reply keeps the register. The FULL example sets + per-example review notes
  live in `prompts/few-shots-sinhala.md` / `few-shots-tanglish.md` (**VOICE UNVERIFIED** — needs a native
  red-line): edit the .md first, then mirror the curated subset into the module-scope constants in
  `lib/fewshots.ts` (never assemble per-request — byte-stability is the cache key). Verified live: devlog
  logs `register few-shots injected: tanglish|sinhala` BEFORE the LLM stream; English logs nothing. Gotcha:
  Sinhala script survives a `curl -d '…'` from Git Bash only via a `--data-binary @file` body (shell mangles it).
- **NOT built yet:** web search; **agent-side** gifting mode (the client-side `detectMode` scene change — header
  chip + gold underline + warmed user bubble — is live, but the agent's behaviour / system prompt don't branch on
  mode yet); deploy.

- **Next candidates:** deploy; wire the agent's behaviour to the detected mode.

## Local dev & verification

- **Verify server memory/chat WITHOUT the UI or Anthropic credits:** `npm run dev > devlog.txt 2>&1 &`, curl
  `/api/chat`, then grep `devlog.txt` for `[/api/chat] memory injected:` — the `<memory>` block logs BEFORE
  the LLM stream, so injection/gating is verifiable even when credits are exhausted (the turn then errors —
  that's expected, not a code fault).
- **Signed-in tests:** get a demo token — `curl -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password"
  -H "apikey:$ANON" -d '{"email":"demo@kapruka.test","password":"kapruka-demo-2026"}'` → `access_token`; send
  it as `Authorization: Bearer` + an `x-kapruka-session` header to `/api/chat` and `/api/order`.
- **Reseed after write-back tests:** Haiku memory write-back + order capture MUTATE the demo account — run
  `npm run seed:demo` afterward to restore pristine (Kandy/Munchee, Amma eggless/nut-allergy, one order).
- **Migrations are applied MANUALLY** via the Supabase dashboard SQL editor — no CLI link / connection string in
  the repo, and the service-role REST key can't run DDL. New tables (e.g. `0004_chat_history.sql`) won't exist until
  you paste + run them; signed-in chat/profile features silently degrade to empty until then.
- **Cold-load auth is briefly `loading`:** `client.auth.getSession()` can take a beat on first paint, so the
  `AccountMenu`/Sidebar **Sign-in button stays `disabled`** (and the dialog won't open) until it resolves — a
  `preview_click`/eval click fired before that (or before React hydrates) silently no-ops. Wait for `disabled=false`
  before driving the auth UI in preview. DOM presence reads (incl. `disabled`) ARE reliable.
- **Probe a pure `lib/*` parser fast:** drop a throwaway `scripts/_probe-*.ts` importing it via the `@/` alias and
  run `npx tsx scripts/_probe-*.ts` (tsx DOES resolve the tsconfig `@/*` path) against sample + edge payloads, then
  delete it — how `lib/tracking.ts`, `parseHideProductsDirective`, and `parseStructuredDescription` were verified.
- **Verify a stream's FRAME ORDER without a browser:** curl `/api/chat` and inspect the NDJSON — confirms e.g.
  `working`→tool-activity→text ordering, the early generic tool label, or `[[hide_products]]` in the reassembled
  text. Reassemble streamed `text` frames with a `node -e` one-liner (`JSON.parse` per line). `/api/describe` can be
  curled directly with a sample `{name,description}` to eyeball the polished output.
- **Git Bash `/tmp` ≠ native `python`'s `/tmp`** on Windows (curl writes to MSYS `/tmp`, `python` reads native →
  FileNotFoundError). Use `node` for JSON post-processing, or write to `$LOCALAPPDATA/Temp/...`.
- **TS target predates downlevelIteration:** spreading a `NodeListOf` (`[...el.querySelectorAll(…)]`) fails
  `tsc` — use `Array.from(...)`.
- **Windows port 3000:** free it before `preview_start` (it refuses a non-preview server) or `next build`:
  `for pid in $(netstat -ano | grep ":3000 " | grep LISTEN | awk '{print $5}' | sort -u); do taskkill //F //PID $pid; done`
  (note `//F //PID` double-slash in Git Bash).
- **Preview screenshots time out** on the infinite Framer animations (header ping, pulsing dots) — verify UI
  via `preview_eval` DOM inspection (computed styles, element text), not `preview_screenshot`.
- **The preview/eval harness CANNOT observe Framer motion** (cost real time this session): `AnimatePresence`
  enter/exit and animated values (`width`, `x`, `rotateX`, opacity) report **stuck at their `initial`** under
  `preview_eval`, and `preview_screenshot` times out — so motion smoothness can only be confirmed by the USER in
  a real browser. `preview_eval` DOM reads (computed styles, text/`textContent`, element presence, a cycler's
  advancing INDEX) ARE reliable; the animated frames are not. Don't "fix" code based on a frozen-at-initial read.
  Related Framer gotchas: `AnimatePresence initial={false}` makes newly-added children **snap to `animate`** (no
  enter tween) — needed for the sidebar; Framer can't interpolate mismatched units (`x:"-100%"` → `x:0` stays
  frozen — use px or consistent units); `mode="popLayout"` beats `mode="wait"` for cyclers (next item mounts
  immediately instead of waiting on the rAF-gated exit, which never completes under eval).
- **Windows port 3000 dies between `preview_start`s** — a stray `node.exe` often re-grabs it; free it with the
  taskkill loop above and retry `preview_start`.

## Build principles

- **Talk less** — chat replies short, warm, decisive; the UI components carry the information. The system
  prompt enforces this (brief intro only, don't re-list products in text).
- **Never fabricate commerce facts** — render only what the MCP returns (rating, stock, variants); no
  invented tags, ratings, or delivery promises. Never render the SEO `summary`.
- **Budgets are enforced in the prompt** (system prompt `## Budgets` + a `max_price` bullet in Tools): a stated
  ceiling is passed as `max_price` on the search (server-side filter), the agent still judges every price after
  (a loose match can slip the filter) and never recommends over budget, picks only from on-screen cards (no
  invented product/price — the old "Velvet Rose Dreams" hallucination), and for a split budget allocates a
  per-item ceiling BEFORE searching, presents one line per item + an exact combined total vs the cap, and leaves
  headroom for delivery. Verified live: "cake + flowers for 20,000" → 5,950 + 8,300 = 14,250, both picks shown.
- **No fake chrome** — every control does something real; no decorative nav/badges/fake "online" status
  pips, no hardcoded identity (the profile reflects real `useAuth` state; "Recent chats" is real persisted history). Avoid OS emoji in UI (custom stroked
  icons instead). **ONE color rule (supersedes the old gold-CTA-only + hero-exception pair):** solid brand
  purple = every interactive control; gold = the hairline "thread" accents (`SectionRule`/`.kap-thread`, crest
  ring, cart badge, thinking dot) + gold-FILLED buttons exclusively on the pay CTAs (Place Order / Create pay
  link / Continue to payment). Gold is never small text on light surfaces — fills behind deep-purple text or
  ≥2px strokes/dots only.
- **Memory must be visible** — in-session ledger + live cart/badge, cross-session Supabase persistence, and
  on-screen recall chips are ALL live; Magic Checkout is where memory visibly pays off (one-tap prefill).
- **Reflection is gated** — runs only before final recommendations / cart confirm / order creation.
- **New MCP-backed routes mirror `/api/product`:** direct call in `lib/kapruka-mcp.ts` first, then the
  Anthropic-connector fallback (Cloudflare 403s serverless). Normalize the result in a `lib/*.ts` (object on
  success, `"Error (code)"` string on failure) — see `/api/delivery`, `/api/order`, `/api/cities`.
- Theme via Tailwind tokens, never scattered hex. No hardcoded API keys (use `.env.local`).
- **Verify before done:** `npx tsc --noEmit` + `npx next lint` are the reliable gates. `npx next build`'s
  page-data step fails with phantom `/_document` `/favicon.ico` `PageNotFoundError` when a `next dev` server
  is running (Windows `.next` contention) — that's environmental, not a code error.
