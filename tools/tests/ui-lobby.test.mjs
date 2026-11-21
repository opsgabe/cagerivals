// The private lobby (src/ui/lobby.js) built in a fake page and written out as text for each room state a player can
// reach, compared with tools/tests/snapshots/ui-lobby.txt. The rooms are made up the way tools/preview/scenes/lobby.js
// makes them, and a second group is driven by the local fake service, wired the way src/main.js wires it.
// See ui-home.test.mjs for what these snapshots are for. Run `UPDATE_SNAPSHOTS=1 node --test
// tools/tests/ui-lobby.test.mjs` only for a change to the lobby that is meant.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { defaultRules } from '../../src/services/contract.js';
import { createEnv, ROSTER as SERVICE_ROSTER } from './fake-env.mjs';
import {
  describeFocus, findByClass, fire, installFakeDom, restoreDom, serializeTree,
} from './fake-dom.mjs';
import { createSnapshots } from './snapshot.mjs';

const NOW = Date.UTC(2026, 10, 19, 12, 0, 0);
// Three sliders keep the snapshots short; the section is the same code whatever the count.
const ROSTER = { ...SERVICE_ROSTER, shape: ['build', 'arms', 'legs'] };

let root;
let createLobby;
let parent;
const snaps = createSnapshots('ui-lobby');
const realLocaleTime = Date.prototype.toLocaleTimeString;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const realWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

before(async () => {
  root = installFakeDom();
  // The expiry line writes a clock time in the machine's own language and zone; make it the same everywhere.
  Date.prototype.toLocaleTimeString = function stub() { return this.toISOString().slice(11, 16); };
  Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64' }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: { innerHeight: 800 }, configurable: true, writable: true });
  ({ createLobby } = await import('../../src/ui/lobby.js'));
});
after(() => {
  snaps.finish();
  Date.prototype.toLocaleTimeString = realLocaleTime;
  for (const [name, descriptor] of [['navigator', realNavigator], ['window', realWindow]]) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  }
  restoreDom();
});
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
  document.activeElement = root;
});

// The whole page, or only the parts named by `within` (one class or a list) for states that change one corner of it.
const serializeWithin = (within) => [].concat(within ?? []).map((name) => {
  const node = findByClass(parent, name);
  assert.ok(node, `no element with class ${name}`);
  return serializeTree(node);
}).join('') || serializeTree(parent);
const look = (state, within) => snaps.check(state, `${describeFocus()}\n${serializeWithin(within)}`);

function member(id, name, corner, extra = {}) {
  return {
    id, displayName: name, corner, fighter: { ...ROSTER.defaults[corner === 'red' ? 0 : 1] }, ready: false, loaded: false,
    connection: 'connected', graceEndsAt: null, pingMs: null, isPractice: false, ...extra,
  };
}

// A made-up room for each state; returns { room, selfId }.
function roomFor(show) {
  const host = member('p-host', 'Kai', 'red', { pingMs: 34 });
  const guest = member('p-guest', 'Rowan_Blue', 'blue', { pingMs: 92 });
  const base = {
    code: 'HKX4M7', revision: 5, status: 'lobby', hostId: host.id, gameVersion: '0.2.0', rules: defaultRules(),
    members: [host, guest], match: null, rematchVotes: [], expiresAt: NOW + 30 * 60000, notice: null,
  };
  switch (show) {
    case 'empty': return { room: { ...base, members: [host] }, selfId: host.id };
    case 'both-ready': host.ready = true; guest.ready = true; return { room: base, selfId: host.id };
    case 'reconnecting':
      guest.connection = 'reconnecting';
      guest.graceEndsAt = NOW + 14500;
      guest.pingMs = null;
      return { room: { ...base, notice: 'Rowan_Blue lost connection. Waiting 20 seconds for them.' }, selfId: host.id };
    case 'guest':
      host.ready = true;
      return { room: { ...base, rules: { ...base.rules, walkouts: false } }, selfId: guest.id };
    case 'invalid':
      guest.fighter.weight = 'Heavyweight';
      guest.ready = true;
      return { room: { ...base, rules: { ...base.rules, weightClass: 'matched' } }, selfId: host.id };
    case 'loading':
      host.ready = true; guest.ready = true; host.loaded = true;
      return {
        room: { ...base, status: 'match', match: { id: 'm1', status: 'loading', loadout: [host.fighter, guest.fighter], rules: base.rules, startAt: null, result: null } },
        selfId: host.id,
      };
    case 'active':
      host.ready = true; guest.ready = true; host.loaded = true; guest.loaded = true;
      return {
        room: { ...base, status: 'match', match: { id: 'm1', status: 'active', loadout: [host.fighter, guest.fighter], rules: base.rules, startAt: NOW, result: null } },
        selfId: host.id,
      };
    case 'closed': return { room: { ...base, status: 'closed', notice: 'The host closed the room.' }, selfId: guest.id };
    case 'practice':
      guest.isPractice = true; guest.ready = true; guest.pingMs = null; guest.displayName = 'Practice partner';
      return { room: base, selfId: host.id };
    case 'one-ready':
    default: guest.ready = true; return { room: base, selfId: host.id };
  }
}

