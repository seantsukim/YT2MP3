import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desktopEntry } from '../scripts/shortcuts.js';

test('Linux shortcut escapes awkward folder names', () => {
  const line = (root) => desktopEntry(root).match(/^Exec=(.*)$/m)[1];
  assert.equal(line('/home/me/My Apps'), 'bash "/home/me/My Apps/start-linux.sh"');
  assert.equal(line('/a$b 100%'), 'bash "/a\\\\$b 100%%/start-linux.sh"');
});
