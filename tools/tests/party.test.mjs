// Tests for the local fake's party (src/services/fake/party.js) through the game service: two or three tabs that are
// friends, inviting, accepting, the two slots, leaving and the host handing over, kicking, Ready, the member's look, the
// four emotes, the room code the party carries, a member whose tab goes quiet, a block that ends the party, and what a
// tab does with a message that is not what a host would send. Time moves only when a test calls env.advance().

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PARTY_INVITE_TTL_SECONDS, RECONNECT_GRACE_SECONDS, STALE_AFTER_MS } from '../../src/services/config.js';
import { ERRORS } from '../../src/services/contract.js';
import { createEnv, RED, BLUE } from './fake-env.mjs';

const party = (tab) => tab.service.party;
const state = (tab) => party(tab).current();
const code = async (promise) => (await promise).error?.code ?? 'ok';
const TTL_MS = PARTY_INVITE_TTL_SECONDS * 1000;

async function player(env, tabName, name) {
  const tab = env.tab(tabName);
  await env.flush(); // a new tab hears who is here before its player picks a name
  assert.equal((await tab.service.identity.setDisplayName(name)).ok, true);
  await env.flush();
  return tab;
}

async function befriend(env, a, b) {
  assert.equal((await a.service.social.add(b.service.identity.get().displayName)).ok, true);
  await env.flush();
  assert.equal((await b.service.social.accept(b.service.social.current().incoming[0].id)).ok, true);
  await env.flush();
}

// Kai, Mara and Rook, with Kai friends with both and Mara friends with Rook.
async function trio(env) {
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const rook = await player(env, 'rook', 'Rook Ames');
  await befriend(env, kai, mara);
  await befriend(env, kai, rook);
  await befriend(env, mara, rook);
  return { kai, mara, rook };
}

// Kai invites Mara, who accepts: a party of two with Kai as host.
async function formed(env) {
  const people = await trio(env);
  const sent = await party(people.kai).invite('mara vale');
  assert.equal(sent.ok, true, JSON.stringify(sent));
  await env.flush();
  const inviteId = state(people.mara).incoming[0].id;
  const joined = await party(people.mara).accept(inviteId);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  await env.flush();
  return people;
}

test('an invite starts a party, waits in slot 2 and shows up on the other tab', async () => {
  const env = createEnv();
  const { kai, mara } = await trio(env);
  const sent = await party(kai).invite('mara vale');
  assert.equal(sent.ok, true);
  assert.equal(sent.value.invite.person.displayName, 'Mara Vale');
  await env.flush();
  const mine = state(kai).party;
  assert.equal(mine.members.length, 1);
  assert.equal(mine.hostId, 'kai storm');
  assert.equal(mine.invites.length, 1);
  assert.equal(mine.status, 'open');
  const theirs = state(mara);
  assert.equal(theirs.party, null);
  assert.equal(theirs.incoming.length, 1);
  assert.equal(theirs.incoming[0].person.displayName, 'Kai Storm');
  assert.equal(theirs.incoming[0].partyId, mine.id);
  assert.ok(theirs.incoming[0].expiresAt - env.clock.t <= TTL_MS);
  // The same friend again is the same invite, not a second one.
  const again = await party(kai).invite('mara vale');
  assert.equal(again.value.invite.id, sent.value.invite.id);
  env.disposeAll();
});

test('accept fills slot 2 on both tabs with one revision, and the invite is used up', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  const a = state(kai);
  const b = state(mara);
  assert.equal(a.party.members.length, 2);
  assert.deepEqual(a.party.members.map((m) => m.person.id), ['kai storm', 'mara vale']);
  assert.deepEqual(a.party.members.map((m) => m.slot), [0, 1]);
  assert.equal(b.party.id, a.party.id);
  assert.equal(b.party.revision, a.party.revision);
  assert.equal(b.party.hostId, 'kai storm');
  assert.equal(b.incoming.length, 0);
  assert.equal(a.party.invites.length, 0);
  assert.deepEqual(a.party.members.map((m) => [m.presence, m.connection]), [['online', 'connected'], ['online', 'connected']]);
  assert.equal(b.party.invites.length, 0, 'only the host sees the invites');
  env.disposeAll();
});

