// Tests for the local fake's Quick Match (src/services/fake/matchmaking.js) through the game service: tabs that are looking
// for a fight are put in pairs in a room of mode 'casual' that starts by itself, and what happens to a tab that is stale,
// on another version, blocked, in a party, or alone. Time moves only when a test calls env.advance(), so the 8 and 120
// second limits take no real time. Run from the repo root: node --test tools/tests/

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  QUICK_MATCH_FALLBACK_SECONDS, QUICK_MATCH_GIVE_UP_SECONDS, ROOM_SIZE, STALE_AFTER_MS,
} from '../../src/services/config.js';
import { ERRORS } from '../../src/services/contract.js';
import { CASUAL_GIVE_UP_MS, CASUAL_START_DELAY_MS, casualStart, casualWantsStart, createRoom } from '../../src/services/fake/room-authority.js';
import { FOUND_GIVE_UP_MS } from '../../src/services/fake/matchmaking.js';
import { BLUE, RED, ROSTER, createEnv } from './fake-env.mjs';

const mm = (tab) => tab.service.matchmaking;
const state = (tab) => mm(tab).current();
const room = (tab) => tab.service.rooms.current();
const code = async (promise) => (await promise).error?.code ?? 'ok';

async function player(env, tabName, displayName, options = {}) {
  const tab = env.tab(tabName, options);
  await env.flush(); // a new tab hears who is here before its player picks a name
  assert.equal((await tab.service.identity.setDisplayName(displayName)).ok, true);
  await env.flush();
  return tab;
}

// The rooms any tab left in the registry that nobody has closed.
const openRooms = (env) => [...env.local.map.keys()].filter((key) => key.startsWith('cage-rivals.rooms.'));

// A searching pair has its look set, as the page does for a casual room.
async function setLooks(...tabs) {
  for (const [i, tab] of tabs.entries()) {
    if (room(tab)) assert.equal((await tab.service.rooms.setFighter(i % 2 === 0 ? RED : BLUE)).ok, true);
  }
}

// Two tabs that searched and were paired, still in the "Match found" moment.
async function pair(env) {
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  assert.equal((await mm(a).find()).ok, true);
  assert.equal((await mm(b).find()).ok, true);
  await env.advance(500);
  return { a, b };
}

async function befriend(env, a, b) {
  assert.equal((await a.service.social.add(b.service.identity.get().displayName)).ok, true);
  await env.flush();
  assert.equal((await b.service.social.accept(b.service.social.current().incoming[0].id)).ok, true);
  await env.flush();
}

test('two searchers are paired into one casual room, and each sees who it is fighting', async () => {
  const env = createEnv();
  const { a, b } = await pair(env);
  for (const [me, them] of [[a, 'Bravo Two'], [b, 'Alpha One']]) {
    assert.equal(state(me).status, 'found');
    assert.equal(state(me).opponent.displayName, them);
    assert.equal(room(me).mode, 'casual');
    assert.equal(room(me).members.length, ROOM_SIZE);
  }
  assert.equal(room(a).code, room(b).code, 'one room');
  assert.equal(openRooms(env).length, 1);
  // The elder (the older search, ties by tab id) holds the room.
  const hostTab = [a, b].find((tab) => tab.service.identity.get().id === room(a).hostId);
  assert.ok(hostTab);
  assert.equal(room(a).rules.walkouts, false, 'a quick match goes straight to the cage');
  env.disposeAll();
});

test('the match starts by itself once both fighters are set: nobody readies, the search is over, and nothing joins the lobby', async () => {
  const env = createEnv();
  const { a, b } = await pair(env);
  assert.equal(room(a).status, 'lobby');
  await setLooks(a, b);
  await env.advance(CASUAL_START_DELAY_MS - 1000);
  assert.equal(room(a).status, 'lobby', 'the Match found moment is kept');
  await env.advance(1000);
  for (const tab of [a, b]) {
    assert.equal(room(tab).status, 'match');
    assert.equal(room(tab).match.status, 'loading');
    assert.deepEqual(room(tab).members.map((m) => m.ready), [false, false], 'a match start clears the ready flags, as for any room');
    assert.equal(state(tab).status, 'idle', 'the search is over once the match is on its way');
    assert.equal(state(tab).notice, null);
  }
  env.disposeAll();
});

