@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 goto failed
if exist "%~dp0runtime\python.exe" (
  "%~dp0runtime\python.exe" -u "%~dp0server.py"
  if errorlevel 1 goto failed
  exit /b 0
)
powershell.exe -NoProfile -Command "& ([scriptblock]::Create((Get-Content -Raw -LiteralPath '.\start-windows.ps1')))"
if errorlevel 1 goto failed
exit /b 0
:failed
echo Style Studio did not start. See the message above.
pause
exit /b 1
