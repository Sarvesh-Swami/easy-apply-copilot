@echo off
REM Same as start-hands.bat but only moves the mouse - never clicks or types.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hands\hands.ps1" -DryRun %*
if "%errorlevel%"=="1" (
  echo.
  echo The hands stopped with an error - see the message above or logs\hands-error.log
  pause
)
