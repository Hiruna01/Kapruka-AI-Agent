"use client";

import { motion } from "framer-motion";

/**
 * Left navigation rail. A premium purple brand surface — the nav,
 * recents, and profile are a decorative shell; the live controls are "New
 * conversation" (clears the transcript) and the collapse toggle (hides the rail,
 * ChatGPT-style — reopened from the header button). On mobile it opens as a
 * fixed drawer over the chat.
 *
 * The animating <aside> is just a clip container: its width slides 0↔252 while a
 * fixed-width inner panel is clipped (overflow-hidden), so the content slides out
 * cleanly instead of reflowing.
 */

interface SidebarProps {
  onNewConversation: () => void;
  /** Collapse (hide) the sidebar. */
  onCollapse: () => void;
}

type NavItem = {
  label: string;
  icon: JSX.Element;
  active?: boolean;
  badge?: string;
};

const NAV: NavItem[] = [
  {
    label: "Discover",
    active: true,
    icon: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="M21 21l-4-4" />
      </>
    ),
  },
  {
    label: "Orders",
    badge: "2",
    icon: (
      <>
        <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18" />
      </>
    ),
  },
  {
    label: "Saved",
    icon: <path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z" />,
  },
  {
    label: "Gift hub",
    icon: (
      <>
        <rect x="3" y="8" width="18" height="13" rx="1" />
        <path d="M3 12h18M12 8v13M12 8S9 2 6.5 4 9 8 12 8zM12 8s3-6 5.5-4S15 8 12 8z" />
      </>
    ),
  },
  {
    label: "Settings",
    icon: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
      </>
    ),
  },
];

const RECENTS = [
  "Birthday gifts under Rs. 10,000",
  "Fresh flowers same-day",
  "Anniversary hampers",
];

export default function Sidebar({ onNewConversation, onCollapse }: SidebarProps) {
  return (
    <motion.aside
      initial={{ width: 0, opacity: 0 }}
      animate={{ width: "var(--sidebar-width)", opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-y-0 left-0 z-50 flex shrink-0 overflow-hidden [--sidebar-width:min(84vw,320px)] lg:relative lg:z-auto lg:[--sidebar-width:252px]"
    >
      <div className="flex h-full w-[min(84vw,320px)] flex-col border-r border-kapruka-line bg-kapruka-card/82 px-3 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-[calc(env(safe-area-inset-top)+1.25rem)] shadow-none backdrop-blur-xl lg:w-[252px] lg:pb-5 lg:pt-6">
        {/* Brand + collapse toggle */}
        <div className="flex items-center justify-between gap-2 px-2">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
            <img
              src="/kapruka-logo.png"
              alt="Kapruka"
              className="h-9 w-9 shrink-0 rounded-[10px] object-cover ring-1 ring-kapruka-line"
            />
            <div className="flex flex-col leading-none">
              <span className="font-display text-[1.05rem] font-semibold tracking-tight text-kapruka-purple">
                Kapruka
              </span>
              <span className="mt-1 text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-muted-text">
                Concierge
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onCollapse}
            title="Hide sidebar"
            aria-label="Hide sidebar"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-text transition-colors hover:bg-kapruka-purple-soft hover:text-kapruka-purple"
          >
            <PanelIcon />
          </button>
        </div>

        {/* New conversation — the one live control. Gold conversion accent. */}
        <button
          type="button"
          onClick={onNewConversation}
          className="mt-6 flex w-full items-center gap-2.5 rounded-xl border border-kapruka-gold/35 bg-kapruka-gold px-3.5 py-2.5 text-caption font-semibold text-on-gold shadow-none transition-colors hover:bg-kapruka-gold-hover"
        >
          <Glyph>
            <path d="M12 5v14M5 12h14" />
          </Glyph>
          New conversation
        </button>

        {/* Primary nav (decorative) */}
        <nav className="mt-5 flex flex-col gap-0.5">
          {NAV.map((item) => (
            <button
              key={item.label}
              type="button"
              aria-disabled={!item.active}
              title={item.active ? undefined : "Coming soon"}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-caption transition-colors ${
                item.active
                  ? "bg-kapruka-purple-soft font-semibold text-kapruka-purple"
                  : "font-medium text-muted-text hover:bg-kapruka-card-muted hover:text-kapruka-purple"
              }`}
            >
              <Glyph>{item.icon}</Glyph>
              <span className="flex-1 text-left">{item.label}</span>
              {item.badge && (
                <span className="rounded-full bg-kapruka-purple-soft px-2 py-0.5 text-[0.65rem] font-semibold text-kapruka-purple">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* Recents (decorative) */}
        <div className="mt-6 px-2">
          <span className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-muted-text">
            Recent
          </span>
        </div>
        <nav className="mt-2 flex flex-col gap-0.5">
          {RECENTS.map((r) => (
            <button
              key={r}
              type="button"
              title="Coming soon"
              className="truncate rounded-lg px-3 py-2 text-left text-caption text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-kapruka-purple"
            >
              {r}
            </button>
          ))}
        </nav>

        {/* Profile (decorative demo identity) */}
        <div className="mt-auto flex items-center gap-3 border-t border-kapruka-line pt-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-kapruka-purple-soft text-caption font-semibold text-kapruka-purple ring-1 ring-kapruka-line">
            A
          </div>
          <div className="flex flex-col leading-tight">
            <span className="text-caption font-semibold text-ink">Amara P.</span>
            <span className="text-[0.7rem] text-muted-text">Premium member</span>
          </div>
        </div>
      </div>
    </motion.aside>
  );
}

/** Shared 24×24 stroked icon wrapper. */
function Glyph({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.05rem] w-[1.05rem] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Sidebar-toggle glyph — a panel with a divider (ChatGPT-style). */
function PanelIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.1rem] w-[1.1rem]"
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
  );
}
