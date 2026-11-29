@echo off
title LiveGlass - stop dashboard
rem Stops the dashboard running in the background (whatever is listening on port 4747).
set found=
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"127.0.0.1:4747 .*LISTENING"') do (
  taskkill /PID %%p /F >nul 2>nul
  set found=1
  echo Stopped the dashboard ^(process %%p^).
)
if not defined found echo The dashboard is not running.
timeout /t 3 >nul
