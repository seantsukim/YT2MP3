// Makes the shortcut that can be moved to the desktop. Shortcuts hold full
// paths, so they are made on the computer itself, and again if the folder moves.
import { spawnSync } from 'node:child_process';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, RUNTIME_DIR } from '../server/binaries.js';

const icon = (name) => path.join(ROOT, 'assets', name);

function windows() {
  // Paths travel as environment variables, so no character in them needs escaping.
  const script = `
    $ErrorActionPreference = 'Stop'
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:YT_LINK)
    $s.TargetPath = $env:YT_TARGET
    $s.WorkingDirectory = $env:YT_ROOT
    $s.IconLocation = $env:YT_ICON + ',0'
    $s.Description = 'YouTube to MP3'
    $s.Save()`;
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

// The Mac app ships with the project. It only needs to know where the folder is.
const mac = () => writeFile(path.join(ROOT, 'YT2MP3.app', 'Contents', 'Resources', 'folder.txt'), ROOT);

/** The text of a Linux desktop entry for the app in `root`. */
export function desktopEntry(root) {
  // A quoted argument is unescaped twice: as a string, then as a command line.
  const start = path.join(root, 'start-linux.sh')
    .replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%');
  const image = path.join(root, 'assets', 'icon.png').replace(/\\/g, '\\\\');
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

async function linux() {
  const file = path.join(ROOT, 'YT2MP3.desktop');
  await writeFile(file, desktopEntry(ROOT));
  await chmod(file, 0o755);
}

/** Never throws: a missing shortcut shouldn't stop the app. */
export async function makeShortcut() {
  const record = path.join(RUNTIME_DIR, 'shortcut-made-for.txt');
  try {
    if (await readFile(record, 'utf8').catch(() => '') === ROOT) return;
    await ({ win32: windows, darwin: mac }[process.platform] ?? linux)();
    await writeFile(record, ROOT);
  } catch (err) {
    console.log(`(The desktop shortcut couldn't be made: ${err.message})`);
  }
}
