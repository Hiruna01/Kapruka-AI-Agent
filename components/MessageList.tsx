"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import type {
  ChatMessage,
  KaprukaProduct,
  KaprukaProductDetail,
  ToolResult,
  ToolUse,
} from "@/lib/types";
import {
  productsFromResult,
  productDetailFromResult,
  detailFromProduct,
  hasHideProductsMarker,
  parseShowProductsDirective,
} from "@/lib/products";
import { trackingFromResult, type TrackingView } from "@/lib/tracking";
import type { CartLineInput } from "@/lib/cart";
import Markdown from "@/components/Markdown";
import BrandMark from "@/components/BrandMark";
import SectionRule from "@/components/ui/SectionRule";
import ProductCarousel from "@/components/ProductCarousel";
import ProductDetailCard from "@/components/ProductDetailCard";
import DeliveryTrackingCard from "@/components/DeliveryTrackingCard";
import PayLinkCallout from "@/components/PayLinkCallout";
import ChatPayLinkCard from "@/components/ChatPayLinkCard";
import AgentActivity from "@/components/AgentActivity";
import MemoryRecall from "@/components/MemoryRecall";
import RecipientChooser from "@/components/RecipientChooser";
import FinalizeCheckout, { type ChatCheckoutState } from "@/components/FinalizeCheckout";
import { useAuth } from "@/components/auth/AuthProvider";
import type { CheckoutProfile, RecipientChoice } from "@/lib/order";