test('a match that has both fighters but is told to wait for one waits, and a pair that never sets a look is let go', async () => {
  const env = createEnv();
  const { a, b } = await pair(env);
  await a.service.rooms.setFighter(RED);
  await env.advance(CASUAL_START_DELAY_MS + 2000);
  assert.equal(room(a).status, 'lobby', 'one look is not enough');
  await env.advance(CASUAL_GIVE_UP_MS);
  // The authority left, so nobody is in a room and both searches are over with a reason: a screen starts the CPU.
  assert.equal(room(a), null);
  assert.equal(room(b), null);
  for (const tab of [a, b]) {
    assert.equal(state(tab).status, 'failed');
    assert.equal(state(tab).error.code, 'OPPONENT_LEFT');
  }
  assert.deepEqual(openRooms(env), []);
  env.disposeAll();
});

test('a third searcher does not join a full pair, and is paired with the fourth', async () => {
  const env = createEnv();
  const { a, b } = await pair(env);
  const c = await player(env, 'c', 'Charlie Three');
  await mm(c).find();
  await env.advance(1500);
  assert.equal(state(c).status, 'searching');
  assert.equal(room(c), null, 'the pair is full');
  assert.equal(room(a).members.length, 2);
  assert.equal(openRooms(env).length, 1);
  const d = await player(env, 'd', 'Delta Four');
  await mm(d).find();
  await env.advance(1000);
  assert.equal(state(c).status, 'found');
  assert.equal(state(d).status, 'found');
  assert.equal(room(c).code, room(d).code);
  assert.notEqual(room(c).code, room(a).code);
  assert.equal(openRooms(env).length, 2);
  void b;
  env.disposeAll();
});

test('two tabs that start in the same instant make exactly one room: the tie goes to the lower tab id', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  // Same clock reading, so only the tab ids can tell the elder.
  await Promise.all([mm(a).find(), mm(b).find()]);
  assert.equal(state(a).startedAt, state(b).startedAt);
  await env.advance(800);
  assert.equal(openRooms(env).length, 1, 'exactly one room, not one each');
  assert.equal(room(a).code, room(b).code);
  const ids = [a, b].map((tab) => tab.service.identity.get().id).sort();
  assert.equal(room(a).hostId, ids[0], 'the elder holds the room');
  env.disposeAll();
});

test('three tabs that start in the same instant: the two eldest are paired and the youngest is left out', async () => {
  const env = createEnv();
  const tabs = [];
  for (const [i, name] of ['Ana Bell', 'Ben Cole', 'Cy Dunn'].entries()) tabs.push(await player(env, `t${i}`, name));
  await Promise.all(tabs.map((tab) => mm(tab).find()));
  await env.advance(1500);
  const byId = [...tabs].sort((x, y) => (x.service.identity.get().id < y.service.identity.get().id ? -1 : 1));
  assert.equal(state(byId[0]).status, 'found');
  assert.equal(state(byId[1]).status, 'found');
  assert.equal(room(byId[0]).code, room(byId[1]).code);
  assert.equal(state(byId[2]).status, 'searching', 'the youngest (the highest tab id on a tie) is the odd one out');
  assert.equal(room(byId[2]), null);
  assert.equal(openRooms(env).length, 1);
  env.disposeAll();
});

test('two tabs of one person are never paired with each other', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Alpha One');
  await mm(a).find();
  await mm(b).find();
  await env.advance(3000);
  for (const tab of [a, b]) {
    assert.equal(state(tab).status, 'searching');
    assert.equal(state(tab).searchers, 1, 'the other tab of the same person is not a searcher to this one');
    assert.equal(room(tab), null);
  }
  assert.deepEqual(openRooms(env), []);
  env.disposeAll();
});

test('five tabs end in two pairs and one still searching, nobody in two rooms and no room left over', async () => {
  const env = createEnv();
  const tabs = [];
  for (const [i, name] of ['Ana Bell', 'Ben Cole', 'Cy Dunn', 'Di Eve', 'Ed Fox'].entries()) {
    tabs.push(await player(env, `t${i}`, name));
  }
  // Some at the same instant, some later.
  await Promise.all(tabs.slice(0, 2).map((tab) => mm(tab).find()));
  await env.advance(120);
  await Promise.all(tabs.slice(2).map((tab) => mm(tab).find()));
  await env.advance(2000);
  const found = tabs.filter((tab) => state(tab).status === 'found');
  const searching = tabs.filter((tab) => state(tab).status === 'searching');
  assert.equal(found.length, 4);
  assert.equal(searching.length, 1);
  assert.equal(room(searching[0]), null);
  const codes = new Set(found.map((tab) => room(tab).code));
  assert.equal(codes.size, 2);
  for (const roomCode of codes) assert.equal(found.filter((tab) => room(tab).code === roomCode).length, 2);
  assert.equal(openRooms(env).length, 2);
  env.disposeAll();
});

