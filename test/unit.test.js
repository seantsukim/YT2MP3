import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeName, uniqueName } from '../server/jobs.js';
import { parseLink } from '../server/links.js';
import { friendlyError } from '../server/ytdlp.js';

test('reads the links people paste', () => {
  const v = 'qgjV5xyW8C0';
  const l = 'PLARugbHBoA80';
  const cases = {
    [`https://youtu.be/${v}?list=${l}`]: [v, l],
    [`https://www.youtube.com/playlist?list=${l}`]: [null, l],
    [`https://www.youtube.com/watch?v=${v}&t=10s`]: [v, null],
    [`  youtube.com/watch?v=${v}  `]: [v, null],
    [`https://m.youtube.com/shorts/${v}`]: [v, null],
    [`https://music.youtube.com/watch?v=${v}&list=${l}`]: [v, l],
  };
  for (const [url, [videoId, listId]] of Object.entries(cases)) {
    assert.deepEqual(parseLink(url), { videoId, listId }, url);
  }
});

test('rejects everything else', () => {
  for (const bad of ['', null, 'hello', 'https://example.com/watch?v=qgjV5xyW8C0', 'file:///etc/passwd',
    'https://youtube.com.evil.test/watch?v=qgjV5xyW8C0', 'https://www.youtube.com/watch?v=--exec', 'https://www.youtube.com/']) {
    assert.equal(parseLink(bad), null, String(bad));
  }
});

test('file names are safe and unique', () => {
  assert.equal(safeName('AC/DC: "Live"?'), 'AC DC Live');
  assert.equal(safeName('../../etc'), 'etc');
  assert.equal(safeName('CON'), 'CON_');
  assert.equal(safeName('???'), 'audio');
  assert.equal(safeName('日本語 🎵'), '日本語 🎵');
  const taken = new Set();
  assert.deepEqual(['Song', 'song', 'Song'].map((t) => uniqueName(t, taken)), ['Song.mp3', 'song (2).mp3', 'Song (3).mp3']);
});

test('errors are readable', () => {
  assert.match(friendlyError('ERROR: [youtube] x: Sign in to confirm you’re not a bot.'), /isn't a bot/);
  assert.match(friendlyError('ERROR: [youtube] x: Private video. Sign in'), /private/);
  assert.equal(friendlyError('ERROR: odd thing'), 'odd thing');
});