// Hidden client directives ([[add_to_cart:ID]], [[order_set:FIELD=VALUE]]) are
// stripped authoritatively when the turn finishes; while text is still
// streaming, scrub any complete OR half-typed marker so it never flashes.
const DIRECTIVE_DISPLAY = /\[\[[^\]]*\]\]|\[\[[^\]]*$/g;
function stripDirectives(text: string): string {
  return text.replace(DIRECTIVE_DISPLAY, "");
}

/**
 * ChatGPT-style typing effect with token buffering. The model streams text in
 * uneven bursts (and the prompt cache lands the first chunk all at once), so
 * rendering raw deltas looks jittery. Instead we treat the growing `target` as a
 * buffer and walk a reveal cursor toward it on a single requestAnimationFrame
 * loop, at a steady, time-based pace with a gentle ease-out catch-up — so it
 * reads as smooth typing regardless of how the bytes actually arrive.
 *
 * One loop per message instance (state/refs are per-component, so messages never
 * interfere). The loop reads the latest buffer from a ref, so new deltas don't
 * restart it. When the stream finishes, the remaining buffer is flushed at once.
 */
function useTypewriter(target: string, streaming: boolean): string {
  // The buffer: always the latest full text. Read inside rAF without it being
  // an effect dependency, so incoming deltas don't tear down the loop.
  const bufferRef = useRef(target);
  bufferRef.current = target;

  const [revealed, setRevealed] = useState(streaming ? "" : target);
  const countRef = useRef(streaming ? 0 : target.length);

  useEffect(() => {
    if (!streaming) {
      // Stream finished — flush whatever's left and mark complete.
      countRef.current = bufferRef.current.length;
      setRevealed(bufferRef.current);
      return;
    }

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const buffer = bufferRef.current;
      const remaining = buffer.length - countRef.current;
      if (remaining > 0) {
        // chars/ms: a calm steady floor (~70/sec) plus a small slice of the
        // backlog, so a big burst catches up smoothly without ever snapping.
        const charsPerMs = 0.07 + remaining * 0.0016;
        const advance = Math.min(remaining, Math.max(1, Math.round(charsPerMs * dt)));
        countRef.current += advance;
        setRevealed(buffer.slice(0, countRef.current));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame); // clean up on unmount / stream end
  }, [streaming]);

  return revealed;
}

/** One render block beneath an assistant turn: a browse shelf, a focus card, or
 *  a delivery-tracking timeline. */
type ProductBlock =
  | { kind: "carousel"; products: KaprukaProduct[] }
  | { kind: "detail"; detail: KaprukaProductDetail }
  | { kind: "tracking"; tracking: TrackingView };

const easeOut = [0.22, 1, 0.36, 1] as const;

interface MessageListProps {
  messages: ChatMessage[];
  isLoading: boolean;
  error: string | null;
  onSuggestion: (text: string) => void;
  onSelectProduct: (product: KaprukaProduct) => void;
  /** Add-to-bag from a card or the detail card — commits to ChatContainer cart. */
  onAddToCart: (line: CartLineInput) => void;
  /** Product currently open in the detail panel — highlighted in the shelf. */
  selectedProductId?: string | null;
  /** Magic Checkout: the saved profile feeding the "Who's this for?" chips. */
  checkoutProfile?: CheckoutProfile | null;
  /** Magic Checkout: a quick-action pick from the recipient chooser. */
  onChooseRecipient?: (choice: RecipientChoice) => void;
  /** Magic Checkout (agent path): live state for the final-stage calendar card. */
  checkout?: ChatCheckoutState;
  /** "Edit order" on the in-chat pay-link card — reopens the editable panel. */
  onEditPayLink?: () => void;
  /** Reports whether the transcript is scrolled under the header — drives the
   *  header's rest-flush / scrolled-elevated treatment. */
  onScrolledChange?: (scrolled: boolean) => void;
}

/**
 * Scrollable conversation area. Centered empty/hero state when there are no
 * messages, otherwise the message stream plus a typing indicator and inline
 * error banner.
 */
export default function MessageList({
  messages,
  isLoading,
  error,
  onSuggestion,
  onSelectProduct,
  onAddToCart,
  selectedProductId,
  checkoutProfile,
  onChooseRecipient,
  checkout,
  onEditPayLink,
  onScrolledChange,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasMessages = messages.length > 0;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isLoading, error]);

  // Header elevation — report scrolled-under-header state (cheap boolean, only
  // fired on change). Also re-checked when the transcript resets to empty.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !onScrolledChange) return;
    let last: boolean | null = null;
    const check = () => {
      const scrolled = el.scrollTop > 4;
      if (scrolled !== last) {
        last = scrolled;
        onScrolledChange(scrolled);
      }
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    return () => el.removeEventListener("scroll", check);
  }, [onScrolledChange, hasMessages]);

  return (
    <div ref={scrollRef} className="scroll-soft flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-conversation flex-col px-3 sm:px-6">
        {!hasMessages && !isLoading ? (
          <EmptyState onSuggestion={onSuggestion} />
        ) : (
          <div className="flex flex-col gap-6 py-5 pb-8 sm:gap-8 sm:py-8">
            <AnimatePresence initial={false}>
              {messages
                .filter((m) => !(m.role === "user" && m.hidden))
                .map((m) => (
                <MessageRow
                  key={m.id}
                  message={m}
                  onSelectProduct={onSelectProduct}
                  onAddToCart={onAddToCart}
                  selectedProductId={selectedProductId}
                  checkoutProfile={checkoutProfile}
                  onChooseRecipient={onChooseRecipient}
                  checkout={checkout}
                  onEditPayLink={onEditPayLink}
                />
              ))}
            </AnimatePresence>

            {error && <ErrorBanner message={error} />}

            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </div>
  );
}

function MessageRow({
  message,
  onSelectProduct,
  onAddToCart,
  selectedProductId,
  checkoutProfile,
  onChooseRecipient,
  checkout,
  onEditPayLink,
}: {
  message: ChatMessage;
  onSelectProduct: (product: KaprukaProduct) => void;
  onAddToCart: (line: CartLineInput) => void;
  selectedProductId?: string | null;
  checkoutProfile?: CheckoutProfile | null;
  onChooseRecipient?: (choice: RecipientChoice) => void;
  checkout?: ChatCheckoutState;
  onEditPayLink?: () => void;
}) {
  const { isAdmin } = useAuth();
  const isUser = message.role === "user";
  const streaming = Boolean(message.streaming);
  const activities = message.activities ?? [];
  // While streaming, scrub half-typed directive markers so they never flash; a
  // finished turn already carries cleaned text from ChatContainer.
  const displayText = streaming ? stripDirectives(message.content) : message.content;
  const hasText = displayText.trim().length > 0;
  // Thinking: request sent, nothing back yet — no prose, no activity.
  const showThinking = streaming && !hasText && activities.length === 0;
  // Suppress this turn's product cards when the agent flagged the results as
  // irrelevant. The flag is set at finalize; during streaming the (raw) content
  // still carries the [[hide_products]] marker, so detect it live too — the cards
  // vanish as soon as the marker streams in, never contradicting the reply.
  const hideProducts =
    !isUser &&
    (Boolean(message.hideProducts) || hasHideProductsMarker(message.content));

  // Agent-curated carousel: render only the whitelisted ids from [[show_products:…]].
  // The flag is set at finalize; while streaming, detect the (complete) marker
  // live from the raw content so the junk cards drop as soon as it arrives — the
  // parser only matches a closed marker, so a half-typed one never hides cards
  // that are about to be listed. Hidden turns show nothing, so skip the work.
  const shownIds =
    !isUser && !hideProducts
      ? message.shownProductIds && message.shownProductIds.length > 0
        ? message.shownProductIds
        : parseShowProductsDirective(message.content).ids
      : null;
  const showSet = shownIds && shownIds.length > 0 ? new Set(shownIds) : null;

  // Split the assistant's prose around the carousel: the INTRO (streamed before
  // it searched) renders ABOVE the products, the RECOMMENDATION (streamed after
  // the results) BELOW them. `introLength` indexes the raw content; clamp to the
  // (directive-stripped) display text. No split point → all text is the intro.
  // When products are hidden there's no carousel, so don't split — all text reads
  // as one block.
  const splitAt =
    !isUser && !hideProducts && typeof message.introLength === "number"
      ? Math.min(message.introLength, displayText.length)
      : null;
  const introText = splitAt !== null ? displayText.slice(0, splitAt) : displayText;
  const bodyText = splitAt !== null ? displayText.slice(splitAt) : "";
  const hasIntro = introText.trim().length > 0;
  const hasBody = bodyText.trim().length > 0;
  // The intro types until the carousel lands, then freezes; the body types after.
  const introStreaming = streaming && splitAt === null;
  const hasToolData =
    (message.toolUses?.length ?? 0) > 0 || (message.toolResults?.length ?? 0) > 0;
  // The raw Tool I/O debug panel is an admin-only affordance — hidden for
  // regular and anonymous shoppers (app_metadata.role==="admin", see useAuth).
  const showToolData = hasToolData && isAdmin;
  const hasTail = !isUser && (Boolean(message.payLink) || showToolData);

  // Turn each tool result into a render block. A `get_product` result — or a
  // search that returned exactly one product — becomes a single focus card;
  // any multi-result search becomes a browse carousel.
  const blocks: ProductBlock[] = [];
  for (const result of message.toolResults ?? []) {
    const tracking = trackingFromResult(result);
    if (tracking) {
      blocks.push({ kind: "tracking", tracking });
      continue;
    }
    const detail = productDetailFromResult(result);
    if (detail) {
      if (showSet && !showSet.has(detail.id)) continue;
      blocks.push({ kind: "detail", detail });
      continue;
    }
    let group = productsFromResult(result);
    if (!group) continue;
    // Drop the cards the agent curated out; keep the survivors in search order.
    if (showSet) group = group.filter((p) => showSet.has(p.id));
    if (group.length === 0) continue;
    blocks.push(
      group.length === 1
        ? { kind: "detail", detail: detailFromProduct(group[0]) }
        : { kind: "carousel", products: group },
    );
  }

  // Drop product cards (carousel/detail) when the agent flagged the results as a
  // mismatch — but keep any tracking timeline, which isn't a product result.
  const visibleBlocks = hideProducts
    ? blocks.filter((b) => b.kind === "tracking")
    : blocks;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: easeOut }}
      className="flex flex-col gap-3"
    >
      {/* Avatar + intro (and the user's bubble). */}
      <div className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}>
        {!isUser && <Avatar />}

        <div
          className={`flex max-w-[88%] flex-col gap-2 sm:max-w-[78%] ${
            isUser ? "items-end" : "items-start"
          }`}
        >
          {isUser
            ? hasText && (
                // User voice — a strong, high-contrast brand-purple anchor on
                // the right. Solid fill: speech never shares a button treatment.
                // .kap-user-bubble warms one step while in gifting mode.
                <div className="kap-user-bubble rounded-3xl rounded-br-lg px-4 py-2.5 text-body text-on-purple shadow-soft">
                  <p className="whitespace-pre-wrap leading-relaxed">
                    {displayText}
                  </p>
                </div>
              )
            : hasIntro && (
                // Assistant INTRO — the one-line lead-in, bubble-less, above the
                // carousel. Types until the products land, then freezes.
                <AssistantText text={introText} streaming={introStreaming} />
              )}

          {/* Visible memory — persistent chips for the remembered facts the
              agent used this turn. Sit DIRECTLY under the intro (above the
              carousel), so the recall moment reads before the products. */}
          {!isUser && (message.recalls?.length ?? 0) > 0 && (
            <MemoryRecall items={message.recalls!} />
          )}

          {/* Magic Checkout — the "Who's this for?" quick-action chips, when the
              agent opened checkout. One tap prefills the panel. */}
          {!isUser && message.showRecipientChooser && onChooseRecipient && (
            <RecipientChooser
              profile={checkoutProfile ?? null}
              onChoose={onChooseRecipient}
            />
          )}

          {/* Magic Checkout (agent path) — the final-stage delivery calendar +
              "Place Order" button. The date is checked here before the pay link. */}
          {!isUser && message.showDeliveryCalendar && checkout && (
            <FinalizeCheckout checkout={checkout} />
          )}

          {/* In-chat pay-link card — rendered in the assistant column (not the
              full-width tail) so it matches the calendar card's width on mobile. */}
          {!isUser && message.payLinkOrder && (
            <ChatPayLinkCard data={message.payLinkOrder} onEditOrder={onEditPayLink} />
          )}

          {/* Thinking — a brief warm indicator before the first token / tool. */}
          {showThinking && <ThinkingDots />}

          {/* Tool activity — the live "visible thinking" surface (search →
              check delivery → compose), shown only while the turn streams. */}
          {!isUser && streaming && activities.length > 0 && (
            <AgentActivity items={activities} />
          )}
        </div>
      </div>

      {/* Product blocks — BETWEEN the intro and the recommendation. Full column,
          indented under the avatar; each fades up as it lands. */}
      {visibleBlocks.map((block, i) => (
        <motion.div
          key={i}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: easeOut }}
          className="sm:pl-11"
        >
          {block.kind === "carousel" ? (
            <>
              {/* Shelf header — the hairline rule ends in a short gold tick:
                  the thread touching the commerce moment. */}
              <div className="mb-1.5 flex items-center gap-3 sm:mb-2.5">
                <h3 className="shrink-0 font-display text-body-lg font-semibold text-ink sm:text-subheading">
                  Handpicked for you
                </h3>
                <span aria-hidden className="relative h-px min-w-8 flex-1 bg-kapruka-line">
                  <span className="absolute right-0 top-1/2 h-[2px] w-6 -translate-y-1/2 rounded-full bg-kapruka-gold" />
                </span>
                <span className="shrink-0 text-caption text-ink-faint">
                  {block.products.length}{" "}
                  {block.products.length === 1 ? "result" : "results"}
                </span>
              </div>
              <ProductCarousel
                products={block.products}
                selectedId={selectedProductId}
                onAddToCart={onAddToCart}
                onSelect={(id) => {
                  const product = block.products.find((p) => p.id === id);
                  if (product) onSelectProduct(product);
                }}
              />
            </>
          ) : block.kind === "tracking" ? (
            <DeliveryTrackingCard data={block.tracking} />
          ) : (
            <ProductDetailCard detail={block.detail} onAddToCart={onAddToCart} />
          )}
        </motion.div>
      ))}

      {/* Assistant RECOMMENDATION — the prose after the results, below the
          carousel. Aligned under the intro (no second avatar); types in place. */}
      {!isUser && hasBody && (
        <div className="sm:pl-11">
          <AssistantText text={bodyText} streaming={streaming} />
        </div>
      )}

      {/* Pay link + tool I/O — the tail of the turn. */}
      {hasTail && (
        <div className="flex flex-col gap-2 sm:pl-11">
          {message.payLink && <PayLinkCallout url={message.payLink} />}
          {showToolData && (
            <ToolData
              toolUses={message.toolUses ?? []}
              results={message.toolResults ?? []}
            />
          )}
        </div>
      )}
    </motion.div>
  );
}

