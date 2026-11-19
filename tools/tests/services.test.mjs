// Tests for the local fake GameService (src/services/). Run from the repo root:
//   node --test tools/tests/
// They drive two or three "tabs" through fake-env.mjs, so time, storage and
// messages are all under the test's control.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ROOM_CODE_TTL_MINUTES, RECONNECT_GRACE_SECONDS, REQUEST_TIMEOUT_MS, RULE_OPTIONS, STALE_AFTER_MS,
} from '../../src/services/config.js';
import {
  applyRules, checkDisplayName, defaultRules, inviteLink, parseRoomCode,
} from '../../src/services/contract.js';
import {
  BLUE, RED, corruptStorage, createEnv, memoryStorage, throwingStorage,
} from './fake-env.mjs';

const GRACE_MS = RECONNECT_GRACE_SECONDS * 1000;
const room = (tab) => tab.service.rooms.current();
const member = (tab, corner) => room(tab).members.find((m) => m.corner === corner);

// A host in red and a guest in blue, both with a fighter picked.
async function pair(env, options = {}) {
  const host = env.tab('host', options.host);
  const guest = env.tab('guest', options.guest);
  const created = await host.service.rooms.create();
  assert.equal(created.ok, true);
  const joined = await guest.service.rooms.join(created.value.code);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.equal((await host.service.rooms.setFighter(RED)).ok, true);
  assert.equal((await guest.service.rooms.setFighter(BLUE)).ok, true);
  await env.flush();
  return { host, guest, code: created.value.code };
}

async function readyBoth(env, host, guest) {
  assert.equal((await host.service.rooms.setReady(true)).ok, true);
  assert.equal((await guest.service.rooms.setReady(true)).ok, true);
  await env.flush();
}

// Both ready, started, both loaded: the fight is on.
async function activeMatch(env, host, guest) {
  await readyBoth(env, host, guest);
  const started = await host.service.rooms.start();
  assert.equal(started.ok, true, JSON.stringify(started));
  await env.flush();
  const matchId = room(host).match.id;
  await host.service.rooms.reportLoaded(matchId);
  await guest.service.rooms.reportLoaded(matchId);
  await env.flush();
  assert.equal(room(host).match.status, 'active');
  return matchId;
}

const KO_RED = { winner: 'red', method: 'ko', round: 1, timeSeconds: 42 };

test('display names are checked and cleaned', () => {
  assert.equal(checkDisplayName('  Kai   Storm '), 'Kai Storm');
  assert.equal(checkDisplayName('ab'), null);
  assert.equal(checkDisplayName('x'.repeat(17)), null);
  assert.equal(checkDisplayName('Bad<name>'), null);
  assert.equal(checkDisplayName('Zoë_99-x'), 'Zoë_99-x');
  assert.equal(checkDisplayName(42), null);
});

test('setDisplayName applies, saves and rejects bad names', async () => {
  const env = createEnv();
  const a = env.tab('a');
  assert.match(a.service.identity.get().displayName, /^Fighter \d{4}$/);
  const bad = await a.service.identity.setDisplayName('no');
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'INVALID_NAME');
  const good = await a.service.identity.setDisplayName(' Kai ');
  assert.deepEqual(good, { ok: true, value: { displayName: 'Kai', persisted: true } });
  assert.equal(a.service.identity.get().displayName, 'Kai');
  // A new tab starts with the saved name as its default but its own id.
  const b = env.tab('b');
  assert.equal(b.service.identity.get().displayName, 'Kai');
  assert.notEqual(b.service.identity.get().id, a.service.identity.get().id);
  env.disposeAll();
});

