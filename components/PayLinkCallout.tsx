"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { CartLine } from "@/lib/cart";
import type { KaprukaOrderResult, KaprukaPrice } from "@/lib/types";
import { formatPrice } from "@/lib/types";

interface PayLinkCalloutProps {
  url: string;
  result?: KaprukaOrderResult | null;
  items?: CartLine[];
  recipientName?: string;
  deliveryCity?: string;
  deliveryDate?: string;
  giftMessage?: string;
  onEditOrder?: () => void;
}

const easeOut = [0.22, 1, 0.36, 1] as const;

const content = {
  hidden: {},
  show: {
    transition: {
      delayChildren: 0.62,
      staggerChildren: 0.075,
    },
  },
};

const line = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: easeOut } },
};

/**
 * Premium receipt-printer reveal for a created Kapruka pay link. It confirms
 * that the pay link is ready, not that payment has succeeded.
 */
export default function PayLinkCallout({
  url,
  result,
  items = [],
  recipientName,
  deliveryCity,
  deliveryDate,
  giftMessage,
  onEditOrder,
}: PayLinkCalloutProps) {
  const reduceMotion = useReducedMotion();
  const currency = result?.summary.currency ?? items[0]?.unitPrice.currency ?? "LKR";
  const total = result
    ? formatPrice({ amount: result.summary.grand_total, currency })
    : null;
  const delivery = [deliveryCity, formatDate(deliveryDate)].filter(Boolean).join(" · ");
  const cleanGiftMessage = giftMessage?.trim();

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease: easeOut }}
      className="w-full max-w-[30rem]"
      aria-label="Pay link invoice"
    >
      <div className="relative mx-auto w-[86%]">
        <div className="relative z-20 h-14 rounded-t-[1.45rem] border border-kapruka-line bg-kapruka-card shadow-soft">
          <div className="absolute inset-x-8 top-2.5 h-1.5 rounded-full bg-kapruka-card-muted ring-1 ring-kapruka-line" />
          <div className="absolute inset-x-6 bottom-0 h-3 rounded-t-2xl bg-kapruka-card-muted shadow-[inset_0_1px_2px_rgb(20_19_28_/_0.12)]" />
          <div className="absolute inset-x-10 bottom-1.5 h-px bg-ink/10" />
        </div>

        <div className="absolute inset-x-8 bottom-0 z-30 h-3 translate-y-1 rounded-b-2xl bg-kapruka-card shadow-[0_7px_14px_rgb(20_19_28_/_0.08)]" />
      </div>

      <motion.div
        initial={reduceMotion ? false : { height: 0 }}
        animate={{ height: "auto" }}
        transition={{
          duration: reduceMotion ? 0 : 1.45,
          delay: reduceMotion ? 0 : 0.14,
          ease: [0.2, 0.9, 0.2, 1],
        }}
        className="relative -mt-2 overflow-hidden px-2 pb-2"
      >
        <div className="pointer-events-none absolute inset-x-2 top-0 z-20 h-9 bg-gradient-to-b from-kapruka-bg via-kapruka-bg/90 to-transparent" />

        <motion.article
          initial={reduceMotion ? false : { y: -72 }}
          animate={{ y: 0 }}
          transition={{
            duration: reduceMotion ? 0 : 1.45,
            delay: reduceMotion ? 0 : 0.14,
            ease: [0.2, 0.9, 0.2, 1],
          }}
          className="relative overflow-visible rounded-t-[1.35rem] border border-kapruka-line bg-[linear-gradient(135deg,rgba(255,255,255,0.98),rgba(248,246,241,0.92)_46%,rgba(255,255,255,0.98)),radial-gradient(circle_at_18%_12%,rgba(61,42,125,0.045),transparent_28%),radial-gradient(circle_at_80%_8%,rgba(245,166,35,0.08),transparent_30%)] px-4 pb-8 pt-4 shadow-card sm:px-5"
        >
          <div
            aria-hidden
            className="absolute inset-x-0 -bottom-[13px] h-[14px] bg-kapruka-card"
            style={{
              clipPath:
                "polygon(0 0, 4% 100%, 8% 0, 12% 100%, 16% 0, 20% 100%, 24% 0, 28% 100%, 32% 0, 36% 100%, 40% 0, 44% 100%, 48% 0, 52% 100%, 56% 0, 60% 100%, 64% 0, 68% 100%, 72% 0, 76% 100%, 80% 0, 84% 100%, 88% 0, 92% 100%, 96% 0, 100% 100%, 100% 0)",
            }}
          />

          <motion.div
            variants={content}
            initial="hidden"
            animate="show"
            className="space-y-4"
          >
            <motion.header variants={line} className="flex items-start gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
              <img
                src="/kapruka-logo.png"
                alt="Kapruka"
                className="h-10 w-10 shrink-0 rounded-xl object-cover ring-1 ring-kapruka-line"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-display text-[1.08rem] font-semibold leading-tight text-ink">
                      Pay link ready
                    </p>
                    <p className="mt-1 max-w-[18rem] text-[0.76rem] leading-snug text-muted-text">
                      Your order is prepared. Continue to Kapruka to complete payment.
                    </p>
                  </div>
                  <span className="rounded-full border border-kapruka-purple/15 bg-kapruka-purple-soft px-2.5 py-1 text-[0.66rem] font-semibold uppercase tracking-wide text-kapruka-purple">
                    Ready
                  </span>
                </div>
                {result?.order_ref && (
                  <p className="mt-2 font-mono text-[0.7rem] text-muted-text">
                    Ref <span className="text-ink">{result.order_ref}</span>
                  </p>
                )}
              </div>
            </motion.header>

            {(recipientName || delivery) && (
              <motion.div
                variants={line}
                className="grid gap-2 rounded-2xl border border-kapruka-line bg-white/48 px-3.5 py-3"
              >
                {recipientName && <MetaRow label="For" value={recipientName} />}
                {delivery && <MetaRow label="Delivery" value={delivery} />}
              </motion.div>
            )}

            {items.length > 0 && (
              <motion.div variants={line} className="space-y-2.5">
                {items.map((item) => (
                  <div
                    key={item.variantId}
                    className="grid grid-cols-[1fr_auto] gap-3 border-b border-kapruka-line/70 pb-2 last:border-b-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-caption font-semibold text-ink">
                        {item.name}
                      </p>
                      <p className="mt-0.5 text-[0.72rem] text-muted-text">
                        Qty {item.qty}
                        {item.variantName ? ` · ${item.variantName}` : ""}
                      </p>
                    </div>
                    <span className="text-caption font-semibold text-ink">
                      {formatPrice(multiply(item.unitPrice, item.qty))}
                    </span>
                  </div>
                ))}
              </motion.div>
            )}

            {cleanGiftMessage && (
              <motion.div
                variants={line}
                className="rounded-2xl border border-kapruka-line bg-white/48 px-3.5 py-3"
              >
                <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-muted-text">
                  Gift message
                </p>
                <p className="mt-1.5 text-caption leading-relaxed text-ink">
                  {cleanGiftMessage}
                </p>
              </motion.div>
            )}

            {result && (
              <motion.div
                variants={line}
                className="space-y-1.5 rounded-2xl border border-kapruka-line bg-white/55 px-3.5 py-3"
              >
                <TotalRow
                  label="Items"
                  value={formatPrice({
                    amount: result.summary.items_total,
                    currency,
                  })}
                />
                <TotalRow
                  label="Delivery"
                  value={formatPrice({
                    amount: result.summary.delivery_fee,
                    currency,
                  })}
                />
                {result.summary.addons_total > 0 && (
                  <TotalRow
                    label="Add-ons"
                    value={formatPrice({
                      amount: result.summary.addons_total,
                      currency,
                    })}
                  />
                )}
                <div className="mt-2 flex items-baseline justify-between border-t border-kapruka-line pt-2">
                  <span className="text-caption font-semibold uppercase tracking-wide text-muted-text">
                    Total
                  </span>
                  <span className="text-[1.25rem] font-bold leading-none text-ink">
                    {total}
                  </span>
                </div>
              </motion.div>
            )}

            <motion.div variants={line} className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-kapruka-purple px-4 py-2.5 text-caption font-semibold text-on-purple transition-colors hover:bg-kapruka-purple-hover"
              >
                Continue to payment
              </a>
              <button
                type="button"
                onClick={onEditOrder}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-kapruka-line bg-white/65 px-4 py-2.5 text-caption font-semibold text-ink transition-colors hover:bg-kapruka-card-muted disabled:cursor-not-allowed disabled:opacity-45"
                disabled={!onEditOrder}
              >
                Edit order
              </button>
            </motion.div>
          </motion.div>
        </motion.article>
      </motion.div>
    </motion.section>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[0.7rem] font-medium uppercase tracking-wide text-muted-text">
        {label}
      </span>
      <span className="text-right text-caption font-semibold text-ink">{value}</span>
    </div>
  );
}

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-caption text-muted-text">{label}</span>
      <span className="text-caption font-semibold text-ink">{value}</span>
    </div>
  );
}

function multiply(price: KaprukaPrice, qty: number): KaprukaPrice {
  return { amount: price.amount * qty, currency: price.currency };
}

function formatDate(value?: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}