/**
 * One assistant prose block (intro or recommendation), set DIRECTLY on the
 * canvas — no bubble. Only the customer's voice gets a bubble; the concierge's
 * prose is the room itself, which lets product cards read as furniture rather
 * than attachments. Owns its own ChatGPT-style typewriter so the intro and the
 * recommendation can type independently — the intro freezes when the carousel
 * lands, the body then types in below it.
 */
function AssistantText({ text, streaming }: { text: string; streaming: boolean }) {
  const typed = useTypewriter(text, streaming);
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: easeOut }}
      className="w-fit max-w-full py-0.5 text-body leading-relaxed text-ink sm:text-body-lg"
    >
      <Markdown>{typed}</Markdown>
    </motion.div>
  );
}

function Avatar() {
  // The Kapruka brand mark (gold glyph on an indigo orb) stands in for the
  // assistant's identity — a round avatar beside each reply.
  return <BrandMark className="mt-0.5 h-7 w-7 shrink-0 rounded-full shadow-soft sm:h-8 sm:w-8" />;
}

/**
 * Collapsible debug panel — pairs each tool call's INPUT (the args the agent
 * passed) with its OUTPUT (the result payload), matched by tool-use id. Tucked
 * away behind a summary; for eyeballing during development.
 */
function ToolData({
  toolUses,
  results,
}: {
  toolUses: ToolUse[];
  results: ToolResult[];
}) {
  const resultByUse = new Map(results.map((r) => [r.toolUseId, r]));
  const usedIds = new Set(toolUses.map((u) => u.id));
  const orphans = results.filter((r) => !usedIds.has(r.toolUseId));
  const count = toolUses.length + orphans.length;

  return (
    <details className="w-full rounded-2xl border border-kapruka-line bg-kapruka-card-muted px-3 py-2">
      <summary className="cursor-pointer select-none text-caption font-medium text-muted-text">
        Tool I/O · {count}
      </summary>
      <div className="mt-2 space-y-2">
        {toolUses.map((use) => {
          const res = resultByUse.get(use.id);
          return (
            <ToolBlock
              key={use.id}
              name={use.name}
              input={use.input}
              output={res?.data}
              hasOutput={Boolean(res)}
              isError={res?.isError}
            />
          );
        })}
        {orphans.map((r) => (
          <ToolBlock
            key={r.toolUseId}
            name={r.toolName || "tool"}
            output={r.data}
            hasOutput
            isError={r.isError}
          />
        ))}
      </div>
    </details>
  );
}

