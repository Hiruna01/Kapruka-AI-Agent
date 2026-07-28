[← README](../README.md) · **Architecture** · [MCP](mcp.md) · [Memory](memory.md) · [Engineering](engineering.md) · [Design system](design-system.md) · [Development](development.md)

# Architecture

**Brain** = Claude · **Hands** = the Kapruka MCP · **Face** = the React UI that renders tool
results as cards. A single-agent ReAct loop, with a hard boundary: the MCP is the *only*
source of product, price, delivery and order facts.

```mermaid
flowchart TB
    subgraph Browser["🖥️  Browser — React 18"]
        UI["ChatContainer<br/><i>shell + all client state</i>"]
        CART["Cart + draft order<br/><i>holds the PII</i>"]
        CARDS["MessageList<br/>carousel · detail · tracking · pay docket"]
        UI --- CART
        UI --- CARDS
    end

    subgraph Server["▲  Next.js server — API routes (secrets live here)"]
        CHAT["/api/chat<br/><i>the agent loop, streaming NDJSON</i>"]
        REST["/api/product · /api/describe<br/>/api/delivery · /api/order · /api/cities"]
        DATA["/api/memory · /api/chats<br/>/api/settings · /api/admin/settings"]
        GUARD["api-guard<br/><i>same-origin + per-IP rate limit</i>"]
    end

    subgraph Anthropic["🤖  Anthropic API"]
        SONNET["Claude Sonnet<br/><i>reasoning + tool use</i>"]
        HAIKU["Claude Haiku 4.5<br/><i>describe · extract · reflect</i>"]
    end

    MCP[("🛒  Kapruka MCP<br/>mcp.kapruka.com/mcp<br/><i>7 tools · no auth</i>")]
    DB[("🗄️  Supabase<br/>Postgres + Auth · RLS")]

    Browser -->|"POST + Bearer token"| GUARD
    GUARD --> CHAT
    GUARD --> REST
    Browser --> DATA
    CHAT -->|"mcp_servers connector"| SONNET
    SONNET <-->|"tool calls run server-side"| MCP
    CHAT --> HAIKU
    REST -->|"direct JSON-RPC (fast path)"| MCP
    REST -.->|"connector fallback on 403"| SONNET
    CHAT <--> DB
    DATA <--> DB

    style MCP fill:#ede8f7,stroke:#422a70,stroke-width:2px
    style DB fill:#ede8f7,stroke:#422a70,stroke-width:2px
    style CHAT fill:#fbf4d6,stroke:#422a70,stroke-width:2px
```

## What we deliberately did *not* use

- **No LangChain / agent framework.** One `beta.messages.stream` call with an MCP toolset *is* the agent loop. A framework would add indirection over ~40 lines of streaming code.
- **No RAG, no vector DB.** The MCP **is** live retrieval — it returns current prices and stock. An embedded snapshot of a product catalogue is stale the day you build it.
- **No multi-agent router.** One model, one system prompt, one conversation. Routing adds a hop and a failure mode for no measurable quality gain at this scope.

---

## The agent loop

```mermaid
flowchart LR
    A["User turn"] --> B["Context blocks appended<br/>&lt;memory&gt; &lt;cart&gt; &lt;shown_products&gt;<br/>&lt;order_draft&gt; &lt;order_receipt&gt;"]
    B --> C{"Claude<br/>Sonnet"}
    C -->|"needs facts"| D["Kapruka MCP tool<br/><i>sequential — never parallel</i>"]
    D --> E["Server-side trim<br/><i>drop name-irrelevant results</i>"]
    E --> F{"Agent judges<br/>relevance"}
    F -->|"junk"| G["ONE refined re-search"]
    G --> C
    F -->|"nothing fits"| H["Honest 'we don't stock that'<br/>+ hide_products directive"]
    F -->|"some fit"| I["show_products directive<br/><i>id whitelist</i>"]
    F -->|"good"| J["Reply + directives"]
    C -->|"no tool needed"| J
    H --> K["Stream to client"]
    I --> K
    J --> K
    C -.->|"❌ never for<br/>price / stock / delivery"| W["Web search<br/><i>hours · holidays · inspiration only</i>"]

    style D fill:#ede8f7,stroke:#422a70
    style W fill:#fee,stroke:#c33,stroke-dasharray: 4 4
    style C fill:#fbf4d6,stroke:#422a70,stroke-width:2px
```

**Why the boundary matters.** A shopping agent that hallucinates a price is worse than no
agent. Every commerce fact on screen is a field from an MCP payload — if the MCP didn't
return a rating, no rating renders. No invented "Bestseller" tags, no fabricated
"same-day delivery", no SEO blurbs presented as descriptions.

---

## How one message flows

