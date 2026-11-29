@echo off
chcp 65001 >nul
rem Alles in einem: 1. im Browser hochgeladene Noten in die Sammlung am PC holen,
rem 2. Sammlung einlesen, 3. auf den Webspace hochladen. --probe = nur anzeigen
cd /d "%~dp0"
set PY=.venv\Scripts\python.exe
if not exist "%PY%" (echo Bitte zuerst Einrichten.bat ausfuehren. & pause & exit /b 1)
echo === 1/3 Hochgeladene Noten vom Webspace holen
"%PY%" deploy\uploads_holen.py %* || goto fehler
echo.
echo === 2/3 Sammlung einlesen
if not "%~1"=="--probe" (pushd indexer & "..\%PY%" notenindex.py & popd) || goto fehler
echo.
echo === 3/3 Auf den Webspace hochladen
"%PY%" deploy\hochladen.py %* || goto fehler
echo.
echo Fertig.
pause
exit /b 0
:fehler
echo.
echo Abgebrochen - siehe Meldung oben. Einfach erneut starten.
pause
exit /b 1
