@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0FSCode.ps1" %*
if errorlevel 1 (
  pause
  exit /b 1
)
