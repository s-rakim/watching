@echo off
rem Starts Sheaf on http://localhost:8080 if it isn't running already, then opens it.
rem   start-sheaf.cmd          start (if needed) and open the app
rem   start-sheaf.cmd quiet    start (if needed) without opening anything, for sign-in
setlocal
cd /d "%~dp0..\.."

powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
if %errorlevel%==0 goto open

where npm >nul 2>nul || (echo Node.js isn't installed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing packages, this only happens once...
  call npm install || (pause & exit /b 1)
)
if not exist dist\index.html (
  echo Building Sheaf...
  call npm run build || (pause & exit /b 1)
)

rem Its own minimised window. Closing that window stops Sheaf.
start "Sheaf server (close to stop)" /min cmd /c "npx vite preview --host --port 8080 --strictPort"

rem Wait up to 30 seconds for it to answer.
powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) { exit 0 }; Start-Sleep 1 }; exit 1"
if errorlevel 1 (echo Sheaf didn't start. Check the "Sheaf server" window for the error. & pause & exit /b 1)

:open
if /i "%~1"=="quiet" exit /b 0
start "" http://localhost:8080/
