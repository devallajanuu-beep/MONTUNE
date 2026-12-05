@echo off
title MONTUNE v9 Server
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install
)
echo Starting MONTUNE v9...
echo Public Frontend : http://localhost:3000/frontend
echo Backend Console : http://localhost:3000/console
start http://localhost:3000/frontend
node backend/server.js
pause
