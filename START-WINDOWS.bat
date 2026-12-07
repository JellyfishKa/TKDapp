@echo off
chcp 65001 >nul
title TKDapp — Локальный запуск на ПК
echo.
echo ============================================
echo   TKDapp — Запуск веб-версии на компьютере
echo ============================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo [ОШИБКА] На компьютере не установлен Node.js.
  echo Скачайте и установите бесплатный Node.js LTS с сайта: https://nodejs.org
  echo После установки запустите этот файл ещё раз.
  echo.
  pause
  exit /b 1
)
set /p TKD_SERVER="Введите адрес сайта вашей федерации (например itftkdrm.ru): "
if "%TKD_SERVER%"=="" (
  echo Адрес не введён. Попробуйте снова.
  pause
  exit /b 1
)
node "%~dp0scripts\start-local-web.mjs" "%TKD_SERVER%"
pause
