"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { KaprukaProductDetail, KaprukaVariant } from "@/lib/types";
import { formatPrice } from "@/lib/types";
import { cleanDescription, DESCRIPTION_CLAMP } from "@/lib/clean-description";
import {
  buildVariantView,
  flatGroupLabel,
  flatLabel,
  isHexColor,
  prettify,
  realWeight,
  swatchColor,
  variantKey,
  type VariantView,
} from "@/lib/variants";
import type { CartLineInput } from "@/lib/cart";
import { flyToBag } from "@/lib/fly-to-bag";

const easeOut = [0.22, 1, 0.36, 1] as const;

const container = {
  hidden: { opacity: 0, y: 14 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, ease: easeOut, staggerChildren: 0.04 },
  },
};
const piece = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: easeOut } },
};

interface ProductDetailCardProps {
  detail: KaprukaProductDetail;
  /** Fired on "Add to bag" with the resolved cart line (selected variant). */
  onAddToCart: (line: CartLineInput) => void;
}

/** Find a sensible default (color, size) for a matrix — first in-stock combo. */
function defaultMatrixKey(view: Extract<VariantView, { mode: "matrix" }>) {
  for (const c of view.colors)
    for (const s of view.sizes)
      if (view.byKey.get(variantKey(c, s))?.in_stock) return { color: c, size: s };
  for (const c of view.colors)
    for (const s of view.sizes)
      if (view.byKey.get(variantKey(c, s))) return { color: c, size: s };
  return { color: view.colors[0], size: view.sizes[0] };
}

/**
 * The inline, in-transcript product card shown when the agent focuses on ONE
 * product (a `kapruka_get_product` result, or a single search hit).
 *
 * Layout: a gallery panel fills the whole left wall on a neutral tile, with the
 * product framed `object-contain` and centred — so products of any native
 * aspect ratio (a wide shoe, a tall bottle) all read consistently and nothing
 * crops. The right column is quiet, sans-serif, ink-on-white with a single
 * indigo accent: name, price, a Colour × Size selector (real swatches for hex
 * colours), a cleaned description, and the CTA.
 *
 * Real data only — image URLs render exactly as returned (failed ones drop),
 * prices use `formatPrice`, the description is cleaned but never invented, and
 * the selector is built from `variants` with their own stock.
 */
