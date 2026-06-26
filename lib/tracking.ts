import type { ToolResult } from "@/lib/types";
import { formatPrice, type KaprukaCurrency } from "@/lib/types";

/** The MCP tool whose result is rendered as a delivery-tracking timeline card. */
export const TRACK_TOOL = "kapruka_track_order";

/**
 * Where an order sits in its lifecycle. Derived from the raw `status` /
 * `status_display` string via {@link normalizeStatus} — never assumed. `unknown`
 * is a safe fallback that simply skips the canonical "future" stages.
 */
export type TrackingStatusKind =
  | "received"
  | "confirmed"
  | "preparing"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "cancelled"
  | "unknown";

/** One node on the rendered timeline. `future` steps carry no timestamp. */
export interface TrackingStep {
  label: string;
  /** Pre-formatted timestamp string from the MCP (Asia/Colombo); null = future. */
  timestamp: string | null;
  state: "done" | "current" | "future";
}

export interface TrackingItem {
  name: string;
  qty: number;
  /** "Rs 4,970" — null when no usable price was returned. */
  lineLabel: string | null;
}

export interface TrackingRecipient {
  name: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
}

/**
 * The clean, render-ready view a tracking card consumes. All quirks of the raw
 * MCP payload (string-or-object amount, HTML-littered phone, ALL-CAPS names,
 * pre-formatted timestamps) are resolved here so the component stays dumb.
 */
export interface TrackingView {
  orderNumber: string;
  statusKind: TrackingStatusKind;
  statusDisplay: string;
  isDelivered: boolean;
  isCancelled: boolean;
  orderDate: string | null;
  deliveryDate: string | null;
  amountLabel: string | null;
  steps: TrackingStep[];
  recipient: TrackingRecipient | null;
  comments: string | null;
  greeting: string | null;
  items: TrackingItem[];
  flags: { photo: boolean; video: boolean; liveTracking: boolean };
}

// ─────────────────────────────────────────────────────────────────────────
//  Canonical lifecycle ladder
//
//  Real `progress[]` entries are the source of truth for what HAS happened
//  (each carries a real timestamp). To honour the "future steps look muted"
//  design without fabricating any timestamped fact, we append the canonical
//  stages the order hasn't reached yet — labels only, no invented times.
// ─────────────────────────────────────────────────────────────────────────

const LADDER: { kind: TrackingStatusKind; label: string }[] = [
  { kind: "confirmed", label: "Order confirmed" },
  { kind: "preparing", label: "Preparing your order" },
  { kind: "shipped", label: "Shipped" },
  { kind: "out_for_delivery", label: "Out for delivery" },
  { kind: "delivered", label: "Delivered" },
];

/** Rank of a status on the LADDER (confirmed/received share rank 0). -1 = off-ladder. */
function statusRank(kind: TrackingStatusKind): number {
  if (kind === "received") return 0;
  const i = LADDER.findIndex((s) => s.kind === kind);
  return i;
}

/**
 * Map a raw status / display string onto a lifecycle kind. Tolerant of spacing,
 * hyphens, and display-label variants. The "out for delivery" check runs BEFORE
 * the plain "delivered" check, since the former contains the latter as a
 * substring and the more specific phrase must win.
 */
export function normalizeStatus(raw: string): TrackingStatusKind {
  const s = raw.toLowerCase().replace(/[_-]+/g, " ").trim();
  if (!s) return "unknown";
  if (s.includes("cancel")) return "cancelled";
  if (s.includes("out for delivery") || s.includes("dispatch")) return "out_for_delivery";
  if (/\bdelivered\b/.test(s)) return "delivered";
  if (s.includes("ship") || s.includes("transit")) return "shipped";
  if (s.includes("prepar") || s.includes("process") || s.includes("packing")) return "preparing";
  if (s.includes("confirm")) return "confirmed";
  if (s.includes("receiv")) return "received";
  return "unknown";
}

// ── Sanitizers ─────────────────────────────────────────────────────────────

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Strip stray HTML fragments (the API leaks things like `0716608447<BR`). */
function stripHtml(value: string): string {
  return value.replace(/<[^>]*>?/g, "").replace(/&[a-z]+;/gi, " ").trim();
}

/** "NETHMI HEMASOORIYA" → "Nethmi Hemasooriya". Leaves mixed-case strings alone. */
function titleCase(value: string): string {
  if (!/[a-z]/.test(value) || value === value.toUpperCase()) {
    return value
      .toLowerCase()
      .replace(/\b([a-z])/g, (_, c: string) => c.toUpperCase());
  }
  return value;
}

/** Phone: keep the leading number, drop the HTML/junk tail. "0716608447<BR" → "0716608447". */
function cleanPhone(value: string): string {
  const cleaned = stripHtml(value).replace(/[^\d+\s]/g, "").trim();
  return cleaned;
}

/** Coerce the amount (string OR { value, currency }) into a display label. */
function amountLabel(value: unknown): string | null {
  let raw = "";
  let currency: KaprukaCurrency = "LKR";
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    raw = str(o.value);
    if (str(o.currency)) currency = str(o.currency) as KaprukaCurrency;
  } else {
    raw = str(value);
  }
  if (!raw) return null;
  const amount = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return formatPrice({ amount, currency });
}