test('parseRoomCode reads codes, links and rejects junk', () => {
  assert.equal(parseRoomCode('ABC346'), 'ABC346');
  assert.equal(parseRoomCode('abc346'), 'ABC346');
  assert.equal(parseRoomCode(' abc-346 '), 'ABC346');
  assert.equal(parseRoomCode('ABC 346'), 'ABC346');
  assert.equal(parseRoomCode('https://example.test/game/?room=abc346#x'), 'ABC346');
  assert.equal(parseRoomCode(inviteLink('ABC346', 'https://example.test/play?x=1')), 'ABC346');
  assert.equal(parseRoomCode('ABC34'), null);
  assert.equal(parseRoomCode('ABC0O1'), null);
  assert.equal(parseRoomCode('https://example.test/'), null);
  assert.equal(parseRoomCode('hello world!'), null);
  assert.equal(parseRoomCode(null), null);
});

test('create and join across two services with a real BroadcastChannel', async () => {
  const env = createEnv({ channels: 'real' });
  const host = env.tab('host');
  const guest = env.tab('guest');
  await host.service.identity.setDisplayName('Red Host');
  await guest.service.identity.setDisplayName('Blue Guest');
  const seen = [];
  host.service.rooms.subscribe((r) => seen.push(r));
  assert.equal(seen[0], null, 'subscribe calls back at once');

  const created = await host.service.rooms.create();
  assert.equal(created.ok, true);
  assert.equal(created.value.members[0].corner, 'red');

  const joined = await guest.service.rooms.join(created.value.code.toLowerCase());
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.equal(joined.value.members.length, 2);
  const mine = joined.value.members.find((m) => m.id === guest.service.identity.get().id);
  assert.equal(mine.corner, 'blue');

  // The guest's command goes to the host's tab and comes back to both.
  const picked = await guest.service.rooms.setFighter(BLUE);
  assert.equal(picked.ok, true, JSON.stringify(picked));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(member(host, 'blue').fighter, BLUE);
  assert.ok(seen.at(-1).revision >= 3, 'host screen heard every change');
  assert.equal(guest.service.rooms.current().revision, host.service.rooms.current().revision);

  // A host leaving the lobby hands the room to the guest.
  await host.service.rooms.leave();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(host.service.rooms.current(), null);
  assert.equal(room(guest).hostId, guest.service.identity.get().id);
  assert.equal(room(guest).members.length, 1);
  assert.equal(member(guest, 'blue').displayName, 'Blue Guest');
  env.disposeAll();
});

test('join fails with ROOM_NOT_FOUND, ROOM_FULL, VERSION_MISMATCH and BAD_CODE', async () => {
  const env = createEnv();
  const { code } = await pair(env);
  const third = env.tab('third');
  let r = await third.service.rooms.join('XXXXXX');
  assert.equal(r.error.code, 'ROOM_NOT_FOUND');
  r = await third.service.rooms.join('nope');
  assert.equal(r.error.code, 'BAD_CODE');
  r = await third.service.rooms.join(code);
  assert.equal(r.error.code, 'ROOM_FULL');
  assert.equal(third.service.rooms.current(), null);

  const oldHost = env.tab('old', { gameVersion: '0.0.9' });
  const old = await oldHost.service.rooms.create();
  r = await third.service.rooms.join(old.value.code);
  assert.equal(r.error.code, 'VERSION_MISMATCH');
  env.disposeAll();
});

test('join fails with ROOM_EXPIRED once the code is too old', async () => {
  const env = createEnv();
  const host = env.tab('host');
  const { value } = await host.service.rooms.create();
  await env.advance((ROOM_CODE_TTL_MINUTES + 1) * 60 * 1000, 1000);
  const guest = env.tab('guest');
  const r = await guest.service.rooms.join(value.code);
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'ROOM_EXPIRED');
  env.disposeAll();
});

test('join times out when the host tab never answers', async () => {
  const env = createEnv();
  const host = env.tab('host');
  const { value } = await host.service.rooms.create();
  host.freeze();
  const guest = env.tab('guest');
  const pending = guest.service.rooms.join(value.code);
  await env.flush();
  await env.advance(REQUEST_TIMEOUT_MS + 500, 500);
  const r = await pending;
  assert.equal(r.error.code, 'TIMEOUT');
  assert.equal(guest.service.rooms.current(), null);
  env.disposeAll();
});

