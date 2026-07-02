"use client";

import { motion, useReducedMotion, type Variants } from "framer-motion";
import type { TrackingStep, TrackingView } from "@/lib/tracking";

const easeOut = [0.22, 1, 0.36, 1] as const;

interface DeliveryTrackingCardProps {
  data: TrackingView;
}

/**
 * In-chat delivery-tracking timeline card. Renders a `kapruka_track_order`
 * result as a clean, premium vertical timeline (Apple/ChatGPT register) on the
 * Kapruka surface: completed steps read as active (filled + solid connector),
 * the current step is highlighted (a soft pulse while still in transit), and the
 * canonical stages still ahead sit muted with a dashed connector. The agent's
 * one-line reply carries the verdict; this card carries every detail.
 *
 * Animations are tasteful and gated on reduced motion: a fade-up entrance, a
 * staggered step reveal, a connector progress-line fill (scaleY), and a single
 * current-step pulse — nothing overdone.
 */
export default function DeliveryTrackingCard({ data }: DeliveryTrackingCardProps) {
  const reduce = useReducedMotion();
  const tone = statusTone(data);

  const meta = [data.orderDate && `Ordered ${data.orderDate}`, data.amountLabel]
    .filter(Boolean)
    .join(" · ");

  const container: Variants = {
    hidden: {},
    show: {
      transition: { delayChildren: reduce ? 0 : 0.08, staggerChildren: reduce ? 0 : 0.05 },
    },
  };
  const item: Variants = {
    hidden: reduce ? { opacity: 0 } : { opacity: 0, y: 8 },
    show: { opacity: 1, y: 0, transition: { duration: 0.34, ease: easeOut } },
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, ease: easeOut }}
      aria-label={`Tracking for order ${data.orderNumber}`}
      className="flex w-full max-w-[24rem] flex-col rounded-2xl border border-kapruka-line bg-kapruka-card p-4 shadow-soft sm:p-5"
    >
      <motion.div variants={container} initial="hidden" animate="show" className="flex flex-col gap-4">
        {/* Header — order ref on the left, status chip on the right. */}
        <motion.div variants={item} className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="text-overline uppercase text-ink-faint">Order tracking</span>
            {data.orderNumber && (
              <p className="mt-1 truncate font-display text-body-lg font-semibold tracking-tight text-ink">
                {data.orderNumber}
              </p>
            )}
            {meta && <p className="mt-0.5 text-caption text-muted-text">{meta}</p>}
          </div>
          <StatusChip tone={tone} label={data.statusDisplay} pulse={tone.live} reduce={Boolean(reduce)} />
        </motion.div>

        {/* Delivery-date banner — the single most useful fact, made prominent. */}
        {data.deliveryDate && (
          <motion.div
            variants={item}
            className="flex items-center gap-2.5 rounded-xl bg-kapruka-card-muted px-3 py-2.5"
          >
            <CalendarIcon className="h-4 w-4 shrink-0 text-kapruka-purple" />
            <span className="text-caption text-muted-text">
              {data.isDelivered ? "Delivered on" : "Estimated delivery"}
            </span>
            <span className="ml-auto text-caption font-semibold text-ink">{data.deliveryDate}</span>
          </motion.div>
        )}

        {/* The timeline. */}
        {data.steps.length > 0 && (
          <motion.ol variants={item} className="flex flex-col">
            {data.steps.map((step, i) => (
              <TimelineRow
                key={`${i}-${step.label}`}
                step={step}
                isLast={i === data.steps.length - 1}
                tone={tone}
                reduce={Boolean(reduce)}
              />
            ))}
          </motion.ol>
        )}

        {/* Items in the order. */}
        {data.items.length > 0 && (
          <motion.ul variants={item} className="flex flex-col gap-2 border-t border-kapruka-line pt-3.5">
            {data.items.map((it, i) => (
              <li key={i} className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-6 min-w-6 place-items-center rounded-lg bg-kapruka-purple-soft px-1.5 text-micro font-semibold text-kapruka-purple">
                    {it.qty}
                  </span>
                  <span className="truncate text-caption text-ink">{it.name}</span>
                </div>
                {it.lineLabel && (
                  <span className="shrink-0 text-caption font-semibold tabular-nums text-ink">
                    {it.lineLabel}
                  </span>
                )}
              </li>
            ))}
          </motion.ul>
        )}

        {/* Recipient — name + address + city + phone (the customer's own order). */}
        {data.recipient && (
          <motion.div
            variants={item}
            className="flex flex-col gap-0.5 rounded-xl bg-kapruka-card-muted px-3 py-2.5"
          >
            <span className="text-overline uppercase text-ink-faint">Delivering to</span>
            {data.recipient.name && (
              <span className="text-caption font-semibold text-ink">{data.recipient.name}</span>
            )}
            {(data.recipient.address || data.recipient.city) && (
              <span className="text-caption leading-snug text-muted-text">
                {[data.recipient.address, data.recipient.city].filter(Boolean).join(", ")}
              </span>
            )}
            {data.recipient.phone && (
              <span className="text-caption tabular-nums text-muted-text">{data.recipient.phone}</span>
            )}
          </motion.div>
        )}

        {/* Gift message, if one was attached. */}
        {data.greeting && (
          <motion.p variants={item} className="text-caption italic leading-snug text-muted-text">
            &ldquo;{data.greeting}&rdquo;
          </motion.p>
        )}

        {/* Capability flags — only when the MCP actually reports them true. */}
        {(data.flags.photo || data.flags.video || data.flags.liveTracking) && (
          <motion.div variants={item} className="flex flex-wrap gap-1.5">
            {data.flags.liveTracking && <FlagChip label="Live tracking" />}
            {data.flags.photo && <FlagChip label="Delivery photo" />}
            {data.flags.video && <FlagChip label="Delivery video" />}
          </motion.div>
        )}
      </motion.div>
    </motion.section>
  );
}

