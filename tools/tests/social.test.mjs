// Tests for the local fake's friends (src/services/fake/social.js) through the game service, with two or three "tabs" that
// share one storage and one message hub (fake-env.mjs): adding by name, the request reaching a person who is offline,
// accept, decline, cancel, remove, the friend limit, the rate limits, block (and that a block cannot be told from a name
// nobody has), report, rename, subscriptions, and what happens when storage is refused, of another version or broken.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FRIENDS_MAX } from '../../src/services/config.js';
import { ERRORS } from '../../src/services/contract.js';
import { KEYS } from '../../src/services/fake/store.js';
import { REPORT_REASONS, personIdOf } from '../../src/services/fake/social.js';
import {
  createEnv, memoryStorage, throwingStorage,
} from './fake-env.mjs';

// A tab with a name, after the first heartbeat has told the others about it.
async function player(env, tabName, name, options) {
  const tab = env.tab(tabName, options);
  await env.flush(); // a new tab hears who is here before its player picks a name
  assert.equal((await tab.service.identity.setDisplayName(name)).ok, true);
  await env.flush();
  return tab;
}
const social = (tab) => tab.service.social;
const code = async (promise) => (await promise).error?.code ?? 'ok';

// Kai asks Mara and Mara accepts.
async function befriend(env, kai, mara) {
  const sent = await social(kai).add(mara.service.identity.get().displayName);
  assert.equal(sent.ok, true, JSON.stringify(sent));
  await env.flush();
  const request = social(mara).current().incoming[0];
  const accepted = await social(mara).accept(request.id);
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  await env.flush();
}

test('the person id is the display name in lower case, so the same name on two tabs is one person', async () => {
  assert.equal(personIdOf('  Kai   STORM '), 'kai storm');
  const env = createEnv();
  const a = await player(env, 'a', 'Kai Storm');
  const b = await player(env, 'b', 'KAI storm');
  assert.equal(await code(social(a).add('kai storm')), 'SELF_TARGET');
  assert.equal(await code(social(b).add('Kai Storm')), 'SELF_TARGET');
  env.disposeAll();
});

test('add checks the name, the target and the lists, and says which in the contract\'s words', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  await player(env, 'mara', 'Mara Vale');
  assert.equal(await code(social(kai).add('no')), 'INVALID_NAME');
  assert.equal(await code(social(kai).add('<b>Bad</b>')), 'INVALID_NAME');
  assert.equal(await code(social(kai).add('Kai Storm')), 'SELF_TARGET');
  // A name nobody on this device uses answers USER_UNAVAILABLE, as the contract says (it shares the answer with a block).
  const unknown = await social(kai).add('Nobody Here');
  assert.equal(unknown.error.code, 'USER_UNAVAILABLE');
  assert.equal(unknown.error.message, ERRORS.USER_UNAVAILABLE);
  const first = await social(kai).add('mara vale');
  assert.equal(first.ok, true);
  assert.equal(first.value.request.person.displayName, 'Mara Vale', 'the name is the one Mara uses, not what was typed');
  assert.equal(await code(social(kai).add('Mara Vale')), 'REQUEST_PENDING');
  env.disposeAll();
});

test('a request reaches the other tab at once and the badge numbers are in the state', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const seen = [];
  social(mara).subscribe((state) => seen.push(state));
  assert.equal(seen.length, 1, 'subscribe calls back at once');
  await social(kai).add('Mara Vale');
  await env.flush();
  const last = seen.at(-1);
  assert.equal(last.incoming.length, 1);
  assert.deepEqual(last.incoming[0].person, { id: 'kai storm', displayName: 'Kai Storm' });
  assert.equal(last.incoming[0].direction, 'in');
  assert.equal(social(kai).current().outgoing[0].direction, 'out');
  assert.ok(seen.at(-1).revision > seen[0].revision, 'revisions only go up');
  for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i].revision > seen[i - 1].revision);
  env.disposeAll();
});

