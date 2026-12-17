@echo off
cd /d "%~dp0"
title Tao file cai dat StudyFlow

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  [!] May tinh chua cai Node.js.
  echo      Hay tai ban LTS tai https://nodejs.org , cai dat xong roi mo lai file nay.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Dang cai thu vien can thiet, vui long doi vai phut...
  call npm.cmd install
  if errorlevel 1 (
    echo.
    echo  [!] Cai thu vien that bai. Hay kiem tra ket noi Internet roi mo lai file nay.
    echo.
    pause
    exit /b 1
  )
)

rem O C gan day: moi file tam / bo nho dem khi tao bo cai deu dat o o D
set "ELECTRON_CACHE=D:\StudyFlow\Cache\electron"
set "ELECTRON_BUILDER_CACHE=D:\StudyFlow\Cache\electron-builder"
set "TEMP=D:\StudyFlow\Cache\temp"
set "TMP=D:\StudyFlow\Cache\temp"
if not exist "%TEMP%" mkdir "%TEMP%"

echo Dang tao file cai dat StudyFlow (mat khoang 1-3 phut)...
call npm.cmd run dist
if errorlevel 1 (
  echo.
  echo  [!] Tao file cai dat that bai. Neu bao file dang duoc su dung,
  echo      hay tat StudyFlow roi thu lai.
  echo.
  pause
  exit /b 1
)

echo.
echo  Xong! File cai dat nam trong thu muc D:\StudyFlow\BoCaiDat : StudyFlow-Setup-x.y.z.exe
echo.
start "" "D:\StudyFlow\BoCaiDat"
pause
