// FALLBACK only if the app is still on Tailwind CSS v3. With v4 use src/styles/esg-theme.css instead.
// Requires src/styles/esg-tokens.css to be imported globally (it defines the CSS variables used here).
import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        "surface": "var(--surface)",
        "surface-raised": "var(--surface-raised)",
        "surface-sunken": "var(--surface-sunken)",
        "line": "var(--line)",
        "line-strong": "var(--line-strong)",
        "ink": "var(--ink)",
        "ink-muted": "var(--ink-muted)",
        "brand": "var(--brand)",
        "brand-strong": "var(--brand-strong)",
        "brand-soft": "var(--brand-soft)",
        "on-brand": "var(--on-brand)",
        "link": "var(--link)",
        "focus": "var(--focus)",
        "pillar-e": "var(--pillar-e)",
        "pillar-e-soft": "var(--pillar-e-soft)",
        "pillar-s": "var(--pillar-s)",
        "pillar-s-ink": "var(--pillar-s-ink)",
        "pillar-s-soft": "var(--pillar-s-soft)",
        "pillar-g": "var(--pillar-g)",
        "pillar-g-soft": "var(--pillar-g-soft)",
        "on-pillar": "var(--on-pillar)",
        "on-pillar-s": "var(--on-pillar-s)",
        "positive": "var(--positive)",
        "positive-soft": "var(--positive-soft)",
        "caution": "var(--caution)",
        "caution-soft": "var(--caution-soft)",
        "critical": "var(--critical)",
        "critical-soft": "var(--critical-soft)",
        "seq-1": "var(--seq-1)",
        "seq-2": "var(--seq-2)",
        "seq-3": "var(--seq-3)",
        "seq-4": "var(--seq-4)",
        "seq-5": "var(--seq-5)"
      },
      fontFamily: {
        sans: ["var(--font-instrument-sans)", "Instrument Sans", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-plex-mono)", "IBM Plex Mono", "ui-monospace", "Menlo", "monospace"],
      },
      fontSize: {
        "display": ["40px", { lineHeight: "44px", fontWeight: "600", letterSpacing: "-0.02em" }],
        "heading-lg": ["28px", { lineHeight: "34px", fontWeight: "600", letterSpacing: "-0.01em" }],
        "heading-md": ["20px", { lineHeight: "28px", fontWeight: "600" }],
        "heading-sm": ["16px", { lineHeight: "24px", fontWeight: "600" }],
        "body": ["15px", { lineHeight: "22px", fontWeight: "400" }],
        "body-sm": ["13px", { lineHeight: "20px", fontWeight: "400" }],
        "label": ["12px", { lineHeight: "16px", fontWeight: "600", letterSpacing: "0.06em" }],
        "kpi": ["32px", { lineHeight: "36px", fontWeight: "500", letterSpacing: "-0.01em" }],
        "data": ["13px", { lineHeight: "20px", fontWeight: "400" }]
      },
      borderRadius: { sm: "4px", md: "8px", lg: "12px", logo: "22%" },
      boxShadow: { card: "var(--shadow-1)", overlay: "var(--shadow-2)" },
    },
  },
} satisfies Config;
