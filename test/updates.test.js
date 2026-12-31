// updates.test.js: checks the notice about new versions, up to the route that the page
// uses. A small server of our own plays the part of GitHub, so this works offline.

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { DOWNLOAD_PAGE, VERSION, checkForUpdate, isNewer } from '../server/updates.js';

let github;
let url;
// What our "GitHub" does with the next request. Each test sets its own.
let answer;

before(async () => {
  github = http.createServer((req, res) => answer(res));
  await new Promise((resolve) => { github.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${github.address().port}/`;
});
after(() => { github.closeAllConnections(); github.close(); });

/** Lets "GitHub" redirect to this address, and runs the check as version 1.1.0. */
function checkAt(location) {
  answer = (res) => res.writeHead(302, { Location: location }).end();
  return checkForUpdate({ url, current: '1.1.0' });
}
/** The same for a release with this tag. */
const check = (tag) => checkAt(`https://github.com/someone/app/releases/tag/${tag}`);

test('compares versions as numbers', () => {
  for (const [a, b] of [['1.1.1', '1.1.0'], ['1.2.0', '1.1.9'], ['2.0.0', '1.9.9'], ['v1.10.0', '1.9.0']]) {
    assert.ok(isNewer(a, b), `${a} is newer than ${b}`);
    assert.ok(!isNewer(b, a), `${b} is not newer than ${a}`);
  }
  assert.ok(!isNewer('v1.1.0', '1.1.0'), 'the same version');
  // package.json has to contain a version that can be compared, or the notice never works.
  assert.ok(isNewer('999999.0.0', VERSION), VERSION);
});

test('reports a newer version, and only that', async () => {
  assert.equal(await check('v1.2.0'), '1.2.0');
  assert.equal(await check('v1.1.0'), null);
  assert.equal(await check('v1.0.9'), null);
});

test('ignores anything that is not a version', async () => {
  for (const tag of ['v2', 'v2.0.0-beta', '<b>9.9.9</b>', 'v9.9.9%0AVisit-evil.example', 'v9.9.9/x', '']) {
    assert.equal(await check(tag), null, tag);
  }
  // Where GitHub sends us as long as nothing has been published.
  assert.equal(await checkAt('https://github.com/someone/app/releases'), null);
});

test('a failed check is no news, and never an error', async () => {
  const run = (options) => checkForUpdate({ url, current: '1.1.0', ...options });
  // A normal page instead of a redirect, no such project, too many requests, a fault.
  for (const status of [200, 404, 429, 500]) {
    answer = (res) => res.writeHead(status).end();
    assert.equal(await run(), null, String(status));
  }
  answer = (res) => res.destroy(); // the connection breaks
  assert.equal(await run(), null);
  answer = () => {}; // no answer at all, so the time limit has to end it
  assert.equal(await run({ timeoutMs: 100 }), null);
});

test('the page gets the answer, and reloading it does not ask GitHub again', async () => {
  let asked = 0;
  const app = createApp({ queue: {}, checkForUpdate: async () => { asked += 1; return '9.9.9'; } });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/update`);
      assert.deepEqual(await res.json(), { current: VERSION, newer: '9.9.9', url: DOWNLOAD_PAGE });
    }
    assert.equal(asked, 1);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
