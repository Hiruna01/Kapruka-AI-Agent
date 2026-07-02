"use client";

import { motion, useReducedMotion } from "framer-motion";

/**
 * The gold thread — the brand's signature accent. A hairline gold rule that
 * draws itself once on arrival (never loops), marking the path from wish to
 * doorstep: under the welcome greeting, at section moments, and (later) along
 * the delivery timeline. Reduced motion renders it already drawn.
 */
interface SectionRuleProps {
  /** Width/margin classes; defaults to a short centered flourish. */
  className?: string;
  /** Delay (s) before the draw starts — for staggered cascades. */
  delay?: number;
}

export default function SectionRule({
  className = "h-px w-16",
  delay = 0,
}: SectionRuleProps) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      aria-hidden
      initial={reduce ? { opacity: 1, scaleX: 1 } : { opacity: 0, scaleX: 0 }}
      animate={{ opacity: 1, scaleX: 1 }}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }}
      className={`kap-thread ${className}`}
    />
  );
}
