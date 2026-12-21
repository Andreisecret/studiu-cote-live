@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0..\engine\"
echo Recalculez din arhive locale. Nu consum credite API.
for %%F in (long-history football-timing more-depth order-tests) do (
    echo %%F
    node.exe "src\%%F.ts"
    if errorlevel 1 goto failed
)
node.exe "src\main.ts" experiment
if errorlevel 1 goto failed
if not defined COTE_FARA_PAUZA start "" "%~dp0..\engine\rapoarte\experimente.html"
popd
if not defined COTE_FARA_PAUZA pause
exit /b 0
:failed
echo Verifica mesajul de mai sus si datele din README.md.
popd
if not defined COTE_FARA_PAUZA pause
exit /b 1