test('a searcher that has gone quiet is skipped: its queue entry dies with the heartbeat', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  await mm(b).find();
  await env.advance(300);
  b.freeze();
  await env.advance(STALE_AFTER_MS + 1500);
  await mm(a).find();
  await env.advance(2500);
  assert.equal(state(a).status, 'searching', 'nobody to play');
  assert.equal(state(a).searchers, 1);
  assert.equal(room(a), null);
  assert.deepEqual(openRooms(env), []);
  env.disposeAll();
});

test('a tab that is closed leaves the queue at once', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  const c = await player(env, 'c', 'Charlie Three');
  await mm(a).find();
  await mm(b).find();
  await env.advance(1500); // a and b are a pair now
  await mm(c).find();
  await env.advance(300);
  assert.equal(state(c).searchers, 1, 'a pair is not in the queue');
  b.service.dispose();
  await env.advance(300);
  assert.equal(room(c), null);
  assert.equal(state(c).status, 'searching');
  env.disposeAll();
});

test('an offer nobody answers is taken back: the room goes, the tab is left alone a while, nobody is stuck', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  await mm(b).find();
  await env.flush();
  b.freeze(); // its queue entry is still fresh in the other tab's view, but it will not answer
  await mm(a).find();
  await env.advance(2000);
  // Whichever was the elder, an unanswered offer leaves no room behind after the request's own time.
  await env.advance(8000);
  assert.deepEqual(openRooms(env).filter((key) => room(a)?.code && key.endsWith(room(a).code)), []);
  assert.equal(room(a), null);
  assert.equal(state(a).status, 'searching');
  b.thaw();
  env.disposeAll();
});

test('a pairing whose room never starts falls through to a failure after FOUND_GIVE_UP_MS, with a code', async () => {
  const env = createEnv();
  const { a, b } = await pair(env);
  const host = [a, b].find((tab) => tab.service.identity.get().id === room(a).hostId);
  const guest = host === a ? b : a;
  // The elder's tab is lost, with the room it holds.
  host.freeze();
  await env.advance(FOUND_GIVE_UP_MS + 500);
  assert.equal(state(guest).status, 'failed');
  assert.equal(state(guest).error.code, 'MATCH_UNAVAILABLE');
  assert.equal(room(guest), null, 'the guest leaves a room nobody holds');
  // Never a dead end: a new search is allowed at once.
  assert.equal((await mm(guest).find()).ok, true);
  assert.equal(state(guest).status, 'searching');
  host.thaw();
  env.disposeAll();
});

test('cancel is safe to repeat, takes a tab out of the queue and a pairing that has not started out of its room', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  assert.equal((await mm(a).cancel()).ok, true, 'nothing to cancel is fine');
  assert.equal(state(a).status, 'idle');
  await mm(a).find();
  const first = state(a).startedAt;
  assert.equal((await mm(a).find()).value.startedAt, first, 'asking again is the same search');
  await env.advance(300);
  assert.equal((await mm(a).cancel()).ok, true);
  assert.equal((await mm(a).cancel()).ok, true);
  assert.equal(state(a).status, 'idle');
  await mm(b).find();
  await env.advance(2000);
  assert.equal(state(b).status, 'searching', 'a cancelled tab is not paired');
  // A pairing cancelled in the Match found moment: both leave.
  await mm(a).find();
  await env.advance(800);
  assert.equal(state(a).status, 'found');
  await mm(a).cancel();
  await env.advance(500);
  assert.equal(room(a), null);
  assert.equal(room(b), null);
  assert.equal(state(a).status, 'idle');
  assert.equal(state(b).status, 'failed', 'the other tab is told, and starts the CPU instead');
  assert.equal(state(b).error.code, 'OPPONENT_LEFT');
  assert.deepEqual(openRooms(env), []);
  env.disposeAll();
});