test('invite says why not: not a friend, offline, party full, not the host, in another party', async () => {
  const env = createEnv();
  const { kai, mara, rook } = await formed(env);
  const stranger = await player(env, 'stranger', 'Stranger Ames');
  assert.equal(await code(party(kai).invite('stranger ames')), 'FRIEND_NOT_FOUND');
  assert.equal(await code(party(kai).invite('rook ames')), 'PARTY_FULL');
  assert.equal(await code(party(mara).invite('rook ames')), 'NOT_PARTY_HOST');
  assert.equal(await code(party(rook).invite('kai storm')), 'ALREADY_IN_PARTY', 'Kai is in a party that has no room');
  await party(kai).leave();
  await env.flush();
  rook.service.dispose();
  await env.flush();
  assert.equal(await code(party(mara).invite('rook ames')), 'FRIEND_OFFLINE');
  assert.equal(ERRORS.FRIEND_OFFLINE, 'That friend is offline. Invite them when they are online.');
  void stranger;
  env.disposeAll();
});

test('an invite from someone who is not your friend any more is dropped without a word', async () => {
  const env = createEnv();
  const { kai, mara } = await trio(env);
  // Mara removes Kai; his list still has her (a file written by an older tab): the invite goes out and she never sees it.
  const key = 'cage-rivals.social.kai storm';
  const before = env.local.map.get(key);
  await mara.service.social.remove('kai storm');
  await env.flush();
  env.local.map.set(key, before);
  const sent = await party(kai).invite('mara vale');
  assert.equal(sent.ok, true, 'Kai is not told why: it looks sent');
  await env.flush();
  assert.equal(state(mara).incoming.length, 0, 'nothing shows up on her tab');
  // The same for someone she blocked.
  await party(kai).cancelInvite(sent.value.invite.id);
  await mara.service.social.block('kai storm');
  env.local.map.set(key, before);
  assert.equal((await party(kai).invite('mara vale')).ok, true);
  await env.flush();
  assert.equal(state(mara).incoming.length, 0);
  env.disposeAll();
});

test('an invite waits PARTY_INVITE_TTL_SECONDS and then is gone on both tabs, and the slot is free again', async () => {
  const env = createEnv();
  const { kai, mara } = await trio(env);
  await party(kai).invite('mara vale');
  await env.advance(TTL_MS - 1000, 1000);
  assert.equal(state(mara).incoming.length, 1);
  assert.equal(state(kai).party.invites.length, 1);
  await env.advance(2000, 500);
  assert.equal(state(mara).incoming.length, 0);
  assert.equal(state(kai).party.invites.length, 0);
  assert.equal(state(kai).party.members.length, 1);
  env.disposeAll();
});

test('accept after the time says INVITE_EXPIRED, and an invite that is gone says INVITE_NOT_FOUND', async () => {
  const env = createEnv();
  const { kai, mara } = await trio(env);
  const sent = await party(kai).invite('mara vale');
  await env.flush();
  const id = state(mara).incoming[0].id;
  env.clock.t += TTL_MS + 1000; // the clock moves, the timers have not run yet
  assert.equal(await code(party(mara).accept(id)), 'INVITE_EXPIRED');
  assert.equal(state(mara).incoming.length, 0, 'the row is removed');
  assert.equal(await code(party(mara).accept(id)), 'INVITE_NOT_FOUND');
  assert.equal(ERRORS.INVITE_EXPIRED, 'That invite has expired. Ask your friend to invite you again.');
  void sent;
  env.disposeAll();
});

test('cancelInvite takes it from the other tab, decline gives the slot back to the host', async () => {
  const env = createEnv();
  const { kai, mara } = await trio(env);
  const sent = await party(kai).invite('mara vale');
  await env.flush();
  assert.equal((await party(kai).cancelInvite(sent.value.invite.id)).ok, true);
  await env.flush();
  assert.equal(state(mara).incoming.length, 0);
  assert.equal(state(kai).party.invites.length, 0);
  assert.equal(await code(party(kai).cancelInvite(sent.value.invite.id)), 'INVITE_NOT_FOUND');
  await party(kai).invite('mara vale');
  await env.flush();
  assert.equal((await party(mara).decline(state(mara).incoming[0].id)).ok, true);
  await env.flush();
  assert.equal(state(kai).party.invites.length, 0);
  assert.equal(await code(party(mara).decline('iv-gone')), 'INVITE_NOT_FOUND');
  env.disposeAll();
});

