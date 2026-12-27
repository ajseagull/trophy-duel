@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
rem Open the browser a moment after the server starts.
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node server/index.js
pause
