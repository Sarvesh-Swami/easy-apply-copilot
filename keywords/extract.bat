@echo off
REM Extract keywords for every saved job description that is not done yet.
REM Options: --all (redo all), --job <id>, --no-model (dictionary only), --cpu, --no-skills
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe ( echo Run setup.bat first. & pause & exit /b 1 )
.venv\Scripts\python extractor\run.py %*
pause
