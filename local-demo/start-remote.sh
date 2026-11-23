#!/usr/bin/env bash
# Startet die App lokal (http://localhost:3000) gegen eine bestehende
# Supabase-Instanz — ohne Docker. Zugangsdaten kommen aus .env.local im
# Repo-Root; diese Datei wird nie committet (.gitignore).
set -euo pipefail
cd "$(dirname "$0")/.."

command -v node >/dev/null || { echo "Node.js fehlt — https://nodejs.org (LTS) installieren."; exit 1; }
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 20 ] || { echo "Node $NODE_MAJOR ist zu alt — mindestens 20 nötig."; exit 1; }

[ -f .env.local ] || { echo ".env.local fehlt — die Zugangsdaten-Datei als .env.local in $(pwd) ablegen."; exit 1; }

missing=""
for k in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY; do
  grep -Eq "^$k=.+" .env.local || missing="$missing $k"
done
[ -z "$missing" ] || { echo ".env.local unvollständig, es fehlt:$missing"; exit 1; }

# Gesetzt, leitet die Middleware auf die zentrale Anmeldung um statt das lokale
# Login-Formular zu zeigen (siehe README). Lokal muss sie leer sein.
if grep -Eq '^NEXT_PUBLIC_VSQ_COOKIE_DOMAIN=.+' .env.local; then
  echo "NEXT_PUBLIC_VSQ_COOKIE_DOMAIN ist gesetzt — für lokal leeren, sonst kein Login möglich."; exit 1
fi

[ -d node_modules ] || npm install --no-audit --no-fund

URL=$(grep -E '^NEXT_PUBLIC_SUPABASE_URL=' .env.local | cut -d= -f2-)
echo "Supabase: $URL"
echo "App: http://localhost:3000  (beenden mit Ctrl+C)"
exec npx next dev -p 3000
