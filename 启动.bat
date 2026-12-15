@echo off
chcp 936 >nul
title 豆豆下班了 - 启动
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [!] 没找到 Node.js，请先安装 node 再运行
  pause
  exit /b 1
)

echo 正在启动本地服务...
start "doudou-server" /min cmd /c "node tools\serve.js"

for /l %%i in (1,1,20) do (
  powershell -NoProfile -Command "try{(New-Object Net.Sockets.TcpClient).Connect('127.0.0.1',8123);exit 0}catch{exit 1}" >nul 2>nul
  if not errorlevel 1 goto ready
  timeout /t 1 >nul
)
echo [!] 服务没起来，看一眼 doudou-server 窗口里的报错
pause
exit /b 1

:ready
start "" "http://127.0.0.1:8123/index.html"
echo 已经打开 http://127.0.0.1:8123/index.html
echo 关掉 doudou-server 窗口就停止服务
timeout /t 3 >nul
