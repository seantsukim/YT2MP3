// binaries.js: the single source of truth for WHERE things live on disk.
//
// Every other file asks this one for paths instead of building its own, so if the
// folder layout ever changes, this is the only place to edit. It imports nothing but
// Node itself, because scripts/launch.js needs it before any library is installed.
//
// Design decision: nothing is ever read from the system PATH. The app uses its own
// copies of its tools, so it behaves the same on every computer.
//
// THE APP EXISTS IN TWO FORMS, and most of this file is about their difference:
//
// 1. SOURCE: the project folder, from git or GitHub's "Download ZIP". Tools are
//    downloaded on the first start, and everything stays inside the folder:
//
//      runtime/<system>/     tools and small state files
//      downloads/            temporary MP3s
//
// 2. PACKAGE: built by scripts/package.js, with all tools already inside. It has to be
//    treated as READ-ONLY. It may be installed where the user cannot write, and on
//    macOS any change inside an .app breaks its signature. So everything that changes
//    goes in the user's own data folder instead (see userDataDir below).

import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Absolute path of the project folder.
//
// This file is an ES module, and ES modules have no __dirname. The equivalent is
// import.meta.url, which is this file's address as a "file://" URL. fileURLToPath
// turns that into a normal path, dirname drops the file name (leaving .../server), and
// '..' goes up one level to the project folder.
//
// Using this rather than process.cwd() matters: the current directory depends on where
// the user started the program from, but this file's location does not.
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Name of this kind of computer, e.g. "win32-x64" or "darwin-arm64" (macOS on Apple
// silicon). The launchers and node-version.txt use the same names.
export const SYSTEM = `${process.platform}-${process.arch}`;

// scripts/package.js puts this file in every package, so its presence tells us which of
// the two forms we are.
export const PACKAGED = existsSync(path.join(ROOT, 'packaged.json'));

/**
 * The folder where this system expects programs to keep data for the current user:
 *
 *   Windows  C:\Users\me\AppData\Local\YT2MP3
 *   macOS    /Users/me/Library/Application Support/YT2MP3
 *   Linux    /home/me/.local/share/YT2MP3
 *
 * The environment variables take precedence, because users can move these folders.
 */
function userDataDir() {
  const home = os.homedir();
  const base = {
    win32: process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'),
    darwin: path.join(home, 'Library', 'Application Support'),
  }[process.platform] ?? (process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'));
  return path.join(base, 'YT2MP3');
}

// Tools for THIS computer. Read-only in a package. Each system has its own subfolder, so
// a source folder can be copied between, say, a Windows PC and a Mac without the two
// overwriting each other's programs.
export const RUNTIME_DIR = path.join(ROOT, 'runtime', SYSTEM);

// Small files that have to be remembered between starts. Always writable.
export const STATE_DIR = PACKAGED ? path.join(userDataDir(), SYSTEM) : RUNTIME_DIR;

// Temporary MP3s, on their way to the browser. Always writable. See start.js.
export const DOWNLOADS_DIR = path.join(PACKAGED ? STATE_DIR : ROOT, 'downloads');

// Windows only runs programs whose name ends in .exe. Other systems use no extension.
const exe = process.platform === 'win32' ? '.exe' : '';

// ffmpeg converts audio and writes MP3s. yt-dlp runs it for us; we only pass the path.
export const FFMPEG_PATH = path.join(RUNTIME_DIR, `ffmpeg${exe}`);

// Where scripts/setup.js saves a new yt-dlp. In the source form this is simply THE
// yt-dlp. A package has one built in as well, which cannot be replaced, so the newer copy
// is stored next to the other user data.
export const YTDLP_UPDATE_PATH = path.join(STATE_DIR, `yt-dlp${exe}`);

// The yt-dlp to run: the updated copy if there is one, or else the built-in one. This is
// decided when the program starts. That is early enough, because updating happens in a
// separate process before the server starts.
export const YTDLP_PATH = existsSync(YTDLP_UPDATE_PATH)
  ? YTDLP_UPDATE_PATH
  : path.join(RUNTIME_DIR, `yt-dlp${exe}`);

// An empty "please update yt-dlp" marker. Only its existence means anything.
//
// When a download fails in a way that suggests yt-dlp is out of date, server/ytdlp.js
// creates this file. On the next start, scripts/setup.js sees it, looks for a newer
// yt-dlp and deletes it again. A file is used because the two run in different processes
// at different times, so they cannot share a variable.
export const UPDATE_FLAG = path.join(STATE_DIR, 'update-wanted');
