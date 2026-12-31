@echo off
rem Starts the app on Windows. YT2MP3.exe runs this file, and it can also be opened
rem directly, for example when Windows blocks the .exe.
rem
rem THE PROBLEM IT SOLVES. The app needs Node to run, but the user shouldn't have to
rem install it. So this file downloads a private copy into the runtime folder on the
rem first start. All further work is done in JavaScript, by scripts\launch.js.
rem
rem It uses only tools that come with Windows 10 and 11. For macOS and Linux,
rem scripts/launch.sh does the same, so if you change something here, look there as
rem well.
rem
rem TO UPDATE NODE: change the version and both checksums below. They are listed at
rem https://nodejs.org/dist/VERSION/SHASUMS256.txt
rem
rem NOTES FOR EDITING. This file must keep Windows line endings; .gitattributes
rem takes care of that. It uses goto instead of blocks in brackets, because a folder
rem name that contains a bracket would break such a block. And 'if errorlevel 1'
rem means: if the previous command failed.

rem Keep our variables to ourselves. Then set the title of the window, and go to the
rem folder that this file is in. All paths below are relative to it.
setlocal
title YT2MP3
cd /d "%~dp0"

set "NODE_VERSION=v24.24.0"
rem Which Node does this computer need? Assume a normal 64-bit processor, unless
rem Windows says that it is an ARM one. SHA is the SHA-256 checksum of the matching
rem download.
set "ARCH=x64"
set "SHA=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "ARCH=arm64"
if /i "%ARCH%"=="arm64" set "SHA=e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f"

rem Use the full paths of Windows' own tools. Other programs, such as Git, may have
rem installed tools with the same names that work differently.
rem
rem HOME_DIR has to match RUNTIME_DIR in server/binaries.js.
set "SYS=%SystemRoot%\System32"
set "HOME_DIR=runtime\win32-%ARCH%"
set "TMP_DIR=%HOME_DIR%\node-download"
set "NAME=node-%NODE_VERSION%-win-%ARCH%"
rem Is Node already here? Then skip everything up to the 'run' label.
if exist "%HOME_DIR%\node\node.exe" goto run

echo First start: downloading what the app needs into this folder.
echo This can take a minute or two.
rem Do everything in a temporary folder first. An interrupted download then never
rem looks like a finished one; the next start simply begins again.
if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
mkdir "%TMP_DIR%"
if errorlevel 1 goto nowrite
rem Download it. The -f makes curl treat an answer such as 404 as a failure.
"%SYS%\curl.exe" -fL --progress-bar -o "%TMP_DIR%\node.zip" "https://nodejs.org/dist/%NODE_VERSION%/%NAME%.zip"
if errorlevel 1 goto nodownload
rem Calculate the checksum and search for the expected one in the result. If it
rem isn't there, the file is not what it should be, and must not be run.
"%SYS%\certutil.exe" -hashfile "%TMP_DIR%\node.zip" SHA256 | "%SYS%\findstr.exe" /i "%SHA%" >nul
if errorlevel 1 goto damaged
rem Unpack it. Despite its name, the tar of Windows can open ZIP files too.
"%SYS%\tar.exe" -xf "%TMP_DIR%\node.zip" -C "%TMP_DIR%"
if errorlevel 1 goto damaged
rem Move it to its final place in one step, and clean up.
if exist "%HOME_DIR%\node" rmdir /s /q "%HOME_DIR%\node"
move "%TMP_DIR%\%NAME%" "%HOME_DIR%\node" >nul
if errorlevel 1 goto damaged
rmdir /s /q "%TMP_DIR%"

rem Start the app. The next line only finishes when the app has stopped.
:run
"%HOME_DIR%\node\node.exe" scripts\launch.js
if errorlevel 1 goto failed
exit /b 0

rem Problems end up here. Each one explains itself and then goes to 'failed', which
rem waits for a key, so that the window doesn't close before the message has been
rem read.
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
