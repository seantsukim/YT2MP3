// helpers.js: shared by the tests that look inside finished MP3 files. The name
// doesn't end in .test.js, so `npm test` doesn't run it as a test.

import { spawnSync } from 'node:child_process';
import { FFMPEG_PATH } from '../server/binaries.js';

/**
 * Reads the properties of an MP3 with ffmpeg, so without using any of our own
 * code. That independence is the point: a mistake in the app cannot hide itself
 * here.
 *
 * @param {string} file Path of the MP3.
 * @returns {{title: string, artist: string, albumArtist: string, kbps: number,
 *   hasCover: boolean, cover: Buffer}} Tags that are missing are undefined.
 */
export function inspectMp3(file) {
  // Run with an input but no output, ffmpeg describes the file on stderr and then
  // ends with an error about the missing output. That is expected, so the exit
  // code is ignored.
  const text = spawnSync(FFMPEG_PATH, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr;
  // Finds a line such as "    artist          : Some channel" in that description.
  // The first match is the tag of the file itself. The cover has a title of its
  // own, but that comes later.
  const tag = (name) => text.match(new RegExp(`^\\s+${name}\\s*: (.+)$`, 'm'))?.[1];
  // Take the picture out of the file unchanged ("-c copy") and receive its bytes.
  const cover = spawnSync(FFMPEG_PATH, ['-v', 'error', '-i', file, '-map', '0:v', '-c', 'copy', '-f', 'image2pipe', '-']).stdout;
  return {
    title: tag('title'),
    artist: tag('artist'),
    albumArtist: tag('album_artist'),
    kbps: Number(text.match(/Audio: mp3.*?(\d+) kb\/s/)?.[1]),
    // "attached pic" is what ffmpeg calls cover art; "mjpeg" means that it is a
    // JPEG.
    hasCover: /Video: mjpeg.*\(attached pic\)/.test(text),
    cover,
  };
}
