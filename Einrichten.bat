@echo off
chcp 65001 >nul
rem Notenmappe – Ersteinrichtung (kann jederzeit erneut gestartet werden)
cd /d "%~dp0"
where py >nul 2>nul && (py -3 tools\einrichten.py & goto ende)
where python >nul 2>nul && (python tools\einrichten.py & goto ende)
echo Python fehlt. Bitte zuerst installieren:
echo   - https://www.python.org/downloads/  (beim Installieren "Add python.exe to PATH" anhaken)
echo   - oder in der Eingabeaufforderung:  winget install Python.Python.3.13
echo Danach Einrichten.bat erneut starten.
:ende
echo.
pause
