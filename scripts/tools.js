// tools.js: knows where the app's tools come from and how to download them safely.
//
// The app needs three programs. They are updated in different ways, on purpose:
//
// - NODE runs the app. One fixed version, listed in scripts/node-version.txt.
// - FFMPEG makes the MP3s. One fixed version, listed below.
// - YT-DLP talks to YouTube. Always the LATEST version, because YouTube changes its site
//   often and an old yt-dlp simply stops working.
//
// Two scripts use this file: setup.js, for the computer it runs on, and package.js, which
// can prepare packages for other systems. So nothing here may assume that "this computer"
// is the target: always use the `system` parameter ("win32-x64", "linux-arm64"...).
//
// SECURITY: we are about to run what we download. So everything is checked against a
// SHA-256 checksum, a kind of fingerprint, BEFORE it is unpacked or saved. Those of Node
// and ffmpeg are part of this project. Those of yt-dlp come from yt-dlp's own release,
// since "latest" cannot be known in advance. That protects against damaged downloads, but
// it does mean trusting the yt-dlp project and its GitHub account.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ROOT } from '../server/binaries.js';

/** Every system that the app supports. */
export const SYSTEMS = [
  'win32-x64', 'win32-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64',
];

// ---------- downloading ----------

/** The SHA-256 fingerprint of some data, as 64 hexadecimal characters. */
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/**
 * Downloads a file completely into memory.
 *
 * TIME LIMITS. fetch() by itself can wait for minutes on a bad connection, and the user
 * would be looking at a window in which nothing happens. There are two separate limits,
 * because "slow" and "stuck" are different things:
 *
 * @param {string} url
 * @param {object} [limits]
 * @param {number} [limits.stallMs] Give up when NOTHING has arrived for this long. This
 *   doesn't punish a slow connection, as long as it keeps moving.
 * @param {number} [limits.totalMs] Give up after this long in any case. Only meant for
 *   downloads that the app can do without. There is no such limit by default.
 * @returns {Promise<Buffer>}
 * @throws {Error} If there is no answer, an answer such as 404, or a limit is reached.
 */
