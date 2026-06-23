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
 * A reusable "visible thinking" surface: renders an ordered list of agent
 * activities as warm, on-brand status lines (Kapruka indigo + gold), never a
 * generic spinner. Data-driven — it takes `{ label, status }[]`, so the same
 * component will later carry memory-recall chips and the reflection step.
 *
 * Each item resolves visually as the next begins or its result lands:
 *  • active → a gently pulsing gold dot + the live label
 *  • done   → a settled indigo check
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

      <ul className="flex flex-col gap-1">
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
                  item.status === "active"
                    ? "text-ink"
                    : item.status === "error"
                      ? "text-muted-text"
                      : "text-muted-text"
                }`}
              >
                {item.label}
              </span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </motion.div>
  );
}

function StatusDot({ status }: { status: Activity["status"] }) {
  if (status === "done") {
    return (
      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-kapruka-purple/10 text-kapruka-purple">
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
        className="h-2.5 w-2.5 shrink-0 rounded-full bg-muted-text/50"
        aria-hidden="true"
      />
    );
  }

  // active — a softly pulsing gold dot, our "thinking" pulse, not a spinner.
  return (
    <motion.span
      className="h-2.5 w-2.5 shrink-0 rounded-full bg-kapruka-gold"
      animate={{ opacity: [0.4, 1, 0.4], scale: [0.85, 1, 0.85] }}
      transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
      aria-hidden="true"
    />
  );
}