test('one waiting invite at a time: asking someone else takes the first back', async () => {
  const env = createEnv();
  const { kai, mara, rook } = await trio(env);
  await party(kai).invite('mara vale');
  await party(kai).invite('rook ames');
  await env.flush();
  assert.equal(state(mara).incoming.length, 0);
  assert.equal(state(rook).incoming.length, 1);
  assert.equal(state(kai).party.invites.length, 1);
  env.disposeAll();
});

test('a friend with an open party shows Join, and join fills the slot; a full party says PARTY_FULL', async () => {
  const env = createEnv();
  const { kai, mara, rook } = await trio(env);
  await party(kai).invite('rook ames'); // an invite makes the party open for friends
  await env.advance(1200, 200);
  const view = mara.service.social.current().friends.find((f) => f.id === 'kai storm');
  assert.equal(view.joinable.kind, 'party');
  assert.equal(view.joinable.code, state(kai).party.id);
  const joined = await party(mara).join(view.joinable.code);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  await env.advance(1200, 200);
  assert.equal(state(kai).party.members.length, 2);
  assert.equal(mara.service.social.current().friends.find((f) => f.id === 'kai storm').joinable, null, 'nothing left to join');
  assert.equal(state(rook).incoming.length, 0, 'the other waiting invite is used up');
  assert.equal(await code(party(rook).join(state(kai).party.id)), 'PARTY_FULL', 'a full party says so to someone who still holds its id');
  assert.equal(await code(party(rook).join('pt-nothing')), 'INVITE_NOT_FOUND');
  env.disposeAll();
});

test('leave: a guest leaves and the host keeps a party of one; the host leaves and the guest becomes host', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  assert.equal((await party(mara).leave()).ok, true);
  await env.flush();
  assert.equal(state(mara).party, null);
  assert.equal(state(kai).party.members.length, 1);
  assert.equal(await code(party(mara).leave()), 'NOT_IN_PARTY');
  assert.equal(ERRORS.NOT_IN_PARTY, 'You are not in a party. Invite a friend to start one.');
  // Back in, then the host goes: Mara takes it over, a party of one with her as host.
  await party(kai).invite('mara vale');
  await env.flush();
  await party(mara).accept(state(mara).incoming[0].id);
  await env.flush();
  const before = state(kai).party.revision;
  assert.equal((await party(kai).leave()).ok, true);
  await env.flush();
  assert.equal(state(kai).party, null);
  const now = state(mara).party;
  assert.equal(now.hostId, 'mara vale');
  assert.equal(now.members.length, 1);
  assert.equal(now.members[0].slot, 0);
  assert.ok(now.revision > before);
  // A host alone who leaves ends the party.
  assert.equal((await party(mara).leave()).ok, true);
  assert.equal(state(mara).party, null);
  env.disposeAll();
});

test('a party of one does not stop its owner joining another', async () => {
  const env = createEnv();
  const { kai, mara, rook } = await trio(env);
  await party(mara).invite('rook ames'); // Mara has a party with nobody in it
  await env.flush();
  await party(rook).decline(state(rook).incoming[0].id);
  await party(kai).invite('mara vale');
  await env.flush();
  const joined = await party(mara).accept(state(mara).incoming[0].id);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  await env.flush();
  assert.equal(state(mara).party.hostId, 'kai storm');
  assert.equal(state(kai).party.members.length, 2);
  env.disposeAll();
});

test('kick is for the host, and the kicked tab loses the party', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  assert.equal(await code(party(mara).kick('kai storm')), 'NOT_PARTY_HOST');
  assert.equal(await code(party(kai).kick('kai storm')), 'NOT_IN_PARTY', 'not yourself');
  assert.equal(await code(party(kai).kick('nobody')), 'NOT_IN_PARTY');
  assert.equal((await party(kai).kick('mara vale')).ok, true);
  await env.flush();
  assert.equal(state(mara).party, null);
  assert.equal(state(kai).party.members.length, 1);
  assert.equal(await code(party(mara).kick('kai storm')), 'NOT_IN_PARTY');
  env.disposeAll();
});

