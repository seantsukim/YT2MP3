// setup.js: makes sure that ffmpeg and yt-dlp are here and recent enough.
//
// It runs on every start and normally finishes at once. Ways to run it:
//
//   scripts/launch.js          on every start through a launcher
//   npm start, npm install     automatically (see "scripts" in package.json)
//   npm run update-ytdlp       with --update, which checks for a new version now
//
// What it does for each tool:
//
//                 MISSING                  OUTDATED
//   ffmpeg        download, must succeed   try to replace, else keep the old one
//   yt-dlp        download, must succeed   the same, checked about once a week
//
// The rule behind this: never keep the user from starting the app because of an update
// that isn't strictly needed. They may simply be offline.
//
// How to download things safely is in tools.js. This file only decides WHAT is needed.

import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  FFMPEG_PATH, RUNTIME_DIR, STATE_DIR, SYSTEM, UPDATE_FLAG, YTDLP_PATH, YTDLP_UPDATE_PATH,
} from '../server/binaries.js';
import {
  downloadFfmpeg, downloadYtdlp, ffmpegVersion, install, latestYtdlpSha, sha256, ytdlpAsset,
} from './tools.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 7 * DAY_MS;

// Which ffmpeg is installed, as the fingerprint of its download.
const FFMPEG_RECORD = path.join(RUNTIME_DIR, 'ffmpeg-version.txt');
// Its DATE is our memory of when we last looked for a new yt-dlp. The contents don't
// matter. The date of yt-dlp itself cannot be used, as it is read-only in a package.
const YTDLP_CHECKED = path.join(STATE_DIR, 'yt-dlp-checked');

/** The text of an error. fetch() hides the interesting part ("connection refused") in
 * err.cause and itself only says "fetch failed", so prefer the cause if there is one. */
const reason = (err) => err.cause?.message || err.message;

/**
 * Installs ffmpeg if it is missing, or if this version of the app wants another one.
 *
 * Comparing versions matters for security. ffmpeg reads files that come from the internet,
 * so if a flaw is found in it, a fix has to reach people who already have the app. Only
 * checking "is there an ffmpeg?" would leave them with the old one forever.
 */
async function ensureFfmpeg() {
  const wanted = ffmpegVersion(SYSTEM);
  if (!wanted) throw new Error(`ffmpeg has no build for ${SYSTEM}`);
  const present = existsSync(FFMPEG_PATH);
  const installed = await readFile(FFMPEG_RECORD, 'utf8').catch(() => '');
  if (present && installed.trim() === wanted) return;

  console.log('Downloading ffmpeg ...');
  try {
    await install(FFMPEG_PATH, await downloadFfmpeg(SYSTEM));
    // Write this last. If anything went wrong before, the next start tries again.
    await writeFile(FFMPEG_RECORD, wanted);
  } catch (err) {
    if (!present) throw err;
    console.log(`(Couldn't update ffmpeg, so the present one is used: ${reason(err)})`);
  }
}

/** Whether we looked for a new yt-dlp less than a week ago. */
async function checkedRecently() {
  const info = await stat(YTDLP_CHECKED).catch(() => null);
  return info !== null && Date.now() - info.mtimeMs < CHECK_EVERY_MS;
}

/** Whether this Linux uses musl instead of glibc. Node's report only lists the version
 * of glibc on systems that have it. */
const usesMusl = () => process.platform === 'linux'
  && !process.report.getReport().header.glibcVersionRuntime;

/**
 * Installs yt-dlp if it is missing, and replaces it when there is a newer version.
 *
 * HOW LONG THE USER HAS TO WAIT depends on how much an update matters:
 *
 * - Missing, asked for with --update, or wanted because a download failed: take all the
 *   time that is needed, as long as data keeps coming in.
 * - Only the weekly check: at most 10 seconds to find out if there is a new version, and
 *   60 seconds to fetch it. After that, start with the present one.
 */
async function ensureYtdlp() {
  const present = existsSync(YTDLP_PATH);
  const wanted = !present || process.argv.includes('--update') || existsSync(UPDATE_FLAG);
  if (!wanted && await checkedRecently()) return;

  try {
    const asset = ytdlpAsset(SYSTEM, usesMusl());
    if (!asset) throw new Error(`yt-dlp has no build for ${SYSTEM}`);
    const latest = await latestYtdlpSha(asset, { totalMs: wanted ? undefined : 10_000 });
    // Compare with the one we have, to skip a download of 40 MB if nothing has changed.
    if (!present || sha256(await readFile(YTDLP_PATH)) !== latest) {
      console.log('Downloading yt-dlp ...');
      const program = await downloadYtdlp(asset, latest, { totalMs: wanted ? undefined : 60_000 });
      await install(YTDLP_UPDATE_PATH, program);
    }
    await writeFile(YTDLP_CHECKED, '');
    // The request has been dealt with. "force" means it is fine if the file isn't there.
    await rm(UPDATE_FLAG, { force: true });
  } catch (err) {
    if (!present) throw err;
    console.log(`(Couldn't check for a yt-dlp update: ${reason(err)})`);
    // Don't make the user wait again on every start: pretend that the last check was six
    // days ago, so that the next one is tomorrow.
    await writeFile(YTDLP_CHECKED, '');
    const almostAWeekAgo = new Date(Date.now() - CHECK_EVERY_MS + DAY_MS);
    await utimes(YTDLP_CHECKED, almostAWeekAgo, almostAWeekAgo);
  }
}

/**
 * Deletes copies of Node that an earlier version of the app has left behind. The
 * launchers put each version in its own folder ("node-v24.24.0"), so without this every
 * update would leave about 200 MB.
 *
 * It only does so when we are running on such a private copy ourselves. A developer who
 * uses their own Node may want to keep the folder.
 */
async function removeOldNodes() {
  const ours = path.relative(RUNTIME_DIR, process.execPath).split(path.sep)[0];
  if (!/^node-v/.test(ours)) return;
  for (const name of await readdir(RUNTIME_DIR)) {
    if (/^node(-v[\d.]+)?$/.test(name) && name !== ours) {
      // It may still be in use by an older copy of the app that is running. Windows then
      // refuses, which is fine: the next start tries again.
      await rm(path.join(RUNTIME_DIR, name), { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * Deletes what is left of downloads that were cut off, for example by a power failure.
 * They have unique names, so nothing would ever overwrite them. Anything less than a day
 * old is left alone, because another launcher may be working on it at this moment.
 */
async function removeUnfinished() {
  for (const name of await readdir(STATE_DIR)) {
    if (!/^node-download|\.part$/.test(name)) continue;
    const file = path.join(STATE_DIR, name);
    const info = await stat(file).catch(() => null);
    if (info && Date.now() - info.mtimeMs > DAY_MS) {
      await rm(file, { recursive: true, force: true }).catch(() => {});
    }
  }
}

// The main program. Exit code 1 tells launch.js or npm that the app cannot start.
try {
  await mkdir(STATE_DIR, { recursive: true });
  await ensureYtdlp();
  await ensureFfmpeg();
  await removeOldNodes();
  await removeUnfinished();
} catch (err) {
  console.error(`Setup failed: ${reason(err)}`);
  process.exit(1);
}

// Normally the program ends here by itself. But after a download was given up, its
// connection can linger for minutes and keep this process alive, and the launcher is
// waiting for it. So if we are still here in half a second, stop anyway. unref() means
// that this timer isn't itself a reason to stay.
setTimeout(() => process.exit(0), 500).unref();