/** One tool call rendered as a name header with Input / Output sections. */
function ToolBlock({
  name,
  input,
  output,
  hasOutput,
  isError,
}: {
  name: string;
  input?: unknown;
  output?: unknown;
  hasOutput?: boolean;
  isError?: boolean;
}) {
  return (
    <div className="rounded-xl border border-kapruka-line bg-kapruka-bg p-2.5">
      <div className="flex items-center gap-2">
        <span className="font-mono text-micro font-semibold text-kapruka-purple">
          {name}
        </span>
        {isError && (
          <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-overline uppercase text-red-600">
            error
          </span>
        )}
      </div>
      {input !== undefined && <IOSection label="Input" value={input} />}
      {hasOutput && <IOSection label="Output" value={output} />}
    </div>
  );
}

function IOSection({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="mt-1.5">
      <div className="text-overline uppercase text-ink-faint">
        {label}
      </div>
      <pre className="scroll-soft mt-0.5 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-kapruka-card p-2 font-mono text-micro leading-relaxed text-muted-text">
        {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

/** The "thinking" bubble — shown inside the assistant column (avatar already
 *  rendered) before the first token or tool call arrives. Matches the active
 *  AgentActivity line: a softly pulsing gold dot + a warm label. */
function ThinkingDots() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="kap-card flex w-fit items-center gap-2.5 rounded-3xl rounded-bl-lg px-4 py-3"
    >
      <motion.span
        className="h-2.5 w-2.5 shrink-0 rounded-full bg-kapruka-gold"
        animate={{ opacity: [0.4, 1, 0.4], scale: [0.85, 1, 0.85] }}
        transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
        aria-hidden="true"
      />
      <span className="text-caption leading-snug text-ink">Thinking…</span>
    </motion.div>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      role="alert"
      className="self-center rounded-2xl border border-red-200 bg-red-50 px-4 py-2 text-caption text-red-700"
    >
      {message}
    </motion.div>
  );
}

/** A merchandised entry point — an intent, an icon, and the prompt it fires.
 *  Category identity comes from the icon; every medallion is the same lavender
 *  (one brand hue, not a pastel rainbow). */
interface Suggestion {
  eyebrow: string;
  text: string;
  prompt: string;
  Icon: (props: { className?: string }) => JSX.Element;
}

/** Curated entry points. The last tile is memory-aware: a reorder shortcut for
 *  signed-in customers (drives the server's order-history recall), a gentle
 *  self-shopping nudge for everyone else. */
function buildSuggestions(signedIn: boolean): Suggestion[] {
  return [
    {
      eyebrow: "Gifting",
      text: "Find a gift for someone special",
      prompt: "Help me find a gift for someone special",
      Icon: GiftIcon,
    },
    {
      eyebrow: "Cakes",
      text: "A birthday cake under Rs 5,000",
      prompt: "Show me birthday cakes under Rs 5,000",
      Icon: CakeIcon,
    },
    {
      eyebrow: "Flowers",
      text: "Fresh flowers, delivered in Colombo",
      prompt: "Fresh flowers delivered in Colombo",
      Icon: FlowerIcon,
    },
    signedIn
      ? {
          eyebrow: "Welcome back",
          text: "Reorder from your history",
          prompt: "Show me my recent orders so I can reorder",
          Icon: HistoryIcon,
        }
      : {
          eyebrow: "Just for you",
          text: "Treat yourself today",
          prompt: "I want to treat myself — show me something nice",
          Icon: SparkleIcon,
        },
  ];
}

function timeOfDayFor(hour: number): "morning" | "afternoon" | "evening" {
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

/** The live Asia/Colombo time-of-day + weekday, refreshed each minute. Resolves
 *  on the client (after mount) so the greeting matches the customer's locale,
 *  not the server's — `null` until then keeps SSR and first paint identical. */
function useColomboNow(): { timeOfDay: string; weekday: string } | null {
  const [info, setInfo] = useState<{ timeOfDay: string; weekday: string } | null>(
    null,
  );
  useEffect(() => {
    const compute = () => {
      const now = new Date();
      const hour = Number(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Colombo",
          hour: "2-digit",
          hour12: false,
        }).format(now),
      );
      const weekday = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Colombo",
        weekday: "long",
      }).format(now);
      setInfo({ timeOfDay: timeOfDayFor(hour), weekday });
    };
    compute();
    const id = setInterval(compute, 60_000);
    return () => clearInterval(id);
  }, []);
  return info;
}

