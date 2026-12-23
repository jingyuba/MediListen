@echo off
cd /d "%~dp0"
echo Starting MediListen...
start "" cmd /c "timeout /t 1 /nobreak >nul && start http://127.0.0.1:8765"
node src/server.js
pause
