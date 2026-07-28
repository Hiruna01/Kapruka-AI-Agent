[← README](../README.md) · [Architecture](architecture.md) · **MCP** · [Memory](memory.md) · [Engineering](engineering.md) · [Design system](design-system.md) · [Development](development.md)

# The Kapruka MCP integration

> `https://mcp.kapruka.com/mcp` · Streamable HTTP · no auth · 60 req/min per IP · 30 orders/hour

| Tool | Purpose |
|---|---|
| `kapruka_search_products` | Catalogue search — the workhorse |
| `kapruka_get_product` | Full detail: description, variants, image gallery |
| `kapruka_list_categories` | Category tree |
| `kapruka_list_delivery_cities` | City autocomplete (canonical names) |
| `kapruka_check_delivery` | Availability, fee, perishable warning, next available date |
| `kapruka_create_order` | Real guest order → checkout URL + order ref |
| `kapruka_track_order` | Status + progress timeline |

Wired in through Anthropic's **native MCP connector** (beta `mcp-client-2025-11-20`):
every server in `mcp_servers` must be referenced by exactly one `mcp_toolset` entry in
`tools`. Anthropic connects to the MCP, discovers the tools, and runs the tool loop
server-side — we never execute a tool ourselves.

---

## Two ways to reach it

```mermaid
flowchart LR
    R["/api/product<br/>/api/delivery<br/>/api/order · /api/cities"] -->|"1️⃣ direct JSON-RPC<br/>~fast"| M[("Kapruka MCP")]
    M -.->|"403 from serverless IPs<br/>(Cloudflare)"| F["2️⃣ Anthropic connector<br/>fallback"]
    F --> M
    CH["/api/chat"] -->|"native mcp_servers connector<br/>(Anthropic runs the loop)"| M
    style M fill:#ede8f7,stroke:#422a70,stroke-width:2px
```

Direct calls are fast but Cloudflare 403s them from serverless and CI IPs — so **every
MCP-backed route pairs a direct call with a connector fallback**. It's the single most
important pattern in the codebase; new routes must follow it, normalizing the result in a
`lib/*.ts` (an object on success, an `"Error (code)"` string on failure).

---

## Hard-won gotchas

Each of these cost a debugging session.

**Request shape**

- **Args nest under `params`** — `{ name, arguments: { params: { q, limit } } }`.
- **Pass `response_format: 'json'`** — the default is markdown, which you can't render as cards.
- **`get_product` takes `product_id`**, not `id`.

**Response shape**

- **Results are single-encoded.** `tool_result.content[0].text` is a JSON string. Parse it **once**, not twice.
- **The search payload key is `results`**, and `stock_level` is a string band (`"low"` / `"out"`), not a count.
- **`get_product` returns `ships_internationally` nested under `shipping`** — it's top-level in *search*. Normalised back to one place in `productDetailFromResult`.
- **Variant `attributes.weight` may be the string `"0"`** — treat `"0"` and empty as "no weight".

**Errors**

- **Failures arrive as plain strings** — `"Error (city_not_found): …"` — sometimes *with* `isError` set. Use `parseToolResultRaw`, which keeps the string, not `parseToolResult`, which drops it.

**Per-tool quirks**

- **`check_delivery` needs a canonical city** — `"Colombo 03"`, not `"Colombo"`. `product_id` is optional and only adds a `perishable_warning` for cakes, flowers and combos.
- **`list_delivery_cities` with no query returns only the first 25 cities** (all "A"). Max limit 50, no pagination. You must always pass a query — hence query-as-you-type autocomplete.
- **`create_order` wants the *variant* id** as `product_id`, plus recipient + delivery (canonical city, future date) + sender. It creates a **real guest order** and returns `{ checkout_url, order_ref, summary, expires_at }`.

**Streaming**

- **`mcp_tool_use` input arrives as `input_json_delta`** — accumulate it and emit one labelled event at `content_block_stop`.
- **`mcp_tool_result` is delivered whole** — emit it complete, never piecewise.
- **The connector can go silent mid-stream** — no result, no `done`. A 45s idle watchdog aborts and emits an `error` frame rather than hanging the client forever.
- **Parallel tool calls stall the connector.** `/api/chat` sets `disable_parallel_tool_use: true`; the model otherwise fans out into simultaneous searches in gifting mode and silences the stream.

**Environment**

- **Probe scripts must run from a normal machine.** The endpoint is behind Cloudflare — a home IP passes, serverless and CI get 403. `scripts/probe-mcp.ts` dumps the search shape; `scripts/probe-tools-list.ts` dumps the `create_order` schema without placing one.

---

## Making a loose search look sharp

The Kapruka search backend (shared with the website) is keyword-loose: "blender" returns
potato ricers, "cooking oil" returns a flower lamp. Three layers keep the carousel honest.

**1 · `trimSearchResults` — deterministic, server-side.** Applied in `/api/chat` *before*
the `tool_result` frame is emitted, so junk never even flashes on screen. Drops results
whose **name** contains none of the query tokens (plural-tolerant, stopwords stripped).
Deliberately conservative — it stands down when the list is ≤3, when no usable tokens
exist, or when fewer than 3 results would survive, so synonym-named goods aren't
over-filtered. The *model* still sees the full list (the connector feeds it server-side
first); only the rendered view and the product ledger are trimmed, so position references
stay consistent.

**2 · `[[show_products:…]]` — the agent's finer judgement.** It sees every result and
weighs each against what the customer actually asked for. When *some* fit, it whitelists
those ids and the client drops the rest.

**3 · `[[hide_products]]` — the honest exit.** When *nothing* fits, the agent says so,
offers an alternative, and suppresses the carousel entirely. The marker is detected live
mid-stream, so no cards ever appear next to a "we don't stock that" reply. Tracking
timelines are unaffected.

The system prompt also tells the agent to query with **core keywords only** (stripping
filler, recipient and occasion words), to over-fetch with `limit: 12` so enough survives
the trim, and to try exactly one refined re-search before giving up.

---

## Name repair

The upstream Kapruka feed bakes HTML junk into product names — intact numeric entities, an
`&`→`n` mangle (`"Nescafn#201;"` is `Nescaf&#201;`, i.e. *Nescafé* — confirmed against the
live API), backtick apostrophes. `cleanProductName` / `cleanResultNames` repair them at
every edge: `/api/chat`'s emit path, `/api/product`, and the cart line builder — so cards,
bag, ledger and order history all read clean.