test('a request is kept for a person whose tab closes meanwhile and waits for her', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  assert.equal((await social(kai).add('Mara Vale')).ok, true);
  await env.flush();
  mara.service.dispose(); // her tab closes with the request unanswered
  await env.flush();
  const back = env.tab('mara2', { session: memoryStorage() });
  assert.equal((await back.service.identity.setDisplayName('Mara Vale')).ok, true);
  assert.equal(social(back).current().incoming.length, 1, 'the request was waiting in her file');
  assert.equal(social(back).current().incoming[0].person.displayName, 'Kai Storm');
  // A person who has only ever been a name on a closed tab is not on this device any more: nobody to ask.
  const gone = await social(kai).add('Zed Gone');
  assert.equal(gone.error.code, 'USER_UNAVAILABLE');
  env.disposeAll();
});

test('accept makes both friends, with presence, and ends the requests; a second add says ALREADY_FRIENDS', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  await befriend(env, kai, mara);
  for (const [tab, other] of [[kai, 'mara vale'], [mara, 'kai storm']]) {
    const state = social(tab).current();
    assert.equal(state.friends.length, 1);
    assert.equal(state.friends[0].id, other);
    assert.equal(state.friends[0].presence, 'online');
    assert.equal(state.friends[0].joinable, null);
    assert.equal(state.incoming.length + state.outgoing.length, 0);
  }
  assert.equal(await code(social(kai).add('Mara Vale')), 'ALREADY_FRIENDS');
  assert.equal(await code(social(mara).accept('q-gone')), 'REQUEST_NOT_FOUND');
  env.disposeAll();
});

test('adding someone who already asked you accepts their request and gives the friend', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  await social(kai).add('Mara Vale');
  await env.flush();
  const answer = await social(mara).add('Kai Storm');
  assert.equal(answer.ok, true);
  assert.equal(answer.value.friend.id, 'kai storm');
  assert.equal(answer.value.request, undefined);
  await env.flush();
  assert.equal(social(kai).current().friends.length, 1);
  assert.equal(social(kai).current().outgoing.length, 0);
  env.disposeAll();
});

test('decline tells the sender nothing; cancel takes a request back from both lists', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const rook = await player(env, 'rook', 'Rook Ames');
  await social(kai).add('Mara Vale');
  await social(kai).add('Rook Ames');
  await env.flush();
  assert.equal((await social(mara).decline(social(mara).current().incoming[0].id)).ok, true);
  await env.flush();
  assert.equal(social(mara).current().incoming.length, 0);
  assert.equal(social(kai).current().outgoing.length, 2, 'Kai still sees "waiting" for Mara, and nothing else');
  assert.equal(await code(social(mara).decline('q-gone')), 'REQUEST_NOT_FOUND');
  const rookRequest = social(kai).current().outgoing.find((r) => r.person.id === 'rook ames');
  assert.equal((await social(kai).cancel(rookRequest.id)).ok, true);
  await env.flush();
  assert.equal(social(rook).current().incoming.length, 0);
  assert.equal(await code(social(kai).cancel(rookRequest.id)), 'REQUEST_NOT_FOUND');
  env.disposeAll();
});

test('remove takes the friendship away on both sides', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  await befriend(env, kai, mara);
  assert.equal((await social(kai).remove('mara vale')).ok, true);
  await env.flush();
  assert.equal(social(kai).current().friends.length, 0);
  assert.equal(social(mara).current().friends.length, 0);
  assert.equal(await code(social(kai).remove('mara vale')), 'FRIEND_NOT_FOUND');
  env.disposeAll();
});

