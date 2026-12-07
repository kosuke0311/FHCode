@echo off
setlocal
set "PSModulePath=%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules;%PSModulePath%"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0FHCode.ps1" %*
if errorlevel 1 (
  pause
  exit /b 1
)
