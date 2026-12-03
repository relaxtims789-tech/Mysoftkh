@echo off
rem MySoft Attendance - ZKTeco bridge: checks the machine(s) and the API key. Sends nothing to attendance.
title MySoft Attendance - ZKTeco bridge test
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20 or newer is required: https://nodejs.org & pause & exit /b 1)
if not exist config.json (
  echo config.json is missing. Copy config.example.json to config.json and fill it in first.
  pause
  exit /b 1
)
if not exist node_modules\zkteco-js\ (
  echo Installing, please wait...
  call npm install --omit=dev --no-audit --no-fund || (pause & exit /b 1)
)
node bridge.mjs --test
pause
