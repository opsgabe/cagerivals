// The rules behind the friends panel, the Social tab and the party slots (src/ui/social-model.js), with no page: the words for
// presence, which actions a friend has and why one is missing, what the handle and the badge say, what each slot shows, the
// invite nobody answered, the emote seen once, the look of a partner (untrusted), the rule for each error code, and the
// one thing the gym remembers (whether the panel was open).

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { ERRORS } from '../../src/services/contract.js';
import {
  ERROR_RULES, NOBODY_ONLINE, PRESENCE_ORDER, PRESENCE_WORDS, REPORT_DONE, REPORT_REASONS, EMOTES, GYM_KEY, badgeCount, checkNameField,
  errorLine, errorRule, expiredLine, friendAction, handleLines, inviteCandidates, loadGymState, modeLabel, newEmote, onlineCount, partnerOf,
  partySlots, saveGymState, sortFriends, validPartnerLook,
} from '../../src/ui/social-model.js';
import { BLUE, RED, ROSTER } from './fake-env.mjs';

const friend = (id, presence, extra = {}) => ({
  id, displayName: id[0].toUpperCase() + id.slice(1), presence, lastSeenAt: null, joinable: null, fighter: null, ...extra,
});
const member = (id, slot, extra = {}) => ({
  person: { id, displayName: id[0].toUpperCase() + id.slice(1) }, slot, ready: false, fighter: null, presence: 'online', connection: 'connected', ...extra,
});
const partyOf = (members, extra = {}) => ({
  id: 'pt-1', revision: 1, hostId: members[0].person.id, members, status: 'open', roomCode: null, invites: [], emote: null, ...extra,
});

describe('words', () => {
  test('presence words are the five of the spec, in its order', () => {
    assert.deepEqual(PRESENCE_ORDER, ['online', 'lobby', 'match', 'away', 'offline']);
    assert.deepEqual(PRESENCE_ORDER.map((p) => PRESENCE_WORDS[p]), ['Online', 'In lobby', 'In match', 'Away', 'Offline']);
  });

  test('the report reasons and the four emotes are the fixed lists, and nothing free', () => {
    assert.deepEqual(REPORT_REASONS.map((r) => r.label), ['Offensive name', 'Harassment', 'Cheating', 'Spam', 'Something else']);
    assert.deepEqual(EMOTES.map((e) => e.id), ['taunt', 'pump', 'thump', 'battlecry']);
    assert.match(REPORT_DONE.local, /saved on this device/);
    assert.match(REPORT_DONE.local, /nobody to send it to/);
    assert.equal(REPORT_DONE.online, 'Report sent.');
    assert.equal(modeLabel('local'), 'On this device');
    assert.equal(modeLabel('online'), '');
  });

  test('errorLine prefers the service\'s words, then the contract\'s, then a general line', () => {
    assert.equal(errorLine({ ok: false, error: { code: 'X', message: 'Own words.' } }), 'Own words.');
    assert.equal(errorLine({ ok: false, error: { code: 'PARTY_FULL' } }), ERRORS.PARTY_FULL);
    assert.equal(errorLine({ ok: false, error: { code: 'NOPE' } }), 'Something went wrong. Try again.');
    assert.equal(errorLine(null), 'Something went wrong. Try again.');
  });

  test('every code the spec lists has a rule, and a rule only names things the screen can do', () => {
    for (const code of ['USER_NOT_FOUND', 'SELF_TARGET', 'ALREADY_FRIENDS', 'REQUEST_PENDING', 'REQUEST_NOT_FOUND', 'FRIEND_NOT_FOUND', 'FRIEND_LIMIT',
      'USER_UNAVAILABLE', 'FRIEND_OFFLINE', 'INVALID_REASON', 'RATE_LIMITED', 'PARTY_FULL', 'NOT_IN_PARTY', 'ALREADY_IN_PARTY', 'NOT_PARTY_HOST',
      'INVITE_NOT_FOUND', 'INVITE_EXPIRED']) {
      assert.ok(ERROR_RULES[code], `${code} has a rule`);
      assert.ok(Object.hasOwn(ERRORS, code), `${code} is a contract code`);
    }
    assert.deepEqual(errorRule('USER_NOT_FOUND'), { where: 'field', select: true }, 'keeps the name, selected');
    assert.equal(errorRule('ALREADY_FRIENDS').clear, true);
    assert.equal(errorRule('REQUEST_PENDING').clear, true);
    assert.equal(errorRule('RATE_LIMITED').pause, true);
    assert.equal(errorRule('REQUEST_NOT_FOUND').drop, true);
    assert.equal(errorRule('FRIEND_NOT_FOUND').drop, true);
    assert.equal(errorRule('INVITE_EXPIRED').drop, true);
    assert.equal(errorRule('FRIEND_LIMIT').focus, 'remove');
    assert.equal(errorRule('INVALID_REASON').focus, 'reasons');
    assert.deepEqual(errorRule('SOMETHING_NEW'), { where: 'row' });
  });
});