test('tabs on another game version are never paired', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One', { gameVersion: '0.2.0' });
  const b = await player(env, 'b', 'Bravo Two', { gameVersion: '9.9.9' });
  await mm(a).find();
  await mm(b).find();
  await env.advance(3000);
  for (const tab of [a, b]) {
    assert.equal(state(tab).status, 'searching');
    assert.equal(state(tab).searchers, 1, 'the other version is not counted');
    assert.equal(room(tab), null);
  }
  assert.deepEqual(openRooms(env), []);
  env.disposeAll();
});

for (const blocker of ['the younger tab', 'the elder tab']) {
  test(`a blocked pair is not made, whichever way the block goes (${blocker} blocked)`, async () => {
    const env = createEnv();
    const first = await player(env, 'first', 'Alpha One');
    const second = await player(env, 'second', 'Bravo Two');
    // `first` searches first, so it is the elder.
    const made = [];
    let held = null;
    first.service.rooms.subscribe((next) => { if (next && !held) made.push(next.code); held = next; });
    await mm(first).find();
    await env.advance(200);
    const [who, whom] = blocker === 'the younger tab' ? [second, 'alpha one'] : [first, 'bravo two'];
    assert.equal((await who.service.social.block(whom)).ok, true, 'block works for someone who is not a friend');
    await mm(second).find();
    await env.advance(4000);
    for (const tab of [first, second]) {
      assert.equal(state(tab).status, 'searching');
      assert.equal(room(tab), null);
    }
    assert.deepEqual(openRooms(env), [], 'a refused offer leaves no room behind');
    // A tab that refused is left alone for a while: the elder does not make a room every beat.
    assert.ok(made.length <= 2, `rooms made for a refusing tab in 4 seconds: ${made.length}`);
    env.disposeAll();
  });
}

test('a party with a partner has no queue, and one that grows a partner ends the search with a line', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  const c = await player(env, 'c', 'Charlie Three');
  await befriend(env, a, b);
  await befriend(env, a, c);
  await a.service.party.invite('bravo two');
  await env.flush();
  await b.service.party.accept(b.service.party.current().incoming[0].id);
  await env.flush();
  assert.equal(await code(mm(a).find()), 'ALREADY_IN_PARTY');
  assert.equal(await code(mm(b).find()), 'ALREADY_IN_PARTY');
  assert.equal(state(a).status, 'idle');
  // A lone person who searches and is then pulled into a party.
  await a.service.party.leave();
  await env.flush();
  await mm(c).find();
  await a.service.party.invite('charlie three');
  await env.flush();
  const invite = c.service.party.current().incoming[0];
  assert.ok(invite);
  assert.equal((await c.service.party.accept(invite.id)).ok, true);
  await env.flush();
  assert.equal(state(c).status, 'idle');
  assert.equal(state(c).notice, 'Search ended: you joined a party.');
  env.disposeAll();
});

test('the search ends when this tab starts any other room, and a pairing on its way is not interrupted', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  await mm(a).find();
  const made = await a.service.rooms.create();
  assert.equal(made.ok, true);
  assert.equal(state(a).status, 'idle');
  assert.equal(state(a).notice, 'Search ended: you made a room.');
  assert.equal(room(a).mode, 'private');
  // While a room is held, Quick Match says so.
  assert.equal(await code(mm(a).find()), 'ALREADY_IN_ROOM');
  await a.service.rooms.leave();
  // A room link while searching ends the search too.
  const host = await player(env, 'host', 'Host Five');
  const link = (await host.service.rooms.create()).value.code;
  await mm(a).find();
  assert.equal((await a.service.rooms.join(link)).ok, true);
  assert.equal(state(a).status, 'idle');
  assert.equal(state(a).notice, 'Search ended: you joined a room.');
  await a.service.rooms.leave();
  // A pairing is not interrupted by a room call: the call fails and says why.
  const b = await player(env, 'b', 'Bravo Two');
  await mm(a).find();
  await mm(b).find();
  await env.advance(500);
  assert.equal(state(a).status, 'found');
  const refused = await a.service.rooms.create();
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'WRONG_STATE');
  assert.equal(room(a).mode, 'casual');
  env.disposeAll();
});