test('Ready is each member\'s own, both see it, and a member leaving clears the other\'s', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  assert.equal(await code(party(await player(env, 'solo', 'Solo Player')).setReady(true)), 'NOT_IN_PARTY');
  assert.equal((await party(mara).setReady(true)).ok, true);
  assert.equal((await party(kai).setReady(true)).ok, true);
  await env.flush();
  for (const tab of [kai, mara]) assert.deepEqual(state(tab).party.members.map((m) => m.ready), [true, true]);
  assert.equal((await party(mara).setReady(false)).ok, true);
  await env.flush();
  assert.deepEqual(state(kai).party.members.map((m) => m.ready), [true, false]);
  await party(mara).setReady(true);
  await party(mara).leave();
  await env.flush();
  assert.deepEqual(state(kai).party.members.map((m) => m.ready), [false], 'Ready belonged to a pair that is gone');
  env.disposeAll();
});

test('a member\'s look goes to the partner, and a look the roster does not allow is refused', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  assert.equal((await party(mara).setFighter(BLUE)).ok, true);
  assert.equal((await party(kai).setFighter(RED)).ok, true);
  await env.flush();
  assert.deepEqual(state(kai).party.members[1].fighter, BLUE);
  assert.deepEqual(state(mara).party.members[0].fighter, RED);
  const before = state(kai).party.revision;
  assert.equal((await party(mara).setFighter(BLUE)).ok, true, 'the same look again changes nothing');
  assert.equal(state(kai).party.revision, before);
  assert.equal(await code(party(mara).setFighter({ ...BLUE, shorts: '#123456' })), 'INVALID_FIGHTER');
  assert.equal(await code(party(mara).setFighter({ ...BLUE, shape: { arms: 99 } })), 'INVALID_FIGHTER');
  assert.equal(await code(party(mara).setFighter(null)), 'INVALID_FIGHTER');
  assert.deepEqual(state(kai).party.members[1].fighter, BLUE);
  assert.equal(await code(party(await player(env, 'solo', 'Solo Player')).setFighter(RED)), 'NOT_IN_PARTY');
  env.disposeAll();
});

test('emotes are the four presets, each carries a number the partner can count, and they are rate limited', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  assert.equal(await code(party(mara).emote('dance')), 'WRONG_STATE');
  assert.equal((await party(mara).emote('thump')).ok, true);
  await env.flush();
  assert.deepEqual(state(kai).party.emote, { seq: 1, from: 'mara vale', emote: 'thump' });
  assert.equal(await code(party(mara).emote('pump')), 'RATE_LIMITED');
  await env.advance(1100, 100);
  assert.equal((await party(kai).emote('battlecry')).ok, true);
  await env.flush();
  assert.deepEqual(state(mara).party.emote, { seq: 2, from: 'kai storm', emote: 'battlecry' });
  assert.equal(await code(party(await player(env, 'solo', 'Solo Player')).emote('taunt')), 'NOT_IN_PARTY');
  env.disposeAll();
});

test('the host\'s room code goes into the party and its stage follows the room, and the guest sees both', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  const room = await kai.service.rooms.create();
  assert.equal(room.ok, true);
  await env.flush();
  assert.equal(state(kai).party.roomCode, room.value.code);
  assert.equal(state(kai).party.status, 'room');
  assert.equal(state(mara).party.roomCode, room.value.code, 'the guest hears the code');
  assert.equal(await code(mara.service.rooms.join(state(mara).party.roomCode)), 'ok');
  await mara.service.rooms.setFighter(BLUE);
  await kai.service.rooms.setFighter(RED);
  await mara.service.rooms.setReady(true);
  await kai.service.rooms.setReady(true);
  await env.flush();
  assert.equal((await kai.service.rooms.start()).ok, true);
  await env.flush();
  assert.equal(state(mara).party.status, 'match');
  await kai.service.rooms.leave();
  await env.flush();
  assert.equal(state(kai).party.roomCode, null);
  assert.equal(state(kai).party.status, 'open');
  env.disposeAll();
});

