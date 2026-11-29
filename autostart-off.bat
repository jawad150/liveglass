@echo off
title LiveGlass - turn off auto-start
rem Removes the Startup shortcut. The dashboard stops starting by itself at login.
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\LiveGlass.lnk"
if exist "%LNK%" (
  del "%LNK%"
  echo Auto-start is off. Run stop.bat to stop the copy that is running now.
) else (
  echo Auto-start was not on.
)
timeout /t 4 >nul