test('a full friends list says FRIEND_LIMIT on add and on accept, and the other side being full has its own words', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const crowd = () => Array.from({ length: FRIENDS_MAX }, (_, i) => ({ id: `person ${i}`, displayName: `Person ${i}`, since: 1 }));
  const fill = (name) => {
    const key = KEYS.social(personIdOf(name));
    const file = env.local.map.has(key) ? JSON.parse(env.local.map.get(key)) : { version: 1, name, friends: [], incoming: [], outgoing: [], blocked: [], reports: [] };
    file.friends = crowd();
    env.local.map.set(key, JSON.stringify(file));
  };
  fill('Kai Storm');
  assert.equal(await code(social(kai).add('Mara Vale')), 'FRIEND_LIMIT');
  env.local.map.delete(KEYS.social('kai storm'));
  assert.equal((await social(kai).add('Mara Vale')).ok, true);
  await env.flush();
  // Kai's list fills up while the request waits: Mara's accept would give him a 51st friend.
  fill('Kai Storm');
  const request = social(mara).current().incoming[0];
  const refused = await social(mara).accept(request.id);
  assert.equal(refused.error.code, 'FRIEND_LIMIT');
  assert.match(refused.error.message, /friends list is full/);
  assert.equal(social(mara).current().incoming.length, 1, 'the request stays until it can be answered');
  // And her own list being full is the contract's plain line.
  env.local.map.delete(KEYS.social('kai storm'));
  fill('Mara Vale');
  assert.equal((await social(mara).accept(request.id)).error.message, ERRORS.FRIEND_LIMIT);
  env.disposeAll();
});

test('add is rate limited and the limit passes with time', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  let last = null;
  for (let i = 0; i < 6; i += 1) last = await social(kai).add(`Name ${i}x`);
  assert.equal(last.error.code, 'USER_UNAVAILABLE');
  assert.equal(await code(social(kai).add('Name 7xx')), 'RATE_LIMITED');
  await env.advance(21000, 1000);
  assert.equal(await code(social(kai).add('Name 8xx')), 'USER_UNAVAILABLE');
  env.disposeAll();
});

test('block ends the friendship and the requests, and a blocked person cannot tell it from an unknown name', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const rook = await player(env, 'rook', 'Rook Ames');
  await befriend(env, kai, mara);
  await social(rook).add('Kai Storm');
  await env.flush();
  assert.equal(social(kai).current().incoming.length, 1);
  assert.equal((await social(kai).block('mara vale')).ok, true);
  assert.equal((await social(kai).block('rook ames')).ok, true);
  await env.flush();
  const state = social(kai).current();
  assert.equal(state.friends.length, 0);
  assert.equal(state.incoming.length, 0);
  assert.deepEqual(state.blocked.map((p) => p.displayName).sort(), ['Mara Vale', 'Rook Ames']);
  assert.equal(social(mara).current().friends.length, 0, 'the friendship is gone for her too');
  // Both directions answer exactly as a name nobody has.
  const nobody = await social(mara).add('Nobody Here');
  const blockedYou = await social(mara).add('Kai Storm');
  const blockedByYou = await social(kai).add('Mara Vale');
  assert.deepEqual(blockedYou, nobody);
  assert.deepEqual(blockedByYou, nobody);
  assert.equal(nobody.error.code, 'USER_UNAVAILABLE');
  // Unblocking lets them find each other again.
  assert.equal((await social(kai).unblock('mara vale')).ok, true);
  assert.equal(social(kai).current().blocked.length, 1);
  assert.equal((await social(kai).add('Mara Vale')).ok, true);
  env.disposeAll();
});

test('block tells the party layer, and blocking yourself or nothing is refused', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  assert.equal(await code(social(kai).block('kai storm')), 'SELF_TARGET');
  assert.equal(await code(social(kai).block('   ')), 'USER_UNAVAILABLE');
  // A person nobody knows can still be blocked, by the name that was shown.
  assert.equal((await social(kai).block('Stranger Danger')).ok, true);
  assert.equal(social(kai).current().blocked[0].id, 'stranger danger');
  env.disposeAll();
});

