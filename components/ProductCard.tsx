"use client";

import { motion } from "framer-motion";
import { useState } from "react";
import type { KaprukaProduct } from "@/lib/types";
import { formatPrice } from "@/lib/types";
import type { CartLineInput } from "@/lib/cart";
import { flyToBag } from "@/lib/fly-to-bag";

const easeOut = [0.22, 1, 0.36, 1] as const;

// Entrance variant — driven by the carousel's stagger. Tween, no bounce.
const item = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: easeOut } },
};

interface ProductCardProps {
  product: KaprukaProduct;
  /** Opens the detail panel for this product. */
  onSelect: (productId: string) => void;
  /** Adds this product to the bag (no specific variant — keyed by product id). */
  onAddToCart?: (line: CartLineInput) => void;
  /** The id currently shown in the detail panel — highlights the active card. */
  selectedId?: string | null;
}

export default function ProductCard({
  product,
  onSelect,
  onAddToCart,
  selectedId,
}: ProductCardProps) {
  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [added, setAdded] = useState(false);

  const showImage = Boolean(product.image_url) && !imgError;
  const outOfStock = !product.in_stock;
  const lowStock = product.in_stock && product.stock_level === "low";
  const isSelected = selectedId === product.id;
  const hasDiscount =
    product.compare_at_price !== null &&
    product.compare_at_price > product.price.amount;

  return (
    <motion.div
      variants={item}
      whileHover={{ y: -6 }}
      whileTap={{ scale: 0.985 }}
      transition={{ type: "spring", stiffness: 320, damping: 26 }}
      onClick={() => onSelect(product.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(product.id);
        }
      }}
      aria-label={`View details for ${product.name}`}
      className={`group flex w-[78vw] max-w-[19rem] shrink-0 cursor-pointer select-none snap-center flex-col overflow-hidden rounded-2xl bg-kapruka-card text-left transition-shadow duration-300 sm:w-[16.5rem] sm:snap-start ${
        isSelected
          ? "shadow-lift ring-[1.5px] ring-kapruka-purple"
          : "border border-kapruka-line/70 shadow-soft hover:shadow-lift"
      }`}
    >
      {/* Image — generous portrait ratio on a consistent neutral surface, with a
          blur-up skeleton so cards never flash empty. Rendered EXACTLY as the MCP
          provided it; never rewritten or constructed. */}
      <div className="relative aspect-[5/4] w-full overflow-hidden border-b border-kapruka-line bg-kapruka-card-muted sm:aspect-[4/5]">
        {showImage && !imgLoaded && (
          <div className="absolute inset-0 animate-pulse bg-kapruka-card-muted" />
        )}
        {showImage ? (
          // eslint-disable-next-line @next/next/no-img-element -- must use the raw MCP URL, not next/image (no rewriting/optimization)
          <img
            src={product.image_url}
            alt={product.name}
            loading="lazy"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgError(true)}
            className={`h-full w-full object-cover transition-[transform,opacity] duration-[600ms] ease-out group-hover:scale-[1.05] ${
              imgLoaded ? "opacity-100" : "opacity-0"
            } ${outOfStock ? "opacity-50 grayscale" : ""}`}
          />
        ) : (
          <Placeholder />
        )}

        {/* No save-heart: saving isn't a real capability yet, and every control
            must do something real (no fake chrome). */}
      </div>

      {/* Body — summary + category are deliberately never rendered (category is
          unreliable per our data rules; summary is SEO soup). */}
      <div className="flex flex-1 flex-col p-3.5 sm:p-4">
        {/* Trust signal — a real rating when we have one (gold is reserved for
            this micro-accent now that the CTA is charcoal). */}
        {product.rating !== null && (
          <div className="mb-2 flex items-center gap-1.5 text-caption text-muted-text">
            <StarIcon className="h-3 w-3 text-kapruka-gold" />
            <span className="font-semibold text-ink">
              {product.rating.toFixed(1)}
            </span>
          </div>
        )}

        <h3 className="line-clamp-2 min-h-[2.35rem] text-body font-semibold leading-snug text-ink transition-colors group-hover:text-kapruka-purple sm:min-h-[2.75rem] sm:text-body-lg">
          {product.name}
        </h3>

        <div className="mt-auto flex items-end justify-between gap-3 pt-3 sm:pt-3.5">
          <div className="flex min-w-0 flex-col gap-1">
            {/* Price — the focal point, high-contrast ink (size + weight carry
                hierarchy, not colour). */}
            <div className="flex items-baseline gap-2">
              <span className="text-price tabular-nums text-ink">
                {formatPrice(product.price)}
              </span>
              {hasDiscount && (
                <span className="text-caption text-muted-text line-through">
                  {formatPrice({
                    amount: product.compare_at_price as number,
                    currency: product.price.currency,
                  })}
                </span>
              )}
            </div>

            {/* Stock state — quiet inline text, shown ONLY when genuinely low/out
                (no blanket urgency badge). */}
            {outOfStock ? (
              <span className="text-caption font-medium text-muted-text">
                Out of stock
              </span>
            ) : lowStock ? (
              <span className="inline-flex items-center gap-1.5 text-caption font-medium text-ink-soft">
                <span className="h-1.5 w-1.5 rounded-full bg-kapruka-gold" />
                Low stock
              </span>
            ) : null}
          </div>

          {/* Add to bag — a compact icon-only tier-1 control on the price row.
              Full-width purple on every card made the shelf read as a purple
              wash; the compact button keeps the price the loudest element and
              purple a controlled accent. The detail views keep the full CTA. */}
          <button
            type="button"
            disabled={outOfStock}
            aria-label={added ? `Added ${product.name} to bag` : `Add ${product.name} to bag`}
            title={added ? "Added to bag" : "Add to bag"}
            onClick={(e) => {
              e.stopPropagation();
              onAddToCart?.({
                variantId: product.id,
                productId: product.id,
                name: product.name,
                variantName: "",
                unitPrice: product.price,
                imageUrl: product.image_url,
              });
              if (!added) flyToBag(e.currentTarget);
              setAdded(true);
            }}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-kapruka-purple text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover active:translate-y-0 active:scale-95 disabled:cursor-not-allowed disabled:bg-kapruka-card-muted disabled:text-muted-text disabled:shadow-none disabled:hover:translate-y-0"
          >
            {added ? <CheckIcon /> : <BagIcon />}
          </button>
        </div>
      </div>
    </motion.div>
  );
}

function Placeholder() {
  return (
    <div className="flex h-full w-full items-center justify-center text-kapruka-purple/25">
      <svg
        viewBox="0 0 24 24"
        className="h-10 w-10"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="M21 15l-5-5L5 21" />
      </svg>
    </div>
  );
}

function StarIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ?? "h-3.5 w-3.5 text-kapruka-gold"}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 2l2.9 6.3 6.9.7-5.1 4.6 1.4 6.8L12 17.8 5.9 20.4l1.4-6.8L2.2 9l6.9-.7z" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.1rem] w-[1.1rem]"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.1rem] w-[1.1rem]"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12.5l5 5L20 6.5" />
    </svg>
  );
}

