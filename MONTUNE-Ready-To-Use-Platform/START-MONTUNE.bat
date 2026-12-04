@echo off
title MONTUNE Server
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install
)
echo Starting MONTUNE...
echo Frontend Tab: http://localhost:3000/frontend
echo Admin Tab:    http://localhost:3000/admin
start http://localhost:3000/frontend
node backend/server.js
pause
