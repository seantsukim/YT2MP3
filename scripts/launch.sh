#!/bin/bash
# launch.sh: the shared launcher for macOS and Linux. "Start on Mac.command" and
# start-linux.sh both run it. "Start on Windows.bat" does the same for Windows, so
# if you change something here, look there as well.
#
# THE PROBLEM IT SOLVES. The app needs Node to run, but the user shouldn't have to
# install it. So this script, which needs nothing but a standard system, downloads
# a private copy into runtime/ on the first start. All further work is done in
# JavaScript, by scripts/launch.js.
#
# It has to work with bash 3.2, the old version that comes with macOS.
#
# The version of Node and the checksums are in scripts/node-version.txt.

# Go to the project folder, wherever this was started from. All paths below are
# relative to it. The quotes keep folder names with spaces in one piece.
cd "$(dirname "$0")/.." || exit 1

# Show a problem and wait for a key. Otherwise the window could close before
# anyone has read the message.
stop() {
  echo
  echo "$1"
  read -rp "Press Enter to close."
  exit 1
}

# Which Node does this computer need? "uname -s" is the system (macOS calls itself
# Darwin) and "uname -m" the processor. The names on the right are the ones that Node
# itself uses, so that server/binaries.js arrives at the same folder.
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)               system=linux-x64 ;;
  Linux-aarch64|Linux-arm64)  system=linux-arm64 ;;
  Darwin-x86_64)              system=darwin-x64 ;;
  Darwin-arm64)               system=darwin-arm64 ;;
  *) stop "Sorry, this app doesn't support $(uname -s) on $(uname -m)." ;;
esac

# Look up a value in node-version.txt: print the second word of the line that starts with
# the given name.
lookup() {
  awk -v name="$1" '$1 == name { print $2 }' scripts/node-version.txt
}
version="$(lookup version)"
sha="$(lookup "$system")"
# An empty value must never count as "nothing to compare with, so it's fine".
if [ -z "$version" ] || [ -z "$sha" ]; then
  stop "Some files of this app are missing. Download it again."
fi

# Only download if this version of Node isn't here yet. -x means "exists and can be run".
# The version is part of the folder name, so when an update of the app asks for a newer
# Node, it is fetched. scripts/setup.js then deletes the old one.
home="runtime/$system"
node="$home/node-$version"
if [ ! -x "$node/bin/node" ]; then
  echo "Downloading what the app needs into this folder."
  echo "This can take a minute or two."
  # Do everything in a temporary folder first. An interrupted download then never
  # looks like a finished one; the next start simply begins again.
  # "$$" is the ID of this process, so that two launchers that were started together
  # don't get in each other's way.
  tmp="$home/node-download-$$"
  # Clean up whenever this script ends, also after a problem or Ctrl+C.
  trap 'rm -rf "$tmp"' EXIT
  rm -rf "$tmp"
  mkdir -p "$tmp" || stop "Can't write to this folder. Move it somewhere you own, such as Documents."
  url="https://nodejs.org/dist/$version/node-$version-$system.tar.gz"
  # macOS always has curl; some Linux systems only have wget. The -f makes curl
  # treat an answer like "404" as a failure. The "|| stop" after "fi" applies to
  # whichever of the two was used.
  #
  # Neither waits forever: they give up after 20 seconds without a connection, or 30
  # seconds in which (almost) nothing arrives. A slow but working connection is fine.
  if command -v curl >/dev/null; then
    curl -fL --progress-bar --connect-timeout 20 --speed-limit 1000 --speed-time 30 -o "$tmp/node.tar.gz" "$url"
  else
    wget -q --tries=2 --connect-timeout=20 --read-timeout=30 -O "$tmp/node.tar.gz" "$url"
  fi || stop "The download failed. Check your internet connection and try again."
  # Calculate the checksum of what we received. The tool has another name on
  # macOS.
  if command -v sha256sum >/dev/null; then
    actual="$(sha256sum "$tmp/node.tar.gz")"
  else
    actual="$(shasum -a 256 "$tmp/node.tar.gz")"
  fi
  # Both tools print "checksum  filename"; "%% *" cuts that off at the first
  # space. Never run a download that doesn't match.
  [ "${actual%% *}" = "$sha" ] || stop "The download was damaged. Try again."
  # Unpack it, then move it to its final place in one step.
  tar -xzf "$tmp/node.tar.gz" -C "$tmp" || stop "The download couldn't be unpacked. Is the disk full?"
  rm -rf "$node"
  mv "$tmp/node-$version-$system" "$node" || stop "The setup didn't finish. Try again."
  rm -rf "$tmp"
fi

# Start the app. This line only returns when the app has stopped. If that happened
# because of a problem, keep the window open.
"$node/bin/node" scripts/launch.js || stop "The app didn't start. The reason is above."