// Builds a lobby with timers under the test's control; `t` is the test context.
function build(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const lobby = createLobby(parent, { roster: ROSTER, now: () => NOW, ...options });
  t.after(() => lobby.dispose());
  return lobby;
}
const settle = (t, ms = 100) => t.mock.timers.tick(ms);
const find = (text) => {
  const hit = [];
  (function walk(n) { if (n.tagName === 'button' && n.textContent === text) hit.push(n); n.children.forEach(walk); })(parent);
  assert.equal(hit.length, 1, `one button "${text}"`);
  return hit[0];
};

describe('lobby, made-up rooms', () => {
  test('not rendered yet', (t) => {
    const lobby = build(t);
    look('before any room');
    lobby.show();
    look('shown with no room');
  });

  // Whole page for six states; the others only where they differ (the head, the cards, the buttons and rules).
  const SHOWN = {
    empty: null, 'one-ready': null, guest: null, invalid: null, loading: null, closed: null,
    'both-ready': 'cr-lobby-bottom',
    reconnecting: ['cr-lobby-notice', 'cr-lobby-cards'],
    active: ['cr-lobby-banner', 'cr-lobby-bottom'],
    practice: 'cr-lobby-cards',
  };
  for (const [state, within] of Object.entries(SHOWN)) {
    test(`room: ${state}`, (t) => {
      const lobby = build(t);
      const { room, selfId } = roomFor(state);
      lobby.render(room, { selfId, practiceAvailable: state === 'empty' });
      lobby.show();
      settle(t);
      look(`room ${state}`, within);
    });
  }

  test('the reconnect countdown ticks down by itself', (t) => {
    let nowMs = NOW;
    const lobby = build(t, { now: () => nowMs });
    const { room, selfId } = roomFor('reconnecting');
    lobby.render(room, { selfId });
    lobby.show();
    nowMs = NOW + 9000;
    settle(t, 500);
    look('countdown later', 'cr-lobby-cards');
  });

  test('the live region speaks each change once', (t) => {
    const lobby = build(t);
    const { room, selfId } = roomFor('one-ready');
    lobby.show();
    lobby.render(room, { selfId });
    settle(t);
    const guest = room.members[1];
    lobby.render({
      ...room, revision: 6, members: [room.members[0], { ...guest, ready: false }], notice: null,
    }, { selfId });
    settle(t);
    const lines = [];
    (function walk(n) { if (n.getAttribute?.('aria-live')) lines.push(n.textContent); n.children.forEach(walk); })(parent);
    assert.deepEqual(lines, ['Rowan_Blue is not ready.']);
  });

  test('a stale snapshot is ignored, a newer one shown', (t) => {
    const lobby = build(t);
    const { room, selfId } = roomFor('one-ready');
    lobby.render({ ...room, revision: 9 }, { selfId });
    lobby.show();
    lobby.render({ ...room, revision: 8, hostId: 'someone' }, { selfId });
    look('stale ignored', 'cr-lobby-head');
    assert.equal(lobby.room.revision, 9);
    lobby.render({ ...room, code: 'QWE346', revision: 1 }, { selfId });
    look('other room replaces', 'cr-lobby-head');
  });

  test('a command in flight, and its error', (t) => {
    const lobby = build(t);
    const { room, selfId } = roomFor('both-ready');
    lobby.render(room, { selfId });
    lobby.show();
    lobby.setBusy('start');
    look('busy start', 'cr-lobby-actions');
    lobby.setBusy('ready');
    look('busy ready', 'cr-lobby-actions');
    lobby.setBusy(null);
    lobby.setError('The room is full. Ask the host for a new code.');
    look('error shown', 'cr-lobby-actions');
    lobby.setError('');
    look('error cleared', 'cr-lobby-actions');
  });

  test('hide and show again, then dispose', (t) => {
    const lobby = build(t);
    const { room, selfId } = roomFor('one-ready');
    lobby.render(room, { selfId });
    lobby.show();
    lobby.hide();
    assert.equal(lobby.isOpen, false);
    look('hidden after show', 'cr-lobby-bottom');
    lobby.show();
    lobby.dispose();
    look('after dispose');
  });
});

