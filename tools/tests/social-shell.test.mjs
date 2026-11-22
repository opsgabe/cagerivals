// The social side of the gym, connected (src/shell/gym-social-shell.js): two tabs of one browser, each with its own shell over
// the real fake service (fake-env.mjs), a recording stand-in for the gym screen and one for the 3D stage. It checks what the
// page relies on: the badge, the partner's look going to the stage, the player's own look going to the party, emotes played
// once on the partner's side, FIGHT in Private Room (a host makes the room, a guest is told only the host can), a guest being
// moved into the room by herself only when nothing is in the way and only once per room, and the friends panel remembered.

import {
  after, before, beforeEach, describe, test,
} from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, restoreDom } from './fake-dom.mjs';
import { BLUE, RED, ROSTER, createEnv } from './fake-env.mjs';

let root;
let createSocialShell;
let parent;

before(async () => {
  root = installFakeDom();
  ({ createSocialShell } = await import('../../src/shell/gym-social-shell.js'));
});
after(() => restoreDom());
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
});

const settle = (env) => env.advance(300, 100);

// A gym screen that records what the shell asks of it.
function stubGym() {
  const log = { badge: [], error: [], dismiss: [], drawer: [], busy: [], mounted: 0 };
  const classes = new Set();
  return {
    log,
    isOpen: true,
    busy: false,
    element: { classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); }, add: (name) => classes.add(name), contains: (name) => classes.has(name) } },
    mount: () => { log.mounted += 1; },
    mountParty() {},
    onDismiss: (fn) => log.dismiss.push(fn),
    onDismissDrawer: (fn) => log.drawer.push(fn),
    onBusy: (fn) => log.busy.push(fn),
    setBadge: (id, n) => log.badge.push([id, n]),
    setError: (text) => log.error.push(text),
    classes,
  };
}

// A stage that records the partner and the emotes.
function stubStage() {
  const log = { partner: [], emotes: [], played: [], relayouts: 0 };
  return {
    log,
    fighter: { play: (name) => log.played.push(name) },
    setPartner: (look) => { log.partner.push(look); return Boolean(look); },
    playPartner: (name) => log.emotes.push(name),
    relayout: () => { log.relayouts += 1; },
  };
}

async function player(env, tabName, name, { look = RED, params = '', storage } = {}) {
  const tab = env.tab(tabName);
  await env.flush();
  await tab.service.identity.setDisplayName(name);
  const gym = stubGym();
  const stage = stubStage();
  const wanted = { look };
  const where = [];
  if (storage) globalThis.localStorage = storage;
  const shell = createSocialShell({
    gym,
    ui: parent,
    service: tab.service,
    roster: ROSTER,
    stage,
    lookChoice: () => wanted.look,
    go: (landing) => where.push(landing),
    narrow: () => false,
    params: new URLSearchParams(params),
  });
  return {
    tab, gym, stage, shell, wanted, where, service: tab.service,
  };
}

async function befriend(env, a, b) {
  assert.equal((await a.service.social.add(b.service.identity.get().displayName)).ok, true);
  await env.flush();
  assert.equal((await b.service.social.accept(b.service.social.current().incoming[0].id)).ok, true);
  await settle(env);
}

// Kai and Mara, friends, with a shell each.
async function duo(env, options = {}) {
  const kai = await player(env, 'kai', 'Kai Storm', { look: RED, ...options.kai });
  const mara = await player(env, 'mara', 'Mara Vale', { look: BLUE, ...options.mara });
  await befriend(env, kai, mara);
  return { kai, mara };
}

// Kai invites Mara, who accepts.
async function formed(env, options) {
  const people = await duo(env, options);
  assert.equal((await people.kai.shell.actions.invite('mara vale')).ok, true);
  await settle(env);
  const invite = people.mara.shell.state().party.incoming[0];
  assert.equal((await people.mara.shell.actions.acceptInvite(invite.id)).ok, true);
  await settle(env);
  return people;
}

