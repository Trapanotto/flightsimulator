@echo off
setlocal
title Trapanotto Flight Simulator
cd /d "%~dp0"
if not exist "node_modules\.bin\vite.cmd" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 (
    echo Installation fehlgeschlagen. Bitte Node.js und Internetverbindung pruefen.
    pause
    exit /b 1
  )
)
call npm.cmd run dev -- --open
if errorlevel 1 pause
