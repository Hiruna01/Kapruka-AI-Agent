"use client";

import { motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KaprukaProduct } from "@/lib/types";
import type { CartLineInput } from "@/lib/cart";
import ProductCard from "@/components/ProductCard";

// Container drives a subtle staggered reveal of its cards.
const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.04 } },
};

interface ProductCarouselProps {
  products: KaprukaProduct[];
  /** Fired with the tapped product's id. */
  onSelect: (productId: string) => void;
  /** Adds a product to the bag from a card's "Add to bag". */
  onAddToCart?: (line: CartLineInput) => void;
  /** Currently-open detail product, highlighted in the row. */
  selectedId?: string | null;
}

/**
 * The visual answer to a product search: a single horizontal row of cards with
 * a peek of the next one. Swipe on touch; on wider screens, prev/next chevrons
 * appear and scroll a page at a time (and hide at each end). Cards stagger in.
 */
export default function ProductCarousel({
  products,
  onSelect,
  onAddToCart,
  selectedId,
}: ProductCarouselProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanLeft(scrollLeft > 8);
    setCanRight(scrollLeft + clientWidth < scrollWidth - 8);
  }, []);

  useEffect(() => {
    update();
    const el = scroller.current;
    if (!el) return;
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [update, products.length]);

  const page = (dir: 1 | -1) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  // Arrow keys walk focus between cards (each card is a focusable
  // role="button"); the browser scrolls the focused card into view.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const el = scroller.current;
    if (!el) return;
    const cards = Array.from(el.querySelectorAll<HTMLElement>('[role="button"]'));
    if (cards.length === 0) return;
    const idx = cards.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowRight" ? idx + 1 : idx - 1;
    if (idx === -1 || next < 0 || next >= cards.length) return;
    e.preventDefault();
    cards[next].focus();
  };

  if (products.length === 0) return null;

  return (
    <div className="group relative">
      <motion.div
        ref={scroller}
        variants={container}
        initial="hidden"
        animate="show"
        onKeyDown={handleKeyDown}
        className="no-scrollbar -mx-3 flex snap-x snap-mandatory gap-2.5 overflow-x-auto scroll-smooth px-[calc((100vw-min(78vw,19rem))/2)] py-2 sm:-mx-1 sm:gap-3.5 sm:px-1 sm:scroll-pl-1"
      >
        {products.map((product) => (
          <ProductCard
            key={product.id}
            product={product}
            onSelect={onSelect}
            onAddToCart={onAddToCart}
            selectedId={selectedId}
          />
        ))}
      </motion.div>

      {/* No edge-fade veil — it overlapped the first/last cards (dimming their
          corners, price, and CTA, which read as a "cut" corner). The peek of the
          next card plus the hover-revealed arrows are the scroll affordance. */}

      {/* Prev / next — wider screens only; mobile uses swipe. */}
      <Arrow direction="left" show={canLeft} onClick={() => page(-1)} />
      <Arrow direction="right" show={canRight} onClick={() => page(1)} />
    </div>
  );
}

function Arrow({
  direction,
  show,
  onClick,
}: {
  direction: "left" | "right";
  show: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      tabIndex={show ? 0 : -1}
      aria-label={direction === "left" ? "Scroll left" : "Scroll right"}
      className={`absolute top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-kapruka-line bg-kapruka-card/95 text-ink shadow-lift backdrop-blur transition-all hover:border-kapruka-purple hover:bg-kapruka-purple hover:text-on-purple sm:flex ${
        direction === "left" ? "left-1.5" : "right-1.5"
      } ${
        show
          ? "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          : "pointer-events-none opacity-0"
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
        {direction === "left" ? (
          <path d="M15 18l-6-6 6-6" />
        ) : (
          <path d="M9 18l6-6-6-6" />
        )}
      </svg>
    </button>
  );
}
