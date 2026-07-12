"use client";

import { motion } from "framer-motion";
import type { CheckoutProfile, RecipientChoice } from "@/lib/order";

const easeOut = [0.22, 1, 0.36, 1] as const;

/**
 * Magic Checkout — the "Who's this for?" quick-action chips. Rendered under the
 * agent's checkout-opening turn (when it appended [[recipient_chooser]]). One tap
 * prefills the whole checkout panel from saved details, skipping the form:
 *   • "For me"        → the shopper's own saved profile
 *   • "For <name>"    → a saved recipient's delivery details
 *   • "Someone new"   → hands back to the agent to collect details conversationally
 *
 * The agent never needs the recipient names — the client owns them. Brand-purple
 * chips (gold is reserved for the checkout CTA); custom icons, no emoji.
 */
export default function RecipientChooser({
  profile,
  onChoose,
}: {
  profile: CheckoutProfile | null;
  onChoose: (choice: RecipientChoice) => void;
}) {
  const recipients = profile?.recipients ?? [];
  // "For me" only makes sense when we have something of the shopper's to fill.
  const hasSelf = Boolean(profile?.customer);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: easeOut }}
      className="flex flex-col gap-2 rounded-2xl border border-kapruka-line bg-kapruka-card px-3.5 py-3 shadow-soft"
    >
      <span className="text-overline uppercase tracking-wide text-ink-faint">
        Who&rsquo;s this for?
      </span>
      <div className="flex flex-wrap gap-2">
        {hasSelf && (
          <Chip onClick={() => onChoose({ kind: "self" })} icon={<UserIcon />}>
            For me
          </Chip>
        )}
        {recipients.map((r) => (
          <Chip
            key={r.name}
            onClick={() => onChoose({ kind: "recipient", name: r.name })}
            icon={<HeartIcon />}
          >
            For {r.name}
          </Chip>
        ))}
        <Chip onClick={() => onChoose({ kind: "new" })} icon={<PlusIcon />} subtle>
          Someone new
        </Chip>
      </div>
    </motion.div>
  );
}

function Chip({
  children,
  onClick,
  icon,
  subtle,
}: {
  children: React.ReactNode;
  onClick: () => void;
  icon: React.ReactNode;
  subtle?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-caption font-medium transition-all active:scale-95 ${
        subtle
          ? "border-kapruka-line bg-kapruka-card text-ink hover:border-kapruka-purple/40 hover:text-kapruka-purple"
          : "border-transparent bg-kapruka-purple-soft text-kapruka-purple hover:bg-kapruka-purple hover:text-on-purple active:bg-kapruka-purple active:text-on-purple"
      }`}
    >
      <span className="shrink-0" aria-hidden>
        {icon}
      </span>
      {children}
    </button>
  );
}

const ICON = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className: "h-4 w-4",
  "aria-hidden": true,
};

function UserIcon() {
  return (
    <svg {...ICON}>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </svg>
  );
}

function HeartIcon() {
  return (
    <svg {...ICON}>
      <path d="M12 20s-7-4.3-7-9a4 4 0 0 1 7-2.5A4 4 0 0 1 19 11c0 4.7-7 9-7 9z" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg {...ICON}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
