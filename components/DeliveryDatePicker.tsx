"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatPrice } from "@/lib/types";
import {
  colomboToday,
  deliveryErrorMessage,
  formatDateLong,
  isPastDate,
  type DeliveryCheck,
  type DeliveryError,
  type DeliveryResolved,
} from "@/lib/delivery";

const easeOut = [0.22, 1, 0.36, 1] as const;
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

interface DeliveryDatePickerProps {
  /** Canonical delivery city (e.g. "Colombo 03"). Validation needs this. */
  city?: string;
  /** Optional product id — enables the perishable (cake/flower) freshness note. */
  productId?: string;
  /** Optional preselected date (YYYY-MM-DD). */
  initialDate?: string;
  /** Receives the validated result (or null while unresolved/errored). */
  onDeliveryResolved?: (resolved: DeliveryResolved | null) => void;
}

/** Calendar cells for a month: leading blanks + ISO date strings. */
function buildCells(year: number, month: number): (string | null)[] {
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (string | null)[] = Array(firstWeekday).fill(null);
  for (let d = 1; d <= days; d++) {
    cells.push(
      `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    );
  }
  return cells;
}

function monthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month, 1)));
}

/**
 * Picks a delivery date and validates it against kapruka_check_delivery. Past
 * dates are disabled (Asia/Colombo), so past_delivery_date can't happen. Results
 * are rendered honestly — a real fee when present, "confirmed at checkout" when
 * not (never invented), a prominent perishable warning, and clear messaging when
 * a date/city isn't deliverable. The validated result is exposed via
 * onDeliveryResolved for the checkout panel.
 */
export default function DeliveryDatePicker({
  city,
  productId,
  initialDate,
  onDeliveryResolved,
}: DeliveryDatePickerProps) {
  const today = useMemo(() => colomboToday(), []);
  const [ty, tm] = useMemo(
    () => [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1],
    [today],
  );

  const [selectedDate, setSelectedDate] = useState<string | null>(
    initialDate && !isPastDate(initialDate, today) ? initialDate : null,
  );
  const start = selectedDate ?? today;
  const [viewYear, setViewYear] = useState(Number(start.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(Number(start.slice(5, 7)) - 1);

  const [status, setStatus] = useState<"idle" | "checking" | "done">("idle");
  const [result, setResult] = useState<DeliveryCheck | null>(null);
  const [error, setError] = useState<DeliveryError | null>(null);
  const requestId = useRef(0);

  // Keep the callback fresh without making it a fetch-effect dependency.
  const resolvedRef = useRef(onDeliveryResolved);
  useEffect(() => {
    resolvedRef.current = onDeliveryResolved;
  }, [onDeliveryResolved]);

  // Validate whenever the date / city / product changes.
  useEffect(() => {
    if (!selectedDate) return;
    if (!city) {
      setStatus("idle");
      setResult(null);
      setError(null);
      resolvedRef.current?.(null);
      return;
    }

    const reqId = ++requestId.current;
    setStatus("checking");
    setError(null);

    (async () => {
      try {
        const res = await fetch("/api/delivery", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ city, date: selectedDate, productId }),
        });
        const data = (await res.json()) as {
          result: DeliveryCheck | null;
          error: DeliveryError | null;
        };
        if (reqId !== requestId.current) return;

        if (data.result) {
          setResult(data.result);
          setError(null);
          resolvedRef.current?.({
            date: selectedDate,
            city,
            fee: data.result.rate,
            available: data.result.available,
            warning: data.result.perishable_warning,
          });
        } else {
          setResult(null);
          setError(data.error ?? { code: null, message: "Couldn't check delivery." });
          resolvedRef.current?.(null);
        }
        setStatus("done");
      } catch {
        if (reqId !== requestId.current) return;
        setResult(null);
        setError({
          code: "network",
          message: "Couldn't reach the delivery service. Please try again.",
        });
        setStatus("done");
        resolvedRef.current?.(null);
      }
    })();
  }, [selectedDate, city, productId]);

  const cells = useMemo(
    () => buildCells(viewYear, viewMonth),
    [viewYear, viewMonth],
  );
  const atFirstMonth = viewYear * 12 + viewMonth <= ty * 12 + tm;

  const shiftMonth = (delta: number) => {
    let y = viewYear;
    let m = viewMonth + delta;
    if (m < 0) {
      m = 11;
      y -= 1;
    } else if (m > 11) {
      m = 0;
      y += 1;
    }
    setViewYear(y);
    setViewMonth(m);
  };

  const pickDate = (date: string) => {
    setSelectedDate(date);
    setViewYear(Number(date.slice(0, 4)));
    setViewMonth(Number(date.slice(5, 7)) - 1);
  };

  return (
    <div className="w-full max-w-[22rem] rounded-2xl border border-kapruka-line bg-kapruka-card p-4 shadow-card">
      {/* Calendar header */}
      <div className="flex items-center justify-between">
        <span className="text-caption font-semibold text-ink">
          {monthLabel(viewYear, viewMonth)}
        </span>
        <div className="flex gap-1">
          <NavBtn
            label="Previous month"
            disabled={atFirstMonth}
            onClick={() => shiftMonth(-1)}
            d="M15 18l-6-6 6-6"
          />
          <NavBtn
            label="Next month"
            onClick={() => shiftMonth(1)}
            d="M9 18l6-6-6-6"
          />
        </div>
      </div>

      {/* Weekday row */}
      <div className="mt-3 grid grid-cols-7 gap-1">
        {WEEKDAYS.map((w) => (
          <span
            key={w}
            className="py-1 text-center text-[0.68rem] font-semibold uppercase tracking-wide text-ink-faint"
          >
            {w}
          </span>
        ))}
      </div>

      {/* Day grid */}
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((cell, i) => {
          if (!cell) return <span key={`b${i}`} />;
          const past = isPastDate(cell, today);
          const isSelected = cell === selectedDate;
          const isToday = cell === today;
          const day = Number(cell.slice(8, 10));
          return (
            <button
              key={cell}
              type="button"
              disabled={past}
              aria-pressed={isSelected}
              aria-label={formatDateLong(cell)}
              onClick={() => pickDate(cell)}
              className={`flex h-9 items-center justify-center rounded-lg text-caption font-medium transition-colors disabled:cursor-not-allowed ${
                isSelected
                  ? "bg-kapruka-purple text-on-purple shadow-soft"
                  : past
                    ? "text-ink-faint opacity-40"
                    : isToday
                      ? "text-kapruka-purple ring-1 ring-kapruka-purple/40 hover:bg-kapruka-purple-soft"
                      : "text-ink hover:bg-kapruka-purple-soft"
              }`}
            >
              {day}
            </button>
          );
        })}
      </div>

      {/* Resolved date + validation result */}
      <div className="mt-4 border-t border-kapruka-line pt-3.5">
        {!selectedDate ? (
          <p className="text-caption text-muted-text">
            Pick a delivery date to check availability.
          </p>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-caption text-muted-text">Deliver on</span>
              <span className="text-caption font-semibold text-ink">
                {formatDateLong(selectedDate)}
              </span>
            </div>

            <div className="mt-2.5 min-h-[2.5rem]">
              <AnimatePresence mode="wait">
                {!city ? (
                  <Fade key="nocity">
                    <p className="text-caption text-muted-text">
                      Add a delivery city to check the date.
                    </p>
                  </Fade>
                ) : status === "checking" ? (
                  <Fade key="checking">
                    <div className="flex items-center gap-2 text-caption text-muted-text">
                      <Spinner /> Checking delivery to {city}…
                    </div>
                  </Fade>
                ) : error ? (
                  <Fade key="error">
                    <Notice tone="error">
                      {error.code === "network" ? error.message : deliveryErrorMessage(error)}
                    </Notice>
                  </Fade>
                ) : result && !result.available ? (
                  <Fade key="unavailable">
                    <Notice tone="error">
                      {result.reason ??
                        `Delivery to ${result.city} isn't available on this date.`}
                    </Notice>
                    {result.next_available_date && (
                      <button
                        type="button"
                        onClick={() => pickDate(result.next_available_date as string)}
                        className="mt-2 text-caption font-semibold text-kapruka-purple hover:text-kapruka-purple-hover"
                      >
                        Next available: {formatDateLong(result.next_available_date)}
                      </button>
                    )}
                  </Fade>
                ) : result ? (
                  <Fade key="available">
                    <div className="flex items-center gap-1.5 text-caption font-semibold text-emerald-700">
                      <CheckIcon /> Delivers to {result.city}
                    </div>
                    <p className="mt-1 text-caption text-muted-text">
                      {result.rate != null
                        ? `Delivery fee: ${formatPrice({ amount: result.rate, currency: result.currency })}`
                        : "Delivery fee confirmed at checkout."}
                    </p>
                    {result.perishable_warning && (
                      <Notice tone="warning" className="mt-2.5">
                        {result.perishable_warning}
                      </Notice>
                    )}
                  </Fade>
                ) : null}
              </AnimatePresence>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Fade({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.22, ease: easeOut }}
    >
      {children}
    </motion.div>
  );
}

