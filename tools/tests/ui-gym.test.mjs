// The Gym screen (src/ui/gym.js) built in a fake page: the whole DOM tree is written out as text for each state a
// player can reach and compared with the saved copy in tools/tests/snapshots/ui-gym.txt, then its behaviour is driven
// (the mode selector, FIGHT, Match options, the profile menu, Taunt, busy and error) and what it must never say or do is
// checked. The top bar has its own file, ui-gym-topbar.test.mjs. Run `UPDATE_SNAPSHOTS=1 node --test tools/tests/ui-gym.test.mjs` only for a change to the screen that is meant.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  describeFocus, findByClass, fire, installFakeDom, restoreDom, serializeTree,
} from './fake-dom.mjs';
import { createSnapshots } from './snapshot.mjs';

let root;
let createGym;
let gymFeatures;
let parent;
const snaps = createSnapshots('ui-gym');

before(async () => {
  root = installFakeDom();
  ({ createGym, gymFeatures } = await import('../../src/ui/gym.js'));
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
const key = (node, name, props = {}) => fire(node, 'keydown', { key: name, ...props });
const allNodes = (node = parent, out = []) => { out.push(node); node.children.forEach((c) => allNodes(c, out)); return out; };
const byClass = (name) => {
  const hit = allNodes().filter((n) => n.classList?.contains(name));
  assert.equal(hit.length, 1, `one element with class ${name}, found ${hit.length}`);
  return hit[0];
};
const buttonsWith = (text) => allNodes().filter((n) => n.tagName === 'button' && n.textContent.startsWith(text));
const named = { displayName: 'Kai' };
const made = () => {
  const gym = createGym(parent);
  gym.setIdentity(named);
  gym.setRecord('4-1-0');
  gym.setStatus({ kind: 'local', text: 'Local test mode: online rooms work between tabs on this device' });
  return gym;
};
const TABS = [
  { id: 'gym', label: 'Gym' }, { id: 'customize', label: 'Customize' }, { id: 'shop', label: 'Shop' },
  { id: 'career', label: 'Career' }, { id: 'social', label: 'Social' },
];

describe('gym, looks', () => {
  test('hidden, before show()', () => {
    createGym(parent);
    look('hidden');
  });

  test('shown, nothing set yet: the fighter is still loading and FIGHT has focus', () => {
    const gym = createGym(parent);
    gym.show();
    look('default');
  });

  test('name, record and status', () => {
    const gym = made();
    gym.show();
    gym.setFighterState('ready');
    look('named with record, fighter ready');
  });

  test('no name yet asks for one on the profile chip, and the fighter is called You', () => {
    const gym = createGym(parent);
    gym.setIdentity({});
    gym.show();
    look('no name', 'cr-gym-bar');
    assert.equal(byClass('cr-gym-caption-name').textContent, 'You');
    assert.equal(byClass('cr-gym-profile-name').textContent, 'Set name');
    assert.equal(buttonsWith('Set name').length, 2, 'the chip and the first item of its menu');

  });

  test('a name with spaces is trimmed and a bad record is hidden, then shown again', () => {
    const gym = createGym(parent);
    gym.setIdentity({ displayName: '  Kai Storm ' });
    gym.setRecord('4-1');
    gym.show();
    look('name trimmed, record not wins-losses-draws', 'cr-gym-profile');
    gym.setRecord('2-0-1');
    look('record shown', 'cr-gym-profile');
    gym.setRecord('');
    look('record cleared', 'cr-gym-profile');
  });

  test('connection status, every kind, always a word beside the dot', () => {
    const gym = createGym(parent);
    gym.show();
    for (const kind of ['local', 'online', 'connecting', 'offline', 'error', 'nonsense']) {
      gym.setStatus({ kind, text: `Line for ${kind}` });
      look(`status ${kind}`, 'cr-gym-status');
    }
    gym.setStatus({ kind: 'online', text: '' });
    look('status without text', 'cr-gym-status');
    gym.setStatus();
    look('status reset', 'cr-gym-status');
  });

  test('the top bar with five tabs, the second one selected', () => {
    const gym = made();
    gym.setTabs(TABS);
    gym.setTab('customize');
    gym.show();
    look('five tabs', 'cr-gym-bar');
  });

  test('room chip in each stage, then gone', () => {
    const gym = made();
    gym.show();
    const rooms = [
      ['lobby', { code: 'ABC234', status: 'lobby', match: null }],
      ['fight loading', { code: 'ABC234', status: 'match', match: { status: 'loading' } }],
      ['fight on', { code: 'ABC234', status: 'match', match: { status: 'active' } }],
      ['fight over', { code: 'ABC234', status: 'match', match: { status: 'completed' } }],
    ];
    for (const [name, room] of rooms) {
      gym.setRoomBadge(room);
      look(`room ${name}`, 'cr-gym-rail');
    }
    gym.setRoomBadge({ code: 'ABC234', status: 'closed', match: null });
    look('room closed', 'cr-gym-rail');
    gym.setRoomBadge(null);
    look('room none', 'cr-gym-rail');
  });

  test('Private Room selected, with and without a room', () => {
    const gym = made();
    gym.show();
    gym.setMode('private');
    look('private mode', 'cr-gym-rail');
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    look('private mode in a room', 'cr-gym-rail');
  });

  test('busy: FIGHT reads Loading... whatever words the page passes, then free again', () => {
    const gym = made();
    gym.show();
    gym.setBusy(true, 'Loading fighters...');
    look('busy with label');
    gym.setBusy(true);
    look('busy without label', 'cr-gym-rail');
    gym.setBusy(false);
    look('busy over', 'cr-gym-rail');
  });

  test('error with a retry button, without one, then cleared', () => {
    const gym = made();
    gym.show();
    gym.setError('Could not load fighters: Character_Male_45.fbx was not found (404).', { retry: true });
    look('error with retry');
    gym.setError('Something else went wrong.');
    look('error without retry', 'cr-gym-left');
    gym.setError('');
    look('error cleared', 'cr-gym-left');
  });

  test('the fighter note, in every state', () => {
    const gym = made();
    gym.show();
    for (const state of ['loading', 'slow', 'ready', 'failed', 'lost', 'nonsense']) {
      gym.setFighterState(state);
      look(`fighter ${state}`, 'cr-gym-caption');
    }
  });

  test('the whole tree has unique ids', () => {
    const gym = made();
    createGym(parent);
    gym.show();
    const ids = allNodes().map((n) => n.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, ids.join(', '));
  });
});

describe('gym, behaviour', () => {
  test('cold start: FIGHT has focus, so one Enter is a fight', () => {
    const gym = made();
    gym.show();
    assert.equal(describeFocus(), 'focus: button.cr-btn.cr-btn-primary.cr-gym-fight');
    const seen = [];
    gym.onFight((mode, button) => seen.push([mode, button]));
    click(byClass('cr-gym-fight'));
    assert.deepEqual(seen.map(([mode]) => mode), ['practice']);
    assert.equal(seen[0][1], byClass('cr-gym-fight'));
  });

  test('the mode is Practice at every start and a click on Private Room changes what FIGHT says and sends', () => {
    const gym = made();
    gym.show();
    assert.equal(gym.mode, 'practice');
    assert.equal(byClass('cr-gym-fightline').textContent, 'Practice: you vs CPU');
    const seen = [];
    gym.onFight((mode) => seen.push(mode));
    const [practice, privateRoom] = allNodes().filter((n) => n.dataset?.mode);
    click(privateRoom);
    assert.equal(gym.mode, 'private');
    assert.equal(privateRoom.getAttribute('aria-checked'), 'true');
    assert.equal(practice.getAttribute('aria-checked'), 'false');
    assert.equal(byClass('cr-gym-fightline').textContent, 'Private Room: make or join a room');
    click(byClass('cr-gym-fight'));
    assert.deepEqual(seen, ['private']);
  });

  test('a new gym starts in Practice again: the mode is not remembered', () => {
    made().setMode('private');
    const second = createGym(document.createElement('div'));
    assert.equal(second.mode, 'practice');
  });

  test('the mode radio group is one tab stop with arrows to move and Space or Enter to choose', () => {
    const gym = made();
    gym.show();
    const [practice, privateRoom] = allNodes().filter((n) => n.dataset?.mode);
    assert.equal(practice.tabIndex, 0);
    assert.equal(privateRoom.tabIndex, -1);
    practice.focus();
    key(practice, 'ArrowDown');
    assert.equal(document.activeElement, privateRoom);
    assert.equal(gym.mode, 'practice', 'arrows only move');
    key(privateRoom, ' ');
    assert.equal(gym.mode, 'private');
    assert.equal(privateRoom.tabIndex, 0);
    assert.equal(practice.tabIndex, -1);
    key(privateRoom, 'ArrowUp');
    assert.equal(document.activeElement, practice);
    key(practice, 'ArrowUp');
    assert.equal(document.activeElement, privateRoom, 'wraps');
    key(privateRoom, 'Enter');
    assert.equal(gym.mode, 'private');
  });

  test('Match options exists only in Practice and only without a room; the room chip takes its place', () => {
    const gym = made();
    gym.show();
    const options = byClass('cr-gym-options');
    const chip = byClass('cr-gym-room');
    assert.equal(options.hidden, false);
    assert.equal(chip.hidden, true);
    gym.setMode('private');
    assert.equal(options.hidden, true);
    assert.equal(chip.hidden, true, 'the row stays, empty');
    gym.setMode('practice');
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    assert.equal(options.hidden, true);
    assert.equal(chip.hidden, false);
    assert.equal(chip.textContent, 'Room ABC234A B C 2 3 4 (return), lobby', 'the code shown, then spelled out for a screen reader, then the stage');
  });

  test('Match options and the room chip send, and focus comes back to the one that was used', () => {
    const gym = made();
    gym.show();
    const seen = [];
    gym.onMatchOptions((button) => seen.push(['options', button]));
    gym.onReturnToRoom((button) => seen.push(['room', button]));
    click(byClass('cr-gym-options'));
    assert.equal(seen[0][0], 'options');
    gym.hide();
    gym.show();
    assert.equal(document.activeElement, byClass('cr-gym-options'), 'back on Match options');
    gym.hide();
    gym.show();
    assert.equal(document.activeElement, byClass('cr-gym-fight'), 'the memory is used once');
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    click(byClass('cr-gym-room'));
    assert.equal(seen[1][0], 'room');
    gym.hide();
    gym.show();
    assert.equal(document.activeElement, byClass('cr-gym-room'));
  });

  test('FIGHT in Private Room is remembered as the opener, a Practice fight is not', () => {
    const gym = made();
    gym.show();
    gym.setMode('private');
    click(byClass('cr-gym-fight'));
    gym.hide();
    byClass('cr-gym-chip').focus();
    gym.show();
    assert.equal(document.activeElement, byClass('cr-gym-fight'));
    gym.setMode('practice');
    click(byClass('cr-gym-options'));
    click(byClass('cr-gym-fight'));
    gym.hide();
    gym.show();
    assert.equal(document.activeElement, byClass('cr-gym-fight'), 'a fight forgets Match options');
  });

  test('show(target) focuses the target, and ignores one that is gone or disabled', () => {
    const gym = made();
    gym.show(byClass('cr-gym-settings'));
    assert.equal(document.activeElement, byClass('cr-gym-settings'));
    gym.hide();
    gym.setBusy(true);
    gym.show(byClass('cr-gym-settings'));
    assert.equal(document.activeElement, byClass('cr-gym-fight'), 'a locked control is not a landing place');
  });

  test('Escape does nothing in the gym: it stays shown, nothing is sent, focus stays', () => {
    const gym = made();
    gym.show();
    const sent = [];
    for (const name of ['onFight', 'onMatchOptions', 'onReturnToRoom', 'onEditName', 'onTour', 'onSettings', 'onControls', 'onRetry', 'onTaunt']) {
      gym[name](() => sent.push(name));
    }
    const before = describeFocus();
    key(byClass('cr-gym-fight'), 'Escape');
    key(byClass('cr-gym-caption'), 'Escape');
    assert.equal(gym.isOpen, true);
    assert.deepEqual(sent, []);
    assert.equal(describeFocus(), before);
  });

  test('Edit name, Controls and Arena tour are two clicks: the profile chip, then the item', () => {
    const gym = made();
    gym.show();
    const seen = [];
    gym.onEditName((b) => seen.push(['edit', b]));
    gym.onControls((b) => seen.push(['controls', b]));
    gym.onTour((b) => seen.push(['tour', b]));
    const chip = byClass('cr-gym-chip');
    for (const text of ['Edit name', 'Controls', 'Arena tour']) {
      click(chip);
      assert.equal(byClass('cr-gym-menu').hidden, false);
      click(buttonsWith(text)[0]);
      assert.equal(byClass('cr-gym-menu').hidden, true, `${text} closes the menu`);
    }
    assert.deepEqual(seen.map(([name]) => name), ['edit', 'controls', 'tour']);
    assert.ok(seen.every(([, b]) => b === chip), 'each gets the chip, for focus to return to');
  });

  test('Settings sends with its own button', () => {
    const gym = made();
    gym.show();
    const seen = [];
    gym.onSettings((b) => seen.push(b));
    click(byClass('cr-gym-settings'));
    assert.deepEqual(seen, [byClass('cr-gym-settings')]);
  });

  test('busy locks every control, FIGHT keeps its colour and shows the label, and a click does nothing', () => {
    const gym = made();
    gym.show();
    const seen = [];
    for (const name of ['onFight', 'onMatchOptions', 'onSettings', 'onTour']) gym[name](() => seen.push(name));
    gym.setBusy(true, 'Loading fighters...');
    const fight = byClass('cr-gym-fight');
    assert.equal(fight.textContent, 'Loading...', 'always the short word, so the button keeps its size');
    assert.equal(fight.getAttribute('aria-busy'), 'true');
    for (const name of ['cr-gym-fight', 'cr-gym-options', 'cr-gym-settings', 'cr-gym-chip']) {
      assert.equal(byClass(name).getAttribute('aria-disabled'), 'true', name);
      click(byClass(name));
    }
    assert.deepEqual(seen, []);
    gym.setBusy(false);
    assert.equal(fight.textContent, 'FIGHT');
    assert.equal(fight.hasAttribute('aria-busy'), false);
    assert.equal(byClass('cr-gym-options').hasAttribute('aria-disabled'), false);
  });

  test('busy closes an open menu', () => {
    const gym = made();
    gym.show();
    click(byClass('cr-gym-chip'));
    gym.setBusy(true);
    assert.equal(byClass('cr-gym-menu').hidden, true);
  });

  test('a click while hidden does nothing', () => {
    const gym = made();
    const seen = [];
    gym.onFight(() => seen.push('fight'));
    click(byClass('cr-gym-fight'));
    assert.deepEqual(seen, []);
  });

  test('an error with retry moves focus to Try again, which sends; clearing it hands focus back to FIGHT', () => {
    const gym = made();
    gym.show();
    const seen = [];
    gym.onRetry((b) => seen.push(b));
    gym.setError('The fight could not be loaded.', { retry: true });
    const retry = byClass('cr-gym-retry');
    assert.equal(document.activeElement, retry);
    assert.equal(byClass('cr-gym-error-text').getAttribute('role'), 'alert');
    click(retry);
    assert.deepEqual(seen, [retry]);
    gym.setError('');
    assert.equal(document.activeElement, byClass('cr-gym-fight'));
    assert.equal(retry.hidden, true);
  });

  test('the failed-fight message stands in the column above the rail, and its CSS lets it shrink and scroll under the bar', async () => {
    const gym = made();
    gym.show();
    gym.setError('The fight could not be loaded. '.repeat(20), { retry: true });
    const box = byClass('cr-gym-error');
    const left = byClass('cr-gym-left');
    assert.deepEqual(left.children.map((c) => c.className), ['cr-gym-error', 'cr-gym-rail']);
    assert.ok(box.parentNode === left);
    // The real layout is checked in a browser (tools/preview, show=errorlong); here the rules that make it hold are pinned.
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(new URL('../../src/ui/gym.css', import.meta.url), 'utf8');
    const rule = (selector) => css.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
    const errorRule = rule('.cr-gym-error');
    assert.match(errorRule, /overflow-y:\s*auto/);
    assert.match(errorRule, /min-height:\s*0/);
    assert.doesNotMatch(errorRule, /position:\s*absolute/);
    assert.match(rule('.cr-gym-left'), /top:\s*calc\(var\(--cr-gym-bar\)/);
  });

  test('Taunt is locked until the fighter is ready, says why in text, then sends', () => {
    const gym = made();
    gym.show();
    const taunt = byClass('cr-gym-taunt');
    const seen = [];
    gym.onTaunt(() => seen.push('taunt'));
    assert.equal(taunt.getAttribute('aria-disabled'), 'true');
    assert.ok(taunt.getAttribute('aria-describedby'));
    assert.equal(byClass('cr-gym-note').textContent, 'Getting your fighter ready.');
    click(taunt);
    assert.deepEqual(seen, []);
    gym.setFighterState('slow');
    assert.equal(byClass('cr-gym-note').textContent, 'Your fighter is still loading.');
    gym.setFighterState('ready');
    assert.equal(taunt.hasAttribute('aria-disabled'), false);
    assert.equal(byClass('cr-gym-note').textContent, '');
    click(taunt);
    assert.deepEqual(seen, ['taunt']);
    gym.setBusy(true);
    click(taunt);
    assert.deepEqual(seen, ['taunt'], 'not while a fight loads');
  });

  test('a fighter that could not be shown says so, offers Retry, keeps FIGHT and has no Taunt', () => {
    const gym = made();
    gym.show();
    const seen = [];
    gym.onFighterRetry(() => seen.push('retry'));
    gym.setFighterState('failed');
    assert.equal(byClass('cr-gym-note').textContent, 'Your fighter could not be shown. You can still fight.');
    assert.equal(byClass('cr-gym-taunt').hidden, true);
    click(allNodes().find((n) => n.classList?.contains('cr-gym-note-retry')));
    assert.deepEqual(seen, ['retry']);
    assert.equal(byClass('cr-gym-fight').getAttribute('aria-disabled'), null);
  });

  test('Retry for the fighter hands focus to FIGHT when it hides, so the next Enter still fights', () => {
    const gym = made();
    gym.show();
    gym.setFighterState('failed');
    const retry = byClass('cr-gym-note-retry');
    retry.focus();
    assert.ok(document.activeElement === retry, describeFocus());
    // What the page does on Retry: the stage goes back to loading at once, and Retry goes away.
    click(retry);
    gym.setFighterState('loading');
    assert.equal(retry.hidden, true);
    assert.equal(describeFocus(), 'focus: button.cr-btn.cr-btn-primary.cr-gym-fight');
  });

  test('a Taunt that has focus when the fighter fails hands focus to FIGHT, and a hidden control elsewhere keeps it', () => {
    const gym = made();
    gym.show();
    gym.setFighterState('ready');
    const taunt = byClass('cr-gym-taunt');
    taunt.focus();
    gym.setFighterState('failed');
    assert.equal(taunt.hidden, true);
    assert.equal(describeFocus(), 'focus: button.cr-btn.cr-btn-primary.cr-gym-fight');
    // Focus on something that stays is left alone.
    const chip = byClass('cr-gym-chip');
    chip.focus();
    gym.setFighterState('loading');
    assert.ok(document.activeElement === chip, describeFocus());
  });

  test('visibility is announced on show and on hide, once each', () => {
    const gym = made();
    const seen = [];
    const off = gym.onVisibility((v) => seen.push(v));
    gym.show();
    gym.show();
    gym.hide();
    gym.hide();
    assert.deepEqual(seen, [true, false]);
    off();
    gym.show();
    assert.deepEqual(seen, [true, false]);
  });

  test('hiding while a control has focus lets go of it', () => {
    const gym = made();
    gym.show();
    gym.hide();
    assert.notEqual(describeFocus().replace('focus: ', ''), 'button.cr-btn.cr-btn-primary.cr-gym-fight');
  });

  test('insets reports the bar and the caption in pixels from the top and from the bottom', () => {
    const gym = made();
    const real = globalThis.window;
    globalThis.window = { innerHeight: 500 };
    try {
      gym.show();
      // the fake page gives every element the box top 0, bottom 100: the bar is soft, and so is the stack under him (D63)
      // and 24 px of air are kept between his platform and the stack (D85)
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 });
    } finally {
      if (real) globalThis.window = real; else delete globalThis.window;
    }
  });

  test('insets: the stack starts at the higher of the name and the slots, and the column beside him at the more left of the two (D85)', () => {
    const real = globalThis.window;
    const realStyle = globalThis.getComputedStyle;
    globalThis.window = { innerHeight: 500, innerWidth: 900 };
    try {
      const gym = made();
      gym.show();
      const find = gym.element.querySelector;
      let party = null;
      gym.element.querySelector = (selector) => (selector.includes('cr-party-gym') ? { getBoundingClientRect: () => party } : find.call(gym.element, selector));
      globalThis.getComputedStyle = () => ({ getPropertyValue: () => ' below' });
      // The fake page puts the name at the top (0): a party row higher than that does not exist, one lower does not move the stack,
      // and one with no size (the tab does not draw it) is ignored.
      party = { top: -40, height: 56, left: 0, width: 200 };
      assert.equal(gym.insets().stack, 540, 'the slots start above the name: the stack starts there');
      party = { top: 60, height: 56, left: 0, width: 200 };
      assert.equal(gym.insets().stack, 500, 'the name is the higher');
      party = { top: -40, height: 0, left: 0, width: 0 };
      assert.equal(gym.insets().stack, 500, 'a row that is not drawn has no say');
      globalThis.getComputedStyle = () => ({ getPropertyValue: () => ' side' });
      party = { top: 60, height: 56, left: -30, width: 200 };
      assert.equal(gym.insets().right, 930, 'the column starts at the slots, which are further left than the name');
      party = { top: 60, height: 56, left: 70, width: 200 };
      assert.equal(gym.insets().right, 900, 'or at the name');
    } finally {
      if (real) globalThis.window = real; else delete globalThis.window;
      if (realStyle) globalThis.getComputedStyle = realStyle; else delete globalThis.getComputedStyle;
    }
  });

  test('the strings a player controls are text: a name with markup stays text', () => {
    const gym = createGym(parent);
    gym.setIdentity({ displayName: '<img src=x onerror=alert(1)>' });
    gym.show();
    const name = byClass('cr-gym-profile-name');
    assert.equal(name.textContent, '<img src=x onerror=alert(1)>');
    assert.equal(name.children.length, 1);
    assert.equal(name.children[0].tagName, '#text');
  });
});

describe('gym, a tab\'s panel, the caption and the notice', () => {
  const panelNode = () => {
    const node = document.createElement('div');
    node.className = 'test-panel';
    return node;
  };
  const withWindow = (fn) => {
    const real = globalThis.window;
    globalThis.window = { innerHeight: 500, innerWidth: 900 };
    try {
      fn();
    } finally {
      if (real) globalThis.window = real; else delete globalThis.window;
    }
  };

  test('the selected tab is on the root as data-tab, and a change of tab is announced once', () => {
    const gym = made();
    gym.setTabs(TABS);
    const seen = [];
    gym.onTabChange((id) => seen.push(id));
    assert.equal(parent.children[0].dataset.tab, 'gym');
    gym.setTab('customize');
    gym.setTab('customize');
    gym.setTab('nope');
    gym.setTab('gym');
    assert.deepEqual(seen, ['customize', 'gym']);
    assert.equal(parent.children[0].dataset.tab, 'gym');
  });

  test('a mounted panel goes in right after the top bar, so Tab reaches it after the bar and before the rail', () => {
    const gym = made();
    const node = panelNode();
    gym.mount(node, { insets: () => null });
    const kids = parent.children[0].children;
    assert.equal(kids[0].classList.contains('cr-gym-bar'), true);
    assert.equal(kids[1], node);
    assert.equal(kids[kids.length - 1].classList.contains('cr-gym-left'), true);
  });

  test('insets: where the name and the party stand decides what is soft: beside him takes no room, a sheet across the foot of a phone is hard (D63)', () => {
    const real = globalThis.getComputedStyle;
    const strip = (word) => { globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => (name === '--cr-gym-strip' ? ` ${word}` : '') }); };
    try {
      withWindow(() => {
        const gym = made();
        gym.show();
        strip('below');
        assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 });
        strip('side');
        // The fake page gives the rail's right edge 100 and the name's left edge 0 in a window 900 wide: he stands in the room between them.
        assert.deepEqual(gym.insets(), {
          bar: 100, stack: 0, air: 12, left: 100, right: 900,
        }, 'the stack stands beside him: no room under him is kept, but the room between the rail and it is his, with 12 px of air at the window\'s edge');
        strip('sheet');
        assert.deepEqual(gym.insets(), { top: 100, bottom: 500, air: 24 }, 'the sheet is the floor of his room and the bar is above it, both for certain');
        strip('nonsense');
        assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 }, 'a word it does not know is the default');
        globalThis.getComputedStyle = () => { throw new Error('no styles here'); };
        assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 }, 'a page that cannot say is the default');
      });
    } finally {
      if (real) globalThis.getComputedStyle = real; else delete globalThis.getComputedStyle;
    }
  });

  test('insets: with no panel, or a closed one, the soft bar and stack; with an open side panel the right, and the rail on the left', () => {
    withWindow(() => {
      const gym = made();
      gym.show();
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 });
      let taken = null;
      gym.mount(panelNode(), { insets: () => taken });
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 }, 'closed');
      taken = { right: 300, bottom: 0 };
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100, right: 300, left: 100 });
      taken = { right: 0, bottom: 650 };
      assert.deepEqual(gym.insets(), { top: 100, bottom: 650, air: 24 }, 'a sheet across the window takes room at the bottom only');
      taken = { right: 0, bottom: 300 };
      assert.deepEqual(gym.insets(), { top: 100, bottom: 300, air: 24 }, 'and is the floor of the fighter\'s room even where the caption is lower');
    });
  });

  test('insets: with a partner on a narrow screen the pair gets the room between the rail and the friends card (D74)', () => {
    withWindow(() => {
      const gym = made();
      gym.show();
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 }, 'alone: no side edge');
      gym.element.classList.add('has-partner');
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100, left: 108 }, 'the rail ends at 100 on the fake page, and 8 px of air');
      // The friends card is found by its class; its left edge at 700 of a 900 wide window leaves 200 + 8 on the right.
      const find = gym.element.querySelector;
      gym.element.querySelector = (selector) => (selector.includes('cr-soc-handle') ? { getBoundingClientRect: () => ({ left: 700 }) } : find.call(gym.element, selector));
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100, left: 108, right: 208 });
      // A wide screen keeps the shift of D65 instead, and a phone held upright (the sheet) keeps its hard edges.
      globalThis.window.innerWidth = 1366;
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 });
      globalThis.window.innerWidth = 900;
      const real = globalThis.getComputedStyle;
      globalThis.getComputedStyle = () => ({ getPropertyValue: () => 'sheet' });
      try {
        assert.deepEqual(gym.insets(), { top: 100, bottom: 500, air: 24 });
      } finally {
        if (real) globalThis.getComputedStyle = real; else delete globalThis.getComputedStyle;
      }
    });
  });

  test('the caption says what is previewed in place of the name, and the name comes back', () => {
    const gym = made();
    gym.show();
    const name = byClass('cr-gym-caption-name');
    assert.equal(name.textContent, 'Kai');
    gym.setCaption('Previewing: Blue shorts');
    assert.equal(name.textContent, 'Previewing: Blue shorts');
    gym.setIdentity({ displayName: 'Rook' });
    assert.equal(name.textContent, 'Previewing: Blue shorts', 'a rename does not end a preview');
    assert.equal(byClass('cr-gym-caption-row').classList.contains('is-captioned'), true);
    gym.setCaption('');
    assert.equal(name.textContent, 'Rook');
    assert.equal(byClass('cr-gym-caption-row').classList.contains('is-captioned'), false);
  });

  test('a caption with markup stays text', () => {
    const gym = made();
    gym.setCaption('<b>x</b>');
    const name = byClass('cr-gym-caption-name');
    assert.equal(name.children.length, 1);
    assert.equal(name.children[0].tagName, '#text');
  });

  test('the notice shows in the fighter\'s note row, goes by itself, and a fighter that is not ready has the row first', async () => {
    const gym = made();
    gym.show();
    gym.setFighterState('ready');
    const note = byClass('cr-gym-note');
    gym.setNotice('Your fighter now uses the body you set for online rooms.', 30);
    assert.equal(note.textContent, 'Your fighter now uses the body you set for online rooms.');
    await new Promise((resolve) => { setTimeout(resolve, 60); });
    assert.equal(note.textContent, '');
    gym.setNotice('Said while loading.', 1000);
    gym.setFighterState('failed');
    assert.equal(note.textContent, 'Your fighter could not be shown. You can still fight.');
    gym.setFighterState('ready');
    assert.equal(note.textContent, 'Said while loading.');
    gym.setNotice('');
    assert.equal(note.textContent, '');
  });

  test('onBusy tells a panel when a fight starts and stops loading', () => {
    const gym = made();
    const seen = [];
    gym.onBusy((busy) => seen.push(busy));
    gym.setBusy(true);
    gym.setBusy(false);
    assert.deepEqual(seen, [true, false]);
  });
});

