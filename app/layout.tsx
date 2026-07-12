import type { Metadata, Viewport } from "next";
import { Fraunces, Hanken_Grotesk } from "next/font/google";
import { AuthProvider } from "@/components/auth/AuthProvider";
import "./globals.css";

// Display: Fraunces — a characterful serif with an optical-size axis. Sanctioned
// in exactly three places (welcome greeting, product names in detail views,
// section moments); opt in per element with `font-display`. Never in buttons,
// chips, or the sidebar.
const display = Fraunces({
  subsets: ["latin"],
  // Variable font with the SOFT/WONK axes loaded — the welcome greeting opts
  // into a touch of wonk (`.kap-wonk`); everything else renders at defaults.
  axes: ["SOFT", "WONK", "opsz"],
  style: ["normal", "italic"],
  variable: "--font-display",
  display: "swap",
  // Fraunces' optical-size axis prevents Next from computing fallback metrics
  // ("Failed to find font override values") — opt out of the adjusted fallback
  // to silence the warning; `display:swap` still avoids invisible text.
  adjustFontFallback: false,
});

// Body/UI: Hanken Grotesk — a friendly, slightly humanist grotesk that reads
// crisply at every size and pairs with the serif display for a warm, premium feel.
const sans = Hanken_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Kapruka Genie",
  description:
    "Your personal shopping genie — discover and order from Kapruka, Sri Lanka's largest e-commerce platform.",
  // Home-screen installs get the real brand mark + a standalone app frame
  // instead of a page screenshot in a browser shell.
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/kapruka-logo.png",
    apple: "/kapruka-logo.png",
  },
  appleWebApp: {
    capable: true,
    title: "Genie",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#FAF8F5",
  width: "device-width",
  initialScale: 1,
  // Draw under the iPhone notch/home bar — this is what makes the composer's
  // env(safe-area-inset-bottom) padding actually resolve in standalone mode.
  // No maximumScale cap: pinch-zoom stays available (accessibility).
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable}`}>
      <body className="bg-kapruka-bg text-ink antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
