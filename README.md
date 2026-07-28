<div align="center">

<img src="public/kapruka-logo.png" alt="Kapruka" width="88" />

# Kapruka Genie

**An AI shopping concierge for [Kapruka.com](https://www.kapruka.com) — Sri Lanka's largest online store.**

One full-screen chat that searches a live catalogue, forms an opinion, remembers you,
and takes an order all the way to a pay link — in English, Sinhala, or Tanglish.

[![Next.js](https://img.shields.io/badge/Next.js-14_App_Router-000?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Claude](https://img.shields.io/badge/Claude-Sonnet_%2B_Haiku-D97757)](https://www.anthropic.com)
[![MCP](https://img.shields.io/badge/MCP-native_connector-6E56CF)](https://modelcontextprotocol.io)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres_%2B_Auth-3FCF8E?logo=supabase&logoColor=white)](https://supabase.com)

**[Live demo](https://your-deployment.vercel.app)** · [Quick start](#quick-start) · [Deep dive](#deep-dive)

</div>

<!-- ─────────────────────────────────────────────────────────────────────────
     SCREENSHOTS — drop PNGs at docs/screenshots/ and they'll render.
     Naming guide: docs/screenshots/README.md
     ───────────────────────────────────────────────────────────────────── -->

![Kapruka Genie](docs/screenshots/01-welcome.png)

---

## What it is

Most "AI shopping" demos are a search box with a chat skin. Genie is built the other way
round: **the conversation is the interface**, and every product card, price, delivery
estimate and order in it comes from the live Kapruka catalogue over
[MCP](https://modelcontextprotocol.io) — never from the model's imagination.

**It has an opinion.** Ask for "a birthday gift for my mum under 5000" and it doesn't
return 40 results — it searches, judges what came back, hides the junk, and tells you which
one it would actually buy and why.

**It adapts.** The same chat runs in two modes. **Self-shopping** is the default;
**gifting** is auto-detected the moment you mention a recipient or an occasion, and the
whole room changes — the header chip sets in serif, a gold thread draws itself underneath,
and your message bubbles warm a shade.

**It remembers.** Your city, your usual brands, dietary needs, the people you buy for and
what they can't eat, and what you ordered last time — surfaced as visible "Remembered …"
chips so you can see the memory working, and cashed in at checkout as **one-tap prefill**.

> [!NOTE]
> **Test mode.** Orders are real *guest* orders against the Kapruka backend and return a
> genuine checkout link — but **no payment is ever taken**. The pay CTA opens the link in a
> new tab and stops there.

|  |  |
|---|---|
| ![Product results](docs/screenshots/02-carousel.png) | ![Gifting mode](docs/screenshots/03-gifting.png) |
| ![Product detail](docs/screenshots/04-detail.png) | ![Magic Checkout](docs/screenshots/05-checkout.png) |

---

## Features

**Shopping** — conversational search rendered as product cards · a right-hand detail panel with image gallery and variants · an in-transcript detail card with lightbox and Colour×Size selector · LLM-polished product descriptions · a live cart with fly-to-bag

**Checkout** — [Magic Checkout](docs/memory.md#magic-checkout) one-tap prefill from saved people · an in-chat delivery calendar validated against real availability · Place Order without leaving the conversation · a pay docket with the full breakdown · order tracking as a timeline

**Intelligence** — [adaptive gifting mode](docs/design-system.md) · Sinhala, Tanglish and English with automatic register switching · [three-tier memory](docs/memory.md) with visible recall chips · persistent chat history · budget enforcement across split purchases

**Operations** — [admin portal](#admin) with a kill switch and per-day message limits · rate limiting and same-origin guards · [security headers](next.config.mjs) on every response

---

## Stack

| Layer | Choice |
|---|---|
| Framework | **Next.js 14** (App Router) — server routes and UI in one deployable; the API key never reaches the browser |
| Language | **TypeScript 5** — the MCP payload shapes are the contract |
| Styling | **Tailwind 3.4** + brand tokens · **Framer Motion 12** |
| Reasoning | **Claude Sonnet** — best Tanglish handling, native MCP connector support |
| Utility LLM | **Claude Haiku 4.5** — description polish, memory extraction, the reflection check |
| Tools | **Kapruka MCP** via Anthropic's native connector — 7 tools, run server-side |
| Auth + DB | **Supabase** — Postgres + Auth, RLS on every user table |
| Hosting | **Vercel** |

**No LangChain, no RAG, no multi-agent router** — [and here's why](docs/architecture.md#what-we-deliberately-did-not-use).

---

## Architecture

**Brain** = Claude · **Hands** = the Kapruka MCP · **Face** = the React UI that renders tool
results as cards. A single-agent ReAct loop, with a hard boundary: the MCP is the *only*
source of product, price, delivery and order facts.

```mermaid
flowchart LR
    B["🖥️ Browser<br/><i>chat · cart · draft order</i>"] -->|"POST + Bearer"| S["▲ Next.js routes<br/><i>secrets live here</i>"]
    S -->|"streams NDJSON back"| B
    S -->|"mcp_servers connector"| A["🤖 Claude<br/>Sonnet + Haiku"]
    A <-->|"tools run server-side"| M[("🛒 Kapruka MCP<br/>7 tools")]
    S -.->|"direct JSON-RPC<br/>fast path"| M
    S <--> D[("🗄️ Supabase<br/>memory · chats · auth")]

    style M fill:#ede8f7,stroke:#422a70,stroke-width:2px
    style D fill:#ede8f7,stroke:#422a70,stroke-width:2px
    style S fill:#fbf4d6,stroke:#422a70,stroke-width:2px
```

Full diagrams — the agent loop, the streaming message lifecycle, the data model — are in
the [deep dive](#deep-dive).

---

## Quick start

**Prerequisites:** Node 18.17+ · an [Anthropic API key](https://console.anthropic.com) with
credit · optionally a [Supabase](https://supabase.com) project (without it the concierge
still runs fully anonymous — you lose auth, persistent memory, chat history and the admin
portal).

**1 · Install**

```bash
npm install
```

**2 · Create a `.env` in the project root**

```bash
ANTHROPIC_API_KEY=sk-ant-...

# Optional — enables auth, memory, chat history, admin
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
```

The service-role key bypasses RLS — server-side only, never prefixed `NEXT_PUBLIC_`.
An optional `ALLOWED_ORIGINS` (comma-separated) extends the same-origin guard when you
serve a custom domain behind a proxy.

**3 · Database** *(skip if running anonymous)*

Migrations are applied **manually** — paste each file from `supabase/migrations/` into the
Supabase dashboard SQL editor, in order (`0001` → `0005`). Then in **Authentication →
Providers → Email**, turn **email confirmation OFF**: sign-up assumes an immediate session.

Features degrade silently until their migration is applied — chat history returns an empty
list rather than crashing.

**4 · Run**

```bash
npm run dev
```

Open **http://localhost:3000**.

**5 · Optional — seed the demo account**

```bash
npm run seed:demo
```

Creates a shopper in Kandy with a Munchee preference, a saved recipient (*Amma* — eggless,
nut allergy, Kandy address), and one past order. The fastest way to see memory, recall
chips and Magic Checkout actually working. Idempotent, and it resets the password.

### Scripts

| Command | |
|---|---|
| `npm run dev` | Dev server on :3000 |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run seed:demo` | Seed/reset the demo shopper |
| `npm run probe` | Dump the live `search_products` payload shape |

Before shipping a change: `npx tsc --noEmit && npx next lint` — see
[development notes](docs/development.md).

---

## Deploy to Vercel

1. **Import the repo** at [vercel.com/new](https://vercel.com/new). Next.js is detected automatically — no build settings to change.
2. **Add the environment variables** for Production, Preview and Development. `ANTHROPIC_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are secrets; the two `NEXT_PUBLIC_*` values are not.
3. **Deploy.** The routes declare `runtime = "nodejs"` and `dynamic = "force-dynamic"`, so streaming works out of the box.
4. **Add your deployment URL to Supabase** → Authentication → URL Configuration → Site URL and Redirect URLs.
5. **Verify:** load the app, send a message, confirm the carousel renders. If tool calls fail while chat still replies, the direct-MCP path is being 403'd by Cloudflare from Vercel's IPs — expected, and the [connector fallback](docs/mcp.md#two-ways-to-reach-it) covers it.

> **Cost guard.** Before sharing the link publicly, open `/admin` and set the daily message
> limits to something you're comfortable funding. The kill switch is there for the moment
> you're not.

---

## Admin

`/admin` — visible only to accounts carrying an admin role. Daily message limits
(anonymous vs signed-in, admins exempt) · a kill switch with an editable paused notice · a
per-tool Input/Output inspector in the main chat.

Promote an account from the Supabase SQL editor, then sign out and back in for a fresh JWT:

```sql
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role":"admin"}'::jsonb where email = 'you@example.com';
```

Admin status is a JWT claim, not a DB row, and it isn't client-writable — details in
[engineering](docs/engineering.md#admin-controls).

---

## Deep dive

| Doc | |
|---|---|
| [**Architecture**](docs/architecture.md) | The agent loop, the streaming message lifecycle, the stream frame contract, project structure |
| [**MCP integration**](docs/mcp.md) | All 7 tools, the dual-path fallback, every hard-won gotcha, and how a keyword-loose search is made to look sharp |
| [**Memory & checkout**](docs/memory.md) | Three memory tiers, the read/write cycle, the data model, the directive protocol, Magic Checkout end to end |
| [**Engineering**](docs/engineering.md) | Prompt caching, model tiering, gated reflection, rate limiting and spend control |
| [**Design system**](docs/design-system.md) | The Gold Thread — colour law, type ladder, and why the assistant has no chat bubble |
| [**Development**](docs/development.md) | Verification gates, debugging the stream without a browser, platform gotchas, house rules |

Also in the repo: [`info.md`](info.md) — a file-by-file developer map ·
[`system-architecture.html`](system-architecture.html) — a standalone visual architecture page.

---

<div align="center">

Built for the **Kapruka Agent Challenge**.

Commerce data by the [Kapruka MCP](https://mcp.kapruka.com/mcp) · reasoning by
[Claude](https://www.anthropic.com/claude) · type by
[Hanken Grotesk](https://fonts.google.com/specimen/Hanken+Grotesk) and
[Fraunces](https://fonts.google.com/specimen/Fraunces)

<sub>Made in Sri Lanka 🇱🇰</sub>

</div>
