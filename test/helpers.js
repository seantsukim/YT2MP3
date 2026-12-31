import { spawnSync } from 'node:child_process';
import { FFMPEG_PATH } from '../server/binaries.js';

/** What ffmpeg reports about a file: tags, streams, and the cover image's bytes. */
export function inspectMp3(file) {
  const text = spawnSync(FFMPEG_PATH, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr;
  const tag = (name) => text.match(new RegExp(`^\\s+${name}\\s*: (.+)$`, 'm'))?.[1];
  const cover = spawnSync(FFMPEG_PATH, ['-v', 'error', '-i', file, '-map', '0:v', '-c', 'copy', '-f', 'image2pipe', '-']).stdout;
  return {
    title: tag('title'),
    artist: tag('artist'),
    albumArtist: tag('album_artist'),
    kbps: Number(text.match(/Audio: mp3.*?(\d+) kb\/s/)?.[1]),
    hasCover: /Video: mjpeg.*\(attached pic\)/.test(text),
    cover,
  };
}
