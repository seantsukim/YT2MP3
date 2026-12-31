import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Presence } from '../server/presence.js';

const page = () => Object.assign(new EventEmitter(), { set() {}, write() {}, end() {} });

function setup() {
  const state = { stops: 0 };
  state.presence = new Presence({ onEmpty: () => { state.stops++; }, closedMs: 40, asleepMs: 400 });
  return state;
}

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

test('stops soon even when the goodbye is lost', async () => {
  const s = setup();
  const a = page();
  s.presence.add('a', a);
  a.emit('close');
  await sleep(100);
  assert.equal(s.stops, 1);
  s.presence.close();
});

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
