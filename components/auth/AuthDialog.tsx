"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/components/auth/AuthProvider";

type Mode = "signin" | "signup";

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Email + password sign-in / sign-up modal, plus a one-click
 * "Sign in as demo customer" button — the fastest path for judges to see
 * cross-session memory in action. Portalled to <body> so it floats above the
 * three-pane shell. Auth is optional; closing it returns to anonymous browsing.
 */
export default function AuthDialog({ open, onClose }: AuthDialogProps) {
  const { signIn, signUp, signInAsDemo } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"form" | "demo" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Reset transient state whenever the dialog opens.
  useEffect(() => {
    if (open) {
      setError(null);
      setNotice(null);
      setBusy(null);
    }
  }, [open]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (typeof document === "undefined") return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy("form");
    setError(null);
    setNotice(null);
    const fn = mode === "signin" ? signIn : signUp;
    const { error } = await fn(email.trim(), password);
    setBusy(null);
    if (error) {
      setError(error);
      return;
    }
    if (mode === "signup") {
      // Email confirmation may be required depending on project settings.
      setNotice("Account created. You're all set — I'll remember you now.");
    }
    onClose();
  };

  const demo = async () => {
    if (busy) return;
    setBusy("demo");
    setError(null);
    const { error } = await signInAsDemo();
    setBusy(null);
    if (error) {
      setError(error);
      return;
    }
    onClose();
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          {/* Scrim */}
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="absolute inset-0 bg-ink/30 backdrop-blur-sm"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={mode === "signin" ? "Sign in" : "Create account"}
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="relative w-full max-w-[26rem] overflow-hidden rounded-3xl border border-kapruka-line bg-kapruka-card shadow-lift"
          >
            <div className="px-7 pb-7 pt-8">
              <h2 className="font-display text-heading text-ink">
                {mode === "signin" ? "Welcome back" : "Create your account"}
              </h2>
              <p className="mt-1.5 text-caption text-muted-text">
                Sign in and I&apos;ll remember your preferences, recipients, and
                past orders next time.
              </p>

              {/* Demo shortcut — the headline path for judges. */}
              <button
                type="button"
                onClick={demo}
                disabled={busy !== null}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-kapruka-purple px-4 py-2.5 text-caption font-semibold text-on-purple shadow-soft transition-colors hover:bg-kapruka-purple-hover disabled:opacity-60"
              >
                {busy === "demo" ? "Signing in…" : "Sign in as demo customer"}
              </button>

              <div className="my-5 flex items-center gap-3">
                <span className="h-px flex-1 bg-kapruka-line" />
                <span className="text-[0.7rem] font-medium uppercase tracking-[0.14em] text-ink-faint">
                  or
                </span>
                <span className="h-px flex-1 bg-kapruka-line" />
              </div>

              <form onSubmit={submit} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                    Email
                  </span>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="rounded-xl border border-kapruka-line bg-kapruka-card-muted px-3.5 py-2.5 text-caption text-ink outline-none transition-colors focus:border-kapruka-purple/40"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                    Password
                  </span>
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={
                      mode === "signin" ? "current-password" : "new-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="rounded-xl border border-kapruka-line bg-kapruka-card-muted px-3.5 py-2.5 text-caption text-ink outline-none transition-colors focus:border-kapruka-purple/40"
                  />
                </label>

                {error && (
                  <p className="text-caption text-red-600" role="alert">
                    {error}
                  </p>
                )}
                {notice && (
                  <p className="text-caption text-emerald-600">{notice}</p>
                )}

                <button
                  type="submit"
                  disabled={busy !== null}
                  className="mt-1 flex w-full items-center justify-center rounded-xl bg-kapruka-gold px-4 py-2.5 text-caption font-bold text-on-gold shadow-glow transition-colors hover:bg-kapruka-gold-hover disabled:opacity-60"
                >
                  {busy === "form"
                    ? "Just a moment…"
                    : mode === "signin"
                      ? "Sign in"
                      : "Create account"}
                </button>
              </form>

              <p className="mt-4 text-center text-caption text-muted-text">
                {mode === "signin" ? (
                  <>
                    New here?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("signup");
                        setError(null);
                      }}
                      className="font-semibold text-kapruka-purple hover:underline"
                    >
                      Create an account
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("signin");
                        setError(null);
                      }}
                      className="font-semibold text-kapruka-purple hover:underline"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
