"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import Sidebar from "@/components/Sidebar";
import CollapsedRail from "@/components/CollapsedRail";
import ChatHeader from "@/components/ChatHeader";
import MessageList from "@/components/MessageList";
import MessageInput from "@/components/MessageInput";
import ProductDetailPanel from "@/components/ProductDetailPanel";
import CartDrawer from "@/components/CartDrawer";
import CheckoutPanel from "@/components/CheckoutPanel";
import SignInNudge from "@/components/auth/SignInNudge";
import IntroNotice, { hasSeenIntro, markIntroSeen } from "@/components/IntroNotice";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  filterRecallChips,
  getClientSessionId,
  parseChooserDirective,
  parseRecallDirectives,
} from "@/lib/memory";
import { detectMode } from "@/lib/mode";
import {
  activeChatKey,
  chatTitleFrom,
  deserializeMessage,
  persistableMessages,
  serializeMessage,
  type ChatSessionSummary,
  type StoredChatMessage,
} from "@/lib/chats";
import {
  buildProductLedger,
  parseHideProductsDirective,
  parseShowProductsDirective,
  productsFromResult,
  productDetailFromResult,
} from "@/lib/products";
import {
  addLine,
  buildCartContext,
  cartCount,
  cartSubtotal,
  cartSubtotalPrice,
  lineFromProduct,
  parseCartDirectives,
  removeLine,
  setQty,
  type CartLine,
  type CartLineInput,
} from "@/lib/cart";
import {
  buildDraftContext,
  buildOrderPayload,
  buildReceiptContext,
  buildSaveProfile,
  emptyDraft,
  orderErrorInfo,
  parseCheckoutForDirective,
  parseDeliveryCalendarDirective,
  parseOrderDirectives,
  parsePlaceOrderDirective,
  prefillForRecipient,
  prefillForSelf,
  setDraftField,
  setDraftIcing,
  syncDraftCart,
  type CheckoutProfile,
  type CustomerProfile,
  type DraftOrder,
  type OrderError,
  type OrderField,
  type PrefillResult,
  type RecipientChoice,
} from "@/lib/order";
import { formatPrice } from "@/lib/types";
import type { DeliveryResolved } from "@/lib/delivery";
import type {
  Activity,
  ChatMessage,
  ChatStreamEvent,
  KaprukaOrderResult,
  KaprukaProduct,
  KaprukaProductDetail,
  ProductDetailResponse,
  ToolResult,
  ToolUse,
} from "@/lib/types";

/**
 * App shell + state owner. Lays out the three panes — decorative Sidebar,
 * center chat column (header + transcript + composer), and the right-hand
 * ProductDetailPanel — and owns both the conversation round trip to /api/chat
 * and the product-detail round trip to /api/product (opened by tapping a card).
 */
/**
 * Optional saved-profile source. Empty for now (Supabase isn't wired); the seam
 * lets profile-prefill of the SENDER drop in later with no rework.
 */
interface ChatContainerProps {
  customerProfile?: CustomerProfile;
}

/** Options for an outgoing turn — used by the Magic Checkout chooser to hand the
 *  agent context without a visible bubble and with a freshly prefilled draft. */
interface SendOptions {
  /** Send to the agent for context but don't render a user bubble. */
  hidden?: boolean;
  /** A draft to use for this turn's <order_draft> (before setState flushes). */
  draft?: DraftOrder;
  /** Treat this turn as in-checkout (inject <order_draft>) even if not yet set. */
  startCheckout?: boolean;
}

