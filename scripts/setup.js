// Puts yt-dlp in ./vendor and makes sure ffmpeg-static has its binary.
// Runs after `npm install` and before `npm start`; `--update` refetches yt-dlp.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { FFMPEG_PATH, VENDOR_DIR, YTDLP_PATH } from '../server/binaries.js';

const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

function assetName() {
  const { platform, arch } = process;
  if (platform === 'darwin') return 'yt-dlp_macos';
  if (platform === 'win32') {
    return { x64: 'yt-dlp.exe', arm64: 'yt-dlp_arm64.exe', ia32: 'yt-dlp_x86.exe' }[arch];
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

async function fetchYtdlp() {
  const asset = assetName();
  if (!asset) throw new Error(`yt-dlp has no build for ${process.platform}/${process.arch}`);
  console.log(`Downloading ${asset} into vendor/ ...`);
  const [sums, binary] = await Promise.all([
    get(`${RELEASE}/SHA2-256SUMS`),
    get(`${RELEASE}/${asset}`),
  ]);
  const expected = sums.toString().split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find(([, name]) => name === asset)?.[0];
  const actual = createHash('sha256').update(binary).digest('hex');
  if (actual !== expected) throw new Error(`Checksum mismatch for ${asset}; nothing was installed`);

  await mkdir(VENDOR_DIR, { recursive: true });
  const tmp = `${YTDLP_PATH}.part`;
  await writeFile(tmp, binary, { mode: 0o755 });
  await rename(tmp, YTDLP_PATH);
  console.log('yt-dlp is ready.');
}

try {
  if (process.argv.includes('--update') || !existsSync(YTDLP_PATH)) await fetchYtdlp();
  if (!existsSync(FFMPEG_PATH)) {
    // Needed when npm was told not to run dependencies' install scripts.
    const dir = path.dirname(createRequire(import.meta.url).resolve('ffmpeg-static/package.json'));
    const { status } = spawnSync(process.execPath, ['install.js'], { cwd: dir, stdio: 'inherit' });
    if (status !== 0) throw new Error('ffmpeg could not be downloaded');
  }
} catch (err) {
  console.error(`Setup failed: ${err.message}`);
  process.exit(1);
}
