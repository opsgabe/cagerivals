// The Gym's top bar (src/ui/gym-topbar.js) in a fake page: the tab strip (drawn from two tabs on, one Tab stop, arrows move
// focus, a click asks for the tab), the profile chip and its menu (Edit name, Career when there is a Career tab, Controls,
// Arena tour), the Settings button, the connection status in words, and what busy locks. The whole bar as text, for the
// states a player sees, is in snapshots/ui-gym.txt (ui-gym.test.mjs).

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { describeFocus, fire, installFakeDom, restoreDom } from './fake-dom.mjs';

let root;
let createGymTopbar;
let parent;

before(async () => {
  root = installFakeDom();
  ({ createGymTopbar } = await import('../../src/ui/gym-topbar.js'));
});
after(() => restoreDom());
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
  document.activeElement = root;
});

const ALL = [
  { id: 'gym', label: 'Gym' }, { id: 'customize', label: 'Customize' }, { id: 'shop', label: 'Shop' },
  { id: 'career', label: 'Career' }, { id: 'social', label: 'Social' },
];
const all = (node = parent, out = []) => { out.push(node); node.children.forEach((c) => all(c, out)); return out; };
const byClass = (name, scope = parent) => {
  const hit = all(scope).filter((n) => n.classList?.contains(name));
  assert.equal(hit.length, 1, `one element with class ${name}, found ${hit.length}`);
  return hit[0];
};
const tabsOf = () => all().filter((n) => n.getAttribute?.('role') === 'tab');
const itemsOf = () => all().filter((n) => n.classList?.contains('cr-gym-menu-item'));
const click = (node) => fire(node, 'click');
const key = (node, name, props = {}) => fire(node, 'keydown', { key: name, ...props });

let locked = false;
const made = (tabs = ALL) => {
  locked = false;
  const bar = createGymTopbar({ uid: 'cr-gym-9', locked: () => locked });
  parent.append(bar.element);
  bar.setIdentity({ displayName: 'Kai' });
  bar.setRecord('4-1-0');
  bar.setTabs(tabs);
  bar.setTab(tabs[0].id);
  return bar;
};