export default function ProductDetailCard({
  detail,
  onAddToCart,
}: ProductDetailCardProps) {
  // ── Gallery ────────────────────────────────────────────────────────────
  const rawImages = useMemo(() => {
    const list = detail.images?.length
      ? detail.images
      : detail.image_url
        ? [detail.image_url]
        : [];
    return Array.from(new Set(list.filter(Boolean)));
  }, [detail.images, detail.image_url]);

  const [failed, setFailed] = useState<Set<string>>(new Set());
  const gallery = useMemo(
    () => rawImages.filter((u) => !failed.has(u)),
    [rawImages, failed],
  );
  const [activeUrl, setActiveUrl] = useState<string | undefined>(rawImages[0]);
  const active =
    activeUrl && gallery.includes(activeUrl) ? activeUrl : gallery[0];
  const markFailed = (url: string) =>
    setFailed((prev) => new Set(prev).add(url));
  // Full-screen image popup, opened by tapping the main image.
  const [lightbox, setLightbox] = useState(false);

  // ── Variants ───────────────────────────────────────────────────────────
  const variants = useMemo(() => detail.variants ?? [], [detail.variants]);
  const view = useMemo<VariantView | null>(
    () => (variants.length ? buildVariantView(variants) : null),
    [variants],
  );

  const defaults = useMemo(() => {
    if (view?.mode === "matrix") {
      const k = defaultMatrixKey(view);
      return { color: k.color, size: k.size, variantId: null as string | null };
    }
    if (view?.mode === "flat") {
      const v = view.variants.find((x) => x.in_stock) ?? view.variants[0];
      return { color: "", size: "", variantId: v?.id ?? null };
    }
    if (view?.mode === "single") {
      return { color: "", size: "", variantId: view.variant?.id ?? null };
    }
    return { color: "", size: "", variantId: null };
  }, [view]);

  const [color, setColor] = useState(defaults.color);
  const [size, setSize] = useState(defaults.size);
  const [variantId, setVariantId] = useState<string | null>(defaults.variantId);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    setColor(defaults.color);
    setSize(defaults.size);
    setVariantId(defaults.variantId);
    setAdded(false);
  }, [detail.id, defaults]);

  const selected: KaprukaVariant | null = useMemo(() => {
    if (view?.mode === "matrix") {
      return view.byKey.get(variantKey(color, size)) ?? null;
    }
    if (view?.mode === "flat") {
      return view.variants.find((v) => v.id === variantId) ?? null;
    }
    if (view?.mode === "single") return view.variant ?? null;
    return null;
  }, [view, color, size, variantId]);

  const hasVariants = variants.length > 0;
  const price = selected?.price ?? detail.price;
  const canAdd = hasVariants ? Boolean(selected?.in_stock) : detail.in_stock;
  const hasDiscount =
    detail.compare_at_price !== null && detail.compare_at_price > price.amount;

  // Human-readable label for the chosen variant, stored on the cart line.
  const variantName = useMemo(() => {
    if (!selected) return "";
    if (view?.mode === "matrix") {
      return (selected.name ?? "")
        .split("/")
        .map((s) => s.trim())
        .map((s) => (isHexColor(s) ? "" : prettify(s)))
        .filter(Boolean)
        .join(" / ");
    }
    if (view?.mode === "flat") {
      const idx = view.variants.findIndex((v) => v.id === selected.id);
      return flatLabel(selected, idx < 0 ? 0 : idx);
    }
    return realWeight(selected) ?? "";
  }, [selected, view]);

  // Show the colour row for a real choice, or a lone hex swatch (confirms colour).
  const showColorRow =
    view?.mode === "matrix" &&
    (view.colors.length > 1 || isHexColor(view.colors[0]));

  const chooseColor = (c: string) => {
    setColor(c);
    setAdded(false);
    if (view?.mode !== "matrix") return;
    if (!view.byKey.get(variantKey(c, size))?.in_stock) {
      const next =
        view.sizes.find((s) => view.byKey.get(variantKey(c, s))?.in_stock) ??
        view.sizes.find((s) => view.byKey.get(variantKey(c, s)));
      if (next) setSize(next);
    }
  };

  // ── Description ────────────────────────────────────────────────────────
  const desc = useMemo(
    () => cleanDescription(detail.description),
    [detail.description],
  );
  const isLong = desc.length > DESCRIPTION_CLAMP;
  const [expanded, setExpanded] = useState(false);

  return (
    <>
    <motion.article
      variants={container}
      initial="hidden"
      animate="show"
      className="w-full max-w-[46rem] overflow-hidden rounded-2xl border border-kapruka-line bg-kapruka-card shadow-card"
    >
      <div className="flex flex-col sm:flex-row">
        {/* ── Image wall ──────────────────────────────────────────────── */}
        <motion.div
          variants={piece}
          className="flex shrink-0 flex-col bg-kapruka-card-muted max-sm:min-h-[17rem] sm:w-[45%]"
        >
          <div className="flex flex-1 items-center justify-center p-6">
            {active ? (
              <button
                type="button"
                onClick={() => setLightbox(true)}
                aria-label="Expand image"
                className="group relative flex max-h-full cursor-zoom-in items-center justify-center"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- raw MCP URL, never constructed */}
                <img
                  key={active}
                  src={active}
                  alt={detail.name}
                  onError={() => markFailed(active)}
                  className="max-h-[20rem] w-auto max-w-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <span className="pointer-events-none absolute bottom-1 right-1 flex h-7 w-7 items-center justify-center rounded-full bg-kapruka-card/90 text-kapruka-purple opacity-0 shadow-soft backdrop-blur transition-opacity group-hover:opacity-100">
                  <ExpandIcon className="h-3.5 w-3.5" />
                </span>
              </button>
            ) : (
              <Placeholder />
            )}
          </div>

          {gallery.length > 1 && (
            <div className="flex justify-center gap-2 px-4 pb-4">
              {gallery.slice(0, 4).map((url) => {
                const on = url === active;
                return (
                  <button
                    key={url}
                    type="button"
                    onClick={() => setActiveUrl(url)}
                    aria-label="View image"
                    aria-pressed={on}
                    className={`h-12 w-12 shrink-0 overflow-hidden rounded-lg border bg-kapruka-card p-1 transition-all ${
                      on
                        ? "border-kapruka-purple ring-1 ring-kapruka-purple"
                        : "border-kapruka-line opacity-70 hover:opacity-100"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- raw MCP URL */}
                    <img
                      src={url}
                      alt=""
                      onError={() => markFailed(url)}
                      className="h-full w-full object-contain"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </motion.div>

        {/* ── Details ─────────────────────────────────────────────────── */}
        <div className="flex flex-1 flex-col p-6">
          <motion.div
            variants={piece}
            className="flex items-center justify-between gap-3"
          >
            {/* Category is unreliable (often "General") — show only a real one. */}
            {detail.category?.name &&
            detail.category.name.toLowerCase() !== "general" ? (
              <span className="text-overline uppercase text-kapruka-gold-hover">
                {detail.category.name}
              </span>
            ) : (
              <span />
            )}
            {detail.rating !== null && (
              <span className="flex shrink-0 items-center gap-1 text-caption text-muted-text">
                <StarIcon className="h-3 w-3 text-kapruka-gold" />
                {detail.rating.toFixed(1)}
              </span>
            )}
          </motion.div>

          <motion.h3
            variants={piece}
            className="mt-2 font-display text-heading leading-snug text-ink"
          >
            {detail.name}
          </motion.h3>

          <motion.div
            variants={piece}
            className="mt-2.5 flex items-baseline gap-2.5"
          >
            <span className="text-[1.4rem] font-semibold tracking-tight text-ink tabular-nums">
              {formatPrice(price)}
            </span>
            {hasDiscount && (
              <span className="text-caption text-muted-text line-through">
                {formatPrice({
                  amount: detail.compare_at_price as number,
                  currency: price.currency,
                })}
              </span>
            )}
          </motion.div>

          {/* ── Variant selector ──────────────────────────────────────── */}
          {view && view.mode !== "single" && (
            <motion.div
              variants={piece}
              className="mt-5 space-y-4 border-t border-kapruka-line pt-5"
            >
              {view.mode === "matrix" ? (
                <>
                  {showColorRow && (
                    <Field label="Colour">
                      {view.colors.map((c) => {
                        const hex = swatchColor(c);
                        const available = view.sizes.some(
                          (s) => view.byKey.get(variantKey(c, s))?.in_stock,
                        );
                        const on = c === color;
                        if (hex) {
                          return (
                            <button
                              key={c}
                              type="button"
                              onClick={() => chooseColor(c)}
                              disabled={!available}
                              aria-pressed={on}
                              title={c}
                              style={{ backgroundColor: hex }}
                              className={`h-8 w-8 rounded-full border border-black/10 transition-all disabled:cursor-not-allowed disabled:opacity-30 ${
                                on
                                  ? "ring-2 ring-kapruka-purple ring-offset-2 ring-offset-kapruka-card"
                                  : "ring-1 ring-transparent hover:ring-kapruka-line"
                              }`}
                            />
                          );
                        }
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => chooseColor(c)}
                            disabled={!available}
                            aria-pressed={on}
                            className={`rounded-full border px-4 py-1.5 text-caption font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                              on
                                ? "border-kapruka-purple bg-kapruka-purple text-on-purple"
                                : "border-kapruka-line bg-kapruka-card text-ink hover:border-kapruka-purple/40"
                            }`}
                          >
                            {prettify(c)}
                          </button>
                        );
                      })}
                    </Field>
                  )}

                  <Field label="Size">
                    {view.sizes.map((s) => {
                      const v = view.byKey.get(variantKey(color, s));
                      const enabled = Boolean(v?.in_stock);
                      const on = enabled && s === size;
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => {
                            setSize(s);
                            setAdded(false);
                          }}
                          disabled={!enabled}
                          aria-pressed={on}
                          className={`flex h-10 min-w-[3rem] items-center justify-center rounded-xl border px-3 text-caption font-semibold uppercase transition-all disabled:cursor-not-allowed ${
                            on
                              ? "border-kapruka-purple bg-kapruka-purple text-on-purple"
                              : enabled
                                ? "border-kapruka-line bg-kapruka-card text-ink hover:border-kapruka-purple/40"
                                : "border-dashed border-kapruka-line bg-kapruka-card-muted text-muted-text line-through opacity-50"
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </Field>
                </>
              ) : (
                <Field label={flatGroupLabel(view.variants)}>
                  {view.variants.map((v, i) => {
                    const on = v.id === variantId;
                    return (
                      <button
                        key={v.id ?? i}
                        type="button"
                        onClick={() => {
                          setVariantId(v.id);
                          setAdded(false);
                        }}
                        disabled={!v.in_stock}
                        aria-pressed={on}
                        className={`flex flex-col items-start rounded-xl border px-3.5 py-1.5 text-left leading-tight transition-all disabled:cursor-not-allowed ${
                          on
                            ? "border-kapruka-purple bg-kapruka-purple text-on-purple"
                            : v.in_stock
                              ? "border-kapruka-line bg-kapruka-card text-ink hover:border-kapruka-purple/40"
                              : "border-dashed border-kapruka-line bg-kapruka-card-muted text-muted-text opacity-50"
                        }`}
                      >
                        <span
                          className={`text-caption font-semibold ${!v.in_stock ? "line-through" : ""}`}
                        >
                          {flatLabel(v, i)}
                        </span>
                        {view.perPrice && (
                          <span
                            className={`text-[0.7rem] ${on ? "text-on-purple-muted" : "text-muted-text"}`}
                          >
                            {v.in_stock ? formatPrice(v.price) : "Sold out"}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </Field>
              )}
            </motion.div>
          )}

          {/* Description — cleaned (codes/dupes stripped), never invented. */}
          {desc && (
            <motion.div variants={piece} className="mt-5">
              <p
                className={`text-caption leading-relaxed text-muted-text ${
                  isLong && !expanded ? "line-clamp-2" : ""
                }`}
              >
                {desc}
              </p>
              {isLong && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="mt-1 text-caption font-semibold text-kapruka-purple transition-colors hover:text-kapruka-purple-hover"
                >
                  {expanded ? "Show less" : "Show more"}
                </button>
              )}
            </motion.div>
          )}

          {detail.ships_internationally && (
            <motion.p
              variants={piece}
              className="mt-3.5 flex items-center gap-1.5 text-caption text-muted-text"
            >
              <GlobeIcon className="h-3.5 w-3.5 text-kapruka-purple/70" />
              Ships internationally
            </motion.p>
          )}

          {/* Add to bag — deep indigo; respects the selected variant's stock. */}
          <motion.div variants={piece} className="mt-auto pt-6">
            <button
              type="button"
              disabled={!canAdd}
              title="Add to bag"
              onClick={(e) => {
                onAddToCart({
                  variantId: selected?.id ?? detail.id,
                  productId: detail.id,
                  name: detail.name,
                  variantName,
                  unitPrice: price,
                  imageUrl: active ?? detail.image_url ?? "",
                });
                if (!added) flyToBag(e.currentTarget);
                setAdded(true);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-kapruka-purple py-3.5 text-body font-semibold text-on-purple shadow-soft transition-all hover:-translate-y-0.5 hover:bg-kapruka-purple-hover disabled:cursor-not-allowed disabled:bg-kapruka-card-muted disabled:text-muted-text disabled:shadow-none disabled:hover:translate-y-0"
            >
              <BagIcon className="h-[1.05rem] w-[1.05rem]" />
              {!canAdd
                ? "Out of stock"
                : added
                  ? "Added to bag"
                  : `Add to bag · ${formatPrice(price)}`}
            </button>
          </motion.div>
        </div>
      </div>
    </motion.article>

      <AnimatePresence>
        {lightbox && active && (
          <Lightbox
            key="lightbox"
            gallery={gallery}
            active={active}
            alt={detail.name}
            onActive={setActiveUrl}
            onError={markFailed}
            onClose={() => setLightbox(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * Full-screen image popup, portalled to the body so it sits above everything and
 * isn't clipped by the card's `overflow-hidden`. Backdrop click / Escape closes;
 * arrow keys (and on-screen chevrons / thumbnails) page through the gallery.
 */
function Lightbox({
  gallery,
  active,
  alt,
  onActive,
  onError,
  onClose,
}: {
  gallery: string[];
  active: string;
  alt: string;
  onActive: (url: string) => void;
  onError: (url: string) => void;
  onClose: () => void;
}) {
  const idx = gallery.indexOf(active);
  const multiple = gallery.length > 1;

  const go = useCallback(
    (dir: number) => {
      if (gallery.length < 2) return;
      const next = (idx + dir + gallery.length) % gallery.length;
      onActive(gallery[next]);
    },
    [gallery, idx, onActive],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [go, onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${alt} — image viewer`}
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-kapruka-purple-deep/80 p-4 backdrop-blur-md sm:p-8"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close image viewer"
        className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-kapruka-card/90 text-ink shadow-soft backdrop-blur transition-colors hover:bg-kapruka-card"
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

      {multiple && (
        <NavButton side="left" onClick={() => go(-1)} />
      )}

      {/* eslint-disable-next-line @next/next/no-img-element -- raw MCP URL */}
      <motion.img
        key={active}
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.25, ease: easeOut }}
        src={active}
        alt={alt}
        onError={() => onError(active)}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82vh] max-w-[92vw] rounded-2xl object-contain shadow-lift"
      />

      {multiple && (
        <NavButton side="right" onClick={() => go(1)} />
      )}

      {multiple && (
        <div
          className="mt-5 flex gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          {gallery.map((url) => {
            const on = url === active;
            return (
              <button
                key={url}
                type="button"
                onClick={() => onActive(url)}
                aria-label="View image"
                aria-pressed={on}
                className={`h-12 w-12 shrink-0 overflow-hidden rounded-lg border bg-kapruka-card p-1 transition-all ${
                  on
                    ? "border-kapruka-gold ring-1 ring-kapruka-gold"
                    : "border-transparent opacity-50 hover:opacity-100"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- raw MCP URL */}
                <img
                  src={url}
                  alt=""
                  onError={() => onError(url)}
                  className="h-full w-full object-contain"
                />
              </button>
            );
          })}
        </div>
      )}
    </motion.div>,
    document.body,
  );
}

/** A labelled row of selector chips. */
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span className="text-caption font-medium text-muted-text">{label}</span>
      <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** Prev/next chevron for the lightbox; stops propagation so it doesn't close. */
function NavButton({
  side,
  onClick,
}: {
  side: "left" | "right";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={side === "left" ? "Previous image" : "Next image"}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`absolute top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-kapruka-card/90 text-ink shadow-soft backdrop-blur transition-colors hover:bg-kapruka-card ${
        side === "left" ? "left-3 sm:left-6" : "right-3 sm:right-6"
      }`}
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
        <path d={side === "left" ? "M15 18l-6-6 6-6" : "M9 18l6-6-6-6"} />
      </svg>
    </button>
  );
}

function ExpandIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  );
}

function Placeholder() {
  return (
    <div className="flex h-full w-full items-center justify-center text-kapruka-purple/25">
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
  );
}

function StarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 2l2.9 6.3 6.9.7-5.1 4.6 1.4 6.8L12 17.8 5.9 20.4l1.4-6.8L2.2 9l6.9-.7z" />
    </svg>
  );
}

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
  );
}

function BagIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18M16 10a4 4 0 01-8 0" />
    </svg>
  );
}
