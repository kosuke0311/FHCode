@echo off
setlocal
call "%~dp0FHCode.cmd" -Provider ChatGPT %*
exit /b %errorlevel%
