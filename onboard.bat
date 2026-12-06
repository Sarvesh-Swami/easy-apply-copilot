@echo off
rem Easy Apply Copilot - add, edit or switch the person the copilot applies as
powershell -NoProfile -ExecutionPolicy Bypass -STA -File "%~dp0onboarding\onboard.ps1"
if errorlevel 1 pause
