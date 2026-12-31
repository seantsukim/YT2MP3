// package.js: builds the ready-made packages that most people should download.
//
//   node scripts/package.js                 for this computer
//   node scripts/package.js linux-x64 ...   for the given systems ("all" for every one)
//
// The result is dist/YT2MP3-<version>-<label>.zip (or .tar.gz for Linux). A package
// contains the app AND everything that the source version would download on its first
// start: Node, yt-dlp, ffmpeg and the libraries. So it starts immediately, also offline,
// and everyone gets the exact combination that was tested.
//
// Nothing is compiled here, only downloaded, checked and arranged. So any computer can
// build for any system, with one exception: only a Mac can sign the macOS app.
// .github/workflows/build.yml therefore builds each package on its own kind of machine.
//
// What it makes, inside the archive:
//
//   Windows, Linux:                    macOS:
//     YT2MP3/                            YT2MP3.app/Contents/
//       YT2MP3.exe or start-linux.sh       MacOS/launch
//       server/ public/ scripts/ ...       Resources/app/
//       node_modules/                        server/ public/ scripts/ ...
//       runtime/<system>/                    node_modules/
//       licenses/                            runtime/<system>/
//       packaged.json                        licenses/ packaged.json
//
// packaged.json is what tells the app that it runs from a package; see PACKAGED in
// server/binaries.js.
//
// This is a tool for developers. It needs the libraries (npm install) and the commands
// "tar", and "unzip" when building for Windows on another system.

import { spawnSync } from 'node:child_process';
import { createWriteStream, readFileSync } from 'node:fs';
import { chmod, copyFile, cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { ZipFile } from 'yazl';
import { ROOT, SYSTEM } from '../server/binaries.js';
import {
  SYSTEMS, downloadFfmpeg, downloadFfmpegNotices, downloadNode, downloadYtdlp, ffmpegVersion,
  install, latestYtdlpSha, nodeVersions, sha256, ytdlpAsset,
} from './tools.js';

const DIST = path.join(ROOT, 'dist');
const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// What goes in every package, relative to the project folder. This is a list of what to
// INCLUDE rather than of what to leave out, so a private file that happens to be in the
// folder can never end up in a public download. If you add a file that the app needs when
// it runs, add it here. test/smoke.js fails if you forget.
const COMMON_FILES = [
  'server', 'public', 'package.json', 'package-lock.json', 'README.md', 'THIRD-PARTY.md',
  'scripts/launch.js', 'scripts/setup.js', 'scripts/tools.js', 'scripts/shortcuts.js',
  'scripts/node-version.txt',
];
const EXTRA_FILES = {
  win32: ['YT2MP3.exe', 'Start on Windows.bat', 'assets'],
  linux: ['start-linux.sh', 'scripts/launch.sh', 'assets'],
  darwin: [], // the app has its own launcher and icon; see build()
};
// How the systems are called in the names of the downloads, in words that users know.
const LABELS = { win32: 'windows', darwin: 'macos', linux: 'linux' };

/** Runs a command and stops everything if it fails. As everywhere in this project, the
 * arguments are a list, so that no shell can misread them. */
function command(program, args, options = {}) {
  const { status, error } = spawnSync(program, args, { stdio: 'inherit', ...options });
  if (status !== 0) throw new Error(`${program} failed: ${error?.message ?? `exit code ${status}`}`);
}

/**
 * Tries a download up to three times, with a pause in between.
 *
 * A release is only published if the packages for all systems could be built, so without
 * this, one connection that fails for a moment would stop the whole release. The app itself
 * doesn't do this when it starts (see setup.js), because there a user is waiting.
 *
 * A wrong checksum is tried again as well. That is safe: each attempt is checked, so this
 * can never let a wrong file through.
 *
 * @template T
 * @param {() => Promise<T>} download
 * @returns {Promise<T>} The result of the first attempt that works.
 * @throws {Error} The error of the last attempt.
 */
async function retry(download) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await download();
    } catch (err) {
      if (attempt === 3) throw err;
      console.log(`Trying again after: ${err.cause?.message ?? err.message}`);
      await sleep(attempt * 5000);
    }
  }
}

/**
 * The tar that this computer should use. On Windows, name the one that belongs to Windows
 * itself: it can also open ZIP files, unlike the one that Git installs.
 */
const TAR = process.platform === 'win32'
  ? path.join(process.env.SystemRoot, 'System32', 'tar.exe')
  : 'tar';

/**
 * Adds Node to a package. Only the program itself and its licence are kept. npm and the
 * documentation take up a lot of space, and a package never installs libraries.
 */
async function addNode(system, runtime, licenses) {
  const { name, type, data } = await retry(() => downloadNode(system));
  const tmp = path.join(DIST, `node-${system}`);
  await mkdir(tmp, { recursive: true });
  const archive = path.join(tmp, `node.${type}`);
  await writeFile(archive, data);
  if (type === 'zip' && process.platform === 'linux') command('unzip', ['-q', archive, '-d', tmp]);
  else command(TAR, ['-xf', archive, '-C', tmp]);

  // The launchers look for exactly this folder, which includes the version.
  const target = path.join(runtime, `node-${nodeVersions().version}`);
  const program = system.startsWith('win32') ? 'node.exe' : 'bin/node';
  await mkdir(path.dirname(path.join(target, program)), { recursive: true });
  await copyFile(path.join(tmp, name, program), path.join(target, program));
  await chmod(path.join(target, program), 0o755);
  await copyFile(path.join(tmp, name, 'LICENSE'), path.join(licenses, 'node-LICENSE.txt'));
  await rm(tmp, { recursive: true });
}

