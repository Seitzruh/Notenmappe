@echo off
rem Startet die Notenmappe lokal und öffnet sie im Browser.
cd /d "%~dp0"
start "" http://127.0.0.1:8080/
rem Upload-Grenze 64 MB (Hochladen im Browser)
tools\php\php.exe -d upload_max_filesize=64M -d post_max_size=80M -S 127.0.0.1:8080 -t public
