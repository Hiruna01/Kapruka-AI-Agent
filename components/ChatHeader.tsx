"use client";

import { AnimatePresence, motion } from "framer-motion";
import BrandMark from "@/components/BrandMark";
import type { ConciergeMode } from "@/lib/mode";

interface ChatHeaderProps {
  /** Number of items in the bag — shown as a badge. */
  cartCount: number;
  /** Opens the cart drawer. */
  onOpenCart: () => void;
  /** Opens the sidebar — on mobile this is the drawer; desktop uses the rail. */
  onOpenSidebar?: () => void;
  /** The active adaptive mode — drives the header mode chip. */
  mode?: ConciergeMode;
  /** True once the transcript is scrolled under the header — brings in the
   *  hairline + a whisper of shadow (flush with the canvas at rest). */
  elevated?: boolean;
}

/**
 * Header for the center chat pane. The left side carries the sidebar toggle
 * (brand mark) and a live mode chip that reflects whether the concierge is in
 * self-shopping or gifting mode; the bag button on the right opens the cart
 * drawer with a live item-count badge.
 */
export default function ChatHeader({
  cartCount,
  onOpenCart,
  onOpenSidebar,
  mode = "self",
  elevated = false,
}: ChatHeaderProps) {
  return (
    <motion.header
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className={`flex shrink-0 items-center justify-between gap-2 border-b bg-kapruka-bg/70 px-3 py-2.5 backdrop-blur-xl transition-[border-color,box-shadow] duration-300 sm:px-7 sm:py-3.5 ${
        elevated ? "border-kapruka-line shadow-card" : "border-transparent"
      }`}
    >
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={onOpenSidebar}
          title="Open menu"
          aria-label="Open menu"
          className="block shrink-0 rounded-lg transition-transform hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-kapruka-purple/30 lg:hidden"
        >
          <BrandMark className="h-8 w-8 rounded-lg shadow-soft" />
        </button>
        {/* Title — only on mobile (the sidebar carries the brand on desktop). */}
        <span className="truncate whitespace-nowrap font-display text-body font-semibold tracking-tight text-ink lg:hidden">
          Genie
        </span>

        {/* Mode chip — the real adaptive state (self-shopping ↔ gifting). */}
        <ModeChip mode={mode} />
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {/* Cart — the prototype's bordered pill with a live, inline gold badge.
            Label collapses on the smallest screens; the icon always shows. */}
        <button
          type="button"
          onClick={onOpenCart}
          title="Your cart"
          data-bag-target=""
          aria-label={`Your cart${cartCount > 0 ? ` (${cartCount} items)` : ""}`}
          className="relative inline-flex h-[42px] shrink-0 items-center gap-2 rounded-xl border border-kapruka-line bg-kapruka-card px-3 text-caption font-semibold text-kapruka-purple shadow-soft transition-all hover:-translate-y-px hover:border-kapruka-purple/30 active:translate-y-0 active:scale-95 sm:px-4"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-[1.05rem] w-[1.05rem]"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 8h12l-1 12H7zM5 8l1-4h12l1 4" />
            <path d="M9 8a3 3 0 016 0" />
          </svg>
          <span className="hidden sm:inline">Cart</span>
          {cartCount > 0 && (
            <motion.span
              key={cartCount}
              initial={{ scale: 0.4 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 520, damping: 16 }}
              className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-kapruka-gold px-1.5 text-micro font-bold text-on-gold"
            >
              {cartCount > 99 ? "99+" : cartCount}
            </motion.span>
          )}
        </button>
        {/* Account (sign in / avatar) intentionally lives ONLY in the sidebar
            footer / rail now — removed here to avoid a redundant top-right control. */}
      </div>
    </motion.header>
  );
}

/**
 * Live indicator of the concierge's adaptive mode. Gifting is a small scene
 * change (the mode switch is a moment worth noticing): the label turns serif
 * italic and a gold thread draws itself under the chip; self-shopping is quiet
 * and neutral. The label cross-fades when the mode flips — motion motivated by
 * a real state change, not decoration.
 */
function ModeChip({ mode }: { mode: ConciergeMode }) {
  const gifting = mode === "gifting";
  return (
    <span
      className={`relative inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-micro font-semibold transition-colors ${
        gifting
          ? "border-transparent bg-kapruka-purple-soft text-kapruka-purple"
          : "border-kapruka-line bg-kapruka-card text-muted-text"
      }`}
    >
      {gifting && (
        <motion.span
          aria-hidden
          initial={{ scaleX: 0, opacity: 0 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          className="kap-thread absolute inset-x-2 -bottom-1 h-[2px] rounded-full"
        />
      )}
      <svg
        viewBox="0 0 24 24"
        className="h-[0.85rem] w-[0.85rem] shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {gifting ? (
          <>
            <rect x="3.5" y="9" width="17" height="12" rx="1" />
            <path d="M3.5 13h17M12 9v12M12 9S10 4.5 7.8 5.5 9.5 9 12 9zM12 9s2-4.5 4.2-3.5S14.5 9 12 9z" />
          </>
        ) : (
          <>
            <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
          </>
        )}
      </svg>
      {/* Below ~380px the quiet self-shopping label collapses to icon-only so
          brand + chip + cart never crowd; the gifting label always shows —
          the mode flip is the moment worth the space. */}
      <span className={`overflow-hidden ${gifting ? "" : "hidden min-[380px]:block"}`}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={mode}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className={`block whitespace-nowrap ${
              gifting ? "font-display text-caption italic leading-none" : ""
            }`}
          >
            {gifting ? "Gifting" : "Self-shopping"}
          </motion.span>
        </AnimatePresence>
      </span>
    </span>
  );
}
