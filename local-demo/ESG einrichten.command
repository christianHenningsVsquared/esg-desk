#!/usr/bin/env bash
# Doppelklick im Finder: richtet die lokale Demo komplett neu ein (setup.sh).
# Für den Alltag reicht „ESG starten“ — Update und Zurücksetzen gehen danach
# in der App unter „Lokale Demo → Update & Zurücksetzen“.
cd "$(dirname "$0")/.."
bash local-demo/setup.sh
echo
read -n 1 -s -r -p "Fertig — beliebige Taste zum Schließen."
