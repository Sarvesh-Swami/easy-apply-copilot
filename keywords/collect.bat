@echo off
REM Collect LinkedIn job descriptions into keywords\jobs (nothing is applied to).
REM Options: --max 30, --query "Forward Deployed Engineer", --location India, --url <search url>, --all
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe ( echo Run setup.bat first. & pause & exit /b 1 )
.venv\Scripts\python collector\collect.py %*
pause
