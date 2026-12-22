@echo off
chcp 65001 >nul
title 皇家德州 · 联机服务器
echo 正在启动皇家德州联机服务器 (端口 8765)...
echo 保持此窗口开启，朋友即可连接对战。
echo.
python "%~dp0server.py"
pause