// Sri Lanka's languages + a universal "Welcome" — the greeting cycles through
// these to open warmly for everyone who lands here.
const GREETINGS = ["ආයුබොවන්", "Welcome", "नमस्ते", "வணக்கம்"];

/**
 * The hero greeting, cycling through cultural welcomes with a soft blur-and-rise
 * word effect. Each phrase carries the name (when known) so it reads as one
 * unit — no layout jump as scripts of different widths swap in. Honors reduced
 * motion (plain cross-fade).
 */
function CyclingGreeting({ name }: { name: string | null }) {
  const reduce = useReducedMotion();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const id = setInterval(
      () => setIndex((i) => (i + 1) % GREETINGS.length),
      2600,
    );
    return () => clearInterval(id);
  }, []);

  return (
    // Only the greeting WORD cycles + tilts; the name is a static sibling that
    // never re-animates (popLayout always keeps one word in flow, so the name
    // stays anchored to it). aria-live="off" so screen readers aren't pinged
    // every cycle.
    <span aria-live="off" className="relative inline-flex items-baseline justify-center">
      <span className="relative inline-block">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={index}
            initial={
              reduce
                ? { opacity: 0 }
                : { opacity: 0, rotateX: 55, y: 6, filter: "blur(6px)" }
            }
            animate={
              reduce
                ? { opacity: 1 }
                : { opacity: 1, rotateX: 0, y: 0, filter: "blur(0px)" }
            }
            exit={
              reduce
                ? { opacity: 0 }
                : { opacity: 0, rotateX: -55, y: -6, filter: "blur(6px)" }
            }
            transition={
              reduce ? { duration: 1 } : { duration: 1, ease: easeOut }
            }
            style={{ transformPerspective: 700, transformOrigin: "50% 50%" }}
            className="inline-block"
          >
            {GREETINGS[index]}
          </motion.span>
        </AnimatePresence>
      </span>
      <span>{name ? `, ${name}.` : "."}</span>
    </span>
  );
}

