#!/bin/bash
# Starts the app on macOS. The Finder opens files that end in .command in the
# Terminal. The real work is in scripts/launch.sh.
#
# YT2MP3.app runs this file as well. It is also the way in when macOS blocks that
# app.
#
# "exec" replaces this script with the other one, so there is only one process to
# stop when the window is closed. "dirname $0" is the folder that this file is in.

exec bash "$(dirname "$0")/scripts/launch.sh"
