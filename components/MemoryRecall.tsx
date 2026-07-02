"use client";

import { motion } from "framer-motion";

const easeOut = [0.22, 1, 0.36, 1] as const;

interface MemoryRecallProps {
  /** Warm phrases for the remembered facts the agent used this turn. */
  items: string[];
}

/**
 * Visible memory — a sibling of AgentActivity (same on-brand "visible thinking"
 * surface), but PERSISTENT: small pills, each a gold thread-node + a warm phrase
 * naming a fact from <memory> the agent actually used ("Remembered Amma's nut
 * allergy", "Using your saved Kandy address"). The node ties the recall to the
 * thread narrative — a remembered fact is a stitch the concierge carries
 * forward. Generic over an array of phrases (no OS emoji, per build principles).
 */
export default function MemoryRecall({ items }: MemoryRecallProps) {
  if (items.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.34, ease: easeOut }}
      className="flex flex-wrap gap-1.5"
      aria-label="Remembered for you"
    >
      {items.map((text, i) => (
        <motion.span
          key={`${text}-${i}`}
          initial={{ opacity: 0, scale: 0.9, y: 4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.3, ease: easeOut, delay: 0.06 * i }}
          className="inline-flex items-center gap-1.5 rounded-full border border-kapruka-purple/15 bg-kapruka-purple-soft px-2.5 py-1 text-caption font-medium text-kapruka-purple"
        >
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-kapruka-gold ring-2 ring-kapruka-gold/25"
          />
          <span className="leading-snug">{text}</span>
        </motion.span>
      ))}
    </motion.div>
  );
}
