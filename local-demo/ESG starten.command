#!/usr/bin/env bash
# Doppelklick im Finder: startet die lokale Demo und öffnet den Browser.
cd "$(dirname "$0")/.."
( sleep 12; open "http://localhost:3000" ) &
bash local-demo/start.sh
