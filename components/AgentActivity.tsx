"use client";

import { AnimatePresence, motion } from "framer-motion";
import type { Activity } from "@/lib/types";

const easeOut = [0.22, 1, 0.36, 1] as const;

interface AgentActivityProps {
  /** The ordered activity steps for this turn (search → check delivery → …). */
  items: Activity[];
  /** Optional lead-in label; defaults to a warm, on-brand one. */
  title?: string;
}

/**
 * A reusable "visible thinking" surface — the gold thread's home. While the
 * concierge works, a hairline gold thread draws itself down the step column and
 * each activity (search → check delivery → compose) sits on it as a node.
 * Data-driven — it takes `{ label, status }[]`, so the same surface carries
 * the reflection step too.
 *
 * Each item resolves visually as the next begins or its result lands:
 *  • active → a gently pulsing gold node + the live label
 *  • done   → a settled purple check
 *  • error  → a muted warning dot
 */
export default function AgentActivity({ items, title }: AgentActivityProps) {
  if (items.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.3, ease: easeOut }}
      className="kap-card flex flex-col gap-1.5 rounded-2xl rounded-bl-lg px-3.5 py-3"
      aria-live="polite"
    >
      <span className="text-overline uppercase tracking-wide text-ink-faint">
        {title ?? "Working on it"}
      </span>

      <div className="relative">
        {/* The thread — draws itself once down the node column as work begins. */}
        {items.length > 1 && (
          <motion.span
            aria-hidden
            initial={{ scaleY: 0 }}
            animate={{ scaleY: 1 }}
            transition={{ duration: 0.5, ease: easeOut }}
            style={{ originY: 0 }}
            className="absolute bottom-2.5 left-2 top-2.5 w-[2px] -translate-x-1/2 rounded-full bg-gradient-to-b from-kapruka-gold/70 via-kapruka-gold/45 to-kapruka-gold/15"
          />
        )}
        <ul className="relative flex flex-col gap-1.5">
          <AnimatePresence initial={false}>
            {items.map((item) => (
              <motion.li
                key={item.id}
                layout
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.28, ease: easeOut }}
                className="flex items-center gap-2.5"
              >
                <StatusDot status={item.status} />
                <span
                  className={`text-caption leading-snug ${
                    item.status === "active" ? "text-ink" : "text-muted-text"
                  }`}
                >
                  {item.label}
                </span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>
    </motion.div>
  );
}

/** A node on the thread — every state renders inside the same 16px column so
 *  the markers line up on the rail. Solid fills mask the thread behind them. */
function StatusDot({ status }: { status: Activity["status"] }) {
  if (status === "done") {
    return (
      <span className="z-10 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-kapruka-purple text-on-purple">
        <svg
          viewBox="0 0 24 24"
          className="h-2.5 w-2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 6L9 17l-5-5" />
        </svg>
      </span>
    );
  }

  if (status === "error") {
    return (
      <span
        className="z-10 grid h-4 w-4 shrink-0 place-items-center"
        aria-hidden="true"
      >
        <span className="h-2.5 w-2.5 rounded-full bg-muted-text/50 ring-2 ring-kapruka-card" />
      </span>
    );
  }

  // active — a softly pulsing gold node on the thread, not a spinner.
  return (
    <span className="z-10 grid h-4 w-4 shrink-0 place-items-center" aria-hidden="true">
      <motion.span
        className="h-2.5 w-2.5 rounded-full bg-kapruka-gold ring-2 ring-kapruka-card"
        animate={{ opacity: [0.4, 1, 0.4], scale: [0.85, 1, 0.85] }}
        transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
      />
    </span>
  );
}
