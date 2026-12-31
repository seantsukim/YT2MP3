// shortcuts.test.js: checks the escaping in the Linux shortcut.
//
// The rules for this are intricate (see desktopEntry in scripts/shortcuts.js), and
// a mistake would only show up for people with unusual folder names.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desktopEntry } from '../scripts/shortcuts.js';

test('Linux shortcut escapes awkward folder names', () => {
  // Only the Exec line is interesting here, without "Exec=".
  const line = (root) => desktopEntry(root).match(/^Exec=(.*)$/m)[1];
  assert.equal(line('/home/me/My Apps'), 'bash "/home/me/My Apps/start-linux.sh"');
  // In the file this reads: bash "/a\\$b 100%%/start-linux.sh". The backslashes
  // are doubled once more here because this is a JavaScript string.
  assert.equal(line('/a$b 100%'), 'bash "/a\\\\$b 100%%/start-linux.sh"');
});
