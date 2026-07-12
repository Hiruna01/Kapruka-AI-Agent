"use client";

/**
 * The app's three button tiers — the single source of CTA hierarchy:
 *
 *  - `primary`   solid brand purple, white text. Send, New conversation,
 *                Add to bag — every ordinary primary action.
 *  - `secondary` white card + hairline + purple text. Cart pill, chips,
 *                Edit order — supporting actions.
 *  - `gold`      gold fill, deep-purple text. TRANSACTIONAL ONLY — the pay
 *                CTAs (Place Order / Create pay link / Continue to payment).
 *                When the customer sees gold fill, money is about to move.
 *
 * No gradients, no glow shadows: depth comes from the hairline/soft-shadow
 * vocabulary shared with cards. Controls use the `rounded-xl` (12px) radius.
 */

const TIERS = {
  primary:
    "bg-kapruka-purple text-on-purple shadow-soft hover:bg-kapruka-purple-hover",
  secondary:
    "border border-kapruka-line bg-kapruka-card text-kapruka-purple shadow-soft hover:border-kapruka-purple/30",
  gold: "bg-kapruka-gold text-on-gold shadow-soft hover:bg-kapruka-gold-hover",
} as const;

export type ButtonTier = keyof typeof TIERS;

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tier?: ButtonTier;
}

export default function Button({
  tier = "primary",
  className = "",
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-caption font-semibold transition-all hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-kapruka-purple/40 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:hover:translate-y-0 ${TIERS[tier]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
