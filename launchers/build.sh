#!/bin/bash
# build.sh: rebuilds YT2MP3.exe in the project folder.
#
# Users never need this, because the .exe is part of the project. Run it after
# changing windows.c or assets/icon.ico, and commit the new .exe together with
# that change.
#
# It runs on Linux (or WSL) and needs MinGW, a C compiler that makes Windows
# programs: apt install gcc-mingw-w64-x86-64

# Stop at the first command that fails, instead of carrying on with half a result.
set -e
cd "$(dirname "$0")"
# Turn windows.rc, which points to the icon, into something the compiler can
# include.
x86_64-w64-mingw32-windres windows.rc -O coff -o windows.res
# Compile everything into one file.
# - "-municode" makes Windows call wmain(), with full support for all characters.
# - "-s" leaves out debugging information, for a smaller file.
# - "--no-insert-timestamp" leaves out the build time. The same source then always
#   gives exactly the same .exe, so anyone can check that ours really comes from
#   this code.
x86_64-w64-mingw32-gcc -O2 -Wall -municode -s -Wl,--no-insert-timestamp windows.c windows.res -o ../YT2MP3.exe
rm windows.res
