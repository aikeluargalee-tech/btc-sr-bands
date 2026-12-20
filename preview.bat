@echo off
setlocal
cd /d "%~dp0"
echo Starting BTC Support/Resistance Bands Dashboard at http://localhost:8766 ...
echo Keep this window open while viewing the dashboard. Close it when you are done.
start "" "http://localhost:8766"
where python >nul 2>nul
if %errorlevel%==0 (
  python -m http.server 8766 --bind 127.0.0.1
) else (
  py -3 -m http.server 8766 --bind 127.0.0.1
)
