#!/usr/bin/env bash
# Konsistenzprüfung der lokalen Demo vor einer Testabfrage (nur lesend).
cd "$(dirname "$0")/.."
docker exec -i supabase_db_esg-demo psql -q -U postgres -d postgres < local-demo/check.sql
