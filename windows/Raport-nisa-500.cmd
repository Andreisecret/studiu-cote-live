@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0..\engine\"
node.exe "src\niche500-page.ts"
set "rc=%ERRORLEVEL%"
if "%rc%"=="0" start "" "%~dp0..\engine\rapoarte\nisa-500.html"
if not "%rc%"=="0" echo Verifica mesajul de mai sus si instructiunile din README.md.
popd
if not defined COTE_FARA_PAUZA pause
exit /b %rc%