describe('lobby, behaviour', () => {
  test('every control reports to its listener, with its argument', (t) => {
    const lobby = build(t);
    const seen = [];
    lobby.onReadyChange((ready) => seen.push(['ready', ready]));
    lobby.onStart((node) => seen.push(['start', node.textContent]));
    lobby.onPractice((node) => seen.push(['practice', node.textContent]));
    lobby.onLeave((node) => seen.push(['leave', node.textContent]));
    lobby.onFighterChange((choice) => seen.push(['fighter', choice.weight, choice.model]));
    lobby.onRulesChange((patch) => seen.push(['rules', patch]));
    const { room, selfId } = roomFor('empty');
    lobby.render({ ...room, members: [{ ...room.members[0] }] }, { selfId, practiceAvailable: true });
    lobby.show();
    find('Ready up').click();
    find('Add practice partner').click();
    find('Leave room').click();
    lobby.back();
    // A picker, a select rule, a switch rule.
    const select = (id) => {
      let hit;
      (function walk(n) { if (n.tagName === 'select' && n.id.endsWith(id)) hit = n; n.children.forEach(walk); })(parent);
      assert.ok(hit, id);
      return hit;
    };
    select('-pick-weight').value = 'Heavyweight';
    fire(select('-pick-weight'), 'change');
    select('-rule-rounds').value = '5';
    fire(select('-rule-rounds'), 'change');
    let walkouts;
    (function walk(n) { if (n.getAttribute?.('role') === 'switch') walkouts = n; n.children.forEach(walk); })(parent);
    walkouts.click();
    assert.deepEqual(seen, [
      ['ready', true], ['practice', 'Add practice partner'], ['leave', 'Leave room'], ['leave', 'Leave room'],
      ['fighter', 'Heavyweight', 'Character_Male_34'], ['rules', { rounds: 5 }], ['rules', { walkouts: false }],
    ]);
  });

  test('the body section sends a shape after its rest, and a preset at once', (t) => {
    const lobby = build(t);
    const sent = [];
    lobby.onFighterChange((choice) => sent.push(choice.shape ?? null));
    const { room, selfId } = roomFor('one-ready');
    lobby.render(room, { selfId });
    lobby.show();
    find('Heavy').click();
    assert.deepEqual(sent.map((s) => s?.build), [10], 'a preset is sent at once');
    find('Reset').click();
    assert.deepEqual(sent.at(-1), null);
  });

  test('constructor callbacks and removing a listener', (t) => {
    const calls = [];
    const lobby = build(t, { onLeave: () => calls.push('leave'), onReadyChange: () => calls.push('ready') });
    const { room, selfId } = roomFor('one-ready');
    lobby.render(room, { selfId });
    lobby.show();
    const off = lobby.onBack(() => calls.push('back'));
    lobby.back();
    off();
    lobby.back();
    find('Ready up').click();
    assert.deepEqual(calls, ['leave', 'back', 'leave', 'ready']);
  });

  test('Start fight reports, but not while the opponent is not ready', (t) => {
    const lobby = build(t);
    let starts = 0;
    lobby.onStart(() => { starts += 1; });
    const { room, selfId } = roomFor('one-ready');
    lobby.render({ ...room, members: room.members.map((m) => ({ ...m, ready: m.id === 'p-guest' })) }, { selfId });
    lobby.show();
    find('Start fight').click();
    assert.equal(starts, 0, 'host has not readied');
    lobby.render({ ...room, revision: 6, members: room.members.map((m) => ({ ...m, ready: true })) }, { selfId });
    find('Start fight').click();
    assert.equal(starts, 1);
  });

  test('copying: through the clipboard, and by hand when the browser refuses', async (t) => {
    const lobby = build(t);
    const { room, selfId } = roomFor('one-ready');
    lobby.render(room, { selfId });
    lobby.show();
    const written = [];
    Object.defineProperty(globalThis, 'navigator', {
      value: { platform: 'Linux x86_64', clipboard: { writeText: async (text) => { written.push(text); } } }, configurable: true, writable: true,
    });
    find('Copy code').click();
    await Promise.resolve(); await Promise.resolve();
    assert.deepEqual(written, ['HKX4M7']);
    look('copied code', 'cr-lobby-head');
    settle(t, 1700);
    Object.defineProperty(globalThis, 'navigator', {
      value: { platform: 'Linux x86_64', clipboard: { writeText: async () => { throw new Error('blocked'); } } }, configurable: true, writable: true,
    });
    find('Copy invite link').click();
    await Promise.resolve(); await Promise.resolve();
    look('copy blocked, by hand', 'cr-lobby-head');
    Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64' }, configurable: true, writable: true });
  });

  test('ids are unique across two lobbies', (t) => {
    for (let i = 0; i < 2; i += 1) {
      const lobby = createLobby(parent, { roster: ROSTER, now: () => NOW });
      t.after(() => lobby.dispose());
    }
    const ids = [];
    (function walk(n) { if (n.id) ids.push(n.id); n.children.forEach(walk); })(parent);
    assert.equal(new Set(ids).size, ids.length);
  });
});

