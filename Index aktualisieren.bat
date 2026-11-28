@echo off
rem Liest neue/geänderte Dateien aus deinen Sammlungsordnern ein (Originale werden nie verändert).
cd /d "%~dp0indexer"
"%~dp0.venv\Scripts\python.exe" notenindex.py %*
echo.
pause