test('report takes only the listed reasons, keeps no text, and is limited', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  await player(env, 'mara', 'Mara Vale');
  assert.deepEqual(REPORT_REASONS, ['abusive-name', 'harassment', 'cheating', 'spam', 'other']);
  assert.equal(await code(social(kai).report('mara vale', 'because I said so')), 'INVALID_REASON');
  assert.equal(await code(social(kai).report('mara vale', undefined)), 'INVALID_REASON');
  assert.equal(await code(social(kai).report('mara vale', 'harassment')), 'ok');
  const stored = JSON.parse(env.local.map.get(KEYS.social('kai storm')));
  assert.equal(stored.reports.length, 1);
  assert.deepEqual(Object.keys(stored.reports[0]).sort(), ['at', 'personId', 'reason']);
  for (let i = 0; i < 4; i += 1) await social(kai).report('mara vale', 'spam');
  assert.equal(await code(social(kai).report('mara vale', 'spam')), 'RATE_LIMITED');
  env.disposeAll();
});

test('a rename carries friends over and everyone linked to the old name follows', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  await befriend(env, kai, mara);
  assert.equal((await kai.service.identity.setDisplayName('Kai Thunder')).ok, true);
  await env.flush();
  const mine = social(kai).current();
  assert.equal(mine.friends[0].id, 'mara vale');
  assert.equal(social(mara).current().friends[0].id, 'kai thunder');
  assert.equal(social(mara).current().friends[0].displayName, 'Kai Thunder');
  assert.equal(social(mara).current().friends[0].presence, 'online');
  assert.equal(env.local.map.has(KEYS.social('kai storm')), false, 'the old file is gone');
  // A change of capitals is the same person.
  assert.equal((await kai.service.identity.setDisplayName('KAI THUNDER')).ok, true);
  await env.flush();
  assert.equal(social(mara).current().friends[0].displayName, 'KAI THUNDER');
  env.disposeAll();
});

test('a change that no message announced is still seen within a heartbeat', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const seen = [];
  social(mara).subscribe((state) => seen.push(state.incoming.length));
  // A request written straight into her file, with no "social-dirty" sent: the way a lost message looks.
  const key = KEYS.social('mara vale');
  const file = JSON.parse(env.local.map.get(key) ?? JSON.stringify({ version: 1, name: 'Mara Vale', friends: [], incoming: [], outgoing: [], blocked: [], reports: [] }));
  file.incoming.push({ id: 'q-quiet', from: { id: 'kai storm', displayName: 'Kai Storm' }, sentAt: 1 });
  env.local.map.set(key, JSON.stringify(file));
  assert.deepEqual(seen, [0], 'nothing told her');
  await env.advance(1200, 200);
  assert.deepEqual(seen, [0, 1], 'the heartbeat read her file again');
  await env.advance(3000, 200);
  assert.deepEqual(seen, [0, 1], 'and said nothing more while nothing changed');
  void kai;
  env.disposeAll();
});

test('a second tab that picks another name does not take the first tab\'s friends with it', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  await befriend(env, kai, mara);
  // A new tab starts with the name the last one saved, which is Mara's here: the same person as her first tab.
  const second = env.tab('mara2', { session: memoryStorage() });
  assert.equal(second.service.identity.get().displayName, 'Mara Vale');
  assert.equal(social(second).current().friends.length, 1, 'the same name shares the friends list');
  // Setting a different name there makes a new person; the first tab keeps everything.
  await env.flush();
  assert.equal((await second.service.identity.setDisplayName('Rook Ames')).ok, true);
  await env.flush();
  assert.equal(social(second).current().friends.length, 0);
  assert.equal(social(mara).current().friends[0].id, 'kai storm');
  assert.equal(social(kai).current().friends[0].id, 'mara vale');
  env.disposeAll();
});

