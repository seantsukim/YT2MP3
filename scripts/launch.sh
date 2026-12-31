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
# TO UPDATE NODE: change the version, and replace the four checksums below with
# those in https://nodejs.org/dist/VERSION/SHASUMS256.txt. Do the same in the .bat
# file.

NODE_VERSION=v24.24.0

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
# Darwin) and "uname -m" the processor. Each line also has the SHA-256 checksum of
# its download. The platform names are the same ones that Node uses, so that
# server/binaries.js arrives at the same folder.
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)               platform=linux-x64    sha=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
  Linux-aarch64|Linux-arm64)  platform=linux-arm64  sha=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
  Darwin-x86_64)              platform=darwin-x64   sha=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  Darwin-arm64)               platform=darwin-arm64 sha=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  *) stop "Sorry, this app doesn't support $(uname -s) on $(uname -m)." ;;
esac

# Only download when there is no Node here yet. -x means "exists and can be run".
home="runtime/$platform"
if [ ! -x "$home/node/bin/node" ]; then
  echo "First start: downloading what the app needs into this folder."
  echo "This can take a minute or two."
  # Do everything in a temporary folder first. An interrupted download then never
  # looks like a finished one; the next start simply begins again.
  tmp="$home/node-download"
  rm -rf "$tmp"
  mkdir -p "$tmp" || stop "Can't write to this folder. Move it somewhere you own, such as Documents."
  url="https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-$platform.tar.gz"
  # macOS always has curl; some Linux systems only have wget. The -f makes curl
  # treat an answer like "404" as a failure. The "|| stop" after "fi" applies to
  # whichever of the two was used.
  if command -v curl >/dev/null; then
    curl -fL --progress-bar -o "$tmp/node.tar.gz" "$url"
  else
    wget -q -O "$tmp/node.tar.gz" "$url"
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
  rm -rf "$home/node"
  mv "$tmp/node-$NODE_VERSION-$platform" "$home/node" || stop "The setup didn't finish. Try again."
  rm -rf "$tmp"
fi

# Start the app. This line only returns when the app has stopped. If that happened
# because of a problem, keep the window open.
"$home/node/bin/node" scripts/launch.js || stop "The app didn't start. The reason is above."
