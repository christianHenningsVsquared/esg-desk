#!/usr/bin/env bash
# Zusätzliches Login für die lokale Demo anlegen — z. B. um das Tool aus Sicht
# eines Portfoliounternehmens zu sehen. Berührt keine Live-Datenbank.
#
#   bash local-demo/add-user.sh                       # Standard: demouser@example.com, PortCo A
#   bash local-demo/add-user.sh EMAIL PASSWORT ROLLE "EINHEIT"
#
# ROLLE: external_contributor (Portfoliounternehmen, Standard) | contributor |
#        viewer | auditor | analyst | admin
# EINHEIT: Name der Einheit, auf die der Zugang beschränkt ist (z. B. "PortCo A").
#          Bei analyst/admin leer lassen ("") für Zugriff auf alles.
#
# Läuft das Skript für eine bestehende E-Mail erneut, werden Passwort, Rolle und
# Einheit aktualisiert.
set -euo pipefail
cd "$(dirname "$0")/.."

EMAIL="${1:-demouser@example.com}"
PASS="${2:-demo-user-2026}"
ROLE="${3:-external_contributor}"
UNIT="${4-PortCo A}"
NAME="${NAME:-demoUSER}"

[ -f .env.local ] || { echo "✘ .env.local fehlt — erst bash local-demo/setup.sh"; exit 1; }
set -a; . ./.env.local; set +a
API="$SUPABASE_URL"; SRK="$SUPABASE_SERVICE_ROLE_KEY"; ANON="$NEXT_PUBLIC_SUPABASE_ANON_KEY"
DB="docker exec -i supabase_db_esg-demo psql -q -v ON_ERROR_STOP=1 -At -U postgres -d postgres"
q() { printf '%s' "$1" | sed "s/'/''/g"; }

docker info >/dev/null 2>&1 || { echo "✘ Docker läuft nicht — erst „ESG starten“."; exit 1; }

UNIT_ID=""
if [ -n "$UNIT" ]; then
  UNIT_ID=$(echo "select id from int_esg.org_units where name = '$(q "$UNIT")' and is_active limit 1;" | $DB)
  [ -n "$UNIT_ID" ] || { echo "✘ Einheit „${UNIT}“ nicht gefunden (Name exakt wie unter Organisation & Portfolio)."; exit 1; }
fi

echo "▶ Konto ${EMAIL}"
UID_=$(echo "select id from auth.users where email = '$(q "${EMAIL}")';" | $DB)
BODY="{\"email\":\"${EMAIL}\",\"password\":\"$PASS\",\"email_confirm\":true,\"user_metadata\":{\"full_name\":\"$NAME\"}}"
if [ -z "$UID_" ]; then
  curl -sf -X POST "$API/auth/v1/admin/users" -H "apikey: $SRK" -H "Authorization: Bearer $SRK" \
    -H 'Content-Type: application/json' -d "$BODY" >/dev/null
  UID_=$(echo "select id from auth.users where email = '$(q "${EMAIL}")';" | $DB)
else
  curl -sf -X PUT "$API/auth/v1/admin/users/$UID_" -H "apikey: $SRK" -H "Authorization: Bearer $SRK" \
    -H 'Content-Type: application/json' -d "$BODY" >/dev/null
fi

# Mandant (Mandanten-Umbau 2026-10-08): interne Rollen gehören zum Manager der
# Einheit (Manager selbst oder Manager des Fonds). Ohne Einheit + owner = Betreiber.
TENANT_ID=""
if [ -n "$UNIT_ID" ] && [ "$ROLE" != "external_contributor" ]; then
  TENANT_ID=$(echo "select coalesce(case kind when 'manager' then id when 'fund' then manager_id end::text, '') from int_esg.org_units where id = '$UNIT_ID';" | $DB)
  [ -n "$TENANT_ID" ] || { echo "✘ Für interne Rollen muss die Einheit ein Manager oder ein Fonds mit Manager sein."; exit 1; }
fi

TENANT_SQL=null; [ -n "$TENANT_ID" ] && TENANT_SQL="'$TENANT_ID'"
echo "▶ Rolle $ROLE${TENANT_ID:+ (Mandant $TENANT_ID)}"
$DB <<SQL
delete from iam.user_app_access where user_id = '$UID_' and app_key = 'esg';
insert into iam.user_app_access (user_id, app_key, role_key, scope_id) values ('$UID_', 'esg', '$(q "$ROLE")', $TENANT_SQL);
SQL

# Einmal anmelden, damit int_esg.users den Satz bekommt (ensure_user).
TOKEN=$(curl -sf -X POST "$API/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H 'Content-Type: application/json' \
  -d "{\"email\":\"${EMAIL}\",\"password\":\"$PASS\"}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).access_token))')
curl -sf -X POST "$API/rest/v1/rpc/ensure_user" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Profile: int_esg' -H 'Content-Type: application/json' -d '{}' >/dev/null

$DB <<SQL
delete from int_esg.org_unit_members where user_id = '$UID_';
update int_esg.users set tenant_id = $TENANT_SQL where id = '$UID_';
SQL
if [ -n "$UNIT_ID" ]; then
  echo "▶ Zugriff auf „${UNIT}“"
  echo "insert into int_esg.org_unit_members (org_unit_id, user_id, role) values ('$UNIT_ID', '$UID_', '$(q "$ROLE")');" | $DB
fi

echo
echo "✔ Fertig. Anmelden unter http://localhost:3000 (Reiter „Passwort“):"
echo "   E-Mail:   ${EMAIL}"
echo "   Passwort: $PASS"
echo "   Rolle:    $ROLE${UNIT:+ — nur „${UNIT}“}"
echo "Tipp: in einem privaten Fenster anmelden, dann bleibt der Admin-Zugang im normalen Fenster offen."
