// unit.test.js: fast tests for the pure functions. No network, files or programs.
//
// Run all offline tests with `npm test`, or only this file with `node --test
// test/unit.test.js`. They use Node's built-in test runner, so no test library is
// needed.
//
// This is the best place for a new case when you find a link, title or error
// message that isn't handled well.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeName, uniqueName } from '../server/jobs.js';
import { parseLink } from '../server/links.js';
import { friendlyError, playlistInfo } from '../server/ytdlp.js';

// Every shape of link that people paste, with the [video, playlist] we expect to
// find.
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

// Anything else has to give null. This includes attempts to be clever: a different
// website that contains "youtube.com" in its name, a local file, and an "ID" that
// is really a yt-dlp option.
test('rejects everything else', () => {
  for (const bad of ['', null, 'hello', 'https://example.com/watch?v=qgjV5xyW8C0', 'file:///etc/passwd',
    'https://youtube.com.evil.test/watch?v=qgjV5xyW8C0', 'https://www.youtube.com/watch?v=--exec', 'https://www.youtube.com/']) {
    assert.equal(parseLink(bad), null, String(bad));
  }
});

// Forbidden characters, paths that try to escape, reserved Windows names, titles
// with nothing usable in them, and titles that should be left alone. The second
// half checks the numbering of repeated titles, which ignores upper and lower
// case.
test('file names are safe and unique', () => {
  assert.equal(safeName('AC/DC: "Live"?'), 'AC DC Live');
  assert.equal(safeName('../../etc'), 'etc');
  assert.equal(safeName('CON'), 'CON_');
  assert.equal(safeName('???'), 'audio');
  assert.equal(safeName('日本語 🎵'), '日本語 🎵');
  const taken = new Set();
  assert.deepEqual(['Song', 'song', 'Song'].map((t) => uniqueName(t, taken)), ['Song.mp3', 'song (2).mp3', 'Song (3).mp3']);
});

// Real messages from yt-dlp. The "bot" message contains a curly apostrophe, as
// YouTube writes it. The last case checks that unknown errors are passed on
// without their prefix.
test('errors are readable', () => {
  assert.match(friendlyError('ERROR: [youtube] x: Sign in to confirm you’re not a bot.'), /isn't a bot/);
  assert.match(friendlyError('ERROR: [youtube] x: Private video. Sign in'), /private/);
  // Regression: this used to be reported as "This video is unavailable".
  assert.match(friendlyError('ERROR: [youtube] x: Requested format is not available. Use --list-formats'), /get the update/);
  assert.match(friendlyError('ERROR: [youtube] x: This video is not available'), /unavailable/);
  assert.equal(friendlyError('ERROR: odd thing'), 'odd thing');
});

// Regression: a video that is in a playlist twice used to make the page show progress
// on the wrong rows. Each one is listed once, in its first position, and duplicates
// must not be counted as unavailable.
test('playlists list each video once and skip hidden ones', () => {
  const video = (id) => ({ id, title: `Title ${id}` });
  const list = playlistInfo({
    title: 'List',
    playlist_count: 6,
    entries: [video('a'), video('b'), video('a'), { id: 'x', title: '[Private video]' }, null, video('c')],
  });
  assert.deepEqual(list.items.map((item) => item.id), ['a', 'b', 'c']);
  assert.equal(list.unavailable, 2);
  assert.equal(list.truncated, false);
});
