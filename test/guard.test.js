// guard.test.js: checks that other websites cannot use the app, and that its own page can.
//
// It uses node:http rather than fetch(), because fetch() refuses to send a false Host
// header, and sending one is exactly what the attack does.

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.js';
import { isOwnHost } from '../server/guard.js';

let server;
let started = 0; // how many jobs reached the queue

before(async () => {
  // A queue that only counts. Nothing is downloaded in this file.
  const queue = { add: () => { started += 1; return { id: 'x' }; }, get: () => undefined };
  const app = createApp({ queue });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
});
after(() => server.close());

/** Sends a request with exactly these headers and returns the status code. */
function status(path, headers, method = 'GET') {
  return new Promise((resolve, reject) => {
    const { port } = server.address();
    http.request({ port, host: '127.0.0.1', path, method, headers }, (res) => {
      res.resume(); // throw the body away, which is needed to finish the request
      resolve(res.statusCode);
    }).on('error', reject).end();
  });
}

test('knows the names of this computer', () => {
  for (const host of ['localhost:3000', 'LOCALHOST', '127.0.0.1:3000', '192.168.1.20:3000', '[::1]:3000']) {
    assert.ok(isOwnHost(host), host);
  }
  // The last ones only LOOK like an address of ours, or are missing altogether.
  for (const host of ['evil.example', 'localhost.evil.example', '127.0.0.1.evil.example', 'a@evil.example', '', undefined]) {
    assert.ok(!isOwnHost(host), String(host));
  }
});

test('DNS rebinding: requests in the name of another website are refused', async () => {
  // Everything is refused, the page itself included.
  for (const path of ['/', '/app.js', '/api/health', '/api/presence/a']) {
    assert.equal(await status(path, { Host: 'evil.example:3000' }), 403, path);
  }
});

test('cross-site requests are refused', async () => {
  const host = { Host: 'localhost:3000' };
  const ask = (headers, method) => status('/api/health', { ...host, ...headers }, method);
  assert.equal(await ask({ 'Sec-Fetch-Site': 'cross-site' }), 403);
  // Another program's page on this same computer, but on another port.
  assert.equal(await ask({ 'Sec-Fetch-Site': 'same-site' }), 403);
  // Older browsers, which only send Origin.
  assert.equal(await ask({ Origin: 'http://evil.example' }), 403);
  assert.equal(await ask({ Origin: 'http://localhost:8080' }), 403);
  assert.equal(await ask({ Origin: 'null' }), 403);
  assert.equal(await status('/api/jobs', { ...host, 'Sec-Fetch-Site': 'cross-site' }, 'POST'), 403);
  assert.equal(started, 0);
});

test('our own page, the launcher and links to the page still work', async () => {
  const host = { Host: 'localhost:3000' };
  assert.equal(await status('/api/health', host), 200); // the launcher
  assert.equal(await status('/api/health', { ...host, 'Sec-Fetch-Site': 'same-origin' }), 200);
  assert.equal(await status('/api/health', { ...host, 'Sec-Fetch-Site': 'none' }), 200);
  assert.equal(await status('/api/health', { ...host, Origin: 'http://localhost:3000' }), 200);
  // Following a link from another website to the page is harmless.
  assert.equal(await status('/', { ...host, 'Sec-Fetch-Site': 'cross-site' }), 200);
});
