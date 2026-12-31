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
rem The version of Node and the checksums are in scripts\node-version.txt.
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

rem Use the full paths of Windows' own tools. Other programs, such as Git, may have
rem installed tools with the same names that work differently.
set "SYS=%SystemRoot%\System32"

rem Which Node does this computer need? Assume a normal 64-bit processor, unless
rem Windows says that it is an ARM one. Ask the registry, and not the variable
rem PROCESSOR_ARCHITECTURE: on ARM computers, Windows pretends to x64 programs such as
rem YT2MP3.exe, and to everything they start, that the processor is x64 as well.
set "ARCH=x64"
"%SYS%\reg.exe" query "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" /v PROCESSOR_ARCHITECTURE | "%SYS%\findstr.exe" /i "ARM64" >nul
if not errorlevel 1 set "ARCH=arm64"

rem Look up two values in node-version.txt. 'for /f' goes through the lines of a file and
rem puts the first two words of each in the variables a and b. 'eol' is the character
rem that marks a line as a comment. Clear the variables first, in case the user happens
rem to have some with the same names.
set "TMP_DIR="
set "NODE_VERSION="
set "SHA="
for /f "eol=# tokens=1,2" %%a in (scripts\node-version.txt) do if "%%a"=="version" set "NODE_VERSION=%%b"
for /f "eol=# tokens=1,2" %%a in (scripts\node-version.txt) do if "%%a"=="win32-%ARCH%" set "SHA=%%b"
rem An empty value must never count as 'nothing to compare with, so it is fine'.
if not defined NODE_VERSION goto incomplete
if not defined SHA goto incomplete

rem HOME_DIR has to match RUNTIME_DIR in server/binaries.js. The version is part of the
rem name of NODE_DIR, so when an update of the app asks for a newer Node, it is fetched.
rem scripts\setup.js then deletes the old one. RANDOM keeps two launchers that were
rem started together out of each other's way.
set "HOME_DIR=runtime\win32-%ARCH%"
set "NODE_DIR=%HOME_DIR%\node-%NODE_VERSION%"
set "TMP_DIR=%HOME_DIR%\node-download-%RANDOM%"
set "NAME=node-%NODE_VERSION%-win-%ARCH%"
rem Is Node already here? Then skip everything up to the 'run' label.
if exist "%NODE_DIR%\node.exe" goto run

echo Downloading what the app needs into this folder.
echo This can take a minute or two.
rem Do everything in a temporary folder first. An interrupted download then never
rem looks like a finished one; the next start simply begins again.
if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
mkdir "%TMP_DIR%"
if errorlevel 1 goto nowrite
rem Download it. The -f makes curl treat an answer such as 404 as a failure. It gives up
rem after 20 seconds without a connection, or 30 seconds in which almost nothing arrives.
rem A slow but working connection is fine.
"%SYS%\curl.exe" -fL --progress-bar --connect-timeout 20 --speed-limit 1000 --speed-time 30 -o "%TMP_DIR%\node.zip" "https://nodejs.org/dist/%NODE_VERSION%/%NAME%.zip"
if errorlevel 1 goto nodownload
rem Calculate the checksum and search for the expected one in the result. If it
rem isn't there, the file is not what it should be, and must not be run.
"%SYS%\certutil.exe" -hashfile "%TMP_DIR%\node.zip" SHA256 | "%SYS%\findstr.exe" /i "%SHA%" >nul
if errorlevel 1 goto damaged
rem Unpack it. Despite its name, the tar of Windows can open ZIP files too.
"%SYS%\tar.exe" -xf "%TMP_DIR%\node.zip" -C "%TMP_DIR%"
if errorlevel 1 goto damaged
rem Move it to its final place in one step, and clean up.
if exist "%NODE_DIR%" rmdir /s /q "%NODE_DIR%"
move "%TMP_DIR%\%NAME%" "%NODE_DIR%" >nul
if errorlevel 1 goto damaged
rmdir /s /q "%TMP_DIR%"

rem Start the app. The next line only finishes when the app has stopped.
:run
"%NODE_DIR%\node.exe" scripts\launch.js
if errorlevel 1 goto failed
exit /b 0

rem Problems end up here. Each one explains itself and then goes to 'failed', which
rem waits for a key, so that the window doesn't close before the message has been
rem read.
:incomplete
echo Some files of this app are missing. Download it again.
goto failed
:nowrite
echo Can't write to this folder. If it is still inside a ZIP, extract it first.
goto failed
:nodownload
echo The download failed. Check your internet connection and try again.
goto failed
:damaged
echo The setup didn't finish. Try again, and check that the disk isn't full.
:failed
rem Remove a half-finished download.
if defined TMP_DIR if exist "%TMP_DIR%" rmdir /s /q "%TMP_DIR%"
echo.
pause
exit /b 1