test('a quick room is not offered to friends, shows In match, and is never the party\'s room', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  const c = await player(env, 'c', 'Charlie Three');
  await befriend(env, a, c);
  await befriend(env, b, c);
  await a.service.party.invite('charlie three'); // a party of one, host a (c does not accept)
  await env.flush();
  await mm(a).find();
  await mm(b).find();
  await env.advance(800);
  const friendA = c.service.social.current().friends.find((f) => f.id === 'alpha one');
  assert.equal(friendA.presence, 'match', 'In match, not In lobby');
  assert.equal(friendA.joinable?.kind ?? 'party', 'party', 'at most the open party, never the quick room');
  assert.notEqual(friendA.joinable?.kind, 'room');
  assert.equal(a.service.party.current().party.roomCode, null, 'the party did not take the quick room');
  env.disposeAll();
});

test('a quick room that is waiting for its guest is not offered to friends either, and its host shows In match', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const b = await player(env, 'b', 'Bravo Two');
  const c = await player(env, 'c', 'Charlie Three');
  await befriend(env, a, c);
  await mm(a).find(); // the elder
  await env.advance(200);
  await mm(b).find();
  b.freeze(); // the offer made to it hangs for a while, with the room made and one fighter in it
  await env.advance(1500);
  assert.equal(room(a)?.mode, 'casual', 'the elder made its room and waits');
  assert.equal(room(a).members.length, 1);
  const friend = c.service.social.current().friends.find((f) => f.id === 'alpha one');
  assert.equal(friend.presence, 'match', 'a room with no lobby is In match');
  assert.equal(friend.joinable, null, 'a free seat in a quick room is not for a friend to take');
  b.thaw();
  env.disposeAll();
});

test('the limits are the ones the brief names: 8 seconds to the CPU, 120 to give up', () => {
  assert.equal(QUICK_MATCH_FALLBACK_SECONDS, 8);
  assert.equal(QUICK_MATCH_GIVE_UP_SECONDS, 120);
});

test('a search nobody ended gives up after QUICK_MATCH_GIVE_UP_SECONDS with NO_OPPONENT and the next search starts clean', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const started = env.clock.t;
  const found = (await mm(a).find()).value;
  assert.equal(found.startedAt, started);
  assert.equal(found.fallbackAt, started + QUICK_MATCH_FALLBACK_SECONDS * 1000);
  assert.equal(found.giveUpAt, started + QUICK_MATCH_GIVE_UP_SECONDS * 1000);
  assert.equal(found.searchers, 1);
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 + 100);
  assert.equal(state(a).status, 'searching', 'the service itself waits on; it is the screen that offers the CPU at the fallback time');
  await env.advance(QUICK_MATCH_GIVE_UP_SECONDS * 1000);
  assert.equal(state(a).status, 'failed');
  assert.equal(state(a).error.code, 'NO_OPPONENT');
  assert.equal(state(a).error.message, ERRORS.NO_OPPONENT);
  assert.equal(state(a).startedAt, null);
  // Not a dead end.
  assert.equal((await mm(a).find()).ok, true);
  assert.equal(state(a).status, 'searching');
  assert.equal(state(a).error, null);
  assert.equal((await mm(a).cancel()).ok, true);
  assert.equal(state(a).status, 'idle');
  env.disposeAll();
});

test('subscribe calls back at once and on each change, revisions only go up, and a screen cannot edit the state it was given', async () => {
  const env = createEnv();
  const a = await player(env, 'a', 'Alpha One');
  const seen = [];
  const off = mm(a).subscribe((next) => seen.push(next));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].status, 'idle');
  await mm(a).find();
  await mm(a).cancel();
  assert.deepEqual(seen.map((s) => s.status), ['idle', 'searching', 'idle']);
  const revisions = seen.map((s) => s.revision);
  assert.deepEqual([...revisions].sort((x, y) => x - y), revisions);
  seen[1].status = 'found';
  assert.equal(state(a).status, 'idle');
  off();
  await mm(a).find();
  assert.equal(seen.length, 3, 'unsubscribed');
  env.disposeAll();
});

