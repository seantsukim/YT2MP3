@echo off
rem Puts a private copy of Node in runtime\ if it isn't there yet, then starts
rem the app with it. Uses only tools that come with Windows 10 and 11.
setlocal
title YT2MP3
cd /d "%~dp0"

set "NODE_VERSION=v24.24.0"
set "ARCH=x64"
set "SHA=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "ARCH=arm64"
if /i "%ARCH%"=="arm64" set "SHA=e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f"

set "SYS=%SystemRoot%\System32"
set "HOME_DIR=runtime\win32-%ARCH%"
set "TMP_DIR=%HOME_DIR%\node-download"
set "NAME=node-%NODE_VERSION%-win-%ARCH%"
if exist "%HOME_DIR%\node\node.exe" goto run

echo First start: downloading what the app needs into this folder.
echo This can take a minute or two.
if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
mkdir "%TMP_DIR%"
if errorlevel 1 goto nowrite
"%SYS%\curl.exe" -fL --progress-bar -o "%TMP_DIR%\node.zip" "https://nodejs.org/dist/%NODE_VERSION%/%NAME%.zip"
if errorlevel 1 goto nodownload
"%SYS%\certutil.exe" -hashfile "%TMP_DIR%\node.zip" SHA256 | "%SYS%\findstr.exe" /i "%SHA%" >nul
if errorlevel 1 goto damaged
"%SYS%\tar.exe" -xf "%TMP_DIR%\node.zip" -C "%TMP_DIR%"
if errorlevel 1 goto damaged
if exist "%HOME_DIR%\node" rmdir /s /q "%HOME_DIR%\node"
move "%TMP_DIR%\%NAME%" "%HOME_DIR%\node" >nul
if errorlevel 1 goto damaged
rmdir /s /q "%TMP_DIR%"

:run
"%HOME_DIR%\node\node.exe" scripts\launch.js
if errorlevel 1 goto failed
exit /b 0

:nowrite
echo Can't write to this folder. If it is still inside a ZIP, extract it first.
goto failed
:nodownload
echo The download failed. Check your internet connection and try again.
goto failed
:damaged
echo The setup didn't finish. Try again, and check that the disk isn't full.
:failed
echo.
pause
exit /b 1
