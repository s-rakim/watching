@echo off
rem Makes Sheaf start by itself when you sign in to Windows.
rem   autostart.cmd        turn it on
rem   autostart.cmd off    turn it off
setlocal
set "LINK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Sheaf server.lnk"

if /i "%~1"=="off" (
  del "%LINK%" 2>nul
  echo Sheaf won't start at sign-in any more.
  exit /b 0
)

powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:LINK); $s.TargetPath='%~dp0start-sheaf.cmd'; $s.Arguments='quiet'; $s.WorkingDirectory='%~dp0'; $s.WindowStyle=7; $s.Save()"
if errorlevel 1 (echo Couldn't create the shortcut. & exit /b 1)
echo Done. Sheaf will start when you sign in. Run "autostart.cmd off" to undo.
call "%~dp0start-sheaf.cmd" quiet
