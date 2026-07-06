"use client";

import { AnimatePresence, motion, useDragControls } from "framer-motion";
import type { CartLine } from "@/lib/cart";
import { cartCount, cartSubtotalPrice } from "@/lib/cart";
import { formatPrice } from "@/lib/types";

const easeOut = [0.22, 1, 0.36, 1] as const;

interface CartDrawerProps {
  open: boolean;
  cart: CartLine[];
  onClose: () => void;
  /** Authoritative editors — mutate ChatContainer cart state via lib/cart. */
  onSetQty: (variantId: string, qty: number) => void;
  onRemove: (variantId: string) => void;
  /** Checkout panel is a later phase; for now the parent passes a stub. */
  onCheckout: () => void;
}

/**
 * The shopping bag, as a slide-in sheet: a right-side panel on desktop, a
 * bottom sheet on mobile. It renders from ChatContainer's cart state and is the
 * authoritative editor — the quantity stepper and remove buttons mutate that
 * state directly (via lib/cart helpers passed down). Subtotal is items only;
 * delivery is never invented here (it's confirmed at checkout).
 */
export default function CartDrawer({
  open,
  cart,
  onClose,
  onSetQty,
  onRemove,
  onCheckout,
}: CartDrawerProps) {
  const count = cartCount(cart);
  const subtotal = cartSubtotalPrice(cart);
  // Drag-to-dismiss (mobile sheet) — the drag can only START from the grabber
  // (dragListener off), so inner scrolling and the sm+ side panel are untouched.
  const dragControls = useDragControls();

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-kapruka-purple-deep/30 backdrop-blur-sm"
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
            aria-label="Shopping bag"
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[88vh] flex-col rounded-t-3xl bg-kapruka-card shadow-lift sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[26rem] sm:max-w-[92vw] sm:rounded-none sm:rounded-l-3xl"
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
              <div className="flex items-center gap-2.5">
                <h2 className="font-display text-heading text-ink">Your bag</h2>
                {count > 0 && (
                  <span className="rounded-full bg-kapruka-purple-soft px-2 py-0.5 text-caption font-semibold text-kapruka-purple">
                    {count}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close bag"
                className="flex h-9 w-9 items-center justify-center rounded-full text-muted-text transition-colors hover:bg-kapruka-card-muted hover:text-ink"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {cart.length === 0 ? (
              <EmptyState />
            ) : (
              <>
                <ul className="scroll-soft flex-1 divide-y divide-kapruka-line overflow-y-auto px-5">
                  <AnimatePresence initial={false}>
                    {cart.map((line) => (
                      <CartRow
                        key={line.variantId}
                        line={line}
                        onSetQty={onSetQty}
                        onRemove={onRemove}
                      />
                    ))}
                  </AnimatePresence>
                </ul>

                {/* Footer */}
                <div className="shrink-0 space-y-3 border-t border-kapruka-line bg-kapruka-card px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 sm:pb-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-caption text-muted-text">
                      Subtotal
                    </span>
                    <span className="font-semibold text-ink">
                      {subtotal ? formatPrice(subtotal) : "—"}
                    </span>
                  </div>
                  <p className="text-micro text-ink-faint">
                    Delivery confirmed at checkout.
                  </p>
                  <button
                    type="button"
                    onClick={onCheckout}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-kapruka-purple py-3.5 text-body font-semibold text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover"
                  >
                    Proceed to checkout
                  </button>
                </div>
              </>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function CartRow({
  line,
  onSetQty,
  onRemove,
}: {
  line: CartLine;
  onSetQty: (variantId: string, qty: number) => void;
  onRemove: (variantId: string) => void;
}) {
  const lineTotal = { amount: line.unitPrice.amount * line.qty, currency: line.unitPrice.currency };

  return (
    <motion.li
      layout
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.25, ease: easeOut }}
      className="flex gap-3 py-4"
    >
      <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-kapruka-line bg-kapruka-card-muted">
        {line.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- raw MCP URL, never reconstructed
          <img
            src={line.imageUrl}
            alt={line.name}
            className="h-full w-full object-contain"
          />
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="line-clamp-2 text-caption font-medium leading-snug text-ink">
              {line.name}
            </p>
            {line.variantName && (
              <p className="mt-0.5 text-[0.72rem] text-muted-text">
                {line.variantName}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onRemove(line.variantId)}
            aria-label={`Remove ${line.name}`}
            className="shrink-0 text-ink-faint transition-colors hover:text-kapruka-purple"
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
              <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
            </svg>
          </button>
        </div>

        <div className="mt-auto flex items-center justify-between pt-2">
          <Stepper
            qty={line.qty}
            onDec={() => onSetQty(line.variantId, line.qty - 1)}
            onInc={() => onSetQty(line.variantId, line.qty + 1)}
          />
          <span className="text-caption font-semibold text-ink">
            {formatPrice(lineTotal)}
          </span>
        </div>
      </div>
    </motion.li>
  );
}

function Stepper({
  qty,
  onDec,
  onInc,
}: {
  qty: number;
  onDec: () => void;
  onInc: () => void;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-full border border-kapruka-line px-1.5 py-1">
      <StepBtn label="Decrease quantity" onClick={onDec}>
        <path d="M5 12h14" />
      </StepBtn>
      <span className="min-w-[1.25rem] text-center text-caption font-semibold text-ink tabular-nums">
        {qty}
      </span>
      <StepBtn label="Increase quantity" onClick={onInc}>
        <path d="M12 5v14M5 12h14" />
      </StepBtn>
    </div>
  );
}

function StepBtn({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-6 w-6 items-center justify-center rounded-full text-kapruka-purple transition-colors hover:bg-kapruka-purple-soft"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-3.5 w-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </button>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-kapruka-purple-soft text-kapruka-purple">
        <svg
          viewBox="0 0 24 24"
          className="h-8 w-8"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
        </svg>
      </div>
      <h3 className="mt-5 font-display text-subheading text-ink">
        Your bag is empty
      </h3>
      <p className="mt-2 max-w-[16rem] text-caption leading-relaxed text-muted-text">
        Tell the Genie what you&rsquo;re shopping for, or tap{" "}
        <span className="font-medium text-kapruka-purple">Add to bag</span> on
        anything you like.
      </p>
    </div>
  );
}
