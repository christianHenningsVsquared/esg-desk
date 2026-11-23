import { Notice } from "@components/ui/notice";
import { dbErrorMessage, type DbError } from "@lib/db/client";

/**
 * Der Zustand, in dem die App gerade lebt: `db/schema.sql` ist noch nicht
 * ausgeführt, also antwortet PostgREST auf jede Tabelle mit „unbekannt“.
 *
 * Das explizit zu rendern statt einen Stacktrace zu zeigen ist der Unterschied
 * zwischen „die App ist kaputt“ und „ein dokumentierter Schritt fehlt noch“.
 * Sobald das Schema steht, verschwindet dieser Hinweis von selbst — er hängt
 * am Fehlercode, nicht an einem Flag, das jemand umstellen müsste.
 */
export function DbErrorNotice({ error }: { error: DbError }) {
  if (error.kind === "not_provisioned") {
    return (
      <Notice tone="warn" title="Database schema not set up yet">
        <p>
          The tables under <code className="text-xs">int_esg</code> do not exist yet. Apply{" "}
          <code className="text-xs">db/schema.sql</code> as described in <code className="text-xs">db/README.md</code>.
        </p>
        <p className="mt-2">
          Afterwards <code className="text-xs">int_esg</code> must be listed in Supabase under Settings → API →
          Exposed schemas – otherwise this notice stays.
        </p>
        {error.code && (
          <p className="mt-2 text-xs opacity-70">
            PostgREST: {error.code} — {error.message}
          </p>
        )}
      </Notice>
    );
  }

  return (
    <Notice tone="error" title="Data could not be loaded">
      {dbErrorMessage(error)}
      {error.code && <span className="ml-1 text-xs opacity-70">({error.code})</span>}
    </Notice>
  );
}