/**
 * The welcome screen — a centered, logo-led hero with a personal, present
 * greeting (name from auth + the Asia/Colombo clock). The merchandised entry
 * points (custom icons, no emoji; the last one is memory-aware) render as the
 * concierge menu on the gold thread on mobile — a vertical spine of quiet
 * node-rows, sized so the whole hero owns the viewport — and as the roomier
 * 2×2 horizontal cards from sm: up.
 */
function EmptyState({ onSuggestion }: { onSuggestion: (t: string) => void }) {
  const reduce = useReducedMotion();
  const { displayName } = useAuth();
  const now = useColomboNow();
  const firstName = displayName ? displayName.split(/\s+/)[0] : null;
  const suggestions = buildSuggestions(Boolean(displayName));
  const question = now
    ? `What can I help you find this ${now.timeOfDay}?`
    : "What can I help you find today?";

  return (
    <div className="flex flex-1 flex-col items-center justify-center py-6 text-center sm:py-14">
      {/* Brand crest — the logo on a quiet breathe (the hero's ONE ambient
          motion), ringed by a hairline of gold. No halo, no sparkles: the
          restraint is the premium move. */}
      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.6, ease: easeOut }}
        className="relative flex items-center justify-center"
      >
        <BrandMark className="kp-breathe h-16 w-16 rounded-full shadow-lift ring-1 ring-kapruka-gold/50 sm:h-[5.6rem] sm:w-[5.6rem]" />
      </motion.div>

      {/* Eyebrow — the brand name, quiet purple, spaced. Desktop only: the
          mobile header already carries the mark + "Genie", and a third brand
          statement in one viewport reads like filler, not confidence. */}
      <motion.span
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.08, ease: easeOut }}
        className="mt-5 hidden text-overline uppercase tracking-[0.22em] text-kapruka-purple/70 sm:block"
      >
        Kapruka Genie
      </motion.span>

      <motion.h2
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.12, ease: easeOut }}
        className="kap-wonk mt-5 flex min-h-[1.3em] items-center justify-center font-display text-display text-ink sm:mt-3"
      >
        <CyclingGreeting name={firstName} />
      </motion.h2>

      {/* The question — plain serif ink; the words carry it, not an effect. */}
      <motion.p
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.18, ease: easeOut }}
        className="mt-2 max-w-[22rem] text-balance font-display text-subheading text-ink/85 sm:mt-3 sm:max-w-md sm:text-heading sm:font-medium"
      >
        {question}
      </motion.p>

      {/* The gold thread's first appearance — draws itself once, on arrival.
          Desktop only: on mobile the thread debuts as the concierge menu's
          vertical spine below, so it isn't introduced twice. */}
      <SectionRule className="mt-5 hidden h-px w-20 sm:block" delay={0.3} />

      <motion.p
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.28, ease: easeOut }}
        // Hidden on mobile — the sub-question already frames the app, and the
        // vertical budget goes to keeping all four entry tiles above the fold.
        className="mt-4 hidden max-w-[21rem] text-balance text-body leading-relaxed text-ink/75 sm:block sm:max-w-sm"
      >
        Gifts, flowers, cakes and more — from Kapruka, Sri Lanka&rsquo;s largest
        online store.
      </motion.p>

      {/* Entry points. Mobile: the concierge menu on the gold thread — a
          vertical spine (the thread's first appearance here) connecting four
          quiet rows, the same node-on-a-thread grammar as AgentActivity, the
          tracking timeline, and the PayDocket. Rows are bare on the canvas (no
          card boxes): compact enough that the whole hero owns the viewport. */}
      <div className="relative mt-6 w-full max-w-[23rem] sm:hidden">
        {/* The spine — draws itself once, top to bottom, from the first node's
            center to the last's (PayDocket vocabulary). Behind the nodes; their
            canvas-colored rings mask it where they sit. */}
        <motion.span
          aria-hidden
          initial={reduce ? { scaleY: 1 } : { scaleY: 0 }}
          animate={{ scaleY: 1 }}
          transition={{ duration: 0.7, delay: 0.35, ease: easeOut }}
          style={{ originY: 0 }}
          className="absolute bottom-7 left-7 top-7 w-[2px] -translate-x-1/2 rounded-full bg-gradient-to-b from-kapruka-gold/70 via-kapruka-gold/45 to-kapruka-gold/70"
        />
        {suggestions.map((s, i) => (
          <motion.button
            key={s.text}
            type="button"
            onClick={() => onSuggestion(s.prompt)}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.42 + i * 0.09, ease: easeOut }}
            className="group flex min-h-14 w-full items-center gap-3.5 rounded-2xl px-2 py-2 text-left transition-all duration-150 active:scale-[0.98] active:bg-kapruka-purple-soft/60"
          >
            <span className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-kapruka-purple-soft text-kapruka-purple ring-4 ring-kapruka-bg">
              <s.Icon className="h-[1.15rem] w-[1.15rem]" />
            </span>
            <span className="min-w-0 flex-1 text-body font-medium leading-snug text-ink">
              {s.text}
            </span>
            <ArrowIcon className="h-4 w-4 shrink-0 text-ink-faint transition-colors duration-150 group-active:text-kapruka-purple" />
          </motion.button>
        ))}
      </div>

      {/* Desktop: the roomier horizontal entry cards, 2×2. */}
      <div className="mt-8 hidden w-full max-w-xl grid-cols-2 gap-3 sm:grid">
        {suggestions.map((s, i) => (
          <motion.button
            key={s.text}
            type="button"
            onClick={() => onSuggestion(s.prompt)}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.34 + i * 0.07, ease: easeOut }}
            className="group relative flex items-center gap-4 rounded-2xl border border-kapruka-line bg-kapruka-card p-4 text-left shadow-soft transition-all duration-300 hover:-translate-y-0.5 hover:border-kapruka-purple/30 hover:shadow-lift active:translate-y-0 active:scale-[0.98]"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-kapruka-purple-soft text-kapruka-purple transition-colors duration-300">
              <s.Icon className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-overline uppercase text-kapruka-purple/70">
                {s.eyebrow}
              </span>
              <span className="mt-0.5 block text-body leading-snug text-ink">
                {s.text}
              </span>
            </span>
            <ArrowIcon className="h-4 w-4 shrink-0 -translate-x-1 text-ink-faint opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:text-kapruka-purple group-hover:opacity-100" />
          </motion.button>
        ))}
      </div>

      {/* Quiet trust strip — real store, island-wide, secure */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.62, ease: easeOut }}
        // Hidden on mobile — it wrapped to two cluttered lines; the intro modal
        // carries the trust story on small screens.
        className="mt-7 hidden flex-wrap items-center justify-center gap-x-5 gap-y-2 text-caption text-muted-text sm:flex"
      >
        <span className="inline-flex items-center gap-1.5">
          <TruckIcon className="h-3.5 w-3.5 text-kapruka-purple/60" />
          Island-wide delivery
        </span>
        <span aria-hidden className="h-1 w-1 rounded-full bg-kapruka-line" />
        <span className="inline-flex items-center gap-1.5">
          <TagIcon className="h-3.5 w-3.5 text-kapruka-purple/60" />
          Real Kapruka catalogue
        </span>
        <span aria-hidden className="h-1 w-1 rounded-full bg-kapruka-line" />
        <span className="inline-flex items-center gap-1.5">
          <ShieldIcon className="h-3.5 w-3.5 text-kapruka-purple/60" />
          Secure checkout
        </span>
      </motion.div>
    </div>
  );
}