export default function ChatContainer({ customerProfile }: ChatContainerProps = {}) {
  // Auth session — its access token lets /api/chat fetch this user's memory.
  // isAdmin exempts admins from the kill switch (so they can verify a pause).
  const { session, displayName, isAdmin } = useAuth();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Admin kill switch — fetched on load (and re-confirmed by the server on
  // every turn via the "app_disabled" error frame). While paused, non-admins
  // see a small notice and the composer is disabled.
  const [appStatus, setAppStatus] = useState<{ enabled: boolean; message: string }>({
    enabled: true,
    message: "",
  });
  useEffect(() => {
    let active = true;
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { appEnabled?: boolean; offlineMessage?: string } | null) => {
        if (!active || !data) return;
        setAppStatus({
          enabled: data.appEnabled !== false,
          message: typeof data.offlineMessage === "string" ? data.offlineMessage : "",
        });
      })
      .catch(() => {
        /* status is enrichment — the server gate is authoritative */
      });
    return () => {
      active = false;
    };
  }, []);

  // Left rail visibility — hidden by default on mobile, open by default on
  // desktop. On mobile it behaves as an overlay drawer.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Header elevation — true once the transcript is scrolled under the header.
  const [chatScrolled, setChatScrolled] = useState(false);

  // First-visit intro modal — shown once per browser (localStorage), reopenable
  // from the sidebar "About". Resolved after mount so SSR/first paint match.
  const [introOpen, setIntroOpen] = useState(false);
  useEffect(() => {
    if (hasSeenIntro()) return;
    const t = window.setTimeout(() => setIntroOpen(true), 700);
    return () => window.clearTimeout(t);
  }, []);

  // Shopping cart — the single source of truth. Client-side only; reaches the
  // MCP only at checkout. Persists across "New conversation" (it's the bag,
  // not the chat). The drawer is the authoritative editor.
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);

  // Checkout draft — ONE object, two editors (the form and the agent). Shaped
  // to the create_order schema. Persists across re-opens until ordered/cleared.
  const [draftOrder, setDraftOrder] = useState<DraftOrder>(emptyDraft);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  // Checkout has begun (chooser pick OR panel opened): drives <order_draft>
  // injection + the agent-led chat checkout, independent of panel visibility.
  const [checkoutStarted, setCheckoutStarted] = useState(false);
  const [deliveryFee, setDeliveryFee] = useState<number | null>(null);
  // The validated delivery result (date/city/available) — gates the in-chat
  // "Place Order" button so the pay link is never created without a checked date.
  const [deliveryResolved, setDeliveryResolved] = useState<DeliveryResolved | null>(null);
  const [orderSubmitting, setOrderSubmitting] = useState(false);
  const [orderResult, setOrderResult] = useState<KaprukaOrderResult | null>(null);
  const [orderError, setOrderError] = useState<OrderError | null>(null);
  // What a one-tap prefill filled (drives the panel's "🧠 Prefilled …" chip).
  const [prefillSummary, setPrefillSummary] = useState<string | null>(null);
  // Saved profile for Magic Checkout's "Who's this for?" chips + one-tap prefill.
  const [checkoutProfile, setCheckoutProfile] = useState<CheckoutProfile | null>(null);
  // One-shot receipt context for the model (injected once, post-order); and a
  // flag that the order is placed (so we stop injecting the draft status).
  const pendingReceipt = useRef<string | null>(null);
  const orderedRef = useRef(false);

  // ── Chat persistence (signed-in only) ──────────────────────────────────────
  // The conversation is synced to Supabase after each settled turn and restored
  // on a browser refresh. Anonymous chats are never persisted. The active
  // session id lives per-user in localStorage so a refresh re-opens the same chat.
  const activeChatRef = useRef<string | null>(null);
  // Mirror of activeChatRef for the UI (sidebar highlight); ref drives logic.
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  // The signed-in user's recent conversations, shown in the sidebar history list.
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  const restoringRef = useRef(false);
  const [restoring, setRestoring] = useState(false);
  // Signature of the last-synced state, so the sync effect skips no-op writes.
  const lastSyncSigRef = useRef<string>("");
  // Tracks the previous signed-in user across auth changes (sign in/out/switch).
  const lastUserIdRef = useRef<string | null | undefined>(undefined);
  // Serializes persistence writes so a session is only ever created once.
  const persistChainRef = useRef<Promise<void>>(Promise.resolve());
  // Latest messages, read inside the restore effect without it depending on them.
  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  /** Signature of a settled conversation — cheap change-detector for syncing. */
  const conversationSignature = (settled: ChatMessage[]): string => {
    if (settled.length === 0) return "";
    const last = settled[settled.length - 1];
    return `${settled.length}:${last.id}:${last.content.length}`;
  };

  // Right-hand detail panel state.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Lightweight product from the search result — paints the panel instantly.
  const [preview, setPreview] = useState<KaprukaProduct | null>(null);
  const [detail, setDetail] = useState<KaprukaProductDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  // Guards against out-of-order responses when cards are tapped rapidly.
  const detailRequest = useRef(0);
  // Per-session cache so re-opening a product is instant.
  const detailCache = useRef(new Map<string, KaprukaProductDetail>());
  // Products the user has opened (most recent first) — feeds the memory ledger.
  const viewedProducts = useRef<KaprukaProduct[]>([]);

  // Magic Checkout: load the saved profile (own defaults + saved recipients) so
  // the "Who's this for?" chips and one-tap prefill have data. Monotonic request
  // id guards against a slow response clobbering a newer one.
  const profileReq = useRef(0);
  // Fetches the latest saved profile, updates state, AND returns it — so a
  // click handler can prefill from the fresh result directly, never trusting
  // (possibly stale) `checkoutProfile` state. Returns null only on failure.
  const refreshCheckoutProfile = useCallback(async (): Promise<CheckoutProfile | null> => {
    const reqId = ++profileReq.current;
    const headers: Record<string, string> = {
      "x-kapruka-session": getClientSessionId(),
    };
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    try {
      const r = await fetch("/api/memory", { headers });
      if (!r.ok) return null;
      const data = (await r.json()) as CheckoutProfile;
      const customer =
        data.customer || displayName
          ? { ...(data.customer ?? {}), name: data.customer?.name || displayName || undefined }
          : null;
      const profile: CheckoutProfile = { customer, recipients: data.recipients ?? [] };
      if (profileReq.current === reqId) setCheckoutProfile(profile); // newest wins for state
      return profile;
    } catch {
      /* prefill is enrichment — never a hard dependency */
      return null;
    }
  }, [session, displayName]);

  // Re-fetched when auth changes; the shopper's display name is folded into
  // `customer.name`. Also refreshed when checkout opens and after an order (see
  // below) so a same-session save-back — which writes address/city to the DB —
  // is reflected in the NEXT checkout without a page reload.
  useEffect(() => {
    void refreshCheckoutProfile();
  }, [refreshCheckoutProfile]);

  // Refresh when the checkout panel opens — picks up any address/city saved
  // earlier this session, so "Use my saved details" always has the latest.
  useEffect(() => {
    if (checkoutOpen) void refreshCheckoutProfile();
  }, [checkoutOpen, refreshCheckoutProfile]);

  // Refresh after a successful order — save-back (awaited server-side) has just
  // written the shopper's address/city, so the next checkout is one-tap.
  useEffect(() => {
    if (orderResult) void refreshCheckoutProfile();
  }, [orderResult, refreshCheckoutProfile]);

  const sendMessage = useCallback(
    async (text: string, opts?: SendOptions) => {
      const trimmed = text.trim();
      if (!trimmed || isLoading) return;

      setError(null);

      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        content: trimmed,
        // A hidden turn (e.g. the "someone new" chip) reaches the agent for
        // context but never renders as a user bubble.
        ...(opts?.hidden ? { hidden: true } : {}),
      };

      // Full conversation history, reduced to the {role, content} the API wants.
      const history = [...messages, userMessage].map(({ role, content }) => ({
        role,
        content,
      }));

      // Append compact context to the latest user turn. The product ledger lets
      // the model resolve "the 3rd one". The second block depends on phase:
      //  • just-ordered → a one-shot, PII-free receipt (order_ref + total)
      //  • during checkout → the draft status (filled vs missing, no values)
      //  • otherwise → the cart summary.
      // Only ids/names/prices/qty/field-names ever reach the model — never PII.
      // Checkout is "active" once started — by a chooser pick OR by opening the
      // panel. The agent then gets <order_draft> (filled-vs-missing status) and
      // drives the chat checkout. `opts.draft` lets a chip pass its freshly
      // prefilled draft synchronously, before the setState has flushed.
      const effDraft = opts?.draft ?? draftOrder;
      const inCheckout =
        (opts?.startCheckout || checkoutStarted) && !orderedRef.current;
      const ledger = buildProductLedger(messages, viewedProducts.current);
      let phaseContext: string | null;
      if (pendingReceipt.current) {
        phaseContext = pendingReceipt.current;
        pendingReceipt.current = null;
      } else if (inCheckout) {
        const sub = cartSubtotalPrice(cart);
        phaseContext = buildDraftContext(
          effDraft,
          sub ? formatPrice(sub) : "Rs 0",
        );
      } else {
        phaseContext = buildCartContext(cart);
      }
      const extras = [ledger, phaseContext].filter(Boolean).join("\n\n");
      if (extras) {
        const last = history.length - 1;
        history[last] = {
          ...history[last],
          content: `${history[last].content}\n\n${extras}`,
        };
      }

      // Add the user turn AND an empty streaming assistant turn together. The
      // assistant placeholder renders the thinking / activity / prose states as
      // events arrive (see MessageList), so there's never dead air.
      const assistantId = crypto.randomUUID();
      setMessages((prev) => [
        ...prev,
        userMessage,
        {
          id: assistantId,
          role: "assistant",
          content: "",
          toolUses: [],
          toolResults: [],
          activities: [],
          streaming: true,
        },
      ]);
      setIsLoading(true);

      // Mutable accumulators for this turn; we re-render the assistant message
      // from them on each event. `raw` keeps the unstripped text (directives are
      // parsed authoritatively once the stream ends).
      let raw = "";
      const toolUses: ToolUse[] = [];
      const toolResults: ToolResult[] = [];
      const activities: Activity[] = [];
      let payLink: string | null = null;
      // Memory chips derived server-side when the agent forgot its own
      // [[recall:…]] — used only if it emitted none (see finalize).
      let fallbackRecalls: string[] = [];
      let streamErrored = false;
      // Index into `raw` of the intro↔recommendation split: frozen the moment the
      // first product-bearing tool result lands, so the UI renders the intro
      // above the carousel and the recommendation below it (see lib/types).
      let introLength: number | null = null;

      const patch = (extra?: Partial<ChatMessage>) =>
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: raw,
                  toolUses: [...toolUses],
                  toolResults: [...toolResults],
                  activities: [...activities],
                  payLink,
                  introLength: introLength ?? undefined,
                  ...extra,
                }
              : m,
          ),
        );

      // Commit directives + finalise the bubble once the full text is in hand.
      const finalize = () => {
        // Strip the client directives the agent may append, in order:
        //  • [[add_to_cart:ID]] — commit an explicit add (resolved below)
        //  • [[order_set:FIELD=VALUE]] — fill a checkout-draft field
        //  • [[recall:TEXT]] — a remembered fact used this turn → a memory chip
        const cartParse = parseCartDirectives(raw);
        const orderParse = parseOrderDirectives(cartParse.cleanedText);
        const recallParse = parseRecallDirectives(orderParse.cleanedText);
        const chooserParse = parseChooserDirective(recallParse.cleanedText);
        const calendarParse = parseDeliveryCalendarDirective(chooserParse.cleanedText);
        const forParse = parseCheckoutForDirective(calendarParse.cleanedText);
        // Strip any stray [[place_order]] (the agent now finalises via the
        // in-chat calendar's "Place Order" button, not this directive).
        const placeParse = parsePlaceOrderDirective(forParse.cleanedText);
        // [[hide_products]] — the agent judged this turn's search results
        // irrelevant (or the store doesn't carry the item), so the carousel /
        // detail cards are suppressed and only its honest reply remains.
        const hideParse = parseHideProductsDirective(placeParse.cleanedText);
        // [[show_products:id,…]] — the agent kept SOME results and dropped the
        // rest as junk; the client renders only the whitelisted cards.
        const showParse = parseShowProductsDirective(hideParse.cleanedText);

        // Any agent checkout directive means checkout is underway — turn on the
        // cart-sync (so the draft carries the bag) even when the user got here by
        // TYPING "for me" instead of clicking a chip.
        if (forParse.target || calendarParse.showCalendar) {
          setCheckoutStarted(true);
        }

        // The agent signals an explicit "add to bag" via [[add_to_cart:ID]]
        // markers (it can't mutate the cart directly). Resolve each id against
        // products we already hold — this turn's results, the detail cache,
        // clicked products, prior carousels — and commit the add. This runs
        // FIRST so a same-turn checkout directive ("order the first one" =
        // add + checkout in one message) syncs a cart that already carries
        // the item, not the stale pre-add one.
        let cartNow = cart;
        const productIds = cartParse.productIds;
        if (productIds.length > 0) {
          const resolveLine = (id: string): CartLineInput | null => {
            const cached = detailCache.current.get(id);
            if (cached) return lineFromProduct(cached);
            const viewed = viewedProducts.current.find((p) => p.id === id);
            if (viewed) return lineFromProduct(viewed);
            const pools = [
              toolResults,
              ...messages.map((m) => m.toolResults ?? []),
            ];
            for (const results of pools) {
              for (const r of results) {
                const hit = productsFromResult(r)?.find((p) => p.id === id);
                if (hit) return lineFromProduct(hit);
                const det = productDetailFromResult(r);
                if (det?.id === id) return lineFromProduct(det);
              }
            }
            return null;
          };
          const lines = productIds
            .map(resolveLine)
            .filter((l): l is CartLineInput => l !== null);
          if (lines.length > 0) {
            // Commit the add quietly — the animated header badge + the agent's
            // one-line confirmation are the feedback. Never auto-open the
            // drawer mid-conversation; the customer opens the bag themselves.
            cartNow = lines.reduce((acc, l) => addLine(acc, l), cartNow);
            setCart(cartNow);
          }
        }

        // [[checkout_for:self|name]] — the customer told the agent who it's for in
        // chat. Prefill the draft from the saved profile (REAL name + phone +
        // address + city), exactly like the chooser chip, so the agent needn't ask
        // for or guess the phone/name. Runs BEFORE order_set so a same-turn
        // order_set (e.g. the date) layers on top of the prefill; syncs the
        // post-add cart so the draft carries this turn's item too.
        if (forParse.target) {
          const synced = syncDraftCart(draftOrder, cartNow);
          let res: PrefillResult = { draft: synced, summary: null };
          if (forParse.target.toLowerCase() === "self") {
            res = prefillForSelf(synced, checkoutProfile?.customer ?? null, displayName);
          } else {
            const r = checkoutProfile?.recipients.find(
              (x) => x.name.trim().toLowerCase() === forParse.target!.toLowerCase(),
            );
            if (r) res = prefillForRecipient(synced, r, displayName);
          }
          setDraftOrder(res.draft);
          setPrefillSummary(res.summary);
        }

        // Agent → draft: fill checkout fields the user gave in chat. Updater form
        // so it builds on any checkout_for prefill committed just above.
        if (orderParse.sets.length > 0) {
          setDraftOrder((prev) =>
            orderParse.sets.reduce(
              (d, s) => setDraftField(d, s.field, s.value),
              prev,
            ),
          );
          setOrderError(null);
        }

        // The chooser card is only worth rendering when there's a SAVED option
        // to tap (own profile or a saved recipient). A guest's chooser would
        // show a lone "Someone new" chip — pure noise, since they must type the
        // details anyway — so suppress it and let the agent's question carry.
        const hasChooserOptions =
          Boolean(checkoutProfile?.customer) ||
          (checkoutProfile?.recipients.length ?? 0) > 0;

        // Replace raw with the fully cleaned text, drop the live activity
        // surface, and commit memory-recall chips, the "Who's this for?" chooser
        // flag, the final-stage delivery-calendar flag, and the hide-products flag.
        raw = showParse.cleanedText;
        patch({
          activities: [],
          streaming: false,
          // The agent's own phrasing wins; the server backstop only fills in
          // when it emitted no [[recall:…]] at all. Either way the chip policy
          // applies (one per turn, glanceable length, and never the same fact
          // twice in a conversation — unless this is the checkout moment).
          recalls: filterRecallChips(
            recallParse.recalls.length > 0 ? recallParse.recalls : fallbackRecalls,
            {
              alreadyShown: messagesRef.current.flatMap((m) => m.recalls ?? []),
              isCheckoutTurn: Boolean(
                forParse.target ||
                  calendarParse.showCalendar ||
                  chooserParse.showChooser,
              ),
            },
          ),
          showRecipientChooser: chooserParse.showChooser && hasChooserOptions,
          showDeliveryCalendar: calendarParse.showCalendar,
          hideProducts: hideParse.hide,
          shownProductIds: showParse.ids ?? undefined,
        });
      };

      try {
        // Identify the turn for memory: the access token (signed in) lets the
        // server fetch this user's memory; the session id scopes anonymous,
        // in-session memory. Anonymous turns simply omit the bearer token.
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "x-kapruka-session": getClientSessionId(),
        };
        if (session?.access_token) {
          headers.Authorization = `Bearer ${session.access_token}`;
        }

        // Cart snapshot — lets the server enrich an order placed via chat with
        // item names + prices (the agent's create_order args carry only ids/qty).
        const cartSnapshot = cart.map((l) => ({
          vid: l.variantId,
          pid: l.productId,
          name: l.variantName ? `${l.name} (${l.variantName})` : l.name,
          qty: l.qty,
          price: l.unitPrice.amount,
        }));

        const res = await fetch("/api/chat", {
          method: "POST",
          headers,
          body: JSON.stringify({ messages: history, cart: cartSnapshot }),
        });

        if (!res.ok || !res.body) {
          throw new Error(`Server responded with ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";

        // Read the newline-delimited-JSON stream, dispatching each frame.
        readLoop: while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });

          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;

            const event = JSON.parse(line) as ChatStreamEvent;
            switch (event.type) {
              case "text":
                raw += event.text;
                patch();
                break;
              case "tool_use": {
                toolUses.push(event.toolUse);
                // An early generic activity may already exist for this tool (the
                // server emits one at content_block_start, before the args finish
                // streaming, so the "tool using" state shows as early as possible).
                // Refine its label in place; otherwise resolve priors and add it.
                const existingUse = activities.find(
                  (a) => a.id === event.toolUse.id,
                );
                if (existingUse) {
                  existingUse.label = event.label;
                  existingUse.status = "active";
                } else {
                  for (const a of activities) {
                    if (a.status === "active") a.status = "done";
                  }
                  activities.push({
                    id: event.toolUse.id,
                    label: event.label,
                    status: "active",
                  });
                }
                patch();
                break;
              }
              case "tool_result": {
                toolResults.push(event.result);
                const a = activities.find(
                  (x) => x.id === event.result.toolUseId,
                );
                if (a) a.status = event.result.isError ? "error" : "done";
                // Freeze the intro at the FIRST product-bearing result: text so
                // far = intro (renders above the carousel), text after = the
                // recommendation (renders below it).
                if (
                  introLength === null &&
                  (productsFromResult(event.result) ||
                    productDetailFromResult(event.result))
                ) {
                  introLength = raw.length;
                }
                patch();
                break;
              }
              case "activity": {
                // A non-tool thinking step — the instant "working" keep-alive
                // (shown as "Getting things ready…" until real content begins) or
                // the gated reflection check. Upsert by id; when it goes active,
                // settle any prior active step first.
                const existing = activities.find((x) => x.id === event.id);
                if (existing) {
                  existing.label = event.label;
                  existing.status = event.status;
                } else {
                  if (event.status === "active") {
                    for (const a of activities) {
                      if (a.status === "active") a.status = "done";
                    }
                  }
                  activities.push({
                    id: event.id,
                    label: event.label,
                    status: event.status,
                  });
                }
                patch();
                break;
              }
              case "pay_link":
                payLink = event.url;
                patch();
                break;
              case "recall":
                // Server-derived chips — a backstop for a turn that used memory
                // without emitting its own marker. finalize() only falls back to
                // these when the agent supplied none.
                fallbackRecalls = event.phrases;
                break;
              case "error":
                streamErrored = true;
                if (event.code === "app_disabled") {
                  // Admin paused the app mid-session — surface the notice and
                  // flip the banner + composer off without a reload.
                  setAppStatus({ enabled: false, message: event.message });
                  setError(event.message);
                } else if (event.code === "rate_limited") {
                  setError(event.message);
                } else {
                  setError("Couldn't reach the Genie. Please try again.");
                }
                break readLoop;
              case "done":
                break readLoop;
            }
          }
        }
      } catch (err) {
        console.error(err);
        streamErrored = true;
        setError("Couldn't reach the Genie. Please try again.");
      } finally {
        // Drop an empty placeholder on failure; otherwise finalise the bubble
        // (commit directives, strip markers, end the streaming state).
        if (streamErrored && !raw.trim() && toolResults.length === 0) {
          setMessages((prev) => prev.filter((m) => m.id !== assistantId));
        } else {
          finalize();
        }
        setIsLoading(false);
      }
    },
    [
      isLoading,
      messages,
      cart,
      checkoutStarted,
      draftOrder,
      session,
      checkoutProfile,
      displayName,
    ],
  );

  // Tapping a card opens the detail panel and fetches the full product.
  const openDetail = useCallback(async (product: KaprukaProduct) => {
    const reqId = ++detailRequest.current;
    // Record the click for the memory ledger (most recent first, deduped).
    viewedProducts.current = [
      product,
      ...viewedProducts.current.filter((p) => p.id !== product.id),
    ].slice(0, 12);
    setSelectedId(product.id);
    setPreview(product); // instant paint from data we already have
    setDetailError(null);

    // Cache hit → show full detail immediately, skip the network entirely.
    const cached = detailCache.current.get(product.id);
    if (cached) {
      setDetail(cached);
      setDetailLoading(false);
      return;
    }

    setDetail(null);
    setDetailLoading(true);

    try {
      const res = await fetch("/api/product", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: product.id, name: product.name }),
      });
      if (!res.ok) throw new Error(`Server responded with ${res.status}`);

      const data = (await res.json()) as ProductDetailResponse;
      // Ignore if a newer card was tapped while this was in flight.
      if (reqId !== detailRequest.current) return;

      if (data.detail) {
        detailCache.current.set(product.id, data.detail);
        setDetail(data.detail);
      } else {
        setDetailError("Couldn't find details for this product.");
      }
    } catch (err) {
      console.error(err);
      if (reqId === detailRequest.current) {
        setDetailError("Couldn't load product details. Please try again.");
      }
    } finally {
      if (reqId === detailRequest.current) setDetailLoading(false);
    }
  }, []);

  // Add-to-bag — explicit user action only (a card / detail "Add to bag"). The
  // agent never adds on its own; it only acknowledges in text. Same variantId
  // increments rather than duplicating (see lib/cart addLine).
  const handleAddToCart = useCallback((line: CartLineInput) => {
    setCart((prev) => addLine(prev, line));
  }, []);

  // Drawer editors — the drawer is the authoritative editor for qty/remove.
  const handleSetQty = useCallback((variantId: string, qty: number) => {
    setCart((prev) => setQty(prev, variantId, qty));
  }, []);

  const handleRemove = useCallback((variantId: string) => {
    setCart((prev) => removeLine(prev, variantId));
  }, []);

  // Reset order state and prefill the draft via `prefill` (a pure transform of
  // the cart-synced draft), surfacing what it filled as the panel's "🧠 Prefilled
  // …" chip and marking checkout started. Returns the prefilled draft so a caller
  // can pass it straight to the agent before setState flushes. `openPanel` only
  // for the manual (cart-drawer) path — the chooser leaves the panel closed and
  // lets the agent drive, while the panel stays in sync via the shared draft.
  const applyCheckoutPrefill = useCallback(
    (prefill: (draft: DraftOrder) => PrefillResult, openPanel: boolean): DraftOrder => {
      orderedRef.current = false;
      pendingReceipt.current = null;
      setOrderResult(null);
      setOrderError(null);
      setDeliveryFee(null);
      setDeliveryResolved(null);
      const { draft, summary } = prefill(syncDraftCart(draftOrder, cart));
      setDraftOrder(draft);
      setPrefillSummary(summary);
      setCheckoutStarted(true);
      if (openPanel) {
        setCartOpen(false);
        setCheckoutOpen(true);
      }
      return draft;
    },
    [cart, draftOrder],
  );

  // Panel button: fill the whole form from the shopper's saved profile in one
  // tap (the manual-panel twin of the "For me" chip). FETCHES the latest profile
  // at click time so a profile edited/saved this session (address/city land only
  // at checkout save-back) is never missed — then prefills the current draft in
  // place. Doesn't open/close anything or message the agent.
  const handleUseSavedInfo = useCallback(async () => {
    const profile = (await refreshCheckoutProfile()) ?? checkoutProfile;
    const { draft, summary } = prefillForSelf(
      draftOrder,
      profile?.customer ?? null,
      displayName,
    );
    setDraftOrder(draft);
    setPrefillSummary(summary);
  }, [draftOrder, checkoutProfile, displayName, refreshCheckoutProfile]);

  // The button is offered only when the signed-in shopper actually has saved
  // delivery details on file (name-only isn't worth a button).
  const hasSavedInfo = Boolean(
    checkoutProfile?.customer &&
      (checkoutProfile.customer.default_address ||
        checkoutProfile.customer.default_city ||
        checkoutProfile.customer.default_phone),
  );

  // Open checkout from the cart drawer — seed only the SENDER from the shopper's
  // name (no recipient assumptions; the chooser handles "who's this for").
  const handleCheckout = useCallback(() => {
    const senderName = customerProfile?.name || displayName || "";
    applyCheckoutPrefill(
      (draft) =>
        senderName && !draft.sender.name.trim()
          ? { draft: setDraftField(draft, "sender.name", senderName), summary: null }
          : { draft, summary: null },
      true,
    );
  }, [customerProfile, displayName, applyCheckoutPrefill]);

  // Magic Checkout — a pick from the "Who's this for?" chips. "For me" / "For
  // <name>" one-tap PREFILL the draft (synced to the panel) and hand the agent a
  // short message so it drives the rest of checkout in chat — WITHOUT opening the
  // panel. "Someone new" nudges the agent (hidden bubble) to collect details.
  const handleChooseRecipient = useCallback(
    (choice: RecipientChoice) => {
      if (choice.kind === "new") {
        // Seed the sender from the signed-in shopper so only the recipient's
        // details remain to collect (the date comes from the calendar later).
        const senderName = customerProfile?.name || displayName || "";
        let draft = syncDraftCart(draftOrder, cart);
        if (senderName && !draft.sender.name.trim()) {
          draft = setDraftField(draft, "sender.name", senderName);
        }
        setDraftOrder(draft);
        setPrefillSummary(null);
        setCheckoutStarted(true);
        // Hidden: the agent asks for the new recipient's details directly, with
        // no visible "it's for someone new" user bubble. NOT the date — that's
        // picked on the calendar at the final stage.
        sendMessage(
          "The order is for someone new. Ask me for their name, phone number, " +
            "delivery address, and city — all in one message. (I'll pick the " +
            "delivery date on a calendar afterwards.)",
          { hidden: true, draft, startCheckout: true },
        );
        return;
      }
      if (choice.kind === "self") {
        const draft = applyCheckoutPrefill(
          (d) => prefillForSelf(d, checkoutProfile?.customer ?? null, displayName),
          false,
        );
        sendMessage("This order is for me.", { draft, startCheckout: true });
        return;
      }
      const recipient =
        checkoutProfile?.recipients.find(
          (r) => r.name.trim().toLowerCase() === choice.name.trim().toLowerCase(),
        ) ?? { name: choice.name };
      const draft = applyCheckoutPrefill(
        (d) => prefillForRecipient(d, recipient, displayName),
        false,
      );
      sendMessage(`This order is for ${recipient.name}.`, {
        draft,
        startCheckout: true,
      });
    },
    [
      checkoutProfile,
      displayName,
      customerProfile,
      cart,
      draftOrder,
      applyCheckoutPrefill,
      sendMessage,
    ],
  );

  // Keep the draft's items in sync if the cart changes once checkout has begun
  // (whether driven by the agent in chat or edited in the panel — same draft).
  useEffect(() => {
    if (!checkoutStarted) return;
    setDraftOrder((prev) => syncDraftCart(prev, cart));
  }, [cart, checkoutStarted]);

  // The single write path used by the form (the agent uses it via directives).
  const handleOrderField = useCallback((field: OrderField, value: string) => {
    setDraftOrder((prev) => setDraftField(prev, field, value));
    setOrderError(null);
  }, []);

  const handleOrderIcing = useCallback((productId: string, text: string) => {
    setDraftOrder((prev) => setDraftIcing(prev, productId, text));
  }, []);

  const handleDeliveryResolved = useCallback((r: DeliveryResolved | null) => {
    setDeliveryFee(r?.fee ?? null);
    // Only treat an AVAILABLE result as a resolved date (gates Place Order).
    setDeliveryResolved(r?.available ? r : null);
    if (r?.date) setDraftOrder((prev) => setDraftField(prev, "delivery.date", r.date));
  }, []);

  // Place the (test-mode) order from the current draft and return the result.
  // Shared by BOTH paths: the panel's "Create pay link" button and the agent's
  // [[place_order]] directive. The client holds the full draft (incl. saved PII),
  // so the agent never needs the phone/address to produce a pay link.
  const submitOrder = useCallback(async (): Promise<{
    result: KaprukaOrderResult | null;
    error: OrderError | null;
  }> => {
    if (orderedRef.current) return { result: null, error: null };
    setOrderSubmitting(true);
    setOrderError(null);
    try {
      // Always build the payload from a cart-synced draft so the order never goes
      // out with an empty bag — the agent path may not have run the sync effect
      // (e.g. the user typed "for me" rather than clicking a chip).
      const draft = syncDraftCart(draftOrder, cart);
      // Line items for order_history (id/name/qty/price) — drawn from the cart,
      // which carries names + prices the create_order payload doesn't. The
      // bearer token + session id let the server attribute the order to its
      // owner (signed-in → DB row; anonymous → session).
      const historyItems = cart.map((l) => ({
        id: l.productId,
        name: l.variantName ? `${l.name} (${l.variantName})` : l.name,
        qty: l.qty,
        price: l.unitPrice.amount,
      }));
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-kapruka-session": getClientSessionId(),
      };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      // Magic Checkout: ask the server to remember these delivery details (for
      // self or the named recipient) so the next order is one-tap. Signed-in
      // only — anonymous PII is never persisted.
      const saveProfile = session ? buildSaveProfile(draft, displayName) : undefined;
      const res = await fetch("/api/order", {
        method: "POST",
        headers,
        body: JSON.stringify({
          payload: buildOrderPayload(draft),
          items: historyItems,
          saveProfile,
        }),
      });
      const data = (await res.json()) as {
        result: KaprukaOrderResult | null;
        error: OrderError | null;
      };
      if (data.result) {
        setOrderResult(data.result);
        orderedRef.current = true;
        pendingReceipt.current = buildReceiptContext(data.result);
        return { result: data.result, error: null };
      }
      const error = data.error ?? { code: null, message: "Couldn't create the order." };
      setOrderError(error);
      return { result: null, error };
    } catch {
      const error = {
        code: null,
        message: "Couldn't reach the order service. Please try again.",
      };
      setOrderError(error);
      return { result: null, error };
    } finally {
      setOrderSubmitting(false);
    }
  }, [draftOrder, cart, session, displayName]);

  // Agent-led checkout: the in-chat "Place Order" button (final-stage calendar
  // card) fires this. Place the order and drop the pay link into the chat (the
  // panel's success view is also synced via the shared orderResult). On failure,
  // surface a short chat note — the user can still finish from the panel.
  const placeOrderFromChat = useCallback(async () => {
    if (orderedRef.current) return; // already placed — ignore a repeat click
    const { result, error } = await submitOrder();
    const failNote = error
      ? `I couldn't place the order: ${orderErrorInfo(error).message} You can also review and complete it from the checkout panel.`
      : "I couldn't place the order just now. You can review and complete it from the checkout panel.";
    // Build the rich pay-link card payload (summary + totals) from the result +
    // the live cart + the draft — so the in-chat card shows a full order summary.
    const payLinkOrder = result
      ? {
          url: result.checkout_url,
          orderRef: result.order_ref,
          currency: result.summary.currency,
          itemsTotal: result.summary.items_total,
          deliveryFee: result.summary.delivery_fee,
          addonsTotal: result.summary.addons_total,
          grandTotal: result.summary.grand_total,
          items: cart.map((l) => ({
            name: l.variantName ? `${l.name} (${l.variantName})` : l.name,
            qty: l.qty,
            lineTotal: l.unitPrice.amount * l.qty,
          })),
          recipientName: draftOrder.recipient.name.trim() || undefined,
          deliveryCity: draftOrder.delivery.city.trim() || undefined,
          deliveryDate: draftOrder.delivery.date.trim() || undefined,
        }
      : undefined;
    setMessages((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        role: "assistant",
        content: result ? "All set! 🎉" : failNote,
        ...(payLinkOrder ? { payLinkOrder } : {}),
        toolUses: [],
        toolResults: [],
        activities: [],
      },
    ]);
  }, [submitOrder, cart, draftOrder]);

  // "Edit order" on the in-chat pay-link card — reopen the editable panel (clear
  // the placed state so they can adjust and re-create the link in test mode).
  const handleEditPayLink = useCallback(() => {
    orderedRef.current = false;
    setOrderResult(null);
    setCheckoutOpen(true);
  }, []);

  const closeDetail = useCallback(() => {
    detailRequest.current++; // invalidate any in-flight fetch
    setSelectedId(null);
    setPreview(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  }, []);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const syncSidebar = () => setSidebarOpen(desktop.matches);
    syncSidebar();
    desktop.addEventListener("change", syncSidebar);
    return () => desktop.removeEventListener("change", syncSidebar);
  }, []);

  // Set the active conversation id — UI mirror (sidebar highlight) + logic ref.
  const setActiveChat = useCallback((id: string | null) => {
    activeChatRef.current = id;
    setActiveChatId(id);
  }, []);

  // Fetch the signed-in user's recent conversations for the sidebar history list.
  const refreshChatList = useCallback(async () => {
    const token = session?.access_token;
    if (!token) {
      setChatSessions([]);
      return;
    }
    try {
      const res = await fetch("/api/chats", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { sessions: ChatSessionSummary[] };
      setChatSessions(data.sessions ?? []);
    } catch {
      /* the list is enrichment — ignore */
    }
  }, [session]);

  // Open a past conversation from the sidebar: load its messages into view and
  // make it the active chat. Resets transient checkout/detail state for the
  // switch (the cart persists — it's the bag, not the chat).
  const openChat = useCallback(
    async (sessionId: string) => {
      if (isLoading) return; // don't switch mid-stream
      const token = session?.access_token;
      const userId = session?.user?.id;
      if (!token || !userId) return;
      const mobile = !window.matchMedia("(min-width: 1024px)").matches;
      // Already open → on mobile just close the drawer.
      if (sessionId === activeChatRef.current && messagesRef.current.length > 0) {
        if (mobile) setSidebarOpen(false);
        return;
      }

      setCheckoutOpen(false);
      setCheckoutStarted(false);
      setDraftOrder(emptyDraft());
      setOrderResult(null);
      setOrderError(null);
      setDeliveryFee(null);
      setDeliveryResolved(null);
      setPrefillSummary(null);
      orderedRef.current = false;
      pendingReceipt.current = null;
      viewedProducts.current = [];
      closeDetail();

      setActiveChat(sessionId);
      try {
        window.localStorage.setItem(activeChatKey(userId), sessionId);
      } catch {
        /* ignore */
      }

      restoringRef.current = true;
      setRestoring(true);
      try {
        const res = await fetch(`/api/chats/${sessionId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = res.ok
          ? ((await res.json()) as { messages: StoredChatMessage[] })
          : null;
        const restored = (data?.messages ?? []).map(deserializeMessage);
        setMessages(restored);
        lastSyncSigRef.current = conversationSignature(restored);
      } catch {
        /* leave the current view on failure */
      } finally {
        restoringRef.current = false;
        setRestoring(false);
      }

      if (mobile) setSidebarOpen(false);
    },
    [isLoading, session, closeDetail, setActiveChat],
  );

  // Restore (or clear) the conversation when the signed-in user changes — on a
  // fresh page load this fires once the session resolves, re-opening the active
  // chat after a refresh. Signing out clears the visible transcript.
  useEffect(() => {
    const userId = session?.user?.id ?? null;
    if (lastUserIdRef.current === userId) return;
    const prev = lastUserIdRef.current;
    lastUserIdRef.current = userId;

    // Signed out → drop the transcript so one user's chat never lingers for the
    // next person (their saved chat stays in the DB, re-opened on next sign-in).
    if (!userId) {
      if (prev) {
        setActiveChat(null);
        setChatSessions([]);
        lastSyncSigRef.current = "";
        setMessages([]);
        closeDetail();
      }
      return;
    }

    // Signed in (fresh load or switched account) → load the history list and
    // restore their active chat.
    void refreshChatList();
    let storedId: string | null = null;
    try {
      storedId = window.localStorage.getItem(activeChatKey(userId));
    } catch {
      storedId = null;
    }
    setActiveChat(storedId);
    lastSyncSigRef.current = "";
    if (!storedId) return;
    // Don't clobber a conversation already in progress (e.g. signed in mid-chat).
    if (messagesRef.current.length > 0) return;

    const token = session?.access_token;
    if (!token) return;
    restoringRef.current = true;
    setRestoring(true);
    fetch(`/api/chats/${storedId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ messages: StoredChatMessage[] }>) : null))
      .then((data) => {
        if (!data || lastUserIdRef.current !== userId) return;
        if (data.messages?.length) {
          const restored = data.messages.map(deserializeMessage);
          setMessages(restored);
          // Pre-set the sync signature so the restored chat isn't immediately
          // re-uploaded unchanged.
          lastSyncSigRef.current = conversationSignature(restored);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        restoringRef.current = false;
        setRestoring(false);
      });
  }, [session, closeDetail, setActiveChat, refreshChatList]);

  // Persist the conversation after each settled turn (signed-in only). Sends the
  // FULL conversation; the server upserts by message id, so it's idempotent and
  // needs no seq/dedupe bookkeeping. Serialized via a promise chain so the
  // session row is created exactly once.
  useEffect(() => {
    if (isLoading || restoringRef.current) return;
    const token = session?.access_token;
    const userId = session?.user?.id;
    if (!token || !userId) return;

    const settled = persistableMessages(messages);
    if (settled.length === 0) return;
    const sig = conversationSignature(settled);
    if (sig === lastSyncSigRef.current) return;
    lastSyncSigRef.current = sig;

    const payload = {
      sessionId: activeChatRef.current,
      title: chatTitleFrom(settled),
      messages: settled.map(serializeMessage),
    };
    persistChainRef.current = persistChainRef.current
      .then(async () => {
        const res = await fetch("/api/chats", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { sessionId: string | null };
        if (data.sessionId) {
          setActiveChat(data.sessionId);
          try {
            window.localStorage.setItem(activeChatKey(userId), data.sessionId);
          } catch {
            /* private mode — fine, restore just won't work next load */
          }
          // A new session (or a title bump) should appear/reorder in the sidebar.
          void refreshChatList();
        }
      })
      .catch((e) => console.error("[chat persist] sync failed:", e));
  }, [isLoading, messages, session, setActiveChat, refreshChatList]);

  const newConversation = useCallback(() => {
    setMessages([]);
    setError(null);
    // Drop the active-chat pointer so the next turn starts a fresh session.
    const userId = session?.user?.id;
    if (userId) {
      try {
        window.localStorage.removeItem(activeChatKey(userId));
      } catch {
        /* ignore */
      }
    }
    setActiveChat(null);
    lastSyncSigRef.current = "";
    viewedProducts.current = [];
    detailCache.current.clear();
    // Reset checkout (the bag itself persists — it's not part of the chat).
    setCheckoutOpen(false);
    setCheckoutStarted(false);
    setDraftOrder(emptyDraft());
    setOrderResult(null);
    setOrderError(null);
    setDeliveryFee(null);
    setDeliveryResolved(null);
    setPrefillSummary(null);
    orderedRef.current = false;
    pendingReceipt.current = null;
    closeDetail();
  }, [closeDetail, session, setActiveChat]);

  // Permanently delete a saved conversation from the sidebar. The row is removed
  // optimistically (the list is enrichment — a stale row is worse than a brief
  // flicker) and restored by a refetch if the server refuses.
  //
  // Deleting the chat currently in view also clears the transcript via
  // newConversation(), which drops the active-chat pointer and resets the sync
  // signature — without that, the next persist would re-create the session we
  // just deleted.
  const deleteChat = useCallback(
    async (sessionId: string) => {
      const token = session?.access_token;
      if (!token) return;
      // Don't delete the open chat mid-stream — the in-flight turn would sync it
      // straight back. (The sidebar hides the control in this state too.)
      if (isLoading && sessionId === activeChatRef.current) return;

      setChatSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (sessionId === activeChatRef.current) newConversation();

      try {
        const res = await fetch(`/api/chats/${sessionId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) void refreshChatList(); // server refused → put the row back
      } catch {
        void refreshChatList();
      }
    },
    [isLoading, session, refreshChatList, newConversation],
  );

  const handleNewConversation = useCallback(() => {
    newConversation();
    if (!window.matchMedia("(min-width: 1024px)").matches) {
      setSidebarOpen(false);
    }
  }, [newConversation]);

  // Sidebar quick-action → send a real concierge prompt, closing the drawer on
  // mobile so the reply is visible.
  const handleSidebarPrompt = useCallback(
    (text: string) => {
      sendMessage(text);
      if (!window.matchMedia("(min-width: 1024px)").matches) {
        setSidebarOpen(false);
      }
    },
    [sendMessage],
  );

  const panelOpen = selectedId !== null;
  // The adaptive mode drives the header chip AND a token-level scene change
  // (data-mode → .kap-user-bubble warmth in globals.css).
  const mode = detectMode(messages);
  // Kill switch — admins keep a working composer so they can verify the pause.
  const appPaused = !appStatus.enabled && !isAdmin;

  return (
    <div
      data-mode={mode}
      className="flex h-[100dvh] w-full overflow-hidden bg-kapruka-bg"
    >
      <AnimatePresence initial={false}>
        {sidebarOpen && (
          <motion.button
            key="sidebar-backdrop"
            type="button"
            aria-label="Hide sidebar"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 z-40 bg-ink/35 lg:hidden"
          />
        )}
        {sidebarOpen && (
          <Sidebar
            key="sidebar"
            onNewConversation={handleNewConversation}
            onCollapse={() => setSidebarOpen(false)}
            onPrompt={handleSidebarPrompt}
            sessions={chatSessions}
            activeChatId={activeChatId}
            onOpenChat={openChat}
            onDeleteChat={deleteChat}
            busy={isLoading}
            onShowAbout={() => setIntroOpen(true)}
          />
        )}
      </AnimatePresence>

      {/* Collapsed desktop rail — the slim icon rail shown when the full sidebar
          is hidden (lg+ only; mobile uses the header brand button instead). */}
      {!sidebarOpen && (
        <CollapsedRail
          onExpand={() => setSidebarOpen(true)}
          onNewConversation={handleNewConversation}
          onPrompt={handleSidebarPrompt}
          onShowAbout={() => setIntroOpen(true)}
        />
      )}

      <main className="relative flex min-w-0 flex-1 flex-col">
        <ChatHeader
          cartCount={cartCount(cart)}
          onOpenCart={() => setCartOpen(true)}
          onOpenSidebar={() => setSidebarOpen(true)}
          mode={mode}
          elevated={chatScrolled}
        />
        {restoring && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-kapruka-bg/55 backdrop-blur-[2px]">
            <div className="flex items-center gap-2.5 rounded-full border border-kapruka-line bg-kapruka-card px-4 py-2 shadow-soft">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-kapruka-line border-t-kapruka-purple" />
              <span className="text-caption text-muted-text">Restoring your conversation…</span>
            </div>
          </div>
        )}
        <MessageList
          messages={messages}
          isLoading={isLoading || restoring}
          error={error}
          onSuggestion={sendMessage}
          onSelectProduct={openDetail}
          onAddToCart={handleAddToCart}
          selectedProductId={selectedId}
          checkoutProfile={checkoutProfile}
          onChooseRecipient={handleChooseRecipient}
          checkout={{
            draft: draftOrder,
            productId: cart[0]?.variantId,
            deliveryAvailable: Boolean(deliveryResolved?.available),
            submitting: orderSubmitting,
            placed: orderResult !== null,
            onDeliveryResolved: handleDeliveryResolved,
            onPlaceOrder: placeOrderFromChat,
          }}
          onEditPayLink={handleEditPayLink}
          onScrolledChange={setChatScrolled}
        />
        {/* Paused notice — shown while the admin kill switch is off. */}
        {appPaused && (
          <div className="border-t border-kapruka-line bg-kapruka-purple-soft/70 px-4 py-2.5">
            <p className="mx-auto w-full max-w-conversation text-center text-caption font-medium text-kapruka-purple">
              {appStatus.message ||
                "We've paused the concierge for a moment — please check back soon."}
            </p>
          </div>
        )}
        <MessageInput
          onSend={sendMessage}
          isLoading={isLoading}
          showSuggestions={messages.length === 0 && !isLoading && !restoring}
          disabled={appPaused}
        />
      </main>

      <AnimatePresence>
        {panelOpen && (
          <ProductDetailPanel
            key={selectedId}
            preview={preview}
            product={detail}
            loading={detailLoading}
            error={detailError}
            onClose={closeDetail}
            onAddToCart={handleAddToCart}
          />
        )}
      </AnimatePresence>

      <CartDrawer
        open={cartOpen}
        cart={cart}
        onClose={() => setCartOpen(false)}
        onSetQty={handleSetQty}
        onRemove={handleRemove}
        onCheckout={handleCheckout}
      />

      <CheckoutPanel
        open={checkoutOpen}
        draft={draftOrder}
        cart={cart}
        subtotal={cartSubtotal(cart)}
        currency={cart[0]?.unitPrice.currency ?? "LKR"}
        deliveryFee={deliveryFee}
        prefillSummary={prefillSummary}
        canUseSavedInfo={hasSavedInfo}
        onUseSavedInfo={handleUseSavedInfo}
        submitting={orderSubmitting}
        result={orderResult}
        orderError={orderError}
        onClose={() => setCheckoutOpen(false)}
        onField={handleOrderField}
        onIcing={handleOrderIcing}
        onDeliveryResolved={handleDeliveryResolved}
        onSubmit={submitOrder}
        onEditOrder={() => setOrderResult(null)}
      />

      {/* One-time, dismissible "sign in to be remembered" nudge (anonymous only) */}
      <IntroNotice
        open={introOpen}
        onClose={() => {
          markIntroSeen();
          setIntroOpen(false);
        }}
      />
      <SignInNudge hold={introOpen} />
    </div>
  );
}
