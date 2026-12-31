// Paths to the tools bundled inside this project. Nothing is read from the system PATH.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegStatic from 'ffmpeg-static';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VENDOR_DIR = path.join(ROOT, 'vendor');
export const YTDLP_PATH = path.join(
  VENDOR_DIR,
  process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp',
);
export const FFMPEG_PATH = ffmpegStatic;
