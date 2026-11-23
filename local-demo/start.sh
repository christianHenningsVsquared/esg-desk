#!/usr/bin/env bash
# Startet die lokale Demo: Supabase (Docker) + App unter http://localhost:3000
set -euo pipefail
cd "$(dirname "$0")"
docker info >/dev/null 2>&1 || { echo "Docker läuft nicht — Docker Desktop starten."; exit 1; }
npx -y supabase@2 start -x studio,imgproxy,mailpit,inbucket,edge-runtime,logflare,vector,realtime,storage-api,postgres-meta,supavisor >/dev/null
cd ..
# Datenbank auf den Stand des Codes bringen (idempotent, Daten bleiben).
PSQL="docker exec -i supabase_db_esg-demo psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres"
if $PSQL < db/schema.sql >/dev/null 2>/tmp/esg-schema.log; then
  # Nur für ältere Demo-Datenbanken: Einmal-Korrekturen, falls vorhanden.
  for f in db/fix-invest-europe-2025.sql db/fix-invest-europe-2025-*.sql; do
    [ -f "$f" ] && { $PSQL < "$f" >/dev/null 2>>/tmp/esg-schema.log || break; }
  done
  echo "✔ Datenbank aktuell"
else
  echo "⚠ Schema-Update fehlgeschlagen, Details in /tmp/esg-schema.log — App startet trotzdem."
fi
# Ältere .env.local ohne Schalter für die Demo-Werkzeuge nachrüsten.
grep -q '^ESG_LOCAL_DEMO=' .env.local 2>/dev/null || echo 'ESG_LOCAL_DEMO=1' >> .env.local
echo "App läuft gleich unter http://localhost:3000  —  Login: demo@example.com / demo-esg-2026"
echo "Beenden: Ctrl+C (Supabase stoppen: npx supabase@2 stop --workdir local-demo)"
npx next dev -p 3000
