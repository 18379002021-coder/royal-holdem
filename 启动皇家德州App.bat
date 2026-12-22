@echo off
chcp 65001 >nul
setlocal
set "APP_URL=http://127.0.0.1:8765"
if exist "%~dp0server_url.txt" (
  set /p APP_URL=<"%~dp0server_url.txt"
)
echo 正在以独立 App 模式启动皇家德州：%APP_URL%

where msedge >nul 2>nul
if %errorlevel%==0 (
  start "" msedge --app="%APP_URL%" --window-size=1280,800
  exit /b 0
)

where chrome >nul 2>nul
if %errorlevel%==0 (
  start "" chrome --app="%APP_URL%" --window-size=1280,800
  exit /b 0
)

start "" "%APP_URL%"
exit /b 0
