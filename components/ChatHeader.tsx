"use client";

import { AnimatePresence, motion } from "framer-motion";
import AccountMenu from "@/components/auth/AccountMenu";
import type { ConciergeMode } from "@/lib/mode";

interface ChatHeaderProps {
  /** Number of items in the bag — shown as a badge. */
  cartCount: number;
  /** Opens the cart drawer. */
  onOpenCart: () => void;
  /** True when the left sidebar is collapsed. */
  sidebarHidden?: boolean;
  /** Re-opens the collapsed left sidebar. */
  onOpenSidebar?: () => void;
  /** The active adaptive mode — drives the header mode chip. */
  mode?: ConciergeMode;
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
  sidebarHidden = false,
  onOpenSidebar,
  mode = "self",
}: ChatHeaderProps) {
  return (
    <motion.header
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="flex shrink-0 items-center justify-between gap-2 border-b border-kapruka-line bg-kapruka-bg/70 px-3 py-2.5 backdrop-blur-xl sm:px-7 sm:py-3.5"
    >
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={onOpenSidebar}
          title="Open sidebar"
          aria-label="Open sidebar"
          className={`shrink-0 rounded-[9px] transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-kapruka-purple/30 ${
            sidebarHidden ? "block" : "block lg:hidden"
          }`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
          <img
            src="/kapruka-logo.png"
            alt="Kapruka"
            className="h-8 w-8 rounded-[9px] object-cover shadow-soft"
          />
        </button>
        {/* Title — only on mobile (the sidebar carries the brand on desktop). */}
        <span className="truncate whitespace-nowrap font-display text-[0.92rem] font-semibold tracking-tight text-ink lg:hidden">
          Concierge
        </span>

        {/* Mode chip — the real adaptive state (self-shopping ↔ gifting). */}
        <ModeChip mode={mode} />
      </div>

      <div className="flex shrink-0 items-center gap-2">
      {/* Bag button — opens the cart drawer, with a live item-count badge */}
      <button
        type="button"
        onClick={onOpenCart}
        title="Your bag"
        aria-label={`Your bag${cartCount > 0 ? ` (${cartCount} items)` : ""}`}
        className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-kapruka-line bg-kapruka-card text-muted-text transition-colors hover:border-kapruka-purple/25 hover:text-kapruka-purple"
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
          <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
        </svg>
        {cartCount > 0 && (
          <motion.span
            key={cartCount}
            initial={{ scale: 0.4 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 520, damping: 16 }}
            className="absolute -right-1 -top-1 flex h-[1.1rem] min-w-[1.1rem] items-center justify-center rounded-full bg-kapruka-gold px-1 text-[0.62rem] font-bold text-on-gold shadow-soft"
          >
            {cartCount > 99 ? "99+" : cartCount}
          </motion.span>
        )}
      </button>

        {/* Account — sign in / sign up / demo (hidden when Supabase is off) */}
        <AccountMenu />
      </div>
    </motion.header>
  );
}

/**
 * Live indicator of the concierge's adaptive mode. Gifting is accented (the mode
 * switch is a moment worth noticing); self-shopping is quiet and neutral. The
 * label cross-fades when the mode flips — motion motivated by a real state
 * change, not decoration.
 */
function ModeChip({ mode }: { mode: ConciergeMode }) {
  const gifting = mode === "gifting";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.72rem] font-semibold transition-colors ${
        gifting
          ? "border-transparent bg-kapruka-purple-soft text-kapruka-purple"
          : "border-kapruka-line bg-kapruka-card text-muted-text"
      }`}
    >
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
      <span className="overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={mode}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="block whitespace-nowrap"
          >
            {gifting ? "Gifting" : "Self-shopping"}
          </motion.span>
        </AnimatePresence>
      </span>
    </span>
  );
}
