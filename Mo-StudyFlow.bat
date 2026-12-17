@echo off
cd /d "%~dp0"
title StudyFlow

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
  echo Lan dau mo StudyFlow: dang cai thu vien can thiet, vui long doi vai phut...
  call npm.cmd install
  if errorlevel 1 (
    echo.
    echo  [!] Cai thu vien that bai. Hay kiem tra ket noi Internet roi mo lai file nay.
    echo.
    pause
    exit /b 1
  )
)

echo Dang khoi dong StudyFlow... (Giu cua so nay mo trong luc dung app, dong app thi cua so nay tu tat)
call npm.cmd run dev
if errorlevel 1 (
  echo.
  echo  [!] StudyFlow gap loi khi khoi dong. Neu bao "port 5173 is already in use",
  echo      co the StudyFlow dang mo san - hay tim cua so StudyFlow tren thanh Taskbar.
  echo.
  pause
)
