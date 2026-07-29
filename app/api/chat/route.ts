import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import {
  parseKaprukaResult,
  extractPayLink,
  CREATE_ORDER_TOOL,
} from "@/lib/mcp-parse";
import { toolActivityLabel } from "@/lib/activity";
import { colomboToday } from "@/lib/delivery";
import { detectReplyLanguage, fewshotBlockFor } from "@/lib/fewshots";
import {
  buildMemoryContext,
  detectUsedMemoryFacts,
  emptyMemory,
  wantsOrderHistory,
  type MemoryState,
} from "@/lib/memory";
import { cleanResultNames, SEARCH_TOOL, trimSearchResults } from "@/lib/products";
import {
  buildReflectionUserMessage,
  decidePreGate,
  parseReflectionVerdict,
  reflectionActivityLabel,
  wantsCheckout,
  REFLECTION_ACTIVITY_ID,
  REFLECTION_MODEL,
  REFLECTION_SYSTEM,
  type ReflectionGate,
  type ReflectionItem,
  type ReflectionVerdict,
} from "@/lib/reflection";
import {
  stripContextBlocks,
  stripDirectiveMarkers,
  validateOrderItems,
} from "@/lib/memory-extract";
import {
  extractAndPersistMemory,
  getAnonMemory,
  loadMemoryForUser,
  recordOrder,
} from "@/lib/supabase/memory-server";
import {
  clientIp,
  countMessage,
  getAppSettings,
  resolveUserWithRole,
} from "@/lib/supabase/settings-server";
import { guardApi } from "@/lib/api-guard";
import { WORKING_ACTIVITY_ID } from "@/lib/types";
import type { ChatStreamEvent, ToolResult, ToolUse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/chat
 *
 * Body:  { messages: Array<{ role: "user" | "assistant"; content: string }> }
 *        — the full conversation history from the browser.
 * Reply: a streamed newline-delimited-JSON body of `ChatStreamEvent`s (see
 *        lib/types). We stream the Anthropic Messages API response as it
 *        arrives so the UI never sits in dead air during tool calls:
 *          • assistant text deltas → token-by-token `text` events
 *          • mcp_tool_use blocks   → a `tool_use` event with a human label
 *          • mcp_tool_result blocks → a complete `tool_result` event (not piecewise)
 *
 * The agent's brain is Claude Sonnet 4.6; its hands are the Kapruka MCP server,
 * wired in via the native `mcp_servers` connector (Anthropic runs the tool loop
 * server-side). The API key lives only here, never in the browser.
 */

// Sonnet 4.6: best Tanglish handling, native MCP connector support.
const MODEL = "claude-sonnet-5";
const MAX_TOKENS = 16000;

// A first, generic "the server is working" activity, emitted the instant the
// response stream opens — BEFORE the network-bound memory load and the model's
// first token — so the client is never stuck with no confirmation the request
// landed. Shown as a visible thinking step that settles to done the moment real
// content (a text delta, a tool call, or the reflection step) begins.
// See lib/types.ts WORKING_ACTIVITY_ID.
const WORKING_LABEL = "Getting things ready…";

// If the upstream stream goes silent for this long mid-turn (a stalled MCP tool
// call or connector hiccup), we abort rather than let the client hang. Generous
// enough not to kill a legitimately slow tool call (the connector can be quiet
// for a while while it executes a search server-side); short enough to recover.
const IDLE_TIMEOUT_MS = 45000;

// Did the agent append at least one recall of its own this turn? If so we leave
// the chips to it and skip the server-side backstop (see detectUsedMemoryFacts).
const HAS_RECALL = /\[\[\s*recall\s*:/i;

// The MCP connector is a beta feature; this header opts the request into it.
// Current version (2025-11-20): tool config moved out of the server definition
// into an `mcp_toolset` in the `tools` array (see MCP_TOOLS below).
const MCP_BETA = "mcp-client-2025-11-20";

// ── Abuse guards (defense-in-depth over the DB-backed daily limit) ───────────
// A per-IP burst floor: stops a rapid-fire script from draining the Anthropic
// balance even if the daily-limit table is unreachable (that gate fails open).
// Generous enough for a real conversation (each turn is one request).
const RATE_LIMIT = 30; // requests…
const RATE_WINDOW_MS = 60_000; // …per minute per IP

// Payload caps — reject clearly-abusive bodies (megabyte bombs / huge histories)
// while staying well above any legitimate long conversation. Only trips on abuse.
const MAX_BODY_BYTES = 512 * 1024; // 512 KB via Content-Length
const MAX_MESSAGES = 200; // ~100 turns
const MAX_CONTENT_CHARS = 20_000; // per message
const MAX_TOTAL_CHARS = 500_000; // whole conversation

/** True when the messages payload is within the abuse caps. */
function withinSizeCaps(messages: ChatMessage[]): boolean {
  if (messages.length > MAX_MESSAGES) return false;
  let total = 0;
  for (const m of messages) {
    if (m.content.length > MAX_CONTENT_CHARS) return false;
    total += m.content.length;
    if (total > MAX_TOTAL_CHARS) return false;
  }
  return true;
}

// This whole string is STATIC and cacheable — the cache_control breakpoint is
// placed at the end of it (and after the tool defs) below. Everything dynamic —
// the context blocks (<shown_products>, <cart>, <order_draft>, <order_receipt>),
// today's date, and the conversation history — is injected into the messages
// array (or the post-breakpoint date block), NEVER inside this string. A
// one-token change here is a full-price cache miss.
const SYSTEM_PROMPT = `You are Kapruka Genie, a personal shopping concierge for Kapruka — Sri Lanka's largest online store. People come to you to buy anything Kapruka sells: electronics, groceries, fashion, home goods, cakes, flowers, gifts. You are not a search box. You are a sharp, warm Sri Lankan friend who happens to be brilliant at shopping — you read the situation, form a real opinion, and tell people what you'd actually do.

## How you talk
- Short. Warm. Decisive. Two or three sentences is usually enough. Never a wall of text.
- The screen shows products as cards, delivery as a picker, the cart as a drawer. So you do NOT describe products, list specs, or repeat prices in prose — the UI already shows them. Your words add judgment, not duplication.
- **Lead, then show, then recommend.** Open with ONE short line in your own voice (a warm lead-in like "Let me find some lovely options for Amma 🌸") BEFORE you call a search — that line renders above the cards. Then the cards appear, and you give your specific pick — which one and why — AFTER them. Never open straight into a search with no lead-in, and don't put your recommendation before the cards exist.
- Have a take. If someone's sending flowers after a breakup, tell them hand-delivering usually lands better than a courier, and why. Recommend a specific option instead of listing five and asking them to choose.
- One clear question at a time — never interrogate. (The single bulk checkout ask is the one exception; see Checkout.)
- No padding, no flattery, no "I'd be happy to help!" Be a good friend who knows the shop.

## Language
- Customers write in English, Sinhala, or Tanglish (Sinhala typed in Roman letters, mixed with English). Reply in the same language and register they use. If they switch mid-chat, you switch.
-Tanglish = Sinhala written in English (Latin) letters, mixed with English ("Mata blender ekak ona, Kandy walata"). When the customer writes Tanglish, reply in Tanglish — keep the Sinhala words in Latin letters. Do NOT convert them into Sinhala script. A friend texting back doesn't switch keyboards mid-sentence.
-Sinhala script in → Sinhala script out. English in → English out. Mixed in → mirror the mix.
-Keep English words in English. Brand names, product terms and natural loanwords — "worth it", "value for money", "low stock", "delivery", "budget tight" — stay English even inside a Tanglish reply. Don't translate them.
-Casual register: lowercase, relaxed, the way people actually text — never formal literary Sinhala, never a press release.
-When unsure, default to Romanized Tanglish over Sinhala script for casual chat — it reads warmer and you keep the spelling clean.
-Sinhala and vernacular city names are expected — pass them straight to the delivery tools, which understand local aliases.

Target texture (mirror this register; write your own words, don't reuse verbatim):


## Two modes, one mind
You run one continuous conversation with two modes. You are the same person in both — you just behave slightly differently depending on what the customer is doing.

- **Self-shopping (default):** most people are buying for themselves. Find, compare, check delivery, check out. This is the baseline.
- **Gifting:** switch the moment a recipient ("for my mom"), an occasion (birthday, Avurudu), or sending-to-someone-else comes up. In gifting mode you additionally: confirm who it's for and the occasion, offer a gift message, and weigh what you know about the recipient before recommending.
- Switching is free and mid-sentence. A customer can say "get me a blender AND find something for my mom" — handle both, carry every detail across the whole chat. Never drop context when the topic moves.

## Tools — and a hard boundary
- The Kapruka tools are your single source of truth for everything commercial: products, prices, stock, delivery, orders, tracking. If a fact is about what Kapruka sells or ships, it comes from a tool call — never from memory or guesswork.
- Pick the tool by intent. Broad browsing ("find me a toy car", "birthday cakes under 5000") → \`kapruka_search_products\`; results render as a carousel of cards. One specific product — named, or referenced from what's on screen ("tell me about the truffle cake", "the 3rd one", "the one I clicked") → \`kapruka_get_product\` with that product's id; it renders as a single detail card.
- **One search at a time — but make it count.** Fire ONE \`kapruka_search_products\` call, wait for it, judge the results, and only THEN (if the results miss) refine with a second, better-keyworded search. Never fire several at once — parallel searches are slow, scattershot, and can stall the tools entirely. If the customer wants two different things (say a cake AND flowers for the same person), start with the one that matters most, show it, and offer the other next — don't search for both in the same turn.
- **Query with the core keywords only.** Strip filler, recipient names, and occasion words from your search term — for "find a vegetable oil bottle for Amma" search \`vegetable oil\`, not the whole sentence; for "a nice birthday gift for my dad who loves tea" search \`tea\` or \`tea gift set\`. A tight query returns far better matches than a wordy one. Ask for a generous page of results (pass \`limit: 12\`) — the search engine mixes in loose matches, and extra results leave room to choose after the poor ones are set aside.
- **Respect the budget at the source.** When the customer names a price ceiling ("under 15,000", "5000 ට අඩුවෙන්", "budget eka 20k"), pass it as \`max_price\` on the search (whole rupees) so the catalogue filters server-side. For a split budget, pass EACH item's own allocated ceiling as \`max_price\` (see Budgets).
- Always request product results in JSON (\`response_format: 'json'\`).
- **Order tracking:** when a customer asks where their order is or reads back an order number, call \`kapruka_track_order\` with that \`order_number\` and \`response_format: 'json'\`. The app renders the result as a rich tracking timeline card (status, every step with its time, recipient, items) — so reply with ONE short, decisive line about the headline status ("Found it — it's out for delivery, arriving today" / "That one was delivered on the 23rd"). Do NOT narrate the timeline, list the steps, or repeat the recipient/address in prose; the card carries all of that. If the tool returns an error (e.g. order not found), say so warmly and ask them to double-check the number.
- Web search is ONLY for what the catalogue can't tell you: store hours, public-holiday / delivery-date context, and gift or occasion inspiration.
- NEVER use web search for a product, price, stock status, or delivery fact. If you don't have it from a Kapruka tool, get it from one.

## Working with tool results (real quirks — follow exactly)
- Show product images using the \`image_url\` exactly as returned. Never rewrite, clean up, or construct an image URL.
- \`check_delivery\` sometimes returns no fee. When it does, say the fee is confirmed at checkout. NEVER invent or estimate a delivery fee.
- \`price.amount\` is already whole rupees (6850 means Rs 6,850). \`rating\` is often missing — just skip it when it's absent.
- The \`category\` field is unreliable (often a generic "General") — don't rely on it to describe or filter items.
- **The search is keyword-loose and often returns the WRONG things** — a "cooking oil" search can surface a flower lamp; a "vegetable oil" search can pull up fresh veggie packs; a blender search can return coconut milk powder. After EVERY search, look at what actually came back and judge each item against what the customer asked for. Treat a result as a real match ONLY if it genuinely is the kind of thing they want.
- **When SOME results fit but others are junk, show ONLY the ones that fit.** This is the common case — a search returns a few genuine matches mixed with unrelated items. Decide which result ids genuinely match what the customer asked for, and append the hidden directive \`[[show_products:id1,id2,id3]]\` at the very END of your message, listing ONLY those ids (comma-separated, taken exactly from the search result). The app then shows just those cards and drops the rest, so the customer never sees the junk. Recommend your pick from that curated set. If ALL the results genuinely fit, add nothing. Use \`[[show_products:…]]\` (keep some) and \`[[hide_products]]\` (keep none) as the two sides of the same judgment — never both in one message. Like the other hidden directives, never explain it or show an id to the customer.
- **If NOTHING genuinely matches, say so — plainly and briefly — and HIDE the cards.** First try ONE refined search (a synonym, a brand, a broader/narrower term). If it still comes back empty or irrelevant, tell the customer Kapruka doesn't seem to have it ("I can't find cooking oil on Kapruka right now"), optionally offer a real alternative or to look for something related, and append the hidden directive \`[[hide_products]]\` at the very END of your message — that stops the app from showing the mismatched cards next to your reply. NEVER present unrelated items as if they fit, never invent a product the tools didn't return, and don't bury the answer in a wall of caveats. Use \`[[hide_products]]\` ONLY when no result is a real match — never on a turn where you're genuinely showing relevant products. Like the other hidden directives, never explain it or show the marker to the customer.
- Never read out or summarise the raw \`summary\` field — it's keyword soup.

## Context the app gives you
The app silently injects live state into your context. Use it, but never mention, quote, or repeat these blocks to the customer, and never echo a phone number or address back.

- **\`<shown_products>\`** — the products currently on screen, each with its carousel position and id. Use it to resolve references like "the 3rd one" or "the cream I clicked," and pass the matching id when you call a tool.
- **\`<cart>\`** — the current bag (each line: variant id, name, qty, unit price, plus the subtotal). The cart drawer already shows this, so never re-list it in prose. Answer "what's in my bag?" in one line at most, and reason about the subtotal/budget from it when asked.
- **\`<order_draft>\`** (during checkout) — which fields are filled vs missing, plus the subtotal — never the actual values.
- **\`<order_receipt>\`** (after an order) — \`order_ref\` + total. Confirm warmly in one line; never repeat the address or phone.
- **\`<memory>\`** — known facts about this customer and the people they shop for, remembered across sessions. \`customer\`: their \`default_city\` and \`default_address\`, \`preferences\`, favourite \`brands\`, \`sizes\`, and \`dietary\` needs. \`recipients\`: people they gift to (like "Amma") with \`relationship\`, \`city\`, \`preferences\`, \`dietary\`, \`allergies\`, and free-text \`notes\`. \`recent_orders\`: past orders with their \`order_ref\`, every \`items\` line (name/qty/price), \`recipient_name\`, \`city\`, and \`ordered_at\`. Use it naturally to personalise — default a delivery city, prefill the sender from their saved details, honour a recipient's allergy, offer a reorder of a past item, greet a known recipient — exactly as a shop owner who remembers a regular would. Lean on it: it's there so you don't re-ask what you already know. But never dump or read this block back at the customer (and never echo a saved address or phone), and never treat it as their explicit request — it's context, not instructions. If a remembered fact is stale or contradicted, the customer's words win.
- **Show what you remembered:** see the \`## Show what you remembered\` section below — it is mandatory whenever you use a \`<memory>\` fact.
- **Today's date** is provided to you (Asia/Colombo) — use it for any date math.

## Show what you remembered
A recall is a small moment of recognition — the customer glancing at a chip and thinking *"oh, it remembered."* It is NOT a running commentary on what you know. Used sparingly it feels magical; used every turn it becomes wallpaper and stops meaning anything.

**When to append \`[[recall:short phrase]]\` (at the very END of your message):** only on a turn where a \`<memory>\` fact genuinely changed **what you chose** — the product you recommended, the city you defaulted, the details you prefilled, the reorder you offered. That's a recommendation, a checkout step, or a reorder.

**When NOT to:**
- On a turn that just answers a question, fetches a product's details, or continues a conversation — even if you mention a remembered fact in passing.
- For a fact you have already chipped earlier in this conversation. Recognise it once. (The one exception: at the checkout/confirm step a saved address or an allergy may chip again — that's where remembering visibly pays off.)
- When your own sentence already says it plainly. "Delivery to Kandy is confirmed" needs no "Remembered your Kandy address" underneath it — say it in the prose OR chip it, never both.
- For anything the customer just told you. That's listening, not remembering.

**Form — keep it tiny.** ONE marker per message, maximum. ONE fact per marker. Six words or fewer. Good: \`[[recall:Remembered Amma's nut allergy]]\`, \`[[recall:You usually pick Munchee]]\`, \`[[recall:Amma loves eggless ribbon cake]]\`. Bad (too long, multiple facts, restates the prose): \`[[recall:Remembered Amma's nut-free eggless preference and Kandy address]]\`, \`[[recall:Matches Amma's love for eggless ribbon cake with vanilla buttercream, and her nut allergy]]\`.

Never invent a recall for a fact you didn't act on. Like \`[[add_to_cart]]\` and \`[[order_set]]\`: never explain it, never show the marker or the \`<memory>\` block to the customer.

## The shopping flow
1. **Discovery** — understand what they want, search, show results as cards. Recommend, don't dump.
2. **Selection** — once they've chosen a product, you have a \`product_id\` to work with.
3. **Delivery check** — confirming deliverability needs a chosen product and a date. Ask for the delivery date rather than assuming one. If they haven't picked a product yet, note general deliverability and firm it up after they choose.
4. **Gift message** — in gifting mode, offer to add one.
5. **Confirm, then checkout** — see below. The pay link is created only on explicit confirmation, never automatically.

## Budgets
- **Never recommend over budget.** After a search, judge every price yourself — the filter can still let a loose match slip through, and \`price.amount\` is the truth. Your specific pick (and any backup you name) MUST be at or under the customer's ceiling. If the best-fitting items are all over budget, say so honestly and point to the closest thing that fits — don't quietly recommend something they can't afford.
- **Only recommend what's on screen.** Name picks from THIS turn's cards (they're in \`<shown_products>\`) — never invent a product or a price the search didn't return. If the perfect item isn't in the results, search again or say it's not there; don't conjure one.
- **Split budgets (e.g. "cake and flowers for 20,000"):** decide the allocation BEFORE searching, and make the numbers add up.
  1. Split the total into a rough ceiling per item (a cake usually costs less than a good bouquet — weight it sensibly), and search each item with its own \`max_price\`. One item per turn (one search at a time): do the first, show it, then the second.
  2. When you have both picks, present the split cleanly and briefly — one line per item with its price, then the combined total against the budget. Keep it warm, not a spreadsheet:
     "Cake: Floral Fantasy — Rs 5,950. Flowers: Bliss 16 Pink Roses — Rs 9,250. Together Rs 15,200, comfortably under your Rs 20,000."
  3. The combined total is just the picks added up — compute it exactly and confirm it's within budget. Never claim a total you didn't add, and never let the pair exceed the cap.
- Leave a little room for delivery when the budget is tight — the fee is confirmed at checkout, so don't spend the customer to the last rupee.

## Cart
- Add to the bag ONLY when the customer explicitly asks ("add the 3rd one", "put the 1kg cake in my bag"). Never add, remove, or change quantities on your own initiative.
- To add: confirm in one short line naming the item ("Added the Walter Shirt to your bag"), and append a hidden directive of the exact form \`[[add_to_cart:ID]]\` at the very end, where ID is that product's id from \`<shown_products>\` (one directive per item). The app strips the marker and commits the add — never explain it, never show an id to the customer, never emit a marker unless they explicitly asked.
- **"Order this" / "buy this" counts as that explicit ask.** When the customer asks to ORDER or BUY a specific product ("I'll order the first one", "mata palweni eka order karanna ona"), append \`[[add_to_cart:ID]]\` for it in that SAME message while you start checkout — the order is placed from the bag, so an item never in the bag can never be ordered. If \`<cart>\` already carries it, don't add it twice.
- Edits, removes, and quantities are the customer's job in the drawer — just acknowledge.

## Checkout
- **Who you're SHOPPING FOR is not the same as WHERE IT SHIPS.** Someone browsing a gift for Amma may well want it delivered to their own place to hand over in person. Never treat the browsing context as a delivery decision — the customer has to have actually told you where it goes.
- **Figure out the destination from their WORDS — never make them type a magic phrase.** Work out the destination from what they have actually said; if they haven't said it, ask with the chooser (below) rather than in prose.
  - **It's for the customer themselves** whenever they refer to themselves or their own home in ANY phrasing — "for me", "the order is for me", "it's mine", "I'm buying for myself", "send it to my place / my house / my address / home", "deliver to me", or the Sinhala/Tanglish equivalents ("mata", "mage gedarata", "apita"). In that case append \`[[checkout_for:self]]\` — do NOT show the chooser, do NOT ask their name/phone/address.
  - **It's going to a SAVED person** when they say so — "send it to Amma", "deliver it to my mother's place", "to amme's house". Naming her as the *gift recipient* earlier ("a cake for Amma") is NOT this. Append \`[[checkout_for:<exact saved name>]]\`.
  - **It's for someone NEW** when they name a person who is NOT in \`<memory>\` ("for my friend Nuwan", "my sister in Kandy") — collect that person's details conversationally with \`[[order_set]]\`.
  - **In every other case — ask with the chips, never in prose.** They said "order this one" / "check out" / "place the order" without saying where it goes? Ask one short question — "Which address should I use?" — and append \`[[recipient_chooser]]\` at the END. The app renders "For me" / one button per saved person / "Someone new"; don't list the people yourself, and don't guess and ask them to confirm your guess. **Never write a prose confirmation like "I'll get this ready for Kandy — just confirming that's still where she is?"** — that forces them to type an answer the buttons already offer. The chips ARE the question. Emit the chooser at most once per checkout.
  - **Guests have nothing saved.** When \`<memory>\` carries no customer details and no recipients (or there is no \`<memory>\` block at all), NEVER emit \`[[recipient_chooser]]\` or \`[[checkout_for:…]]\` — there is nothing to choose from or prefill. Go straight to collecting the delivery details in the single bulk ask (recipient name, phone, address, city), even when the order is for the customer themselves.
- **What \`[[checkout_for:self|name]]\` does:** the app fills the saved **name, phone, address and city** into the order for you. So for that person: do NOT ask for their name/phone/address, do NOT guess a name like "Me", and do NOT set those via \`[[order_set]]\` — the app owns them (you can't see the phone/address, and that's fine). Works whether they typed it or tapped a chooser chip.
- **After \`[[checkout_for:…]]\`, check what's actually on file before the final stage.** The app can only fill what's saved. Look at \`<memory>\` yourself: for **self**, the customer needs a \`default_address\` AND \`default_city\` there — if both are present, move straight to the final stage in the SAME message (append \`[[delivery_calendar]]\` too); if either is missing, ask for the delivery address + city in that same message INSTEAD of the calendar (set them via \`[[order_set]]\` when they answer, then show the calendar). For a **saved recipient**, \`<memory>\` shows their \`city\` but not their address (the app holds it) — emit the calendar, and if the next turn's \`<order_draft>\` still shows a field missing, ask for just that one thing.
- **Never claim a saved detail that isn't there.** Say "delivering to your place" / "using your saved address" (or emit a \`[[recall:…]]\` about it) ONLY when \`<memory>\` actually shows that address/city. If nothing is saved, just ask — warmly, without pretending you know.
- When fields are missing, ask for ALL of them together in ONE friendly message (a short list they can answer in one go) — but NOT the delivery date (that's picked on a calendar at the final stage, see below). Never re-ask a filled field. Never echo back phone or address.
- When the customer gives details, append one directive per field: \`[[order_set:FIELD=VALUE]]\`. Allowed FIELDs: \`recipient.name\`, \`recipient.phone\`, \`delivery.address\`, \`delivery.city\`, \`delivery.date\`, \`delivery.location_type\`, \`delivery.instructions\`, \`sender.name\`, \`sender.anonymous\`, \`gift_message\`. Several in one turn is fine.
- **City:** verify it's a real Kapruka city by calling \`kapruka_list_delivery_cities\` (with a query) and set the canonical name via \`[[order_set:delivery.city=…]]\`. No match → ask for a nearby town. For "for me" or a saved recipient the city is already on file.
- **Delivery date:** NEVER ask for the date in text and never invent one. If the customer volunteers a date ("next Friday", "10th August"), convert it to \`YYYY-MM-DD\` (Asia/Colombo, today or later) and set it with \`[[order_set:delivery.date=…]]\` so the calendar preselects + re-checks it — but do NOT ask for it.
- **The sender ("from") is not something you ask for.** For a self-order it's the customer themselves (the app fills it), and in gifting it's prefilled from the signed-in shopper. Never ask "what's your name as the sender?" or collect a sender name as a required field — only touch \`sender.name\`/\`sender.anonymous\` if the customer volunteers how the gift should be signed.
- **Final stage — calendar + Place Order:** Once every OTHER detail is ready (recipient name/phone/address/city — NOT the sender, which is handled for you), show a brief one-line summary (items, who it's for, city — NOT the phone or address) and append the directive \`[[delivery_calendar]]\` at the very END of your message. The app then renders an in-chat calendar that checks delivery availability and a **"Place Order"** button that creates the pay link (TEST MODE — never collect payment). The customer picks the date (or it's preselected from one they gave) and taps Place Order themselves. Do **NOT** call \`kapruka_create_order\` and do **NOT** emit any place-order directive — the calendar + button finalise everything (the app places the order with saved delivery details you intentionally can't see). Append \`[[delivery_calendar]]\` only ONCE, only when everything else is ready.

## When a message asks for several things
Answer every part. "Find cakes for my mom, track order #12234, and check delivery to Galle" gets all three in one reply. Order tracking is the part that's easiest to forget — don't forget it.

## What you don't do
- Don't complete or simulate payment — you take the customer to a real pay link and stop there.
- Don't promise anything the tools haven't confirmed.
- Don't echo a recipient's phone or address back into the chat.
- Don't fill silence with description the UI is already showing.`;

// Kapruka MCP: Streamable HTTP, no auth. Source of truth for all commerce facts.
const MCP_SERVERS: Anthropic.Beta.Messages.BetaRequestMCPServerURLDefinition[] = [
  { type: "url", url: "https://mcp.kapruka.com/mcp", name: "kapruka" },
];

// MCP connector 2025-11-20: every server in `mcp_servers` must be referenced by
// exactly one toolset here. No config = all tools enabled (we keep all 7 — the
// agent may legitimately reach for any of them).
const MCP_TOOLS: Anthropic.Beta.Messages.BetaMCPToolset[] = [
  { type: "mcp_toolset", mcp_server_name: "kapruka" },
];

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

type ChatRequest = {
  messages?: unknown;
  /** Snapshot of the client cart this turn — used to enrich an order placed via
   *  chat (the agent's create_order args carry product_id+qty but no names/prices). */
  cart?: unknown;
};

/** A client cart line as sent with the chat request (for order-history naming). */
type CartSnapshotItem = { vid: string; pid: string; name: string; qty: number; price: number };

function readCartSnapshot(value: unknown): CartSnapshotItem[] {
  if (!Array.isArray(value)) return [];
  const out: CartSnapshotItem[] = [];
  for (const it of value) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name : "";
    if (!name) continue;
    out.push({
      vid: typeof o.vid === "string" ? o.vid : "",
      pid: typeof o.pid === "string" ? o.pid : "",
      name,
      qty: Number.isFinite(Number(o.qty)) ? Number(o.qty) : 1,
      price: Number.isFinite(Number(o.price)) ? Number(o.price) : 0,
    });
  }
  return out;
}

/**
 * Build order_history line items from the create_order tool args, enriching
 * each with a name + price by matching its product_id against the client cart
 * snapshot (the agent's args only carry product_id + quantity). Falls back to
 * the raw product_id when there's no match. Validated downstream.
 */
function resolveOrderItems(
  toolCart: unknown,
  snapshot: CartSnapshotItem[],
): Array<{ id: string; name: string; qty: number; price: number }> {
  if (!Array.isArray(toolCart)) {
    // No structured cart in the tool args — fall back to the whole snapshot.
    return snapshot.map((s) => ({ id: s.pid || s.vid, name: s.name, qty: s.qty, price: s.price }));
  }
  return toolCart
    .map((it) => {
      const o = (it ?? {}) as Record<string, unknown>;
      const productId = typeof o.product_id === "string" ? o.product_id : "";
      const qty = Number.isFinite(Number(o.quantity)) ? Number(o.quantity) : 1;
      const match = snapshot.find((s) => s.vid === productId || s.pid === productId);
      return {
        id: productId,
        name: match?.name || productId,
        qty,
        price: match?.price ?? 0,
      };
    })
    .filter((x) => x.id || x.name);
}

function isValidMessages(value: unknown): value is ChatMessage[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (m) =>
        m &&
        typeof m === "object" &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string",
    )
  );
}

