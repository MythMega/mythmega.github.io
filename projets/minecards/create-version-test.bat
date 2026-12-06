@echo off
setlocal EnableExtensions
cd /d "%~dp0"

rem ============================================================================
rem  create-version-test.bat - Builds a test archive of the game.
rem
rem  Steps:
rem    1. read the newest version from settings\changelog.json;
rem    2. switch the "env" property of settings\config.json to "test";
rem    3. archive the project into
rem         dist\minecard-test-<version>-<yyyyMMdd-HHmmss>.zip
rem       without .git, dist, node_modules or local secrets;
rem    4. restore settings\config.json to "prod", even when the archive fails.
rem
rem  The zip is a TEST build: the game will send X-Minecard-Env: test and use
rem  the disposable worker database. dist/ and the admin key are git-ignored.
rem
rem  Requirements: Windows 10/11 (tar.exe and PowerShell are included).
rem ============================================================================

set "CONFIG=settings\config.json"
set "DIST=dist"
set "BACKUP=%TEMP%\minecards-config-%RANDOM%-%RANDOM%.json"
set "VERSION="
set "STAMP="
set "ZIP="

where tar.exe >nul 2>&1
if errorlevel 1 goto :missing_tar

for /f "usebackq delims=" %%V in (`powershell.exe -NoProfile -Command "(Get-Content -Raw -LiteralPath 'settings/changelog.json' | ConvertFrom-Json)[-1].Version"`) do set "VERSION=%%V"
if not defined VERSION goto :missing_version

for /f "usebackq delims=" %%D in (`powershell.exe -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"`) do set "STAMP=%%D"
if not defined STAMP goto :missing_stamp

copy /Y "%CONFIG%" "%BACKUP%" >nul
if errorlevel 1 goto :backup_failed

echo [1/4] Passage de settings\config.json en mode test...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$p='settings/config.json'; $t=[IO.File]::ReadAllText($p); $r=[regex]('(\x22env\x22\s*:\s*\x22)[^\x22]*(\x22)'); if (-not $r.IsMatch($t)) { exit 2 }; [IO.File]::WriteAllText($p, $r.Replace($t,'${1}test${2}',1), (New-Object Text.UTF8Encoding($false)))"
if errorlevel 1 goto :switch_failed

echo [2/4] Creation de l'archive...
if not exist "%DIST%" mkdir "%DIST%"
set "ZIP=%DIST%\minecard-test-%VERSION%-%STAMP%.zip"
tar.exe -a -c -f "%ZIP%" ^
  --exclude=.git ^
  --exclude=dist ^
  --exclude=node_modules ^
  --exclude=.freebuff ^
  --exclude=.cloud-attachments ^
  --exclude=.clinerules ^
  --exclude=steps ^
  --exclude=*tools/yearly_recap.key ^
  --exclude=*admin/codes.html ^
  --exclude=*admin/openings.html ^
  --exclude=*admin/openings.js ^
  --exclude=*useritem_codes.csv ^
  --exclude=*generate_useritem_code.py ^
  --exclude=*__pycache__* ^
  --exclude=*.pyc ^
  .
if errorlevel 1 goto :zip_failed

echo [3/4] Retour de settings\config.json en prod...
copy /Y "%BACKUP%" "%CONFIG%" >nul
if errorlevel 1 goto :restore_failed
del "%BACKUP%" >nul 2>nul

echo [4/4] Archive prete : %ZIP%
exit /b 0

:switch_failed
echo [ERREUR] La propriete "env" n'a pas pu etre passee a "test".
goto :restore

:zip_failed
echo [ERREUR] La creation de l'archive a echoue.
goto :restore

:restore_failed
echo [ERREUR] Impossible de restaurer settings\config.json depuis %BACKUP%.
echo          Copiez ce fichier a la main dans settings\config.json.
exit /b 1

:restore
echo [INFO] Restauration de settings\config.json en prod...
if exist "%BACKUP%" copy /Y "%BACKUP%" "%CONFIG%" >nul
if exist "%BACKUP%" del "%BACKUP%" >nul 2>nul
exit /b 1

:missing_tar
echo [ERREUR] tar.exe est introuvable. Windows 10/11 le fournit normalement.
exit /b 1

:missing_version
echo [ERREUR] Aucune version lisible dans settings\changelog.json.
exit /b 1

:missing_stamp
echo [ERREUR] Impossible de calculer la date de l'archive.
exit /b 1

:backup_failed
echo [ERREUR] Impossible de sauvegarder settings\config.json.
exit /b 1
