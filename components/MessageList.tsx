"use client";

import { AnimatePresence, motion } from "framer-motion";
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
} from "@/lib/products";
import type { CartLineInput } from "@/lib/cart";
import Markdown from "@/components/Markdown";
import ProductCarousel from "@/components/ProductCarousel";
import ProductDetailCard from "@/components/ProductDetailCard";
import PayLinkCallout from "@/components/PayLinkCallout";
import AgentActivity from "@/components/AgentActivity";
import MemoryRecall from "@/components/MemoryRecall";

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

/** One render block beneath an assistant turn: a browse shelf or a focus card. */
type ProductBlock =
  | { kind: "carousel"; products: KaprukaProduct[] }
  | { kind: "detail"; detail: KaprukaProductDetail };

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
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const hasMessages = messages.length > 0;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isLoading, error]);

  return (
    <div className="scroll-soft flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-conversation flex-col px-3 sm:px-6">
        {!hasMessages && !isLoading ? (
          <EmptyState onSuggestion={onSuggestion} />
        ) : (
          <div className="flex flex-col gap-6 py-5 pb-8 sm:gap-8 sm:py-8">
            <AnimatePresence initial={false}>
              {messages.map((m) => (
                <MessageRow
                  key={m.id}
                  message={m}
                  onSelectProduct={onSelectProduct}
                  onAddToCart={onAddToCart}
                  selectedProductId={selectedProductId}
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
}: {
  message: ChatMessage;
  onSelectProduct: (product: KaprukaProduct) => void;
  onAddToCart: (line: CartLineInput) => void;
  selectedProductId?: string | null;
}) {
  const isUser = message.role === "user";
  const streaming = Boolean(message.streaming);
  const activities = message.activities ?? [];
  // While streaming, scrub half-typed directive markers so they never flash; a
  // finished turn already carries cleaned text from ChatContainer.
  const displayText = streaming ? stripDirectives(message.content) : message.content;
  const hasText = displayText.trim().length > 0;
  // Thinking: request sent, nothing back yet — no prose, no activity.
  const showThinking = streaming && !hasText && activities.length === 0;

  // Split the assistant's prose around the carousel: the INTRO (streamed before
  // it searched) renders ABOVE the products, the RECOMMENDATION (streamed after
  // the results) BELOW them. `introLength` indexes the raw content; clamp to the
  // (directive-stripped) display text. No split point → all text is the intro.
  const splitAt =
    !isUser && typeof message.introLength === "number"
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
  const hasTail = !isUser && (Boolean(message.payLink) || hasToolData);

  // Turn each tool result into a render block. A `get_product` result — or a
  // search that returned exactly one product — becomes a single focus card;
  // any multi-result search becomes a browse carousel.
  const blocks: ProductBlock[] = [];
  for (const result of message.toolResults ?? []) {
    const detail = productDetailFromResult(result);
    if (detail) {
      blocks.push({ kind: "detail", detail });
      continue;
    }
    const group = productsFromResult(result);
    if (!group) continue;
    blocks.push(
      group.length === 1
        ? { kind: "detail", detail: detailFromProduct(group[0]) }
        : { kind: "carousel", products: group },
    );
  }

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
                // User voice — a strong, high-contrast purple anchor on the right.
                <div className="rounded-3xl rounded-br-lg bg-kapruka-purple px-4 py-2.5 text-[0.95rem] text-on-purple shadow-soft sm:text-body">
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
      {blocks.map((block, i) =>
        block.kind === "carousel" ? (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: easeOut }}
            className="sm:pl-11"
          >
            <div className="mb-1.5 flex items-baseline justify-between gap-3 sm:mb-2.5">
              <h3 className="font-display text-[1.05rem] font-semibold text-ink sm:text-subheading">
                Handpicked for you
              </h3>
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
          </motion.div>
        ) : (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: easeOut }}
            className="sm:pl-11"
          >
            <ProductDetailCard detail={block.detail} onAddToCart={onAddToCart} />
          </motion.div>
        ),
      )}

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
          {hasToolData && (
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
 * One assistant prose block (intro or recommendation), bubble-less on the canvas.
 * Owns its own ChatGPT-style typewriter so the intro and the recommendation can
 * type independently — the intro freezes when the carousel lands, the body then
 * types in below it.
 */
function AssistantText({ text, streaming }: { text: string; streaming: boolean }) {
  const typed = useTypewriter(text, streaming);
  return (
    <div className="px-0.5 pt-0.5 text-[0.95rem] leading-relaxed text-slate-800 sm:text-base">
      <Markdown>{typed}</Markdown>
    </div>
  );
}

function Avatar() {
  return (
    // The Kapruka brand mark stands in for the assistant's identity.
    // eslint-disable-next-line @next/next/no-img-element -- static brand asset, no optimization needed
    <img
      src="/kapruka-logo.png"
      alt="Kapruka concierge"
      className="mt-0.5 h-7 w-7 shrink-0 rounded-xl object-cover shadow-soft ring-1 ring-kapruka-line sm:h-8 sm:w-8"
    />
  );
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
        <span className="font-mono text-[0.72rem] font-semibold text-kapruka-purple">
          {name}
        </span>
        {isError && (
          <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide text-red-600">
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
      <div className="text-[0.62rem] font-semibold uppercase tracking-wide text-ink-faint">
        {label}
      </div>
      <pre className="scroll-soft mt-0.5 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-kapruka-card p-2 font-mono text-[0.7rem] leading-relaxed text-muted-text">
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

const SUGGESTIONS = [
  { icon: "🎂", text: "Find a birthday cake under Rs 5,000" },
  { icon: "💐", text: "Fresh flowers delivered in Colombo" },
  { icon: "🎁", text: "Gift ideas for my mother" },
  { icon: "🚚", text: "Do you deliver to Kandy?" },
];

function EmptyState({ onSuggestion }: { onSuggestion: (t: string) => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-7 text-center sm:py-16">
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.55, ease: easeOut }}
        className="overflow-hidden rounded-3xl shadow-lift"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
        <img
          src="/kapruka-logo.png"
          alt="Kapruka"
          className="h-12 w-12 object-cover sm:h-16 sm:w-16"
        />
      </motion.div>

      <motion.h2
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.08, ease: easeOut }}
        className="mt-5 font-display text-[2.35rem] leading-[0.98] text-ink sm:mt-7 sm:text-display"
      >
        How can I help you
        <br />
        shop today?
      </motion.h2>

      <motion.p
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.16, ease: easeOut }}
        className="mt-3 max-w-[21rem] text-balance text-[1.05rem] leading-relaxed text-muted-text sm:max-w-md sm:text-body-lg"
      >
        Gifts, flowers, cakes and more — from Kapruka, Sri Lanka&rsquo;s largest
        online store. Just ask.
      </motion.p>

      <div className="mt-6 grid w-full max-w-lg grid-cols-1 gap-2.5 sm:mt-8 sm:grid-cols-2">
        {SUGGESTIONS.map((s, i) => (
          <motion.button
            key={s.text}
            type="button"
            onClick={() => onSuggestion(s.text)}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.24 + i * 0.06, ease: easeOut }}
            className={`kap-card kap-card-interactive group items-center gap-3 px-4 py-3 text-left ${
              i > 1 ? "hidden sm:flex" : "flex"
            }`}
          >
            <span className="text-base sm:text-lg" aria-hidden>
              {s.icon}
            </span>
            <span className="text-[0.95rem] text-ink transition-colors group-hover:text-kapruka-purple sm:text-body">
              {s.text}
            </span>
          </motion.button>
        ))}
      </div>
    </div>
  );
}