test('a rule change after both are ready clears both ready flags everywhere', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await readyBoth(env, host, guest);
  assert.ok(room(guest).members.every((m) => m.ready));

  const notHost = await guest.service.rooms.updateRules({ walkouts: false });
  assert.equal(notHost.error.code, 'NOT_HOST');
  const bad = await host.service.rooms.updateRules({ walkouts: 'maybe' });
  assert.equal(bad.error.code, 'INVALID_RULES');

  const changed = await host.service.rooms.updateRules({ walkouts: false });
  assert.equal(changed.ok, true);
  await env.flush();
  for (const tab of [host, guest]) {
    assert.equal(room(tab).rules.walkouts, false);
    assert.ok(room(tab).members.every((m) => !m.ready), `${tab.name} sees nobody ready`);
  }

  // The same value again is no change and keeps ready flags.
  await readyBoth(env, host, guest);
  const before = room(host).revision;
  await host.service.rooms.updateRules({ walkouts: false });
  assert.equal(room(host).revision, before);
  assert.ok(room(host).members.every((m) => m.ready));
  env.disposeAll();
});

test('fighters are checked against the roster and the weight rule', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  const unknown = await guest.service.rooms.setFighter({ ...BLUE, model: 'Not_A_Model' });
  assert.equal(unknown.error.code, 'INVALID_FIGHTER');
  assert.match(unknown.error.message, /model/);

  // Under the same-weight rule a different weight can be picked (so either
  // player can still move), but not readied, and the match cannot start.
  await host.service.rooms.updateRules({ weightClass: 'matched' });
  const heavier = await guest.service.rooms.setFighter({ ...BLUE, weight: 'Heavyweight' });
  assert.equal(heavier.ok, true);
  const notReady = await guest.service.rooms.setReady(true);
  assert.equal(notReady.error.code, 'INVALID_FIGHTER');
  assert.match(notReady.error.message, /same weight class/);
  await host.service.rooms.setFighter({ ...RED, weight: 'Heavyweight' });

  await readyBoth(env, host, guest);
  await guest.service.rooms.setFighter({ ...BLUE, shorts: '#1a1a1a' });
  await env.flush();
  assert.ok(room(host).members.every((m) => !m.ready), 'a fighter change clears every ready flag');
  env.disposeAll();
});

test('start needs an opponent and both players ready', async () => {
  const env = createEnv();
  const host = env.tab('host');
  await host.service.rooms.create();
  await host.service.rooms.setFighter(RED);
  let r = await host.service.rooms.start();
  assert.equal(r.error.code, 'NEED_OPPONENT');

  const guest = env.tab('guest');
  await guest.service.rooms.join(room(host).code);
  const noFighter = await guest.service.rooms.setReady(true);
  assert.equal(noFighter.error.code, 'INVALID_FIGHTER');
  await guest.service.rooms.setFighter(BLUE);
  await host.service.rooms.setReady(true);
  r = await host.service.rooms.start();
  assert.equal(r.error.code, 'NOT_READY');
  await guest.service.rooms.setReady(true);
  await env.flush();
  r = await guest.service.rooms.start();
  assert.equal(r.error.code, 'NOT_HOST');
  r = await host.service.rooms.start();
  assert.equal(r.ok, true);
  const { match } = r.value;
  assert.equal(match.status, 'loading');
  assert.deepEqual(match.loadout, [RED, BLUE]);
  assert.equal(r.value.status, 'match');
  assert.ok(r.value.members.every((m) => !m.ready && !m.loaded));
  env.disposeAll();
});