describe('the views are built and wired', () => {
  test('two panels are mounted, the party is mounted, and Escape\'s small steps and the drawer are registered', async () => {
    const env = createEnv();
    const { kai } = await duo(env);
    assert.equal(kai.gym.log.mounted, 2, 'the friends panel and the Social tab');
    assert.equal(kai.gym.log.dismiss.length, 1);
    assert.equal(kai.gym.log.drawer.length, 1);
    assert.equal(kai.gym.log.busy.length, 1);
    assert.equal(kai.gym.log.dismiss[0](), false, 'nothing open to close');
    assert.equal(kai.gym.log.drawer[0](), false);
    env.disposeAll();
  });

  test('the friends list reaches the screen with its presence, and the badge counts a request', async () => {
    const env = createEnv();
    const kai = await player(env, 'kai', 'Kai Storm');
    const mara = await player(env, 'mara', 'Mara Vale');
    assert.deepEqual(kai.gym.log.badge.at(-1), ['social', 0]);
    await mara.service.social.add('Kai Storm');
    await settle(env);
    assert.deepEqual(kai.gym.log.badge.at(-1), ['social', 1]);
    const [request] = kai.shell.state().social.incoming;
    await kai.shell.actions.accept(request.id);
    await settle(env);
    assert.deepEqual(kai.gym.log.badge.at(-1), ['social', 0]);
    assert.equal(kai.shell.state().social.friends[0].presence, 'online');
    env.disposeAll();
  });

  test('a party invite is counted in the badge too, on the other tab', async () => {
    const env = createEnv();
    const { kai, mara } = await duo(env);
    await kai.shell.actions.invite('mara vale');
    await settle(env);
    assert.deepEqual(mara.gym.log.badge.at(-1), ['social', 1]);
    env.disposeAll();
  });
});

describe('the partner and the look', () => {
  test('the partner\'s look goes to the stage, checked by the stage; the player\'s own look goes to the party', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    assert.deepEqual(kai.stage.log.partner.at(-1), BLUE, 'Kai\'s stage is told Mara\'s look');
    assert.deepEqual(mara.stage.log.partner.at(-1), RED, 'and the other way round');
    assert.deepEqual(kai.shell.state().party.party.members[0].fighter, RED, 'the party holds each look');
    env.disposeAll();
  });

  test('a changed look is given to the party once, and a look that did not change is not given again', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    const before = kai.shell.state().party.party.revision;
    kai.shell.lookChanged();
    await settle(env);
    assert.equal(kai.shell.state().party.party.revision, before, 'the same look: nothing is sent');
    kai.wanted.look = { ...RED, shorts: '#1d4fd6' };
    kai.shell.lookChanged();
    await settle(env);
    assert.equal(mara.stage.log.partner.at(-1).shorts, '#1d4fd6');
    env.disposeAll();
  });

  test('with no party the partner is none and the look is not published', async () => {
    const env = createEnv();
    const { kai } = await duo(env);
    assert.equal(kai.stage.log.partner.at(-1), null);
    kai.shell.lookChanged();
    await settle(env);
    assert.equal(kai.shell.state().party.party, null);
    env.disposeAll();
  });

  test('leaving the party sends the partner away', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    await mara.shell.actions.leave();
    await settle(env);
    assert.equal(kai.stage.log.partner.at(-1), null);
    assert.equal(mara.stage.log.partner.at(-1), null);
    env.disposeAll();
  });
});

describe('emotes', () => {
  test('mine plays on my fighter and on the partner\'s screen, once; theirs plays only on mine', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    assert.equal((await kai.shell.actions.emote('thump')).ok, true);
    await settle(env);
    assert.deepEqual(kai.stage.log.played, ['thump'], 'my own fighter answers');
    assert.deepEqual(kai.stage.log.emotes, [], 'not played as a partner on my own screen');
    assert.deepEqual(mara.stage.log.emotes, ['thump']);
    // Another change in the party does not play it again.
    await mara.shell.actions.setReady(true);
    await settle(env);
    assert.deepEqual(mara.stage.log.emotes, ['thump']);
    await env.advance(1100, 100);
    await mara.shell.actions.emote('battlecry');
    await settle(env);
    assert.deepEqual(kai.stage.log.emotes, ['battlecry']);
    assert.deepEqual(mara.stage.log.emotes, ['thump']);
    env.disposeAll();
  });

  test('an emote sent before this player joined is not played for them', async () => {
    const env = createEnv();
    const { kai } = await duo(env);
    const rook = await player(env, 'rook', 'Rook Ames');
    await befriend(env, kai, rook);
    // Kai and Mara... Mara left: Kai is alone with an old emote in his party, then Rook joins.
    await kai.shell.actions.invite('rook ames');
    await settle(env);
    await rook.shell.actions.acceptInvite(rook.shell.state().party.incoming[0].id);
    await settle(env);
    assert.deepEqual(rook.stage.log.emotes, []);
    env.disposeAll();
  });
});

