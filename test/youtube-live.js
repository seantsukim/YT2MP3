// youtube-live.js: an end-to-end check against the real YouTube.
//
//   npm run test:youtube                  everything
//   npm run test:youtube -- video         only the single video
//   npm run test:youtube -- playlist      only the playlist
//
// It is NOT part of `npm test`, because it depends on the network and on YouTube's
// mood. In particular, YouTube often asks cloud servers to prove that they aren't
// a bot. If that is the message, it says nothing about the code; try it from a
// home connection.
//
// It uses ytdlp.js directly, without the web server. It is a plain script instead
// of a set of tests, so that it can print what it found.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseLink } from '../server/links.js';
import { downloadMp3, fetchPlaylist, fetchVideo, youtubeSource } from '../server/ytdlp.js';
import { inspectMp3 } from './helpers.js';

// The first link names a video AND a playlist, so it also tests that we pick the
// video.
const VIDEO = 'https://youtu.be/qgjV5xyW8C0?list=PLARugbHBoA80';
const PLAYLIST = 'https://www.youtube.com/playlist?list=PLARugbHBoA80';
const dir = await mkdtemp(path.join(os.tmpdir(), 'yt2mp3-live-'));

// Remembered for the exit code at the end.
let failed = false;

/**
 * Runs one check and prints PASS or FAIL. After a failure it goes on with the next
 * one, so a single run shows everything that is wrong.
 *
 * @param {string} name
 * @param {() => Promise<string>} fn Returns a description of what it found, or
 *   throws.
 */
async function check(name, fn) {
  try {
    console.log(`PASS  ${name}: ${await fn()}`);
  } catch (err) {
    failed = true;
    console.log(`FAIL  ${name}: ${err.message}`);
  }
}

/**
 * Downloads a video for real and checks the things that the app promises: the
 * bitrate, the channel as artist, and a cover.
 */
async function convert(id, quality) {
  const { file, channel } = await downloadMp3(youtubeSource(id), { dir, name: `${id}-${quality}`, quality });
  const mp3 = inspectMp3(file);
  assert.equal(mp3.kbps, Number(quality), 'bitrate');
  assert.ok(channel, 'channel is known');
  assert.equal(mp3.artist, channel, 'artist tag is the channel');
  assert.ok(mp3.hasCover, 'thumbnail is embedded');
  return `"${mp3.title}" by ${mp3.artist}, ${mp3.kbps} kbps, cover ${mp3.cover.length} bytes`;
}

// The word after "--" on the command line, if any.
const only = process.argv[2];

if (only !== 'playlist') {
  await check('video link, lookup', async () => {
    const { items: [item] } = await fetchVideo(parseLink(VIDEO).videoId);
    return `"${item.title}" by ${item.channel}`;
  });
  for (const quality of ['320', '128']) {
    await check(`video link, ${quality} kbps`, () => convert(parseLink(VIDEO).videoId, quality));
  }
}
if (only !== 'video') {
  await check('playlist link', async () => {
    const list = await fetchPlaylist(parseLink(PLAYLIST).listId);
    assert.ok(list.items.length, 'playlist has videos');
    console.log(`      "${list.title}", ${list.items.length} videos, ${list.unavailable} unavailable`);
    // One video is enough to show that playlists work, and is kinder to YouTube.
    return convert(list.items[0].id, '192');
  });
}

// Exit code 1 tells other tools that something failed.
await rm(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
