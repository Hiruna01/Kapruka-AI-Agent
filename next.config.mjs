/** @type {import('next').NextConfig} */

/**
 * Security headers applied to every response. Deliberately conservative so
 * nothing in the app breaks:
 *  - HSTS: force HTTPS (Vercel serves TLS; harmless locally over http).
 *  - X-Frame-Options + CSP frame-ancestors: block framing (clickjacking on the
 *    "Place Order" button). We DON'T set a script/style CSP here — Next injects
 *    inline hydration scripts and next/font inlines styles, so a strict
 *    script-src would need nonce wiring (a separate follow-up). frame-ancestors
 *    is safe on its own and doesn't touch scripts or styles.
 *  - nosniff: stop MIME sniffing.
 *  - Referrer-Policy: don't leak full URLs cross-site.
 *  - Permissions-Policy: disable device APIs the app never uses.
 */
const securityHeaders = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
];

const nextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