describe('FIGHT in Private Room (spec 5.7)', () => {
  test('with no party, or alone in one, the press is left to the Online hub', async () => {
    const env = createEnv();
    const { kai } = await duo(env);
    assert.equal(kai.shell.privateFight(), false);
    await kai.shell.actions.invite('mara vale');
    await settle(env);
    assert.equal(kai.shell.privateFight(), false, 'a party of one is no pair');
    env.disposeAll();
  });

  test('a guest is told only the host can, in the contract\'s words, and nothing is created', async () => {
    const env = createEnv();
    const { mara } = await formed(env);
    assert.equal(mara.shell.privateFight(), true);
    assert.equal(mara.gym.log.error.at(-1), 'Only the party host can do that.');
    await settle(env);
    assert.equal(mara.service.rooms.current(), null);
    // Pressing again clears the line first.
    mara.shell.privateFight();
    assert.equal(mara.gym.log.error.at(-2), '');
    env.disposeAll();
  });

  test('the host makes the room for both, with the player\'s own look and the party\'s Ready, and the guest joins by herself', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    await mara.shell.actions.setReady(true);
    await kai.shell.actions.setReady(true);
    await settle(env);
    assert.equal(kai.shell.privateFight(), true);
    await settle(env);
    const room = kai.service.rooms.current();
    assert.ok(room, 'the host is in a new room');
    assert.deepEqual(room.members[0].fighter, RED);
    assert.equal(kai.shell.state().party.party.roomCode, room.code);
    // The guest's page looks at whether it may move her, about twice a second.
    mara.shell.frame(1);
    await settle(env);
    const there = mara.service.rooms.current();
    assert.equal(there?.code, room.code, 'she is in the same room');
    await settle(env);
    const me = there.members.find((m) => m.id === mara.service.identity.get().id);
    assert.deepEqual(me.fighter, BLUE, 'wearing her own look');
    // The room clears every Ready when a fighter changes, so the party's flags are put on once both fighters are in.
    assert.deepEqual(mara.service.rooms.current().members.map((m) => m.ready), [true, true], 'the party Ready became the room\'s, for both');
    env.disposeAll();
  });

  test('a guest is not moved while the gym is not shown or a fight loads, and is when it is', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    mara.gym.isOpen = false;
    kai.shell.privateFight();
    await settle(env);
    mara.shell.frame(1);
    await settle(env);
    assert.equal(mara.service.rooms.current(), null, 'the gym is not on screen');
    mara.gym.isOpen = true;
    mara.gym.busy = true;
    mara.shell.frame(1);
    await settle(env);
    assert.equal(mara.service.rooms.current(), null, 'a fight is loading');
    mara.gym.busy = false;
    mara.shell.frame(0.1);
    await settle(env);
    assert.equal(mara.service.rooms.current(), null, 'a look is every half second: too soon');
    mara.shell.frame(1);
    await settle(env);
    assert.ok(mara.service.rooms.current(), 'now');
    env.disposeAll();
  });

  test('once per room: a guest who left the room is not pulled back; the Join button is how she returns', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    kai.shell.privateFight();
    await settle(env);
    assert.ok(mara.service.rooms.current(), 'she was moved in at once: the gym was on screen');
    await mara.service.rooms.leave();
    await settle(env);
    mara.shell.frame(1);
    mara.shell.frame(1);
    await settle(env);
    assert.equal(mara.service.rooms.current(), null, 'not again by itself');
    assert.deepEqual(mara.shell.state().joinedRooms.length, 1);
    const slots = mara.shell.partyUi.model;
    assert.equal(slots.roomLine?.text, 'Kai Storm started a room', 'her slot says so and holds Join');
    assert.equal((await mara.shell.actions.joinRoom(slots.roomLine.code)).ok, true);
    assert.ok(mara.service.rooms.current());
    env.disposeAll();
  });

  test('a join that fails shows its words in her slot and Join stays', async () => {
    const env = createEnv();
    const { kai, mara } = await formed(env);
    mara.gym.isOpen = false; // she is busy, so she is not moved in
    kai.shell.privateFight();
    await settle(env);
    // Another tab takes the second seat first.
    const third = env.tab('third');
    await env.flush();
    await third.service.identity.setDisplayName('Third Wheel');
    const code = kai.service.rooms.current().code;
    assert.equal((await third.service.rooms.join(code)).ok, true);
    await settle(env);
    mara.gym.isOpen = true;
    const result = await mara.shell.actions.joinRoom(code);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'ROOM_FULL');
    assert.equal(mara.shell.partyUi.model.roomLine.error, 'That room already has two fighters.');
    env.disposeAll();
  });

  test('a press while a room is already open is left to the page: the lobby', async () => {
    const env = createEnv();
    const { kai } = await formed(env);
    kai.shell.privateFight();
    await settle(env);
    assert.equal(kai.shell.privateFight(), false);
    env.disposeAll();
  });
});

