"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import BrandMark from "@/components/BrandMark";
import {
  NAV,
  AdminIcon,
  Glyph,
  InfoIcon,
  PanelIcon,
  type NavItem,
} from "@/components/sidebar-nav";

/**
 * The slim desktop rail shown when the full sidebar is collapsed (lg+ only).
 * It is the full `Sidebar` with labels, recent chats, and the brand text hidden:
 * the same logo, the same collapse/expand glyph, the same primary action, the
 * same NAV items (Discover / Gift ideas / Track an order) with the same active
 * state, the same About control, and the same account avatar — so the two states
 * read as one component. On mobile this never renders (the header's brand button
 * opens the drawer instead).
 */
interface CollapsedRailProps {
  /** Open the full sidebar. */
  onExpand: () => void;
  /** Start a fresh conversation. */
  onNewConversation: () => void;
  /** Send a real concierge prompt (used by the nav quick-actions). */
  onPrompt: (text: string) => void;
  /** Reopen the first-visit intro modal ("About this concierge"). */
  onShowAbout: () => void;
}

export default function CollapsedRail({
  onExpand,
  onNewConversation,
  onPrompt,
  onShowAbout,
}: CollapsedRailProps) {
  const { enabled, user, displayName, isAdmin } = useAuth();
  const signedIn = enabled && Boolean(user);

  const runAction = (item: NavItem) => {
    if (item.action.kind === "home") onNewConversation();
    else onPrompt(item.action.text);
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="z-10 hidden w-[78px] shrink-0 flex-col items-center gap-2 border-r border-kapruka-line bg-gradient-to-b from-kapruka-bg to-kapruka-bg-deep px-2 pb-5 pt-6 lg:flex"
    >
      {/* Brand logo — same treatment as the sidebar; opens the full sidebar. */}
      <button
        type="button"
        onClick={onExpand}
        title="Open sidebar"
        aria-label="Open sidebar"
        className="shrink-0 rounded-xl transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-kapruka-purple/30"
      >
        <BrandMark className="h-10 w-10 rounded-xl shadow-soft" />
      </button>

      {/* Expand the sidebar — the same panel glyph as the sidebar's collapse
          toggle, plain/borderless to match it. */}
      <RailButton onClick={onExpand} label="Open sidebar">
        <PanelIcon />
      </RailButton>

      {/* New conversation — the primary action (tier-1 solid purple), mirroring
          the sidebar's full-width button. */}
      <button
        type="button"
        onClick={onNewConversation}
        title="New conversation"
        aria-label="New conversation"
        className="mt-1 flex h-11 w-11 items-center justify-center rounded-xl bg-kapruka-purple text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-[1.15rem] w-[1.15rem]"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      {/* Nav — the same items + active state as the sidebar, icon-only. */}
      <nav className="mt-2 flex flex-col items-center gap-1">
        {NAV.map((item) => (
          <RailButton
            key={item.label}
            onClick={() => runAction(item)}
            label={item.label}
            active={item.active}
          >
            <Glyph>{item.icon}</Glyph>
          </RailButton>
        ))}
      </nav>

      {/* Admin portal + About — same order as the sidebar footer. */}
      <div className="mt-auto flex flex-col items-center gap-1">
        {isAdmin && (
          <Link
            href="/admin"
            title="Admin portal"
            aria-label="Admin portal"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-kapruka-purple"
          >
            <AdminIcon />
          </Link>
        )}
        <RailButton onClick={onShowAbout} label="About Kapruka Genie">
          <InfoIcon />
        </RailButton>
      </div>

      {/* Account — same gradient circle as the sidebar footer avatar. Opens the
          full sidebar, where sign-in / sign-out lives. */}
      <button
        type="button"
        onClick={onExpand}
        title={signedIn ? (displayName ?? "Account") : "Sign in"}
        aria-label={signedIn ? "Account" : "Sign in"}
        className="mt-1 transition-transform hover:scale-105"
      >
        {signedIn ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-kapruka-purple text-caption font-semibold text-on-purple">
            {(displayName ?? "?").charAt(0).toUpperCase()}
          </span>
        ) : (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-kapruka-purple-soft text-kapruka-purple ring-1 ring-kapruka-line">
            <svg
              viewBox="0 0 24 24"
              className="h-[1rem] w-[1rem]"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </span>
        )}
      </button>
    </motion.aside>
  );
}

/** A uniform 44px icon button — the rail's row, matching the sidebar's nav-row
 *  active/hover states so the collapsed and open states feel identical. */
function RailButton({
  onClick,
  label,
  active = false,
  className = "",
  children,
}: {
  onClick: () => void;
  label: string;
  active?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
        active
          ? "bg-kapruka-purple-soft text-kapruka-purple"
          : "text-muted-text hover:bg-kapruka-card-muted hover:text-kapruka-purple"
      } ${className}`}
    >
      {children}
    </button>
  );
}
