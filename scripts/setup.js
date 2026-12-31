// Puts yt-dlp and ffmpeg in runtime/, and keeps yt-dlp current: YouTube changes
// often, and only a recent yt-dlp keeps working. Runs on every start. It looks
// for a new yt-dlp once a week, after a failure that suggests it is outdated,
// or with `--update`.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { FFMPEG_PATH, RUNTIME_DIR, UPDATE_FLAG, YTDLP_PATH } from '../server/binaries.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const YTDLP = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const FFMPEG = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';
const FFMPEG_SHA256 = {
  'darwin-arm64': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
  'darwin-x64': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
  'linux-arm64': '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
  'linux-x64': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
  'win32-x64': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
};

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

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function install(file, data) {
  await mkdir(RUNTIME_DIR, { recursive: true });
  await writeFile(`${file}.part`, data, { mode: 0o755 });
  await rename(`${file}.part`, file);
}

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

async function fetchYtdlp() {
  const asset = assetName();
  if (!asset) throw new Error(`yt-dlp has no build for ${process.platform}/${process.arch}`);
  const sums = await get(`${YTDLP}/SHA2-256SUMS`);
  const expected = sums.toString().split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find(([, name]) => name === asset)?.[0];
  const current = await readFile(YTDLP_PATH).catch(() => null);
  if (current && sha256(current) === expected) {
    await utimes(YTDLP_PATH, new Date(), new Date()); // checked; ask again in a week
    return;
  }
  console.log('Downloading yt-dlp ...');
  const binary = await get(`${YTDLP}/${asset}`);
  if (sha256(binary) !== expected) throw new Error('Checksum mismatch for yt-dlp; it was not installed');
  await install(YTDLP_PATH, binary);
}

try {
  if (!existsSync(YTDLP_PATH) || process.argv.includes('--update')) await fetchYtdlp();
  else if (existsSync(UPDATE_FLAG) || Date.now() - (await stat(YTDLP_PATH)).mtimeMs > WEEK_MS) {
    // The version that's here may still work, so carry on if this fails.
    await fetchYtdlp().catch((err) => console.log(`(Couldn't check for a yt-dlp update: ${err.message})`));
  }
  await rm(UPDATE_FLAG, { force: true });
  if (!existsSync(FFMPEG_PATH)) await fetchFfmpeg();
} catch (err) {
  console.error(`Setup failed: ${err.cause?.message || err.message}`);
  process.exit(1);
}
