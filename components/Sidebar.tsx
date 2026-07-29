"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import AuthDialog from "@/components/auth/AuthDialog";
import BrandMark from "@/components/BrandMark";
import Button from "@/components/ui/Button";
import {
  NAV,
  AdminIcon,
  Glyph,
  InfoIcon,
  PanelIcon,
  type NavItem,
} from "@/components/sidebar-nav";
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

/** Bucket a session's last activity into a quiet recency overline. */
function recencyLabel(iso: string): "Today" | "This week" | "Earlier" {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Earlier";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (d >= startOfToday) return "Today";
  const weekAgo = new Date(startOfToday);
  weekAgo.setDate(weekAgo.getDate() - 6);
  return d >= weekAgo ? "This week" : "Earlier";
}

/** Group consecutive sessions (already newest-first) under recency labels. */
function groupSessions(
  sessions: ChatSessionSummary[],
): { label: string; items: ChatSessionSummary[] }[] {
  const groups: { label: string; items: ChatSessionSummary[] }[] = [];
  for (const s of sessions) {
    const label = recencyLabel(s.last_message_at);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(s);
    else groups.push({ label, items: [s] });
  }
  return groups;
}

/** Stroked bin — matches the rail's icon language (1.7 stroke, ~15px). */
function TrashIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[0.9rem] w-[0.9rem]"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 002 2h8a2 2 0 002-2l1-12M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2" />
    </svg>
  );
}

/**
 * One conversation in the history list.
 *
 * The row and its delete control are SIBLINGS, not nested — a button inside a
 * button is invalid HTML and swallows the inner click. The bin is absolutely
 * positioned over the row's right edge and revealed on hover (or keyboard focus,
 * via group-focus-within). Below `lg` it stays visible: the mobile drawer has no
 * hover, so a hover-only affordance would be unreachable there.
 *
 * Clicking the bin swaps the row for an inline confirm rather than opening a
 * dialog — deleting a chat is irreversible, but it doesn't warrant a modal.
 */
