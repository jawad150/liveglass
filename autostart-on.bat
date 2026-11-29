@echo off
title LiveGlass - turn on auto-start
rem Adds a shortcut to your Windows Startup folder so the dashboard starts hidden every time you log in.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$dir = '%~dp0'.TrimEnd('\');" ^
  "$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'LiveGlass.lnk';" ^
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk);" ^
  "$s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe';" ^
  "$s.Arguments = '\"' + (Join-Path $dir 'start-hidden.vbs') + '\"';" ^
  "$s.WorkingDirectory = $dir;" ^
  "$s.Description = 'LiveGlass - Instagram Live Studio (background)';" ^
  "$s.Save();" ^
  "Write-Host ('Auto-start is on: ' + $lnk)"
timeout /t 4 >nul
