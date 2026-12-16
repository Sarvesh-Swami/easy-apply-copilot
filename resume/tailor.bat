@echo off
REM Tailor your resume to saved jobs (no AI). Needs MiKTeX or TeX Live for pdflatex.
REM Options: --job <id>, --jobs <id,id>, --all (only jobs without a resume yet), --all --redo, --user <id>
cd /d "%~dp0"
where pdflatex >nul 2>nul || ( echo pdflatex not found. Install MiKTeX:  winget install --id MiKTeX.MiKTeX   then open a NEW window and run this again. & echo In MiKTeX Console - Settings, choose "Always install missing packages". & pause & exit /b 1 )
set PY=..\keywords\.venv\Scripts\python.exe
if not exist %PY% ( echo Run resume\setup.bat first. & pause & exit /b 1 )
%PY% -c "import pdfplumber" 2>nul || %PY% -m pip install pdfplumber
if "%~1"=="" ( %PY% tailor\run.py --all ) else ( %PY% tailor\run.py %* )
pause
