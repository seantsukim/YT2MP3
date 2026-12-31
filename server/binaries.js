// Where the bundled tools live. Everything is inside this project, in one
// folder per system, so the same folder can move between computers.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RUNTIME_DIR = path.join(ROOT, 'runtime', `${process.platform}-${process.arch}`);

const exe = process.platform === 'win32' ? '.exe' : '';
export const YTDLP_PATH = path.join(RUNTIME_DIR, `yt-dlp${exe}`);
// Its presence asks the next start for a newer yt-dlp.
export const UPDATE_FLAG = path.join(RUNTIME_DIR, 'update-wanted');
export const FFMPEG_PATH = path.join(RUNTIME_DIR, `ffmpeg${exe}`);
