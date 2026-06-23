import type { Metadata, Viewport } from "next";
import { Fraunces, Plus_Jakarta_Sans } from "next/font/google";
import { AuthProvider } from "@/components/auth/AuthProvider";
import "./globals.css";

// Display: a soft, high-contrast serif with real character — headings only.
const display = Fraunces({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

// Body/UI: a clean geometric sans for the premium, minimalist "SV" feel —
// crisp at every size, with elegant tracking on headings (see tailwind config).
const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Kapruka Concierge",
  description:
    "Your personal shopping concierge — discover and order from Kapruka, Sri Lanka's largest e-commerce platform.",
};

export const viewport: Viewport = {
  themeColor: "#F9F9FB",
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
