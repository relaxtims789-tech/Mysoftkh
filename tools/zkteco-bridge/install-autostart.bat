@echo off
rem MySoft Attendance - ZKTeco bridge: start it (minimized) every time this Windows user signs in.
rem Run once. To undo, run: install-autostart.bat remove
cd /d "%~dp0"
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\CAM ZKTeco bridge.lnk"
if /i "%~1"=="remove" (
  del "%LNK%" 2>nul
  echo Auto-start removed.
  pause
  exit /b 0
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); $s.TargetPath='%~dp0start-bridge.bat'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Description='MySoft Attendance - ZKTeco bridge'; $s.Save()" || goto :fail
echo Done. The bridge now starts by itself when you sign in to Windows.
echo Shortcut: %LNK%
pause
exit /b 0
:fail
echo Could not create the shortcut.
pause
