// pipeline.test.js: the whole app from request to finished MP3, but without
// YouTube.
//
// It runs the real server, the real queue, the real yt-dlp and the real ffmpeg.
// Only one step is replaced: asking YouTube where the audio of a video is.
// Instead, yt-dlp gets a prepared description that points to a small web server on
// this computer.
//
// So this proves that bitrate, tags, cover art, ZIP and cleaning up work, and it
// does so the same way every time, also offline. It doesn't prove that YouTube
// still works as expected; test/youtube-live.js does that.
//
// It needs yt-dlp and ffmpeg in runtime/. If they are missing: node
// scripts/setup.js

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

// Three made-up videos. The third deliberately has no description, so it always
// fails.
const IDS = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'];
// A longer one of five minutes, so that converting takes long enough to follow it.
const LONG = 'ddddddddddd';

// An accent, a colon and an ampersand, because each of these could break
// something: the encoding, yt-dlp's FROM:TO syntax, or escaping.
const CHANNEL = 'Tëst: Channel & Co';
let dir, media, server, base, queue;

/**
 * Starts an Express app on any free port (0 means "you choose") and waits until it
 * is ready.
 */
const listen = (app) => new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});

// Runs once before all tests: make the test material and start both servers.
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'yt2mp3-'));
  // Let ffmpeg generate the material, so no media files have to be kept in the
  // project: 8 seconds of noise as Opus audio, and a test picture as WebP. Those
  // are the formats that YouTube normally delivers.
  const make = (...args) => assert.equal(spawnSync(FFMPEG_PATH, ['-v', 'error', '-y', ...args]).status, 0);
  make('-f', 'lavfi', '-i', 'anoisesrc=d=8:c=pink', '-c:a', 'libopus', '-b:a', '128k', path.join(dir, 'audio.webm'));
  make('-f', 'lavfi', '-i', 'sine=d=300', '-c:a', 'libopus', '-b:a', '64k', path.join(dir, 'long.webm'));
  make('-f', 'lavfi', '-i', 'testsrc=s=1280x720', '-frames:v', '1', path.join(dir, 'thumb.webp'));
  media = await listen(express().use(express.static(dir)));
  const from = `http://127.0.0.1:${media.address().port}`;

  // The prepared descriptions, in yt-dlp's own format. They contain traps on
  // purpose: a slash in the title, the SAME title twice, and an uploader and
  // artist that differ from the channel. The channel is the one that has to end up
  // in the tags.
  for (const [id, sound, duration] of [[IDS[0], 'audio', 8], [IDS[1], 'audio', 8], [LONG, 'long', 300]]) {
    await writeFile(path.join(dir, `${id}.json`), JSON.stringify({
      id, duration, title: 'Same / Title', channel: CHANNEL, uploader: 'someone else', artist: 'A Musician',
      extractor: 'youtube', extractor_key: 'Youtube', webpage_url: `https://www.youtube.com/watch?v=${id}`,
      thumbnails: [{ url: `${from}/thumb.webp`, id: '0' }],
      formats: [{ format_id: '251', url: `${from}/${sound}.webm`, ext: 'webm', acodec: 'opus', vcodec: 'none', protocol: 'http' }],
    }));
  }
  // A normal queue, except that the source is a prepared description instead of a
  // YouTube address. The last 11 characters of the address are the video ID.
  queue = new JobQueue({
    dir: path.join(dir, 'jobs'),
    download: (source, opts) => downloadMp3(
      ['--load-info-json', path.join(dir, `${source.at(-1).slice(-11)}.json`)], opts,
    ),
  });
  server = await listen(createApp({ queue }));
  base = `http://127.0.0.1:${server.address().port}`;
});

// Stop everything and remove the files, even if starting up failed halfway ("?.").
after(async () => {
  server?.closeAllConnections(); server?.close();
  media?.closeAllConnections(); media?.close();
  await rm(dir, { recursive: true, force: true });
});

/**
 * Sends JSON to the app, just like the page does.
 */
