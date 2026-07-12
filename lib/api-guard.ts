/**
 * Lightweight abuse guards for the money/credit-spending API routes
 * (/api/chat, /api/order, /api/describe): a same-origin check + a per-IP
 * fixed-window rate limit. No external dependency — the counters live in a
 * module-scoped Map, so the limit is PER SERVER INSTANCE (a burst floor on
 * serverless, not a global quota). It is defense-in-depth: the hard per-user
 * cap for chat is the DB-backed daily limit (see lib/supabase/settings-server);
 * this stops rapid-fire scripts and cross-site embedding from draining the
 * Anthropic balance or the Kapruka order cap.
 *
 * Pure/dependency-free so it can run in any route without touching Supabase.
 */

// ── Rate limiter (in-memory fixed window) ────────────────────────────────────

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
/** Hard cap on tracked keys, so a spray of unique IPs can't grow this forever. */
const MAX_BUCKETS = 5000;

export interface RateLimitDecision {
  ok: boolean;
  /** Seconds until the window resets (for a Retry-After header). */
  retryAfterSec: number;
}

/**
 * Count one hit for `key` in a `windowMs` window; ok while at/under `limit`.
 * Opportunistically evicts expired buckets (and hard-clears if the map somehow
 * blows past the cap) to keep memory bounded.
 */
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitDecision {
  const now = Date.now();

  if (buckets.size > MAX_BUCKETS) {
    for (const [k, b] of Array.from(buckets.entries())) {
      if (b.resetAt <= now) buckets.delete(k);
    }
    if (buckets.size > MAX_BUCKETS) buckets.clear();
  }

  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSec: 0 };
  }
  b.count += 1;
  if (b.count > limit) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
  }
  return { ok: true, retryAfterSec: 0 };
}

// ── Client IP + origin ───────────────────────────────────────────────────────

/** First IP from the proxy chain (Vercel sets x-forwarded-for), else a marker. */
export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  const first = fwd?.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/**
 * Accept the request only when it's same-origin (browser sends `Origin` on all
 * POSTs) or its origin is on an explicit allowlist. A MISSING Origin is allowed
 * — server-to-server / curl callers send none, and the rate limit covers those;
 * the purpose here is to block cross-site browser abuse and embedding, without
 * breaking the app's own same-origin fetches.
 *
 * Optional env `ALLOWED_ORIGINS` (comma-separated full origins) covers a custom
 * domain that differs from the incoming Host (e.g. behind a proxy).
 */
export function sameOriginOk(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  const host = request.headers.get("host");
  try {
    if (new URL(origin).host === host) return true;
  } catch {
    return false;
  }

  const allow = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return allow.includes(origin);
}

// ── One-call guard ───────────────────────────────────────────────────────────

export type GuardVerdict =
  | { ok: true }
  | { ok: false; status: 403; reason: "cross_origin"; retryAfterSec: 0 }
  | { ok: false; status: 429; reason: "rate_limited"; retryAfterSec: number };

/**
 * Run the origin check then the per-IP rate limit for a route. Returns a verdict
 * the route maps to its OWN error-response shape (so each route keeps its
 * existing contract). `bucket` namespaces the counter per route so limits don't
 * bleed across endpoints.
 */
export function guardApi(
  request: Request,
  opts: { bucket: string; limit: number; windowMs: number },
): GuardVerdict {
  if (!sameOriginOk(request)) {
    return { ok: false, status: 403, reason: "cross_origin", retryAfterSec: 0 };
  }
  const decision = rateLimit(`${opts.bucket}:${clientIp(request)}`, opts.limit, opts.windowMs);
  if (!decision.ok) {
    return { ok: false, status: 429, reason: "rate_limited", retryAfterSec: decision.retryAfterSec };
  }
  return { ok: true };
}
