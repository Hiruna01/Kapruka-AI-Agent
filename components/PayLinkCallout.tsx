"use client";

import { motion, useReducedMotion, type Variants } from "framer-motion";
import type { CartLine } from "@/lib/cart";
import type { KaprukaOrderResult, KaprukaPrice } from "@/lib/types";
import { formatPrice } from "@/lib/types";

const easeOut = [0.22, 1, 0.36, 1] as const;

/**
 * The normalized data behind a pay-link docket — both pay-link surfaces (the
 * checkout panel's success view and the in-chat card) adapt their own inputs
 * to this shape and render the SAME `PayDocket`, so the two never drift.
 */
export interface PayDocketView {
  url: string;
  orderRef?: string | null;
  /** Item lines with a pre-computed line total. */
  items: { key: string; name: string; qty: number; detail?: string; lineTotal: KaprukaPrice }[];
  /** One line: "For Amma · Kandy · Jul 6" (already joined). */
  deliveryMeta?: string | null;
  giftMessage?: string | null;
  /** Real totals from create_order; null → a neutral "continue to pay" note. */
  totals?: {
    items: KaprukaPrice;
    delivery: KaprukaPrice;
    addons?: KaprukaPrice | null;
    grand: KaprukaPrice;
  } | null;
  onEditOrder?: () => void;
}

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

/**
 * The checkout panel's pay-link success view — adapts the panel's raw inputs
 * (cart lines + the create_order result) to the shared docket.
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
  const currency = result?.summary.currency ?? items[0]?.unitPrice.currency ?? "LKR";
  const deliveryMeta = [
    recipientName && `For ${recipientName}`,
    deliveryCity,
    formatDate(deliveryDate),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <PayDocket
      view={{
        url,
        orderRef: result?.order_ref ?? null,
        items: items.map((it) => ({
          key: it.variantId,
          name: it.name,
          qty: it.qty,
          detail: it.variantName || undefined,
          lineTotal: multiply(it.unitPrice, it.qty),
        })),
        deliveryMeta: deliveryMeta || null,
        giftMessage: giftMessage?.trim() || null,
        totals: result
          ? {
              items: { amount: result.summary.items_total, currency },
              delivery: { amount: result.summary.delivery_fee, currency },
              addons:
                result.summary.addons_total > 0
                  ? { amount: result.summary.addons_total, currency }
                  : null,
              grand: { amount: result.summary.grand_total, currency },
            }
          : null,
        onEditOrder,
      }}
    />
  );
}

/**
 * "The docket on the thread" — the created-pay-link receipt, and the climax of
 * the Gold Thread narrative: the order the concierge gathered, checked, and is
 * one step from the doorstep. One flat card (the same surface vocabulary as the
 * tracking card), with a vertical gold thread down the left margin connecting
 * three nodes — Order → Delivery → Payment — the exact grammar AgentActivity
 * and the delivery timeline already speak. The only gold FILL on screen is the
 * pay CTA. It confirms the pay link is ready, not that payment has succeeded.
 *
 * Motion: one orchestrated arrival under half a second — the card fades up,
 * the thread draws itself once, sections stagger in behind it. Reduced motion
 * renders everything settled.
 */
