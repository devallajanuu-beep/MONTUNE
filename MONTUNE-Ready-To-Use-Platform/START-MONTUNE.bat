@echo off
title MONTUNE Ready-To-Use Platform v7
echo ==================================================
echo   Starting MONTUNE Platform (v7)...
echo ==================================================
cd /d "%~dp0backend"
if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)
start "" http://localhost:3000/frontend
start "" http://localhost:3000/admin
node server.js
pause
