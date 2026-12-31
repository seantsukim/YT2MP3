#!/bin/bash
# Rebuilds YT2MP3.exe. Only needed after changing windows.c or the icon.
# Needs MinGW: apt install gcc-mingw-w64-x86-64
set -e
cd "$(dirname "$0")"
x86_64-w64-mingw32-windres windows.rc -O coff -o windows.res
x86_64-w64-mingw32-gcc -O2 -Wall -municode -s -Wl,--no-insert-timestamp windows.c windows.res -o ../YT2MP3.exe
rm windows.res
