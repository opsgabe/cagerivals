// The home hub (src/ui/home.js) built in a fake page: the whole DOM tree is written out as text for each state a
// player can reach and compared with the saved copy in tools/tests/snapshots/ui-home.txt. These guard against any
// change to what the hub looks like or says while its code is moved around (the shared kit in src/ui/kit.js).
// Run `UPDATE_SNAPSHOTS=1 node --test tools/tests/ui-home.test.mjs` only for a change to the hub that is meant.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  describeFocus, findByClass, fire, installFakeDom, restoreDom, serializeTree,
} from './fake-dom.mjs';
import { createSnapshots } from './snapshot.mjs';

let root;
let createHome;
let parent;
const snaps = createSnapshots('ui-home');

before(async () => {
  root = installFakeDom();
  ({ createHome } = await import('../../src/ui/home.js'));
});
after(() => {
  snaps.finish();
  restoreDom();
});
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
  document.activeElement = root;
});

// The whole page, or just the part named by `within` (a class) for states that only change one corner of it.
const look = (state, within) => {
  const node = within ? findByClass(parent, within) : parent;
  assert.ok(node, `no element with class ${within}`);
  snaps.check(state, `${describeFocus()}\n${serializeTree(node)}`);
};
const click = (node) => fire(node, 'click');
const byText = (text) => {
  const hit = [];
  (function walk(n) { if (n.tagName === 'button' && n.textContent.startsWith(text)) hit.push(n); n.children.forEach(walk); })(parent);
  assert.equal(hit.length, 1, `one button starting with "${text}"`);
  return hit[0];
};
const named = { displayName: 'Kai' };

describe('home hub, looks', () => {
  test('hidden, before show()', () => {
    createHome(parent, { gameVersion: '0.2.0' });
    look('hidden');
  });

  test('shown, nothing set yet', () => {
    const home = createHome(parent, { gameVersion: '0.2.0' });
    home.show();
    look('default');
  });

  test('no version given', () => {
    const home = createHome(parent);
    home.show();
    look('no version', 'cr-home-strip');
  });

  test('name, record and matchup', () => {
    const home = createHome(parent, { gameVersion: '0.2.0' });
    home.setIdentity(named);
    home.setRecord('4-1-0');
    home.setMatchup({ red: 'Male 34', blue: 'Male 45' });
    home.show();
    look('named with record');
  });

  test('a record that is not wins-losses-draws is hidden, and so is one cleared', () => {
    const home = createHome(parent);
    home.setIdentity(named);
    home.setRecord('4-1-0');
    home.setRecord('4-1');
    home.show();
    look('bad record', 'cr-home-identity');
    home.setRecord('2-0-1');
    home.setRecord('');
    look('record cleared', 'cr-home-identity');
  });

  test('a name with spaces is trimmed and an empty one asks for a name', () => {
    const home = createHome(parent);
    home.setIdentity({ displayName: '  Kai Storm ' });
    home.show();
    look('name trimmed', 'cr-home-identity');
    home.setIdentity({ displayName: '   ' });
    look('name emptied', 'cr-home-identity');
  });

  test('connection strip, every kind', () => {
    const home = createHome(parent, { gameVersion: '0.2.0' });
    home.show();
    for (const kind of ['local', 'online', 'connecting', 'offline', 'error', 'nonsense']) {
      home.setStatus({ kind, text: `Line for ${kind}` });
      look(`status ${kind}`, 'cr-home-strip');
    }
    home.setStatus({ kind: 'online', text: '' });
    look('status without text', 'cr-home-strip');
    home.setStatus();
    look('status reset', 'cr-home-strip');
  });

  test('room badge in each stage, then gone', () => {
    const home = createHome(parent, { gameVersion: '0.2.0' });
    home.setIdentity(named);
    home.show();
    const rooms = [
      ['lobby', { code: 'ABC234', status: 'lobby', match: null }],
      ['fight loading', { code: 'ABC234', status: 'match', match: { status: 'loading' } }],
      ['fight on', { code: 'ABC234', status: 'match', match: { status: 'active' } }],
      ['fight over', { code: 'ABC234', status: 'match', match: { status: 'completed' } }],
    ];
    for (const [name, room] of rooms) {
      home.setRoomBadge(room);
      look(`room ${name}`, 'cr-home-room');
    }
    home.setRoomBadge({ code: 'ABC234', status: 'closed', match: null });
    look('room closed', 'cr-home-room');
    home.setRoomBadge(null);
    look('room none', 'cr-home-room');
  });

  test('a room badge that goes while its button has focus hands focus on', () => {
    const home = createHome(parent);
    home.show();
    home.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    byText('Return to room').focus();
    assert.equal(describeFocus(), 'focus: button.cr-btn.cr-home-room-return');
    home.setRoomBadge(null);
    look('room badge gone with focus', 'cr-home-room');
  });

  test('busy, with and without a label, then free again', () => {
    const home = createHome(parent);
    home.show();
    home.setBusy(true, 'LOADING...');
    look('busy loading', 'cr-home-play');
    home.setBusy(true);
    look('busy no label', 'cr-home-play');
    home.setBusy(false);
    look('busy over', 'cr-home-play');
  });

  test('error with retry, without retry, cleared', () => {
    const home = createHome(parent);
    home.show();
    home.setError('Could not load fighters: Character_Male_45.fbx was not found (404).', { retry: true });
    look('error retry', 'cr-home-play');
    home.setError('Something else went wrong.');
    look('error no retry', 'cr-home-play');
    home.setError('Again.', { retry: true });
    byText('Try again').focus();
    home.setError('');
    look('error cleared with focus on retry', 'cr-home-play');
  });

  test('show() puts focus on Quick fight, or on the button given', () => {
    const home = createHome(parent);
    home.show();
    look('focus on quick fight', 'cr-home-play');
    home.hide();
    look('hidden again', 'cr-home');
    home.show(byText('Settings'));
    look('focus on settings', 'cr-home-more');
    home.hide();
    home.setRoomBadge(null);
    home.show(byText('Return to room'));
    look('focus target hidden falls back', 'cr-home-room');
  });

  test('the two ids that tie a name to its labels differ between two homes', () => {
    createHome(parent);
    createHome(parent);
    const ids = [];
    (function walk(n) { if (n.id) ids.push(n.id); n.children.forEach(walk); })(parent);
    assert.equal(new Set(ids).size, ids.length, 'every id on the page is unique');
    assert.ok(ids.length >= 10);
  });
});

