@echo off
REM Same as start-hands.bat but only moves the mouse - never clicks or types.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0hands\hands.ps1" -DryRun %*
