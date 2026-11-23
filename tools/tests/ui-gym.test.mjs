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
import { QUICK_MATCH_FALLBACK_SECONDS } from '../../src/services/config.js';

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

  test('the reserved row is never a blank band: Quick Match and Private Room say what FIGHT does there, Practice has Match options, a room has its chip (D116)', () => {
    const gym = createGym(parent, { quickMatch: true });
    gym.show();
    const idle = byClass('cr-gym-idle');
    const said = () => idle.children.filter((n) => !n.classList?.contains('cr-gym-idle-dot'))[0].children;
    const words = (name) => said().find((n) => n.classList?.contains(name)).textContent;
    assert.equal(gym.mode, 'quick');
    assert.equal(idle.hidden, false, 'Quick Match, idle: the quiet line');
    assert.equal(words('cr-gym-idle-long'), 'If nobody answers');
    assert.equal(words('cr-gym-idle-desc'), 'CPU steps in after 8 s');
    assert.equal(words('cr-gym-idle-short'), 'CPU steps in after 8 s');
    const heard = said().find((n) => n.classList?.contains('cr-visually-hidden')).textContent;
    assert.equal(heard, 'If nobody answers, the CPU steps in after 8 seconds.', 'the sentence is said once, by the hidden run');
    for (const name of ['cr-gym-idle-long', 'cr-gym-idle-desc', 'cr-gym-idle-short']) {
      assert.equal(said().find((n) => n.classList?.contains(name)).getAttribute('aria-hidden'), 'true', `${name} is drawn, not read`);
    }
    assert.equal(byClass('cr-gym-options').hidden, true);
    gym.setMode('practice');
    assert.equal(idle.hidden, true, 'Practice: Match options has the row');
    assert.equal(byClass('cr-gym-options').hidden, false);
    gym.setMode('private');
    assert.equal(idle.hidden, false, 'Private Room, no room: what FIGHT does');
    assert.equal(words('cr-gym-idle-long'), 'A room of your own');
    assert.equal(words('cr-gym-idle-short'), 'Make or join a room');
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    assert.equal(idle.hidden, true, 'a room has its chip');
    assert.equal(byClass('cr-gym-room').hidden, false);
    gym.setRoomBadge(null);
    gym.setMode('quick');
    gym.setQuick({ status: 'searching', elapsed: '0:01', title: 'Looking', line: '', hint: '', honesty: '' });
    assert.equal(idle.hidden, true, 'a search has the row');
    gym.setQuick(null);
    assert.equal(idle.hidden, false, 'and gives it back');
  });

  test('the quiet line is the same words as the fallback the shell enforces, and it is not a control', () => {
    const gym = createGym(parent, { quickMatch: true });
    gym.show();
    const idle = byClass('cr-gym-idle');
    assert.ok(idle.textContent.includes(`${QUICK_MATCH_FALLBACK_SECONDS} s`), 'the config number, not a copy of it');
    assert.equal(allNodes().filter((n) => n.classList?.contains('cr-gym-idle') && (n.tagName === 'BUTTON' || n.getAttribute?.('tabindex') !== null)).length, 0);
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

  test('the failed-fight message stands in the left column between Spotlight and the card, and its CSS lets it shrink and scroll under the bar', async () => {
    const gym = made();
    gym.show();
    gym.setError('The fight could not be loaded. '.repeat(20), { retry: true });
    const box = byClass('cr-gym-error');
    const left = byClass('cr-gym-left');
    assert.deepEqual(left.children.map((c) => c.className), ['cr-gym-spot', 'cr-gym-error', 'cr-gym-quick', 'cr-gym-rail']);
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
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 });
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
        assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 });
        strip('side');
        // The fake page gives the rail's right edge 100 and the name's left edge 0 in a window 900 wide: he stands in the room between them.
        assert.deepEqual(gym.insets(), {
          bar: 100, stack: 0, air: 8, head: 16, left: 100, right: 900,
        }, 'the stack stands beside him: no room under him is kept, but the room between the rail and it is his, with 8 px of air at the window\'s edge');
        strip('sheet');
        assert.deepEqual(gym.insets(), { top: 100, bottom: 500, air: 24, head: 11 }, 'the sheet is the floor of his room and the bar is above it, both for certain, with a little sky under the bar');
        strip('nonsense');
        assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 }, 'a word it does not know is the default');
        globalThis.getComputedStyle = () => { throw new Error('no styles here'); };
        assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 }, 'a page that cannot say is the default');
      });
    } finally {
      if (real) globalThis.getComputedStyle = real; else delete globalThis.getComputedStyle;
    }
  });

  test('insets: with no panel, or a closed one, the soft bar and stack; with an open side panel the right, and the rail on the left', () => {
    withWindow(() => {
      const gym = made();
      gym.show();
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 });
      let taken = null;
      gym.mount(panelNode(), { insets: () => taken });
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 }, 'closed');
      taken = { right: 300, bottom: 0 };
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100, right: 300, left: 100 });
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
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 }, 'alone: no side edge');
      gym.element.classList.add('has-partner');
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100, left: 108 }, 'the rail ends at 100 on the fake page, and 8 px of air');
      // The friends card is found by its class; its left edge at 700 of a 900 wide window leaves 200 + 8 on the right.
      const find = gym.element.querySelector;
      gym.element.querySelector = (selector) => (selector.includes('cr-soc-handle') ? { getBoundingClientRect: () => ({ left: 700 }) } : find.call(gym.element, selector));
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100, left: 108, right: 208 });
      // A wide screen keeps the shift of D65 instead, and a phone held upright (the sheet) keeps its hard edges.
      globalThis.window.innerWidth = 1366;
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 });
      globalThis.window.innerWidth = 900;
      const real = globalThis.getComputedStyle;
      globalThis.getComputedStyle = () => ({ getPropertyValue: () => 'sheet' });
      try {
        assert.deepEqual(gym.insets(), { top: 100, bottom: 500, air: 24, head: 11 });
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

  test('Quick Match and Ranked are absent, not disabled, where the service has no matchmaking', () => {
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
      assert.deepEqual(gym.insets(), { bar: 100, stack: 500, air: 12, head: 16, reachLeft: 100 });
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

// Lobby v2 step V3 (D90 to D100): the mode card, the Spotlight card, the plate under the hero, where the party's tags stand.
describe('the mode card (D96)', () => {
  const modeIds = () => allNodes().filter((n) => n.dataset?.mode).map((n) => n.dataset.mode).join();

  test('FIGHT is still called FIGHT, and is the big block in the card, after the modes', () => {
    const gym = made();
    gym.show();
    const rail = byClass('cr-gym-rail');
    assert.equal(rail.children.at(-1), byClass('cr-gym-fight'));
    assert.equal(byClass('cr-gym-fight').textContent, 'FIGHT');
    assert.equal(rail.children[0], byClass('cr-gym-modes'), 'the modes come first');
  });

  test('each mode is its name and one line, and the button is named by both for a screen reader', () => {
    const gym = made();
    gym.show();
    const rows = allNodes().filter((n) => n.dataset?.mode);
    assert.deepEqual(rows.map((n) => n.getAttribute('aria-label')), ['Practice vs CPU. Spar against the CPU', 'Private Room. Fight a friend with a code']);
    for (const row of rows) {
      const lines = allNodes(row).filter((n) => n.classList?.contains('cr-gym-mode-desc'));
      assert.equal(lines.length, 1, 'one line under the name');
      assert.equal(lines[0].getAttribute('aria-hidden'), 'true', 'the label already says it, so it is not heard twice');
    }
  });

  test('FIGHT is described by what it will do, in every mode, for a screen reader (the compact card draws it)', () => {
    const gym = made();
    gym.show();
    const fight = byClass('cr-gym-fight');
    const line = byClass('cr-gym-fightline');
    assert.equal(fight.getAttribute('aria-describedby'), line.id);
    assert.equal(line.textContent, 'Practice: you vs CPU');
    gym.setMode('private');
    assert.equal(line.textContent, 'Private Room: make or join a room');
  });

  test('Quick Match is a row only where the service has it, and then it leads and is the mode a cold start has', () => {
    const gym = createGym(parent, { quickMatch: true });
    gym.setIdentity(named);
    gym.show();
    assert.equal(modeIds(), 'quick,practice,private');
    assert.equal(gym.mode, 'quick');
    const sent = [];
    gym.onFight((mode) => sent.push(mode));
    click(byClass('cr-gym-fight'));
    gym.setMode('practice');
    click(byClass('cr-gym-fight'));
    assert.deepEqual(sent, ['quick', 'practice']);
    const row = allNodes().find((n) => n.dataset?.mode === 'quick');
    assert.equal(row.getAttribute('aria-label'), 'Quick Match. Find an opponent now');
  });

  test('without the option Quick Match is no row at all, and setMode cannot choose it', () => {
    const gym = made();
    gym.show();
    assert.equal(modeIds(), 'practice,private');
    gym.setMode('quick');
    assert.equal(gym.mode, 'practice', 'a mode the card does not offer is ignored');
  });
});

describe('Quick Match under way (spec 8.9)', () => {
  const searching = {
    status: 'searching', elapsed: '0:05', title: 'Looking for an opponent', line: 'If nobody answers in 8 seconds you spar against the CPU.',
    hint: 'Nobody else is searching. Open a second tab to test Quick Match.', honesty: 'Preview: no netcode yet.',
  };
  const quickGym = () => {
    const gym = createGym(parent, { quickMatch: true });
    gym.setIdentity(named);
    gym.show();
    return gym;
  };
  const fight = () => byClass('cr-gym-fight');
  const rows = () => allNodes().filter((n) => n.dataset?.mode);
  // A line of the panel is its words and an invisible copy of the longest words it has held; this reads the words.
  const said = (key) => byClass(`cr-gym-quick-${key}`).children.find((n) => n.classList?.contains('cr-gym-quick-words')).textContent;
  const reserved = (key) => byClass(`cr-gym-quick-${key}`).children.find((n) => n.classList?.contains('cr-gym-quick-ghost')).textContent;

  test('looks: searching, found, and the CPU fallback', () => {
    const gym = quickGym();
    gym.setQuick(searching);
    look('quick match, searching', 'cr-gym-left');
    gym.setQuick({ status: 'found', title: 'Match found: Rook', line: 'The fight starts in a moment.', hint: '', honesty: 'Preview: no netcode yet.' });
    look('quick match, found', 'cr-gym-left');
    gym.setQuick({ status: 'sparring', title: 'Sparring partner (CPU)', line: 'Nobody else is searching, so you spar against the CPU instead.', hint: '', honesty: '' });
    look('quick match, the CPU fallback', 'cr-gym-left');
    gym.setQuick(null);
    look('quick match, ended', 'cr-gym-left');
  });

  test('the row says Searching with a clock that ticks without rewriting the words, and Cancel is the one live control', () => {
    const gym = quickGym();
    const cancel = [];
    gym.onQuickCancel((button) => cancel.push(button));
    gym.setQuick(searching);
    assert.equal(byClass('cr-gym-search').hidden, false);
    assert.equal(byClass('cr-gym-search-label').textContent, 'Searching');
    assert.equal(byClass('cr-gym-search-time').textContent, ' 0:05');
    const label = byClass('cr-gym-search-label').children[0];
    gym.setQuick({ ...searching, elapsed: '0:06' });
    assert.equal(byClass('cr-gym-search-time').textContent, ' 0:06');
    assert.equal(byClass('cr-gym-search-label').children[0], label, 'the words are not rewritten');
    assert.equal(byClass('cr-gym-search-time').getAttribute('aria-hidden'), 'true', 'the clock is not read out every second');
    assert.equal(byClass('cr-gym-quick-title').getAttribute('role'), 'status', 'the state is said once, politely');
    const ghosts = allNodes().filter((n) => n.classList?.contains('cr-gym-quick-ghost'));
    assert.equal(ghosts.length, 4);
    assert.equal(ghosts.every((n) => n.getAttribute('aria-hidden') === 'true'), true, 'the invisible copies are not read');
    click(byClass('cr-gym-cancel'));
    assert.equal(cancel.length, 1);
    assert.equal(byClass('cr-gym-cancel').getAttribute('aria-label'), 'Cancel search');
    assert.equal(byClass('cr-gym-cancel').getAttribute('aria-disabled'), null);
  });

  test('while it is under way FIGHT, the modes and the other rows are locked and nothing else moves: the same boxes, only hidden or shown', () => {
    const gym = quickGym();
    const sent = [];
    gym.onFight((mode) => sent.push(mode));
    const boxes = () => allNodes().filter((n) => n.tagName !== '#text').length;
    const before = boxes();
    gym.setQuick(searching);
    assert.equal(boxes(), before, 'no box was added or removed, only written into');
    assert.equal(fight().textContent, 'Searching');
    assert.equal(fight().getAttribute('aria-disabled'), 'true');
    assert.equal(fight().getAttribute('aria-busy'), null, 'no spinner: the label changes width, and a spinner after it would move');
    assert.equal(allNodes().some((n) => n.classList?.contains('is-searching')), true, 'the gym says so for the style that keeps FIGHT in colour');
    for (const row of rows()) assert.equal(row.getAttribute('aria-disabled'), 'true');
    click(fight());
    click(rows().find((n) => n.dataset.mode === 'practice'));
    assert.deepEqual(sent, [], 'a press on FIGHT does nothing while searching');
    assert.equal(gym.mode, 'quick', 'the mode did not change');
    gym.setMode('practice');
    assert.equal(gym.mode, 'quick');
    assert.equal(byClass('cr-gym-options').hidden, true, 'Match options gives its row to the search');
    gym.setQuick(null);
    assert.equal(fight().textContent, 'FIGHT');
    assert.equal(fight().getAttribute('aria-disabled'), null);
    assert.equal(fight().getAttribute('aria-busy'), null);
    assert.equal(byClass('cr-gym-search').hidden, true);
    assert.equal(byClass('cr-gym-quick').hidden, true);
    click(fight());
    assert.deepEqual(sent, ['quick']);
  });

  test('the panel has a title and only the lines it was given, and the CPU fallback has no Cancel', () => {
    const gym = quickGym();
    gym.setQuick({ status: 'found', title: 'Match found: Rook', line: '', hint: '', honesty: 'Honest.' });
    assert.equal(said('title'), 'Match found: Rook');
    assert.equal(said('line'), '');
    assert.equal(said('hint'), '');
    assert.equal(said('honesty'), 'Honest.');
    assert.equal(byClass('cr-gym-search-label').textContent, 'Match found');
    assert.equal(byClass('cr-gym-cancel').hidden, false);
    gym.setQuick({ status: 'sparring', title: 'Sparring partner (CPU)', line: 'x', hint: '', honesty: '' });
    assert.equal(byClass('cr-gym-search-label').textContent, 'Sparring partner (CPU)');
    assert.equal(byClass('cr-gym-cancel').hidden, true, 'the fight is loading: nothing to cancel');
    assert.equal(said('honesty'), '');
  });

  test('the panel does not change height from one state to the next: each line keeps room for the longest words it held, and clears with the search', () => {
    const gym = quickGym();
    gym.setQuick(searching);
    assert.equal(reserved('line'), searching.line);
    assert.equal(reserved('hint'), searching.hint);
    assert.equal(reserved('honesty'), searching.honesty);
    gym.setQuick({ status: 'found', title: 'Match found: Rook', line: 'Starts soon.', hint: '', honesty: searching.honesty });
    assert.equal(said('line'), 'Starts soon.');
    assert.equal(reserved('line'), searching.line, 'the shorter words sit in the room of the longer');
    assert.equal(reserved('hint'), searching.hint, 'a line with nothing to say keeps its room');
    assert.equal(reserved('title'), searching.title, 'a title shorter than the first keeps the first\'s room');
    gym.setQuick({ status: 'sparring', title: 'Sparring partner (CPU)', line: 'Nobody else is searching, so you spar against the CPU instead.', hint: '', honesty: '' });
    assert.equal(reserved('line').length >= searching.line.length, true, 'a longer line makes the room larger, never smaller');
    gym.setQuick(null);
    for (const key of ['title', 'line', 'hint', 'honesty']) assert.equal(reserved(key), '', 'the next search starts from nothing');
  });

  test('a word that is not a state ends it, and text from the service stays text', () => {
    const gym = quickGym();
    gym.setQuick({ ...searching, title: '<b>Rook</b>' });
    const words = byClass('cr-gym-quick-title').children.find((n) => n.classList?.contains('cr-gym-quick-words'));
    assert.equal(words.children.length, 1);
    assert.equal(words.children[0].tagName, '#text');
    assert.equal(words.textContent, '<b>Rook</b>');
    gym.setQuick({ status: 'bogus' });
    assert.equal(gym.quickStatus, 'idle');
    assert.equal(byClass('cr-gym-quick').hidden, true);
  });

  test('focus: Cancel takes it when a search starts from the gym, and FIGHT gets it back when it ends', () => {
    const gym = quickGym();
    fight().focus();
    assert.equal(document.activeElement, fight());
    gym.setQuick(searching);
    assert.equal(document.activeElement, byClass('cr-gym-cancel'));
    gym.setQuick({ ...searching, elapsed: '0:07' });
    assert.equal(document.activeElement, byClass('cr-gym-cancel'), 'a tick does not move focus');
    gym.setQuick(null);
    assert.equal(document.activeElement, fight());
  });

  test('a fight that loads (busy) keeps its own label, and a busy gym does not lock Cancel', () => {
    const gym = quickGym();
    gym.setQuick({ status: 'found', title: 'Match found: Rook', line: '', hint: '', honesty: 'Honest.' });
    gym.setBusy(true);
    assert.equal(fight().textContent, 'Loading...');
    assert.equal(byClass('cr-gym-cancel').getAttribute('aria-disabled'), null);
    gym.setBusy(false);
    assert.equal(fight().textContent, 'Starting');
  });

  test('the room chip gives way to the search, and comes back', () => {
    const gym = quickGym();
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    assert.equal(byClass('cr-gym-room').hidden, false);
    gym.setQuick(searching);
    assert.equal(byClass('cr-gym-room').hidden, true);
    gym.setQuick(null);
    assert.equal(byClass('cr-gym-room').hidden, false);
  });
});

describe('the Spotlight card (D94)', () => {
  const item = {
    kind: 'item', kicker: 'In the Shop', title: 'Gold gloves', line: '250 Cage Cash', swatch: '#d4a017', target: 'shop',
  };
  const links = () => allNodes().filter((n) => n.classList?.contains('cr-gym-spot-link'));

  test('absent until there is something to say: the card is hidden and empty', () => {
    const gym = made();
    gym.show();
    const spot = byClass('cr-gym-spot');
    assert.equal(spot.hidden, true);
    assert.equal(spot.children.length, 0);
    assert.equal(gym.spotlight, null);
    assert.equal(spot.parentNode, byClass('cr-gym-left'), 'it stands at the top of the left column');
    assert.equal(byClass('cr-gym-left').children[0], spot);
  });

  test('a card with a target is one button named by its three lines, with the colour as a swatch that is not read', () => {
    const gym = made();
    gym.show();
    gym.setSpotlight(item);
    const spot = byClass('cr-gym-spot');
    assert.equal(spot.hidden, false);
    assert.equal(spot.dataset.kind, 'item');
    assert.equal(links().length, 1);
    assert.equal(links()[0].getAttribute('aria-label'), 'In the Shop. Gold gloves. 250 Cage Cash');
    const swatch = allNodes(spot).find((n) => n.classList?.contains('cr-gym-spot-swatch'));
    assert.equal(swatch.getAttribute('aria-hidden'), 'true');
    assert.equal(swatch.style['--cr-swatch'], '#d4a017');
    look('spotlight, a shop item', 'cr-gym-spot');
  });

  test('a press tells onSpotlight where the card leads, once, and only while the gym is shown and not busy', () => {
    const gym = made();
    gym.show();
    gym.setSpotlight(item);
    const sent = [];
    gym.onSpotlight((target, button) => sent.push([target, button.dataset.target]));
    click(links()[0]);
    assert.deepEqual(sent, [['shop', 'shop']]);
    gym.setBusy(true);
    assert.equal(links()[0].getAttribute('aria-disabled'), 'true');
    click(links()[0]);
    assert.equal(sent.length, 1, 'busy: a fight is loading');
    gym.setBusy(false);
    gym.hide();
    click(links()[0]);
    assert.equal(sent.length, 1, 'hidden');
  });

  test('a card with no target is plain text: no button, nothing to press', () => {
    const gym = made();
    gym.show();
    gym.setSpotlight({ kind: 'record', kicker: 'Your record', title: '4-1-0', line: '4 wins, 1 loss, 0 draws' });
    assert.equal(links().length, 0);
    assert.equal(byClass('cr-gym-spot').hidden, false);
    assert.match(allNodes(byClass('cr-gym-spot')).filter((n) => n.tagName === '#text').map((n) => n.textContent).join(' '), /Your record.*4-1-0.*4 wins/);
    look('spotlight, the record', 'cr-gym-spot');
  });

  test('null, a card with no title and junk take it away again, and the old button is no longer locked or listed', () => {
    const gym = made();
    gym.show();
    gym.setSpotlight(item);
    gym.setSpotlight(null);
    assert.equal(byClass('cr-gym-spot').hidden, true);
    assert.equal(byClass('cr-gym-spot').children.length, 0);
    gym.setSpotlight(item);
    gym.setSpotlight({ kicker: 'x', title: '', line: 'y' });
    assert.equal(byClass('cr-gym-spot').hidden, true);
    gym.setSpotlight('nonsense');
    assert.equal(gym.spotlight, null);
    gym.setSpotlight(item);
    gym.setBusy(true);
    gym.setSpotlight({ ...item, title: 'Gold shorts' });
    assert.equal(links()[0].getAttribute('aria-disabled'), 'true', 'a card that comes while a fight loads is locked too');
    assert.equal(links().length, 1, 'one card, one button');
  });

  test('every word of it is text, a colour must be a plain #rrggbb, and a swatch with nothing valid draws no style', () => {
    const gym = made();
    gym.show();
    gym.setSpotlight({
      ...item, title: '<img src=x onerror=1>', line: '<b>bold</b>', swatch: 'red; background: url(x)',
    });
    const spot = byClass('cr-gym-spot');
    const swatch = allNodes(spot).find((n) => n.classList?.contains('cr-gym-spot-swatch'));
    assert.equal(swatch.style['--cr-swatch'], undefined);
    assert.equal(allNodes(spot).filter((n) => n.tagName === 'img' || n.tagName === 'b').length, 0);
    assert.match(allNodes(spot).filter((n) => n.tagName === '#text').map((n) => n.textContent).join(' '), /<img src=x onerror=1>/);
  });

  test('the record is kept and announced, and a bad one is no record', () => {
    const gym = made();
    const seen = [];
    gym.onRecord((record) => seen.push(record));
    gym.setRecord('2-1-0');
    gym.setRecord('nonsense');
    gym.setRecord(' 3-1-1 ');
    assert.deepEqual(seen, ['2-1-0', '', '3-1-1']);
    assert.equal(gym.record, '3-1-1');
  });
});

describe('where the party stands: float or dock (D95)', () => {
  const withStyle = (word, fn) => {
    const real = globalThis.getComputedStyle;
    globalThis.getComputedStyle = (node) => ({
      getPropertyValue: (name) => (name === '--cr-gym-tags' ? ` ${word}` : ''),
      display: node?.hiddenByStyle ? 'none' : 'block',
    });
    try {
      fn();
    } finally {
      if (real) globalThis.getComputedStyle = real; else delete globalThis.getComputedStyle;
    }
  };

  test('the style sheet says which: float on a tablet and up, dock on a phone, and a page that cannot say is dock', () => {
    const gym = made();
    gym.show();
    withStyle('float', () => assert.equal(gym.tagMode(), 'float'));
    withStyle('dock', () => assert.equal(gym.tagMode(), 'dock'));
    withStyle('', () => assert.equal(gym.tagMode(), 'dock'));
    const real = globalThis.getComputedStyle;
    globalThis.getComputedStyle = () => { throw new Error('no styles here'); };
    try {
      assert.equal(gym.tagMode(), 'dock');
    } finally {
      if (real) globalThis.getComputedStyle = real; else delete globalThis.getComputedStyle;
    }
  });

  test('floating tags add nothing to the stack under the hero: the plate alone is the stack', () => {
    const real = globalThis.window;
    globalThis.window = { innerHeight: 500, innerWidth: 1366 };
    try {
      const gym = made();
      gym.show();
      const find = gym.element.querySelector;
      gym.element.querySelector = (selector) => (selector.includes('cr-party-gym') ? { getBoundingClientRect: () => ({ top: -40, height: 56, left: 0, width: 200 }) } : find.call(gym.element, selector));
      withStyle('float', () => assert.equal(gym.insets().stack, 500, 'the slots stand in the plate\'s own row'));
      withStyle('dock', () => assert.equal(gym.insets().stack, 540, 'docked, they are part of the stack'));
    } finally {
      if (real) globalThis.window = real; else delete globalThis.window;
    }
  });

  test('the party is shown when one is mounted and the style sheet draws it', () => {
    const gym = made();
    gym.show();
    assert.equal(gym.partyShown, false, 'no party mounted');
    const slots = document.createElement('div');
    gym.mountParty(slots);
    // The stand-in page finds no element by selector: the party layer is handed over by hand.
    const find = gym.element.querySelector;
    gym.element.querySelector = (selector) => (selector.includes('cr-party-gym') ? slots : find.call(gym.element, selector));
    withStyle('float', () => assert.equal(gym.partyShown, true));
    slots.hiddenByStyle = true;
    withStyle('float', () => assert.equal(gym.partyShown, false, 'display: none on a tab that has its own'));
  });
});