/** One timeline node + its connector + label/timestamp. */
function TimelineRow({
  step,
  isLast,
  tone,
  reduce,
}: {
  step: TrackingStep;
  isLast: boolean;
  tone: StatusTone;
  reduce: boolean;
}) {
  const done = step.state === "done";
  const current = step.state === "current";
  // The connector below a node is "filled" once we've moved past that node.
  const connectorFilled = done;

  return (
    <li className="flex gap-3">
      {/* Node + connector column. */}
      <div className="flex flex-col items-center">
        <Node step={step} tone={tone} reduce={reduce} />
        {!isLast && (
          <div className="relative my-0.5 w-px flex-1 overflow-hidden">
            {/* Muted base rail (dashed for the future segment). */}
            <div
              className={`absolute inset-0 ${
                connectorFilled ? "bg-kapruka-line" : "border-l border-dashed border-kapruka-line"
              }`}
            />
            {/* Animated fill for completed segments — the gold thread, literally
                tracing the travelled path; grows top→bottom. */}
            {connectorFilled && (
              <motion.div
                className="absolute inset-x-0 top-0 bottom-0 bg-kapruka-gold"
                initial={reduce ? { scaleY: 1 } : { scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ duration: reduce ? 0 : 0.5, ease: easeOut, delay: reduce ? 0 : 0.1 }}
                style={{ originY: 0 }}
              />
            )}
          </div>
        )}
      </div>

      {/* Label + timestamp. */}
      <div className={`min-w-0 ${isLast ? "pb-0" : "pb-4"} pt-0.5`}>
        <p
          className={`text-caption leading-snug ${
            current ? "font-semibold text-ink" : done ? "text-ink" : "text-ink-faint"
          }`}
        >
          {step.label}
        </p>
        {step.timestamp && (
          <p className="mt-0.5 text-micro tabular-nums text-muted-text">{step.timestamp}</p>
        )}
      </div>
    </li>
  );
}

