// Tests for online play: the snapshot buffer the guest draws from and the signalling relay.
// Run from the repo root: node --test tools/tests/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { INTERP_DELAY, createSnapBuffer } from '../../src/gameplay/net-buffer.js';

const require = createRequire(import.meta.url);
const { memoryStore } = require('../../api/_store.js');
const { handle } = require('../../api/signal.js');

const snap = (ts, id = ts) => ({ ts, id });

test('buffer: nothing to draw before the first snapshot', () => {
  assert.equal(createSnapBuffer().sample(1), null);
});

test('buffer: draws between two snapshots, a little in the past', () => {
  const b = createSnapBuffer({ delay: 0.1 });
  b.push(snap(10), 100); b.push(snap(10.05), 100.05); b.push(snap(10.1), 100.1);
  // local 100.175 minus offset 90 minus delay 0.1 = host time 10.075: halfway between the 2nd and 3rd
  const s = b.sample(100.175);
  assert.equal(s.a.ts, 10.05); assert.equal(s.b.ts, 10.1); assert.ok(Math.abs(s.k - 0.5) < 1e-6);
});

test('buffer: holds the newest pose instead of guessing ahead, and the oldest before it starts', () => {
  const b = createSnapBuffer({ delay: 0.1 });
  b.push(snap(10), 100); b.push(snap(10.05), 100.05);
  assert.equal(b.sample(105).a.ts, 10.05);
  assert.equal(b.sample(105).k, 0);
  assert.equal(b.sample(99).a.ts, 10);
});

test('buffer: late and duplicate snapshots are ignored, and only the newest few are kept', () => {
  const b = createSnapBuffer({ max: 3 });
  for (let i = 0; i < 6; i++) b.push(snap(i), i);
  b.push(snap(2), 7); b.push(snap(5), 7);
  assert.equal(b.size, 3);
  assert.equal(b.latest().ts, 5);
});

test('buffer: the default delay is the shared constant', () => {
  assert.equal(INTERP_DELAY, 0.1);
});

async function call(handler, method, body) {
  let out = null, status = null;
  const res = { setHeader() {}, set statusCode(v) { status = v; }, end(s) { out = JSON.parse(s); } };
  await handler({ method, body }, res);
  return { status, body: out };
}

test('relay: a message goes to the other side once', async () => {
  const h = handle(memoryStore());
  const a = await call(h, 'POST', { room: 'ABC346', role: 'host', send: [{ t: 'offer', d: 1 }] });
  assert.deepEqual(a.body, { ok: true, msgs: [] }); // your own messages never come back
  const b = await call(h, 'POST', { room: 'ABC346', role: 'guest', send: [] });
  assert.deepEqual(b.body.msgs, [{ t: 'offer', d: 1 }]);
  const c = await call(h, 'POST', { room: 'ABC346', role: 'guest', send: [] });
  assert.deepEqual(c.body.msgs, []);
});

test('relay: rooms are separate and order is kept', async () => {
  const h = handle(memoryStore());
  await call(h, 'POST', { room: 'ABC346', role: 'guest', send: [{ n: 1 }, { n: 2 }] });
  await call(h, 'POST', { room: 'XYW346', role: 'guest', send: [{ n: 9 }] });
  assert.deepEqual((await call(h, 'POST', { room: 'ABC346', role: 'host' })).body.msgs, [{ n: 1 }, { n: 2 }]);
  assert.deepEqual((await call(h, 'POST', { room: 'XYW346', role: 'host' })).body.msgs, [{ n: 9 }]);
});

test('relay: bad rooms, roles, methods and oversized messages are refused', async () => {
  const h = handle(memoryStore());
  assert.equal((await call(h, 'GET')).status, 405);
  assert.equal((await call(h, 'POST', { room: 'abc346', role: 'host' })).status, 400);
  assert.equal((await call(h, 'POST', { room: 'ABC0O1', role: 'host' })).status, 400); // no look-alike characters
  assert.equal((await call(h, 'POST', { room: 'ABC346', role: 'spectator' })).status, 400);
  assert.equal((await call(h, 'POST', { room: 'ABC346', role: 'host', send: [{ x: 'a'.repeat(9000) }] })).status, 400);
  assert.equal((await call(h, 'POST', { room: 'ABC346', role: 'host', send: Array(41).fill({}) })).status, 400);
});

test('relay: messages expire', async () => {
  let t = 0;
  const h = handle(memoryStore(() => t));
  await call(h, 'POST', { room: 'ABC346', role: 'host', send: [{ a: 1 }] });
  t = 11 * 60 * 1000;
  assert.deepEqual((await call(h, 'POST', { room: 'ABC346', role: 'guest' })).body.msgs, []);
});