describe('tab strip', () => {
  test('one tab is no tab: the strip is not drawn; from two on it is', () => {
    const bar = made([ALL[0]]);
    assert.equal(byClass('cr-gym-tabs').hidden, true);
    assert.equal(bar.tabsShown, false);
    assert.equal(bar.focusTab(), false, 'no strip, no focus to give');
    bar.setTabs(ALL.slice(0, 2));
    assert.equal(byClass('cr-gym-tabs').hidden, false);
    assert.equal(bar.tabsShown, true);
    bar.setTabs([ALL[0]]);
    assert.equal(bar.tabsShown, false);
  });

  test('every tab is a tab with a label, exactly one is selected and exactly one is in the Tab order', () => {
    const bar = made();
    assert.deepEqual(tabsOf().map((n) => n.textContent.replace(/[\[\]]/g, '')), ['Gym', 'Customize', 'Shop', 'Career', 'Social']);
    assert.equal(byClass('cr-gym-tabs').getAttribute('role'), 'tablist');
    assert.deepEqual(tabsOf().map((n) => n.getAttribute('aria-selected')), ['true', 'false', 'false', 'false', 'false']);
    assert.deepEqual(tabsOf().map((n) => n.tabIndex), [0, -1, -1, -1, -1]);
    bar.setTab('shop');
    assert.deepEqual(tabsOf().map((n) => n.getAttribute('aria-selected')), ['false', 'false', 'true', 'false', 'false']);
    assert.deepEqual(tabsOf().map((n) => n.tabIndex), [-1, -1, 0, -1, -1], 'the Tab stop follows the selection');
    assert.equal(bar.tab, 'shop');
  });

  test('the brackets are in every tab, hidden from a screen reader, so a new selection moves nothing', () => {
    made();
    for (const tab of tabsOf()) {
      const marks = tab.children.filter((c) => c.classList?.contains('cr-gym-tab-mark'));
      assert.equal(marks.length, 2);
      assert.ok(marks.every((m) => m.getAttribute('aria-hidden') === 'true'));
    }
  });

  test('setTab with a tab that does not exist changes nothing', () => {
    const bar = made();
    bar.setTab('shop');
    bar.setTab('rankings');
    assert.equal(bar.tab, 'shop');
  });

  test('bad entries are dropped: no id, no label, a repeat, not an object', () => {
    const bar = made();
    bar.setTabs([{ id: 'gym', label: 'Gym' }, { id: '', label: 'x' }, { id: 'a' }, null, 'shop', { id: 'gym', label: 'Again' }, { id: 'social', label: 'Social' }]);
    assert.deepEqual(bar.tabIds, ['gym', 'social']);
    bar.setTabs('nothing');
    assert.deepEqual(bar.tabIds, []);
    assert.equal(bar.tabsShown, false);
  });

  test('a selected tab that goes away hands the selection to the first one left', () => {
    const bar = made();
    bar.setTab('social');
    bar.setTabs(ALL.slice(0, 3));
    assert.equal(bar.tab, 'gym');
  });

  test('a click asks for the tab with its id and its button; the selected tab asks for nothing', () => {
    const bar = made();
    const seen = [];
    bar.onTab((id, node) => seen.push([id, node]));
    click(tabsOf()[0]);
    assert.deepEqual(seen, [], 'already the Gym tab');
    click(tabsOf()[1]);
    assert.equal(seen.length, 1);
    assert.equal(seen[0][0], 'customize');
    assert.ok(seen[0][1] === tabsOf()[1]);
    assert.equal(bar.tab, 'gym', 'the page decides: the bar only asks');
  });

  test('arrows move focus along the strip without choosing; Home and End jump; Enter and Space are the button own', () => {
    const bar = made();
    const seen = [];
    bar.onTab((id) => seen.push(id));
    const tabs = tabsOf();
    tabs[0].focus();
    key(tabs[0], 'ArrowRight');
    assert.ok(document.activeElement === tabs[1]);
    key(tabs[1], 'End');
    assert.ok(document.activeElement === tabs[4]);
    key(tabs[4], 'ArrowRight');
    assert.ok(document.activeElement === tabs[0], 'wraps');
    key(tabs[0], 'ArrowLeft');
    assert.ok(document.activeElement === tabs[4]);
    key(tabs[4], 'Home');
    assert.ok(document.activeElement === tabs[0]);
    assert.deepEqual(seen, [], 'moving is not choosing');
    assert.equal(key(tabs[0], 'Enter'), true, 'left for the button to click');
    assert.equal(key(tabs[0], 'ArrowDown'), true, 'Down is not a strip key');
  });

  test('focusTab puts focus on the selected tab', () => {
    const bar = made();
    bar.setTab('career');
    assert.equal(bar.focusTab(), true);
    assert.ok(document.activeElement === tabsOf()[3], describeFocus());
  });

  test('a locked bar asks for nothing', () => {
    const bar = made();
    const seen = [];
    bar.onTab((id) => seen.push(id));
    locked = true;
    click(tabsOf()[2]);
    assert.deepEqual(seen, []);
  });

  test('the strip scrolls a tab that is out of view into view, with a peek of the next', () => {
    const bar = made();
    const strip = byClass('cr-gym-tabs');
    strip.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 40, width: 100, height: 40 });
    tabsOf()[4].getBoundingClientRect = () => ({ left: 120, right: 200, top: 0, bottom: 40, width: 80, height: 40 });
    strip.scrollLeft = 0;
    bar.setTab('social');
    assert.equal(strip.scrollLeft, 100 + 24, 'right edge of the tab to the edge of the strip, plus the peek');
    tabsOf()[0].getBoundingClientRect = () => ({ left: -90, right: -10, top: 0, bottom: 40, width: 80, height: 40 });
    bar.setTab('gym');
    assert.equal(strip.scrollLeft, 124 - (90 + 24), 'scrolls back to show the first tab');
  });
});

