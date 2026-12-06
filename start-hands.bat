@echo off
REM Starts the real mouse/keyboard agent (only one copy can run).
REM Stop a run: Ctrl+Alt+S. Quit the hands: push the mouse into the top-left screen corner.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hands\hands.ps1" %*
if "%errorlevel%"=="1" (
  echo.
  echo The hands stopped with an error - see the message above or logs\hands-error.log
  pause
)
