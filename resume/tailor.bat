@echo off
REM Tailor your resume to saved jobs (no AI). Needs MiKTeX or TeX Live for pdflatex.
REM Options: --job <id>, --jobs <id,id>, --all (only jobs without a resume yet), --all --redo, --user <id>
cd /d "%~dp0"
set TEX=
where pdflatex >nul 2>nul && set TEX=1
if exist "%LOCALAPPDATA%\Programs\MiKTeX\miktex\bin\x64\pdflatex.exe" set TEX=1
if exist "%ProgramFiles%\MiKTeX\miktex\bin\x64\pdflatex.exe" set TEX=1
if not defined TEX ( echo pdflatex not found - run resume\setup.bat ^(it installs MiKTeX^). & pause & exit /b 1 )
set PY=..\keywords\.venv\Scripts\python.exe
if not exist %PY% ( echo Run resume\setup.bat first. & pause & exit /b 1 )
%PY% -c "import pdfplumber" 2>nul || %PY% -m pip install pdfplumber
if "%~1"=="" ( %PY% tailor\run.py --all ) else ( %PY% tailor\run.py %* )
pause
