import type { NextConfig } from "next";

/**
 * Security response headers applied to every route (STANDARD-SEC-005).
 * Consuming apps inherit these when they copy the template; they can
 * extend or override in their own next.config.ts.
 *
 * Content-Security-Policy is intentionally permissive on script-src so
 * that Next.js inline scripts (hydration) work without nonces.  Tighten
 * per-app once the full asset inventory is known.
 */
// Nur lokal (`next dev`): React Refresh braucht eval, und eine lokale
// Supabase (`supabase start`, http://127.0.0.1:54321) liegt nicht unter
// *.supabase.co. In Production greift keins von beiden.
const isDev = process.env.NODE_ENV !== "production";
const localSupabase = (() => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url) ? new URL(url).origin : "";
})();

const securityHeaders = [
  // Prevent clickjacking of the sign-in form.
  { key: "X-Frame-Options", value: "DENY" },
  // Prevent MIME-type sniffing.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Strict referrer — send only origin on cross-origin navigations.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // HSTS — one year, include subdomains (enforces HTTPS only).
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
  // Basic CSP backstop: block inline eval; restrict default-src to self.
  // Supabase auth + Resend email delivery are server-side so no CDN
  // additions needed for this template.
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`, // Next.js hydration requires inline scripts
      "style-src 'self' 'unsafe-inline'",  // Tailwind JIT inlines styles
      "img-src 'self' data:",
      "font-src 'self'",
      `connect-src 'self' https://*.supabase.co https://api.resend.com${localSupabase ? ` ${localSupabase}` : ""}`,
      "frame-ancestors 'none'",
    ].join("; "),
  },
];

const IE_FILES = ["./lib/templates/invest-europe-2025.xlsx", "./lib/templates/invest-europe-2026.xlsx", "./lib/templates/ie-mrf/spec.json"];

const config: NextConfig = {
  // Kein „N"-Symbol (Next.js Dev Tools) unten links im lokalen Dev-Modus —
  // irritiert beim Testen mit Startups. Fehler zeigt `next dev` trotzdem an.
  devIndicators: false,
  // Die Invest-Europe-Arbeitsmappe wird zur Laufzeit von der Platte gelesen
  // (lib/export/invest-europe-xlsx.ts). Ohne diesen Eintrag landet sie nicht im
  // Serverless-Bundle — lokal läuft der Export dann, in Production nicht.
  // Seit dem Umbau der Reports (2026-10-09) lesen diese Routen die Vorlage; der
  // alte Eintrag „/reports/[id]/xlsx“ zeigte auf eine gelöschte Route (Audit 2026-10-09).
  outputFileTracingIncludes: {
    // The workbooks and the MRF spec are not in the public source (NOTICE); a glob with no
    // match is simply skipped, so the build also passes when they are absent.
    "/reports/export/ie": IE_FILES,
    "/reports/export/ie-fund": IE_FILES,
    "/export/download": IE_FILES,
    "/import": IE_FILES,
  },
  // „New survey" heißt seit 2026-10-12 „New campaign" unter /new — alte Lesezeichen weiterleiten.
  async redirects() {
    return [{ source: "/wizard", destination: "/new", permanent: true }];
  },
  async headers() {
    return [
      {
        // Apply to all routes.
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default config;