describe('profile chip and menu', () => {
  test('the chip shows the name and record, and its label has all of it', () => {
    made();
    const chip = byClass('cr-gym-chip');
    assert.equal(byClass('cr-gym-profile-name').textContent, 'Kai');
    assert.equal(byClass('cr-gym-profile-record').textContent, '4-1-0');
    assert.equal(chip.getAttribute('aria-label'), 'Kai 4-1-0. Profile menu.');
    assert.equal(chip.getAttribute('aria-haspopup'), 'menu');
    assert.equal(chip.getAttribute('aria-expanded'), 'false');
  });

  test('a long name is whole in the page and in the label (CSS cuts what is drawn)', () => {
    const bar = made();
    bar.setIdentity({ displayName: 'Maximilian_the_Great' });
    assert.equal(byClass('cr-gym-profile-name').textContent, 'Maximilian_the_Great');
    assert.match(byClass('cr-gym-chip').getAttribute('aria-label'), /^Maximilian_the_Great 4-1-0/);
  });

  test('no name asks for one, in the chip and in the first menu item', () => {
    const bar = made();
    bar.setIdentity({});
    assert.equal(byClass('cr-gym-profile-name').textContent, 'Set name');
    assert.ok(byClass('cr-gym-profile-name').classList.contains('is-empty'));
    assert.equal(itemsOf()[0].textContent, 'Set name');
    assert.equal(byClass('cr-gym-chip').getAttribute('aria-label'), 'Set name 4-1-0. Profile menu.');
    bar.setIdentity({ displayName: '  Kai  ' });
    assert.equal(itemsOf()[0].textContent, 'Edit name');
    assert.equal(byClass('cr-gym-profile-name').textContent, 'Kai', 'trimmed');
  });

  test('a record that is not wins-losses-draws is hidden, its box stays', () => {
    const bar = made();
    const record = byClass('cr-gym-profile-record');
    for (const bad of ['', '4-1', 'x', 41, null, undefined, '4-1-0-9']) {
      bar.setRecord(bad);
      assert.equal(record.hidden, true, String(bad));
      assert.equal(record.textContent, '');
    }
    bar.setRecord(' 2-0-1 ');
    assert.equal(record.hidden, false);
    assert.equal(record.textContent, '2-0-1');
    assert.equal(byClass('cr-gym-chip').getAttribute('aria-label'), 'Kai 2-0-1. Profile menu.');
  });

  test('a name is text: markup in it is not read as markup', () => {
    const bar = made();
    bar.setIdentity({ displayName: '<b onclick=x>' });
    const name = byClass('cr-gym-profile-name');
    assert.equal(name.children.length, 1);
    assert.equal(name.children[0].tagName, '#text');
  });

  test('the chip opens the menu, focus goes to the first item, and the items are Edit name, Controls, Arena tour', () => {
    made([ALL[0]]);
    const chip = byClass('cr-gym-chip');
    const menu = byClass('cr-gym-menu');
    assert.equal(menu.hidden, true);
    click(chip);
    assert.equal(menu.hidden, false);
    assert.equal(chip.getAttribute('aria-expanded'), 'true');
    const visible = itemsOf().filter((n) => !n.hidden);
    assert.deepEqual(visible.map((n) => n.textContent), ['Edit name', 'Controls', 'Arena tour']);
    assert.ok(document.activeElement === visible[0]);
    assert.ok(itemsOf().every((n) => n.getAttribute('role') === 'menuitem' && n.tabIndex === -1));
    assert.equal(menu.getAttribute('role'), 'menu');
  });

  test('arrows and Home and End move through the items and wrap; Career is skipped while it is absent', () => {
    made([ALL[0]]);
    click(byClass('cr-gym-chip'));
    const items = itemsOf().filter((n) => !n.hidden);
    key(items[0], 'ArrowDown');
    assert.ok(document.activeElement === items[1]);
    key(items[1], 'End');
    assert.ok(document.activeElement === items[2]);
    key(items[2], 'ArrowDown');
    assert.ok(document.activeElement === items[0], 'wraps');
    key(items[0], 'ArrowUp');
    assert.ok(document.activeElement === items[2]);
    key(items[2], 'Home');
    assert.ok(document.activeElement === items[0]);
  });

  test('Escape closes it and gives focus back to the chip; ArrowDown on the chip opens it', () => {
    made();
    const chip = byClass('cr-gym-chip');
    click(chip);
    key(itemsOf()[0], 'Escape');
    assert.equal(byClass('cr-gym-menu').hidden, true);
    assert.equal(chip.getAttribute('aria-expanded'), 'false');
    assert.ok(document.activeElement === chip);
    key(chip, 'ArrowDown');
    assert.equal(byClass('cr-gym-menu').hidden, false);
  });

  test('Tab out of the menu closes it and leaves focus to move on', () => {
    made();
    click(byClass('cr-gym-chip'));
    key(itemsOf()[0], 'Tab');
    assert.equal(byClass('cr-gym-menu').hidden, true);
  });

  test('dismiss() closes an open menu and says so; with nothing open it says no', () => {
    const bar = made();
    assert.equal(bar.dismiss(), false);
    click(byClass('cr-gym-chip'));
    assert.equal(bar.menuOpen, true);
    assert.equal(bar.dismiss(), true);
    assert.equal(bar.menuOpen, false);
    assert.ok(document.activeElement === byClass('cr-gym-chip'), 'focus back on the chip');
    assert.equal(bar.dismiss(), false);
  });

  test('a second click on the chip closes the menu', () => {
    made();
    const chip = byClass('cr-gym-chip');
    click(chip);
    click(chip);
    assert.equal(byClass('cr-gym-menu').hidden, true);
  });

  test('each item closes the menu and sends, with the chip for focus to return to', () => {
    const bar = made([ALL[0]]);
    const seen = [];
    bar.onEditName((b) => seen.push(['edit', b]));
    bar.onControls((b) => seen.push(['controls', b]));
    bar.onTour((b) => seen.push(['tour', b]));
    const chip = byClass('cr-gym-chip');
    for (const text of ['Edit name', 'Controls', 'Arena tour']) {
      click(chip);
      click(itemsOf().find((n) => n.textContent === text));
      assert.equal(byClass('cr-gym-menu').hidden, true);
    }
    assert.deepEqual(seen.map(([name]) => name), ['edit', 'controls', 'tour']);
    assert.ok(seen.every(([, b]) => b === chip));
  });

  test('Career is an item only while there is a Career tab, and it asks for that tab', () => {
    const bar = made([ALL[0]]);
    const career = () => itemsOf().find((n) => n.dataset.item === 'career');
    assert.equal(career().hidden, true);
    bar.setTabs(ALL);
    assert.equal(career().hidden, false);
    const seen = [];
    bar.onTab((id, node) => seen.push([id, node]));
    click(byClass('cr-gym-chip'));
    click(career());
    assert.equal(seen.length, 1);
    assert.equal(seen[0][0], 'career');
    assert.ok(seen[0][1] === byClass('cr-gym-chip'));
    assert.equal(byClass('cr-gym-menu').hidden, true);
    bar.setTabs(ALL.filter((t) => t.id !== 'career'));
    assert.equal(career().hidden, true);
  });

  test('with Career present the arrows pass through it, in the order Edit name, Career, Controls, Arena tour', () => {
    made();
    click(byClass('cr-gym-chip'));
    const items = itemsOf();
    assert.deepEqual(items.map((n) => n.textContent), ['Edit name', 'Career', 'Controls', 'Arena tour']);
    key(items[0], 'ArrowDown');
    assert.ok(document.activeElement === items[1]);
  });

  test('a locked bar does not open the menu', () => {
    made();
    locked = true;
    click(byClass('cr-gym-chip'));
    assert.equal(byClass('cr-gym-menu').hidden, true);
  });
});

