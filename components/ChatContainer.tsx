"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import Sidebar from "@/components/Sidebar";
import ChatHeader from "@/components/ChatHeader";
import MessageList from "@/components/MessageList";
import MessageInput from "@/components/MessageInput";
import ProductDetailPanel from "@/components/ProductDetailPanel";
import CartDrawer from "@/components/CartDrawer";
import CheckoutPanel from "@/components/CheckoutPanel";
import SignInNudge from "@/components/auth/SignInNudge";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  getClientSessionId,
  parseChooserDirective,
  parseRecallDirectives,
} from "@/lib/memory";
import { detectMode } from "@/lib/mode";
import {
  buildProductLedger,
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
  const { session, displayName } = useAuth();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Left rail visibility — hidden by default on mobile, open by default on
  // desktop. On mobile it behaves as an overlay drawer.
  const [sidebarOpen, setSidebarOpen] = useState(false);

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
  // the "Who's this for?" chips and one-tap prefill have data. Re-fetched when
  // auth changes; the shopper's display name is folded into `customer.name`.
  useEffect(() => {
    let cancelled = false;
    const headers: Record<string, string> = {
      "x-kapruka-session": getClientSessionId(),
    };
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    fetch("/api/memory", { headers })
      .then((r) => (r.ok ? (r.json() as Promise<CheckoutProfile>) : null))
      .then((data) => {
        if (cancelled || !data) return;
        const customer =
          data.customer || displayName
            ? { ...(data.customer ?? {}), name: data.customer?.name || displayName || undefined }
            : null;
        setCheckoutProfile({ customer, recipients: data.recipients ?? [] });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [session, displayName]);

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

        // Any agent checkout directive means checkout is underway — turn on the
        // cart-sync (so the draft carries the bag) even when the user got here by
        // TYPING "for me" instead of clicking a chip.
        if (forParse.target || calendarParse.showCalendar) {
          setCheckoutStarted(true);
        }

        // [[checkout_for:self|name]] — the customer told the agent who it's for in
        // chat. Prefill the draft from the saved profile (REAL name + phone +
        // address + city), exactly like the chooser chip, so the agent needn't ask
        // for or guess the phone/name. Runs BEFORE order_set so a same-turn
        // order_set (e.g. the date) layers on top of the prefill.
        if (forParse.target) {
          const synced = syncDraftCart(draftOrder, cart);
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

        // The agent signals an explicit "add to bag" via [[add_to_cart:ID]]
        // markers (it can't mutate the cart directly). Resolve each id against
        // products we already hold — this turn's results, the detail cache,
        // clicked products, prior carousels — commit the add.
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
            setCart((prev) => lines.reduce((acc, l) => addLine(acc, l), prev));
            // Verbal adds have no card feedback — open the bag to confirm.
            setCartOpen(true);
          }
        }

        // Replace raw with the fully cleaned text, drop the live activity
        // surface, and commit memory-recall chips, the "Who's this for?" chooser
        // flag, and the final-stage delivery-calendar flag.
        raw = placeParse.cleanedText;
        patch({
          activities: [],
          streaming: false,
          recalls: recallParse.recalls,
          showRecipientChooser: chooserParse.showChooser,
          showDeliveryCalendar: calendarParse.showCalendar,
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
              case "tool_use":
                toolUses.push(event.toolUse);
                // Resolve the previous step as the next one begins.
                for (const a of activities) {
                  if (a.status === "active") a.status = "done";
                }
                activities.push({
                  id: event.toolUse.id,
                  label: event.label,
                  status: "active",
                });
                patch();
                break;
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
                // A non-tool thinking step (the gated reflection check). Upsert by
                // id; when it goes active, settle any prior active step first.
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
              case "error":
                streamErrored = true;
                setError("Couldn't reach the concierge. Please try again.");
                break readLoop;
              case "done":
                break readLoop;
            }
          }
        }
      } catch (err) {
        console.error(err);
        streamErrored = true;
        setError("Couldn't reach the concierge. Please try again.");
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

  const newConversation = useCallback(() => {
    setMessages([]);
    setError(null);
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
  }, [closeDetail]);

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

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-kapruka-bg">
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
          />
        )}
      </AnimatePresence>

      <main className="relative flex min-w-0 flex-1 flex-col">
        <ChatHeader
          cartCount={cartCount(cart)}
          onOpenCart={() => setCartOpen(true)}
          sidebarHidden={!sidebarOpen}
          onOpenSidebar={() => setSidebarOpen(true)}
          mode={detectMode(messages)}
        />
        <MessageList
          messages={messages}
          isLoading={isLoading}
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
        />
        <MessageInput onSend={sendMessage} isLoading={isLoading} />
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
      <SignInNudge />
    </div>
  );
}