const ICON_BASE = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function GiftIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M20 12v8H4v-8" />
      <path d="M2 8h20v4H2z" />
      <path d="M12 8v12" />
      <path d="M12 8S10.5 4 8 4a2 2 0 0 0 0 4z" />
      <path d="M12 8s1.5-4 4-4a2 2 0 0 1 0 4z" />
    </svg>
  );
}

function CakeIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M3 21h18" />
      <path d="M5 21v-7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v7" />
      <path d="M4 15c1.2.8 2.4.8 3.6 0 1.2-.8 2.4-.8 3.6 0 1.2.8 2.4.8 3.6 0" />
      <path d="M12 8V5" />
      <circle cx="12" cy="3.6" r="0.9" />
    </svg>
  );
}

function FlowerIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M12 20v-7" />
      <path d="M12 13c-3 0-5-2-5-5 3 0 5 2 5 5z" />
      <path d="M12 13c3 0 5-2 5-5-3 0-5 2-5 5z" />
      <circle cx="12" cy="6" r="2.4" />
    </svg>
  );
}

function SparkleIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M11 3l1.7 4.8L17.5 9.5 12.7 11.2 11 16l-1.7-4.8L4.5 9.5l4.8-1.7z" />
      <path d="M18.5 14l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" />
    </svg>
  );
}

function HistoryIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v4h4" />
      <path d="M12 8v4l3 2" />
    </svg>
  );
}

function ArrowIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M5 12h14" />
      <path d="M13 6l6 6-6 6" />
    </svg>
  );
}

function TruckIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M3 6h11v9H3z" />
      <path d="M14 9h4l3 3v3h-7z" />
      <circle cx="7.5" cy="17.5" r="1.6" />
      <circle cx="17.5" cy="17.5" r="1.6" />
    </svg>
  );
}

function TagIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M3 11.5V4h7.5L21 14.5 14.5 21z" />
      <circle cx="7" cy="8" r="1.2" />
    </svg>
  );
}

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg {...ICON_BASE} className={className}>
      <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}
