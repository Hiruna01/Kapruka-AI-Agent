"use client";

import { motion } from "framer-motion";
import AccountMenu from "@/components/auth/AccountMenu";

interface ChatHeaderProps {
  /** Number of items in the bag — shown as a badge. */
  cartCount: number;
  /** Opens the cart drawer. */
  onOpenCart: () => void;
  /** True when the left sidebar is collapsed — shows the open button. */
  sidebarHidden?: boolean;
  /** Re-opens the collapsed left sidebar. */
  onOpenSidebar?: () => void;
}

/**
 * Header for the center chat pane. Shows the concierge identity and a live
 * "online" pip; the bag button on the right opens the cart drawer and carries a
 * live item-count badge.
 */
export default function ChatHeader({
  cartCount,
  onOpenCart,
  sidebarHidden = false,
  onOpenSidebar,
}: ChatHeaderProps) {
  return (
    <motion.header
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="flex shrink-0 items-center justify-between gap-2 border-b border-kapruka-line bg-kapruka-bg/70 px-3 py-2.5 backdrop-blur-xl sm:px-7 sm:py-3.5"
    >
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        {/* Open sidebar — shown when the rail is collapsed */}
        {sidebarHidden && (
          <button
            type="button"
            onClick={onOpenSidebar}
            title="Open sidebar"
            aria-label="Open sidebar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-kapruka-line bg-kapruka-card text-muted-text transition-colors hover:border-kapruka-purple/25 hover:text-kapruka-purple"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-[1.15rem] w-[1.15rem]"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <line x1="9" y1="4" x2="9" y2="20" />
            </svg>
          </button>
        )}

        {/* Brand mark — only when the sidebar is hidden */}
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
        <img
          src="/kapruka-logo.png"
          alt="Kapruka"
          className="h-8 w-8 shrink-0 rounded-[9px] object-cover shadow-soft lg:hidden"
        />
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="truncate whitespace-nowrap font-display text-[0.9rem] font-semibold tracking-tight text-ink sm:text-[0.98rem]">
            Shopping concierge
          </span>
          <span className="mt-0.5 hidden items-center gap-1.5 text-caption text-muted-text sm:flex">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </span>
            Curating for you · Sri Lanka
          </span>
        </div>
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
