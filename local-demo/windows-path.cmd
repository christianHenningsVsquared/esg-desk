@echo off
rem Node.js und Docker auf den PATH, falls sie dort fehlen (Windows). Gesucht wird an den
rem ueblichen Installationsorten: winget (Node LTS), nodejs.org-Installer, Docker Desktop.
where node >nul 2>nul || call :node
where docker >nul 2>nul || call :docker
exit /b 0

:node
for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_*") do for /d %%N in ("%%~D\node-*-win-x64") do set "PATH=%%~N;%PATH%"
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
exit /b 0

:docker
if exist "%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe" set "PATH=%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin;%PATH%"
if exist "%ProgramFiles%\Docker\Docker\resources\bin\docker.exe" set "PATH=%ProgramFiles%\Docker\Docker\resources\bin;%PATH%"
exit /b 0