describe('gym, what it must not say', () => {
  const text = (node) => allNodes(node).filter((n) => n.tagName === '#text').map((n) => n.textContent).join(' ');

  test('nothing in any state says Coming later, "not built yet" or a placeholder', () => {
    const gym = made();
    gym.show();
    const seen = new Set([text(parent)]);
    for (const state of ['loading', 'slow', 'failed', 'lost', 'ready']) {
      gym.setFighterState(state);
      seen.add(text(parent));
    }
    gym.setBusy(true, 'Loading fighters...');
    seen.add(text(parent));
    gym.setBusy(false);
    gym.setMode('private');
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    gym.setError('Could not load.', { retry: true });
    seen.add(text(parent));
    for (const all of seen) assert.doesNotMatch(all, /coming later|coming soon|not built|todo|lorem|placeholder/i);
  });

  test('one tab is no tab: the strip is not drawn, and no button is a dead end', () => {
    const gym = made();
    gym.setTabs([TABS[0]]);
    gym.show();
    assert.equal(byClass('cr-gym-tabs').hidden, true);
    assert.equal(gym.tabsShown, false);
    const dead = allNodes().filter((n) => n.tagName === 'button' && !n.hidden && !n.textContent && !n.getAttribute('aria-label'));
    assert.equal(dead.length, 0, 'every button has a name');
  });

  test('Quick Match and Ranked are absent, not disabled', () => {
    const gym = made();
    gym.show();
    assert.doesNotMatch(text(parent), /quick match|ranked/i);
    assert.equal(allNodes().filter((n) => n.dataset?.mode).map((n) => n.dataset.mode).join(), 'practice,private');
  });
});

