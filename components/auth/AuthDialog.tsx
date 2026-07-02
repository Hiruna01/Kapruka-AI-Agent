"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/components/auth/AuthProvider";
import { isValidPhone } from "@/lib/order";

type Mode = "signin" | "signup";

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Email + password sign-in / sign-up modal. Sign-up additionally collects the
 * shopper's name + Sri Lankan mobile, saved to their customer_profile so the
 * concierge can greet them and prefill checkout. Portalled to <body> so it floats
 * above the three-pane shell. Auth is optional; closing returns to anonymous.
 */
export default function AuthDialog({ open, onClose }: AuthDialogProps) {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<Mode>("signin");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"form" | null>(null);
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
    setError(null);
    setNotice(null);

    // Sign-up needs a name + a real SL mobile before we hit the network.
    if (mode === "signup") {
      if (!fullName.trim()) {
        setError("Please enter your name.");
        return;
      }
      if (!isValidPhone(phone)) {
        setError("Please enter a valid Sri Lankan mobile (e.g. 0771234567).");
        return;
      }
    }

    setBusy("form");
    const { error } =
      mode === "signin"
        ? await signIn(email.trim(), password)
        : await signUp(email.trim(), password, {
            fullName: fullName.trim(),
            phone: phone.replace(/[\s-]/g, ""),
          });
    setBusy(null);
    if (error) {
      setError(error);
      return;
    }
    // Email confirmation is disabled for this project, so a successful signUp
    // returns a live session immediately — onAuthStateChange flips the UI to
    // signed-in. Just close; the welcome state reflects the new account.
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

              <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
                {mode === "signup" && (
                  <>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                        Full name
                      </span>
                      <input
                        type="text"
                        required
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Dulith Herath"
                        className="rounded-xl border border-kapruka-line bg-kapruka-card-muted px-3.5 py-2.5 text-caption text-ink outline-none transition-colors focus:border-kapruka-purple/40"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-ink-faint">
                        Mobile number
                      </span>
                      <input
                        type="tel"
                        required
                        autoComplete="tel"
                        inputMode="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="07X XXX XXXX"
                        className="rounded-xl border border-kapruka-line bg-kapruka-card-muted px-3.5 py-2.5 text-caption text-ink outline-none transition-colors focus:border-kapruka-purple/40"
                      />
                    </label>
                  </>
                )}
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
                  className="mt-1 flex w-full items-center justify-center rounded-xl bg-kapruka-purple px-4 py-2.5 text-caption font-bold text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover disabled:opacity-60 disabled:hover:translate-y-0"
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
