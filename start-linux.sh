#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  echo "This app needs Node.js. Install it from https://nodejs.org, then try again."
  xdg-open https://nodejs.org
  read -rp "Press Enter to close."
  exit 1
fi
node scripts/launch.js || read -rp "Press Enter to close."