/** Adds ffmpeg, with the record that tells setup.js that it is up to date, and with the
 * licence texts that have to come with it. */
async function addFfmpeg(system, runtime, licenses) {
  const exe = system.startsWith('win32') ? '.exe' : '';
  await install(path.join(runtime, `ffmpeg${exe}`), await retry(() => downloadFfmpeg(system)));
  await writeFile(path.join(runtime, 'ffmpeg-version.txt'), ffmpegVersion(system));
  const { licence, readme } = await retry(() => downloadFfmpegNotices(system));
  await writeFile(path.join(licenses, 'ffmpeg-LICENSE.txt'), licence);
  await writeFile(path.join(licenses, 'ffmpeg-README.txt'), readme);
}

/** Adds the latest yt-dlp. The app looks for newer ones by itself after that. */
async function addYtdlp(system, runtime) {
  const exe = system.startsWith('win32') ? '.exe' : '';
  const asset = ytdlpAsset(system);
  const program = await retry(async () => downloadYtdlp(asset, await latestYtdlpSha(asset)));
  await install(path.join(runtime, `yt-dlp${exe}`), program);
}

/**
 * Adds the libraries, with the record that tells launch.js that they are up to date. They
 * are pure JavaScript, so the same files work on every system.
 */
async function addLibraries(app) {
  // Windows can only start npm through a shell. That is safe here: it's a fixed text.
  command('npm ci --omit=dev --ignore-scripts --no-fund --no-audit', [], { cwd: app, shell: true });
  const lock = readFileSync(path.join(app, 'package-lock.json'));
  await writeFile(path.join(app, 'node_modules', '.installed-for'), sha256(lock));
}

/** Every file below a folder, as paths relative to it. */
async function listFiles(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
    .sort();
}

/** Packs a folder in a ZIP. The file mode is stored as well: macOS needs it to know which
 * files are programs. ZIP files always use forward slashes, also on Windows. */
async function zipFolder(folder, file) {
  const zip = new ZipFile();
  for (const name of await listFiles(folder)) {
    const { mode } = await stat(path.join(folder, name));
    zip.addFile(path.join(folder, name), name.split(path.sep).join('/'), { mode });
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(file));
}

/**
 * Builds the package for one system.
 *
 * @returns {Promise<string>} Path of the archive.
 */
async function build(system) {
  console.log(`\n=== ${system} ===`);
  const [platform, arch] = system.split('-');
  // Everything is first put together in dist/<system>, which becomes the archive.
  const stage = path.join(DIST, system);
  await rm(stage, { recursive: true, force: true });

  // On macOS the project goes inside the app; elsewhere it is simply a folder.
  const mac = platform === 'darwin';
  const bundle = path.join(stage, 'YT2MP3.app');
  const app = mac ? path.join(bundle, 'Contents', 'Resources', 'app') : path.join(stage, 'YT2MP3');
  if (mac) {
    // Leave out folder.txt, which belongs to the source folder that we are building from.
    await cp(path.join(ROOT, 'YT2MP3.app'), bundle, {
      recursive: true, filter: (source) => path.basename(source) !== 'folder.txt',
    });
    // Fill in the version that Finder shows. It is "1.0" in the source version of the app.
    const plist = path.join(bundle, 'Contents', 'Info.plist');
    const text = await readFile(plist, 'utf8');
    await writeFile(plist, text.replace('<string>1.0</string>', `<string>${version}</string>`));
  }

  for (const name of [...COMMON_FILES, ...EXTRA_FILES[platform]]) {
    await cp(path.join(ROOT, name), path.join(app, name), { recursive: true });
  }
  const runtime = path.join(app, 'runtime', system);
  const licenses = path.join(app, 'licenses');
  await mkdir(runtime, { recursive: true });
  await mkdir(licenses, { recursive: true });
  await addLibraries(app);
  await addNode(system, runtime, licenses);
  await addFfmpeg(system, runtime, licenses);
  await addYtdlp(system, runtime);
  await writeFile(path.join(app, 'packaged.json'), `${JSON.stringify({ version, system })}\n`);

  const file = path.join(DIST, `YT2MP3-${version}-${LABELS[platform]}-${arch}`);
  if (platform === 'linux') {
    // tar is what people on Linux expect, and it always keeps the "program" mark.
    command(TAR, ['-czf', `${file}.tar.gz`, '-C', stage, 'YT2MP3']);
    return `${file}.tar.gz`;
  }
  if (mac && process.platform === 'darwin') {
    // "-s -" makes an AD-HOC signature. It says nothing about who made the app, so macOS
    // still warns the user, but it seals the contents: macOS notices if a file is changed
    // afterwards. A real signature needs a paid Apple developer account. To add one, put
    // its name in place of the "-", and have the result notarised by Apple.
    command('codesign', ['--force', '--sign', '-', bundle]);
    // The signature of a script is stored in extra file attributes, which only Apple's own
    // tool keeps when it makes a ZIP.
    command('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, `${file}.zip`]);
  } else {
    await zipFolder(stage, `${file}.zip`);
  }
  return `${file}.zip`;
}

// The main program: which systems were asked for?
const asked = process.argv.slice(2);
const systems = asked.includes('all') ? SYSTEMS : asked.length ? asked : [SYSTEM];
const unknown = systems.filter((system) => !SYSTEMS.includes(system));
if (unknown.length) {
  console.error(`Unknown system: ${unknown.join(', ')}. Choose from: ${SYSTEMS.join(', ')}, all`);
  process.exit(1);
}
for (const system of systems) {
  const file = await build(system);
  console.log(`Made ${path.relative(ROOT, file)} (${Math.round((await stat(file)).size / 1e6)} MB)`);
}