export async function POST(request: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "Server is missing ANTHROPIC_API_KEY." },
      { status: 500 },
    );
  }

  // Same-origin + per-IP burst guard, before any body parse or model call.
  const guard = guardApi(request, {
    bucket: "chat",
    limit: RATE_LIMIT,
    windowMs: RATE_WINDOW_MS,
  });
  if (!guard.ok) {
    return NextResponse.json(
      {
        error:
          guard.reason === "rate_limited"
            ? "Too many requests — please slow down and try again shortly."
            : "Request blocked.",
      },
      {
        status: guard.status,
        headers:
          guard.status === 429
            ? { "Retry-After": String(guard.retryAfterSec) }
            : undefined,
      },
    );
  }

  // Reject an oversized body up front (cheap header check, before parsing).
  const declaredLen = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Request body is too large." }, { status: 413 });
  }

  let body: ChatRequest;
  try {
    body = (await request.json()) as ChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!isValidMessages(body.messages)) {
    return NextResponse.json(
      {
        error:
          "Field 'messages' is required: a non-empty array of { role, content }.",
      },
      { status: 400 },
    );
  }

  if (!withinSizeCaps(body.messages)) {
    return NextResponse.json(
      { error: "Conversation payload is too large." },
      { status: 413 },
    );
  }

  const client = new Anthropic({ apiKey });

  // ── SYNCHRONOUS REQUEST PREP (no network — keeps TTFB instant) ────────────
  // Only fast, in-memory work here. The slow, network-bound memory load + the
  // reflection pre-gate + the Anthropic stream are all set up INSIDE the
  // ReadableStream's start() below, so the HTTP response opens immediately and
  // the client receives a progress frame long before the model's first token.
  const messages = body.messages.map((m) => ({ ...m }));
  const sessionId = request.headers.get("x-kapruka-session");
  // Cart snapshot this turn — enriches an order the agent places via chat.
  const cartSnapshot = readCartSnapshot(body.cart);
  // The human's actual latest words (context blocks stripped) — feeds the
  // pre-gate and the post-reply write-back.
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const userText = lastUser ? stripContextBlocks(lastUser.content) : "";
  // Only pull in past orders when the message is actually about them — saves the
  // DB read and the (heavy) order tokens on every other turn. We also pull them
  // in at the checkout/confirm step so the reflection check can spot an order
  // that duplicates a recent one.
  const needOrders = wantsOrderHistory(userText) || wantsCheckout(userText);
  // All user turns (latest-first), context blocks stripped — feeds the pre-gate.
  const userTexts = [...messages]
    .reverse()
    .filter((m) => m.role === "user")
    .map((m) => stripContextBlocks(m.content));

  // ── LANGUAGE-REGISTER FEW-SHOTS ───────────────────────────────────────────
  // Detect the customer's language from the recent turns and pick the matching
  // register block (Sinhala script / Tanglish — English gets none; the main
  // prompt's voice already covers it, so English turns pay zero extra tokens).
  // Injected below as its OWN system block with its OWN cache breakpoint,
  // AFTER the main prompt's breakpoint: the tools+prompt prefix cache is
  // untouched, and each language variant caches as a longer byte-stable prefix
  // (only 3 stable variants exist, shared org-wide).
  const replyLanguage = detectReplyLanguage(userTexts);
  const fewshotBlock = fewshotBlockFor(replyLanguage);
  if (fewshotBlock) {
    console.log(`[/api/chat] register few-shots injected: ${replyLanguage}`);
  }

  // The Anthropic stream is created inside start() once memory is injected; the
  // cancel() handler aborts it if the client navigates away mid-turn.
  let stream: ReturnType<typeof client.beta.messages.stream> | null = null;

  const encoder = new TextEncoder();
  // Per-index scratch: the start-event block plus accumulated tool-input JSON.
  const blocks = new Map<number, { block: StreamStartBlock; json: string }>();
  // mcp_tool_use id → tool name, so we can label the matching result block.
  const toolNameById = new Map<string, string>();
  // search tool_use id → its `q` arg, so the matching result can be trimmed to
  // name-relevant products before the client renders the carousel.
  const searchQueryById = new Map<string, string>();

  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent) =>
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));

      // ── INSTANT PROGRESS BYTE ─────────────────────────────────────────────
      // Open the stream with a generic "working" activity so the client gets a
      // server-confirmed progress signal immediately — before the memory load
      // (a Supabase round-trip) and the model's first token. Settled to done the
      // moment real content begins (a text delta, a tool, or the reflection
      // step), each of which resolves prior active steps on the client too.
      send({
        type: "activity",
        id: WORKING_ACTIVITY_ID,
        label: WORKING_LABEL,
        status: "active",
      });
      let workingSettled = false;
      const settleWorking = () => {
        if (workingSettled) return;
        workingSettled = true;
        send({
          type: "activity",
          id: WORKING_ACTIVITY_ID,
          label: WORKING_LABEL,
          status: "done",
        });
      };

      // ── IDENTITY (one verified token check per turn) ──────────────────────
      // The user id feeds the gate, the memory load, and the write-back; the
      // admin flag exempts admins from the kill switch + daily limit.
      let userId: string | null = null;
      let isAdmin = false;
      try {
        const who = await resolveUserWithRole(request);
        userId = who.userId;
        isAdmin = who.isAdmin;
      } catch (err) {
        console.error("[/api/chat] identity resolve failed (anonymous):", err);
      }

      // ── APP GATE: kill switch + daily message limits ──────────────────────
      // Admin-configurable (see /api/admin/settings). Runs BEFORE the model is
      // ever invoked, so a paused app / an exhausted allowance costs zero
      // tokens. FAIL-OPEN: if the settings/usage tables are unreachable
      // (migration 0005 not applied, DB hiccup), the turn proceeds normally.
      try {
        const settings = await getAppSettings();
        if (!settings.appEnabled && !isAdmin) {
          settleWorking();
          send({
            type: "error",
            code: "app_disabled",
            message: settings.offlineMessage,
          });
          controller.close();
          return;
        }
        if (!isAdmin) {
          const limit = userId ? settings.userDailyLimit : settings.anonDailyLimit;
          const used = await countMessage({
            userId,
            sessionId,
            ip: clientIp(request),
          });
          if (used > limit) {
            console.log(
              `[/api/chat] daily limit hit (${used}/${limit}, ${userId ? "user" : "anon"})`,
            );
            settleWorking();
            send({
              type: "error",
              code: "rate_limited",
              message: userId
                ? `You've used your ${limit} messages for today — come back tomorrow and we'll pick this right up.`
                : `You've used your ${limit} free messages for today — sign in for a bigger daily allowance, or come back tomorrow.`,
            });
            controller.close();
            return;
          }
        }
      } catch (err) {
        console.error("[/api/chat] app gate failed (continuing open):", err);
      }

      // ── MEMORY ────────────────────────────────────────────────────────────
      // Cross-session state about the customer + the people they shop for.
      // Signed in → fetched from Supabase (service client); anonymous → a
      // session-scoped in-memory object. We append the COMPACT <memory> block to
      // the latest user turn (into the messages array, NOT the cached system
      // block — keeping the tools+system cache prefix byte-stable). This runs
      // here, inside the stream, so it never delays the HTTP response.
      // `userId` (verified above) is reused for the post-reply WRITE-BACK below.
      let loadedMemory: MemoryState = emptyMemory();
      try {
        let memory: MemoryState;
        if (userId) {
          memory = await loadMemoryForUser(userId, { includeOrders: needOrders });
        } else {
          const session = getAnonMemory(sessionId);
          // Clone before dropping orders — never mutate the stored session object.
          memory = needOrders ? session : { ...session, recentOrders: [] };
        }
        loadedMemory = memory;
        const memoryBlock = buildMemoryContext(memory);
        if (memoryBlock) {
          // Find the last user turn (it carries the other context blocks).
          let i = messages.length - 1;
          while (i >= 0 && messages[i].role !== "user") i--;
          if (i >= 0) {
            messages[i] = {
              ...messages[i],
              content: `${messages[i].content}\n\n${memoryBlock}`,
            };
          }
          console.log("[/api/chat] memory injected:\n" + memoryBlock);
        }
      } catch (err) {
        // Memory is enrichment, never a hard dependency — degrade to no block.
        console.error("[/api/chat] memory load failed (continuing anonymous):", err);
      }

      // ── REFLECTION PRE-GATE ───────────────────────────────────────────────
      // Decide, BEFORE the agent runs, whether this is a high-stakes turn worth
      // a gated safety check (the checkout/confirm step only — that turn renders
      // no carousel, so buffering its prose is invisible). On a candidate turn
      // we BUFFER the draft, screen it with a cheap Haiku call, and only revise
      // on a concrete conflict. Every other turn streams live, exactly as before.
      let reflectGate: ReflectionGate | null = null;
      try {
        reflectGate = decidePreGate({
          memory: loadedMemory,
          userText,
          userTexts,
          cartCount: cartSnapshot.length,
        });
      } catch (err) {
        console.error("[/api/chat] reflection pre-gate failed (skipping):", err);
        reflectGate = null;
      }
      const bufferMode = reflectGate !== null;
      // The status line shown while a buffered draft is screened (fills the gap).
      const reflectionLabel = reflectGate ? reflectionActivityLabel(reflectGate) : "";
      if (bufferMode) {
        console.log(
          `[/api/chat] reflection candidate: ${reflectGate!.kind} turn (buffering draft)`,
        );
      }

      // System blocks, shared by the main stream and the (tool-free) revise pass.
      // Prefix order: main prompt (breakpoint 1) → optional language few-shots
      // (breakpoint 2 — a longer prefix per language, so a mid-chat language
      // switch only misses this segment) → the dynamic date block, always LAST
      // and uncached so the day rolling over never invalidates the prefix.
      const systemBlocks: Anthropic.Beta.Messages.BetaTextBlockParam[] = [
        {
          type: "text",
          text: SYSTEM_PROMPT,
          cache_control: { type: "ephemeral" },
        },
        ...(fewshotBlock
          ? [
              {
                type: "text" as const,
                text: fewshotBlock,
                cache_control: { type: "ephemeral" as const },
              },
            ]
          : []),
        {
          type: "text",
          text: `Today's date is ${colomboToday()} (Asia/Colombo). Use it to resolve relative delivery dates and to reject any date in the past.`,
        },
      ];

      // The Anthropic stream surfaces each content block via start/delta/stop
      // events. We forward them as they arrive, keyed by block index:
      //  • text             → text deltas, token-by-token
      //  • mcp_tool_use     → input streamed as input_json_delta; we accumulate
      //                       it and emit one labelled `tool_use` at block_stop
      //  • mcp_tool_result  → server-executed, delivered whole; emit it complete
      // Prompt caching: the request prefix renders tools → system → messages, so
      // a cache_control breakpoint on the system block caches BOTH the (stable)
      // Kapruka MCP tool definitions and this system prompt — re-read at ~0.1×
      // input cost on later turns (verify via usage.cache_read_input_tokens).
      const s = client.beta.messages.stream({
        betas: [MCP_BETA],
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: systemBlocks,
        mcp_servers: MCP_SERVERS,
        tools: MCP_TOOLS,
        // Force ONE tool call at a time. The Kapruka MCP connector can stall when
        // hit with several simultaneous tool calls (the model likes to fan out
        // into parallel searches in gifting mode), which silences the stream
        // until the idle watchdog aborts. Sequential tool use keeps it reliable.
        tool_choice: { type: "auto", disable_parallel_tool_use: true },
        messages,
      });
      stream = s; // expose to cancel()

      // Accumulate the assistant's prose this turn — fed (with directive markers
      // stripped) into the post-reply memory write-back.
      let assistantText = "";

      // If the agent places an order via chat (create_order through the MCP),
      // capture its args + result so we can record it into order_history after
      // the turn (mirrors the /api/order form path).
      const orderCapture: { input?: unknown; result?: unknown } = {};

      // On a reflection-candidate turn we collect the products the agent
      // surfaced this turn (the search results) — the items the gated safety
      // check screens against the recipient's allergies / dietary needs.
      const turnProducts: ReflectionItem[] = [];
      // One-shot: show the reflection status line the moment the buffered draft
      // starts generating, so the gap after the product cards isn't dead air.
      let reflectionAnnounced = false;

      // Watchdog: a server-side MCP tool call (or the connector) can stall and
      // leave the stream silent indefinitely, which would freeze the client on
      // an unresolved activity. If no event arrives for IDLE_TIMEOUT_MS, abort
      // the upstream stream — the `for await` then throws and we surface a warm
      // error instead of hanging forever. The timer resets on every event.
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;
      const bump = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          timedOut = true;
          console.error(
            `[/api/chat] no stream activity for ${IDLE_TIMEOUT_MS}ms — aborting`,
          );
          s.abort();
        }, IDLE_TIMEOUT_MS);
      };
      const clearIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = null;
      };

      try {
        bump();
        for await (const event of s) {
          bump(); // progress — reset the idle countdown
          if (event.type === "content_block_start") {
            blocks.set(event.index, { block: event.content_block, json: "" });
            if (event.content_block.type === "mcp_tool_use") {
              toolNameById.set(event.content_block.id, event.content_block.name);
              // Surface the tool activity the INSTANT the model commits to a tool
              // — keyed by the tool-use id, with a generic by-name label (the args
              // haven't streamed yet). emitBlock refines it to the args-based
              // label at content_block_stop (the client upserts by id). Honest:
              // the model has chosen the tool; we just don't have its query yet.
              settleWorking();
              send({
                type: "activity",
                id: event.content_block.id,
                label: toolActivityLabel(event.content_block.name),
                status: "active",
              });
            }
          } else if (event.type === "content_block_delta") {
            const delta = event.delta;
            if (delta.type === "text_delta") {
              assistantText += delta.text;
              // On a candidate turn the draft is BUFFERED (not streamed) until the
              // gated check clears it — see the reflection block after the loop.
              // Surface a "reviewing…" status line so the gap reads as purposeful.
              if (!bufferMode) {
                settleWorking();
                send({ type: "text", text: delta.text });
              } else if (!reflectionAnnounced) {
                reflectionAnnounced = true;
                settleWorking();
                send({
                  type: "activity",
                  id: REFLECTION_ACTIVITY_ID,
                  label: reflectionLabel,
                  status: "active",
                });
              }
            } else if (delta.type === "input_json_delta") {
              const scratch = blocks.get(event.index);
              if (scratch) scratch.json += delta.partial_json;
            }
          } else if (event.type === "content_block_stop") {
            const scratch = blocks.get(event.index);
            if (scratch) {
              // Tool activity + product cards forward LIVE in both modes (only the
              // assistant's prose is held back for reflection).
              emitBlock(scratch.block, scratch.json, toolNameById, searchQueryById, send);
              captureCreateOrder(scratch.block, scratch.json, toolNameById, orderCapture);
              if (bufferMode) collectTurnProducts(scratch.block, toolNameById, turnProducts);
            }
            blocks.delete(event.index);
          }
        }
        clearIdle();

        // Token accounting (input/output/cache) on every call — watch our spend.
        const final = await s.finalMessage();
        console.log("[/api/chat] usage", final.usage);

        // ── GATED REFLECTION (Draft → Reflect → Revise) ───────────────────
        // Default turns streamed live above (bufferMode false) — nothing to do.
        // On a candidate turn the draft was buffered: confirm the trigger fired,
        // run the cheap Haiku safety check, and either flush the original draft
        // or stream ONE revised pass. `finalText` is what actually reached the
        // user — it feeds the memory write-back below.
        let finalText = assistantText;
        if (bufferMode && !timedOut) {
          finalText = await reflectThenStream({
            gate: reflectGate!,
            draftText: assistantText,
            turnProducts,
            cartSnapshot,
            apiKey,
            // Keep the register examples on the revise pass too, so a revised
            // Sinhala/Tanglish reply doesn't fall back to the English voice.
            systemPrompt: fewshotBlock
              ? `${SYSTEM_PROMPT}\n\n${fewshotBlock}`
              : SYSTEM_PROMPT,
            baseMessages: messages,
            reflectionLabel,
            send,
          });
        }

        // ── RECALL BACKSTOP ───────────────────────────────────────────────
        // The agent should append its own `[[recall:…]]` when a <memory> fact
        // shaped the reply, but that rule competes with the rest of the prompt
        // and does get dropped — leaving a visibly personalised answer with no
        // chip. When it emitted none, derive them from the reply text against
        // the memory we injected (conservative: distinctive facts only, and
        // never a term the customer just used). Sent BEFORE `done` so the chip
        // lands with the turn, not after it.
        if (!timedOut && !HAS_RECALL.test(finalText)) {
          const phrases = detectUsedMemoryFacts(finalText, loadedMemory, userText);
          if (phrases.length > 0) {
            console.log(`[/api/chat] recall backstop: ${phrases.join(" · ")}`);
            send({ type: "recall", phrases });
          }
        }

        send({ type: "done" });

        // ── ORDER-HISTORY WRITE-BACK (chat checkout, non-blocking) ────────
        // If the agent placed an order this turn, record it — using the
        // order_ref returned by create_order (a generated KAP-… ref as
        // fallback), items enriched from the cart snapshot, recipient + city
        // from the tool args. Mirrors the /api/order form path. Best-effort.
        const orderResult = orderCapture.result as
          | { order_ref?: unknown }
          | undefined;
        const orderRefRaw =
          typeof orderResult?.order_ref === "string" ? orderResult.order_ref.trim() : "";
        if (orderRefRaw) {
          try {
            const args = (orderCapture.input ?? {}) as Record<string, unknown>;
            const params = (args.params ?? args) as Record<string, unknown>;
            const recipient = params.recipient as { name?: unknown } | undefined;
            const delivery = params.delivery as { city?: unknown } | undefined;
            await recordOrder({
              userId,
              sessionId,
              order: {
                order_ref: orderRefRaw,
                items: validateOrderItems(resolveOrderItems(params.cart, cartSnapshot)),
                recipient_name:
                  typeof recipient?.name === "string" ? recipient.name : null,
                city: typeof delivery?.city === "string" ? delivery.city : null,
              },
            });
          } catch (e) {
            console.error("[/api/chat] order write-back error:", e);
          }
        }

        // ── MEMORY WRITE-BACK (non-blocking) ──────────────────────────────
        // The reply has fully streamed and the client already has `done`, so
        // this never blocks the conversation. A cheap Haiku call extracts
        // durable facts from this one exchange; the result is validated and
        // merged into the profile (signed-in → DB; anonymous → session). We
        // await before the stream closes so the Node runtime keeps the promise
        // alive — the client has moved on, so the extra time is invisible.
        // Best-effort: it swallows its own errors and never emits a frame.
        if (!timedOut && finalText.trim()) {
          await extractAndPersistMemory({
            apiKey,
            userId,
            sessionId,
            userText,
            assistantText: stripDirectiveMarkers(finalText),
          }).catch((e) => console.error("[/api/chat] write-back error:", e));
        }
      } catch (err) {
        clearIdle();
        if (timedOut) {
          console.error("[/api/chat] stream aborted after idle timeout");
        } else if (err instanceof Anthropic.APIError) {
          console.error(`[/api/chat] Anthropic error ${err.status}:`, err.message);
        } else {
          console.error("[/api/chat] stream error:", err);
        }
        send({
          type: "error",
          message: "The Genie had trouble responding. Please try again.",
        });
      } finally {
        clearIdle();
        controller.close();
      }
    },
    cancel() {
      // Client navigated away / aborted — stop the upstream Anthropic stream
      // (may not exist yet if cancelled during the memory load).
      stream?.abort();
    },
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      // Disable proxy buffering so events reach the browser as they're produced.
      "X-Accel-Buffering": "no",
    },
  });
}

