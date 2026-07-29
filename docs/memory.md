[← README](../README.md) · [Architecture](architecture.md) · [MCP](mcp.md) · **Memory** · [Engineering](engineering.md) · [Design system](design-system.md) · [Development](development.md)

# Memory, checkout & the directive protocol

Three memory tiers, each with a different lifetime.

```mermaid
flowchart TB
    subgraph T1["① In-session — the product ledger"]
        L["Compact id · name · price · stock index<br/>of the last 2 carousels + clicked products,<br/>appended to every user turn"]
        L2["→ resolves 'the 3rd one' / 'the one I clicked'<br/>Only id/name/price reach the model."]
    end
    subgraph T2["② Anonymous — session state"]
        AN["Keyed by an x-kapruka-session header.<br/>In-memory, per warm instance. No PII at rest."]
    end
    subgraph T3["③ Signed in — Supabase"]
        DB["customer_profile · recipients · order_history<br/>RLS: auth.uid() = user_id"]
    end
    T1 --> T2 --> T3
    style T3 fill:#ede8f7,stroke:#422a70
```

---

## Read and write paths

```mermaid
flowchart LR
    subgraph Read["READ — every turn"]
        A["/api/chat"] --> B["verify Bearer token<br/><i>never trusts a client id</i>"]
        B --> C["load profile + recipients<br/><i>orders only on reorder/track intent</i>"]
        C --> D["buildMemoryContext →<br/>&lt;memory&gt; block on the LATEST user turn"]
        D --> E["agent personalises<br/>+ appends a recall directive"]
        E --> F["🧠 'Remembered …' chip"]
    end
    subgraph Write["WRITE — after 'done' is sent"]
        G["Haiku reads only the<br/>latest exchange"] --> H["strict JSON of durable facts"]
        H --> I["validate deterministically<br/>whitelist fields · coerce types<br/><b>drop anything PII-shaped</b>"]
        I --> J["merge, never clobber<br/><i>arrays unioned · scalars fill-if-missing</i>"]
    end
    Read -.-> Write
    style I fill:#fee,stroke:#c33
    style F fill:#fbf4d6,stroke:#422a70
```

Four decisions worth calling out:

**`<memory>` goes into the messages array, not the system prompt.** The system prompt
carries a cache breakpoint; injecting per-user data into it would bust the cache on every
single turn for every user.

**Extraction can never write PII.** The Haiku output is validated against a field
whitelist, and any value containing a 6+ digit run is dropped. Phone and address keys are
never even read. The *one* path that persists a phone or address is an explicit checkout —
and it goes through a separate validator, into columns the agent's `<memory>` projection
never reads back.

**Write-back never blocks the user.** It fires *after* the `done` frame has already been
sent, over just the latest user+assistant exchange.

**Order history loads lazily.** Profile and recipients inject every turn (small,
high-value). Recent orders — the heaviest part — load only when the message shows
reorder / review / track intent, or at the checkout step so the reflection check can spot a
duplicate order. The tradeoff: the agent surfaces past orders when asked, not proactively.

---

## Data model

```mermaid
erDiagram
    auth_users ||--o| customer_profile : "1:1"
    auth_users ||--o{ recipients : "saved people"
    auth_users ||--o{ order_history : "past orders"
    auth_users ||--o{ chat_sessions : "conversations"
    chat_sessions ||--o{ chat_messages : "turns"

    customer_profile {
        uuid user_id PK
        text full_name "column"
        text default_phone "PII — checkout only"
        text default_address "PII — checkout only"
        text default_city
        jsonb profile "preferences·sizes·brands·dietary"
    }
    recipients {
        uuid id PK
        uuid user_id FK
        text name
        text relationship
        text city
        text phone "PII — checkout only"
        text address "PII — checkout only"
        jsonb profile "dietary·allergies·notes"
    }
    order_history {
        uuid id PK
        uuid user_id FK
        text order_ref
        jsonb items "id·name·qty·price"
        text recipient_name
        text city
        timestamptz ordered_at
    }
    chat_sessions {
        uuid id PK
        uuid user_id FK
        text title
        timestamptz last_message_at
    }
    chat_messages {
        uuid id PK "= client message id → idempotent upsert"
        uuid session_id FK
        text role
        text content
        jsonb meta "toolResults·recalls·introLength·payLinkOrder"
    }
    app_settings {
        int id PK "always 1"
        int anon_daily_limit
        int user_daily_limit
        bool app_enabled "kill switch"
        text offline_message
    }
    message_usage {
        text identity PK "user / session / hashed ip"
        date day PK
        int count
    }
```

**RLS on every user table** (`auth.uid() = user_id`). `app_settings` and `message_usage` go
further: RLS enabled with **no policies at all**, so the anon and authenticated keys can't
touch them — every access goes through a server route holding the service-role key.