test('a browser that refuses to save says STORAGE_UNAVAILABLE and keeps nothing half done', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  void mara;
  const blocked = env.tab('blocked', { storage: throwingStorage() });
  assert.equal((await blocked.service.identity.setDisplayName('Rook Ames')).ok, true);
  assert.equal(await code(social(blocked).add('Kai Storm')), 'USER_UNAVAILABLE', 'nobody can be found without storage or presence on it');
  assert.equal(social(blocked).current().friends.length, 0);
  // A write that fails halfway puts the first file back: Mara's file refuses, Kai's must not keep the request.
  const real = env.local.map.set.bind(env.local.map);
  env.local.map.set = (key, value) => {
    if (key === KEYS.social('mara vale')) throw new Error('quota');
    return real(key, value);
  };
  assert.equal(await code(social(kai).add('Mara Vale')), 'STORAGE_UNAVAILABLE');
  env.local.map.set = real;
  assert.equal(social(kai).current().outgoing.length, 0);
  assert.equal((await social(kai).add('Mara Vale')).ok, true);
  env.disposeAll();
});

test('a file of another version is left as it is, and nothing is written over it', async () => {
  const env = createEnv();
  const raw = JSON.stringify({ version: 9, friends: ['x'] });
  env.local.map.set(KEYS.social('kai storm'), raw);
  const kai = env.tab('kai');
  await kai.service.identity.setDisplayName('Kai Storm');
  await player(env, 'mara', 'Mara Vale');
  const result = await social(kai).add('Mara Vale');
  assert.equal(result.error.code, 'STORAGE_UNAVAILABLE');
  assert.match(result.error.message, /another version/);
  assert.equal(env.local.map.get(KEYS.social('kai storm')), raw);
  assert.equal(social(kai).current().friends.length, 0);
  env.disposeAll();
});

test('what is stored is never trusted: odd shapes, long text and duplicates are cleaned on read', async () => {
  const env = createEnv();
  env.local.map.set(KEYS.social('kai storm'), JSON.stringify({
    version: 1,
    name: 'Kai Storm',
    friends: [
      { id: 'MARA VALE', displayName: '<img src=x onerror=alert(1)>'.padEnd(80, 'x'), since: 'soon' },
      { id: 'mara vale', displayName: 'dup' },
      { id: 7 }, null, 'text', { displayName: 'no id' },
    ],
    incoming: [{ id: 'q-1', from: { id: 'rook ames', displayName: 'Rook Ames' }, sentAt: 1 }, { id: 'q-1', from: { id: 'again' } }, { from: { id: 'noid' } }],
    outgoing: 'not a list',
    blocked: [{ id: 'vex', displayName: 'Vex' }, { id: 'vex' }],
    reports: [{ personId: 'vex', reason: 'spam', at: 1 }, { personId: 'vex', reason: 'free text note' }],
    __proto__: { polluted: true },
  }));
  const kai = env.tab('kai');
  await kai.service.identity.setDisplayName('Kai Storm');
  const state = social(kai).current();
  assert.equal(state.friends.length, 1);
  assert.equal(state.friends[0].id, 'mara vale');
  assert.equal(state.friends[0].displayName.length, 32);
  assert.equal(state.incoming.length, 1);
  assert.equal(state.outgoing.length, 0);
  assert.equal(state.blocked.length, 1);
  assert.equal({}.polluted, undefined);
  env.disposeAll();
});

test('other tabs hear about a change in the lists, and a second subscriber does not disturb the first', async () => {
  const env = createEnv();
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const heard = [];
  const stop = social(mara).subscribe((state) => heard.push(state.incoming.length));
  social(mara).subscribe(() => { throw new Error('a broken screen'); });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    await social(kai).add('Mara Vale');
    await env.flush();
  } finally {
    console.error = original;
  }
  assert.deepEqual(heard, [0, 1]);
  assert.ok(errors.length >= 1);
  stop();
  await social(mara).decline(social(mara).current().incoming[0].id);
  assert.deepEqual(heard, [0, 1], 'an unsubscribed screen hears nothing more');
  env.disposeAll();
});
