"use client";

import { motion, useReducedMotion, type Variants } from "framer-motion";
import type { ChatPayLinkData } from "@/lib/types";
import { formatPrice } from "@/lib/types";

const easeOut = [0.22, 1, 0.36, 1] as const;

interface ChatPayLinkCardProps {
  data: ChatPayLinkData;
  /** Reopen the editable checkout panel. Hidden when not provided. */
  onEditOrder?: () => void;
}

/**
 * The in-chat pay-link card shown after an agent-led checkout. Clean and minimal
 * to match the delivery-calendar card (same width, border, surface) — all
 * sans-serif. Shows the order summary (items + totals) and the payment CTA, with
 * a soft staggered reveal (honours reduced motion).
 */
export default function ChatPayLinkCard({ data, onEditOrder }: ChatPayLinkCardProps) {
  const reduce = useReducedMotion();
  const currency = data.currency;
  const meta = [data.deliveryCity, formatDate(data.deliveryDate)].filter(Boolean).join(" · ");

  const container: Variants = {
    hidden: {},
    show: {
      transition: { delayChildren: reduce ? 0 : 0.1, staggerChildren: reduce ? 0 : 0.055 },
    },
  };
  const item: Variants = {
    hidden: reduce ? { opacity: 0 } : { opacity: 0, y: 8 },
    show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: easeOut } },
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: easeOut }}
      aria-label="Pay link"
      className="flex w-full max-w-[24rem] flex-col rounded-2xl border border-kapruka-line bg-kapruka-card p-4 shadow-soft"
    >
      <motion.div variants={container} initial="hidden" animate="show" className="flex flex-col gap-4">
        {/* Header */}
        <motion.div variants={item} className="flex items-center gap-3">
          <SuccessBadge reduce={Boolean(reduce)} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[1.02rem] font-semibold tracking-tight text-ink">
                Order confirmed
              </h4>
              <span className="shrink-0 rounded-full bg-kapruka-purple-soft px-2.5 py-1 text-[0.62rem] font-semibold uppercase tracking-wide text-kapruka-purple">
                Ready
              </span>
            </div>
            <p className="mt-0.5 text-[0.74rem] tracking-wide text-muted-text">
              Ref <span className="text-ink">{data.orderRef}</span>
            </p>
          </div>
        </motion.div>

        {/* Delivery meta */}
        {(data.recipientName || meta) && (
          <motion.div
            variants={item}
            className="flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-xl bg-kapruka-card-muted px-3 py-2 text-caption"
          >
            {data.recipientName && (
              <span className="font-semibold text-ink">{data.recipientName}</span>
            )}
            {data.recipientName && meta && <span className="text-ink-faint">·</span>}
            {meta && <span className="text-muted-text">{meta}</span>}
          </motion.div>
        )}

        {/* Items */}
        {data.items.length > 0 && (
          <motion.ul variants={item} className="flex flex-col gap-2.5">
            {data.items.map((it, i) => (
              <li key={i} className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-6 min-w-6 place-items-center rounded-lg bg-kapruka-purple-soft px-1.5 text-[0.7rem] font-semibold text-kapruka-purple">
                    {it.qty}
                  </span>
                  <span className="truncate text-caption text-ink">{it.name}</span>
                </div>
                <span className="shrink-0 text-caption font-semibold tabular-nums text-ink">
                  {formatPrice({ amount: it.lineTotal, currency })}
                </span>
              </li>
            ))}
          </motion.ul>
        )}

        {/* Totals */}
        <motion.div variants={item} className="flex flex-col gap-1.5 border-t border-kapruka-line pt-3.5">
          <TotalRow label="Items" value={formatPrice({ amount: data.itemsTotal, currency })} />
          <TotalRow label="Delivery" value={formatPrice({ amount: data.deliveryFee, currency })} />
          {data.addonsTotal > 0 && (
            <TotalRow label="Add-ons" value={formatPrice({ amount: data.addonsTotal, currency })} />
          )}
          <div className="mt-0.5 flex items-baseline justify-between">
            <span className="text-caption font-semibold text-ink">Total</span>
            <span className="text-[1.3rem] font-bold tabular-nums leading-none text-ink">
              {formatPrice({ amount: data.grandTotal, currency })}
            </span>
          </div>
        </motion.div>

        {/* Actions */}
        <motion.div variants={item} className="flex flex-col gap-2">
          <a
            href={data.url}
            target="_blank"
            rel="noreferrer"
            className="bg-kap-gradient group flex min-h-[2.85rem] w-full items-center justify-center gap-2 rounded-xl text-body font-semibold text-on-purple shadow-glow transition-transform hover:-translate-y-0.5"
          >
            Continue to payment
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </a>
          {onEditOrder && (
            <button
              type="button"
              onClick={onEditOrder}
              className="min-h-[2.5rem] w-full rounded-xl border border-kapruka-line text-caption font-semibold text-ink transition-colors hover:bg-kapruka-card-muted"
            >
              Edit order
            </button>
          )}
          <p className="text-center text-[0.7rem] text-ink-faint">
            Test mode — a pay link is generated; no payment is taken.
          </p>
        </motion.div>
      </motion.div>
    </motion.section>
  );
}

/** Animated emerald success badge — a spring pop with a drawn checkmark. */
function SuccessBadge({ reduce }: { reduce: boolean }) {
  return (
    <motion.span
      initial={reduce ? { opacity: 0 } : { scale: 0 }}
      animate={reduce ? { opacity: 1 } : { scale: 1 }}
      transition={
        reduce ? { duration: 0.2 } : { type: "spring", stiffness: 360, damping: 17, delay: 0.08 }
      }
      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <motion.path
          d="M20 6L9 17l-5-5"
          initial={reduce ? { pathLength: 1 } : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: reduce ? 0 : 0.4, delay: reduce ? 0 : 0.28, ease: easeOut }}
        />
      </svg>
    </motion.span>
  );
}

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-caption text-muted-text">{label}</span>
      <span className="text-caption font-semibold tabular-nums text-ink">{value}</span>
    </div>
  );
}

function formatDate(value?: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}
