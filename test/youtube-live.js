// End-to-end check against the real YouTube: npm run test:youtube
// Add `-- video` or `-- playlist` to run one half.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseLink } from '../server/links.js';
import { downloadMp3, fetchPlaylist, fetchVideo, youtubeSource } from '../server/ytdlp.js';
import { inspectMp3 } from './helpers.js';

const VIDEO = 'https://youtu.be/qgjV5xyW8C0?list=PLARugbHBoA80';
const PLAYLIST = 'https://www.youtube.com/playlist?list=PLARugbHBoA80';
const dir = await mkdtemp(path.join(os.tmpdir(), 'yt2mp3-live-'));
let failed = false;

async function check(name, fn) {
  try {
    console.log(`PASS  ${name}: ${await fn()}`);
  } catch (err) {
    failed = true;
    console.log(`FAIL  ${name}: ${err.message}`);
  }
}

async function convert(id, quality) {
  const { file, channel } = await downloadMp3(youtubeSource(id), { dir, name: `${id}-${quality}`, quality });
  const mp3 = inspectMp3(file);
  assert.equal(mp3.kbps, Number(quality), 'bitrate');
  assert.ok(channel, 'channel is known');
  assert.equal(mp3.artist, channel, 'artist tag is the channel');
  assert.ok(mp3.hasCover, 'thumbnail is embedded');
  return `"${mp3.title}" by ${mp3.artist}, ${mp3.kbps} kbps, cover ${mp3.cover.length} bytes`;
}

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
    return convert(list.items[0].id, '192');
  });
}

await rm(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
