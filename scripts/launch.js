// launch.js: what a double-click on a launcher really runs. In order:
//
// 1. install the JavaScript libraries, if they aren't there yet;
// 2. get or update yt-dlp and ffmpeg (scripts/setup.js);
// 3. make the desktop shortcut (scripts/shortcuts.js);
// 4. start the server and open the browser.
//
// After that the server keeps this process alive until the page is closed.
//
// How we get here: YT2MP3.exe or YT2MP3.app runs "Start on Windows.bat" or
// scripts/launch.sh. Those download a private copy of Node into runtime/ if
// needed, and use it to run this file. So the user doesn't need to have Node
// installed.
//
// IMPORTANT: only modules that are built into Node ("node:...") may be imported at
// the top of this file. On the first run nothing else has been installed yet, so
// any other import would crash before step 1. That is why steps 3 and 4 use
// import() further down.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The project folder. This repeats a line of server/binaries.js to keep the first
// steps free of anything but Node itself.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Always this computer only. Someone who wants to share the app on a network has
// to choose that deliberately, with HOST and `npm start`.
const HOST = '127.0.0.1';
const FIRST_PORT = Number(process.env.PORT ?? 3000);

/**
 * Reports a problem and ends the program. The exit code 1 makes the launcher keep
 * its window open, so that the message can be read.
 */
function fail(text) {
  console.error(`\n${text}`);
  process.exit(1);
}

/**
 * Opens an address in the user's default browser. Every system has its own
 * command:
 *
 * - Windows: "start", which is part of cmd. The empty text is needed, because
 *   start takes its first quoted argument as a window title.
 * - macOS: "open".
 * - Linux and others: "xdg-open".
 */
function openBrowser(url) {
  const [command, args] = {
    win32: ['cmd', ['/c', 'start', '', url]],
    darwin: ['open', [url]],
  }[process.platform] ?? ['xdg-open', [url]];
  // detached and unref() together let the browser live on separately: closing the
  // app must not close the browser, and an open browser must not keep the app
  // running.
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
  // Without such a command (a minimal Linux, for instance) the user can still do
  // it by hand.
  child.on('error', () => console.log(`Open this in your browser: ${url}`));
  child.unref();
}

/**
 * Whether OUR app is already running on a port. Any other program there would give
 * a different answer, no answer, or an error, all of which count as "no". The time
 * limit is there for programs that accept a connection but never reply.
 */
async function isThisApp(port) {
  try {
    const res = await fetch(`http://${HOST}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    return (await res.json()).app === 'youtube-to-mp3';
  } catch {
    return false;
  }
}

// STEP 1: libraries. npm writes this hidden file when it installs packages, so its
// absence means that nothing has been installed yet.
if (!existsSync(path.join(ROOT, 'node_modules', '.package-lock.json'))) {
  // Run the npm that came with our private Node, straight from its JavaScript
  // file. Its location inside the Node folder differs between Windows and the
  // other systems.
  const npm = path.join(
    path.dirname(process.execPath),
    process.platform === 'win32' ? '' : '../lib',
    'node_modules/npm/bin/npm-cli.js',
  );
  const { status } = spawnSync(
    process.execPath,
    // "ci" installs exactly the versions in package-lock.json, so every user gets
    // what was tested. "--ignore-scripts" keeps packages from running code while
    // they install; ours don't need it. The rest just keeps the output short.
    [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-fund', '--no-audit', '--no-update-notifier', '--loglevel=error'],
    { cwd: ROOT, stdio: 'inherit' },
  );
  if (status !== 0) fail('The setup didn\'t finish. Check your internet connection and try again.');
}

// STEP 2: tools. This runs as a separate process, because setup.js is also used by
// itself (npm run update-ytdlp) and ends its own process when something fails.
const setup = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'setup.js')], { stdio: 'inherit' });
if (setup.status !== 0) fail('The setup didn\'t finish. Check your internet connection and try again.');

// STEP 3: shortcut. It never throws, so a problem with it cannot keep the app from
// starting.
const { makeShortcut } = await import('./shortcuts.js');
await makeShortcut();

// STEP 4: server. Try port 3000 first, then the ones after it. For each port:
//
// - our app is already there: just open it. This is what a second double-click
//   does.
// - the port is free: start here.
// - something else is using it: try the next one, up to 10 times.
const { start } = await import('../server/start.js');
for (let port = FIRST_PORT; ; port++) {
  const url = `http://localhost:${port}`;
  if (await isThisApp(port)) {
    console.log('Already running. Opening it.');
    openBrowser(url);
    break;
  }
  try {
    await start({ port, host: HOST, autoExit: true });
    console.log(`\nYouTube to MP3 is running at ${url}\nClose the browser page or this window to stop it.`);
    openBrowser(url);
    break;
  } catch (err) {
    // Only a port that is in use is a reason to go on. Anything else is a real
    // problem that the next port wouldn't solve.
    if (err.code !== 'EADDRINUSE' || port >= FIRST_PORT + 10) fail(err.message);
  }
}
