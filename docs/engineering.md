[← README](../README.md) · [Architecture](architecture.md) · [MCP](mcp.md) · [Memory](memory.md) · **Engineering** · [Design system](design-system.md) · [Development](development.md)

# Reliability & cost engineering

Running a flagship model over a live commerce API on someone else's credit balance forces
some discipline.

## Cost

| Technique | Effect |
|---|---|
| **Prompt caching** | A `cache_control` breakpoint after the system prompt caches the whole tools + system prefix — re-read at ~0.1× on every later turn. Verify with `usage.cache_read_input_tokens` |
| **Byte-stable prefixes** | Nothing dynamic ever enters the cached string. Context blocks, today's date, and `<memory>` all go into the messages array. One stray token = a full-price miss |
| **Model tiering** | Sonnet reasons. Haiku 4.5 does description polish, memory extraction, and the reflection check — three high-frequency jobs at a fraction of the cost |
| **Few-shots only when needed** | English turns get no register block at all. Only 3 byte-stable variants exist, so each caches org-wide |
| **Lazy order history** | The heaviest part of `<memory>` loads only on reorder / track / checkout intent — saving both a DB read and the tokens |
| **Compact context blocks** | The model sees `id · name · price · stock`, never a full product payload |

### The cached prefix, in order

```
tools  →  system prompt  [cache breakpoint]  →  language few-shots  [cache breakpoint]  →  today's date  →  messages
```

The date block sits **after** both breakpoints precisely because it changes daily; the
few-shot block gets its own breakpoint so the three language variants each cache as a
longer stable prefix without disturbing the main one.

---

## Reliability

- **`disable_parallel_tool_use`** — the Kapruka connector stalls when hit with simultaneous calls (the model likes to fan out in gifting mode). Sequential tool use keeps the stream alive.
- **45s idle watchdog** — aborts a silent stream and emits a real `error` frame instead of hanging the client forever.
- **Instant first byte** — the network-bound memory load and the reflection pre-gate run *inside* the `ReadableStream`'s `start()`, not in the POST handler. The response opens immediately with a "Getting things ready…" activity, long before the model's first token.
- **Fail-open everywhere** — a missing settings table, an unreachable Supabase, a garbled Haiku response: the concierge keeps working. Admin plumbing is never allowed to break shopping.

### Gated reflection

A Draft → Reflect → Revise safety pass, but **only on the checkout turn**.

```mermaid
flowchart LR
    A["Turn begins"] --> B{"Pre-gate:<br/>non-empty cart<br/>+ checkout intent?"}
    B -->|no| C["Stream live<br/><i>byte-for-byte the normal path</i>"]
    B -->|yes| D["Buffer the text<br/><i>tool activity still forwards live</i>"]
    D --> E["Haiku screens the draft against<br/>allergies · dietary · budget · recent orders"]
    E -->|"ok"| F["Flush the original draft"]
    E -->|"problem"| G["ONE revise pass on Sonnet<br/><i>MCP tools dropped — text only</i>"]
    G --> H["Stream the revision"]
    style E fill:#fbf4d6,stroke:#422a70
```

Three things make this safe rather than annoying:

**It runs on the one turn where buffering is invisible.** The checkout turn renders no
carousel, so holding its prose costs nothing visually. The gifting/recommendation path is
*deliberately* not gated — buffering a turn that mounts a product carousel shoved the cards
around the screen when the held text dropped in above them.

**It fails open.** A garbled verdict, or `ok:false` without a stated issue, passes.

**It never loops.** Exactly one revise pass, with tools dropped so there's no re-search and
no risk of a second `create_order`.

And it's never silent: a visible "Reviewing your order before checkout…" step streams on
the same activity rail while the text is buffered.

---

## Abuse & spend control

```mermaid
flowchart LR
    R["request"] --> O{"same origin?"}
    O -->|no| X403["403"]
    O -->|yes| RL{"≤30/min<br/>per IP"}
    RL -->|no| X429["429 + Retry-After"]
    RL -->|yes| SZ{"within size caps?<br/>512KB · 200 msgs"}
    SZ -->|no| X413["413"]
    SZ -->|yes| KS{"app enabled?"}
    KS -->|no| OFF["paused notice<br/><i>admins exempt</i>"]
    KS -->|yes| DL{"under daily limit?"}
    DL -->|no| LIM["limit notice"]
    DL -->|yes| GO["→ the model"]
    style GO fill:#ede8f7,stroke:#422a70
```

Two layers, on purpose. The in-memory per-IP limiter is a **burst floor** — it lives in
module scope, so on serverless it's per-instance, not a global quota. The hard per-user cap
is the DB-backed daily limit. The first stops rapid-fire scripts even if the second is
unreachable; the second is the one that actually bounds your monthly bill.

Anonymous users are counted against **both** their session id and a hashed IP, so clearing
localStorage doesn't reset the allowance. The counter increments through an atomic Postgres
function, so two parallel requests can't both sneak under the limit.

Plus [security headers](../next.config.mjs) on every response: HSTS, `frame-ancestors 'none'`
(the Place Order button should never be clickjackable), nosniff, a strict referrer policy,
and a Permissions-Policy disabling every device API the app doesn't use.

> A strict `script-src` CSP is deliberately *not* set — Next injects inline hydration
> scripts and `next/font` inlines styles, so it would need nonce wiring. `frame-ancestors`
> is safe standalone and doesn't touch scripts or styles.

---

## Admin controls

Admin status is the `app_metadata.role === "admin"` claim on the Supabase auth user —
carried in the JWT, so checking it costs no DB read, and **not client-writable**, so a
shopper can't self-promote (never use `user_metadata` for this).

The client `isAdmin` flag gates UI only. Every admin *action* re-verifies the role
server-side from the bearer token — `/api/admin/settings` does exactly this, and any future
privileged tool must too.