test('a finished quick match is kept as casual in both histories, and both players can ask for a rematch', async () => {
  const env = createEnv();
  const { a, b } = await pair(env);
  await setLooks(a, b);
  await env.advance(CASUAL_START_DELAY_MS + 600);
  const id = room(a).match.id;
  assert.equal(room(a).match.status, 'loading');
  await a.service.rooms.reportLoaded(id);
  await b.service.rooms.reportLoaded(id);
  await env.advance(3000);
  assert.equal(room(a).match.status, 'active');
  const host = [a, b].find((tab) => tab.service.identity.get().id === room(a).hostId);
  assert.equal((await host.service.rooms.reportResult(id, { winner: 'red', method: 'ko', round: 1, timeSeconds: 20 })).ok, true);
  await env.advance(500);
  for (const tab of [a, b]) {
    const list = (await tab.service.history.list()).value;
    assert.equal(list.length, 1);
    assert.equal(list[0].mode, 'casual');
    assert.equal(list[0].matchId, id);
  }
  // A rematch: both vote, a new match loads in the same room, no lobby in between.
  await a.service.rooms.requestRematch(id);
  await b.service.rooms.requestRematch(id);
  await env.advance(300);
  assert.equal(room(a).match.status, 'loading');
  assert.notEqual(room(a).match.id, id);
  assert.equal(room(a).mode, 'casual');
  env.disposeAll();
});

test('a match called off while it loads leaves a casual room in its lobby, and it does not start again by itself', async () => {
  const env = createEnv();
  const { a, b } = await pair(env);
  await setLooks(a, b);
  await env.advance(CASUAL_START_DELAY_MS + 600);
  const id = room(a).match.id;
  await a.service.rooms.reportFailed(id, 'could not load');
  await env.advance(CASUAL_START_DELAY_MS * 3);
  assert.equal(room(b).status, 'lobby');
  assert.equal(room(b).match.status, 'failed');
  env.disposeAll();
});

test('the pure rules: only a casual room with both fighters present and no match yet wants to start, and a bad look changes nothing', () => {
  const rules = { arena: 'main-octagon', ruleset: 'standard', rounds: 3, weightClass: 'open', walkouts: false };
  const make = (mode) => createRoom({
    code: 'ABC234', host: { id: 'p-host', displayName: 'Host' }, rules, now: 0, gameVersion: '0.2.0', mode,
  });
  const casual = make('casual');
  assert.equal(casual.mode, 'casual');
  assert.equal(make('anything').mode, 'private');
  assert.equal(make(undefined).mode, 'private');
  assert.equal(casualWantsStart(casual), false, 'one fighter');
  const two = {
    ...casual,
    members: [...casual.members, { ...casual.members[0], id: 'p-guest', displayName: 'Guest', corner: 'blue' }],
  };
  assert.equal(casualWantsStart(two), true);
  assert.equal(casualWantsStart({ ...two, mode: 'private' }), false);
  assert.equal(casualWantsStart({ ...two, match: { id: 'm-1' } }), false);
  const ctx = { now: 0, roster: ROSTER, makeId: (prefix) => `${prefix}1` };
  const noLooks = casualStart(two, ctx);
  assert.equal(noLooks.room, null, 'both fighters are needed');
  assert.equal(noLooks.result.ok, false);
  assert.equal(two.members.every((m) => m.ready === false), true, 'nothing was readied by the failed try');
  two.members[0].fighter = RED;
  two.members[1].fighter = BLUE;
  const started = casualStart(two, ctx);
  assert.equal(started.result.ok, true);
  assert.equal(started.room.status, 'match');
  assert.equal(started.room.match.status, 'loading');
});

test('a page reloaded in the Match found moment does not keep a quick room nobody is searching for', async () => {
  const env = createEnv();
  const memory = () => {
    const map = new Map();
    return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key) };
  };
  const sessions = { a: memory(), b: memory() };
  const a = await player(env, 'a', 'Alpha One', { session: sessions.a });
  const b = await player(env, 'b', 'Bravo Two', { session: sessions.b });
  await mm(a).find();
  await mm(b).find();
  await env.advance(500);
  assert.equal(state(a).status, 'found');
  const hostIsA = room(a).hostId === a.service.identity.get().id;
  const [host, guest, hostSession] = hostIsA ? [a, b, sessions.a] : [b, a, sessions.b];
  // The host's page is reloaded: the search state is lost with it, the room it made is not.
  host.freeze();
  const reloaded = env.tab('reloaded', { session: hostSession });
  await env.advance(1500);
  assert.equal(room(reloaded), null, 'a casual lobby has nothing to go back to');
  assert.equal(state(guest).status, 'failed', 'the other tab is told and starts the CPU instead');
  assert.equal(state(guest).error.code, 'OPPONENT_LEFT');
  assert.deepEqual(openRooms(env), []);
  // And the reloaded page can search again at once.
  assert.equal((await mm(reloaded).find()).ok, true);
  host.thaw();
  env.disposeAll();
});