describe('settings, status and busy', () => {
  test('Settings is one click, has the name Settings, and an icon that is not read', () => {
    const bar = made();
    const seen = [];
    bar.onSettings((b) => seen.push(b));
    const button = byClass('cr-gym-settings');
    assert.equal(button.textContent, 'Settings');
    assert.equal(byClass('cr-gym-gear-icon').getAttribute('aria-hidden'), 'true');
    click(button);
    assert.deepEqual(seen.map((b) => b === button), [true]);
  });

  test('every connection state has its word, the long line is optional, and an unknown kind reads Offline', () => {
    const bar = made();
    const words = { local: 'No server', online: 'Online', connecting: 'Connecting', offline: 'Offline', error: 'Not connected', nonsense: 'Offline' };
    for (const [kind, word] of Object.entries(words)) {
      bar.setStatus({ kind, text: 'Line' });
      assert.equal(byClass('cr-gym-status-kind').textContent, word, kind);
      assert.equal(byClass('cr-gym-status').getAttribute('role'), 'status');
    }
    bar.setStatus({ kind: 'online' });
    assert.equal(byClass('cr-gym-status-text').hidden, true);
    assert.equal(byClass('cr-gym-status').dataset.kind, 'online');
    bar.setStatus();
    assert.equal(byClass('cr-gym-status-kind').textContent, 'No server');
  });

  test('the status stays out of the page until the page says how it is connected', () => {
    const bar = createGymTopbar({ uid: 'cr-gym-8' });
    parent.append(bar.element);
    assert.equal(byClass('cr-gym-status').hidden, true);
  });

  test('busy locks the chip, Settings, the tabs and the menu items, and closes an open menu; free again after', () => {
    const bar = made();
    const seen = [];
    bar.onSettings(() => seen.push('settings'));
    bar.onTab(() => seen.push('tab'));
    click(byClass('cr-gym-chip'));
    locked = true;
    bar.setBusy(true);
    assert.equal(byClass('cr-gym-menu').hidden, true);
    for (const node of [byClass('cr-gym-chip'), byClass('cr-gym-settings'), ...tabsOf(), ...itemsOf()]) {
      assert.equal(node.getAttribute('aria-disabled'), 'true');
    }
    click(byClass('cr-gym-settings'));
    click(tabsOf()[1]);
    assert.deepEqual(seen, []);
    locked = false;
    bar.setBusy(false);
    for (const node of [byClass('cr-gym-chip'), byClass('cr-gym-settings'), ...tabsOf()]) {
      assert.equal(node.hasAttribute('aria-disabled'), false);
    }
  });

  test('a new name, record or status changes text and hidden flags only: the bar keeps its structure', () => {
    const bar = made();
    // The elements and their classes, without the text nodes: the text is what changes.
    const shape = () => all().filter((n) => n.tagName !== '#text').map((n) => `${n.tagName}.${n.className}`).join('|');
    const before = shape();
    bar.setIdentity({ displayName: 'Someone Else' });
    bar.setRecord('12-3-4');
    bar.setStatus({ kind: 'error', text: 'Gone' });
    bar.setRecord('');
    assert.equal(shape(), before);
  });

  test('dispose stops listening to the page', () => {
    const bar = made();
    bar.dispose();
    key(tabsOf()[0], 'ArrowRight');
    assert.ok(document.activeElement !== tabsOf()[1]);
  });
});