describe('the list', () => {
  test('friends sort by presence word, then by name without regard to case, and the input is not touched', () => {
    const list = [friend('zed', 'offline'), friend('Bea', 'online', { displayName: 'bea' }), friend('amy', 'away'), friend('cal', 'lobby'), friend('dan', 'match'), friend('abe', 'online')];
    const copy = structuredClone(list);
    assert.deepEqual(sortFriends(list).map((f) => f.id), ['abe', 'Bea', 'cal', 'dan', 'amy', 'zed']);
    assert.deepEqual(list, copy);
    assert.deepEqual(sortFriends(null), []);
    assert.equal(sortFriends([friend('x', 'unheard-of')]).length, 1, 'an unknown word sorts last, it does not vanish');
  });

  test('the handle says how many are online, none online, or to add a friend, and how many requests', () => {
    assert.equal(handleLines(null).ready, false);
    assert.deepEqual(handleLines({ friends: [], incoming: [] }), { ready: true, title: 'Friends', status: 'Add a friend', requests: '' });
    assert.equal(handleLines({ friends: [friend('a', 'offline')], incoming: [] }).status, 'None online');
    assert.equal(handleLines({ friends: [friend('a', 'away'), friend('b', 'online'), friend('c', 'offline')], incoming: [] }).status, '2 online');
    assert.equal(onlineCount([friend('a', 'match'), friend('b', 'lobby')]), 2);
    assert.equal(handleLines({ friends: [], incoming: [{}] }).requests, '1 request');
    assert.equal(handleLines({ friends: [], incoming: [{}, {}] }).requests, '2 requests');
  });

  test('the badge counts friend requests and party invites, as a number', () => {
    assert.equal(badgeCount(null, null), 0);
    assert.equal(badgeCount({ incoming: [{}, {}] }, { incoming: [{}] }), 3);
    assert.equal(badgeCount({ incoming: [] }, { incoming: [] }), 0);
  });

  test('the name field is checked as the service checks it, before anything is sent', () => {
    assert.deepEqual(checkNameField('  Kai   Storm '), { ok: true, name: 'Kai Storm' });
    for (const bad of ['no', 'x'.repeat(17), '<b>', '', '   ', null]) assert.equal(checkNameField(bad).ok, false, JSON.stringify(bad));
    assert.equal(checkNameField('no').message, ERRORS.INVALID_NAME);
  });
});

describe('friend actions (spec 4.4)', () => {
  const solo = { party: null, selfId: 'kai' };
  test('Invite for Online, In lobby and Away; the reason instead for Offline and In match', () => {
    for (const presence of ['online', 'lobby', 'away']) assert.deepEqual(friendAction(friend('mara', presence), solo), { invite: 'button', reason: '', join: false, inParty: false });
    assert.deepEqual(friendAction(friend('mara', 'offline'), solo), { invite: 'none', reason: 'Offline', join: false, inParty: false });
    assert.deepEqual(friendAction(friend('mara', 'match'), solo), { invite: 'none', reason: 'In a match', join: false, inParty: false });
  });

  test('a friend who already has an invite waiting says so in place of Invite, and the partner still wins', () => {
    const waiting = partyOf([member('kai', 0)], { invites: [{ id: 'iv-1', partyId: 'pt-1', person: { id: 'mara', displayName: 'Mara' }, expiresAt: 9 }] });
    assert.deepEqual(friendAction(friend('mara', 'online'), { party: waiting, selfId: 'kai' }), { invite: 'none', reason: 'Invited, waiting', join: false, inParty: false });
    assert.equal(friendAction(friend('rook', 'online'), { party: waiting, selfId: 'kai' }).invite, 'button', 'someone else can still be invited (it takes the first back)');
    assert.equal(friendAction(friend('mara', 'offline'), { party: waiting, selfId: 'kai' }).reason, 'Invited, waiting');
  });

  test('Join only when the friend has somewhere to join, whatever their presence', () => {
    const joinable = { kind: 'room', code: 'ABC234' };
    assert.equal(friendAction(friend('sam', 'lobby', { joinable }), solo).join, true);
    assert.equal(friendAction(friend('sam', 'lobby'), solo).join, false);
    assert.equal(friendAction(friend('sam', 'match', { joinable }), solo).join, true, 'a friend in a match can still have an open party');
  });

  test('a full party disables Invite with the reason, the partner is marked, and only the host invites', () => {
    const full = partyOf([member('kai', 0), member('rook', 1)]);
    assert.deepEqual(friendAction(friend('mara', 'online'), { party: full, selfId: 'kai' }), { invite: 'disabled', reason: 'Party is full.', join: false, inParty: false });
    assert.deepEqual(friendAction(friend('rook', 'online'), { party: full, selfId: 'kai' }), { invite: 'none', reason: 'In your party', join: false, inParty: true });
    const guest = partyOf([member('mara', 0)]);
    assert.equal(friendAction(friend('rook', 'online'), { party: guest, selfId: 'kai' }).reason, 'Only the host can invite.');
    assert.equal(friendAction(friend('mara', 'online', { joinable: { kind: 'party', code: 'pt-1' } }), { party: full, selfId: 'kai' }).join, true, 'Join stays for a friend who has an open party of their own');
  });

  test('the picker lists only the friends who can be invited now, in order', () => {
    const list = [friend('zed', 'online'), friend('amy', 'offline'), friend('bob', 'match'), friend('cat', 'away'), friend('dee', 'online')];
    assert.deepEqual(inviteCandidates(list, null, 'kai').map((f) => f.id), ['dee', 'zed', 'cat']);
    assert.deepEqual(inviteCandidates(list, partyOf([member('kai', 0), member('rook', 1)]), 'kai'), []);
    assert.match(NOBODY_ONLINE, /^Nobody is online\./);
  });
});

