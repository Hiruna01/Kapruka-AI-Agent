"use client";

import { motion, useDragControls } from "framer-motion";
import { useEffect, useState } from "react";
import type {
  KaprukaProduct,
  KaprukaProductDetail,
  KaprukaVariant,
} from "@/lib/types";
import { formatPrice } from "@/lib/types";
import type { CartLineInput } from "@/lib/cart";
import { flyToBag } from "@/lib/fly-to-bag";
import { isHexColor, prettify } from "@/lib/variants";
import { cleanDescription } from "@/lib/clean-description";
import type { StructuredDescription } from "@/lib/describe";

const easeOut = [0.22, 1, 0.36, 1] as const;

/**
 * Session cache of LLM-polished descriptions, keyed by product id. The panel
 * remounts per product (keyed by selectedId in ChatContainer), so a module-level
 * map — not a ref — is what survives re-opening the same product.
 */
const describeCache = new Map<string, StructuredDescription>();

/**
 * Fetch the Haiku-polished description for a product (summary + feature bullets),
 * cached by id. Returns `settled` so the caller can tell "still loading" from
 * "done, nothing came back" (→ fall back to the raw cleaned text). Best-effort:
 * any failure resolves to null and the raw description stands in.
 */
function useEnhancedDescription(
  id: string | undefined,
  name: string | undefined,
  raw: string | undefined,
): { data: StructuredDescription | null; settled: boolean } {
  const [data, setData] = useState<StructuredDescription | null>(() =>
    id ? describeCache.get(id) ?? null : null,
  );
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    const description = raw?.trim();
    if (!id || !description) {
      setData(null);
      setSettled(true);
      return;
    }
    const cached = describeCache.get(id);
    if (cached) {
      setData(cached);
      setSettled(true);
      return;
    }
    let cancelled = false;
    setData(null);
    setSettled(false);
    fetch("/api/describe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description }),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ description: StructuredDescription | null }>) : null))
      .then((res) => {
        if (cancelled) return;
        const d = res?.description ?? null;
        if (d) describeCache.set(id, d);
        setData(d);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, name, raw]);

  return { data, settled };
}

interface ProductDetailPanelProps {
  /** Lightweight data already in hand from the search result — shown instantly. */
  preview: KaprukaProduct | null;
  /** Full detail from /api/product; null until it resolves. */
  product: KaprukaProductDetail | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  /** Commits the chosen variant to the bag (ChatContainer cart state). */
  onAddToCart: (line: CartLineInput) => void;
}

/**
 * Right-hand detail pane. Opens when a card in the carousel is tapped. It paints
 * immediately from the `preview` (name, image, price, rating — already in state
 * from the search), then fills in the heavy fields (description, variants) once
 * /api/product resolves, so there's no blank-skeleton wait. On `lg` it sits
 * in-flow beside the chat; below that it rises as a bottom sheet (matching the
 * cart/checkout grammar) with the Add-to-bag bar pinned within thumb reach.
 *
 * Real data only: description is the product's own field (never `summary`), the
 * weight selector is built from the product's `variants`, and the price tracks
 * the selected variant. There is no cart yet — "Add to bag" is decorative. The
 * delivery note is intentionally non-committal (delivery facts come from the
 * MCP `check_delivery` tool via chat, never hardcoded here).
 */
export default function ProductDetailPanel({
  preview,
  product,
  loading,
  error,
  onClose,
  onAddToCart,
}: ProductDetailPanelProps) {
  const base = product ?? preview;
  // Drag-to-dismiss (below lg, where this is a bottom sheet) — drag can only
  // start from the grabber, so the lg in-flow panel and inner scroll are safe.
  const dragControls = useDragControls();

  return (
    <>
      {/* Mobile backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-40 bg-kapruka-purple-deep/30 backdrop-blur-sm lg:hidden"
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
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] w-full lg:static lg:z-auto lg:max-h-none lg:w-[25.5rem] lg:shrink-0 lg:p-4 lg:pl-0"
      >
        <div className="kap-card relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-t-3xl shadow-lift lg:rounded-[1.4rem]">
          {/* Grabber — a REAL handle: drag down to dismiss (mobile/tablet only). */}
          <div
            aria-hidden
            onPointerDown={(e) => dragControls.start(e)}
            className="flex shrink-0 cursor-grab touch-none justify-center pb-1 pt-2.5 active:cursor-grabbing lg:hidden"
          >
            <span className="h-1 w-9 rounded-full bg-kapruka-line" />
          </div>

          {/* Close */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-kapruka-card/90 text-ink shadow-soft backdrop-blur transition-colors hover:bg-kapruka-card"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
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

          {base ? (
            <DetailBody
              base={base}
              detail={product}
              loading={loading}
              error={error}
              onAddToCart={onAddToCart}
            />
          ) : error ? (
            <DetailError message={error} />
          ) : (
            <DetailError message="No details available." />
          )}
        </div>
      </motion.aside>
    </>
  );
}

function DetailBody({
  base,
  detail,
  loading,
  error,
  onAddToCart,
}: {
  base: KaprukaProduct;
  detail: KaprukaProductDetail | null;
  loading: boolean;
  error: string | null;
  onAddToCart: (line: CartLineInput) => void;
}) {
  const [weightIdx, setWeightIdx] = useState(0);
  const [added, setAdded] = useState(false);

  // Full gallery once detail lands; before that, the single preview image. The
  // first good image is what the cart line carries.
  const images = (
    detail?.images?.length ? detail.images : base.image_url ? [base.image_url] : []
  ).filter(Boolean);
  const heroImage = images[0] ?? base.image_url ?? "";

  // Polished description (summary + bullets); falls back to the cleaned raw.
  const { data: enhanced, settled: descSettled } = useEnhancedDescription(
    detail?.id,
    detail?.name,
    detail?.description,
  );
  const rawClean = cleanDescription(detail?.description);

  const variants = detail?.variants ?? [];
  // Only a real choice (2+ variants) is worth a selector; a lone "Default"
  // variant isn't. When shown, the price tracks the chosen variant.
  const hasChoice = variants.length > 1;

  // When detail (and its variants) arrive, default the selection to the first
  // in-stock variant rather than a possibly out-of-stock index 0.
  useEffect(() => {
    if (!hasChoice) return;
    if (!variants[weightIdx]?.in_stock) {
      const firstInStock = variants.findIndex((v) => v.in_stock);
      if (firstInStock >= 0 && firstInStock !== weightIdx) {
        setWeightIdx(firstInStock);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run on variant set change
  }, [detail?.id, variants.length]);

  const selectedVariant = hasChoice ? variants[weightIdx] : undefined;
  const price = selectedVariant?.price ?? base.price;
  const awaitingDetail = !detail && loading;

  // Can add when the chosen variant is in stock (or, with no variants, the product).
  const canAdd = hasChoice ? Boolean(selectedVariant?.in_stock) : base.in_stock;

  const handleAdd = (source: HTMLElement | null) => {
    onAddToCart({
      variantId: selectedVariant?.id ?? base.id,
      productId: base.id,
      name: base.name,
      variantName: cartVariantName(selectedVariant),
      unitPrice: price,
      imageUrl: heroImage,
    });
    if (!added) flyToBag(source);
    setAdded(true);
  };

  return (
    <>
      <div className="scroll-soft flex-1 overflow-y-auto p-4 pb-2">
        {/* Image gallery — main image + thumbnail strip when there's more than one. */}
        <Gallery images={images} alt={base.name} rating={base.rating} />

        {/* Name + category */}
        <h2 className="mt-4 font-display text-heading leading-tight text-ink">
          {base.name}
        </h2>
        {/* Category is unreliable (often a generic "General") — never show it. */}
        {base.category?.name && base.category.name.toLowerCase() !== "general" && (
          <p className="mt-1.5 text-caption text-muted-text">
            {base.category.name}
          </p>
        )}

        {/* Rating stars */}
        {base.rating !== null && <StarRow rating={base.rating} />}

        {/* Price (tracks selected variant) */}
        <div className="mt-4 text-title font-semibold text-ink">
          {formatPrice(price)}
        </div>

        {/* Description — LLM-polished into a summary + feature bullets (only ever
            re-structures the product's own field, never the SEO summary, never
            invented facts). Skeleton while it loads; cleaned raw text as fallback. */}
        {enhanced ? (
          <div className="mt-3.5 space-y-3.5">
            {enhanced.summary && (
              <p className="text-caption leading-relaxed text-ink-soft">
                {enhanced.summary}
              </p>
            )}
            {enhanced.highlights.length > 0 && (
              <div className="space-y-2">
                <span className="text-overline uppercase tracking-wide text-ink-faint">
                  Highlights
                </span>
                <ul className="space-y-2">
                  {enhanced.highlights.map((h, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-caption leading-relaxed text-muted-text">
                      <span className="mt-[0.32rem] h-1.5 w-1.5 shrink-0 rounded-full bg-kapruka-purple/50" aria-hidden="true" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : awaitingDetail || (Boolean(detail?.description) && !descSettled) ? (
          <div className="mt-4 animate-pulse space-y-2">
            <div className="h-3 w-full rounded bg-kapruka-card-muted" />
            <div className="h-3 w-11/12 rounded bg-kapruka-card-muted" />
            <div className="h-3 w-4/5 rounded bg-kapruka-card-muted" />
          </div>
        ) : rawClean ? (
          <p className="mt-3.5 line-clamp-[8] text-caption leading-relaxed text-muted-text">
            {rawClean}
          </p>
        ) : null}

        {/* Variant selector — only when there's a genuine choice. */}
        {hasChoice && (
          <div className="mt-5">
            <span className="text-caption font-semibold text-muted-text">
              {variantGroupLabel(variants)}
            </span>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {variants.map((v, i) => {
                const on = i === weightIdx;
                return (
                  <button
                    key={v.id ?? i}
                    type="button"
                    onClick={() => {
                      setWeightIdx(i);
                      setAdded(false);
                    }}
                    disabled={!v.in_stock}
                    className={`rounded-xl border px-3.5 py-2 text-caption font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                      on
                        ? "border-kapruka-purple bg-kapruka-purple text-on-purple shadow-soft"
                        : "border-kapruka-line bg-kapruka-card text-muted-text hover:border-kapruka-purple/30"
                    }`}
                  >
                    {variantLabel(v, i)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* If the full lookup failed, the preview still stands — just note it. */}
        {error && !detail && (
          <p className="mt-4 text-caption text-muted-text">
            Couldn&rsquo;t load full details — ask the Genie for more.
          </p>
        )}

        {/* Delivery — neutral; real facts come from the concierge's check_delivery.
            The gold thread hairline above it is the same motif that continues
            into the post-purchase tracking timeline. */}
        <div aria-hidden className="kap-thread mt-5 h-px w-full opacity-70" />
        <div className="mt-3 flex items-center gap-3 rounded-2xl border border-kapruka-line bg-kapruka-card-muted px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-kapruka-purple-soft text-kapruka-purple">
            <svg
              viewBox="0 0 24 24"
              className="h-[1.05rem] w-[1.05rem]"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 7h11v8H3zM14 10h4l3 3v2h-7z" />
              <circle cx="7" cy="18" r="1.6" />
              <circle cx="17" cy="18" r="1.6" />
            </svg>
          </div>
          <div className="flex flex-col leading-snug">
            <span className="text-caption font-semibold text-ink">
              Island-wide delivery
            </span>
            <span className="text-micro text-muted-text">
              Ask the Genie to check your city &amp; date.
            </span>
          </div>
        </div>
      </div>

      {/* Add to bag — commits the selected variant to the cart. Safe-area
          padding: on mobile this footer sits on the home-indicator edge. */}
      <div className="border-t border-kapruka-line bg-kapruka-card p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] lg:pb-4">
        <button
          type="button"
          disabled={!canAdd}
          onClick={(e) => handleAdd(e.currentTarget)}
          className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-kapruka-purple py-3.5 text-body font-semibold text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover disabled:cursor-not-allowed disabled:bg-kapruka-card-muted disabled:text-muted-text disabled:shadow-none disabled:hover:translate-y-0"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-[1.05rem] w-[1.05rem]"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {added && canAdd ? (
              <path d="M4 12.5l5 5L20 6.5" />
            ) : (
              <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
            )}
          </svg>
          {!canAdd
            ? "Out of stock"
            : added
              ? "Added to bag"
              : `Add to bag · ${formatPrice(price)}`}
        </button>
      </div>
    </>
  );
}

/**
 * Image gallery: a main image plus a thumbnail strip when the product has more
 * than one photo (most `get_product` results do). Tapping a thumbnail swaps the
 * main image. Broken URLs drop out individually — a failed thumbnail and the
 * main image it backs both fall away, never leaving a broken frame.
 */
function Gallery({
  images,
  alt,
  rating,
}: {
  images: string[];
  alt: string;
  rating: number | null;
}) {
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  // Blur-up: pulse skeleton until each image's first paint (matches ProductCard).
  const [loaded, setLoaded] = useState<Record<number, boolean>>({});

  const markLoaded = (i: number) =>
    setLoaded((l) => (l[i] ? l : { ...l, [i]: true }));

  const visible = images
    .map((src, i) => ({ src, i }))
    .filter(({ src, i }) => Boolean(src) && !failed[i]);
  // The chosen image if it's still good, else the first surviving one.
  const current = visible.find((v) => v.i === active) ?? visible[0];

  const markFailed = (i: number) =>
    setFailed((f) => (f[i] ? f : { ...f, [i]: true }));

  return (
    <div>
      <div className="relative aspect-square w-full overflow-hidden rounded-2xl bg-kapruka-purple-soft">
        {current && !loaded[current.i] && (
          <div className="absolute inset-0 animate-pulse bg-kapruka-card-muted" />
        )}
        {current ? (
          // eslint-disable-next-line @next/next/no-img-element -- raw MCP URL, never constructed
          <img
            src={current.src}
            alt={alt}
            onLoad={() => markLoaded(current.i)}
            onError={() => markFailed(current.i)}
            className={`h-full w-full object-cover transition-opacity duration-500 ${
              loaded[current.i] ? "opacity-100" : "opacity-0"
            }`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-kapruka-purple/30">
            <svg
              viewBox="0 0 24 24"
              className="h-12 w-12"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
          </div>
        )}
        {rating !== null && (
          <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-kapruka-gold px-3 py-1.5 text-overline normal-case tracking-normal text-on-gold shadow-soft">
            <StarIcon className="h-3 w-3 text-on-gold" />
            {rating.toFixed(1)} rated
          </span>
        )}
      </div>

      {visible.length > 1 && (
        <div className="scroll-soft mt-2.5 flex gap-2 overflow-x-auto pb-1">
          {visible.map(({ src, i }) => {
            const on = current?.i === i;
            return (
              <button
                key={i}
                type="button"
                onClick={() => setActive(i)}
                aria-label={`View image ${i + 1}`}
                aria-current={on}
                className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border-2 bg-kapruka-purple-soft transition-colors ${
                  on
                    ? "border-kapruka-purple"
                    : "border-transparent hover:border-kapruka-line"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- raw MCP URL */}
                <img
                  src={src}
                  alt=""
                  onError={() => markFailed(i)}
                  className="h-full w-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * A readable variant label for the cart line: a real weight, else the variant
 * name with any hex-colour segment dropped and the rest prettified
 * ("GreyPrinted / XL" → "Grey Printed / XL"). Empty when there's no variant.
 */
function cartVariantName(v: KaprukaVariant | undefined): string {
  if (!v) return "";
  const weight = v.attributes?.weight?.trim();
  if (weight && weight !== "0") return weight;
  const name = v.name?.trim();
  if (!name || name.toLowerCase() === "default") return "";
  return name
    .split("/")
    .map((s) => s.trim())
    .map((s) => (isHexColor(s) ? "" : prettify(s)))
    .filter(Boolean)
    .join(" / ");
}

/** Label the variant group by what actually varies (weight, else generic). */
function variantGroupLabel(variants: KaprukaProductDetail["variants"]): string {
  return variants.some((v) => v.attributes?.weight) ? "Weight" : "Options";
}

/** A readable variant label: a real name, else its weight, else a fallback. */
function variantLabel(
  v: KaprukaProductDetail["variants"][number],
  i: number,
): string {
  const name = v.name?.trim();
  if (name && name.toLowerCase() !== "default") return name;
  if (v.attributes?.weight) return v.attributes.weight;
  return `Option ${i + 1}`;
}

function StarRow({ rating }: { rating: number }) {
  const rounded = Math.round(rating);
  return (
    <div className="mt-3 flex items-center gap-1.5">
      <div className="flex items-center gap-0.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <StarIcon
            key={i}
            className={`h-3.5 w-3.5 ${
              i < rounded ? "text-kapruka-gold" : "text-kapruka-line"
            }`}
          />
        ))}
      </div>
      <span className="text-caption font-semibold text-ink">
        {rating.toFixed(1)}
      </span>
    </div>
  );
}

function StarIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ?? "h-3.5 w-3.5"}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 2l2.9 6.3 6.9.7-5.1 4.6 1.4 6.8L12 17.8 5.9 20.4l1.4-6.8L2.2 9l6.9-.7z" />
    </svg>
  );
}

function DetailError({ message }: { message: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-kapruka-card-muted text-muted-text">
        <svg
          viewBox="0 0 24 24"
          className="h-6 w-6"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
      </div>
      <p className="text-caption text-muted-text">{message}</p>
    </div>
  );
}
