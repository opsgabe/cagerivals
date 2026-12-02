// Tests for who is on this device (src/services/fake/presence.js) as the friends list sees it: tabs find each other, a
// tab that goes quiet is gone after STALE_AFTER_MS, Away, In lobby and In match are words of what the tab is doing, a
// request to another tab is answered or times out, and a junk message changes nothing. Time only moves when a test
// calls env.advance().

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { REQUEST_TIMEOUT_MS, STALE_AFTER_MS } from '../../src/services/config.js';
import { createPresence } from '../../src/services/fake/presence.js';
import { ok } from '../../src/services/contract.js';
import { createEnv, RED, BLUE } from './fake-env.mjs';

// A tab that knows a few people through the real fake service, so the tests read presence through `social.friends`.
async function named(env, tab, name) {
  const result = await tab.service.identity.setDisplayName(name);
  assert.equal(result.ok, true);
  await env.flush();
}

// Two tabs that are friends, found through the service's own calls.
async function friends(env, a, b) {
  const sent = await a.service.social.add(b.service.identity.get().displayName);
  assert.equal(sent.ok, true, JSON.stringify(sent));
  await env.flush();
  const asked = b.service.social.current().incoming[0];
  assert.equal((await b.service.social.accept(asked.id)).ok, true);
  await env.flush();
}

const word = (tab, id) => tab.service.social.current().friends.find((f) => f.id === id)?.presence;

test('a second tab is found at once, and a tab that closes is gone at once', async () => {
  const env = createEnv();
  const a = env.tab('a');
  const b = env.tab('b');
  await named(env, a, 'Kai Storm');
  await named(env, b, 'Mara Vale');
  await friends(env, a, b);
  assert.equal(word(a, 'mara vale'), 'online');
  b.service.dispose();
  await env.flush();
  assert.equal(word(a, 'mara vale'), 'offline');
  env.disposeAll();
});

test('a tab that goes quiet is offline after STALE_AFTER_MS and online again when it speaks', async () => {
  const env = createEnv();
  const a = env.tab('a');
  const b = env.tab('b');
  await named(env, a, 'Kai Storm');
  await named(env, b, 'Mara Vale');
  await friends(env, a, b);
  b.freeze();
  await env.advance(STALE_AFTER_MS - 500, 250);
  assert.equal(word(a, 'mara vale'), 'online', 'still within the grace');
  await env.advance(1500, 250);
  assert.equal(word(a, 'mara vale'), 'offline');
  assert.ok(a.service.social.current().friends[0].lastSeenAt > 0, 'last seen is remembered once she is gone');
  b.thaw();
  await env.advance(1500, 250);
  assert.equal(word(a, 'mara vale'), 'online');
  assert.equal(a.service.social.current().friends[0].lastSeenAt, null);
  env.disposeAll();
});

test('a page in the background says Away, a room says In lobby and a match says In match', async () => {
  const env = createEnv();
  const a = env.tab('a');
  let hidden = false;
  const b = env.tab('b', { hidden: () => hidden });
  await named(env, a, 'Kai Storm');
  await named(env, b, 'Mara Vale');
  await friends(env, a, b);
  hidden = true;
  await env.advance(1200, 200);
  assert.equal(word(a, 'mara vale'), 'away');
  hidden = false;
  await env.advance(1200, 200);
  assert.equal(word(a, 'mara vale'), 'online');
  // Mara makes a room: In lobby, and her open seat is joinable by her friend.
  const room = await b.service.rooms.create();
  await env.advance(1200, 200);
  assert.equal(word(a, 'mara vale'), 'lobby');
  assert.deepEqual(a.service.social.current().friends[0].joinable, { kind: 'room', code: room.value.code });
  // The guest takes the seat, both ready, the match starts: In match, and no seat to join.
  assert.equal((await a.service.rooms.join(room.value.code)).ok, true);
  await a.service.rooms.setFighter(RED);
  await b.service.rooms.setFighter(BLUE);
  await a.service.rooms.setReady(true);
  await b.service.rooms.setReady(true);
  await env.flush();
  assert.equal((await b.service.rooms.start()).ok, true);
  await env.advance(1200, 200);
  assert.equal(word(a, 'mara vale'), 'match');
  assert.equal(a.service.social.current().friends[0].joinable, null);
  env.disposeAll();
});

