@echo off
cd /d "%~dp0"
node --use-system-ca iniciar.cjs --trocar-token
pause
