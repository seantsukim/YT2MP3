// What the double-click launchers run, using the Node they put in runtime/:
// installs what's missing, starts the server, opens the browser, and ends when
// the page is closed.
// Only Node built-ins may be imported up here, because nothing is installed yet.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = '127.0.0.1';
const FIRST_PORT = Number(process.env.PORT ?? 3000);

function fail(text) {
  console.error(`\n${text}`);
  process.exit(1);
}

function openBrowser(url) {
  const [command, args] = {
    win32: ['cmd', ['/c', 'start', '', url]],
    darwin: ['open', [url]],
  }[process.platform] ?? ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.log(`Open this in your browser: ${url}`));
  child.unref();
}

async function isThisApp(port) {
  try {
    const res = await fetch(`http://${HOST}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    return (await res.json()).app === 'youtube-to-mp3';
  } catch {
    return false;
  }
}

if (!existsSync(path.join(ROOT, 'node_modules', '.package-lock.json'))) {
  // The npm that came with this Node, so nothing on the computer is needed.
  const npm = path.join(
    path.dirname(process.execPath),
    process.platform === 'win32' ? '' : '../lib',
    'node_modules/npm/bin/npm-cli.js',
  );
  const { status } = spawnSync(
    process.execPath,
    [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-fund', '--no-audit', '--no-update-notifier', '--loglevel=error'],
    { cwd: ROOT, stdio: 'inherit' },
  );
  if (status !== 0) fail('The setup didn\'t finish. Check your internet connection and try again.');
}
const setup = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'setup.js')], { stdio: 'inherit' });
if (setup.status !== 0) fail('The setup didn\'t finish. Check your internet connection and try again.');

const { makeShortcut } = await import('./shortcuts.js');
await makeShortcut();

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
    // Something else has this port, so try the next one.
    if (err.code !== 'EADDRINUSE' || port >= FIRST_PORT + 10) fail(err.message);
  }
}
