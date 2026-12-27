@echo off
cd /d "%~dp0"

if not exist "node_modules" (
    echo Installation des dependances...
    call npm install
)

echo Demarrage du serveur sur http://127.0.0.1:8091/bdstudio/
call npm run dev -- --host 127.0.0.1 --port 8091
pause
