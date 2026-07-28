@echo off
title GreenLens Backend
cd /d "%~dp0"

set "GREENLENS_NODE=C:\Users\tcccb-wjb\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
set "GREENLENS_PYTHON=C:\Users\tcccb-wjb\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"

if not exist "%GREENLENS_NODE%" (
  echo Node.js runtime was not found.
  echo Please ask the developer to update GREENLENS_NODE in this launcher.
  pause
  exit /b 1
)

if not exist "%GREENLENS_PYTHON%" (
  echo PDF parser runtime was not found.
  echo Please ask the developer to update GREENLENS_PYTHON in this launcher.
  pause
  exit /b 1
)

echo Starting GreenLens backend...
echo Keep this window open while using the demo.
echo Platform URL: http://127.0.0.1:4178
echo.

if /i not "%~1"=="--no-browser" (
  start "" powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:4178'"
)

"%GREENLENS_NODE%" "%~dp0server.mjs"
set "GREENLENS_EXIT_CODE=%ERRORLEVEL%"

echo.
echo GreenLens backend stopped. Exit code: %GREENLENS_EXIT_CODE%
echo Keep this window open and send the error message above to the developer.
pause
exit /b %GREENLENS_EXIT_CODE%