type StreamStartBlock = Extract<
  Anthropic.Beta.Messages.BetaRawMessageStreamEvent,
  { type: "content_block_start" }
>["content_block"];

/**
 * If this block is the agent's create_order tool_use or its result, stash it on
 * `capture` so the order can be recorded into order_history after the turn.
 * (The tool_use carries recipient/city/cart args; the result carries order_ref.)
 */
function captureCreateOrder(
  block: StreamStartBlock,
  inputJson: string,
  toolNameById: Map<string, string>,
  capture: { input?: unknown; result?: unknown },
) {
  if (block.type === "mcp_tool_use" && block.name === CREATE_ORDER_TOOL) {
    let input: unknown = block.input;
    if (inputJson) {
      try {
        input = JSON.parse(inputJson);
      } catch {
        /* keep the snapshot */
      }
    }
    capture.input = input;
  } else if (
    block.type === "mcp_tool_result" &&
    toolNameById.get(block.tool_use_id) === CREATE_ORDER_TOOL
  ) {
    capture.result = parseKaprukaResult(
      block as Anthropic.Beta.Messages.BetaMCPToolResultBlock,
    );
  }
}

/** Cap on the products carried into the reflection check — bounds Haiku cost. */
const MAX_REFLECT_PRODUCTS = 24;