// The lobby fed by the local fake service, wired the way src/main.js wires it: each callback runs a service command
// with the lobby busy, and every snapshot the service sends is handed to render().
describe('lobby, driven by the fake service', () => {
  // The room code is random; it is written as HKX4M7 so the snapshot does not depend on the service's random source.
  let code = '';
  const lookRoom = (state, within) => {
    const text = `${describeFocus()}\n${serializeWithin(within)}`;
    snaps.check(state, text.replaceAll(code, 'HKX4M7').replaceAll(code.split('').join(' '), 'H K X 4 M 7'));
  };

  async function wired(t) {
    const env = createEnv();
    t.after(() => env.disposeAll());
    const host = env.tab('host');
    const guest = env.tab('guest');
    // Names are chosen, not left to the service's random ones, so the snapshots do not move with its random source.
    assert.equal((await host.service.identity.setDisplayName('Kai')).ok, true);
    assert.equal((await guest.service.identity.setDisplayName('Rowan')).ok, true);
    const lobby = build(t, { now: () => env.clock.t });
    const selfId = host.service.identity.get().id;
    async function command(name, run) {
      lobby.setBusy(name);
      const result = await run();
      lobby.setBusy(null);
      if (!result.ok) lobby.setError(result.error.message);
      return result;
    }
    lobby.onFighterChange((choice) => command('fighter', () => host.service.rooms.setFighter(choice)));
    lobby.onReadyChange((ready) => command('ready', () => host.service.rooms.setReady(ready)));
    lobby.onRulesChange((patch) => command('rules', () => host.service.rooms.updateRules(patch)));
    lobby.onStart(() => command('start', () => host.service.rooms.start()));
    lobby.onPractice(() => command('practice', () => host.service.rooms.addPracticeGuest()));
    host.service.rooms.subscribe((room) => {
      if (room) lobby.render(room, { selfId, practiceAvailable: Boolean(host.service.capabilities?.practiceGuest) && room.hostId === selfId });
    });
    return { env, host, guest, lobby };
  }

  test('a new room, a guest joins, both ready, start', async (t) => {
    const { env, host, guest, lobby } = await wired(t);
    const created = await host.service.rooms.create();
    assert.equal(created.ok, true);
    code = created.value.code;
    await env.flush();
    lobby.show();
    settle(t);
    lookRoom('service: host alone', ['cr-lobby-cards', 'cr-lobby-bottom']);

    const joined = await guest.service.rooms.join(created.value.code);
    assert.equal(joined.ok, true);
    await guest.service.rooms.setFighter(SERVICE_ROSTER.defaults[1]);
    await host.service.rooms.setFighter(SERVICE_ROSTER.defaults[0]);
    await env.flush();
    settle(t);
    lookRoom('service: guest joined', ['cr-lobby-notice', 'cr-lobby-cards', 'cr-lobby-bottom']);

    find('Ready up').click();
    await env.flush();
    await guest.service.rooms.setReady(true);
    await env.flush();
    settle(t);
    lookRoom('service: both ready', ['cr-lobby-cards', 'cr-lobby-bottom']);

    find('Start fight').click();
    await env.flush();
    settle(t);
    lookRoom('service: loading', ['cr-lobby-banner', 'cr-lobby-cards', 'cr-lobby-bottom']);
  });

  test('the host changes a rule and ready is cleared', async (t) => {
    const { env, host, guest, lobby } = await wired(t);
    const created = await host.service.rooms.create();
    code = created.value.code;
    await env.flush();
    await guest.service.rooms.join(created.value.code);
    await host.service.rooms.setFighter(SERVICE_ROSTER.defaults[0]);
    await guest.service.rooms.setFighter(SERVICE_ROSTER.defaults[1]);
    await host.service.rooms.setReady(true);
    await guest.service.rooms.setReady(true);
    await env.flush();
    lobby.show();
    let select;
    (function walk(n) { if (n.tagName === 'select' && n.id.endsWith('-rule-rounds')) select = n; n.children.forEach(walk); })(parent);
    select.value = '5';
    fire(select, 'change');
    await env.flush();
    settle(t);
    lookRoom('service: rules changed', ['cr-lobby-notice', 'cr-lobby-bottom']);
  });
});
