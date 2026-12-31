// binaries.js: the single source of truth for WHERE things live on disk.
//
// Every other file asks this one for paths instead of building its own, so if the
// folder layout ever changes, this is the only place to edit.
//
// Design decision: nothing is ever read from the system PATH. The app ships with
// (or rather, downloads on first start) its own copies of its tools. That makes it
// behave the same on every computer, whatever is or isn't installed there.
//
// Resulting layout inside the project folder:
//
//   runtime/
//     linux-x64/       one folder per operating system and processor type
//       node/          Node itself, put there by the launchers, not by this code
//       yt-dlp         downloaded by scripts/setup.js
//       ffmpeg         downloaded by scripts/setup.js
//     win32-x64/
//       ...
//
// Because each system has its own subfolder, the whole project can be copied
// between, say, a Windows PC and a Mac without the two overwriting each other's
// programs.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Absolute path of the project folder.
//
// This file is an ES module, and ES modules have no __dirname. The equivalent is
// import.meta.url, which is this file's address as a "file://" URL. fileURLToPath
// turns that into a normal path, dirname drops the file name (leaving .../server),
// and '..' goes up one level to the project folder.
//
// Using this rather than process.cwd() matters: the current directory depends on
// where the user started the program from, but this file's location does not.
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Folder with the downloaded programs for THIS computer, e.g.
// runtime/darwin-arm64. process.platform is 'win32', 'darwin' (macOS) or 'linux';
// process.arch is usually 'x64' or 'arm64'.
//
// If you change this naming, also change it in scripts/launch.sh and "Start on
// Windows.bat". They create the same folder before any JavaScript can run, so they
// cannot import this value.
export const RUNTIME_DIR = path.join(ROOT, 'runtime', `${process.platform}-${process.arch}`);

// Windows only runs programs whose name ends in .exe. Other systems use no
// extension.
const exe = process.platform === 'win32' ? '.exe' : '';

// yt-dlp talks to YouTube and downloads the audio. It is run by server/ytdlp.js.
export const YTDLP_PATH = path.join(RUNTIME_DIR, `yt-dlp${exe}`);

// An empty "please update" marker file. Only its existence means anything.
//
// When a download fails in a way that suggests yt-dlp is out of date,
// server/ytdlp.js creates this file. On the next start, scripts/setup.js sees it,
// looks for a newer yt-dlp and deletes it again. A file is used because the two
// run in different processes at different times, so they cannot share a variable.
export const UPDATE_FLAG = path.join(RUNTIME_DIR, 'update-wanted');

// ffmpeg converts audio and writes MP3s. yt-dlp runs it for us; we only pass the
// path.
export const FFMPEG_PATH = path.join(RUNTIME_DIR, `ffmpeg${exe}`);
