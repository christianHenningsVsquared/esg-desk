import { createBrowserClient } from "@supabase/ssr";

/**
 * Optional cookie-domain override for a shared-login setup across several apps on
 * one parent domain. Leave it unset (the default, and what a normal self-hosted
 * install wants): the cookie then stays on the app's own host.
 */
const COOKIE_DOMAIN = process.env.NEXT_PUBLIC_VSQ_COOKIE_DOMAIN;

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    COOKIE_DOMAIN ? { cookieOptions: { domain: COOKIE_DOMAIN } } : undefined,
  );
}
