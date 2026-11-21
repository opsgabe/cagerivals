// The Gym screen (src/ui/gym.js) built in a fake page: the whole DOM tree is written out as text for each state a
// player can reach and compared with the saved copy in tools/tests/snapshots/ui-gym.txt, then its behaviour is driven
// (the mode selector, FIGHT, Match options, the More menu, Taunt, busy and error) and what it must never say or do is
// checked. Run `UPDATE_SNAPSHOTS=1 node --test tools/tests/ui-gym.test.mjs` only for a change to the screen that is meant.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  describeFocus, findByClass, fire, installFakeDom, restoreDom, serializeTree,
} from './fake-dom.mjs';
import { createSnapshots } from './snapshot.mjs';

let root;
let createGym;
let parent;
const snaps = createSnapshots('ui-gym');

before(async () => {
  root = installFakeDom();
  ({ createGym } = await import('../../src/ui/gym.js'));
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
const made = (options = { gameVersion: '0.2.0' }) => {
  const gym = createGym(parent, options);
  gym.setIdentity(named);
  gym.setRecord('4-1-0');
  gym.setStatus({ kind: 'local', text: 'Local test mode: online rooms work between tabs on this device' });
  return gym;
};

describe('gym, looks', () => {
  test('hidden, before show()', () => {
    createGym(parent, { gameVersion: '0.2.0' });
    look('hidden');
  });

  test('shown, nothing set yet: the fighter is still loading and FIGHT has focus', () => {
    const gym = createGym(parent, { gameVersion: '0.2.0' });
    gym.show();
    look('default');
  });

  test('name, record and status', () => {
    const gym = made();
    gym.show();
    gym.setFighterState('ready');
    look('named with record, fighter ready');
  });

  test('no name yet asks for one in the menu, and the fighter is called You', () => {
    const gym = createGym(parent, { gameVersion: '0.2.0' });
    gym.setIdentity({});
    gym.show();
    look('no name', 'cr-gym-bar');
    assert.equal(byClass('cr-gym-caption-name').textContent, 'You');
    assert.equal(buttonsWith('Set name').length, 1);
    assert.equal(buttonsWith('Edit name').length, 0);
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
    const gym = createGym(parent, { gameVersion: '0.2.0' });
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

  test('no version given draws no version line', () => {
    const gym = createGym(parent);
    gym.show();
    assert.equal(byClass('cr-gym-version').hidden, true);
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
    createGym(parent, { gameVersion: '0.2.0' });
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
    byClass('cr-gym-more-button').focus();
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

  test('the More menu: opens on click or ArrowDown, arrows and Home/End move, Escape closes and gives focus back', () => {
    const gym = made();
    gym.show();
    const more = byClass('cr-gym-more-button');
    const menu = byClass('cr-gym-menu');
    assert.equal(menu.hidden, true);
    click(more);
    assert.equal(menu.hidden, false);
    assert.equal(more.getAttribute('aria-expanded'), 'true');
    const items = allNodes().filter((n) => n.classList?.contains('cr-gym-menu-item'));
    assert.deepEqual(items.map((n) => n.textContent), ['Edit name', 'Controls', 'Arena tour']);
    assert.equal(document.activeElement, items[0]);
    key(items[0], 'ArrowDown');
    assert.equal(document.activeElement, items[1]);
    key(items[1], 'End');
    assert.equal(document.activeElement, items[2]);
    key(items[2], 'ArrowDown');
    assert.equal(document.activeElement, items[0], 'wraps');
    key(items[0], 'Home');
    key(items[0], 'Escape');
    assert.equal(menu.hidden, true);
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, more);
    key(more, 'ArrowDown');
    assert.equal(menu.hidden, false, 'ArrowDown on the button opens it too');
  });

  test('the More menu items send Edit name, Controls and Arena tour with the More button for focus to return to', () => {
    const gym = made();
    gym.show();
    const seen = [];
    gym.onEditName((b) => seen.push(['edit', b]));
    gym.onControls((b) => seen.push(['controls', b]));
    gym.onTour((b) => seen.push(['tour', b]));
    const more = byClass('cr-gym-more-button');
    for (const text of ['Edit name', 'Controls', 'Arena tour']) {
      click(more);
      click(buttonsWith(text)[0]);
      assert.equal(byClass('cr-gym-menu').hidden, true, `${text} closes the menu`);
    }
    assert.deepEqual(seen.map(([name]) => name), ['edit', 'controls', 'tour']);
    assert.ok(seen.every(([, b]) => b === more));
  });

  test('Tab out of the menu closes it without taking focus back', () => {
    const gym = made();
    gym.show();
    click(byClass('cr-gym-more-button'));
    const items = allNodes().filter((n) => n.classList?.contains('cr-gym-menu-item'));
    key(items[0], 'Tab');
    assert.equal(byClass('cr-gym-menu').hidden, true);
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
    for (const name of ['cr-gym-fight', 'cr-gym-options', 'cr-gym-settings', 'cr-gym-more-button']) {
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
    click(byClass('cr-gym-more-button'));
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
    const more = byClass('cr-gym-more-button');
    more.focus();
    gym.setFighterState('loading');
    assert.ok(document.activeElement === more, describeFocus());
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
      // the fake page gives every element the box top 0, bottom 100
      assert.deepEqual(gym.insets(), { top: 100, bottom: 500 });
    } finally {
      if (real) globalThis.window = real; else delete globalThis.window;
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

  test('there is no tab strip yet: one tab is no tab, and no button is a dead end', () => {
    const gym = made();
    gym.show();
    assert.equal(allNodes().filter((n) => n.getAttribute?.('role') === 'tab' || n.getAttribute?.('role') === 'tablist').length, 0);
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
