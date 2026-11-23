#!/usr/bin/env bash
# Lokale Demo-Umgebung für das ESG Tool: eigene Supabase in Docker,
# Invest-Europe-Vorlage, erfundene Demo-Daten. Berührt keine Live-Datenbank.
#
#   bash local-demo/setup.sh      einmalig (setzt alles neu auf)
#   bash local-demo/start.sh      danach zum Starten
set -euo pipefail
cd "$(dirname "$0")"
DEMO_DIR="$(pwd)"
REPO="$(cd .. && pwd)"
EMAIL="demo@example.com"
PASS="demo-esg-2026"
SB="npx -y supabase@2"

command -v node >/dev/null || { echo "Node.js fehlt — siehe Anleitung."; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker läuft nicht — Docker Desktop starten."; exit 1; }

echo "▶ 1/6 Supabase-Konfiguration"
if [ ! -f supabase/config.toml ]; then
  $SB init --force >/dev/null
fi
sed -i.bak 's/^project_id = .*/project_id = "esg-demo"/; s/^schemas = .*/schemas = ["public", "graphql_public", "int_esg", "iam"]/' supabase/config.toml && rm -f supabase/config.toml.bak
mkdir -p supabase/migrations
cp "$REPO/db/schema.sql" supabase/migrations/20260101000000_esg.sql

echo "▶ 2/6 Supabase starten (beim ersten Mal lädt Docker einige Images, 3–10 Min.)"
$SB stop --no-backup >/dev/null 2>&1 || true
$SB start -x studio,imgproxy,mailpit,inbucket,edge-runtime,logflare,vector,realtime,storage-api,postgres-meta,supavisor
eval "$($SB status -o env | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"

echo "▶ 3/6 .env.local schreiben"
cat > "$REPO/.env.local" <<ENV
# Lokale Demo — erzeugt von local-demo/setup.sh
NEXT_PUBLIC_SUPABASE_URL=$API_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY
SUPABASE_URL=$API_URL
SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
VSQ_APP_KEY=esg
NEXT_PUBLIC_APP_URL=http://localhost:3000
# schaltet /demo (Update & Zurücksetzen) frei — nur mit next dev wirksam
ESG_LOCAL_DEMO=1
# White-Label (optional): Name, Kürzel, Rechtsträger, Markenfarbe
# NEXT_PUBLIC_BRAND_NAME=ESG Reporting
# NEXT_PUBLIC_BRAND_SHORT=ESG
# NEXT_PUBLIC_BRAND_LEGAL=Muster Capital GmbH
# NEXT_PUBLIC_BRAND_COLOR=#0f766e
ENV

echo "▶ 4/6 Demo-Konto anlegen"
curl -sf -X POST "$API_URL/auth/v1/admin/users" \
  -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"email_confirm\":true,\"user_metadata\":{\"full_name\":\"Demo Nutzer\"}}" >/dev/null
DB="docker exec -i supabase_db_esg-demo psql -q -U postgres -d postgres"
echo "insert into iam.user_app_access (user_id, app_key, role_key) select id,'esg','owner' from auth.users where email='$EMAIL' on conflict do nothing;" | $DB
# einmal anmelden, damit int_esg.users den Satz bekommt (ensure_user)
TOKEN=$(curl -sf -X POST "$API_URL/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).access_token))')
curl -sf -X POST "$API_URL/rest/v1/rpc/ensure_user" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Profile: int_esg' -H 'Content-Type: application/json' -d '{}' >/dev/null

echo "▶ 5/6 Abhängigkeiten und Invest-Europe-Vorlage"
cd "$REPO"
[ -d node_modules ] || npm install --no-audit --no-fund
npx -y tsx scripts/import-template.mjs invest_europe_2025
npx -y tsx scripts/import-template.mjs sfdr_pai_additional_2022

echo "▶ 6/6 Demo-Daten"
$DB < "$DEMO_DIR/seed-demo.sql"
# Fondsrechnung/PAI statement: freigegebene FY2025-Antworten und Bewertungen (TODO 36).
$DB < "$DEMO_DIR/seed-pai-demo.sql"

echo
echo "✔ Fertig. Starten mit:  bash local-demo/start.sh"
echo "  Login: $EMAIL / $PASS  (Tab „Passwort“)"
