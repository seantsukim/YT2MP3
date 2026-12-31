#!/bin/bash
# Starts the app on Linux. The real work is in scripts/launch.sh.
#
# The shortcut YT2MP3.desktop, which the app makes on its first start, runs this
# file.
#
# "exec" replaces this script with the other one, so there is only one process to
# stop when the window is closed. "dirname $0" is the folder that this file is in.

exec bash "$(dirname "$0")/scripts/launch.sh"
