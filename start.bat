@echo off
setlocal
cd /d "%~dp0"
title TeneSnoser

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 18+ is not installed or is not in PATH.
  echo Install Node.js from https://nodejs.org/ and run start.bat again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm was not found. Reinstall Node.js with npm included.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [TeneSnoser] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo.
echo [TeneSnoser] Starting control panel...
echo Open http://127.0.0.1:3000 in your browser.
echo Keep this window open while using TeneSnoser.
echo.
call npm start
echo.
echo [TeneSnoser] Process stopped.
pause