test('the match turns active only after both report loaded', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await readyBoth(env, host, guest);
  await host.service.rooms.start();
  await env.flush();
  const matchId = room(guest).match.id;
  await host.service.rooms.reportLoaded(matchId);
  await env.flush();
  assert.equal(room(guest).match.status, 'loading');
  // Repeated clicks share one request and change nothing extra.
  const [a, b] = await Promise.all([
    guest.service.rooms.reportLoaded(matchId), guest.service.rooms.reportLoaded(matchId),
  ]);
  assert.equal(a.ok && b.ok, true);
  await env.flush();
  for (const tab of [host, guest]) {
    assert.equal(room(tab).match.status, 'active');
    assert.equal(room(tab).match.startAt, env.clock.t + 1500);
  }
  const stale = await guest.service.rooms.reportLoaded('m-old');
  assert.equal(stale.error.code, 'STALE');
  env.disposeAll();
});

test('rounds are a room rule: 3 by default, 1 or 5 by the host, frozen into the match', async () => {
  assert.deepEqual(RULE_OPTIONS.rounds, [3, 1, 5]);
  assert.equal(defaultRules().rounds, 3);
  assert.equal(applyRules(defaultRules(), { rounds: 5 }).rounds, 5);
  for (const bad of [2, '3', 0, null]) assert.equal(applyRules(defaultRules(), { rounds: bad }), null, `rounds ${bad}`);

  const env = createEnv();
  const { host, guest } = await pair(env);
  assert.equal(room(guest).rules.rounds, 3);
  await readyBoth(env, host, guest);
  assert.equal((await guest.service.rooms.updateRules({ rounds: 1 })).error.code, 'NOT_HOST');
  assert.equal((await host.service.rooms.updateRules({ rounds: 4 })).error.code, 'INVALID_RULES');
  assert.equal((await host.service.rooms.updateRules({ rounds: 5 })).ok, true);
  await env.flush();
  for (const tab of [host, guest]) {
    assert.equal(room(tab).rules.rounds, 5);
    assert.ok(room(tab).members.every((m) => !m.ready), `${tab.name} sees ready cleared`);
  }
  const matchId = await activeMatch(env, host, guest);
  assert.equal(room(guest).match.rules.rounds, 5);
  // The lobby rules can no longer change the match that is on.
  assert.equal(room(guest).match.id, matchId);
  env.disposeAll();
});

test('a decision keeps the judges cards by corner, and bad cards are dropped', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  const matchId = await activeMatch(env, host, guest);
  const decision = { winner: 'blue', kind: 'split', cards: [[29, 28], [28, 29], [27, 30]] };
  const sent = await host.service.rooms.reportResult(matchId, { winner: 'blue', method: 'decision', round: 3, timeSeconds: 180, decision });
  assert.equal(sent.ok, true);
  await env.flush();
  assert.deepEqual(room(guest).match.result.decision, decision);

  const env2 = createEnv();
  const two = await pair(env2);
  const id2 = await activeMatch(env2, two.host, two.guest);
  await two.host.service.rooms.reportResult(id2, {
    winner: null, method: 'decision', round: 3, timeSeconds: 180, decision: { winner: null, kind: 'draw', cards: [[29, 28]] },
  });
  await env2.flush();
  assert.equal(room(two.guest).match.result.winner, null);
  assert.equal(room(two.guest).match.result.decision, undefined, 'two cards short is not a decision');
  env.disposeAll();
  env2.disposeAll();
});

