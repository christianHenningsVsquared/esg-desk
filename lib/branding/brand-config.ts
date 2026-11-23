// String-only brand config. Safe to import from edge runtime
// (middleware) and server code that can't pull in React.
//
// `lib/branding/brand.tsx` re-exports BRAND_CONFIG and adds the visual
// pieces (logo + feature icons). Use `BRAND_CONFIG` from here for
// non-rendering needs (middleware redirects, API responses, email
// subjects); use `BRAND` from `brand.tsx` for rendering.
//
// This file and brand.tsx are the only two files an adopting app is meant
// to replace (white-label).

export type BrandFeatureMeta = {
  title: string;
  body: string;
};

export type BrandConfigBase = {
  name: string;
  short: string;
  legal: string;
  app_key: string;
  default_redirect: string;
  tagline_line1: string;
  tagline_line2: string;
  tagline_subtitle: string;
  features: BrandFeatureMeta[];
};

/**
 * White-Label: Name, Kürzel, Rechtsträger und Farbe kommen aus der Umgebung.
 * Ohne Angaben heißt das Produkt „ESG Desk“. NEXT_PUBLIC_*, weil
 * auch die Anmeldeseite (Client) sie braucht; Next setzt sie beim Build ein.
 */
const brandName = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "ESG Desk";

/** Eigene Markenfarbe (White-Label). Ohne Angabe gilt das Token --brand aus dem Design-System. */
export const BRAND_COLOR_OVERRIDE = process.env.NEXT_PUBLIC_BRAND_COLOR?.trim() || null;
/** Für E-Mails (kein CSS-Variablen-Support): Override oder der helle Token-Wert von --brand. */
export const BRAND_COLOR = BRAND_COLOR_OVERRIDE || "#0d766e";

export const BRAND_CONFIG: BrandConfigBase = {
  name: brandName,
  short:
    process.env.NEXT_PUBLIC_BRAND_SHORT?.trim() ||
    brandName
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 3)
      .toUpperCase(),
  legal: process.env.NEXT_PUBLIC_BRAND_LEGAL?.trim() || brandName,
  app_key: "esg",
  default_redirect: "/",
  tagline_line1: "Collect once.",
  tagline_line2: "Report many.",
  tagline_subtitle:
    "ESG data from your portfolio companies — collected once, shared across funds and reported into Invest Europe, SFDR and your own frameworks.",
  features: [
    {
      title: "Manager, funds and portfolio",
      body: "One company, several funds — every question is answered once.",
    },
    {
      title: "One dataset, every framework",
      body: "Invest Europe as the common base, plus fund-specific KPIs.",
    },
    {
      title: "Audit-ready by construction",
      body: "Every value carries its source, review status and change history.",
    },
  ],
};
