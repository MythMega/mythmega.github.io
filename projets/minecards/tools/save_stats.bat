@echo off
setlocal EnableExtensions

rem ============================================================================
rem  Save statistics - reads the newest save of every account through
rem  GET /admin/saves/latest of the worker and prints the totals of boosters
rem  opened (per extension), blocks mined (per block), picks (per rarity) and
rem  unlocked trophies.
rem
rem  The target follows the "env" property of settings\config.json: "test"
rem  sends X-Minecard-Env: test and targets minecard-db-test WITHOUT asking;
rem  "prod" asks whether to use production or test, and production then needs
rem  an explicit confirmation.
rem
rem  Usage:
rem    tools\save_stats.bat
rem
rem  The administration key is read from `tools\yearly_recap.key`, which is
rem  git-ignored. It must be the `adminkey` secret of the worker:
rem    npx wrangler secret put adminkey
rem
rem  Needs Node.js (`node`) to decode and sum the saves: tools\save_stats.mjs.
rem ============================================================================

set "SCRIPT_DIR=%~dp0"

rem The game configuration is the single source of truth, so the test package
rem can never read the production database by accident.
set "CONFIG=%SCRIPT_DIR%..\settings\config.json"
set "API_ENV=prod"
for /f "usebackq delims=" %%E in (`powershell.exe -NoProfile -Command "try { (Get-Content -Raw -LiteralPath '%CONFIG%' | ConvertFrom-Json).env } catch { 'prod' }"`) do set "API_ENV=%%E"
if /I not "%API_ENV%"=="test" set "API_ENV=prod"

set "KEY_FILE=%SCRIPT_DIR%yearly_recap.key"
if not exist "%KEY_FILE%" goto :missing_key
set /p "ADMIN_KEY="<"%KEY_FILE%"
if "%ADMIN_KEY%"=="" goto :missing_key

if /I "%API_ENV%"=="test" goto :target_test

echo.
echo   Base cible :
echo     1. production (minecard-db)
echo     2. test (minecard-db-test)
set "TARGET_CHOICE="
set /p "TARGET_CHOICE=Choix [1=prod, 2=test] (1) : "
if "%TARGET_CHOICE%"=="" set "TARGET_CHOICE=1"
if "%TARGET_CHOICE%"=="1" goto :target_prod
if /I "%TARGET_CHOICE%"=="prod" goto :target_prod
if "%TARGET_CHOICE%"=="2" goto :target_test
if /I "%TARGET_CHOICE%"=="test" goto :target_test
goto :invalid_target

:target_test
set "TARGET=test (minecard-db-test)"
set "TEST_HEADER=-H "X-Minecard-Env: test""
set "NEEDS_CONFIRM=0"
goto :target_ready

:target_prod
set "TARGET=production (minecard-db)"
set "TEST_HEADER="
set "NEEDS_CONFIRM=1"
goto :target_ready

:target_ready
echo.
echo   Cible : %TARGET%
echo.
if "%NEEDS_CONFIRM%"=="1" goto :confirm_prod
goto :send

:confirm_prod
set "CONFIRM="
set /p "CONFIRM=Lire les sauvegardes de la base de PRODUCTION ? (o/N) "
if /I not "%CONFIRM%"=="o" goto :cancel

:send
echo.
curl -sS "https://minecard-backend.jordanmorindev.workers.dev/admin/saves/latest" ^
  -H "x-admin-key: %ADMIN_KEY%" ^
  %TEST_HEADER% ^
  | node "%SCRIPT_DIR%save_stats.mjs"
echo.
pause
exit /b 0

:invalid_target
echo.
echo   Choix invalide : entrez 1 (prod), 2 (test), prod ou test.
pause
exit /b 1

:missing_key
echo.
echo   Cle d'administration introuvable ou vide : %KEY_FILE%
echo   Copiez `yearly_recap.key.example` en `yearly_recap.key` et collez la valeur
echo   du secret `adminkey` du worker (npx wrangler secret put adminkey).
pause
exit /b 1

:cancel
echo.
echo   Annule.
pause
exit /b 1
