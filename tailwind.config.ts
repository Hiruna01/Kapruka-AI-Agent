import type { Config } from "tailwindcss";

/**
 * Kapruka brand theme. Tokens are semantic names resolved to CSS variables
 * declared in app/globals.css — components reference token names like
 * `bg-kapruka-purple`, `text-kapruka-gold`, `bg-kapruka-card`, `text-on-purple`,
 * never raw hex. To re-skin, edit the variables in globals.css only.
 */
const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // ── Kapruka brand tokens ──────────────────────────────────────
        "kapruka-purple": {
          DEFAULT: "rgb(var(--kap-purple) / <alpha-value>)", // primary brand
          deep: "rgb(var(--kap-purple-deep) / <alpha-value>)",
          hover: "rgb(var(--kap-purple-hover) / <alpha-value>)",
          soft: "rgb(var(--kap-purple-soft) / <alpha-value>)", // lavender fills
        },
        "kapruka-gold": {
          DEFAULT: "rgb(var(--kap-gold) / <alpha-value>)", // thread + pay CTA
          hover: "rgb(var(--kap-gold-hover) / <alpha-value>)",
          soft: "rgb(var(--kap-gold-soft) / <alpha-value>)",
        },
        "kapruka-bg": {
          DEFAULT: "rgb(var(--kap-bg) / <alpha-value>)", // warm cream page
          deep: "rgb(var(--kap-bg-deep) / <alpha-value>)", // deeper cream (rail / stage)
        },
        "kapruka-card": {
          DEFAULT: "rgb(var(--kap-card) / <alpha-value>)", // white cards
          muted: "rgb(var(--kap-card-muted) / <alpha-value>)",
        },
        "kapruka-line": "rgb(var(--kap-line) / <alpha-value>)", // borders

        // Text-purpose tokens
        "on-purple": {
          DEFAULT: "rgb(var(--kap-on-purple) / <alpha-value>)", // text on purple
          muted: "rgb(var(--kap-on-purple-muted) / <alpha-value>)",
        },
        "on-gold": "rgb(var(--kap-on-gold) / <alpha-value>)", // text on gold CTA
        "muted-text": "rgb(var(--kap-muted) / <alpha-value>)", // secondary text

        // ── Legacy semantic aliases (existing chat components use these) ──
        canvas: "rgb(var(--kap-bg) / <alpha-value>)",
        surface: "rgb(var(--kap-card) / <alpha-value>)",
        "surface-muted": "rgb(var(--kap-card-muted) / <alpha-value>)",
        line: "rgb(var(--kap-line) / <alpha-value>)",
        ink: "rgb(var(--kap-ink) / <alpha-value>)",
        "ink-soft": "rgb(var(--kap-muted) / <alpha-value>)",
        "ink-faint": "rgb(var(--kap-faint) / <alpha-value>)",
        accent: {
          DEFAULT: "rgb(var(--kap-gold) / <alpha-value>)",
          hover: "rgb(var(--kap-gold-hover) / <alpha-value>)",
          soft: "rgb(var(--kap-gold-soft) / <alpha-value>)",
          contrast: "rgb(var(--kap-on-gold) / <alpha-value>)",
        },
      },
      fontFamily: {
        // Hanken Grotesk (body/UI) + Fraunces (display) — set in app/layout.tsx
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "ui-serif", "Georgia", "serif"],
      },
      fontSize: {
        // Intentional type ladder — headings tighten tracking, body breathes.
        display: [
          "clamp(1.9rem, 4vw, 2.6rem)",
          { lineHeight: "1.15", letterSpacing: "-0.02em", fontWeight: "500" },
        ],
        title: [
          "1.75rem",
          { lineHeight: "1.15", letterSpacing: "-0.02em", fontWeight: "600" },
        ],
        heading: [
          "1.375rem",
          { lineHeight: "1.25", letterSpacing: "-0.015em", fontWeight: "600" },
        ],
        subheading: [
          "1.125rem",
          { lineHeight: "1.4", letterSpacing: "-0.01em", fontWeight: "500" },
        ],
        "body-lg": ["1.0625rem", { lineHeight: "1.65" }],
        body: ["0.9375rem", { lineHeight: "1.6" }],
        caption: ["0.8125rem", { lineHeight: "1.45" }],
        micro: ["0.71rem", { lineHeight: "1.3" }], // badges, footnotes, chips
        overline: [
          "0.6875rem",
          { lineHeight: "1", letterSpacing: "0.16em", fontWeight: "600" },
        ],
        price: [
          "1.375rem",
          { lineHeight: "1", letterSpacing: "-0.02em", fontWeight: "700" },
        ],
      },
      borderRadius: {
        // Three radii, by surface class: controls (xl) · cards (2xl) ·
        // sheets/modals/drawers/composer (3xl). Plus rounded-full for pills.
        xl: "0.75rem",
        "2xl": "1rem",
        "3xl": "1.5rem",
      },
      boxShadow: {
        // Soft, neutral, low-opacity shadows. Borders do more of the visual work.
        soft: "0 6px 18px -10px rgb(40 24 80 / 0.3)",
        card: "0 4px 14px rgb(40 24 80 / 0.05)",
        lift: "0 18px 34px -10px rgb(40 24 80 / 0.22)",
      },
      maxWidth: {
        conversation: "46.875rem", // 750px — perfect reading measure for the chat canvas
      },
    },
  },
  plugins: [],
};
export default config;
