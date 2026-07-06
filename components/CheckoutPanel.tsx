"use client";

import { AnimatePresence, motion, useDragControls } from "framer-motion";
import { useEffect, useState } from "react";
import type { CartLine } from "@/lib/cart";
import type { KaprukaCurrency, KaprukaOrderResult } from "@/lib/types";
import { formatPrice } from "@/lib/types";
import {
  canonicalCity,
  draftMissing,
  isCakeProduct,
  isValidPhone,
  orderErrorInfo,
  type DeliveryCity,
  type DraftOrder,
  type LocationType,
  type OrderError,
  type OrderField,
} from "@/lib/order";
import type { DeliveryResolved } from "@/lib/delivery";
import DeliveryDatePicker from "@/components/DeliveryDatePicker";
import PayLinkCallout from "@/components/PayLinkCallout";

const easeOut = [0.22, 1, 0.36, 1] as const;
const LOCATION_TYPES: LocationType[] = ["house", "apartment", "office", "other"];

interface CheckoutPanelProps {
  open: boolean;
  draft: DraftOrder;
  /** Live cart, for item display (name, price, cake detection). */
  cart: CartLine[];
  subtotal: number;
  currency: KaprukaCurrency;
  /** Delivery fee once the picker resolves a real one; null otherwise. */
  deliveryFee: number | null;
  /** What a one-tap prefill filled (e.g. "Prefilled Amma's name, phone, address").
   *  Null when nothing was prefilled. Drives the "🧠 Prefilled …" chip. */
  prefillSummary?: string | null;
  /** True when the signed-in shopper has saved defaults worth filling into this
   *  order (drives the "Use my saved details" button). */
  canUseSavedInfo?: boolean;
  /** Fill the form from the shopper's saved profile (name/phone/address/city). */
  onUseSavedInfo?: () => void;
  submitting: boolean;
  result: KaprukaOrderResult | null;
  orderError: OrderError | null;
  onClose: () => void;
  /** The single write path — form + agent both flow through this in the parent. */
  onField: (field: OrderField, value: string) => void;
  onIcing: (productId: string, text: string) => void;
  onDeliveryResolved: (r: DeliveryResolved | null) => void;
  onSubmit: () => void;
  onEditOrder: () => void;
}

const section = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: easeOut } },
};