describe('gym, the social parts (step 4)', () => {
  const withWindow = (fn) => {
    const real = globalThis.window;
    globalThis.window = { innerHeight: 500, innerWidth: 900 };
    try {
      fn();
    } finally {
      if (real) globalThis.window = real; else delete globalThis.window;
    }
  };

  test('gymFeatures: a part counts only with its flag and its namespace both, so a screen never checks one without the other', () => {
    const everything = {
      capabilities: { practiceGuest: true, quickMatch: false, social: 'local', party: true, wallet: true, inventory: true },
      social: {}, party: {}, wallet: {}, inventory: {},
    };
    assert.deepEqual(gymFeatures(everything), { social: 'local', party: true, wallet: true, inventory: true, quickMatch: false });
    assert.equal(gymFeatures({ ...everything, capabilities: { ...everything.capabilities, social: 'online' } }).social, 'online');
    // The flag without the namespace, and the namespace without the flag, are both off.
    assert.equal(gymFeatures({ ...everything, social: undefined }).social, 'none');
    assert.equal(gymFeatures({ ...everything, capabilities: { ...everything.capabilities, social: 'none' } }).social, 'none');
    assert.equal(gymFeatures({ ...everything, capabilities: { ...everything.capabilities, social: undefined } }).social, 'none');
    assert.equal(gymFeatures({ ...everything, capabilities: { ...everything.capabilities, social: 'everywhere' } }).social, 'none');
    assert.equal(gymFeatures({ ...everything, party: undefined }).party, false);
    assert.equal(gymFeatures({ ...everything, capabilities: { ...everything.capabilities, party: false } }).party, false);
    assert.equal(gymFeatures({ ...everything, social: undefined }).party, false, 'a party needs friends');
    assert.equal(gymFeatures({ ...everything, wallet: undefined }).wallet, false);
    assert.equal(gymFeatures({ ...everything, capabilities: { practiceGuest: true } }).wallet, false);
    assert.equal(gymFeatures({ capabilities: { practiceGuest: true }, inventory: {} }).inventory, true, 'inventory is on unless the service says off');
    assert.equal(gymFeatures({ capabilities: { inventory: false }, inventory: {} }).inventory, false);
    assert.deepEqual(gymFeatures(null), { social: 'none', party: false, wallet: false, inventory: false, quickMatch: false });
    assert.equal(gymFeatures({ capabilities: { quickMatch: true } }).quickMatch, true);
  });

  test('Escape\'s small steps: the profile menu first, then what a panel registered; the drawer is a layer of its own', () => {
    const gym = made();
    gym.show();
    const log = [];
    let menu = true;
    let drawer = true;
    gym.onDismiss(() => { log.push('menu'); const had = menu; menu = false; return had; });
    gym.onDismissDrawer(() => { log.push('drawer'); const had = drawer; drawer = false; return had; });
    assert.equal(gym.dismiss(), true);
    assert.deepEqual(log, ['menu']);
    assert.equal(gym.dismiss(), false);
    assert.equal(gym.dismissDrawer(), true);
    assert.equal(gym.dismissDrawer(), false);
    // The profile menu beats a registered step.
    click(byClass('cr-gym-chip'));
    assert.equal(gym.dismiss(), true);
    assert.deepEqual(log, ['menu', 'menu', 'drawer', 'drawer'], 'the registered step was not asked while the profile menu closed');
  });

  test('the party is mounted before the fighter\'s name, and marks the gym so its caption rises above it', () => {
    const gym = made();
    const slots = document.createElement('div');
    gym.mountParty(slots);
    const kids = parent.children[0].children;
    assert.equal(kids[kids.indexOf(slots) + 1].classList.contains('cr-gym-caption'), true);
    assert.equal(parent.children[0].classList.contains('has-party'), true);
  });

  test('several panels may be mounted: the first that is open speaks for the fighter\'s room', () => {
    withWindow(() => {
      const gym = made();
      gym.show();
      let first = null;
      let second = null;
      gym.mount(document.createElement('div'), { insets: () => first });
      gym.mount(document.createElement('div'), { insets: () => second });
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 24, reachLeft: 100 });
      second = { right: 200, bottom: 0 };
      assert.equal(gym.insets().right, 200);
      first = { right: 320, bottom: 0 };
      assert.equal(gym.insets().right, 320);
    });
  });

  test('the count on a tab is set through the gym, and the busy flag is readable', () => {
    const gym = made();
    gym.setTabs(TABS);
    gym.setBadge('social', 3);
    const tab = allNodes().find((n) => n.dataset?.tab === 'social' && n.tagName === 'button');
    assert.equal(tab.dataset.badge, '3');
    assert.equal(gym.busy, false);
    gym.setBusy(true);
    assert.equal(gym.busy, true);
  });
});