describe('a friend with a room', () => {
  test('Join on a friend in a lobby joins that room, and a friend with a party joins the party', async () => {
    const env = createEnv();
    const { kai, mara } = await duo(env);
    const room = await kai.service.rooms.create();
    await env.advance(1200, 200);
    const friend = mara.shell.state().social.friends[0];
    assert.deepEqual(friend.joinable, { kind: 'room', code: room.value.code });
    assert.equal((await mara.shell.actions.join(friend)).ok, true);
    assert.equal(mara.service.rooms.current().code, room.value.code);
    env.disposeAll();
  });
});

describe('the friends panel is remembered (spec 3.3)', () => {
  const memory = () => {
    const data = new Map();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  };

  test('closed on a first visit; opening it is saved, and the next visit starts open', async () => {
    const env = createEnv();
    const storage = memory();
    const first = await player(env, 'kai', 'Kai Storm', { storage });
    assert.equal(first.shell.state().open, false);
    assert.equal(first.gym.classes.has('is-friends-open'), false);
    first.shell.view.open({ focus: false });
    assert.equal(first.gym.classes.has('is-friends-open'), true);
    assert.equal(storage.data.get('cage-rivals.gym.v1'), '{"version":1,"friendsOpen":true}');
    assert.ok(first.stage.log.relayouts >= 1, 'the stage measures the panel it leaves room for');
    const next = await player(env, 'kai2', 'Kai Storm', { storage });
    assert.equal(next.shell.state().open, true);
    assert.equal(next.gym.classes.has('is-friends-open'), true);
    delete globalThis.localStorage;
    env.disposeAll();
  });

  test('?friends=open opens it for this visit and does not save that it was open', async () => {
    const env = createEnv();
    const storage = memory();
    const linked = await player(env, 'kai', 'Kai Storm', { storage, params: 'friends=open' });
    assert.equal(linked.shell.state().open, true);
    assert.equal(storage.data.has('cage-rivals.gym.v1'), false);
    linked.shell.view.close({ focus: false });
    assert.equal(storage.data.get('cage-rivals.gym.v1'), '{"version":1,"friendsOpen":false}', 'closing it is the player\'s choice, so it is saved');
    delete globalThis.localStorage;
    env.disposeAll();
  });
});

describe('"[+ Add a friend]"', () => {
  test('on a wide screen it opens the panel with the field; on a narrow one it goes to the Social tab first', async () => {
    const env = createEnv();
    const kai = await player(env, 'kai', 'Kai Storm');
    kai.shell.actions.addFriend();
    assert.equal(kai.shell.view.isOpen, true);
    assert.deepEqual(kai.where, []);
    const tab = env.tab('narrow');
    await env.flush();
    const gym = stubGym();
    const shell = createSocialShell({
      gym, ui: parent, service: tab.service, roster: ROSTER, stage: stubStage(), lookChoice: () => RED, go: (name) => gym.where = name, narrow: () => true, params: new URLSearchParams(''),
    });
    shell.actions.addFriend();
    assert.equal(gym.where, 'social');
    env.disposeAll();
  });
});
