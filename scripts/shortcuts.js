// shortcuts.js: makes the shortcut that the user can move to the desktop.
//
// Why isn't it simply part of the project's files? A shortcut contains the FULL
// path of what it opens, and that differs on every computer. So it is made on the
// computer itself, on the first start, and again if the folder has been moved.
//
// What is made in the project folder (all of it listed in .gitignore):
//
//   Windows   "YT2MP3 shortcut.lnk"
//   Linux     "YT2MP3.desktop"
//   macOS     folder.txt inside YT2MP3.app, so that a copy of the app can find us
//
// The ready-made package for macOS needs none of this. It is one self-contained app that
// can be moved anywhere, and writing inside it would break its signature.

import { spawnSync } from 'node:child_process';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PACKAGED, ROOT, STATE_DIR } from '../server/binaries.js';

/**
 * Full path of a picture in assets/. Windows needs .ico; Linux uses .png.
 */
const icon = (name) => path.join(ROOT, 'assets', name);

/**
 * Windows: .lnk files have a binary format, so let Windows make it, through the
 * scripting object WScript.Shell, which PowerShell can use.
 */
function windows() {
  // SECURITY: the paths are NOT inserted in this script. They are passed as
  // environment variables, so a folder name with quotes or a $ in it cannot change
  // what the script does. ",0" selects the first picture in the icon file. (No
  // comments inside the text: it is sent to PowerShell as it is.)
  const script = `
    $ErrorActionPreference = 'Stop'
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:YT_LINK)
    $s.TargetPath = $env:YT_TARGET
    $s.WorkingDirectory = $env:YT_ROOT
    $s.IconLocation = $env:YT_ICON + ',0'
    $s.Description = 'YouTube to MP3'
    $s.Save()`;
  // -NoProfile skips the user's own PowerShell settings, which is faster and more
  // predictable. -NonInteractive makes sure it never waits for an answer.
  const { status } = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      YT_LINK: path.join(ROOT, 'YT2MP3 shortcut.lnk'),
      YT_TARGET: path.join(ROOT, 'Start on Windows.bat'),
      YT_ROOT: ROOT,
      YT_ICON: icon('icon.ico'),
    },
  });
  if (status !== 0) throw new Error('PowerShell could not save it');
}

/**
 * macOS: the app comes with the project and already has its icon. It only needs to
 * know where the project folder is, for when it is copied to the desktop.
 * YT2MP3.app/Contents/MacOS/launch reads this file.
 */
const mac = () => writeFile(path.join(ROOT, 'YT2MP3.app', 'Contents', 'Resources', 'folder.txt'), ROOT);

/**
 * Linux: the contents of a ".desktop" file, the standard way to describe a
 * launcher. See https://specifications.freedesktop.org/desktop-entry-spec/
 *
 * It is separate from linux() and exported so that the escaping can be tested
 * without writing files.
 *
 * @param {string} root The project folder.
 * @returns {string}
 */
export function desktopEntry(root) {
  // The Exec line is decoded twice when it is used: first as a text value, then as
  // a command. So special characters have to be escaped twice, in the opposite
  // order:
  //
  // 1. put a backslash before " ` $ and \, which are special inside quotes;
  // 2. double every backslash, because the text value treats them as special as
  //    well;
  // 3. double every %, which otherwise introduces a code such as %f.
  //
  // path.posix always uses forward slashes, so the test gives the same result on Windows.
  const start = path.posix.join(root, 'start-linux.sh')
    .replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%');
  // The icon isn't a command, so only the second rule applies.
  const image = path.posix.join(root, 'assets', 'icon.png').replace(/\\/g, '\\\\');
  // Terminal=true shows a window with messages; closing that window stops the app.
  return `[Desktop Entry]
Type=Application
Name=YT2MP3
Comment=YouTube to MP3
Exec=bash "${start}"
Icon=${image}
Terminal=true
Categories=AudioVideo;
`;
}

/**
 * Writes the file and marks it as executable, which desktops require before they
 * trust it.
 */
async function linux() {
  const file = path.join(ROOT, 'YT2MP3.desktop');
  await writeFile(file, desktopEntry(ROOT));
  await chmod(file, 0o755);
}

/**
 * Makes the shortcut for this system, unless that has already been done for this
 * folder.
 *
 * It remembers the folder in a small file. If the project is moved, or copied to
 * another computer, the path no longer matches and the shortcut is made again.
 *
 * It never throws. A shortcut is a convenience, so a problem with it is mentioned
 * but doesn't keep the app from starting.
 */
export async function makeShortcut() {
  if (PACKAGED && process.platform === 'darwin') return;
  const record = path.join(STATE_DIR, 'shortcut-made-for.txt');
  try {
    if (await readFile(record, 'utf8').catch(() => '') === ROOT) return;
    // Pick the function for this system from a small table; anything unknown is
    // treated as Linux. The "()" at the end calls it.
    await ({ win32: windows, darwin: mac }[process.platform] ?? linux)();
    await writeFile(record, ROOT);
  } catch (err) {
    console.log(`(The desktop shortcut couldn't be made: ${err.message})`);
  }
}