/** The circular timeline marker for a step. */
function Node({ step, tone, reduce }: { step: TrackingStep; tone: StatusTone; reduce: boolean }) {
  if (step.state === "future") {
    return (
      <span
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-dashed border-kapruka-line bg-kapruka-card"
        aria-hidden="true"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-kapruka-line" />
      </span>
    );
  }

  if (step.state === "done") {
    // A travelled node on the gold thread — pale gold fill, purple check.
    return (
      <span
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-kapruka-gold/25 text-kapruka-purple"
        aria-hidden="true"
      >
        <CheckIcon className="h-3 w-3" />
      </span>
    );
  }

  // current — highlighted; a soft pulse ring only while the order is still moving.
  return (
    <span className="relative grid h-5 w-5 shrink-0 place-items-center" aria-hidden="true">
      {tone.live && !reduce && (
        <motion.span
          className={`absolute inset-0 rounded-full ${tone.ringBg}`}
          animate={{ opacity: [0.5, 0, 0.5], scale: [1, 1.7, 1] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
        />
      )}
      <span className={`relative grid h-5 w-5 place-items-center rounded-full ${tone.nodeBg} ${tone.nodeText} ring-2 ${tone.ring}`}>
        {tone.icon === "x" ? <XIcon className="h-3 w-3" /> : <CheckIcon className="h-3 w-3" />}
      </span>
    </span>
  );
}

function StatusChip({
  tone,
  label,
  pulse,
  reduce,
}: {
  tone: StatusTone;
  label: string;
  pulse: boolean;
  reduce: boolean;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-micro font-semibold ${tone.chipBg} ${tone.chipText}`}
    >
      {pulse && !reduce ? (
        <motion.span
          className={`h-1.5 w-1.5 rounded-full ${tone.dot}`}
          animate={{ opacity: [0.4, 1, 0.4], scale: [0.85, 1, 0.85] }}
          transition={{ duration: 1.2, repeat: Infinity, ease: "easeInOut" }}
        />
      ) : (
        <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
      )}
      {label}
    </span>
  );
}

function FlagChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-kapruka-line bg-kapruka-card px-2.5 py-1 text-micro font-medium text-muted-text">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      {label}
    </span>
  );
}

// ── Status tone → colour mapping ───────────────────────────────────────────

interface StatusTone {
  /** Whether the order is still in motion (drives the current-step pulse). */
  live: boolean;
  icon: "check" | "x";
  chipBg: string;
  chipText: string;
  dot: string;
  nodeBg: string;
  nodeText: string;
  ring: string;
  ringBg: string;
}

function statusTone(data: TrackingView): StatusTone {
  if (data.isCancelled) {
    return {
      live: false,
      icon: "x",
      chipBg: "bg-rose-50",
      chipText: "text-rose-600",
      dot: "bg-rose-500",
      nodeBg: "bg-rose-500",
      nodeText: "text-white",
      ring: "ring-rose-100",
      ringBg: "bg-rose-400/30",
    };
  }
  if (data.isDelivered) {
    return {
      live: false,
      icon: "check",
      chipBg: "bg-emerald-50",
      chipText: "text-emerald-600",
      dot: "bg-emerald-500",
      nodeBg: "bg-emerald-500",
      nodeText: "text-white",
      ring: "ring-emerald-100",
      ringBg: "bg-emerald-400/30",
    };
  }
  // In progress — on-brand purple for the live node/chip; the travelled
  // connectors carry the gold thread.
  return {
    live: true,
    icon: "check",
    chipBg: "bg-kapruka-purple-soft",
    chipText: "text-kapruka-purple",
    dot: "bg-kapruka-purple",
    nodeBg: "bg-kapruka-purple",
    nodeText: "text-on-purple",
    ring: "ring-kapruka-purple/15",
    ringBg: "bg-kapruka-purple/30",
  };
}

// ── Icons ──────────────────────────────────────────────────────────────────

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

function CalendarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9h18M8 3v3M16 3v3" />
    </svg>
  );
}
