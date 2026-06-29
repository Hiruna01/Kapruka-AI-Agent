"use client";

import { motion } from "framer-motion";
import { useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import AuthDialog from "@/components/auth/AuthDialog";
import type { ChatSessionSummary } from "@/lib/chats";

/**
 * Left navigation rail. Everything here is real: "New conversation" clears the
 * transcript, the nav items fire genuine concierge capabilities (home, gifting,
 * order tracking) through the chat, the collapse toggle hides the rail
 * (ChatGPT-style, reopened from the header), and the footer reflects the live
 * auth state — signed in shows the real identity, anonymous opens sign-in.
 * On mobile it opens as a fixed drawer over the chat.
 *
 * The animating <aside> is just a clip container: its width slides 0↔252 while a
 * fixed-width inner panel is clipped (overflow-hidden), so the content slides out
 * cleanly instead of reflowing.
 */

interface SidebarProps {
  onNewConversation: () => void;
  /** Collapse (hide) the sidebar. */
  onCollapse: () => void;
  /** Send a real concierge prompt (used by the nav quick-actions). */
  onPrompt: (text: string) => void;
  /** The signed-in user's recent conversations (empty when anonymous). */
  sessions: ChatSessionSummary[];
  /** The conversation currently in view (highlighted in the list). */
  activeChatId: string | null;
  /** Open a past conversation by id. */
  onOpenChat: (id: string) => void;
  /** Reopen the first-visit intro modal ("About this concierge"). */
  onShowAbout: () => void;
}

type NavItem = {
  label: string;
  icon: JSX.Element;
  /** "home" returns to the welcome screen; "prompt" sends a real message. */
  action: { kind: "home" } | { kind: "prompt"; text: string };
  active?: boolean;
};

const NAV: NavItem[] = [
  {
    label: "Discover",
    active: true,
    action: { kind: "home" },
    icon: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="M21 21l-4-4" />
      </>
    ),
  },
  {
    label: "Gift ideas",
    action: { kind: "prompt", text: "Help me find a gift for someone special" },
    icon: (
      <>
        <rect x="3.5" y="9" width="17" height="12" rx="1" />
        <path d="M3.5 13h17M12 9v12M12 9S10 4.5 7.8 5.5 9.5 9 12 9zM12 9s2-4.5 4.2-3.5S14.5 9 12 9z" />
      </>
    ),
  },
  {
    label: "Track an order",
    action: { kind: "prompt", text: "I'd like to track my order" },
    icon: (
      <>
        <path d="M3 7h11v9H3zM14 11h4l3 3v2h-7z" />
        <circle cx="7" cy="18.5" r="1.5" />
        <circle cx="17.5" cy="18.5" r="1.5" />
      </>
    ),
  },
];

export default function Sidebar({
  onNewConversation,
  onCollapse,
  onPrompt,
  sessions,
  activeChatId,
  onOpenChat,
  onShowAbout,
}: SidebarProps) {
  const { enabled, user, displayName, signOut } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);

  const runAction = (item: NavItem) => {
    if (item.action.kind === "home") onNewConversation();
    else onPrompt(item.action.text);
  };

  // The clip container animates its width (0 ↔ rail width); the fixed-width inner
  // panel is revealed as it grows. Desktop: reclaims flex space when collapsed.
  // Mobile: a fixed overlay drawer over a dimmed backdrop.
  return (
    <motion.aside
      initial={{ width: 0, opacity: 0 }}
      animate={{ width: "var(--sidebar-width)", opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-y-0 left-0 z-50 flex shrink-0 overflow-hidden [--sidebar-width:min(84vw,320px)] lg:relative lg:z-auto lg:[--sidebar-width:252px]"
    >
      <div className="flex h-full w-[min(84vw,320px)] flex-col border-r border-kapruka-line bg-kapruka-card px-3 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-[calc(env(safe-area-inset-top)+1.25rem)] shadow-lift lg:w-[252px] lg:pb-5 lg:pt-6 lg:shadow-none">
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

        {/* New conversation — the rail's primary action. Brand purple (gold is
            reserved for the transactional checkout CTA). */}
        <button
          type="button"
          onClick={onNewConversation}
          className="mt-6 flex w-full items-center gap-2.5 rounded-xl bg-kapruka-purple px-3.5 py-2.5 text-caption font-semibold text-on-purple shadow-soft transition-colors hover:bg-kapruka-purple-hover"
        >
          <Glyph>
            <path d="M12 5v14M5 12h14" />
          </Glyph>
          New conversation
        </button>

        {/* Nav — each item fires a real concierge capability. */}
        <nav className="mt-5 flex flex-col gap-0.5">
          {NAV.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => runAction(item)}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-caption transition-colors ${
                item.active
                  ? "bg-kapruka-purple-soft font-semibold text-kapruka-purple"
                  : "font-medium text-muted-text hover:bg-kapruka-card-muted hover:text-kapruka-purple"
              }`}
            >
              <Glyph>{item.icon}</Glyph>
              <span className="flex-1 text-left">{item.label}</span>
            </button>
          ))}
        </nav>

        {/* Recent chats — the signed-in user's saved conversations. Flex-1 so it
            fills the rail and scrolls; also the spacer that pins the footer to the
            bottom when there's no history (e.g. anonymous). */}
        <div className="mt-5 flex min-h-0 flex-1 flex-col">
          {enabled && user && (
            <>
              <span className="px-3 pb-1.5 text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-ink-faint">
                Recent chats
              </span>
              {sessions.length === 0 ? (
                <p className="px-3 text-[0.78rem] leading-relaxed text-muted-text">
                  Your conversations will appear here.
                </p>
              ) : (
                <div className="scroll-soft -mr-1 flex flex-col gap-0.5 overflow-y-auto pr-1">
                  {sessions.map((s) => {
                    const active = s.id === activeChatId;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onOpenChat(s.id)}
                        title={s.title ?? "New conversation"}
                        className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-caption transition-colors ${
                          active
                            ? "bg-kapruka-purple-soft font-semibold text-kapruka-purple"
                            : "font-medium text-muted-text hover:bg-kapruka-card-muted hover:text-kapruka-purple"
                        }`}
                      >
                        <Glyph>
                          <path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" />
                        </Glyph>
                        <span className="flex-1 truncate text-left">
                          {s.title || "New conversation"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* About — reopens the first-visit intro / feature overview. */}
        <button
          type="button"
          onClick={onShowAbout}
          className="mb-1 flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-caption font-medium text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-kapruka-purple"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-[1rem] w-[1rem] shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          About this concierge
        </button>

        {/* Footer — live auth state. */}
        <div className="border-t border-kapruka-line pt-4">
          {enabled && user ? (
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-kapruka-purple text-caption font-semibold text-on-purple">
                {(displayName ?? "?").charAt(0).toUpperCase()}
              </div>
              <div className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-caption font-semibold text-ink">
                  {displayName}
                </span>
                <span className="text-[0.7rem] text-muted-text">Memory on</span>
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                title="Sign out"
                aria-label="Sign out"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-kapruka-purple"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-[0.95rem] w-[0.95rem]"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
                </svg>
              </button>
            </div>
          ) : enabled ? (
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="flex w-full items-center gap-3 rounded-xl px-1 py-1 text-left transition-colors hover:bg-kapruka-card-muted"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-kapruka-purple-soft text-kapruka-purple ring-1 ring-kapruka-line">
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
              <span className="flex flex-col leading-tight">
                <span className="text-caption font-semibold text-ink">Sign in</span>
                <span className="text-[0.7rem] text-muted-text">
                  Save your chats &amp; gifts
                </span>
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {enabled && (
        <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />
      )}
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
