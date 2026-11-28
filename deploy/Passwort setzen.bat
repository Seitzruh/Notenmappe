@echo off
chcp 65001 >nul
rem Benutzer/Passwort für die Anmeldung festlegen (danach "Webspace aktualisieren.bat")
cd /d "%~dp0.."
if exist ".venv\Scripts\python.exe" (".venv\Scripts\python.exe" tools\einrichten.py --nur zugang) else (py -3 tools\einrichten.py --nur zugang)
pause