export default function CheckoutPanel({
  open,
  draft,
  cart,
  subtotal,
  currency,
  deliveryFee,
  prefillSummary,
  canUseSavedInfo,
  onUseSavedInfo,
  submitting,
  result,
  orderError,
  onClose,
  onField,
  onIcing,
  onDeliveryResolved,
  onSubmit,
  onEditOrder,
}: CheckoutPanelProps) {
  const [cityMatches, setCityMatches] = useState<DeliveryCity[]>([]);
  const [cityFocused, setCityFocused] = useState(false);
  // Drag-to-dismiss (mobile sheet) — drag can only start from the grabber.
  const dragControls = useDragControls();

  // Debounced server-side city search — the MCP needs a query (no full list),
  // so we look up matches as the user types.
  useEffect(() => {
    const q = draft.delivery.city.trim();
    if (q.length < 2) {
      setCityMatches([]);
      return;
    }
    const t = setTimeout(() => {
      fetch(`/api/cities?q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((d: { cities?: DeliveryCity[] }) => {
          if (Array.isArray(d.cities)) setCityMatches(d.cities);
        })
        .catch(() => undefined);
    }, 220);
    return () => clearTimeout(t);
  }, [draft.delivery.city]);

  const cityTyped = draft.delivery.city.trim();
  const cityCanonical = canonicalCity(draft.delivery.city, cityMatches);
  const suggestions = cityCanonical ? [] : cityMatches.slice(0, 8);

  const missing = draftMissing(draft);
  // Only allow submit once everything's present AND the city is canonical.
  const canSubmit =
    missing.length === 0 && Boolean(cityCanonical) && !submitting && !result;

  const errField = orderError ? orderErrorInfo(orderError).field : null;
  const phoneBad =
    draft.recipient.phone.trim().length > 0 && !isValidPhone(draft.recipient.phone);

  const productIdForDelivery = cart[0]?.variantId;

  // Offer the "use my saved details" button only when there's saved data AND at
  // least one of the fields it fills is still blank — no point once it's all in.
  const someFieldEmpty =
    !draft.recipient.name.trim() ||
    !draft.recipient.phone.trim() ||
    !draft.delivery.address.trim() ||
    !draft.delivery.city.trim();
  const showSavedInfo = Boolean(canUseSavedInfo && onUseSavedInfo && someFieldEmpty);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[60] bg-kapruka-purple-deep/30 backdrop-blur-sm"
          />
          <motion.aside
            initial={{ opacity: 0, y: 36 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 36 }}
            transition={{ duration: 0.35, ease: easeOut }}
            drag="y"
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.5 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 100 || info.velocity.y > 600) onClose();
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Checkout"
            className="fixed inset-x-0 bottom-0 z-[60] flex max-h-[92vh] flex-col rounded-t-3xl bg-kapruka-card shadow-lift sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[31rem] sm:max-w-[96vw] sm:rounded-none sm:rounded-l-3xl"
          >
            {/* Grabber — a REAL handle: drag down to dismiss (mobile only;
                side panel from sm:). touch-none keeps the gesture off the page. */}
            <div
              aria-hidden
              onPointerDown={(e) => dragControls.start(e)}
              className="flex shrink-0 cursor-grab touch-none justify-center pb-1 pt-2.5 active:cursor-grabbing sm:hidden"
            >
              <span className="h-1 w-9 rounded-full bg-kapruka-line" />
            </div>

            {/* Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-kapruka-line px-5 py-3.5 sm:py-4">
              <h2 className="font-display text-heading text-ink">Checkout</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close checkout"
                className="flex h-9 w-9 items-center justify-center rounded-full text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-ink"
              >
                <CloseIcon />
              </button>
            </div>

            {result ? (
              <OrderSuccess
                result={result}
                cart={cart}
                draft={draft}
                onClose={onClose}
                onEditOrder={onEditOrder}
              />
            ) : (
              <>
                <div className="scroll-soft flex-1 space-y-6 overflow-y-auto px-5 py-5">
                  {prefillSummary && (
                    // A memory recall, so it speaks MemoryRecall's grammar: a
                    // gold thread-node dot + warm phrase (no OS emoji).
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-kapruka-purple/15 bg-kapruka-purple-soft px-2.5 py-1 text-caption font-medium text-kapruka-purple">
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-kapruka-gold ring-2 ring-kapruka-gold/25"
                      />
                      <span className="leading-snug">{prefillSummary}</span>
                    </span>
                  )}

                  {/* One-tap: fill the whole form from the shopper's saved profile.
                      Purple (interactive control) — gold stays reserved for the
                      pay CTA. Hides once every field it fills is present. */}
                  {showSavedInfo && (
                    <motion.button
                      type="button"
                      onClick={onUseSavedInfo}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.3, ease: easeOut }}
                      className="group flex w-full items-center gap-3 rounded-2xl border border-kapruka-purple/25 bg-kapruka-purple-soft/50 px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-kapruka-purple/40 hover:bg-kapruka-purple-soft hover:shadow-soft"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-kapruka-purple text-on-purple">
                        <BoltIcon />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-caption font-semibold text-ink">
                          Use my saved details
                        </span>
                        <span className="block text-[0.72rem] text-muted-text">
                          Fill your name, phone, address &amp; city
                        </span>
                      </span>
                      <span
                        aria-hidden
                        className="text-kapruka-purple transition-transform group-hover:translate-x-0.5"
                      >
                        <ArrowIcon />
                      </span>
                    </motion.button>
                  )}

                  {/* Items */}
                  <Section title="Items" flagged={errField === "cart"}>
                    {cart.length === 0 ? (
                      <p className="text-caption text-muted-text">
                        Your bag is empty — add an item to check out.
                      </p>
                    ) : (
                      <ul className="space-y-3">
                        {cart.map((line) => {
                          const item = draft.cart.find(
                            (i) => i.product_id === line.variantId,
                          );
                          const cake = isCakeProduct(line.variantId);
                          return (
                            <li key={line.variantId} className="flex flex-col gap-2">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-caption text-ink">
                                  {line.name}
                                  {line.variantName ? ` · ${line.variantName}` : ""}
                                </span>
                                <span className="shrink-0 text-caption text-muted-text">
                                  × {line.qty}
                                </span>
                              </div>
                              {cake && (
                                <input
                                  value={item?.icing_text ?? ""}
                                  maxLength={120}
                                  onChange={(e) =>
                                    onIcing(line.variantId, e.target.value)
                                  }
                                  placeholder="Icing message (optional, cakes only)"
                                  className={inputCls}
                                />
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </Section>

                  {/* Recipient */}
                  <Section title="Recipient" flagged={errField === "recipient"}>
                    <Field label="Name">
                      <input
                        value={draft.recipient.name}
                        onChange={(e) => onField("recipient.name", e.target.value)}
                        placeholder="Who's receiving this?"
                        className={inputCls}
                      />
                    </Field>
                    <Field label="Phone">
                      <input
                        value={draft.recipient.phone}
                        onChange={(e) => onField("recipient.phone", e.target.value)}
                        placeholder="07X XXX XXXX or +947X XXX XXXX"
                        inputMode="tel"
                        className={`${inputCls} ${phoneBad ? "border-red-300" : ""}`}
                      />
                      {phoneBad && (
                        <p className="mt-1 text-[0.72rem] text-red-600">
                          Use a Sri Lankan mobile: 07XXXXXXXX or +947XXXXXXXX.
                        </p>
                      )}
                    </Field>
                  </Section>

                  {/* Delivery */}
                  <Section title="Delivery" flagged={errField === "city" || errField === "date"}>
                    <Field label="Street address">
                      <input
                        value={draft.delivery.address}
                        onChange={(e) => onField("delivery.address", e.target.value)}
                        placeholder="House / street, area"
                        className={inputCls}
                      />
                    </Field>

                    <Field label="City">
                      <div className="relative">
                        <input
                          value={draft.delivery.city}
                          onChange={(e) => onField("delivery.city", e.target.value)}
                          onFocus={() => setCityFocused(true)}
                          onBlur={() => setTimeout(() => setCityFocused(false), 120)}
                          placeholder="Start typing a city…"
                          className={`${inputCls} ${
                            cityTyped && !cityCanonical ? "border-kapruka-gold/60" : ""
                          }`}
                        />
                        {cityFocused && suggestions.length > 0 && (
                          <ul className="scroll-soft absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-kapruka-line bg-kapruka-card py-1 shadow-lift">
                            {suggestions.map((c) => (
                              <li key={c.name}>
                                <button
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    onField("delivery.city", c.name);
                                    setCityFocused(false);
                                  }}
                                  className="block w-full px-3 py-1.5 text-left text-caption text-ink hover:bg-kapruka-purple-soft"
                                >
                                  {c.name}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      {cityTyped && !cityCanonical ? (
                        <p className="mt-1 text-[0.72rem] text-kapruka-gold-hover">
                          Pick a city from the list so we can confirm delivery.
                        </p>
                      ) : cityCanonical ? (
                        <p className="mt-1 text-[0.72rem] text-emerald-700">
                          ✓ {cityCanonical} — deliverable
                        </p>
                      ) : null}
                    </Field>

                    <Field label="Delivery date">
                      <DeliveryDatePicker
                        key={cityCanonical ?? "nocity"}
                        city={cityCanonical ?? undefined}
                        productId={productIdForDelivery}
                        initialDate={draft.delivery.date || undefined}
                        onDeliveryResolved={onDeliveryResolved}
                      />
                    </Field>

                    <Field label="Location type">
                      <div className="flex flex-wrap gap-2">
                        {LOCATION_TYPES.map((t) => {
                          const on = draft.delivery.location_type === t;
                          return (
                            <button
                              key={t}
                              type="button"
                              onClick={() => onField("delivery.location_type", t)}
                              className={`rounded-full border px-3.5 py-1.5 text-caption font-medium capitalize transition-all ${
                                on
                                  ? "border-kapruka-purple bg-kapruka-purple text-on-purple"
                                  : "border-kapruka-line bg-kapruka-card text-ink hover:border-kapruka-purple/40"
                              }`}
                            >
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    </Field>

                    <Field label="Instructions (optional)">
                      <input
                        value={draft.delivery.instructions ?? ""}
                        onChange={(e) => onField("delivery.instructions", e.target.value)}
                        placeholder="Gate code, landmark, preferred time…"
                        className={inputCls}
                      />
                    </Field>
                  </Section>

                  {/* Sender */}
                  <Section title="From you (sender)">
                    <Field label="Your name">
                      <input
                        value={draft.sender.name}
                        onChange={(e) => onField("sender.name", e.target.value)}
                        placeholder="Shown on the gift card"
                        className={inputCls}
                      />
                    </Field>
                    <label className="flex items-center gap-2.5 text-caption text-ink">
                      <input
                        type="checkbox"
                        checked={draft.sender.anonymous}
                        onChange={(e) =>
                          onField("sender.anonymous", String(e.target.checked))
                        }
                        className="h-4 w-4 accent-kapruka-purple"
                      />
                      Send anonymously (card shows &ldquo;Anonymous&rdquo;)
                    </label>
                  </Section>

                  {/* Gift message */}
                  <Section title="Gift message (optional)">
                    <textarea
                      value={draft.gift_message ?? ""}
                      maxLength={300}
                      rows={3}
                      onChange={(e) => onField("gift_message", e.target.value)}
                      placeholder="A short note to include…"
                      className={`${inputCls} resize-none`}
                    />
                    <p className="mt-1 text-right text-[0.7rem] text-ink-faint">
                      {(draft.gift_message ?? "").length}/300
                    </p>
                  </Section>
                </div>

                {/* Footer: totals + confirmation gate */}
                <div className="shrink-0 space-y-3 border-t border-kapruka-line bg-kapruka-card px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 sm:pb-4">
                  <div className="space-y-1">
                    <Row label="Subtotal" value={formatPrice({ amount: subtotal, currency })} />
                    <Row
                      label="Delivery"
                      value={
                        deliveryFee != null
                          ? formatPrice({ amount: deliveryFee, currency })
                          : "Calculated at checkout"
                      }
                      muted={deliveryFee == null}
                    />
                  </div>

                  {orderError && (
                    <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-caption text-red-700">
                      <span aria-hidden>✕</span>
                      <span>{orderErrorInfo(orderError).message}</span>
                    </div>
                  )}

                  {!canSubmit && missing.length > 0 && !orderError && (
                    <p className="text-micro text-muted-text">
                      Still needed: {missing.join(", ")}.
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={onSubmit}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-kapruka-gold py-3.5 text-body font-semibold text-on-gold shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-gold-hover disabled:cursor-not-allowed disabled:bg-kapruka-card-muted disabled:text-muted-text disabled:shadow-none disabled:hover:translate-y-0"
                  >
                    {submitting ? (
                      <>
                        <Spinner /> Creating pay link…
                      </>
                    ) : (
                      "Create pay link"
                    )}
                  </button>
                  <p className="text-center text-micro text-ink-faint">
                    Test mode — a pay link is generated; no payment is taken.
                  </p>
                </div>
              </>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

const inputCls =
  "w-full rounded-xl border border-kapruka-line bg-kapruka-card px-3 py-2 text-body text-ink outline-none transition-colors placeholder:text-ink-faint focus:border-kapruka-purple/40";

function Section({
  title,
  flagged,
  children,
}: {
  title: string;
  flagged?: boolean;
  children: React.ReactNode;
}) {
  return (
    <motion.section
      variants={section}
      initial="hidden"
      animate="show"
      className={`space-y-3 rounded-2xl border p-4 ${
        flagged ? "border-red-300 bg-red-50/40" : "border-kapruka-line bg-kapruka-card"
      }`}
    >
      <h3 className="text-caption font-semibold uppercase tracking-wide text-muted-text">
        {title}
      </h3>
      {children}
    </motion.section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1 block text-[0.75rem] font-medium text-muted-text">
        {label}
      </span>
      {children}
    </div>
  );
}

function Row({
  label,
  value,
  muted,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-caption text-muted-text">{label}</span>
      <span className={`text-caption font-semibold ${muted ? "text-muted-text" : "text-ink"}`}>
        {value}
      </span>
    </div>
  );
}

function OrderSuccess({
  result,
  cart,
  draft,
  onClose,
  onEditOrder,
}: {
  result: KaprukaOrderResult;
  cart: CartLine[];
  draft: DraftOrder;
  onClose: () => void;
  onEditOrder: () => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="scroll-soft flex-1 space-y-5 overflow-y-auto px-5 py-6"
    >
      <div className="flex flex-col items-center text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>
        <h3 className="mt-3 font-display text-subheading text-ink">Order created</h3>
        <p className="mt-1 text-caption text-muted-text">
          Reference <span className="font-mono text-ink">{result.order_ref}</span>
        </p>
      </div>

      <div className="rounded-2xl border border-kapruka-line bg-kapruka-card-muted p-4">
        <Row
          label="Grand total"
          value={formatPrice({
            amount: result.summary.grand_total,
            currency: result.summary.currency,
          })}
        />
      </div>

      <PayLinkCallout
        url={result.checkout_url}
        result={result}
        items={cart}
        recipientName={draft.recipient.name}
        deliveryCity={draft.delivery.city}
        deliveryDate={draft.delivery.date}
        giftMessage={draft.gift_message}
        onEditOrder={onEditOrder}
      />

      <button
        type="button"
        onClick={onClose}
        className="w-full rounded-xl border border-kapruka-line py-3 text-body font-semibold text-ink transition-colors hover:bg-kapruka-card-muted"
      >
        Done
      </button>
    </motion.div>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13 2L4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5z" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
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
