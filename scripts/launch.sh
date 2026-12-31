#!/bin/bash
# Shared by the Mac and Linux launchers. Puts a private copy of Node in
# runtime/ if it isn't there yet, then starts the app with it.
NODE_VERSION=v24.24.0

cd "$(dirname "$0")/.." || exit 1

stop() {
  echo
  echo "$1"
  read -rp "Press Enter to close."
  exit 1
}

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)               platform=linux-x64    sha=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
  Linux-aarch64|Linux-arm64)  platform=linux-arm64  sha=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
  Darwin-x86_64)              platform=darwin-x64   sha=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  Darwin-arm64)               platform=darwin-arm64 sha=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  *) stop "Sorry, this app doesn't support $(uname -s) on $(uname -m)." ;;
esac

home="runtime/$platform"
if [ ! -x "$home/node/bin/node" ]; then
  echo "First start: downloading what the app needs into this folder."
  echo "This can take a minute or two."
  tmp="$home/node-download"
  rm -rf "$tmp"
  mkdir -p "$tmp" || stop "Can't write to this folder. Move it somewhere you own, such as Documents."
  url="https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-$platform.tar.gz"
  if command -v curl >/dev/null; then
    curl -fL --progress-bar -o "$tmp/node.tar.gz" "$url"
  else
    wget -q -O "$tmp/node.tar.gz" "$url"
  fi || stop "The download failed. Check your internet connection and try again."
  if command -v sha256sum >/dev/null; then
    actual="$(sha256sum "$tmp/node.tar.gz")"
  else
    actual="$(shasum -a 256 "$tmp/node.tar.gz")"
  fi
  [ "${actual%% *}" = "$sha" ] || stop "The download was damaged. Try again."
  tar -xzf "$tmp/node.tar.gz" -C "$tmp" || stop "The download couldn't be unpacked. Is the disk full?"
  rm -rf "$home/node"
  mv "$tmp/node-$NODE_VERSION-$platform" "$home/node" || stop "The setup didn't finish. Try again."
  rm -rf "$tmp"
fi

"$home/node/bin/node" scripts/launch.js || stop "The app didn't start. The reason is above."
