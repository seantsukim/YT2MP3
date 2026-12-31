// smoke.js: does the app really start and stop, the way a user would do it?
//
//   node test/smoke.js .                     the source folder
//   node test/smoke.js dist/YT2MP3-....zip   a package (it is unpacked first)
//
// "Smoke test" is the traditional name for this kind of check: switch it on and see if
// smoke comes out. It isn't part of `npm test`, because it starts the real launcher, which
// may download hundreds of megabytes. GitHub runs it on Windows, macOS and Linux for every
// change; see .github/workflows/build.yml. It never contacts YouTube.
//
// It plays the part of the user and of the browser:
//
// 1. start the launcher, WITHOUT any Node in the PATH, as on a normal computer;
// 2. wait until the page is there;
// 3. check that a request in the name of another website is refused;
// 4. open the "page" (its presence connection) and close it again;
// 5. wait until the app has stopped by itself;
// 6. check that yt-dlp and ffmpeg can run, and that the shortcut was made.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const WINDOWS = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const PORT = 3977; // unlikely to be in use
const target = path.resolve(process.argv[2] ?? '.');

/** Runs a command and fails the test if the command fails. */
function run(program, args, options = {}) {
  const result = spawnSync(program, args, { encoding: 'utf8', ...options });
  assert.equal(result.status, 0, `${program} ${args.join(' ')}\n${result.error ?? ''}${result.stderr}`);
  return result.stdout;
}

/** Unpacks a package with the tool that its users would use, and returns the folder. The
 * folder has a space and brackets in its name, since that often breaks launchers. */
async function unpack(archive) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'YT2MP3 (test) '));
  if (MAC) run('ditto', ['-x', '-k', archive, folder]);
  else run(WINDOWS ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', archive, '-C', folder]);
  return folder;
}

/**
 * One plain HTTP request. fetch() isn't used here because it refuses to send a false Host
 * header, which is exactly what step 3 has to do.
 *
 * @returns {Promise<{status: number, body: string}|null>} null if nobody answers.
 */
function request(url, headers = {}) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: url, headers, timeout: 5000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

/** Checks something every half second until it is true, or fails after a number of
 * seconds. */
async function until(what, seconds, check) {
  const end = Date.now() + seconds * 1000;
  while (!await check()) {
    assert.ok(Date.now() < end, `${what}: not within ${seconds} seconds`);
    await sleep(500);
  }
  console.log(`ok  ${what}`);
}

// ---------- what are we testing? ----------

const isArchive = /\.(zip|tar\.gz)$/.test(target);
const folder = isArchive ? await unpack(target) : target;
const bundle = path.join(folder, 'YT2MP3.app');
// Where the project's files are, and how a user starts them.
let project = isArchive ? path.join(folder, 'YT2MP3') : folder;
let start = [path.join(project, 'start-linux.sh'), []];
if (WINDOWS) start = [path.join(project, 'YT2MP3.exe'), []];
if (MAC && isArchive) {
  project = path.join(bundle, 'Contents', 'Resources', 'app');
  // "open" is what a double-click does. It passes on only the variables that we name.
  start = ['open', ['--env', `PORT=${PORT}`, '--env', 'YT2MP3_BROWSER=none', bundle]];
  run('codesign', ['--verify', '--strict', bundle]);
  console.log('ok  the signature survived the ZIP');
} else if (MAC) {
  start = [path.join(project, 'Start on Mac.command'), []];
}

// ---------- 1 and 2: start ----------

assert.equal(await request('/'), null, `port ${PORT} is already in use`);
// Only the folders with the system's own commands, so no Node that happens to be installed.
const system32 = WINDOWS && path.join(process.env.SystemRoot, 'System32');
const PATH = WINDOWS
  ? [system32, path.join(system32, 'WindowsPowerShell', 'v1.0')].join(';')
  : '/usr/bin:/bin:/usr/sbin:/sbin';
const env = { ...process.env, PORT: String(PORT), YT2MP3_BROWSER: 'none' };
// On Windows the variable may be called "Path". Remove every spelling before setting ours.
for (const name of Object.keys(env)) if (name.toUpperCase() === 'PATH') delete env[name];
env.PATH = PATH;
const app = spawn(start[0], start[1], { env, stdio: ['ignore', 'inherit', 'inherit'] });
let exitCode = null;
app.on('error', (err) => { console.error(err); exitCode = -1; });
app.on('exit', (code) => { exitCode = code ?? -1; });

await until('the app starts', 240, async () => {
  assert.ok(!exitCode, `the launcher ended with code ${exitCode}`);
  return (await request('/api/health'))?.status === 200;
});
assert.match((await request('/')).body, /<title>YouTube to MP3/);
console.log('ok  the page is served');
// Whether there IS a newer version depends on GitHub, so only check that the question
// works, and that the app knows its own version, which it reads from package.json.
assert.match(JSON.parse((await request('/api/update')).body).current, /^\d+\.\d+\.\d+$/);
console.log('ok  the check for a new version works');

// ---------- 3: other websites ----------

assert.equal((await request('/api/health', { Host: 'evil.example' })).status, 403);
assert.equal((await request('/api/health', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
console.log('ok  other websites are refused');

// ---------- 4 and 5: stop ----------

const page = http.get({ host: '127.0.0.1', port: PORT, path: '/api/presence/smoke' });
page.on('error', () => {}); // breaking the connection below counts as an error
await new Promise((resolve) => { page.on('response', (res) => res.once('data', resolve)); });
await sleep(6000); // longer than the grace period after closing a page
assert.equal((await request('/api/health'))?.status, 200, 'keeps running while a page is open');
page.destroy();
await until('the app stops after the page is closed', 20, async () => await request('/api/health') === null);
await until('the launcher ends without an error', 20, () => exitCode === 0);

// ---------- 6: tools and shortcut ----------

const system = `${process.platform}-${process.arch}`;
const runtime = path.join(project, 'runtime', system);
if (isArchive) {
  // If the launcher mistakes the kind of computer, it downloads another set of tools. The
  // app would then still work, but the package wouldn't be complete.
  assert.deepEqual(await readdir(path.join(project, 'runtime')), [system]);
  console.log('ok  the package used its own tools');
}
const exe = WINDOWS ? '.exe' : '';
console.log(`ok  yt-dlp ${run(path.join(runtime, `yt-dlp${exe}`), ['--version']).trim()}`);
console.log(`ok  ${run(path.join(runtime, `ffmpeg${exe}`), ['-version']).split('\n')[0].trim()}`);
const nodes = (await readdir(runtime)).filter((name) => name.startsWith('node'));
assert.equal(nodes.length, 1, `exactly one Node, not ${nodes}`);
const shortcut = { win32: 'YT2MP3 shortcut.lnk', linux: 'YT2MP3.desktop' }[process.platform];
if (shortcut) {
  assert.ok(existsSync(path.join(project, shortcut)), `${shortcut} was made`);
  console.log(`ok  ${shortcut}`);
}
if (MAC && isArchive) {
  run('codesign', ['--verify', '--strict', bundle]);
  console.log('ok  running the app did not change it');
}
// Remove the unpacked copy. Windows can keep files locked for a moment after a program has
// ended, so try a few times.
if (isArchive) await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
console.log('\nEverything works.');