test('reportResult is host only, accepted once and STALE for old matches', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  const matchId = await activeMatch(env, host, guest);

  const fromGuest = await guest.service.rooms.reportResult(matchId, { winner: 'blue', method: 'ko', round: 1, timeSeconds: 10 });
  assert.equal(fromGuest.error.code, 'NOT_HOST');

  const first = await host.service.rooms.reportResult(matchId, KO_RED);
  assert.equal(first.ok, true);
  const again = await host.service.rooms.reportResult(matchId, { ...KO_RED, method: 'tko' });
  assert.equal(again.ok, true);
  assert.equal(again.value.match.result.method, 'ko', 'the stored outcome wins');
  await env.flush();
  assert.equal(room(guest).match.status, 'completed');
  assert.equal(room(guest).match.result.winner, 'red');

  const hostHistory = (await host.service.history.list()).value;
  const guestHistory = (await guest.service.history.list()).value;
  assert.equal(hostHistory.length, 1);
  assert.equal(guestHistory.length, 1);
  assert.equal(hostHistory[0].myCorner, 'red');
  assert.equal(guestHistory[0].myCorner, 'blue');
  assert.equal(guestHistory[0].opponentName, member(host, 'red').displayName);

  // Rematch, then a late report for the first match is stale.
  await host.service.rooms.requestRematch(matchId);
  await guest.service.rooms.requestRematch(matchId);
  await env.flush();
  const late = await host.service.rooms.reportResult(matchId, KO_RED);
  assert.equal(late.error.code, 'STALE');
  assert.equal((await host.service.history.list()).value.length, 1);
  env.disposeAll();
});

test('a rematch needs both votes and keeps loadout and rules', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  const matchId = await activeMatch(env, host, guest);
  await host.service.rooms.reportResult(matchId, KO_RED);
  await env.flush();

  const one = await guest.service.rooms.requestRematch(matchId);
  assert.equal(one.ok, true);
  await guest.service.rooms.requestRematch(matchId);
  await env.flush();
  assert.deepEqual(room(host).rematchVotes, [guest.service.identity.get().id]);
  assert.equal(room(host).match.id, matchId);

  await host.service.rooms.requestRematch(matchId);
  await env.flush();
  const next = room(guest).match;
  assert.notEqual(next.id, matchId);
  assert.equal(next.status, 'loading');
  assert.deepEqual(next.loadout, [RED, BLUE]);
  assert.deepEqual(room(guest).rematchVotes, []);
  env.disposeAll();
});

test('backToLobby keeps fighters, clears ready and cancels rematch votes', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  const matchId = await activeMatch(env, host, guest);
  const early = await guest.service.rooms.backToLobby();
  assert.equal(early.error.code, 'WRONG_STATE');
  await host.service.rooms.reportResult(matchId, KO_RED);
  await guest.service.rooms.requestRematch(matchId);
  const back = await guest.service.rooms.backToLobby();
  assert.equal(back.ok, true);
  await env.flush();
  assert.equal(room(host).status, 'lobby');
  assert.deepEqual(room(host).rematchVotes, []);
  assert.deepEqual(member(host, 'blue').fighter, BLUE);
  assert.ok(room(host).members.every((m) => !m.ready));
  env.disposeAll();
});

test('host leaving the lobby promotes the guest, who keeps blue', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await host.service.identity.setDisplayName('Kai');
  await env.flush();
  const heard = [];
  guest.service.rooms.subscribe((r) => heard.push(r));
  const r = await host.service.rooms.leave();
  assert.equal(r.ok, true);
  await env.flush();
  assert.equal(host.service.rooms.current(), null);
  const view = room(guest);
  assert.equal(view.hostId, guest.service.identity.get().id);
  assert.equal(view.members.length, 1);
  assert.equal(view.members[0].corner, 'blue');
  assert.match(view.notice, /^Kai left\. .* is now the host\.$/);

  // The promoted guest now holds the room: a new player joins in red.
  const third = env.tab('third');
  const joined = await third.service.rooms.join(view.code);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.equal(joined.value.members.find((m) => m.id === third.service.identity.get().id).corner, 'red');
  env.disposeAll();
});

test('leaving an active match forfeits it', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await activeMatch(env, host, guest);
  await guest.service.rooms.leave();
  await env.flush();
  assert.equal(guest.service.rooms.current(), null);
  const { match } = room(host);
  assert.equal(match.status, 'completed');
  assert.deepEqual([match.result.winner, match.result.method], ['red', 'forfeit']);
  assert.equal((await guest.service.history.list()).value[0].result.method, 'forfeit');
  env.disposeAll();
});