describe('the party slots (spec 4.4, 5.7)', () => {
  const base = { selfId: 'kai', selfName: 'Kai', friends: [friend('mara', 'online')], roster: ROSTER };

  test('alone: slot 1 is you with no Ready toggle, slot 2 is [+ Invite], or [+ Add a friend] with no friends', () => {
    const slots = partySlots(base);
    assert.equal(slots.slot1.name, 'Kai');
    assert.equal(slots.slot1.toggle, false);
    assert.deepEqual(slots.slot2, { kind: 'empty', action: 'invite', label: '[+ Invite]' });
    assert.equal(slots.canLeave, false);
    assert.equal(slots.emotes, false);
    assert.deepEqual(partySlots({ ...base, friends: [] }).slot2, { kind: 'empty', action: 'add', label: '[+ Add a friend]' });
    assert.equal(partySlots({ selfId: 'kai', selfName: '' }).slot1.name, 'You');
  });

  test('a waiting invite shows in slot 2 for the host only', () => {
    const waiting = partyOf([member('kai', 0)], { invites: [{ id: 'iv-1', partyId: 'pt-1', person: { id: 'mara', displayName: 'Mara' }, expiresAt: 5 }] });
    assert.deepEqual(partySlots({ ...base, party: waiting }).slot2, { kind: 'invited', id: 'mara', inviteId: 'iv-1', name: 'Mara', expiresAt: 5 });
    const guestView = { ...waiting, hostId: 'mara', members: [member('mara', 0), member('kai', 1)] };
    assert.equal(partySlots({ ...base, party: guestView }).slot2.kind, 'member');
  });

  test('a partner: name, presence and Ready in words, Kick for the host, Leave and the emotes', () => {
    const duo = partyOf([member('kai', 0, { ready: true }), member('rook', 1, { fighter: BLUE, presence: 'lobby' })]);
    const slots = partySlots({ ...base, party: duo });
    assert.deepEqual([slots.slot1.ready, slots.slot1.readyWord, slots.slot1.toggle], [true, 'Ready', true]);
    assert.equal(slots.slot2.kind, 'member');
    assert.equal(slots.slot2.presence, 'In lobby');
    assert.equal(slots.slot2.readyWord, 'Not ready');
    assert.equal(slots.slot2.stateLine, 'In lobby, not ready');
    assert.equal(partySlots({ ...base, party: partyOf([member('kai', 0), member('rook', 1, { ready: true, fighter: BLUE })]) }).slot2.stateLine, 'Ready');
    assert.equal(slots.slot2.kick, true);
    assert.equal(slots.slot2.lookLoaded, true);
    assert.equal(slots.slot2.note, '');
    assert.equal(slots.canLeave, true);
    assert.equal(slots.emotes, true);
    const asGuest = partySlots({ ...base, selfId: 'rook', selfName: 'Rook', party: { ...duo, hostId: 'kai' } });
    assert.equal(asGuest.slot2.name, 'Kai');
    assert.equal(asGuest.slot2.kick, false);
    assert.equal(asGuest.isHost, false);
  });

  test('a look that is missing or not allowed shows the slot and says the look is not loaded', () => {
    const none = partySlots({ ...base, party: partyOf([member('kai', 0), member('rook', 1)]) });
    assert.equal(none.slot2.lookLoaded, false);
    assert.equal(none.slot2.note, 'Rook (look not loaded)');
    const bad = partySlots({ ...base, party: partyOf([member('kai', 0), member('rook', 1, { fighter: { ...BLUE, height: '9.99' } })]) });
    assert.equal(bad.slot2.lookLoaded, false);
  });

  test('the host started a room: the guest\'s slot has the line and Join, until she is in a room', () => {
    const duo = partyOf([member('rook', 0), member('kai', 1)], { roomCode: 'ABC234', status: 'room' });
    const guest = partySlots({ ...base, party: duo });
    assert.deepEqual(guest.roomLine, { text: 'Rook started a room', code: 'ABC234', error: '' });
    assert.equal(partySlots({ ...base, party: duo, inRoom: true }).roomLine, null);
    assert.equal(partySlots({ ...base, party: duo, joinFailed: 'That room already has two fighters.' }).roomLine.error, 'That room already has two fighters.');
    const host = partySlots({ ...base, selfId: 'rook', selfName: 'Rook', party: duo });
    assert.equal(host.roomLine, null, 'the host is in the room already');
  });

  test('invites that came in are listed with their ids', () => {
    const slots = partySlots({ ...base, incoming: [{ id: 'iv-2', partyId: 'pt-9', person: { id: 'sam', displayName: 'Sam' }, expiresAt: 9 }] });
    assert.deepEqual(slots.invites, [{ id: 'iv-2', name: 'Sam', personId: 'sam', expiresAt: 9 }]);
    assert.equal(partnerOf(null, 'kai'), null);
  });

  test('an invite that went away unanswered is told; one that was taken back, answered or joined is not', () => {
    const invite = { id: 'iv-1', partyId: 'pt-1', person: { id: 'mara', displayName: 'Mara' }, expiresAt: 1 };
    const before = partyOf([member('kai', 0)], { invites: [invite] });
    const gone = partyOf([member('kai', 0)]);
    assert.equal(expiredLine(before, gone), 'Mara did not answer. Invite again.');
    assert.equal(expiredLine(before, gone, ['iv-1']), '', 'the host took it back');
    assert.equal(expiredLine(before, partyOf([member('kai', 0), member('mara', 1)])), '', 'she joined');
    assert.equal(expiredLine(before, null), '');
    assert.equal(expiredLine(null, gone), '');
    assert.equal(expiredLine(before, { ...gone, id: 'pt-2' }), '', 'another party');
  });

  test('an emote is new once, by its number', () => {
    const party = partyOf([member('kai', 0)], { emote: { seq: 3, from: 'rook', emote: 'pump' } });
    assert.deepEqual(newEmote(party, 2), { seq: 3, from: 'rook', emote: 'pump' });
    assert.equal(newEmote(party, 3), null);
    assert.equal(newEmote(partyOf([member('kai', 0)]), 0), null);
    assert.equal(newEmote(null, 0), null);
  });
});

