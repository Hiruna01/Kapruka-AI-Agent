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
import { getClientSessionId, parseRecallDirectives } from "@/lib/memory";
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
  emptyDraft,
  parseOrderDirectives,
  setDraftField,
  setDraftIcing,
  syncDraftCart,
  type CustomerProfile,
  type DraftOrder,
  type OrderError,
  type OrderField,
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

export default function ChatContainer({ customerProfile }: ChatContainerProps = {}) {
  // Auth session — its access token lets /api/chat fetch this user's memory.
  const { session } = useAuth();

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
  const [deliveryFee, setDeliveryFee] = useState<number | null>(null);
  const [orderSubmitting, setOrderSubmitting] = useState(false);
  const [orderResult, setOrderResult] = useState<KaprukaOrderResult | null>(null);
  const [orderError, setOrderError] = useState<OrderError | null>(null);
  const [prefilledFromProfile, setPrefilledFromProfile] = useState(false);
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

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isLoading) return;

      setError(null);

      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        content: trimmed,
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
      const ledger = buildProductLedger(messages, viewedProducts.current);
      let phaseContext: string | null;
      if (pendingReceipt.current) {
        phaseContext = pendingReceipt.current;
        pendingReceipt.current = null;
      } else if (checkoutOpen && !orderedRef.current) {
        const sub = cartSubtotalPrice(cart);
        phaseContext = buildDraftContext(
          draftOrder,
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

        // Agent → draft: fill checkout fields the user gave in chat.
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
        // surface, and commit any memory-recall chips (they persist).
        raw = recallParse.cleanedText;
        patch({ activities: [], streaming: false, recalls: recallParse.recalls });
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
    [isLoading, messages, cart, checkoutOpen, draftOrder, session],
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

  // Open checkout: sync the draft's items from the cart, optionally seed the
  // SENDER (never the recipient) from a saved profile, and reset order state.
  const handleCheckout = useCallback(() => {
    setCartOpen(false);
    orderedRef.current = false;
    pendingReceipt.current = null;
    setOrderResult(null);
    setOrderError(null);
    setDeliveryFee(null);
    setDraftOrder((prev) => {
      let next = syncDraftCart(prev, cart);
      if (customerProfile?.name && !next.sender.name) {
        next = setDraftField(next, "sender.name", customerProfile.name);
        setPrefilledFromProfile(true);
      }
      return next;
    });
    setCheckoutOpen(true);
  }, [cart, customerProfile]);

  // Keep the draft's items in sync if the cart changes while checkout is open.
  useEffect(() => {
    if (!checkoutOpen) return;
    setDraftOrder((prev) => syncDraftCart(prev, cart));
  }, [cart, checkoutOpen]);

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
    if (r?.date) setDraftOrder((prev) => setDraftField(prev, "delivery.date", r.date));
  }, []);

  // Explicit confirmation gate — never auto-fired. Places the (test-mode) order.
  const handleCreateOrder = useCallback(async () => {
    setOrderSubmitting(true);
    setOrderError(null);
    try {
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
      const res = await fetch("/api/order", {
        method: "POST",
        headers,
        body: JSON.stringify({ payload: buildOrderPayload(draftOrder), items: historyItems }),
      });
      const data = (await res.json()) as {
        result: KaprukaOrderResult | null;
        error: OrderError | null;
      };
      if (data.result) {
        setOrderResult(data.result);
        orderedRef.current = true;
        pendingReceipt.current = buildReceiptContext(data.result);
      } else {
        setOrderError(data.error ?? { code: null, message: "Couldn't create the order." });
      }
    } catch {
      setOrderError({ code: null, message: "Couldn't reach the order service. Please try again." });
    } finally {
      setOrderSubmitting(false);
    }
  }, [draftOrder, cart, session]);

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
    setDraftOrder(emptyDraft());
    setOrderResult(null);
    setOrderError(null);
    setDeliveryFee(null);
    setPrefilledFromProfile(false);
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
        prefilledFromProfile={prefilledFromProfile}
        submitting={orderSubmitting}
        result={orderResult}
        orderError={orderError}
        onClose={() => setCheckoutOpen(false)}
        onField={handleOrderField}
        onIcing={handleOrderIcing}
        onDeliveryResolved={handleDeliveryResolved}
        onSubmit={handleCreateOrder}
        onEditOrder={() => setOrderResult(null)}
      />

      {/* One-time, dismissible "sign in to be remembered" nudge (anonymous only) */}
      <SignInNudge />
    </div>
  );
}
