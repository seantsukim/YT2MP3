// tools.test.js: checks the downloading of tools, against a small server of our own.
// Nothing here uses the internet.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SYSTEMS, ffmpegVersion, get, install, nodeVersions, ytdlpAsset } from '../scripts/tools.js';

let server;
let url;

before(async () => {
  server = http.createServer(async (req, res) => {
    if (req.url === '/silent') return; // accepts the request, but never answers
    if (req.url === '/missing') { res.writeHead(404).end(); return; }
    if (req.url === '/stuck') { res.write('some'); return; } // begins, but never goes on
    // "/slow": five pieces, 100 ms apart, so half a second in total.
    for (let i = 0; i < 5; i++) { res.write('x'); await sleep(100); }
    res.end();
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('downloads never wait forever, but slow ones may finish', async () => {
  await assert.rejects(get(`${url}/silent`, { stallMs: 200 }), /took too long/);
  await assert.rejects(get(`${url}/stuck`, { stallMs: 200 }), /took too long/);
  await assert.rejects(get(`${url}/missing`), /HTTP 404/);
  // Takes longer than stallMs in total, but something keeps arriving.
  assert.equal((await get(`${url}/slow`, { stallMs: 300 })).toString(), 'xxxxx');
  // The other limit doesn't care about that.
  await assert.rejects(get(`${url}/slow`, { stallMs: 300, totalMs: 250 }), /took too long/);
});

test('installing replaces the old file and leaves nothing else behind', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'yt2mp3-tools-'));
  try {
    const file = path.join(folder, 'sub', 'tool');
    await install(file, 'old');
    await install(file, 'new');
    assert.equal(await readFile(file, 'utf8'), 'new');
    assert.deepEqual(await readdir(path.dirname(file)), ['tool']);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test('every system has a complete set of tools', () => {
  const node = nodeVersions();
  assert.match(node.version, /^v\d+\.\d+\.\d+$/);
  for (const system of SYSTEMS) {
    assert.match(node[system], /^[0-9a-f]{64}$/, `Node for ${system}`);
    assert.match(ffmpegVersion(system), /^[0-9a-f]{64}$/, `ffmpeg for ${system}`);
    assert.ok(ytdlpAsset(system), `yt-dlp for ${system}`);
  }
});
