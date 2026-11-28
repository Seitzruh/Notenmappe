@echo off
chcp 65001 >nul
rem Überträgt App und Noten auf den Webspace (nur Geändertes). --probe = nur anzeigen
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (".venv\Scripts\python.exe" deploy\hochladen.py %*) else (py -3 deploy\hochladen.py %*)
pause
