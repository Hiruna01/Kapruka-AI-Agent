"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import AuthDialog from "@/components/auth/AuthDialog";

/**
 * Compact account control for the chat header. Signed out → a "Sign in" pill
 * that opens the AuthDialog. Signed in → an avatar that opens a small menu with
 * the account name and a sign-out action. Renders nothing when Supabase isn't
 * configured, so the anonymous experience is completely untouched.
 */
export default function AccountMenu() {
  const { enabled, loading, user, displayName, signOut } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close the menu on outside click.
  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onClick);
    return () => window.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  if (!enabled) return null;

  // Signed out (or still resolving) → a subtle sign-in pill.
  if (!user) {
    return (
      <>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          disabled={loading}
          aria-label="Sign in"
          className="flex h-9 w-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-kapruka-line bg-kapruka-card text-caption font-semibold text-ink transition-colors hover:border-kapruka-purple/25 hover:text-kapruka-purple disabled:opacity-50 sm:w-auto sm:px-3.5"
        >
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
          <span className="hidden sm:inline">Sign in</span>
        </button>
        <AuthDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
      </>
    );
  }

  // Signed in → avatar + dropdown.
  const initial = (displayName ?? "?").charAt(0).toUpperCase();

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        title={user.email ?? undefined}
        aria-label="Account menu"
        className="flex h-9 w-9 items-center justify-center rounded-full bg-kapruka-purple text-caption font-semibold text-on-purple shadow-soft transition-transform hover:scale-105"
      >
        {initial}
      </button>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 top-11 z-50 w-56 overflow-hidden rounded-2xl border border-kapruka-line bg-kapruka-card shadow-lift"
          >
            <div className="border-b border-kapruka-line px-4 py-3">
              <p className="truncate text-caption font-semibold text-ink">
                {displayName}
              </p>
              {user.email && (
                <p className="truncate text-[0.72rem] text-ink-faint">
                  {user.email}
                </p>
              )}
              <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-kapruka-purple-soft px-2 py-0.5 text-[0.65rem] font-semibold text-kapruka-purple">
                Memory on
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                void signOut();
              }}
              className="flex w-full items-center gap-2.5 px-4 py-3 text-caption font-medium text-ink transition-colors hover:bg-kapruka-card-muted"
            >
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
                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
              </svg>
              Sign out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
