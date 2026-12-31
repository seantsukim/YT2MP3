// presence.test.js: does the app stop when it should, and only then?
//
// The logic is all about timing, so these tests use very short times: 40 ms for
// "closed" and 400 ms for "asleep", instead of 4 and 60 seconds. The pauses
// between the steps are well away from those limits, so that a slow computer
// doesn't cause false alarms.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Presence } from '../server/presence.js';

/**
 * A stand-in for the HTTP response of an open page. Presence only needs an object
 * that can report 'close' and that has these three methods, which do nothing here.
 */
const page = () => Object.assign(new EventEmitter(), { set() {}, write() {}, end() {} });

/**
 * A fresh Presence that counts how often it wanted to stop the app.
 */
function setup() {
  const state = { stops: 0 };
  state.presence = new Presence({ onEmpty: () => { state.stops++; }, closedMs: 40, asleepMs: 400 });
  return state;
}

// The goodbye and the end of the connection travel separately, so either can
// arrive first. Both orders have to work, and closing one of two pages must not
// stop the app.
test('stops soon after the last page closes, whichever signal comes first', async () => {
  for (const goodbyeFirst of [true, false]) {
    const s = setup();
    const [a, b] = [page(), page()];
    s.presence.add('a', a);
    s.presence.add('b', b);
    s.presence.leave('a');
    a.emit('close');
    await sleep(100);
    assert.equal(s.stops, 0, 'another page is still open');
    if (goodbyeFirst) { s.presence.leave('b'); b.emit('close'); } else { b.emit('close'); s.presence.leave('b'); }
    await sleep(100);
    assert.equal(s.stops, 1);
    s.presence.close();
  }
});

// A regression test for a real bug: closing the last tab often closes the whole
// browser, and then the goodbye never arrived and the app kept running for 10
// minutes.
test('stops soon even when the goodbye is lost', async () => {
  const s = setup();
  const a = page();
  s.presence.add('a', a);
  a.emit('close');
  await sleep(100);
  assert.equal(s.stops, 1);
  s.presence.close();
});

// Reloading is "closed" followed quickly by "opened". A tab that was in the
// background when its connection ended may only be asleep, so it gets the long
// wait.
test('survives a reload, and waits longer for a background tab', async () => {
  const s = setup();
  const [a, b] = [page(), page()];
  s.presence.add('a', a);
  a.emit('close');
  s.presence.add('b', b);
  await sleep(100);
  assert.equal(s.stops, 0, 'reloaded');
  s.presence.setHidden('b', true);
  b.emit('close');
  await sleep(100);
  assert.equal(s.stops, 0, 'maybe asleep');
  await sleep(450);
  assert.equal(s.stops, 1);
  s.presence.close();
});
