import type { Metadata, Viewport } from "next";
import { Newsreader, Hanken_Grotesk } from "next/font/google";
import { AuthProvider } from "@/components/auth/AuthProvider";
import "./globals.css";

// Display: a warm literary serif with a true italic — used for hero titles and
// panel headers (opt in per element with `font-display`). The italic axis backs
// the welcome subtitle.
const display = Newsreader({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  variable: "--font-display",
  display: "swap",
  // Newsreader's optical-size axis prevents Next from computing fallback
  // metrics ("Failed to find font override values") — opt out of the adjusted
  // fallback to silence the warning; `display:swap` still avoids invisible text.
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
  title: "Kapruka Concierge",
  description:
    "Your personal shopping concierge — discover and order from Kapruka, Sri Lanka's largest e-commerce platform.",
};

export const viewport: Viewport = {
  themeColor: "#F4F1E9",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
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
