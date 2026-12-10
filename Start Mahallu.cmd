@echo off
cd /d "%~dp0"
set "PORT=3137"
node --disable-warning=ExperimentalWarning server.js
if errorlevel 1 pause
