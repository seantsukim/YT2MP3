// setup.js: gets the two programs that do the heavy lifting, and keeps yt-dlp
// current.
//
// - yt-dlp has to be RECENT. YouTube changes its site often, and an old yt-dlp
//   simply stops working. So it is always the latest version, checked about once a
//   week.
// - ffmpeg can stay the SAME. MP3s don't change, so one fixed version is used.
//
// It runs on every start and normally finishes at once, because both files are
// there. Ways to run it:
//
//   scripts/launch.js          on every start through a launcher
//   npm start, npm install     automatically (see "scripts" in package.json)
//   npm run update-ytdlp       with --update, which checks for a new version now
//
// SECURITY: we are about to download programs and run them. So each one is checked
// against a SHA-256 checksum, a kind of fingerprint, and rejected if it differs.
// ffmpeg's fingerprints are written in this file. Those of yt-dlp come from its
// own release, since "latest" cannot be known in advance; that protects against
// damaged downloads, but means trusting the yt-dlp project.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { FFMPEG_PATH, RUNTIME_DIR, UPDATE_FLAG, YTDLP_PATH } from '../server/binaries.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// Official releases. "latest/download" always leads to the newest version.
const YTDLP = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

// Ready-made ffmpeg programs published by the ffmpeg-static project.
//
// TO UPDATE FFMPEG: change the version here, download all five .gz files, and
// replace each checksum below with the output of `sha256sum`.
const FFMPEG = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';

// Fingerprints of the COMPRESSED files, by system. Their names match the file
// names.
const FFMPEG_SHA256 = {
  'darwin-arm64': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
  'darwin-x64': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
  'linux-arm64': '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
  'linux-x64': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
  'win32-x64': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
};

/**
 * The name of the yt-dlp file for this computer, or undefined if there isn't one.
 *
 * On Linux there are two families: most distributions use the C library glibc, but
 * a few small ones, such as Alpine, use musl. Programs made for one don't run on
 * the other. Node's own report says which one is here, since the glibc version is
 * present only on glibc systems.
 */
function assetName() {
  const { platform, arch } = process;
  if (platform === 'darwin') return 'yt-dlp_macos';
  if (platform === 'win32') {
    return { x64: 'yt-dlp.exe', arm64: 'yt-dlp_arm64.exe' }[arch];
  }
  if (platform === 'linux') {
    const libc = process.report.getReport().header.glibcVersionRuntime ? 'linux' : 'musllinux';
    return { x64: `yt-dlp_${libc}`, arm64: `yt-dlp_${libc}_aarch64` }[arch];
  }
}

/**
 * Downloads a file completely into memory and returns its bytes. fetch() doesn't
 * treat answers such as 404 as errors, so check that ourselves.
 */
async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * The SHA-256 fingerprint of some data, as 64 hexadecimal characters.
 */
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/**
 * Saves a program to its final place.
 *
 * It writes to a temporary ".part" file first and then renames it. Renaming
 * happens in a single step, so if the power fails halfway, there is never a
 * half-written program under the real name. Mode 0o755 marks the file as
 * executable (Windows ignores this).
 */
async function install(file, data) {
  await mkdir(RUNTIME_DIR, { recursive: true });
  await writeFile(`${file}.part`, data, { mode: 0o755 });
  await rename(`${file}.part`, file);
}

/**
 * Downloads, checks and unpacks ffmpeg. Checking comes BEFORE unpacking, so that
 * unverified data isn't processed at all.
 */
async function fetchFfmpeg() {
  // Windows on ARM runs the x64 build.
  const system = process.platform === 'win32' ? 'win32-x64' : `${process.platform}-${process.arch}`;
  const expected = FFMPEG_SHA256[system];
  if (!expected) throw new Error(`ffmpeg has no build for ${system}`);
  console.log('Downloading ffmpeg ...');
  const data = await get(`${FFMPEG}/ffmpeg-${system}.gz`);
  if (sha256(data) !== expected) throw new Error('Checksum mismatch for ffmpeg; it was not installed');
  await install(FFMPEG_PATH, gunzipSync(data));
}

/**
 * Makes sure that the newest yt-dlp is installed. The list of checksums is tiny,
 * so it is fetched first. If the file we have matches, the large download is
 * skipped.
 */
async function fetchYtdlp() {
  const asset = assetName();
  if (!asset) throw new Error(`yt-dlp has no build for ${process.platform}/${process.arch}`);
  const sums = await get(`${YTDLP}/SHA2-256SUMS`);
  // The list has lines of the form "<checksum>  <file name>". Find the line with
  // our file. In "[, name]" the empty first place skips the checksum.
  const expected = sums.toString().split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find(([, name]) => name === asset)?.[0];
  // The version we have now, or null if there is none.
  const current = await readFile(YTDLP_PATH).catch(() => null);
  if (current && sha256(current) === expected) {
    // No new version. Set the file's date to now: that date is our memory of when
    // we last checked.
    await utimes(YTDLP_PATH, new Date(), new Date()); // checked; ask again in a week
    return;
  }
  console.log('Downloading yt-dlp ...');
  const binary = await get(`${YTDLP}/${asset}`);
  if (sha256(binary) !== expected) throw new Error('Checksum mismatch for yt-dlp; it was not installed');
  await install(YTDLP_PATH, binary);
}

// The main program: decide what is needed.
//
// - yt-dlp missing, or --update given: it has to succeed, so errors stop the
//   program.
// - An update was requested by a failed download (UPDATE_FLAG), or the last check
//   was over a week ago: try it, but carry on if it fails. The present version may
//   still work, and the user may just be offline.
try {
  if (!existsSync(YTDLP_PATH) || process.argv.includes('--update')) await fetchYtdlp();
  else if (existsSync(UPDATE_FLAG) || Date.now() - (await stat(YTDLP_PATH)).mtimeMs > WEEK_MS) {
    // The version that's here may still work, so carry on if this fails.
    await fetchYtdlp().catch((err) => console.log(`(Couldn't check for a yt-dlp update: ${err.message})`));
  }
  // The request has been dealt with. "force" means it is fine if the file didn't
  // exist.
  await rm(UPDATE_FLAG, { force: true });
  if (!existsSync(FFMPEG_PATH)) await fetchFfmpeg();
} catch (err) {
  // fetch() hides the interesting part ("connection refused") in err.cause and
  // itself only says "fetch failed", so prefer the cause when there is one.
  console.error(`Setup failed: ${err.cause?.message || err.message}`);
  process.exit(1);
}
