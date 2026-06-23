import type { KaprukaCurrency } from "@/lib/types";

/**
 * Delivery-check logic — pure, React-free. Mirrors the kapruka_check_delivery
 * contract (confirmed via scripts/probe-check-delivery.ts):
 *   success → object { city, checked_date, available, rate, currency, reason,
 *                      next_available_date, perishable_warning }
 *   failure → a PLAIN STRING like "Error (city_not_found): Unknown city '...'"
 *
 * Honest-data rule: we only treat a positive numeric `rate` as a real fee.
 * Anything else surfaces as "confirmed at checkout" — we never invent a number.
 */

export interface DeliveryCheck {
  city: string;
  checked_date: string;
  available: boolean;
  /** A real, positive delivery fee, else null ("confirmed at checkout"). */
  rate: number | null;
  currency: KaprukaCurrency;
  reason: string | null;
  next_available_date: string | null;
  perishable_warning: string | null;
}

export interface DeliveryError {
  code: string | null;
  message: string;
}

/** The validated result exposed upward (e.g. to the checkout panel). */
export interface DeliveryResolved {
  date: string;
  city: string;
  fee: number | null;
  available: boolean;
  warning: string | null;
}

/** Today's date as YYYY-MM-DD in Asia/Colombo (en-CA formats ISO-style). */
export function colomboToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** True when `date` (YYYY-MM-DD) is before Colombo today — ISO strings sort. */
export function isPastDate(date: string, today = colomboToday()): boolean {
  return date < today;
}

/** "2026-06-22" → "Mon, 22 Jun 2026" (display only; parsed as a plain date). */
export function formatDateLong(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

const ERROR_RE = /^Error\s*(?:\(([^)]+)\))?:\s*([\s\S]*)$/i;

/**
 * Normalise a check_delivery payload into either a structured result or an
 * error. Success is an object (has `available`); failure is an "Error (...)"
 * string. The fee is only kept when it's a positive number.
 */
export function parseDeliveryPayload(raw: unknown): {
  result: DeliveryCheck | null;
  error: DeliveryError | null;
} {
  if (typeof raw === "string") {
    const m = raw.match(ERROR_RE);
    if (m) return { result: null, error: { code: m[1] ?? null, message: (m[2] || raw).trim() } };
    return { result: null, error: { code: null, message: raw } };
  }

  if (raw && typeof raw === "object" && "available" in raw) {
    const o = raw as Record<string, unknown>;
    const rate = typeof o.rate === "number" ? o.rate : null;
    return {
      result: {
        city: typeof o.city === "string" ? o.city : "",
        checked_date: typeof o.checked_date === "string" ? o.checked_date : "",
        available: Boolean(o.available),
        rate: rate && rate > 0 ? rate : null,
        currency: (typeof o.currency === "string" ? o.currency : "LKR") as KaprukaCurrency,
        reason: typeof o.reason === "string" ? o.reason : null,
        next_available_date:
          typeof o.next_available_date === "string" ? o.next_available_date : null,
        perishable_warning:
          typeof o.perishable_warning === "string" ? o.perishable_warning : null,
      },
      error: null,
    };
  }

  return { result: null, error: { code: null, message: "No delivery data returned." } };
}

/** A friendly, user-facing message for a delivery error. */
export function deliveryErrorMessage(error: DeliveryError): string {
  switch (error.code) {
    case "city_not_found":
      return "We couldn't find that city. Try a nearby town or a different spelling.";
    case "date_not_deliverable":
    case "city_not_deliverable":
      return "That date isn't available for delivery. Try another day.";
    default:
      if (/rate limit/i.test(error.message)) {
        return "We're checking a lot right now — give it a moment and try again.";
      }
      return "Couldn't check delivery for that date. Please try again.";
  }
}
