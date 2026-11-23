import type { Config } from "tailwindcss";

// ESG-Design-System (design/, DESIGN.md): alle Farben kommen aus den Tokens in
// app/styles/esg-tokens.css und schalten Hell/Dunkel selbst um. Tailwind v3 —
// deshalb die Zuordnung aus design/tokens/tailwind.config.v3.ts hier eingefügt.
//
// <alpha-value>: damit auch „bg-surface/70“ usw. funktioniert (Token-Farbe mit Deckkraft).
const tok = (name: string, strength = 100) =>
  `color-mix(in srgb, var(--${name}) calc(<alpha-value> * ${strength}%), transparent)`;

const TOKENS = [
  "surface", "surface-raised", "surface-sunken", "line", "line-strong", "ink", "ink-muted",
  "brand", "brand-strong", "brand-soft", "on-brand", "link", "focus",
  "pillar-e", "pillar-e-soft", "pillar-s", "pillar-s-ink", "pillar-s-soft", "pillar-g", "pillar-g-soft", "on-pillar", "on-pillar-s",
  "positive", "positive-soft", "caution", "caution-soft", "critical", "critical-soft",
  "seq-1", "seq-2", "seq-3", "seq-4", "seq-5",
] as const;

/**
 * ÜBERGANG (2026-10-13): Die bestehenden Seiten nutzen noch Tailwind-Palettenfarben
 * (neutral-*, amber-*, red-* …). Statt sie alle auf einmal umzuschreiben, zeigen diese
 * Klassen hier auf die ESG-Tokens — so tragen alle Seiten sofort Farben und Dunkelmodus
 * des Design-Systems. Neue und überarbeitete Seiten verwenden die Token-Klassen direkt
 * (DESIGN.md, Regel 1); was noch umzustellen ist, steht in docs/design-migration.md.
 */
const scale = (soft: string, strong: string) => ({
  50: tok(soft), 100: tok(soft), 200: tok(strong, 30), 300: tok(strong, 55),
  400: tok(strong), 500: tok(strong), 600: tok(strong), 700: tok(strong), 800: tok(strong), 900: tok(strong), 950: tok(strong),
});
const grey = {
  50: tok("surface"), 100: tok("surface-sunken"), 200: tok("line"), 300: tok("line-strong"),
  400: tok("ink-muted"), 500: tok("ink-muted"), 600: tok("ink-muted"),
  700: tok("ink"), 800: tok("ink"), 900: tok("ink"), 950: tok("ink"),
};
const caution = scale("caution-soft", "caution");
const critical = scale("critical-soft", "critical");
const positive = scale("positive-soft", "positive");
const info = scale("brand-soft", "brand");

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    colors: {
      transparent: "transparent",
      current: "currentColor",
      inherit: "inherit",
      ...Object.fromEntries(TOKENS.map((t) => [t, tok(t)])),
      // Übergang: Palettenfarben → Tokens (siehe oben).
      white: tok("surface-raised"),
      black: tok("ink"),
      neutral: grey, gray: grey, slate: grey, zinc: grey, stone: grey,
      amber: caution, yellow: caution, orange: caution,
      red: critical, rose: critical,
      emerald: positive, green: positive, lime: positive, teal: positive,
      blue: info, sky: info, indigo: info, cyan: info,
      "brand-hover": tok("brand-strong"),
    },
    extend: {
      fontFamily: {
        sans: ["var(--font-instrument-sans)", "Instrument Sans", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-plex-mono)", "IBM Plex Mono", "ui-monospace", "Menlo", "monospace"],
      },
      fontSize: {
        display: ["40px", { lineHeight: "44px", fontWeight: "600", letterSpacing: "-0.02em" }],
        "heading-lg": ["28px", { lineHeight: "34px", fontWeight: "600", letterSpacing: "-0.01em" }],
        "heading-md": ["20px", { lineHeight: "28px", fontWeight: "600" }],
        "heading-sm": ["16px", { lineHeight: "24px", fontWeight: "600" }],
        body: ["15px", { lineHeight: "22px", fontWeight: "400" }],
        "body-sm": ["13px", { lineHeight: "20px", fontWeight: "400" }],
        label: ["12px", { lineHeight: "16px", fontWeight: "600", letterSpacing: "0.06em" }],
        kpi: ["32px", { lineHeight: "36px", fontWeight: "500", letterSpacing: "-0.01em" }],
        data: ["13px", { lineHeight: "20px", fontWeight: "400" }],
      },
      borderRadius: { sm: "4px", md: "8px", lg: "12px", logo: "22%" },
      boxShadow: { card: "var(--shadow-1)", overlay: "var(--shadow-2)" },
    },
  },
  plugins: [],
};

export default config;