`chat_messages.id` *is* the client's message id, so syncing a whole conversation is an
idempotent upsert — no sequence numbers, no dedupe logic. Deleting a conversation
(`DELETE /api/chats/[id]`, the bin on a sidebar row) removes the session row and lets the
`on delete cascade` take its messages; ownership is checked server-side against the
verified token, so another user's id simply 404s. The `meta` jsonb carries the
tool results, recall chips, prose split index and pay-link data, so a restored conversation
re-renders its carousels and cards rather than degrading to plain text.

---

## The directive protocol

The agent can't mutate React state. So instead of tool-calling back into the app, it
**appends hidden markers** to its reply; the client parses them, commits the effect, and
**strips them from the displayed text** before a single character is shown.

```mermaid
flowchart LR
    A["Claude's raw reply<br/><i>Added it to your bag!</i><br/>+ a hidden add_to_cart marker"] --> B["finalize()<br/><i>parsers run in a fixed order</i>"]
    B --> C["cart · draft · chips committed"]
    B --> D["clean prose rendered<br/><i>Added it to your bag!</i>"]
    style B fill:#fbf4d6,stroke:#422a70,stroke-width:2px
```

| Directive | Parser | Effect |
|---|---|---|
| `[[add_to_cart:ID]]` | `parseCartDirectives` | Adds the variant to the bag — quietly. The badge and the agent's own line are the feedback; the drawer never auto-opens |
| `[[order_set:FIELD=VALUE]]` | `parseOrderDirectives` | Writes one whitelisted field of the order draft through the single write path |
| `[[recall:phrase]]` | `parseRecallDirectives` | Renders a "Remembered …" chip. Only allowed when a `<memory>` fact genuinely shaped the reply |
| `[[recipient_chooser]]` | `parseChooserDirective` | Shows "For me / For Amma / Someone new" chips — suppressed client-side for guests with nothing saved |
| `[[checkout_for:self\|name]]` | `parseCheckoutForDirective` | Prefills the draft from the saved profile — real name, phone, address, city |
| `[[delivery_calendar]]` | `parseDeliveryCalendarDirective` | Renders the date picker + **Place Order** button in the transcript |
| `[[hide_products]]` | `parseHideProductsDirective` | Suppresses this turn's carousel — detected *live* mid-stream so junk never flashes |
| `[[show_products:a,b]]` | `parseShowProductsDirective` | Whitelists which cards to render |

Order matters: `[[add_to_cart]]` commits **before** `[[checkout_for]]` prefill, so a
same-turn *"order the first one"* syncs a draft that already carries the item. And
`[[checkout_for]]` prefill runs **before** `[[order_set]]`, so a date given in the same
message layers on top of the prefilled address.

---

## Magic Checkout

One-tap, cross-session checkout — the moment the memory visibly pays off.

```mermaid
stateDiagram-v2
    [*] --> Bag: user adds items
    Bag --> WhoFor: "checkout"
    WhoFor --> Prefill: chip tapped, or the agent infers<br/>it from natural phrasing
    WhoFor --> AskDetails: guest / someone new
    AskDetails --> Prefill
    Prefill --> Calendar: every field but the date is ready<br/>→ delivery_calendar directive
    Calendar --> Checked: date picked → check_delivery
    Checked --> Placed: Place Order<br/><i>gated on available + complete</i>
    Placed --> Docket: pay docket drops into chat
    Docket --> SaveBack: phone + address saved
    SaveBack --> [*]: next checkout is one tap
    note right of Prefill
        Chat and the manual panel share
        ONE draftOrder. Two editors,
        one state.
    end note
```

![The pay docket](screenshots/06-pay-docket.png)

The agent **never calls `create_order` itself** — it can't see the saved phone and address,
and shouldn't. The client holds the PII and places the order through `/api/order`. The
agent's job ends at *"everything's ready"*.

It also **infers the recipient from natural phrasing** — "for my mum", "send it to my
place", Sinhala/Tanglish *"mata"* / *"mage gedarata"*. The chooser chips are only the
fallback when it's genuinely ambiguous, and they're hidden entirely from guests with
nothing saved (a lone "Someone new" chip is noise).

**Two honesty rules** are enforced in the prompt, both fixing real dead-ends:

- After `[[checkout_for:self]]` the agent must **check `<memory>` for a saved address and
  city** before showing the calendar. Missing either, it asks — it never claims "using your
  saved address" for a first-time orderer who has none.
- **The sender is never asked for.** A self-order defaults `sender.name` to the recipient
  (you're both), and gifting prefills the real shopper name. The panel keeps an editable
  sender field for signing a gift, but nothing ever blocks on it.

**Save-back** closes the loop: a successful signed-in checkout upserts the phone and
address — to `customer_profile` for a self-order, to the `recipients` row for a gift — so
the next checkout is genuinely one tap. Anonymous shoppers get names and cities only.