test('a request to a tab is answered, or is TIMEOUT when that tab is silent', async () => {
  const env = createEnv();
  const a = env.tab('a');
  const b = env.tab('b');
  await named(env, a, 'Kai Storm');
  await named(env, b, 'Mara Vale');
  // The service's own request: asking a friend that has frozen waits the whole time and says TIMEOUT in plain words.
  await friends(env, a, b);
  b.freeze();
  let result = null;
  a.service.party.invite('mara vale').then((r) => { result = r; });
  await env.advance(REQUEST_TIMEOUT_MS + 500, 250);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'TIMEOUT');
  assert.match(result.error.message, /did not answer/);
  // Asked again once she has been silent long enough to be offline, the answer is immediate and says why.
  const again = await a.service.party.invite('mara vale');
  assert.equal(again.error.code, 'FRIEND_OFFLINE');
  env.disposeAll();
});

// A presence object on its own, over a one-line hub, to check the shape rules and the request pair directly.
function lone() {
  const clock = { t: 1000 };
  const timers = [];
  let onmessage = null;
  const sent = [];
  const channel = {
    postMessage: (m) => sent.push(structuredClone(m)), close() {}, set onmessage(fn) { onmessage = fn; }, get onmessage() { return onmessage; },
  };
  const presence = createPresence({
    channelFactory: () => channel,
    now: () => clock.t,
    random: Math.random,
    setTimer: (fn, ms) => { timers.push({ fn, at: clock.t + ms }); return timers.length; },
    clearTimer() {},
    self: () => ({ tabId: 'tab-me', personId: 'kai storm', displayName: 'Kai Storm' }),
    state: () => ({ presence: 'online', party: null, room: null }),
  });
  return {
    presence, sent, hear: (data) => onmessage({ data }), clock,
  };
}

test('a message that is not a well formed "here" changes nothing, and text is kept as short plain strings', () => {
  const { presence, hear } = lone();
  hear(null);
  hear('hello');
  hear({ type: 'here' });
  hear({ type: 'here', tabId: 't1' });
  hear({ type: 'here', tabId: 't1', personId: 42 });
  assert.equal(presence.peers().length, 0);
  hear({
    type: 'here', tabId: 't2', personId: 'mara vale', displayName: 'M'.repeat(500), presence: 'rich', party: { id: 'x'.repeat(500), open: 'yes' }, room: { code: 'ABC234', open: true },
  });
  const [entry] = presence.peers();
  assert.equal(entry.presence, 'online', 'an unknown word is Online, not shown as itself');
  assert.equal(entry.displayName.length, 32);
  assert.equal(entry.party.id.length, 64);
  assert.equal(entry.party.open, false, 'only true opens a party');
  assert.deepEqual(entry.room, { code: 'ABC234', open: true });
  presence.dispose();
});

test('a message for another tab is not ours, and a request for an op nobody handles says so', async () => {
  const { presence, sent, hear } = lone();
  const heard = [];
  presence.handle('ping', (args) => { heard.push(args); return ok({ pong: true }); });
  hear({ type: 'rpc', requestId: 'r1', toTab: 'someone-else', from: 'tab-x', op: 'ping', args: {}, toTabs: ['someone-else'] });
  assert.equal(heard.length, 0);
  hear({ type: 'rpc', requestId: 'r2', toTab: 'tab-me', from: 'tab-x', op: 'ping', args: { n: 1 }, toTabs: ['tab-me'] });
  hear({ type: 'rpc', requestId: 'r3', toTab: 'tab-me', from: 'tab-x', op: 'nothing', args: {}, toTabs: ['tab-me'] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(heard, [{ n: 1 }]);
  const replies = sent.filter((m) => m.type === 'rpc-reply');
  const byId = Object.fromEntries(replies.map((m) => [m.requestId, m.result]));
  assert.equal(byId.r2.ok, true);
  assert.equal(byId.r3.ok, false);
  assert.equal(byId.r3.error.code, 'UNSUPPORTED');
  assert.equal(byId.r1, undefined);
  presence.dispose();
});

test('dispose says goodbye and answers a request that was waiting', async () => {
  const { presence, sent } = lone();
  const waiting = presence.request('tab-x', 'ping');
  presence.dispose();
  assert.equal((await waiting).ok, false);
  assert.ok(sent.some((m) => m.type === 'bye'));
});
