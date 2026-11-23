import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

type CookieToSet = {
  name: string;
  value: string;
  options: Parameters<(typeof cookies extends () => Promise<infer T> ? T : never)["set"]>[2];
};

// See lib/supabase/browser.ts for the SSO cookie-domain rationale.
const COOKIE_DOMAIN = process.env.NEXT_PUBLIC_VSQ_COOKIE_DOMAIN;

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          // In Server Components dürfen keine Cookies gesetzt werden. Läuft dort
          // gerade die Sitzungserneuerung (Token nach ~1 h abgelaufen), warf das
          // und die Seite stürzte ab. Supabase-Vorgabe: ignorieren —
          // die Middleware erneuert die Sitzung bei der nächsten Anfrage ohnehin.
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, {
                ...options,
                ...(COOKIE_DOMAIN ? { domain: COOKIE_DOMAIN } : {}),
              });
            });
          } catch {
            // Server Component — siehe oben.
          }
        },
      },
    },
  );
}
