@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0..\engine\"
node.exe "src\main.ts" scan-follow 16 --open
set "rc=%ERRORLEVEL%"
if not "%rc%"=="0" echo Verifica mesajul de mai sus si instructiunile din README.md.
popd
if not defined COTE_FARA_PAUZA pause
exit /b %rc%