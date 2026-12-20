@echo off
setlocal
cd /d "%~dp0"
python -B refresh.py
if errorlevel 1 (
  echo Could not update the local list. Check the previous snapshot time.
  pause
  exit /b 1
)
start "" "%~dp0index.html"
