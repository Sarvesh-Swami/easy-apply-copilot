@echo off
REM Starts the real mouse/keyboard agent. Stop: push the mouse into the top-left screen corner.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hands\hands.ps1" %*