describe('source rules', () => {
  const source = readFileSync(new URL('../../src/ui/gym-topbar.js', import.meta.url), 'utf8');

  test('names the player controls are written as text: no markup writers in the bar', () => {
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML/);
  });

  test('no dash characters used as punctuation in the text it shows', () => {
    assert.doesNotMatch(source, /[\u2013\u2014]/);
  });
});

describe('the count on a tab (spec 3.1)', () => {
  const badgeOf = (id) => {
    const tab = tabsOf().find((n) => n.dataset.tab === id);
    return { shown: tab.children.find((c) => c.classList?.contains('cr-gym-tab-badge')).textContent, said: tab.children.find((c) => c.classList?.contains('cr-visually-hidden')).textContent, mark: tab.dataset.badge ?? null };
  };

  test('a count is text after the name, and said aloud as "2 waiting"; zero draws nothing', () => {
    const bar = made();
    assert.deepEqual(badgeOf('social'), { shown: '', said: '', mark: null });
    bar.setBadge('social', 2);
    assert.deepEqual(badgeOf('social'), { shown: '(2)', said: ', 2 waiting', mark: '2' });
    bar.setBadge('social', 0);
    assert.deepEqual(badgeOf('social'), { shown: '', said: '', mark: null });
  });

  test('only a whole number above zero counts, and a tab that does not exist is ignored', () => {
    const bar = made();
    for (const bad of [-1, 1.5, NaN, '3', null, undefined]) {
      bar.setBadge('social', bad);
      assert.equal(badgeOf('social').shown, '', String(bad));
    }
    bar.setBadge('nothing', 4);
    bar.setBadge('shop', 3);
    assert.equal(badgeOf('shop').shown, '(3)');
    assert.equal(badgeOf('social').shown, '');
  });

  test('a count set before the tab exists is drawn when it does, and survives the tabs being set again', () => {
    const bar = made(ALL.slice(0, 2));
    bar.setBadge('social', 5);
    bar.setTabs(ALL);
    assert.equal(badgeOf('social').shown, '(5)');
    bar.setTabs(ALL);
    assert.equal(badgeOf('social').shown, '(5)');
  });

  test('the label of the tab is still its name alone for a screen reader reading the label span', () => {
    const bar = made();
    bar.setBadge('social', 7);
    const tab = tabsOf().find((n) => n.dataset.tab === 'social');
    assert.equal(tab.children.find((c) => c.classList?.contains('cr-gym-tab-label')).textContent, 'Social');
    assert.equal(tab.children.find((c) => c.classList?.contains('cr-gym-tab-badge')).getAttribute('aria-hidden'), 'true', 'the visible count is not read twice');
  });
});

