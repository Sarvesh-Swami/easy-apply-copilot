@echo off
REM Easy Apply Copilot - the only file you need to run.
REM Opens the control panel and starts the real mouse/keyboard + island.
REM Run it again to reopen the control panel. Quit: Exit in the control panel (or Ctrl+Alt+Q).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hands\hands.ps1" %*
if "%errorlevel%"=="1" (
  echo.
  echo Easy Apply Copilot stopped with an error - see the message above or logs\hands-error.log
  pause
)
