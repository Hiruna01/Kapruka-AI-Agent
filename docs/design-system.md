[← README](../README.md) · [Architecture](architecture.md) · [MCP](mcp.md) · [Memory](memory.md) · [Engineering](engineering.md) · **Design system** · [Development](development.md)

# The Gold Thread design system

Colours sampled from the Kapruka logo, on a barely-warm ivory canvas.

| Token | Value | Role |
|---|---|---|
| `purple` | `#422A70` | **Every interactive control.** Buttons, send, add-to-bag, the user bubble. No gradients, anywhere |
| `gold` | `#FDD53C` | **The thread** — hairline accents, the crest ring, the cart badge, the thinking dot — **and the pay CTAs only** |
| `canvas` | `#FAF8F5` | Flat ivory. No pattern |
| `stage` | `#F1EFF6` | Purple-tinted surfaces |
| `ink` | `#241640` | Purple-black text |
| `line` | `#E7E4ED` | Purple-tinted hairlines |

**One colour rule:** purple = you can touch it. Gold = the thread, plus the moment you pay.
Gold is never small text on a light surface — only fills behind deep-purple text, or ≥2px
strokes and dots.

## The thread

The motif is literal. A gold hairline draws itself:

- under the welcome greeting, on first arrival
- down the agent's thinking rail, connecting each step's status node
- under the gifting chip, when the mode flips
- along the tracking timeline — **completed segments only**, so the thread traces the distance the parcel has actually travelled
- down the left margin of the pay docket, connecting Order → Delivery → Payment

One motif, carried from hello to checkout.

## Type

[Hanken Grotesk](https://fonts.google.com/specimen/Hanken+Grotesk) for everything.
[Fraunces](https://fonts.google.com/specimen/Fraunces) as the display serif, sanctioned in
exactly three places — the welcome greeting, product names in detail views, and signature
moments (the gifting chip, "Pay link ready"). **Never** in buttons, chips, or the sidebar.

Sizes come from a fixed ladder — `display · title · heading · subheading · body-lg · body ·
caption · micro · overline · price` — with no arbitrary `text-[1.37rem]` anywhere.

## Other laws

| Rule | |
|---|---|
| **Radii** | Three tiers: 12px controls · 16px cards · 24px sheets and the composer (`rounded-lg` allowed on ≤32px icon buttons) |
| **Icons** | Custom stroked set, stroke width always 1.7. No OS emoji in the UI |
| **Shadows** | `soft` · `card` · `lift` only. No glows |
| **Focus** | One global `:focus-visible` rule in the base layer covers every button, link and input. Never per-component |
| **Motion** | `kp-breathe` on the logo crest is the app's *only* ambient loop. Everything else is enter-once |

## No fake chrome

Every control does something real. No decorative badges, no fake "online" pip, no hardcoded
profile — the sidebar footer reflects real auth state, and "Recent chats" is real persisted
history. Product cards show a rating only when the MCP returned one, and stock as quiet
conditional text rather than an always-on urgency pill.

**The assistant's prose has no bubble at all.** It sits directly on the canvas; only the
customer gets a bubble (solid purple, right-aligned, warming one step in gifting mode).
That single decision de-ChatGPTs the transcript and lets the product cards read as the
room's furniture rather than attachments to a chat message.
