"use client";

import { motion } from "framer-motion";
import { useState } from "react";
import type { KaprukaProduct } from "@/lib/types";
import { formatPrice } from "@/lib/types";
import type { CartLineInput } from "@/lib/cart";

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
  const [liked, setLiked] = useState(false);
  // Decorative only — no real cart yet (see CLAUDE.md). Visual feedback only.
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

        {/* Save (decorative) — quiet, revealed on hover/focus so it never clutters. */}
        <button
          type="button"
          aria-label={liked ? "Saved" : "Save"}
          aria-pressed={liked}
          title="Save — coming soon"
          onClick={(e) => {
            e.stopPropagation();
            setLiked((v) => !v);
          }}
          className={`absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-kapruka-purple shadow-soft backdrop-blur transition-all hover:scale-110 focus-visible:opacity-100 ${
            liked ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          <HeartIcon filled={liked} />
        </button>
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

        <h3 className="line-clamp-2 min-h-[2.35rem] text-[0.98rem] font-semibold leading-snug text-ink transition-colors group-hover:text-kapruka-purple sm:min-h-[2.75rem] sm:text-[1.05rem]">
          {product.name}
        </h3>

        <div className="mt-auto flex flex-col gap-2 pt-3 sm:gap-2.5 sm:pt-3.5">
          {/* Price — the focal point, high-contrast charcoal (size + weight carry
              hierarchy, not colour). */}
          <div className="flex items-baseline gap-2">
            <span className="text-[1.25rem] font-bold leading-none tracking-tight text-ink sm:text-[1.4rem]">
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
            <span className="inline-flex items-center gap-1.5 text-caption font-medium text-kapruka-gold-hover">
              <span className="h-1.5 w-1.5 rounded-full bg-kapruka-gold" />
              Low stock
            </span>
          ) : null}

          {/* Add to bag — indigo-gradient primary CTA (the new convention). */}
          <button
            type="button"
            disabled={outOfStock}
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
              setAdded(true);
            }}
            className="bg-kap-gradient flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[0.78rem] font-semibold text-on-purple shadow-soft transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:bg-none disabled:bg-kapruka-card-muted disabled:text-muted-text disabled:hover:translate-y-0 sm:text-caption"
          >
            <BagIcon />
            {added ? "Added to bag ✓" : "Add to bag"}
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
      className="h-[0.95rem] w-[0.95rem]"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
    </svg>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-[1.05rem] w-[1.05rem]"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z" />
    </svg>
  );
}
