import "./globals.css";

import type { Metadata } from "next";
import { BRAND_COLOR_OVERRIDE, BRAND_CONFIG } from "@lib/branding/brand-config";
import { instrumentSans, plexMono } from "./fonts";

export const metadata: Metadata = {
  title: { default: BRAND_CONFIG.name, template: `%s · ${BRAND_CONFIG.name}` },
  description: BRAND_CONFIG.tagline_subtitle,
  icons: { icon: "/brand/favicon.svg" },
};

// Hell/Dunkel folgt dem Betriebssystem (Tokens in app/styles/esg-tokens.css);
// data-theme="light|dark" auf <html> überstimmt das. Eine eigene Markenfarbe
// (NEXT_PUBLIC_BRAND_COLOR) ersetzt nur --brand, sonst gilt das Token.
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${instrumentSans.variable} ${plexMono.variable}`}
      style={BRAND_COLOR_OVERRIDE ? { ["--brand" as string]: BRAND_COLOR_OVERRIDE } : undefined}
    >
      <body className="bg-surface text-ink">{children}</body>
    </html>
  );
}
