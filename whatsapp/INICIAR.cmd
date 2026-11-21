@echo off
cd /d "%~dp0\.."
node --use-system-ca whatsapp\server.cjs
pause