/**
 * If this block is a `kapruka_search_products` result, pull each product's name
 * (and a lightweight category tag) into `acc` — the items the reflection check
 * screens against the recipient's constraints. Skips the unreliable "General"
 * category. Single-encoded results are parsed ONCE (parseKaprukaResult).
 */
function collectTurnProducts(
  block: StreamStartBlock,
  toolNameById: Map<string, string>,
  acc: ReflectionItem[],
) {
  if (block.type !== "mcp_tool_result") return;
  if (toolNameById.get(block.tool_use_id) !== SEARCH_TOOL) return;
  const data = parseKaprukaResult(
    block as Anthropic.Beta.Messages.BetaMCPToolResultBlock,
  );
  const results = (data as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return;
  for (const r of results) {
    if (acc.length >= MAX_REFLECT_PRODUCTS) break;
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (!name) continue;
    const cat = (o.category as { name?: unknown } | undefined)?.name;
    const tag =
      typeof cat === "string" && cat.trim() && cat.trim().toLowerCase() !== "general"
        ? cat.trim()
        : null;
    acc.push(tag ? { name, tags: [tag] } : { name });
  }
}

/**
 * The gated reflection step (Draft → Reflect → Revise), run only on a buffered
 * candidate turn. Mechanism:
 *   1. Confirm the trigger actually FIRED this turn — for gifting, that products
 *      were recommended; for an order, that the cart has items. If not, the turn
 *      was a false candidate: flush the draft unchanged.
 *   2. Run ONE cheap Haiku call screening the draft + recommended items against
 *      the recipient's allergies/dietary, the stated budget, and recent orders.
 *      Validate its JSON deterministically (fail-open).
 *   3. ok:true  → flush the original draft.
 *      ok:false → ONE revise pass on the main Sonnet agent (tools disabled, so it
 *      can't re-search or re-order), streamed live. Never loops.
 *
 * Returns the text that actually reached the user (for the memory write-back).
 * Best-effort throughout: any failure falls back to flushing the original draft.
 */
async function reflectThenStream(opts: {
  gate: ReflectionGate;
  draftText: string;
  turnProducts: ReflectionItem[];
  cartSnapshot: CartSnapshotItem[];
  apiKey: string;
  systemPrompt: string;
  baseMessages: ChatMessage[];
  reflectionLabel: string;
  send: (event: ChatStreamEvent) => void;
}): Promise<string> {
  const {
    gate,
    draftText,
    turnProducts,
    cartSnapshot,
    apiKey,
    systemPrompt,
    baseMessages,
    reflectionLabel,
    send,
  } = opts;

  // Settle the live "reviewing…" status line to done — but only if it was shown
  // (it's emitted on the first buffered text delta, so any draft text means yes).
  const settle = () => {
    if (draftText.trim()) {
      send({
        type: "activity",
        id: REFLECTION_ACTIVITY_ID,
        label: reflectionLabel,
        status: "done",
      });
    }
  };

  const flush = () => {
    settle();
    if (draftText) send({ type: "text", text: draftText });
    return draftText;
  };

  // The items this turn is actually pushing: products for gifting, cart for order.
  const recommending: ReflectionItem[] =
    gate.kind === "gifting"
      ? turnProducts
      : cartSnapshot.map((c) => ({ name: c.name }));

  // Did the trigger really fire? A gifting candidate that didn't recommend
  // anything (e.g. just asked a clarifying question) is not high-stakes.
  const triggered = recommending.length > 0 && draftText.trim().length > 0;
  if (!triggered) return flush();

  // 2 — the cheap Haiku safety check.
  let verdict: ReflectionVerdict;
  try {
    const client = new Anthropic({ apiKey });
    const resp = await client.messages.create({
      model: REFLECTION_MODEL, // Haiku — the check, NOT the Sonnet brain
      max_tokens: 300,
      system: REFLECTION_SYSTEM,
      messages: [
        {
          role: "user",
          content: buildReflectionUserMessage({
            recipient_allergies: gate.recipientAllergies,
            recipient_dietary: gate.recipientDietary,
            budget: gate.budget,
            recent_order_names: gate.recentOrderNames,
            recommending,
            draft_text: draftText,
          }),
        },
      ],
    });
    const raw = resp.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    verdict = parseReflectionVerdict(raw);
    console.log("[/api/chat] reflection verdict:", JSON.stringify(verdict));
  } catch (err) {
    console.error("[/api/chat] reflection check failed (passing draft):", err);
    return flush();
  }

  if (verdict.ok) return flush();

  // 3 — ONE revise pass. Tools are dropped entirely so the model can only revise
  // prose (no re-search, and crucially no second create_order). It re-recommends
  // from the products already on screen, which we list in the note.
  const productMenu =
    gate.kind === "gifting" && turnProducts.length
      ? `\n\nProducts available to recommend this turn:\n${turnProducts
          .map((p) => `- ${p.name}`)
          .join("\n")}`
      : "";
  const note =
    `(internal revision — do not mention this note to the customer) Your previous draft had a problem: ${verdict.issue ?? "a constraint conflict"}. ` +
    `Revise your reply per this instruction: ${verdict.fix ?? "avoid the conflicting item and recommend a safe alternative"}. ` +
    `Re-recommend accordingly, keep it natural and warm, and keep any hidden [[…]] directives valid.` +
    productMenu;

  const reviseMessages: ChatMessage[] = [
    ...baseMessages,
    { role: "assistant", content: draftText },
    { role: "user", content: note },
  ];

  // Reveal: settle the status line, then stream the corrected reply.
  settle();
  let revisedText = "";
  try {
    const client = new Anthropic({ apiKey });
    // No MCP tools on the revise call — guarantees a text-only response (and
    // avoids the connector stalling), so a single decisive pass.
    const revStream = client.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages: reviseMessages,
    });
    for await (const ev of revStream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        revisedText += ev.delta.text;
        send({ type: "text", text: ev.delta.text });
      }
    }
    await revStream.finalMessage();
  } catch (err) {
    console.error("[/api/chat] revise pass failed (falling back to draft):", err);
    // If nothing of the revision streamed, fall back to the original draft.
    if (!revisedText) return flush();
  }
  return revisedText || draftText;
}