describe('a partner\'s look is untrusted', () => {
  test('it is allowed when the roster allows every part of it', () => {
    assert.equal(validPartnerLook(RED, ROSTER), true);
    assert.equal(validPartnerLook(BLUE, ROSTER), true);
  });

  test('nothing else is: a part off the roster, sliders out of range, not an object, a thing that throws', () => {
    for (const bad of [null, undefined, 'look', 7, [], { ...RED, model: 'Character_Fake' }, { ...RED, shorts: '#123456' }, { ...RED, height: 'NaN' },
      { ...RED, shape: { arms: 99 } }, { ...RED, shape: 'big' }]) {
      assert.equal(validPartnerLook(bad, ROSTER), false, JSON.stringify(bad));
    }
    const trap = new Proxy({}, { get() { throw new Error('boom'); }, has() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); } });
    assert.equal(validPartnerLook(trap, ROSTER), false);
  });
});

describe('what the gym remembers', () => {
  const store = (initial = null) => {
    const data = new Map(initial === null ? [] : [[GYM_KEY, initial]]);
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  };

  test('closed by default, and open once it was saved open', () => {
    assert.deepEqual(loadGymState(store()), { version: 1, friendsOpen: false });
    const s = store();
    assert.equal(saveGymState({ friendsOpen: true }, s), true);
    assert.equal(s.data.get(GYM_KEY), '{"version":1,"friendsOpen":true}');
    assert.deepEqual(loadGymState(s), { version: 1, friendsOpen: true });
  });

  test('another version, broken text, a wrong type and a blocked browser all mean closed', () => {
    for (const raw of ['{"version":2,"friendsOpen":true}', '{nope', '"open"', '{"version":1,"friendsOpen":"yes"}', 'null']) {
      assert.equal(loadGymState(store(raw)).friendsOpen, false, raw);
    }
    const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
    assert.equal(loadGymState(blocked).friendsOpen, false);
    assert.equal(saveGymState({ friendsOpen: true }, blocked), false);
    assert.equal(loadGymState(null).friendsOpen, false);
  });
});
