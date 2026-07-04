"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import AuthDialog from "@/components/auth/AuthDialog";

const DISMISS_KEY = "kapruka-signin-nudge-dismissed";

/**
 * A gentle, dismissible nudge shown ONCE to anonymous shoppers:
 * "Sign in and I'll remember your preferences next time." Persists its
 * dismissal in localStorage so it never nags turn after turn. Hidden entirely
 * when signed in or when Supabase isn't configured.
 */
export default function SignInNudge({ hold = false }: { hold?: boolean }) {
  const { enabled, loading, user } = useAuth();
  const [visible, setVisible] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    // `hold` defers the nudge while the first-visit intro modal is open, so the
    // two never stack — the timer (re)starts once the intro is dismissed.
    if (hold || !enabled || loading || user) return;
    if (typeof window === "undefined") return;
    if (window.localStorage.getItem(DISMISS_KEY)) return;
    // Let the shell settle before sliding it in. On mobile the timer only
    // starts once the intro sheet is dismissed (via `hold`), so give a longer
    // breather — one interruption per screen, not two back-to-back.
    const delay = window.matchMedia("(min-width: 640px)").matches ? 2600 : 8000;
    const t = window.setTimeout(() => setVisible(true), delay);
    return () => window.clearTimeout(t);
  }, [hold, enabled, loading, user]);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* private mode — fine, it just won't persist */
    }
  };

  // Signing in mid-nudge should retire it for good too.
  useEffect(() => {
    if (user && visible) dismiss();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  return (
    <>
      <AnimatePresence>
        {visible && !user && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            // Centered via inset-x + mx-auto (NOT translate-x): Framer's `y`
            // tween writes an inline transform that would clobber a class-based
            // -translate-x-1/2, leaving the card anchored at left:50% offscreen.
            className="pointer-events-auto fixed inset-x-4 bottom-24 z-[60] mx-auto w-[min(24rem,calc(100vw-2rem))] sm:bottom-28"
          >
            <div className="flex items-start gap-3 rounded-2xl border border-kapruka-line bg-kapruka-card/95 p-4 shadow-lift backdrop-blur-xl">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-kapruka-purple-soft text-kapruka-purple">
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
                  <path d="M12 8v8M8 12h8" />
                  <circle cx="12" cy="12" r="9" />
                </svg>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-caption text-ink">
                  Sign in and I&apos;ll remember your preferences next time.
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDialogOpen(true);
                      dismiss();
                    }}
                    className="rounded-lg bg-kapruka-purple px-3 py-1.5 text-caption font-semibold text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover"
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    onClick={dismiss}
                    className="rounded-lg px-3 py-1.5 text-caption font-medium text-muted-text transition-colors hover:bg-kapruka-card-muted"
                  >
                    Not now
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Dismiss"
                className="-m-1 shrink-0 rounded-full p-2 text-ink-faint transition-colors hover:bg-kapruka-card-muted hover:text-ink"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AuthDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </>
  );
}
