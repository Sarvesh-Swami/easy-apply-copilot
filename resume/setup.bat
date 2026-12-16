@echo off
REM One-time setup for custom resumes (tailoring). Safe to run again.
REM   1. a Python environment (shared with the keyword tools: keywords\.venv) with pdfplumber
REM   2. MiKTeX (LaTeX) to build the PDFs - offered through winget if it is missing
REM   3. a test build, so MiKTeX downloads the packages the resume template uses now, not during a run
cd /d "%~dp0"
set VENV=..\keywords\.venv
if not exist %VENV%\Scripts\python.exe (
  echo Creating the Python environment in keywords\.venv ...
  py -3 -m venv %VENV% 2>nul || python -m venv %VENV%
)
if not exist %VENV%\Scripts\python.exe ( echo Could not create the Python environment - install Python 3.10+ from python.org ^(tick "Add to PATH"^) and run this again. & pause & exit /b 1 )
%VENV%\Scripts\python -c "import pdfplumber" 2>nul || %VENV%\Scripts\python -m pip install pdfplumber
%VENV%\Scripts\python -c "import pdfplumber" 2>nul || ( echo pdfplumber could not be installed - scroll up for the pip error. & pause & exit /b 1 )

where pdflatex >nul 2>nul && goto check
if exist "%LOCALAPPDATA%\Programs\MiKTeX\miktex\bin\x64\pdflatex.exe" goto check
if exist "%ProgramFiles%\MiKTeX\miktex\bin\x64\pdflatex.exe" goto check
echo.
echo LaTeX is not installed. Custom resumes are built with MiKTeX (free, about 250 MB).
choice /c YN /m "Install MiKTeX now with winget"
if errorlevel 2 ( echo Skipped. Install it later from https://miktex.org and run this again. & pause & exit /b 1 )
winget install --id MiKTeX.MiKTeX -e --accept-source-agreements --accept-package-agreements
echo.
echo IMPORTANT: open "MiKTeX Console" once ^> Settings ^> "Always install missing packages on-the-fly".
echo Then close this window and run resume\setup.bat again in a NEW window.
pause
exit /b 0

:check
echo.
echo Test build (the first time MiKTeX may download a few packages - allow it if it asks)...
%VENV%\Scripts\python tailor\check_setup.py
if errorlevel 1 ( echo. & echo Fix the item marked [!!] above and run this again. & pause & exit /b 1 )
echo.
echo Setup done. Next: open the control panel (start.bat) ^> Users ^> Edit ^> Resume, upload your .tex
echo and choose "Custom resume for every job".
pause
