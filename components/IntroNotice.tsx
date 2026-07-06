"use client";

import {
  AnimatePresence,
  motion,
  useDragControls,
  useReducedMotion,
} from "framer-motion";
import { useEffect } from "react";
import BrandMark from "@/components/BrandMark";

/**
 * First-visit intro modal — a partial-screen, brand-led card over a blurred
 * backdrop that introduces the concierge, lists its features concisely, and
 * flags the demo phase. Dismissal is remembered in localStorage (versioned, so
 * a feature update can re-show it by bumping the key). Controlled by the parent
 * (`open`/`onClose`) so the same modal also backs a "What's this?" reopen.
 */
// v2 — bumped for the "Kapruka Genie" rebrand so every browser meets the Genie once.
export const INTRO_SEEN_KEY = "kapruka-intro-seen:v2";

/** Whether this browser has already dismissed the intro. SSR → treat as seen
 *  (render nothing) so first paint matches and there's no flash. */
export function hasSeenIntro(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return Boolean(window.localStorage.getItem(INTRO_SEEN_KEY));
  } catch {
    return false; // private mode — show it (at most once per session via parent)
  }
}

export function markIntroSeen(): void {
  try {
    window.localStorage.setItem(INTRO_SEEN_KEY, "1");
  } catch {
    /* private mode — fine, it just won't persist */
  }
}

const EASE = [0.22, 1, 0.36, 1] as const;

interface Feature {
  Icon: (props: { className?: string }) => JSX.Element;
  title: string;
  body: string;
}

const FEATURES: Feature[] = [
  {
    Icon: BagIcon,
    title: "Shop by chatting",
    body: "Search the real Kapruka catalogue — products, details, prices & delivery.",
  },
  {
    Icon: GiftIcon,
    title: "Gifting mode",
    body: "Find the perfect gift by recipient and occasion, the easy way.",
  },
  {
    Icon: GlobeIcon,
    title: "Speaks your language",
    body: "Chat in English, Sinhala, or Tanglish — whatever feels natural.",
  },
  {
    Icon: TruckIcon,
    title: "Delivery & tracking",
    body: "Check delivery to any city and track your orders, right in the chat.",
  },
  {
    Icon: SparkleIcon,
    title: "Remembers you",
    body: "Saves your preferences for one-tap Magic Checkout when you sign in.",
  },
];

