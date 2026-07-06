"use client";

/**
 * "Fly to bag" — the gold thread touching the bag. On Add-to-bag, ONE small
 * gold dot arcs from the tapped control to the header bag button, then the
 * cart badge's own spring takes over. A one-shot arrival (~0.5s), never a
 * loop, honouring the brand-motion law.
 *
 * Pure DOM + Web Animations API — no React state, portalling, or re-renders:
 * the dot is appended to <body>, animated, and removed on finish. No-ops
 * gracefully when reduced motion is set, either end is missing/off-screen,
 * or WAAPI is unavailable.
 */

/** Marks the header bag button as the flight destination. */
export const BAG_TARGET_ATTR = "data-bag-target";

export function flyToBag(from: HTMLElement | null): void {
  if (typeof window === "undefined" || !from) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (typeof from.animate !== "function") return;

  const target = document.querySelector<HTMLElement>(`[${BAG_TARGET_ATTR}]`);
  if (!target) return;

  const a = from.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  if (!a.width || !b.width) return;

  const size = 12;
  const dot = document.createElement("span");
  dot.setAttribute("aria-hidden", "true");
  // Brand tokens via the CSS variables (space-separated RGB channels).
  Object.assign(dot.style, {
    position: "fixed",
    left: `${a.left + a.width / 2 - size / 2}px`,
    top: `${a.top + a.height / 2 - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "9999px",
    background: "rgb(var(--kap-gold))",
    boxShadow: "0 0 0 4px rgb(var(--kap-gold) / 0.25)",
    zIndex: "90",
    pointerEvents: "none",
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(dot);

  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  // Arc height scales gently with the flight distance, clamped sane.
  const lift = Math.min(90, Math.max(36, Math.abs(dy) * 0.35 + 30));

  const anim = dot.animate(
    [
      { transform: "translate(0px, 0px) scale(1)", opacity: 1, offset: 0 },
      {
        transform: `translate(${dx * 0.5}px, ${dy * 0.5 - lift}px) scale(0.9)`,
        opacity: 1,
        offset: 0.55,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(0.35)`,
        opacity: 0.35,
        offset: 1,
      },
    ],
    { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  );
  anim.onfinish = () => dot.remove();
  anim.oncancel = () => dot.remove();
}
