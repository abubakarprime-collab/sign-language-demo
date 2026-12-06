@echo off
REM Starts the demo on this computer at http://localhost:8000 (no internet needed).
REM Keep this window open during the demo. Close it to stop.
cd /d "%~dp0"
set PORT=8000
set URL=http://localhost:%PORT%/
start "" cmd /c "timeout /t 2 /nobreak >nul & start %URL%"
where py >nul 2>nul
if %errorlevel%==0 ( py -m http.server %PORT% & goto :eof )
where python >nul 2>nul
if %errorlevel%==0 ( python -m http.server %PORT% & goto :eof )
where npx >nul 2>nul
if %errorlevel%==0 ( npx --yes http-server -p %PORT% -c-1 & goto :eof )
echo Python was not found. Install Python from python.org, or open the GitHub Pages link instead.
pause