export function PayDocket({ view }: { view: PayDocketView }) {
  const reduce = useReducedMotion();
  const { url, orderRef, items, deliveryMeta, giftMessage, totals, onEditOrder } = view;

  const hasOrder = items.length > 0;
  const hasDelivery = Boolean(deliveryMeta || giftMessage);

  const container: Variants = {
    hidden: {},
    show: {
      transition: {
        delayChildren: reduce ? 0 : 0.15,
        staggerChildren: reduce ? 0 : 0.08,
      },
    },
  };
  const row: Variants = {
    hidden: reduce ? { opacity: 0 } : { opacity: 0, y: 8 },
    show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: easeOut } },
  };

  return (
    <motion.section
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease: easeOut }}
      aria-label="Order summary and pay link"
      className="kap-card w-full max-w-[24rem] p-4 sm:p-5"
    >
      <motion.div variants={container} initial="hidden" animate="show">
        {/* Header — the section moment. The title carries the state; no badge. */}
        <motion.header variants={row}>
          <p className="font-display text-body-lg font-semibold leading-tight text-ink">
            Pay link ready
          </p>
          {orderRef && (
            <p className="mt-1 font-mono text-micro tabular-nums text-muted-text">
              Ref <span className="text-ink">{orderRef}</span>
            </p>
          )}
        </motion.header>

        {/* The docket — a vertical gold thread connects Order → Delivery →
            Payment. Grid: a 16px node column + content. */}
        <div className="relative mt-4">
          {/* The thread — draws itself once, top to bottom. */}
          <motion.span
            aria-hidden
            initial={reduce ? { scaleY: 1 } : { scaleY: 0 }}
            animate={{ scaleY: 1 }}
            transition={{ duration: reduce ? 0 : 0.55, delay: reduce ? 0 : 0.15, ease: easeOut }}
            style={{ originY: 0 }}
            className="absolute bottom-3 left-2 top-1 w-[2px] -translate-x-1/2 rounded-full bg-gradient-to-b from-kapruka-gold/70 via-kapruka-gold/45 to-kapruka-gold/70"
          />

          <div className="relative flex flex-col gap-4">
            {hasOrder && (
              <ThreadSection label="Order" row={row}>
                <div className="flex flex-col gap-2">
                  {items.map((item) => (
                    <div
                      key={item.key}
                      className="grid grid-cols-[1fr_auto] items-baseline gap-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-caption font-medium text-ink">
                          {item.name}
                        </p>
                        <p className="mt-0.5 text-micro text-muted-text">
                          Qty {item.qty}
                          {item.detail ? ` · ${item.detail}` : ""}
                        </p>
                      </div>
                      <span className="text-caption font-semibold tabular-nums text-ink">
                        {formatPrice(item.lineTotal)}
                      </span>
                    </div>
                  ))}
                </div>
              </ThreadSection>
            )}

            {hasDelivery && (
              <ThreadSection label="Delivery" row={row}>
                {deliveryMeta && (
                  <p className="text-caption leading-snug text-ink">{deliveryMeta}</p>
                )}
                {giftMessage && (
                  // The gift note — the docket's one flourish, set like a
                  // handwritten card (serif italic, a sanctioned serif moment).
                  <p className="mt-1.5 font-display text-caption italic leading-relaxed text-ink/80">
                    &ldquo;{giftMessage}&rdquo;
                  </p>
                )}
              </ThreadSection>
            )}

            <ThreadSection label="Payment" row={row} emphasis>
              {totals ? (
                <div className="flex flex-col gap-1.5">
                  <TotalRow label="Items" value={formatPrice(totals.items)} />
                  <TotalRow label="Delivery" value={formatPrice(totals.delivery)} />
                  {totals.addons && (
                    <TotalRow label="Add-ons" value={formatPrice(totals.addons)} />
                  )}
                  <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-kapruka-line pt-2">
                    <span className="text-overline uppercase text-muted-text">Total</span>
                    <span className="text-price tabular-nums text-ink">
                      {formatPrice(totals.grand)}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-caption leading-snug text-muted-text">
                  Your order is prepared — continue to Kapruka to complete payment.
                </p>
              )}
            </ThreadSection>
          </div>
        </div>

        {/* Actions — the app's ONE gold-filled moment: money is about to move. */}
        <motion.div variants={row} className="mt-5 flex flex-col gap-2">
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-kapruka-gold px-4 py-2.5 text-caption font-semibold text-on-gold shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-gold-hover"
          >
            Continue to payment
          </a>
          <button
            type="button"
            onClick={onEditOrder}
            disabled={!onEditOrder}
            className="inline-flex min-h-10 w-full items-center justify-center rounded-xl border border-kapruka-line bg-kapruka-card px-4 py-2 text-caption font-semibold text-ink transition-colors hover:bg-kapruka-card-muted disabled:cursor-not-allowed disabled:opacity-45"
          >
            Edit order
          </button>
          <p className="text-center text-micro text-ink-faint">
            Test mode — no payment is taken.
          </p>
        </motion.div>
      </motion.div>
    </motion.section>
  );
}

/** One node on the thread + its labelled content. The node's card-colored ring
 *  masks the thread behind it; the Payment node is emphasised (the destination). */
function ThreadSection({
  label,
  emphasis = false,
  row,
  children,
}: {
  label: string;
  emphasis?: boolean;
  row: Variants;
  children: React.ReactNode;
}) {
  return (
    <motion.div variants={row} className="grid grid-cols-[1rem_1fr] gap-x-3">
      <span className="z-10 grid h-4 w-4 place-items-center self-start" aria-hidden="true">
        <span
          className={
            emphasis
              ? "h-3 w-3 rounded-full bg-kapruka-gold ring-2 ring-kapruka-card"
              : "h-2.5 w-2.5 rounded-full bg-kapruka-gold/90 ring-2 ring-kapruka-card"
          }
        />
      </span>
      <div className="min-w-0">
        <p className="text-overline uppercase text-ink-faint">{label}</p>
        <div className="mt-1.5">{children}</div>
      </div>
    </motion.div>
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

function multiply(price: KaprukaPrice, qty: number): KaprukaPrice {
  return { amount: price.amount * qty, currency: price.currency };
}

export function formatDate(value?: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}
