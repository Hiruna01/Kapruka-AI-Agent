"use client";

import { motion } from "framer-motion";
import DeliveryDatePicker from "@/components/DeliveryDatePicker";
import { draftMissing, type DraftOrder } from "@/lib/order";
import type { DeliveryResolved } from "@/lib/delivery";

const easeOut = [0.22, 1, 0.36, 1] as const;

/**
 * Magic Checkout (agent path) — the final-stage card rendered in chat when the
 * agent appends [[delivery_calendar]]. It carries the delivery calendar (same
 * DeliveryDatePicker as the panel — picking a date checks availability via
 * /api/delivery) plus a "Place Order" button that creates the pay link.
 *
 * The date ALWAYS goes through this calendar before the pay link. If the customer
 * already gave a date, it's preselected and the picker auto-rechecks it (the
 * picker validates a non-empty initialDate on mount), so they just tap Place
 * Order. The button stays disabled until every field is present AND delivery is
 * confirmed available for the chosen date.
 */
export interface ChatCheckoutState {
  draft: DraftOrder;
  /** Variant id of the first cart line — enables the perishable freshness note. */
  productId?: string;
  /** True once the calendar resolved an available date (gates Place Order). */
  deliveryAvailable: boolean;
  /** Order being placed right now. */
  submitting: boolean;
  /** Order already placed (pay link shown below) — locks the card. */
  placed: boolean;
  onDeliveryResolved: (r: DeliveryResolved | null) => void;
  onPlaceOrder: () => void;
}

export default function FinalizeCheckout({ checkout }: { checkout: ChatCheckoutState }) {
  const { draft, productId, deliveryAvailable, submitting, placed, onDeliveryResolved, onPlaceOrder } =
    checkout;

  const missing = draftMissing(draft);
  const missingNoDate = missing.filter((m) => m !== "delivery date");
  const dateSet = Boolean(draft.delivery.date.trim());
  const canPlace =
    missingNoDate.length === 0 && dateSet && deliveryAvailable && !submitting && !placed;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: easeOut }}
      className="flex w-full max-w-[24rem] flex-col gap-3 rounded-2xl border border-kapruka-line bg-kapruka-card p-4 shadow-soft"
    >
      <div>
        <h4 className="font-display text-subheading text-ink">Confirm your delivery date</h4>
        <p className="mt-0.5 text-caption text-muted-text">
          Pick a date — we&rsquo;ll check availability, then place your order.
        </p>
      </div>

      <DeliveryDatePicker
        key={draft.delivery.city || "nocity"}
        city={draft.delivery.city || undefined}
        productId={productId}
        initialDate={draft.delivery.date || undefined}
        onDeliveryResolved={onDeliveryResolved}
      />

      {placed ? (
        <div className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-caption font-semibold text-emerald-700">
          <CheckIcon /> Order placed — your pay link is below.
        </div>
      ) : (
        <>
          {missingNoDate.length > 0 && (
            <p className="text-micro text-muted-text">
              Still needed before placing: {missingNoDate.join(", ")}.
            </p>
          )}
          <button
            type="button"
            disabled={!canPlace}
            onClick={onPlaceOrder}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-kapruka-gold py-3 text-body font-semibold text-on-gold shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-gold-hover disabled:cursor-not-allowed disabled:bg-kapruka-card-muted disabled:text-muted-text disabled:shadow-none disabled:hover:translate-y-0"
          >
            {submitting ? (
              <>
                <Spinner /> Creating pay link…
              </>
            ) : (
              "Place Order"
            )}
          </button>
          <p className="text-center text-micro text-ink-faint">
            Test mode — a pay link is generated; no payment is taken.
          </p>
        </>
      )}
    </motion.div>
  );
}

function Spinner() {
  return (
    <motion.span
      className="h-4 w-4 rounded-full border-2 border-on-purple/30 border-t-on-purple"
      animate={{ rotate: 360 }}
      transition={{ duration: 0.7, repeat: Infinity, ease: "linear" }}
    />
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}