test('a silent guest is reconnecting, and back within grace nothing is lost', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await readyBoth(env, host, guest);
  guest.freeze();
  await env.advance(STALE_AFTER_MS + 1500);
  const away = member(host, 'blue');
  assert.equal(away.connection, 'reconnecting');
  assert.ok(away.graceEndsAt > env.clock.t && away.graceEndsAt <= env.clock.t + GRACE_MS);
  const start = await host.service.rooms.start();
  assert.equal(start.error.code, 'WRONG_STATE');

  guest.thaw();
  await env.advance(1500);
  assert.equal(member(host, 'blue').connection, 'connected');
  assert.equal(member(host, 'blue').graceEndsAt, null);
  assert.equal(member(host, 'blue').ready, true, 'nothing lost');
  assert.equal(member(guest, 'red').connection, 'connected');
  env.disposeAll();
});

test('a guest silent past grace in an active match loses by forfeit', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  const matchId = await activeMatch(env, host, guest);
  guest.freeze();
  await env.advance(STALE_AFTER_MS + GRACE_MS + 2000, 250);
  const { match } = room(host);
  assert.equal(match.id, matchId);
  assert.equal(match.status, 'completed');
  assert.deepEqual([match.result.winner, match.result.method], ['red', 'forfeit']);
  assert.equal(member(host, 'blue').connection, 'disconnected');
  const history = (await guest.service.history.list()).value;
  assert.equal(history.length, 1);
  assert.equal(history[0].result.winner, 'red');
  const rematch = await host.service.rooms.requestRematch(matchId);
  assert.equal(rematch.error.code, 'OPPONENT_LEFT');
  env.disposeAll();
});

test('a silent guest past grace while loading cancels the match', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await readyBoth(env, host, guest);
  await host.service.rooms.start();
  guest.freeze();
  await env.advance(STALE_AFTER_MS + GRACE_MS + 2000, 250);
  assert.equal(room(host).status, 'lobby');
  assert.equal(room(host).match.status, 'cancelled');
  assert.equal(room(host).members.length, 1);
  env.disposeAll();
});

test('when the host tab goes silent the guest waits, then takes the room over', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  host.freeze();
  await env.advance(STALE_AFTER_MS + 1500);
  const hostView = member(guest, 'red');
  assert.equal(hostView.connection, 'reconnecting');
  assert.ok(hostView.graceEndsAt > env.clock.t);
  const timedOut = guest.service.rooms.setReady(true);
  await env.advance(REQUEST_TIMEOUT_MS + 100, 250);
  assert.equal((await timedOut).error.code, 'TIMEOUT');

  await env.advance(GRACE_MS, 250);
  const view = room(guest);
  assert.equal(view.hostId, guest.service.identity.get().id);
  assert.equal(view.members.length, 1);
  assert.equal(view.members[0].corner, 'blue');
  assert.match(view.notice, /did not come back/);
  // The new host's tab answers its own commands now.
  assert.equal((await guest.service.rooms.addPracticeGuest()).ok, true);
  env.disposeAll();
});

test('a host back within grace keeps the room', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  host.freeze();
  await env.advance(STALE_AFTER_MS + 1500);
  assert.equal(member(guest, 'red').connection, 'reconnecting');
  host.thaw();
  await env.advance(1500);
  assert.equal(member(guest, 'red').connection, 'connected');
  assert.equal(room(guest).hostId, host.service.identity.get().id);
  env.disposeAll();
});