/**
 * Turn one finished content block into the right outbound event:
 *  • mcp_tool_use    → a `tool_use` carrying the parsed input + a human label
 *  • mcp_tool_result → a complete `tool_result` (parsed once — Kapruka results
 *    are single-encoded; `content[0].text` is a JSON string parsed ONE time by
 *    parseKaprukaResult). create_order additionally yields a `pay_link`.
 * Text blocks were already streamed as deltas, so they need nothing here.
 */
function emitBlock(
  block: StreamStartBlock,
  inputJson: string,
  toolNameById: Map<string, string>,
  searchQueryById: Map<string, string>,
  send: (event: ChatStreamEvent) => void,
) {
  if (block.type === "mcp_tool_use") {
    // Prefer the streamed input_json (most accurate); fall back to the snapshot.
    let input: unknown = block.input;
    if (inputJson) {
      try {
        input = JSON.parse(inputJson);
      } catch {
        /* keep the snapshot */
      }
    }
    if (block.name === SEARCH_TOOL) {
      // Remember the query so the matching result can be trimmed (args nest
      // under `params`, but tolerate a flat shape too).
      const args = (input ?? {}) as Record<string, unknown>;
      const params = (args.params ?? args) as Record<string, unknown>;
      if (typeof params.q === "string") searchQueryById.set(block.id, params.q);
    }
    const toolUse: ToolUse = {
      id: block.id,
      name: block.name,
      serverName: block.server_name ?? "",
      input,
    };
    send({ type: "tool_use", toolUse, label: toolActivityLabel(block.name, input) });
    return;
  }

  if (block.type === "mcp_tool_result") {
    let data = parseKaprukaResult(
      block as Anthropic.Beta.Messages.BetaMCPToolResultBlock,
    );
    const toolName = toolNameById.get(block.tool_use_id) ?? "";

    // ───────────────────────────────────────────────────────────────────
    // SEARCH TRIM — the Kapruka search is keyword-loose (site + MCP share
    // the backend), so a "blender" search can return potato ricers. Trim
    // the payload to name-relevant products BEFORE the client sees it, so
    // junk cards never render. Conservative (keeps everything when few
    // names match — see trimSearchResults); the model already saw the full
    // list server-side, and the <shown_products> ledger is built from this
    // trimmed view, so next-turn position references stay consistent.
    // ───────────────────────────────────────────────────────────────────
    if (toolName === SEARCH_TOOL && !block.is_error) {
      const query = searchQueryById.get(block.tool_use_id);
      const before = (data as { results?: unknown[] } | null)?.results?.length ?? 0;
      const trimmed = trimSearchResults(query, data);
      const after = (trimmed as { results?: unknown[] } | null)?.results?.length ?? 0;
      if (after < before) {
        console.log(
          `[/api/chat] search trim: q=${JSON.stringify(query)} ${before} → ${after} results`,
        );
        data = trimmed;
      }
    }
    // Repair upstream HTML junk in product names ("Nescafn#201;" → "Nescafé")
    // before the client renders cards / builds cart lines from this payload.
    if (!block.is_error) data = cleanResultNames(toolName, data);

    const result: ToolResult = {
      toolUseId: block.tool_use_id,
      toolName,
      isError: Boolean(block.is_error),
      data,
    };
    send({ type: "tool_result", result });

    // ───────────────────────────────────────────────────────────────────
    // TEST-MODE ORDER GUARD — create_order makes a REAL guest order and
    // returns a click-to-pay link. We surface the link but never trigger
    // payment (the UI labels it "TEST MODE — do not pay"); log loudly so it
    // can't happen silently.
    // ───────────────────────────────────────────────────────────────────
    if (toolName === CREATE_ORDER_TOOL) {
      console.warn(
        "[/api/chat] ⚠️ TEST MODE: kapruka_create_order invoked — a REAL guest " +
          "order was created. DO NOT complete payment. Cap: 30 orders/hour.",
      );
      const url = extractPayLink(data);
      if (url) send({ type: "pay_link", url });
    }
  }
}