function Notice({
  tone,
  className,
  children,
}: {
  tone: "warning" | "error";
  className?: string;
  children: React.ReactNode;
}) {
  const styles =
    tone === "warning"
      ? "border-kapruka-gold/40 bg-kapruka-gold-soft text-kapruka-gold-hover"
      : "border-red-200 bg-red-50 text-red-700";
  return (
    <div
      className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-caption leading-snug ${styles} ${className ?? ""}`}
    >
      <span aria-hidden className="mt-0.5 shrink-0">
        {tone === "warning" ? "⚠" : "✕"}
      </span>
      <span>{children}</span>
    </div>
  );
}

function NavBtn({
  label,
  d,
  onClick,
  disabled,
}: {
  label: string;
  d: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="flex h-7 w-7 items-center justify-center rounded-lg border border-kapruka-line text-ink transition-colors hover:border-kapruka-purple/40 hover:text-kapruka-purple disabled:cursor-not-allowed disabled:opacity-30"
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
        <path d={d} />
      </svg>
    </button>
  );
}

function Spinner() {
  return (
    <motion.span
      className="h-3.5 w-3.5 rounded-full border-2 border-kapruka-purple/25 border-t-kapruka-purple"
      animate={{ rotate: 360 }}
      transition={{ duration: 0.7, repeat: Infinity, ease: "linear" }}
    />
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}