export async function get(url, { stallMs = 30_000, totalMs } = {}) {
  const { host } = new URL(url);
  const controller = new AbortController();
  const giveUp = () => controller.abort(new Error(`${host} took too long to answer`));
  const stall = setTimeout(giveUp, stallMs);
  const total = totalMs && setTimeout(giveUp, totalMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    // fetch() doesn't treat answers such as 404 as errors, so check that ourselves.
    if (!res.ok) throw new Error(`${host} answered HTTP ${res.status}`);
    const chunks = [];
    for await (const chunk of res.body) {
      stall.refresh(); // something arrived, so the stall countdown starts again
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(stall);
    clearTimeout(total);
  }
}

/**
 * Downloads a file and refuses it unless it has the expected fingerprint.
 *
 * @param {string} name Used in the error message.
 */
async function getChecked(name, url, expected, limits) {
  const data = await get(url, limits);
  // An unknown fingerprint (undefined) never matches, so it is refused as well.
  if (sha256(data) !== expected) throw new Error(`Checksum mismatch for ${name}; it was not installed`);
  return data;
}

/**
 * Saves a program to its final place.
 *
 * It writes to a temporary file first and then renames that. Renaming happens in a single
 * step, so if the power fails halfway, there is never a half-written program under the
 * real name. The process ID in the temporary name keeps two launchers that were started
 * together from writing to the same file. Mode 0o755 marks the file as executable (Windows
 * ignores this).
 */
export async function install(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.part`;
  try {
    await writeFile(part, data, { mode: 0o755 });
    await rename(part, file);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

// ---------- ffmpeg ----------

// Ready-made ffmpeg programs published by the ffmpeg-static project.
//
// TO UPDATE FFMPEG: change the version here, download all five .gz files, and replace
// each fingerprint below with the output of `sha256sum`. Existing installations notice
// that the fingerprint has changed and fetch the new version on their next start.
const FFMPEG_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';
const FFMPEG_SHA256 = {
  'darwin-arm64': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
  'darwin-x64': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
  'linux-arm64': '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
  'linux-x64': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
  'win32-x64': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
};

/** The ffmpeg build for a system. Windows on ARM runs the x64 one through emulation. */
const ffmpegBuild = (system) => (system === 'win32-arm64' ? 'win32-x64' : system);

/**
 * Fingerprint of the ffmpeg that this version of the app wants. It also serves as its
 * version number: setup.js stores it next to ffmpeg to notice when this file changes.
 */
export const ffmpegVersion = (system) => FFMPEG_SHA256[ffmpegBuild(system)];

/** Downloads ffmpeg for a system, checks it, unpacks it and returns the program. */
export async function downloadFfmpeg(system) {
  const url = `${FFMPEG_URL}/ffmpeg-${ffmpegBuild(system)}.gz`;
  return gunzipSync(await getChecked('ffmpeg', url, ffmpegVersion(system)));
}

/** The licence and origin of an ffmpeg build. Packages have to include these texts. */
export async function downloadFfmpegNotices(system) {
  const [licence, readme] = await Promise.all(['LICENSE', 'README'].map(
    (name) => get(`${FFMPEG_URL}/${ffmpegBuild(system)}.${name}`),
  ));
  return { licence, readme };
}

// ---------- yt-dlp ----------

// Official releases. "latest/download" always leads to the newest version.
const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

/**
 * The name of the yt-dlp file for a system.
 *
 * On Linux there are two families: most distributions use the C library glibc, but a few
 * small ones, such as Alpine, use musl. Programs made for one don't run on the other.
 *
 * @param {string} system
 * @param {boolean} [musl] Whether the target is one of those small distributions.
 */
export function ytdlpAsset(system, musl = false) {
  const linux = musl ? 'yt-dlp_musllinux' : 'yt-dlp_linux';
  return {
    'win32-x64': 'yt-dlp.exe',
    'win32-arm64': 'yt-dlp_arm64.exe',
    'darwin-x64': 'yt-dlp_macos', // one file that contains both processor types
    'darwin-arm64': 'yt-dlp_macos',
    'linux-x64': linux,
    'linux-arm64': `${linux}_aarch64`,
  }[system];
}

/**
 * The fingerprint of a file in the latest yt-dlp release. The list is tiny, so this is
 * also a cheap way to find out whether there is a new version.
 *
 * @returns {Promise<string>}
 */
export async function latestYtdlpSha(asset, limits) {
  const list = await get(`${YTDLP_URL}/SHA2-256SUMS`, limits);
  // Lines have the form "<fingerprint>  <file name>". In "[, name]" the empty first place
  // skips the fingerprint.
  const line = list.toString().split('\n')
    .map((text) => text.trim().split(/\s+/))
    .find(([, name]) => name === asset);
  if (!line) throw new Error(`yt-dlp has no build called ${asset}`);
  return line[0];
}

/** Downloads one file of the latest yt-dlp release and checks it. */
export const downloadYtdlp = (asset, sha, limits) => getChecked('yt-dlp', `${YTDLP_URL}/${asset}`, sha, limits);

// ---------- Node ----------

/**
 * Reads scripts/node-version.txt.
 *
 * @returns {Record<string, string>} "version", and a fingerprint for each system.
 */
export function nodeVersions() {
  const text = readFileSync(path.join(ROOT, 'scripts', 'node-version.txt'), 'utf8');
  return Object.fromEntries(text.split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(' ')));
}

/**
 * Downloads the official Node archive for a system. Only package.js uses this. The
 * launchers have to do the same by themselves, as they cannot run JavaScript yet.
 *
 * @returns {Promise<{name: string, type: string, data: Buffer}>} `name` is also the name
 *   of the folder inside the archive.
 */
export async function downloadNode(system) {
  const versions = nodeVersions();
  // Node's own file names say "win" where process.platform says "win32".
  const name = `node-${versions.version}-${system.replace('win32', 'win')}`;
  const type = system.startsWith('win32') ? 'zip' : 'tar.gz';
  const url = `https://nodejs.org/dist/${versions.version}/${name}.${type}`;
  return { name, type, data: await getChecked('Node', url, versions[system]) };
}