test('a member whose tab goes quiet is let go after the grace time, and a guest takes over a lost host', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  const grace = RECONNECT_GRACE_SECONDS * 1000;
  mara.freeze();
  await env.advance(STALE_AFTER_MS + 1000, 500);
  assert.deepEqual(state(kai).party.members.map((m) => m.connection), ['connected', 'reconnecting']);
  await env.advance(grace + 2000, 500);
  assert.equal(state(kai).party.members.length, 1);
  mara.thaw();
  await env.advance(STALE_AFTER_MS + 2000, 500);
  assert.equal(state(mara).party, null, 'she learns from the host\'s own word that she was let go');
  // The other way round.
  await party(kai).invite('mara vale');
  await env.flush();
  await party(mara).accept(state(mara).incoming[0].id);
  await env.flush();
  kai.freeze();
  await env.advance(STALE_AFTER_MS + grace + 3000, 500);
  const taken = state(mara).party;
  assert.equal(taken.hostId, 'mara vale');
  assert.equal(taken.members.length, 1);
  env.disposeAll();
});

test('a block ends the party between the two and drops their invite', async () => {
  const env = createEnv();
  const { kai, mara, rook } = await formed(env);
  await party(kai).kick('mara vale');
  await env.flush();
  await party(rook).invite('mara vale');
  await env.flush();
  assert.equal(state(mara).incoming.length, 1);
  await mara.service.social.block('rook ames');
  await env.flush();
  assert.equal(state(mara).incoming.length, 0);
  assert.equal(state(rook).party.invites.length, 1, 'Rook is not told: his invite just goes unanswered');
  // Inside a party: Kai blocks Mara and she is out.
  await party(kai).invite('mara vale');
  await env.flush();
  await party(mara).accept(state(mara).incoming[0].id);
  await env.flush();
  await kai.service.social.block('mara vale');
  await env.flush();
  assert.equal(state(mara).party, null);
  assert.equal(state(kai).party.members.length, 1);
  env.disposeAll();
});

test('a new name steps out of the party first', async () => {
  const env = createEnv();
  const { kai, mara } = await formed(env);
  assert.equal((await mara.service.identity.setDisplayName('Mara Vale')).ok, true, 'a same name is no change');
  assert.equal(state(kai).party.members.length, 2);
  assert.equal((await mara.service.identity.setDisplayName('Mara Quick')).ok, true);
  await env.flush();
  assert.equal(state(mara).party, null);
  assert.equal(state(kai).party.members.length, 1);
  env.disposeAll();
});

test('a tab ignores a party message that is not what a host would send', async () => {
  const env = createEnv({ channels: 'real' });
  const kai = await player(env, 'kai', 'Kai Storm');
  const mara = await player(env, 'mara', 'Mara Vale');
  const wait = (ms = 30) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const forger = new BroadcastChannel('cage-rivals-presence-v1');
  const good = {
    id: 'pt-forged', revision: 1, hostId: 'x', members: [{ person: { id: 'x', displayName: 'X' } }], status: 'open', roomCode: null, invites: [], emote: null,
  };
  const send = (message) => forger.postMessage({ from: 'tab-forger', ...message });
  send({ type: 'party', party: good, tabs: {} }); // a party this tab is not in
  send({ type: 'party', party: null });
  send({ type: 'party', party: 'text' });
  send({ type: 'party', party: { ...good, members: [] } });
  send({ type: 'party', party: { ...good, hostId: 'someone else' } });
  send({ type: 'party-gone', partyId: 'pt-forged' });
  send({ type: 'invite-cancel', inviteId: 'iv-none' });
  send({ type: 'invite-declined', inviteId: 'iv-none' });
  await wait();
  assert.equal(state(kai).party, null);
  assert.equal(state(mara).party, null);
  // A snapshot that does list Kai is only taken from a party he has no other party for, and its text is cleaned.
  send({
    type: 'party',
    party: {
      ...good, id: 'pt-with-kai', hostId: 'x', members: [{ person: { id: 'x', displayName: '<b>X</b>'.repeat(20) }, ready: 'yes', fighter: 7 }, { person: { id: 'kai storm', displayName: 'Kai Storm' }, ready: true }], roomCode: 'not a code', status: 'party time', emote: { seq: 'x', from: 'x', emote: 'dance' },
    },
    tabs: { x: 'tab-forger', 'kai storm': 'tab-kai' },
  });
  await wait();
  const taken = state(kai).party;
  if (taken) {
    assert.equal(taken.members[0].person.displayName.length, 32);
    assert.equal(taken.members[0].ready, false, 'only true is ready');
    assert.equal(taken.members[0].fighter, null);
    assert.equal(taken.roomCode, null);
    assert.equal(taken.status, 'open');
    assert.equal(taken.emote, null);
  }
  forger.close();
  env.disposeAll();
});