export default function IntroNotice({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const reduce = useReducedMotion();
  // Drag-to-dismiss (mobile sheet) — drag can only start from the grabber.
  const dragControls = useDragControls();

  // Esc closes — same affordance as the backdrop click.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          {/* Blurred, dimmed backdrop — click to dismiss. */}
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="absolute inset-0 cursor-default bg-ink/40 backdrop-blur-md"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="intro-title"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.3, ease: EASE }}
            drag="y"
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.5 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 100 || info.velocity.y > 600) onClose();
            }}
            // Mobile = a bottom sheet (matching the cart/checkout grammar) with
            // the CTA pinned in a footer so "Start shopping" is never below the
            // fold; sm:+ = the centered card. Only the middle section scrolls.
            className="relative z-10 flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-kapruka-line bg-kapruka-card shadow-lift sm:max-h-[90vh] sm:max-w-[28rem] sm:rounded-3xl"
          >
            {/* Grabber — a REAL handle: drag down to dismiss (mobile only). */}
            <div
              aria-hidden
              onPointerDown={(e) => dragControls.start(e)}
              className="flex shrink-0 cursor-grab touch-none justify-center pb-1 pt-2.5 active:cursor-grabbing sm:hidden"
            >
              <span className="h-1 w-9 rounded-full bg-kapruka-line" />
            </div>

            {/* Close X */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Dismiss"
              className="absolute right-3 top-3 z-10 rounded-full p-2.5 text-ink-faint transition-colors hover:bg-kapruka-card-muted hover:text-ink"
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

            {/* Scrollable middle — header, features, disclaimer. On a normal
                phone nothing actually scrolls; this is the safety valve for
                short viewports. */}
            <div className="scroll-soft min-h-0 flex-1 overflow-y-auto px-6 pb-5 pt-4 sm:px-7 sm:pt-7">
            {/* Brand header — circular crest with a hairline gold ring. */}
            <div className="flex flex-col items-center text-center">
              <div className="relative">
                <div
                  aria-hidden
                  className="absolute -inset-3 rounded-full bg-[radial-gradient(closest-side,rgb(var(--kap-gold)/0.2),rgb(var(--kap-purple)/0.08),transparent)] blur-lg"
                />
                <BrandMark className="relative h-14 w-14 rounded-full shadow-soft ring-1 ring-kapruka-gold/40" />
              </div>
              <h2
                id="intro-title"
                className="mt-4 font-display text-heading text-ink sm:text-title"
              >
                Meet Kapruka Genie
              </h2>
              <p className="mt-2 max-w-[22rem] text-balance text-caption leading-relaxed text-ink/75">
                Your personal shopping companion for Kapruka — Sri Lanka&rsquo;s
                largest online store. Just tell it what you need.
              </p>
            </div>

            {/* Features */}
            <ul className="mt-5 flex flex-col gap-3 sm:mt-6 sm:gap-3.5">
              {FEATURES.map((f) => (
                <li key={f.title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-kapruka-purple-soft text-kapruka-purple">
                    <f.Icon className="h-[1.05rem] w-[1.05rem]" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-caption font-semibold text-ink">
                      {f.title}
                    </span>
                    <span className="block text-caption leading-snug text-muted-text">
                      {f.body}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            {/* Demo-phase disclaimer — quiet neutral strip. */}
            <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-kapruka-line bg-kapruka-card-muted px-3.5 py-3 sm:mt-6">
              <InfoIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-text" />
              <p className="text-caption leading-snug text-muted-text">
                <span className="font-semibold text-ink">Demo preview.</span> Orders
                are test-mode only — no real payment is taken and nothing ships.
              </p>
            </div>
            </div>

            {/* Pinned footer — the CTA never scrolls out of reach. */}
            <div className="shrink-0 border-t border-kapruka-line/70 px-6 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 sm:px-7 sm:pb-6">
              <button
                type="button"
                autoFocus
                onClick={onClose}
                className="w-full rounded-xl bg-kapruka-purple py-3 text-caption font-semibold text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover"
              >
                Start shopping
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ── Stroked icons (no emoji, per build principles) ───────────────────────── */
const BASE = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function BagIcon({ className }: { className?: string }) {
  return (
    <svg {...BASE} className={className}>
      <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
    </svg>
  );
}

function GiftIcon({ className }: { className?: string }) {
  return (
    <svg {...BASE} className={className}>
      <path d="M20 12v8H4v-8M2 8h20v4H2zM12 8v12M12 8S10.5 4 8 4a2 2 0 000 4zM12 8s1.5-4 4-4a2 2 0 010 4z" />
    </svg>
  );
}

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg {...BASE} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.5 2.5 15 0 18M12 3c-2.5 2.5-2.5 15 0 18" />
    </svg>
  );
}

function TruckIcon({ className }: { className?: string }) {
  return (
    <svg {...BASE} className={className}>
      <path d="M3 6h11v9H3z" />
      <path d="M14 9h4l3 3v3h-7z" />
      <circle cx="7.5" cy="17.5" r="1.6" />
      <circle cx="17.5" cy="17.5" r="1.6" />
    </svg>
  );
}

function SparkleIcon({ className }: { className?: string }) {
  return (
    <svg {...BASE} className={className}>
      <path d="M11 3l1.7 4.8L17.5 9.5 12.7 11.2 11 16l-1.7-4.8L4.5 9.5l4.8-1.7z" />
      <path d="M18.5 14l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg {...BASE} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}