test('the practice partner readies after the host and plays along', async () => {
  const env = createEnv();
  const host = env.tab('host');
  await host.service.rooms.create();
  await host.service.rooms.setFighter(RED);
  const added = await host.service.rooms.addPracticeGuest();
  assert.equal(added.ok, true);
  const partner = member(host, 'blue');
  assert.equal(partner.isPractice, true);
  assert.equal(partner.displayName, 'Practice Partner');
  assert.deepEqual(partner.fighter, { model: BLUE.model, height: BLUE.height, weight: BLUE.weight, skin: BLUE.skin, shorts: BLUE.shorts, gloves: BLUE.gloves });
  assert.equal((await host.service.rooms.addPracticeGuest()).error.code, 'ROOM_FULL');

  await host.service.rooms.setReady(true);
  assert.equal(member(host, 'blue').ready, false);
  await env.advance(1000);
  assert.equal(member(host, 'blue').ready, true);

  // A rule change clears both; the partner follows the host again.
  await host.service.rooms.updateRules({ weightClass: 'matched' });
  await host.service.rooms.setFighter({ ...RED, weight: 'Heavyweight' });
  assert.equal(member(host, 'blue').fighter.weight, 'Heavyweight', 'partner matches the weight class');
  await host.service.rooms.setReady(true);
  await env.advance(1000);
  const started = await host.service.rooms.start();
  assert.equal(started.ok, true, JSON.stringify(started));
  const matchId = started.value.match.id;
  await host.service.rooms.reportLoaded(matchId);
  assert.equal(room(host).match.status, 'active');

  // No heartbeats from the partner, and it is never marked reconnecting.
  await env.advance(STALE_AFTER_MS + GRACE_MS + 1000, 500);
  assert.equal(member(host, 'blue').connection, 'connected');
  await host.service.rooms.reportResult(matchId, KO_RED);
  await host.service.rooms.requestRematch(matchId);
  assert.notEqual(room(host).match.id, matchId, 'partner voted along');
  assert.equal((await host.service.history.list()).value.length, 1);
  env.disposeAll();
});

test('broken or blocked storage never throws', async () => {
  const env = createEnv();
  const blocked = env.tab('blocked', { storage: throwingStorage(), session: throwingStorage() });
  assert.match(blocked.service.identity.get().displayName, /^Fighter \d{4}$/);
  const named = await blocked.service.identity.setDisplayName('Kai');
  assert.deepEqual(named, { ok: true, value: { displayName: 'Kai', persisted: false } });
  assert.equal(blocked.service.identity.get().displayName, 'Kai');
  const created = await blocked.service.rooms.create();
  assert.equal(created.ok, true);
  assert.deepEqual((await blocked.service.history.list()).value, []);

  const broken = env.tab('broken', { storage: corruptStorage(), session: corruptStorage() });
  assert.ok(broken.service.identity.get().id.startsWith('p-'));
  assert.equal((await broken.service.rooms.join('ABC346')).error.code, 'ROOM_NOT_FOUND');
  assert.deepEqual((await broken.service.history.list()).value, []);

  // Garbage left in the shared storage by a hand edit.
  const local = memoryStorage();
  local.setItem('cage-rivals.history.p-aaaaaaaa', '[1, null, "x"');
  local.setItem('cage-rivals.rooms.ABC346', 'null');
  local.setItem('cage-rivals.identity.name', '{"oops":');
  const messy = env.tab('messy', { storage: local });
  assert.equal((await messy.service.rooms.join('ABC346')).error.code, 'ROOM_NOT_FOUND');
  assert.match(messy.service.identity.get().displayName, /^Fighter \d{4}$/);
  env.disposeAll();
});

test('a guest who reloads rejoins with the same id and corner', async () => {
  const env = createEnv();
  const host = env.tab('host');
  const session = memoryStorage();
  const guest = env.tab('guest', { session });
  const { value } = await host.service.rooms.create();
  await guest.service.rooms.join(value.code);
  const id = guest.service.identity.get().id;
  // A reload: the old page is gone without a word, a new one starts with the same tab storage.
  guest.freeze();
  const again = env.tab('guest-again', { session });
  assert.equal(again.service.identity.get().id, id);
  await env.flush();
  await env.flush();
  const view = again.service.rooms.current();
  assert.ok(view, 'back in the room');
  assert.equal(view.members.find((m) => m.id === id).corner, 'blue');
  env.disposeAll();
});