`/api/chat` streams **newline-delimited JSON** frames so the UI is never in dead air.
The whole request is built to make the *first byte* instant: only synchronous work happens
before the response opens — the Supabase round-trip and the model call happen **inside**
the stream.

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant C as ChatContainer
    participant A as /api/chat
    participant S as Supabase
    participant M as Claude + MCP
    participant H as Haiku

    U->>C: types a message
    C->>A: POST {messages, cart} + Bearer + session id
    A->>A: same-origin · rate limit · size caps
    Note over A: response stream OPENS here
    A-->>C: activity "Getting things ready…"
    A->>S: identity · kill switch · daily limit
    A->>S: load memory (orders only when asked for)
    A->>A: inject the memory block into the latest user turn
    A->>A: language register → few-shot block
    A->>A: reflection pre-gate (checkout turns only)
    A->>M: stream(system + tools + messages)
    M-->>A: mcp_tool_use
    A-->>C: tool_use → "Searching for a blender…"
    M-->>A: mcp_tool_result
    A->>A: clean names · trim junk results
    A-->>C: tool_result → 🎠 carousel renders
    M-->>A: text deltas
    A-->>C: text → prose types in below the cards
    A-->>C: done
    Note over C: directives parsed & stripped,<br/>cart / draft / chips committed
    A->>H: extract durable facts (non-blocking)
    H-->>A: strict JSON
    A->>A: validate — drop anything PII-shaped
    A->>S: merge, never clobber
```

### The stream frames

| Frame | Payload | The UI does |
|---|---|---|
| `activity` | `{id, label, status}` | Renders a "visible thinking" step on the gold-thread rail |
| `tool_use` | tool + a human label | Shows *"Checking delivery to Galle…"* — labelled by name first, refined once args arrive |
| `tool_result` | the complete payload | Mounts the carousel / detail card / tracking timeline |
| `text` | a token delta | Types into the prose, split around the carousel (intro above, pick below) |
| `pay_link` | checkout URL | Pay docket |
| `done` / `error` | — | Settles the turn; `error` carries `app_disabled` / `rate_limited` hints |

**Ordered turn rendering** is the detail that makes it feel composed: the model is prompted
to write one line *before* it searches and its pick *after*. The client freezes the split
at the character index where the first product result landed, so the transcript reads
intro → cards → recommendation, with nothing reflowing underneath you.

---

## Project structure

```
Project/
├── app/
│   ├── api/
│   │   ├── chat/route.ts          ← the agent loop: streaming, memory, reflection, write-back
│   │   ├── product/route.ts       ← get_product (direct → connector fallback)
│   │   ├── describe/route.ts      ← Haiku description polish
│   │   ├── delivery/route.ts      ← check_delivery
│   │   ├── order/route.ts         ← create_order + profile/history save-back
│   │   ├── cities/route.ts        ← city autocomplete
│   │   ├── memory/route.ts        ← client-side checkout profile (carries PII)
│   │   ├── chats/                 ← conversation sync · list · restore
│   │   ├── settings/route.ts      ← public: kill switch state
│   │   └── admin/settings/route.ts ← admin: read/write settings (re-verifies role server-side)
│   ├── admin/page.tsx             ← admin portal
│   ├── layout.tsx  page.tsx  globals.css
│
├── components/                    ← 30 client components
│   ├── ChatContainer.tsx          ← the shell + owner of ALL client state (1.4k lines)
│   ├── MessageList.tsx            ← turn rendering: prose split, carousel, cards, activity
│   ├── ProductCard/Carousel/DetailCard/DetailPanel.tsx
│   ├── CheckoutPanel · FinalizeCheckout · RecipientChooser · DeliveryDatePicker
│   ├── PayLinkCallout.tsx         ← PayDocket — the ONE pay-link surface
│   ├── DeliveryTrackingCard · CartDrawer · MemoryRecall · AgentActivity
│   ├── auth/                      ← AuthProvider · AuthDialog · SignInNudge
│   └── ui/                        ← Button · Icon · SectionRule (the gold thread)
│
├── lib/                           ← pure logic, no React
│   ├── types.ts                   ← the data contract: MCP shapes + stream frames
│   ├── kapruka-mcp.ts             ← direct JSON-RPC client
│   ├── mcp-parse.ts               ← splits Anthropic content blocks by TYPE, never index
│   ├── products.ts                ← ledger · search trim · name repair · show/hide directives
│   ├── memory.ts  memory-extract.ts ← context building · extraction validation
│   ├── order.ts  cart.ts  delivery.ts  tracking.ts  variants.ts
│   ├── reflection.ts  fewshots.ts  describe.ts  mode.ts  activity.ts
│   ├── api-guard.ts  settings.ts  chats.ts
│   └── supabase/                  ← client (browser) · server (service role) · *-server.ts DB ops
│
├── supabase/migrations/           ← 0001 memory · 0002 magic checkout · 0003 profile columns
│                                     0004 chat history · 0005 settings + usage
├── prompts/                       ← Sinhala + Tanglish few-shot source sets
├── scripts/                       ← probe-mcp · probe-tools-list · seed-demo
└── system-architecture.html       ← standalone visual architecture page
```
