import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { BRAND_CONFIG } from "@lib/branding/brand-config";

type CookieToSet = {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
};

// See lib/supabase/browser.ts for the SSO cookie-domain rationale.
const COOKIE_DOMAIN = process.env.NEXT_PUBLIC_VSQ_COOKIE_DOMAIN;

// Optional central login (off by default). Only when BOTH a shared cookie domain
// and a central login URL are set, unauthenticated requests bounce to
// <central login>?next=<absolute URL back here>. A normal self-hosted install
// sets neither and uses this app's own /auth/login form.
const CENTRAL_LOGIN_URL = process.env.NEXT_PUBLIC_CENTRAL_LOGIN_URL;
const CENTRAL = Boolean(COOKIE_DOMAIN && CENTRAL_LOGIN_URL);

// Nur lokal: statt Login-Formular automatisch als dieses Konto anmelden
// (app/api/auth/dev-login). In Production nie aktiv.
const DEV_AUTOLOGIN =
  process.env.NODE_ENV !== "production" && !CENTRAL && Boolean(process.env.ESG_DEV_AUTOLOGIN_EMAIL);

// Öffentliche Demo (lib/demo-mode.ts): kein Login — Passwort und Rolle auf
// /demo-access. Anmelde-, Passwort- und Registrierungswege gibt es dort nicht.
const DEMO = Boolean(process.env.ESG_DEMO_PASSWORD);
const DEMO_ENTRY = "/demo-access";

// Backwards-compat: emails / bookmarks may still hit the old top-level
// /login URL. Redirect them to the canonical /auth/login.
const LEGACY_REDIRECTS: Record<string, string> = {
  "/login": "/auth/login",
  "/signup": "/auth/signup",
};

// /auth/callback always public (OAuth/magic-link return). /auth/login +
// /auth/signup are public only in dev — in deployed envs (CENTRAL) they
// bounce to the central login (if configured) instead of rendering the
// local form.
function isPublic(path: string): boolean {
  if (DEMO && (path === DEMO_ENTRY || path === "/api/demo/enter")) return true;
  if (path === "/auth/login" || path === "/auth/signup") return !CENTRAL;
  if (path === "/auth/callback") return true;
  // Passwort festlegen/vergessen: Link anfordern geht ohne Anmeldung.
  if (path === "/auth/forgot") return true;
  // Impressum und Datenschutz: für alle, auch ohne Anmeldung (2026-10-14).
  if (path.startsWith("/legal/")) return true;
  if (path.startsWith("/api/auth/")) return true;
  // Täglicher Lauf (Erinnerungen, Zustellung): ohne Anmeldung, prüft CRON_SECRET selbst.
  if (path.startsWith("/api/cron/")) return true;
  return false;
}

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // 308 redirect on legacy auth paths so old emails / bookmarks survive.
  const legacyTarget = LEGACY_REDIRECTS[path];
  if (legacyTarget) {
    const url = request.nextUrl.clone();
    url.pathname = legacyTarget;
    return NextResponse.redirect(url, 308);
  }

  if (DEMO && (path.startsWith("/auth/") || path.startsWith("/api/auth/"))) {
    if (path.startsWith("/api/")) return NextResponse.json({ error: "Not available in the demo." }, { status: 404 });
    const url = request.nextUrl.clone();
    url.search = "";
    url.pathname = DEMO_ENTRY;
    return NextResponse.redirect(url, 303);
  }

  // Pfad für die Server-Layouts (lib/auth/internal.ts leitet den Betreiber von ESG-Seiten weg).
  request.headers.set("x-pathname", path);
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, {
              ...options,
              ...(COOKIE_DOMAIN ? { domain: COOKIE_DOMAIN } : {}),
            }),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isPublic(path) && DEMO) {
    const url = request.nextUrl.clone();
    url.search = "";
    url.pathname = DEMO_ENTRY;
    return NextResponse.redirect(url, 303);
  }

  if (!user && DEV_AUTOLOGIN && (path === "/auth/login" || !isPublic(path))) {
    const url = request.nextUrl.clone();
    url.search = "";
    url.pathname = "/api/auth/dev-login";
    const next = path === "/auth/login" ? request.nextUrl.searchParams.get("next") : path + request.nextUrl.search;
    if (next) url.searchParams.set("next", next);
    return NextResponse.redirect(url, 303);
  }

  if (!user && !isPublic(path)) {
    const dest = path + request.nextUrl.search;
    if (CENTRAL) {
      // Bounce to the central login; absolute ?next returns the user
      // straight back here after sign-in (shared cookie domain).
      const target = new URL(CENTRAL_LOGIN_URL!);
      target.searchParams.set("next", `${request.nextUrl.origin}${dest}`);
      // 303 See Other (not method-preserving 307): a non-GET request bounced
      // to a login page must continue as GET, or a POST (e.g. logout) would
      // reach the central login as a POST → 405.
      return NextResponse.redirect(target, 303);
    }
    // Dev fallback: this app's own /auth/login form (host-scoped cookie).
    const url = request.nextUrl.clone();
    url.search = "";
    url.pathname = "/auth/login";
    url.searchParams.set("next", dest);
    return NextResponse.redirect(url, 303);
  }

  if (user && path === "/auth/login") {
    const url = request.nextUrl.clone();
    url.pathname = BRAND_CONFIG.default_redirect;
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