test('a host who reloads within grace takes the room back', async () => {
  const env = createEnv();
  const session = memoryStorage();
  const host = env.tab('host', { session });
  const guest = env.tab('guest');
  const { value } = await host.service.rooms.create();
  await guest.service.rooms.join(value.code);
  await guest.service.rooms.setFighter(BLUE);
  await env.flush();
  host.freeze();
  await env.advance(STALE_AFTER_MS + 1500);
  assert.equal(member(guest, 'red').connection, 'reconnecting');
  const again = env.tab('host-again', { session });
  await env.advance(1500);
  const view = again.service.rooms.current();
  assert.ok(view, 'host is back in its room');
  assert.equal(view.hostId, again.service.identity.get().id);
  assert.deepEqual(view.members.find((m) => m.corner === 'blue').fighter, BLUE);
  assert.equal(member(guest, 'red').connection, 'connected');
  assert.equal(room(guest).revision, view.revision);
  env.disposeAll();
});

test('dispose sends a leave and stops everything', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  guest.service.dispose();
  await env.flush();
  assert.equal(room(host).members.length, 1);
  assert.equal(guest.timers.queue.size, 0);
  env.disposeAll();
});

const historyOf = async (tab) => (await tab.service.history.list()).value.map((r) => [r.result.winner, r.result.method]);

test('a host tab that froze past the takeover gives the room up instead of splitting it', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await activeMatch(env, host, guest);
  host.freeze();
  await env.advance(STALE_AFTER_MS + GRACE_MS + 2000, 250);
  assert.equal(room(guest).match.result.winner, 'blue');
  assert.equal(room(guest).term, 2);
  host.thaw();
  await env.advance(30000, 250);
  // One room, one result, one history entry each: the newer term wins.
  for (const tab of [host, guest]) {
    assert.equal(room(tab).hostId, guest.service.identity.get().id);
    assert.equal(room(tab).match.result.winner, 'blue');
    assert.equal(room(tab).match.result.method, 'forfeit');
  }
  assert.deepEqual(await historyOf(host), [['blue', 'forfeit']]);
  assert.deepEqual(await historyOf(guest), [['blue', 'forfeit']]);
  env.disposeAll();
});

test('a host whose timers are held back but still answers keeps its room', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  // Like a hidden tab: its timers barely run, its channel still answers.
  host.timers.paused = true;
  await env.advance(STALE_AFTER_MS + GRACE_MS + 5000, 250);
  assert.equal(room(guest).hostId, host.service.identity.get().id);
  assert.equal(member(guest, 'red').connection, 'connected');
  // Its answers kept the registry fresh, so an invite still finds the room.
  const third = env.tab('third');
  const r = await third.service.rooms.join(room(guest).code);
  assert.equal(r.error.code, 'ROOM_FULL');
  host.timers.paused = false;
  env.disposeAll();
});

test('a full room is reported full even when its registry entry is stale', async () => {
  const env = createEnv();
  const { host, guest, code } = await pair(env);
  host.freeze();
  guest.freeze();
  await env.advance(STALE_AFTER_MS + GRACE_MS + 5000, 1000);
  const third = env.tab('third');
  const r = await third.service.rooms.join(code);
  assert.equal(r.error.code, 'ROOM_FULL');
  env.disposeAll();
});

test('a stale registry entry still asks the host before giving up', async () => {
  const env = createEnv();
  const host = env.tab('host');
  const { value } = await host.service.rooms.create();
  host.timers.paused = true;
  await env.advance(STALE_AFTER_MS + GRACE_MS + 5000, 1000);
  const guest = env.tab('guest');
  const r = await guest.service.rooms.join(value.code);
  assert.equal(r.ok, true, JSON.stringify(r));
  host.timers.paused = false;
  host.freeze();
  const gone = env.tab('late');
  const late = gone.service.rooms.join(value.code);
  await env.advance(REQUEST_TIMEOUT_MS + 500, 500);
  assert.equal((await late).error.code, 'ROOM_FULL');
  env.disposeAll();
});
