// Tests for online play: the snapshot buffer the guest draws from and the signalling relay.
// Run from the repo root: node --test tools/tests/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { INTERP_DELAY, createSnapBuffer } from '../../src/gameplay/net-buffer.js';

const require = createRequire(import.meta.url);
const { memoryStore } = require('../../api/_store.js');
const { handle } = require('../../api/signal.js');
const { handle: handleMatch } = require('../../api/match.js');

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

test('quick play: two players are paired with opposite roles, a third waits', async () => {
  const h = handleMatch(memoryStore());
  assert.deepEqual((await call(h, 'POST', { id: 'player-one' })).body, { ok: true, paired: false });
  assert.deepEqual((await call(h, 'POST', { id: 'player-one' })).body, { ok: true, paired: false }); // asking again does not pair you with yourself
  const two = (await call(h, 'POST', { id: 'player-two' })).body;
  assert.equal(two.paired, true); assert.equal(two.role, 'guest'); assert.match(two.room, /^[A-HJKMNP-RT-Y346789]{6}$/);
  const one = (await call(h, 'POST', { id: 'player-one' })).body;
  assert.deepEqual({ ...one }, { ok: true, paired: true, room: two.room, role: 'host' });
  assert.equal((await call(h, 'POST', { id: 'player-three' })).body.paired, false);
});

test('quick play: someone who stopped asking is not paired, bad ids are refused', async () => {
  let t = 0;
  const h = handleMatch(memoryStore(() => t), () => t);
  await call(h, 'POST', { id: 'player-one' });
  t = 11000;
  assert.equal((await call(h, 'POST', { id: 'player-two' })).body.paired, false);
  assert.equal((await call(h, 'POST', { id: 'x' })).status, 400);
  assert.equal((await call(h, 'GET')).status, 405);
});

test('quick play client: asks until paired, gives up when nobody answers, stops when cancelled', async () => {
  const { createInternetMatch } = await import('../../src/shell/internet-match.js');
  const make = (answers) => createInternetMatch({ flow: {}, hud: {}, pauseMenu: {}, resultPanel: {}, getChoice: () => ({}), exit() {},
    fetchImpl: async () => ({ json: async () => answers.shift() ?? { ok: true, paired: false } }) });
  assert.deepEqual(await make([{ ok: true, paired: false }, { ok: true, paired: true, room: 'ABC346', role: 'host' }]).quick(5).found, { room: 'ABC346', role: 'host', quick: true });
  assert.equal(await make([{ ok: false }]).quick(5).found, null); // the relay refused
  assert.equal(await make([]).quick(0).found, null); // out of time after one ask
  const s = make([]).quick(5); s.cancel();
  assert.equal(await s.found, null);
});

test('transport: a snapshot is dropped while the channel has a backlog, events are not', async () => {
  const { createPeerTransport, SNAP_BACKLOG_BYTES } = await import('../../src/gameplay/net-transport.js');
  const sent = [], channels = {};
  class FakeRTC {
    createDataChannel(label) { return channels[label] = { label, readyState: 'open', bufferedAmount: 0, send: (m) => sent.push([label, m]) }; }
    createOffer() { return new Promise(() => {}); }
    close() {}
  }
  const t = createPeerTransport({ signalUrl: '/x', room: 'ABC346', role: 'host', RTC: FakeRTC, fetchImpl: () => new Promise(() => {}), timeoutMs: 100000 });
  assert.equal(t.send('snap', { n: 1 }), true);
  channels.snap.bufferedAmount = SNAP_BACKLOG_BYTES + 1;
  assert.equal(t.send('snap', { n: 2 }), false);
  assert.equal(t.send('evt', { t: 'k' }), true);
  channels.snap.bufferedAmount = 0;
  assert.equal(t.send('snap', { n: 3 }), true);
  assert.deepEqual(sent.map(([l]) => l), ['snap', 'evt', 'snap']);
  t.close();
});

test('room codes: the relay, the pairing and the page use the alphabet in src/services/config.js', async () => {
  const { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } = await import('../../src/services/config.js');
  assert.equal(require('../../api/match.js').ALPHABET, ROOM_CODE_ALPHABET);
  const h = handle(memoryStore());
  for (let i = 0; i < ROOM_CODE_ALPHABET.length; i += ROOM_CODE_LENGTH) {
    const room = ROOM_CODE_ALPHABET.slice(i, i + ROOM_CODE_LENGTH).padEnd(ROOM_CODE_LENGTH, 'A');
    assert.equal((await call(h, 'POST', { room, role: 'host' })).status, 200, `the relay takes ${room}`);
  }
});