// ── Step assembly ────────────────────────────────────────────────────────

interface RawStep {
  step: string;
  timestamp: string;
}

function readProgress(value: unknown): RawStep[] {
  if (!Array.isArray(value)) return [];
  const out: RawStep[] = [];
  for (const it of value) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const step = str(o.step);
    if (!step) continue;
    out.push({ step, timestamp: str(o.timestamp) });
  }
  return out;
}

/**
 * Build the timeline: real progress entries first (all `done`, the last one the
 * `current` highlight), then the canonical stages still ahead as muted `future`
 * nodes. When the MCP returns no progress at all, fall back to the LADDER with
 * the current status highlighted (labels only — no invented timestamps). No
 * future tail for a delivered or cancelled order.
 */
export function buildSteps(progress: RawStep[], kind: TrackingStatusKind): TrackingStep[] {
  const terminal = kind === "delivered" || kind === "cancelled";
  const rank = statusRank(kind);

  const futureTail: TrackingStep[] =
    terminal || rank < 0
      ? []
      : LADDER.filter((s) => statusRank(s.kind) > rank).map((s) => ({
          label: s.label,
          timestamp: null,
          state: "future" as const,
        }));

  if (progress.length > 0) {
    const real: TrackingStep[] = progress.map((p, i) => ({
      label: p.step,
      timestamp: p.timestamp || null,
      state: i === progress.length - 1 ? "current" : "done",
    }));
    return [...real, ...futureTail];
  }

  // No real progress — synthesize from the ladder (status-derived, not invented).
  if (rank < 0) return [];
  return LADDER.map((s, i) => ({
    label: s.label,
    timestamp: null,
    state: i < rank ? "done" : i === rank ? "current" : "future",
  }));
}

// ── Entry point ────────────────────────────────────────────────────────────

/**
 * If a tool result is a `kapruka_track_order` JSON payload, normalize it into a
 * render-ready {@link TrackingView}. Returns `null` for any other tool, an
 * errored result, a non-object payload (e.g. a markdown string when the agent
 * forgot `response_format:'json'`, or an `"Error: …"` failure that won't parse),
 * or a payload missing both an order number and any progress — so callers can
 * simply skip rendering the card and let the agent's prose stand.
 */
export function trackingFromResult(result: ToolResult): TrackingView | null {
  if (result.toolName !== TRACK_TOOL || result.isError) return null;
  const data = result.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const o = data as Record<string, unknown>;

  const orderNumber = str(o.order_number);
  const progress = readProgress(o.progress);
  // Need at least an order number or a timeline to be worth a card.
  if (!orderNumber && progress.length === 0) return null;

  const statusRaw = str(o.status) || str(o.status_display);
  const statusKind = normalizeStatus(statusRaw);
  const statusDisplay =
    str(o.status_display) || (statusRaw ? titleCase(statusRaw) : "In progress");

  const rec = (o.recipient ?? null) as Record<string, unknown> | null;
  let recipient: TrackingRecipient | null = null;
  if (rec && typeof rec === "object") {
    const name = stripHtml(str(rec.name));
    const address = stripHtml(str(rec.address));
    const city = stripHtml(str(rec.city));
    const phone = cleanPhone(str(rec.phone));
    if (name || address || city || phone) {
      recipient = {
        name: name ? titleCase(name) : null,
        address: address || null,
        city: city ? titleCase(city) : null,
        phone: phone || null,
      };
    }
  }

  const items: TrackingItem[] = Array.isArray(o.items)
    ? o.items
        .map((it): TrackingItem | null => {
          if (!it || typeof it !== "object") return null;
          const x = it as Record<string, unknown>;
          const name = str(x.name);
          if (!name) return null;
          const qty = Number.isFinite(Number(x.quantity)) ? Number(x.quantity) : 1;
          const price = Number(x.selling_price);
          return {
            name,
            qty,
            lineLabel:
              Number.isFinite(price) && price > 0
                ? formatPrice({ amount: price, currency: "LKR" })
                : null,
          };
        })
        .filter((x): x is TrackingItem => x !== null)
    : [];

  const greetingRaw = stripHtml(str(o.greeting_message));
  const greeting =
    greetingRaw && greetingRaw.toUpperCase() !== "NO PERSONAL MESSAGE" ? greetingRaw : null;

  return {
    orderNumber,
    statusKind,
    statusDisplay,
    isDelivered: statusKind === "delivered",
    isCancelled: statusKind === "cancelled",
    orderDate: str(o.order_date) || null,
    deliveryDate: str(o.delivery_date) || null,
    amountLabel: amountLabel(o.amount),
    steps: buildSteps(progress, statusKind),
    recipient,
    comments: stripHtml(str(o.comments)) || null,
    greeting,
    items,
    flags: {
      photo: o.has_delivery_photo === true,
      video: o.has_delivery_video === true,
      liveTracking: o.live_tracking_available === true,
    },
  };
}