// The name and the party stand clear under (or beside) the hero's platform, in one row where there is the width (Lobby v2 repair,
// D85). The numbers come from the real page; this pins the style sheet's side of them, which no stand-in page can lay out.
describe('the name and party stack under the platform (D85)', () => {
  let css;
  before(async () => {
    const { readFileSync } = await import('node:fs');
    css = readFileSync(new URL('../../src/ui/gym-social.css', import.meta.url), 'utf8');
  });
  // The body of the first rule or media block that starts with `head`.
  const block = (head, after = '') => {
    const at = css.indexOf(head, after ? css.indexOf(after) : 0);
    assert.ok(at >= 0, `${head} is in the style sheet`);
    let depth = 0;
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) return css.slice(at, i + 1);
    }
    return css.slice(at);
  };

  test('from 1280 px the name plate and the two slots are one row, as tall as each other, on the same line', () => {
    const wide = block('@media (min-width: 1280px) {');
    assert.match(wide, /--cr-strip-w: calc\(var\(--cr-strip-plate\) \+ var\(--cr-space-2\) \+ 2 \* var\(--cr-soc-slot-w\) \+ var\(--cr-space-2\)\)/, 'the row is the plate, a gap and the two slots');
    assert.match(wide, /--cr-strip-left: calc\(50% \+ var\(--cr-hero-shift\) - var\(--cr-strip-w\) \/ 2\)/, 'centred on the hero, who stands right of the middle');
    assert.match(wide, /\.cr-gym-caption \{[^}]*bottom: var\(--cr-strip-bottom\);[^}]*left: var\(--cr-strip-left\);/);
    assert.match(wide, /\.cr-party-gym \{[^}]*bottom: var\(--cr-strip-bottom\);[^}]*left: calc\(var\(--cr-strip-left\) \+ var\(--cr-strip-plate\) \+ var\(--cr-space-2\)\);/, 'the slots start where the plate ends');
    assert.match(wide, /\.cr-gym-caption-row \{[^}]*min-height: var\(--cr-soc-slot-h\);/, 'the plate is as tall as the slots');
    assert.match(block('@media (min-width: 1280px) and (max-width: 1699px) {'), /--cr-soc-slot-h: 52px;/, 'a laptop row is 52 px, a 1700 px screen keeps its 72');
  });

  test('the row is not made for the friends drawer or the other tabs: the rules are for the Gym tab with the drawer shut', () => {
    const wide = block('@media (min-width: 1280px) {');
    for (const rule of wide.match(/\.cr-gym[^{]*\{/g)) assert.match(rule, /\[data-tab="gym"\]:not\(\.is-friends-open\)/, rule);
  });

  test('a phone held sideways: the column beside him is as wide as the two slots, so the room between the rail and it is what a platform needs', () => {
    const side = block('@media (max-height: 500px) and (orientation: landscape) {', 'A phone held sideways (844 x 390) has no room under a hero');
    const width = 'width: calc(2 * var(--cr-soc-slot-w) + var(--cr-space-2));';
    const names = side.match(/\.cr-gym-caption \{[^}]*\}/g) ?? [];
    assert.ok(names.some((rule) => rule.includes(width) && rule.includes('right: var(--cr-soc-edge)')), 'the name plate');
    assert.ok((side.match(/\.cr-party-gym \{[^}]*\}/g) ?? []).some((rule) => rule.includes(width) && rule.includes('right: var(--cr-soc-edge)')), 'the slots');
  });

  test('a phone held upright, alone: the plate and the one slot that is not "You" are one row 220 px above the foot (the sheet is 209), and with a partner the old two rows stay', () => {
    const upright = block('@media (max-width: 560px) and (orientation: portrait) {', 'A phone held upright: the rail is a sheet across the foot and the name and the party stand on it');
    assert.match(upright, /:not\(\.has-partner\) \.cr-gym-caption \{[^}]*bottom: calc\(220px \+ env\(safe-area-inset-bottom\)\);/);
    assert.match(upright, /:not\(\.has-partner\) \.cr-party-gym \{[^}]*bottom: calc\(220px \+ env\(safe-area-inset-bottom\)\);/);
    assert.match(upright, /:not\(\.has-partner\) \.cr-party-you:not\(\.cr-party-ready\) \{\s*display: none;/, 'the static "You" is the plate\'s name; the ready button stays');
    assert.match(upright, /data-text-size="large"\][^{]*\{\s*bottom: calc\(228px/, 'bigger type raises the row with the rail');
    assert.match(upright, /data-text-size="larger"\][^{]*\{\s*bottom: calc\(236px/);
  });
});
