// Runs the real yt-dlp and ffmpeg against audio and a thumbnail served from
// this machine. Only the "ask YouTube where the media is" step is replaced,
// so this checks bitrate, tags, cover art and delivery, not YouTube itself.
// `npm run test:youtube` covers that.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';
import { createApp } from '../server/app.js';
import { FFMPEG_PATH } from '../server/binaries.js';
import { JobQueue } from '../server/jobs.js';
import { downloadMp3 } from '../server/ytdlp.js';
import { inspectMp3 } from './helpers.js';

const IDS = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'];
const CHANNEL = 'Tëst: Channel & Co';
let dir, media, server, base, queue;

const listen = (app) => new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'yt2mp3-'));
  const make = (...args) => assert.equal(spawnSync(FFMPEG_PATH, ['-v', 'error', '-y', ...args]).status, 0);
  make('-f', 'lavfi', '-i', 'anoisesrc=d=8:c=pink', '-c:a', 'libopus', '-b:a', '128k', path.join(dir, 'audio.webm'));
  make('-f', 'lavfi', '-i', 'testsrc=s=1280x720', '-frames:v', '1', path.join(dir, 'thumb.webp'));
  media = await listen(express().use(express.static(dir)));
  const from = `http://127.0.0.1:${media.address().port}`;

  for (const id of IDS.slice(0, 2)) {
    await writeFile(path.join(dir, `${id}.json`), JSON.stringify({
      id, title: 'Same / Title', channel: CHANNEL, uploader: 'someone else', artist: 'A Musician',
      extractor: 'youtube', extractor_key: 'Youtube', webpage_url: `https://www.youtube.com/watch?v=${id}`,
      thumbnails: [{ url: `${from}/thumb.webp`, id: '0' }],
      formats: [{ format_id: '251', url: `${from}/audio.webm`, ext: 'webm', acodec: 'opus', vcodec: 'none', protocol: 'http' }],
    }));
  }
  queue = new JobQueue({
    dir: path.join(dir, 'jobs'),
    download: (source, opts) => downloadMp3(
      ['--load-info-json', path.join(dir, `${source.at(-1).slice(-11)}.json`)], opts,
    ),
  });
  server = await listen(createApp({ queue }));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.closeAllConnections(); server?.close();
  media?.closeAllConnections(); media?.close();
  await rm(dir, { recursive: true, force: true });
});

const post = (url, body) => fetch(base + url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

for (const quality of ['320', '192', '64']) {
  test(`one video at ${quality} kbps has the right bitrate, channel and cover`, async () => {
    const { id } = await (await post('/api/jobs', { ids: [IDS[0]], quality })).json();
    const events = await (await fetch(`${base}/api/jobs/${id}/events`)).text(); // ends when finished
    assert.match(events, /"status":"done"/, events);

    const res = await fetch(`${base}/api/jobs/${id}/files/0`);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
    assert.match(res.headers.get('content-disposition'), /attachment; filename="Same Title\.mp3"/);
    const file = path.join(dir, `out-${quality}.mp3`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));

    const mp3 = inspectMp3(file);
    assert.equal(mp3.kbps, Number(quality));
    assert.equal(mp3.title, 'Same / Title');
    assert.equal(mp3.artist, CHANNEL);
    assert.equal(mp3.albumArtist, CHANNEL);
    assert.ok(mp3.hasCover);
    assert.equal(mp3.cover.readUInt16BE(0), 0xffd8, 'cover is a JPEG');
  });
}

test('several videos: one failure doesn\'t stop the rest, and the ZIP holds the good ones', async () => {
  const { id } = await (await post('/api/jobs', { ids: IDS, quality: '128', title: 'My list' })).json();
  const events = await (await fetch(`${base}/api/jobs/${id}/events`)).text();
  assert.match(events, /"index":2,.*"status":"failed"/);

  const res = await fetch(`${base}/api/jobs/${id}/zip`);
  assert.match(res.headers.get('content-disposition'), /My list\.zip/);
  const zip = Buffer.from(await res.arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  for (const name of ['Same Title.mp3', 'Same Title (2).mp3']) assert.ok(zip.includes(name), name);

  const { dir: jobDir } = queue.get(id);
  assert.equal((await fetch(`${base}/api/jobs/${id}`, { method: 'DELETE' })).status, 204);
  assert.equal(existsSync(jobDir), false);
  assert.equal((await fetch(`${base}/api/jobs/${id}/zip`)).status, 404);
});

test('bad requests are refused', async () => {
  assert.equal((await post('/api/info', { url: 'https://example.com' })).status, 400);
  assert.equal((await post('/api/jobs', { ids: ['--exec=evil'], quality: '192' })).status, 400);
  assert.equal((await post('/api/jobs', { ids: [IDS[0]], quality: '999' })).status, 400);
  assert.equal((await post('/api/jobs', { ids: [], quality: '192' })).status, 400);
});