function ChatRow({
  session,
  active,
  onOpen,
  onDelete,
  canDelete,
}: {
  session: ChatSessionSummary;
  active: boolean;
  onOpen: () => void;
  onDelete: () => void;
  /** False while a turn is streaming — deleting the open chat mid-stream would
   *  strand the in-flight response. */
  canDelete: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const title = session.title || "New conversation";

  if (confirming) {
    return (
      <div
        className="flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-caption"
        onKeyDown={(e) => {
          if (e.key === "Escape") setConfirming(false);
        }}
      >
        <span className="flex-1 truncate font-medium text-rose-700">Delete?</span>
        <button
          type="button"
          autoFocus
          onClick={() => {
            setConfirming(false);
            onDelete();
          }}
          className="rounded-lg px-1.5 py-0.5 font-semibold text-rose-600 transition-colors hover:bg-rose-100"
        >
          Delete
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="rounded-lg px-1.5 py-0.5 font-medium text-muted-text transition-colors hover:bg-kapruka-card-muted"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="group relative">
      <button
        type="button"
        onClick={onOpen}
        title={title}
        className={`flex w-full items-center rounded-xl py-2 pl-3 pr-9 text-caption transition-colors ${
          active
            ? "bg-kapruka-purple-soft font-semibold text-kapruka-purple"
            : "font-medium text-muted-text hover:bg-kapruka-card-muted hover:text-kapruka-purple active:bg-kapruka-purple-soft active:text-kapruka-purple"
        }`}
      >
        <span className="flex-1 truncate text-left">{title}</span>
      </button>
      {canDelete && (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          title="Delete conversation"
          aria-label={`Delete conversation: ${title}`}
          className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-muted-text transition-colors hover:bg-rose-50 hover:text-rose-600 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100"
        >
          <TrashIcon />
        </button>
      )}
    </div>
  );
}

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
  /** Permanently delete a past conversation by id. */
  onDeleteChat: (id: string) => void;
  /** True while a turn is streaming — hides the delete control. */
  busy: boolean;
  /** Reopen the first-visit intro modal ("About this concierge"). */
  onShowAbout: () => void;
}

export default function Sidebar({
  onNewConversation,
  onCollapse,
  onPrompt,
  sessions,
  activeChatId,
  onOpenChat,
  onDeleteChat,
  busy,
  onShowAbout,
}: SidebarProps) {
  const { enabled, user, displayName, signOut, isAdmin } = useAuth();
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
      <div className="flex h-full w-[min(84vw,320px)] flex-col border-r border-kapruka-line bg-gradient-to-b from-kapruka-bg to-kapruka-bg-deep px-3 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-[calc(env(safe-area-inset-top)+1.25rem)] shadow-lift lg:w-[252px] lg:pb-5 lg:pt-6 lg:shadow-none">
        {/* Brand + collapse toggle */}
        <div className="flex items-center justify-between gap-2 px-2">
          <div className="flex items-center gap-3">
            <BrandMark className="h-10 w-10 shrink-0 rounded-xl shadow-soft" />
            <div className="flex flex-col leading-none">
              <span className="font-display text-subheading font-semibold tracking-tight text-ink">
                Kapruka
              </span>
              <span className="mt-1 text-overline uppercase text-kapruka-purple/70">
                Genie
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

        {/* New conversation — the rail's primary action (tier-1 solid purple). */}
        <Button
          onClick={onNewConversation}
          className="mt-6 w-full justify-start gap-2.5 px-3.5"
        >
          <Glyph>
            <path d="M12 5v14M5 12h14" />
          </Glyph>
          New conversation
        </Button>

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
                  : "font-medium text-muted-text hover:bg-kapruka-card-muted hover:text-kapruka-purple active:bg-kapruka-purple-soft active:text-kapruka-purple"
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
              {sessions.length === 0 ? (
                <>
                  <span className="px-3 pb-1.5 text-overline uppercase text-ink-faint">
                    Recent chats
                  </span>
                  <p className="px-3 text-caption leading-relaxed text-muted-text">
                    Your conversations will appear here.
                  </p>
                </>
              ) : (
                // Grouped by recency — the overlines ("Today" / "This week" /
                // "Earlier") carry the structure, so rows don't need a repeated
                // glyph (it was pure noise). Rows are just the truncated title.
                <div className="scroll-soft -mr-1 flex flex-col overflow-y-auto pr-1">
                  {groupSessions(sessions).map((group) => (
                    <div
                      key={group.label}
                      className="mt-3 flex flex-col gap-0.5 first:mt-0"
                    >
                      <span className="px-3 pb-1 text-overline uppercase text-ink-faint">
                        {group.label}
                      </span>
                      {group.items.map((s) => (
                        <ChatRow
                          key={s.id}
                          session={s}
                          active={s.id === activeChatId}
                          onOpen={() => onOpenChat(s.id)}
                          onDelete={() => onDeleteChat(s.id)}
                          canDelete={!busy || s.id !== activeChatId}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Admin portal — admin accounts only (UI gate; the admin API re-verifies
            the role server-side from the bearer token). */}
        {isAdmin && (
          <Link
            href="/admin"
            className="mb-1 flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-caption font-medium text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-kapruka-purple active:bg-kapruka-purple-soft active:text-kapruka-purple"
          >
            <AdminIcon />
            Admin portal
          </Link>
        )}

        {/* About — reopens the first-visit intro / feature overview. */}
        <button
          type="button"
          onClick={onShowAbout}
          className="mb-1 flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-caption font-medium text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-kapruka-purple active:bg-kapruka-purple-soft active:text-kapruka-purple"
        >
          <InfoIcon />
          About Kapruka Genie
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
                <span className="text-micro text-muted-text">Memory on</span>
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                title="Sign out"
                aria-label="Sign out"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-kapruka-purple active:bg-kapruka-purple-soft active:text-kapruka-purple"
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
              className="flex w-full items-center gap-3 rounded-xl px-1 py-1 text-left transition-colors hover:bg-kapruka-card-muted active:bg-kapruka-purple-soft"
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
                <span className="text-micro text-muted-text">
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
