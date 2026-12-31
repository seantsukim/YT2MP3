@echo off
title YouTube to MP3
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo This app needs Node.js. Install it from the page that opens, then try again.
  start "" https://nodejs.org
  pause
  exit /b 1
)
node scripts\launch.js
if errorlevel 1 pause
