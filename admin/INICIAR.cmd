@echo off
cd /d "%~dp0.."
call npm run admin:build
if errorlevel 1 (
  pause
  exit /b
)
start "" http://127.0.0.1:3002
call npm run admin:start
pause