const post = (url, body) => fetch(base + url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

// The highest, the default and the lowest quality.
for (const quality of ['320', '192', '64']) {
  test(`one video at ${quality} kbps has the right bitrate, channel and cover`, async () => {
    const { id } = await (await post('/api/jobs', { ids: [IDS[0]], quality })).json();
    // The event stream ends when the job is finished, so reading it to the end is
    // a simple way to wait. If the check fails, the events are shown, including
    // the error.
    const events = await (await fetch(`${base}/api/jobs/${id}/events`)).text(); // ends when finished
    assert.match(events, /"status":"done"/, events);

    const res = await fetch(`${base}/api/jobs/${id}/files/0`);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
    assert.match(res.headers.get('content-disposition'), /attachment; filename="Same Title\.mp3"/);
    // Save the file as a browser would, then examine that copy.
    const file = path.join(dir, `out-${quality}.mp3`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));

    const mp3 = inspectMp3(file);
    assert.equal(mp3.kbps, Number(quality));
    assert.equal(mp3.title, 'Same / Title');
    assert.equal(mp3.artist, CHANNEL);
    assert.equal(mp3.albumArtist, CHANNEL);
    assert.ok(mp3.hasCover);
    // Every JPEG starts with the two bytes FF D8.
    assert.equal(mp3.cover.readUInt16BE(0), 0xffd8, 'cover is a JPEG');
  });
}

// Once, the page kept saying "Downloading 100%" while a video of three hours was being
// converted, because the news about converting was read from the wrong channel.
test('converting is reported, with a percentage that only goes up', async () => {
  const { id } = await (await post('/api/jobs', { ids: [LONG], quality: '320' })).json();
  const events = await (await fetch(`${base}/api/jobs/${id}/events`)).text();
  const news = [...events.matchAll(/^event: item\ndata: (.*)$/gm)].map(([, json]) => JSON.parse(json));
  // Leave out repetitions, so that only the order of the stages remains.
  const stages = news.map((item) => item.status).filter((status, i, all) => status !== all[i - 1]);
  assert.deepEqual(stages.filter((status) => status !== 'queued'), ['downloading', 'converting', 'done']);

  const steps = news.filter((item) => item.status === 'converting').map((item) => item.progress);
  assert.deepEqual(steps, [...steps].sort((a, b) => a - b), 'only goes up');
  assert.equal(steps[0], 0);
  assert.equal(steps.at(-1), 1);
  assert.ok(steps.some((step) => step > 0 && step < 1), `measured in between: ${steps}`);
});

// Three videos, of which one fails. The job has to finish anyway, with a ZIP of
// the other two.
test('several videos: one failure doesn\'t stop the rest, and the ZIP holds the good ones', async () => {
  const { id } = await (await post('/api/jobs', { ids: IDS, quality: '128', title: 'My list' })).json();
  const events = await (await fetch(`${base}/api/jobs/${id}/events`)).text();
  assert.match(events, /"index":2,.*"status":"failed"/);

  const res = await fetch(`${base}/api/jobs/${id}/zip`);
  assert.match(res.headers.get('content-disposition'), /My list\.zip/);
  const zip = Buffer.from(await res.arrayBuffer());
  // Every ZIP starts with these four bytes ("PK" and a version). File names are
  // stored in it as plain text, so they can simply be searched for.
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  for (const name of ['Same Title.mp3', 'Same Title (2).mp3']) assert.ok(zip.includes(name), name);

  // Deleting the job has to remove its files, and make its addresses stop working.
  const { dir: jobDir } = queue.get(id);
  assert.equal((await fetch(`${base}/api/jobs/${id}`, { method: 'DELETE' })).status, 204);
  assert.equal(existsSync(jobDir), false);
  assert.equal((await fetch(`${base}/api/jobs/${id}/zip`)).status, 404);
});

// All of these have to be refused before any program is started.
test('bad requests are refused', async () => {
  assert.equal((await post('/api/info', { url: 'https://example.com' })).status, 400);
  assert.equal((await post('/api/jobs', { ids: ['--exec=evil'], quality: '192' })).status, 400);
  assert.equal((await post('/api/jobs', { ids: [IDS[0]], quality: '999' })).status, 400);
  assert.equal((await post('/api/jobs', { ids: [], quality: '192' })).status, 400);
});
