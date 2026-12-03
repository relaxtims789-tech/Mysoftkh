@echo off
rem MySoft Attendance - ZKTeco bridge. Reads the fingerprint machine(s) every minute and sends new punches.
rem Keep this window open (or use install-autostart.bat so it starts with Windows).
title MySoft Attendance - ZKTeco bridge
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20 or newer is required: https://nodejs.org & pause & exit /b 1)
if not exist config.json (
  echo config.json is missing. Copy config.example.json to config.json and fill it in first.
  pause
  exit /b 1
)
if not exist node_modules\zkteco-js\ (
  echo Installing, please wait...
  call npm install --omit=dev --no-audit --no-fund || goto :fail
)
:loop
node bridge.mjs
echo The bridge stopped. Restarting in 30 seconds... (close this window to stop it)
timeout /t 30 /nobreak >nul
goto :loop
:fail
echo Something went wrong. See the messages above.
pause