test('quick play: a player whose ask crossed its pairing is taken out of the queue, so nobody else is paired with them', async () => {
  const store = memoryStore(), h = handleMatch(store);
  await call(h, 'POST', { id: 'player-one' });
  const two = (await call(h, 'POST', { id: 'player-two' })).body;
  // One's next ask ran in the moment between two taking the queue and leaving the news: it found neither and queued again.
  await store.push('mm:queue', [JSON.stringify({ id: 'player-one', at: Date.now() })], 20);
  assert.equal((await call(h, 'POST', { id: 'player-one' })).body.room, two.room);
  assert.equal((await call(h, 'POST', { id: 'player-three' })).body.paired, false, 'three is not paired with one, who has gone to fight two');
});

// A stand-in for RTCPeerConnection: data channels the test opens by hand, an offer that never comes, and the last one made.
class FakeRTC {
  constructor() { FakeRTC.last = this; this.channels = []; }
  createDataChannel(label) { const c = { label, readyState: 'open', send() {} }; this.channels.push(c); return c; }
  createOffer() { return new Promise(() => {}); }
  close() { this.closed = true; }
  set(state) { this.connectionState = state; this.onconnectionstatechange(); }
}
const flush = () => new Promise((r) => setImmediate(r));

test('transport: a link that fails before it opens gives up at once (failed); nobody coming in time is a timeout', async () => {
  const { createPeerTransport } = await import('../../src/gameplay/net-transport.js');
  const opts = { signalUrl: '/x', room: 'ABC346', role: 'host', RTC: FakeRTC, fetchImpl: () => new Promise(() => {}) };
  const failed = createPeerTransport({ ...opts, timeoutMs: 300000 });
  FakeRTC.last.set('failed');
  await assert.rejects(failed.ready, (e) => e.code === 'failed');
  assert.equal(FakeRTC.last.closed, true);
  await assert.rejects(createPeerTransport({ ...opts, timeoutMs: 5 }).ready, (e) => e.code === 'timeout');
});

test('transport: an open link that drops and comes back within the grace stays open; one that stays down closes after it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createPeerTransport } = await import('../../src/gameplay/net-transport.js');
  const net = createPeerTransport({ signalUrl: '/x', room: 'ABC346', role: 'host', RTC: FakeRTC, fetchImpl: () => new Promise(() => {}), graceMs: 20000 });
  const pc = FakeRTC.last;
  pc.channels.forEach((c) => c.onopen());
  await net.ready;
  let closes = 0;
  net.onClose(() => { closes += 1; });
  pc.set('disconnected'); t.mock.timers.tick(15000); pc.set('connected'); t.mock.timers.tick(30000);
  assert.equal(net.open, true, 'a blip that came back keeps the fight going');
  pc.set('disconnected'); t.mock.timers.tick(19999);
  assert.equal(closes, 0);
  t.mock.timers.tick(2);
  assert.equal(net.open, false); assert.equal(closes, 1, 'gone for the whole grace: the link closes and the fight ends');
});

test('internet match: a Quick Play host waits for the link as long as a guest, a code host five minutes, and a failed link says so', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createInternetMatch } = await import('../../src/shell/internet-match.js');
  const realFetch = globalThis.fetch, realRTC = globalThis.RTCPeerConnection;
  globalThis.fetch = () => Promise.reject(new Error('offline')); // no relay: the ICE list falls back and signalling retries
  globalThis.RTCPeerConnection = FakeRTC;
  try {
    const start = async (args) => {
      const exits = [];
      createInternetMatch({ flow: {}, hud: {}, pauseMenu: {}, resultPanel: {}, getChoice: () => ({}), exit: (to, why) => exits.push(why) }).play(args);
      await flush();
      return { exits, pc: FakeRTC.last };
    };
    const quickHost = await start({ room: 'ABC346', role: 'host', quick: true });
    const codeHost = await start({ room: 'ABC347', role: 'host' });
    const failing = await start({ room: 'ABC348', role: 'guest' });
    failing.pc.set('failed'); await flush();
    assert.match(failing.exits[0] ?? '', /networks could not connect/);
    t.mock.timers.tick(30001); await flush();
    assert.match(quickHost.exits[0] ?? '', /Quick Play/, 'the Quick Play host gives up with the guest, after 30 s');
    assert.deepEqual(codeHost.exits, [], 'a code host is still waiting for a friend to type the code');
    t.mock.timers.tick(270000); await flush();
    assert.match(codeHost.exits[0] ?? '', /Nobody joined with your code/);
  } finally {
    globalThis.fetch = realFetch; globalThis.RTCPeerConnection = realRTC;
  }
});
