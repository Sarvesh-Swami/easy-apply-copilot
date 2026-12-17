@echo off
REM Easy Apply Copilot - starts the app (the "Easy Apply Copilot" shortcut runs this file).
REM Opens the control panel and starts the real mouse/keyboard + island. Run it again to reopen the panel.
REM Quit: Exit in the control panel (or Ctrl+Alt+Q).  Dry run (the mouse moves but never clicks or types):  start.bat -DryRun
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" goto run
echo Setup has not been run on this PC yet (it is needed for custom resumes and Update with AI).
choice /c YN /m "Run Setup now"
if errorlevel 2 goto run
call "%~dp0setup.bat"
:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hands\hands.ps1" %*
if "%errorlevel%"=="1" (
  echo.
  echo Easy Apply Copilot stopped with an error - see the message above or logs\hands-error.log
  pause
)
