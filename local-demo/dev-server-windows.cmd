@echo off
rem Startet nur die App (next dev, Port 3000) unter Windows - z. B. fuer die Vorschau in Claude.
rem Supabase muss schon laufen (start-windows.cmd). Node und Docker stehen in bereits
rem laufenden Prozessen oft nicht auf dem PATH: dann die ueblichen Installationsorte ergaenzen.
call "%~dp0windows-path.cmd"
cd /d "%~dp0.."
call npx next dev -p 3000