describe('the wallet (spec 4.2)', () => {
  const link = () => all().find((n) => n.classList?.contains('cr-gym-wallet') && n.tagName === 'button');
  const plain = () => all().find((n) => n.classList?.contains('cr-gym-wallet') && n.tagName === 'p');
  const figureOf = (face) => all(face).find((n) => n.classList?.contains('cr-gym-wallet-figure')).textContent;
  const shown = () => [link(), plain()].filter((n) => n && !n.hidden);

  test('not drawn until the page has a wallet to show, and taken out again by null', () => {
    const bar = made();
    assert.deepEqual(shown(), []);
    assert.equal(bar.walletShown, false);
    bar.setWallet({ status: 'ready', balance: 1250 });
    assert.equal(shown().length, 1);
    assert.equal(bar.walletShown, true);
    bar.setWallet(null);
    assert.deepEqual(shown(), []);
  });

  test('with a Shop tab it is one button: the figure with its commas, and a name that says it opens the Shop', () => {
    const bar = made();
    bar.setWallet({ status: 'ready', balance: 1250 });
    const [face] = shown();
    assert.equal(face.tagName, 'button');
    assert.equal(figureOf(face), '1,250');
    assert.equal(face.getAttribute('aria-label'), 'Cage Cash 1,250. Open the shop.');
    assert.equal(face.dataset.status, 'ready');
    // The words and the figure are drawn for the eye; the button's own name is what is read.
    assert.ok(all(face).filter((n) => n.classList?.contains('cr-gym-wallet-words') || n.classList?.contains('cr-gym-wallet-figure')).every((n) => n.getAttribute('aria-hidden') === 'true'));
  });

  test('both words are in the box, Cage Cash and CC, so CSS can show one without a script', () => {
    const bar = made();
    bar.setWallet({ status: 'ready', balance: 5 });
    const [face] = shown();
    assert.equal(all(face).find((n) => n.classList?.contains('cr-gym-wallet-long')).textContent, 'Cage Cash');
    assert.equal(all(face).find((n) => n.classList?.contains('cr-gym-wallet-short')).textContent, 'CC');
  });

  test('a click opens the Shop tab through the same channel as the tabs, and the bar is not told twice for a tab that is selected', () => {
    const bar = made();
    bar.setWallet({ status: 'ready', balance: 10 });
    const seen = [];
    bar.onTab((id, node) => seen.push([id, node.classList.contains('cr-gym-wallet')]));
    click(shown()[0]);
    assert.deepEqual(seen, [['shop', true]]);
  });

  test('a balance of 0 is a real value and reads 0', () => {
    const bar = made();
    bar.setWallet({ status: 'ready', balance: 0 });
    assert.equal(figureOf(shown()[0]), '0');
    assert.equal(shown()[0].getAttribute('aria-label'), 'Cage Cash 0. Open the shop.');
  });

  test('loading reads ---- and never 0; an error reads ? and points at the Shop', () => {
    const bar = made();
    bar.setWallet({ status: 'loading' });
    assert.equal(figureOf(shown()[0]), '----');
    assert.equal(shown()[0].getAttribute('aria-label'), 'Cage Cash is loading.');
    assert.equal(shown()[0].dataset.status, 'loading');
    bar.setWallet({ status: 'error' });
    assert.equal(figureOf(shown()[0]), '?');
    assert.equal(shown()[0].getAttribute('aria-label'), 'Cage Cash could not be loaded. Open the shop for details.');
    assert.equal(shown()[0].dataset.status, 'error');
    bar.setWallet({ status: 'ready', balance: 7 });
    assert.equal(figureOf(shown()[0]), '7');
  });

  test('without a Shop tab it is plain text, not a button: nothing to press, nothing promised', () => {
    const bar = made([ALL[0], ALL[1]]);
    bar.setWallet({ status: 'ready', balance: 40 });
    const [face] = shown();
    assert.equal(face.tagName, 'p');
    assert.equal(figureOf(face), '40');
    assert.ok(all(face).some((n) => n.classList?.contains('cr-visually-hidden') && n.textContent === 'Cage Cash 40.'));
    assert.equal(face.getAttribute('role'), 'status');
    bar.setTabs(ALL);
    assert.equal(shown()[0].tagName, 'button', 'the Shop tab arrived: the wallet is its button');
  });

  test('busy locks the wallet with the rest of the bar, and a click does nothing then', () => {
    const bar = made();
    bar.setWallet({ status: 'ready', balance: 10 });
    const seen = [];
    bar.onTab((id) => seen.push(id));
    bar.setBusy(true);
    assert.equal(shown()[0].getAttribute('aria-disabled'), 'true');
    locked = true;
    click(shown()[0]);
    assert.deepEqual(seen, []);
    locked = false;
    bar.setBusy(false);
    assert.equal(shown()[0].getAttribute('aria-disabled'), null);
  });

  test('a new balance changes text only: the bar keeps its structure', () => {
    const bar = made();
    bar.setWallet({ status: 'ready', balance: 100 });
    const face = shown()[0];
    const count = all(face).length;
    bar.setWallet({ status: 'ready', balance: 12345 });
    assert.equal(shown()[0], face);
    assert.equal(all(face).length, count);
    assert.equal(figureOf(face), '12,345');
  });
});