describe('home hub, behaviour', () => {
  test('every live button reports itself to its listeners', () => {
    const home = createHome(parent);
    home.show();
    const seen = [];
    const log = (name) => (...args) => seen.push([name, ...args.map((a) => a?.textContent ?? a)]);
    home.onQuickFight(log('quick'));
    home.onChooseFighters(log('choose'));
    home.onOnline(log('online'));
    home.onTour(log('tour'));
    home.onSettings(log('settings'));
    home.onControls(log('controls'));
    home.onEditName(log('edit'));
    home.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    home.onReturnToRoom(log('return'));
    home.setError('Oops', { retry: true });
    home.onRetry(log('retry'));
    for (const label of ['Quick fight', 'Choose fighters', 'Online', 'Arena tour', 'Settings', 'Controls', 'Set name', 'Return to room', 'Try again']) {
      click(byText(label));
    }
    assert.deepEqual(seen.map(([name]) => name), [
      'quick', 'choose', 'online', 'tour', 'settings', 'controls', 'edit', 'return', 'retry',
    ]);
    // Each callback is handed the clicked button, for focus to return to.
    assert.deepEqual(seen.map(([, text]) => text), [
      'Quick fight', 'Choose fighters', 'OnlinePrivate room with a code. Fight a friend.', 'Arena tour', 'Settings', 'Controls',
      'Set name', 'Return to room', 'Try again',
    ]);
  });

  test('a tile that is not built yet reports its name and button to onUnavailable', () => {
    const home = createHome(parent);
    home.show();
    const seen = [];
    home.onUnavailable((name, node) => seen.push([name, node.getAttribute('aria-label')]));
    for (const label of ['Customize', 'Gym', 'Career', 'Profile', 'Rewards']) click(byText(label));
    assert.deepEqual(seen, [
      ['Customize', 'Customize, coming later'], ['Gym', 'Gym, coming later'], ['Career', 'Career, coming later'],
      ['Profile', 'Profile, coming later'], ['Rewards', 'Rewards, coming later'],
    ]);
  });

  test('clicks are ignored while busy and while hidden', () => {
    const home = createHome(parent);
    let count = 0;
    home.onQuickFight(() => { count += 1; });
    click(byText('Quick fight'));
    assert.equal(count, 0, 'hidden');
    home.show();
    home.setBusy(true, 'LOADING...');
    click(byText('LOADING...'));
    assert.equal(count, 0, 'busy');
    home.setBusy(false);
    click(byText('Quick fight'));
    assert.equal(count, 1);
  });

  test('a listener can be removed, and one that removes itself does not skip the next', () => {
    const home = createHome(parent);
    home.show();
    const calls = [];
    const off = home.onQuickFight(() => { calls.push('a'); off(); });
    home.onQuickFight(() => calls.push('b'));
    click(byText('Quick fight'));
    click(byText('Quick fight'));
    assert.deepEqual(calls, ['a', 'b', 'b']);
  });

  test('isOpen follows show and hide', () => {
    const home = createHome(parent);
    assert.equal(home.isOpen, false);
    home.show();
    assert.equal(home.isOpen, true);
    home.hide();
    assert.equal(home.isOpen, false);
  });
});
