@echo off
setlocal EnableExtensions

rem ============================================================================
rem  Block Recap - computes one year on the database selected by the "env"
rem  property of settings\config.json and stores it in the worker's
rem  `yearlyrecap` table. "test" sends X-Minecard-Env: test and targets
rem  minecard-db-test WITHOUT asking; "prod" asks whether to use production
rem  or test, and production then needs an explicit confirmation.
rem
rem  The year must be a number between 2026 and 9999.
rem
rem  Usage:
rem    tools\yearly_recap.bat              (asks for the year)
rem    tools\yearly_recap.bat 2026
rem    tools\yearly_recap.bat 2026 2026-01-01 2026-12-06
rem
rem  The administration key is read from `tools\yearly_recap.key`, which is
rem  git-ignored. It must be the `adminkey` secret of the worker:
rem    npx wrangler secret put adminkey
rem
rem  The third argument (until) must match `yearlyRecap.startMonth`/`startDay`
rem  of `settings/config.json`; the recap window then opens on that day.
rem
rem  The publication computes the community totals of the year, godpacks included
rem  (`boosters.godpacks`, a part of `boosters.total`). A year published before a
rem  counter was added keeps its old document: run the script again for that year to
rem  publish the new fields. The answer printed by curl is the stored document.
rem ============================================================================

set "SCRIPT_DIR=%~dp0"
set "YEAR=%~1"
if "%YEAR%"=="" set /p "YEAR=Annee du Block Recap (2026 ou plus) : "
if "%YEAR%"=="" goto :missing_year

rem The worker refuses a year below 2026; refuse it before asking the target.
set "YEAR_CHECK=%YEAR%"
set "VALID_YEAR="
for /f "usebackq delims=" %%Y in (`powershell.exe -NoProfile -Command "$y=$env:YEAR_CHECK; if ($y -match '^[0-9]{4}$' -and [int]$y -ge 2026 -and [int]$y -le 9999) { [int]$y }"`) do set "VALID_YEAR=%%Y"
if not defined VALID_YEAR goto :invalid_year
set "YEAR=%VALID_YEAR%"

set "FROM=%~2"
if "%FROM%"=="" set "FROM=%YEAR%-01-01"
set "UNTIL=%~3"
if "%UNTIL%"=="" set "UNTIL=%YEAR%-12-06"

rem The game configuration is the single source of truth, so the test package
rem can never write its recap into the production database by accident.
set "CONFIG=%SCRIPT_DIR%..\settings\config.json"
set "API_ENV=prod"
for /f "usebackq delims=" %%E in (`powershell.exe -NoProfile -Command "try { (Get-Content -Raw -LiteralPath '%CONFIG%' | ConvertFrom-Json).env } catch { 'prod' }"`) do set "API_ENV=%%E"
if /I not "%API_ENV%"=="test" set "API_ENV=prod"

set "KEY_FILE=%SCRIPT_DIR%yearly_recap.key"
if not exist "%KEY_FILE%" goto :missing_key
set /p "ADMIN_KEY="<"%KEY_FILE%"
if "%ADMIN_KEY%"=="" goto :missing_key

rem A test configuration writes to the test database without asking. A
rem production configuration asks which database to use; production itself
rem then needs a second, explicit confirmation.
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
echo   Annee   : %YEAR%
echo   Periode : %FROM% -^> %UNTIL% (fin exclusive)
echo   Cible   : %TARGET%
echo.
if "%NEEDS_CONFIRM%"=="1" goto :confirm_prod
goto :send

:confirm_prod
set "CONFIRM="
set /p "CONFIRM=Confirmer l'ecriture dans la base de PRODUCTION ? (o/N) "
if /I not "%CONFIRM%"=="o" goto :cancel

:send
echo.
curl -sS -X POST "https://minecard-backend.jordanmorindev.workers.dev/admin/yearlyrecap?year=%YEAR%&from=%FROM%&until=%UNTIL%" ^
  -H "x-admin-key: %ADMIN_KEY%" ^
  %TEST_HEADER% ^
  -H "Content-Type: application/json" ^
  -w "\nHTTP %%{http_code}\n"
echo.
pause
exit /b 0

:missing_year
echo.
echo   Annee manquante. Exemple : tools\yearly_recap.bat 2026
pause
exit /b 1

:invalid_year
echo.
echo   Annee invalide : entrez un nombre entre 2026 et 9999.
echo   Exemple : tools\yearly_recap.bat 2026
pause
exit /b 1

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
