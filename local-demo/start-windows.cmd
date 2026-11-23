@echo off
rem Startet die lokale Demo unter Windows: Supabase (Docker) + App unter http://localhost:3000.
rem Gegenstueck zu start.sh (macOS). Voraussetzung: einmal eingerichtet (setup.sh) und Docker Desktop laeuft.
setlocal
call "%~dp0windows-path.cmd"
cd /d "%~dp0"

docker info >nul 2>nul
if errorlevel 1 (
  echo Docker laeuft nicht - bitte Docker Desktop starten und erneut versuchen.
  exit /b 1
)

echo Supabase starten ...
call npx -y supabase@2 start -x studio,imgproxy,mailpit,inbucket,edge-runtime,logflare,vector,realtime,storage-api,postgres-meta,supavisor >nul
cd /d "%~dp0.."

rem Datenbank auf den Stand des Codes bringen (idempotent, Daten bleiben).
set "LOG=%TEMP%\esg-schema.log"
docker exec -i supabase_db_esg-demo psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres < db\schema.sql >nul 2>"%LOG%"
if not errorlevel 1 if exist db\fix-invest-europe-2025.sql docker exec -i supabase_db_esg-demo psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres < db\fix-invest-europe-2025.sql >nul 2>>"%LOG%"
if errorlevel 1 (
  echo Schema-Update fehlgeschlagen, Details in %LOG% - App startet trotzdem.
) else (
  echo Datenbank aktuell.
)

rem Aeltere .env.local ohne Schalter fuer die Demo-Werkzeuge nachruesten.
findstr /b /c:"ESG_LOCAL_DEMO=" .env.local >nul 2>nul || echo ESG_LOCAL_DEMO=1>>.env.local

echo App laeuft gleich unter http://localhost:3000  -  Login: demo@example.com / demo-esg-2026
echo Beenden: Strg+C  (Supabase stoppen: npx supabase@2 stop --workdir local-demo)
call npx next dev -p 3000
