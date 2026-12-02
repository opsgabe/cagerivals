// The Customize tab (src/ui/gym-customize.js) built in a fake page: the DOM is written out as text for each state a
// player can reach and compared with tools/tests/snapshots/ui-customize.txt, then its behaviour is driven (categories,
// hover and focus previews, equip, a failed equip, a catalog that is slow or fails, touch, keyboard, busy) and what it
// must never say or do is checked. Run `UPDATE_SNAPSHOTS=1 node --test tools/tests/ui-customize.test.mjs` only for a
// change to the screen that is meant.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  describeFocus, findByClass, fire, installFakeDom, restoreDom, serializeTree,
} from './fake-dom.mjs';
import { createSnapshots } from './snapshot.mjs';
import { ROSTER as SMALL, memoryStorage } from './fake-env.mjs';
import { createInventory } from '../../src/services/fake/inventory.js';
import { createStore } from '../../src/services/fake/store.js';
import { fail, ok } from '../../src/services/contract.js';

let root;
let createCustomize;
let parent;
const snaps = createSnapshots('ui-customize');

// The test roster with every picker, the real skin tones and a few body sliders.
const ROSTER = {
  ...SMALL,
  pickers: undefined,
  skins: { Light: '#f1d2bb', Tan: '#d6a173', Olive: '#b08355', Brown: '#7d5236', Dark: '#4a2f22' },
  shape: ['build', 'arms', 'neck'],
};

before(async () => {
  root = installFakeDom();
  ({ createCustomize } = await import('../../src/ui/gym-customize.js'));
});
after(() => {
  snaps.finish();
  restoreDom();
  delete globalThis.matchMedia;
});
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
  document.activeElement = root;
  delete globalThis.matchMedia;
});

const look = (state, within) => {
  const node = within ? findByClass(parent, within) : parent;
  assert.ok(node, `no element with class ${within}`);
  snaps.check(state, `${describeFocus()}\n${serializeTree(node)}`);
};
const allNodes = (node = parent, out = []) => { out.push(node); node.children.forEach((c) => allNodes(c, out)); return out; };
const byClass = (name) => allNodes().filter((n) => n.classList?.contains(name));
const one = (name) => {
  const hit = byClass(name);
  assert.equal(hit.length, 1, `one element with class ${name}, found ${hit.length}`);
  return hit[0];
};
const card = (id) => allNodes().find((n) => n.dataset?.item === id);
const cat = (id) => allNodes().find((n) => n.dataset?.category === id && n.classList.contains('cr-cust-cat'));
const stateOf = (id) => card(id).dataset.state;
const wordOf = (id) => byClassIn(card(id), 'cr-cust-card-word').textContent;
function byClassIn(node, name) {
  const out = allNodes(node).filter((n) => n.classList?.contains(name));
  return out[0];
}
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const settle = () => sleep(0);
const key = (node, name) => fire(node, 'keydown', { key: name });

// A Customize panel wired to the fake inventory, the way gym-shell.js does it.
async function made({ equip, catalog, roster = ROSTER, activate = true, storage = memoryStorage() } = {}) {
  const inventory = createInventory({ store: createStore(storage), roster });
  const calls = [];
  const customize = createCustomize({
    roster,
    catalog: catalog ?? (() => inventory.catalog()),
    equip: (slot, itemId) => { calls.push(['equip', slot, itemId]); return (equip ?? ((s, i) => inventory.equip(s, i)))(slot, itemId); },
  });
  parent.append(customize.panel);
  customize.setHasInventory(true);
  customize.setInventory(inventory.current());
  inventory.subscribe((state) => customize.setInventory(state));
  const events = [];
  customize.onPreview((patch, item, line) => events.push(['preview', patch, line]));
  customize.onBody((field, value) => events.push(['body', field, value]));
  customize.onShape((shape) => events.push(['shape', shape]));
  customize.onCategory((id, pose) => events.push(['category', id, pose]));
  if (activate) {
    customize.setActive(true);
    await settle();
  }
  return { customize, inventory, calls, events };
}

describe('customize, looks', () => {
  test('hidden until the tab is open', async () => {
    const { customize } = await made({ activate: false });
    assert.equal(customize.panel.hidden, true);
    look('hidden');
  });

  test('Body: three pickers and the body section, categories for every cosmetic', async () => {
    await made();
    look('body');
  });

  test('Skin: a card per tone, Tan equipped', async () => {
    const { customize } = await made();
    customize.setCategory('skin');
    look('skin');
  });

  test('Shorts: Red equipped, the rest owned', async () => {
    const { customize } = await made();
    customize.setCategory('shorts');
    look('shorts');
  });

  test('Gloves: Black equipped', async () => {
    const { customize } = await made();
    customize.setCategory('gloves');
    look('gloves');
  });

  test('the catalog is on its way: skeleton cards of the same size, and every category listed', async () => {
    const { customize } = await made({ catalog: () => new Promise(() => {}) });
    customize.setCategory('shorts');
    assert.equal(customize.catalogState, 'loading');
    look('loading', 'cr-cust');
  });

  test('the catalog did not load: its message and Try again where the cards would be, none for Body', async () => {
    const { customize } = await made({ catalog: async () => fail('TIMEOUT', 'The service did not answer. Check your connection and try again.') });
    assert.equal(customize.message, '', 'Body has nothing to say about it');
    customize.setCategory('shorts');
    look('catalog failed', 'cr-cust');
  });

  test('a card is previewed: dashed edge, the word Previewing, the caption line', async () => {
    const { customize } = await made();
    customize.setCategory('shorts');
    fire(card('shorts-blue'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(120);
    look('previewing', 'cr-cust-grid');
    assert.equal(customize.previewId, 'shorts-blue');
  });

  test('an equip waits for its answer: the card already says Equipped and is busy', async () => {
    const { customize } = await made({ equip: () => new Promise(() => {}) });
    customize.setCategory('shorts');
    card('shorts-blue').click();
    look('equip in flight', 'cr-cust-grid');
    assert.equal(customize.message, '');
  });

  test('an equip that failed: the card goes back and the line says why', async () => {
    const { customize } = await made({ equip: async () => fail('STORAGE_UNAVAILABLE') });
    customize.setCategory('shorts');
    card('shorts-blue').click();
    await settle();
    look('equip failed', 'cr-cust');
  });
});

describe('customize, behaviour', () => {
  test('the tab opens on Body; opening loads the catalog once and the three cosmetic categories follow', async () => {
    const { customize } = await made();
    assert.equal(customize.category, 'body');
    assert.deepEqual(customize.categories, ['body', 'skin', 'shorts', 'gloves']);
    assert.equal(customize.catalogState, 'ready');
  });

  test('choosing a category asks the camera for its pose, and a click on the chosen one does not ask again', async () => {
    const { customize, events } = await made();
    cat('skin').click();
    cat('skin').click();
    cat('gloves').click();
    assert.deepEqual(events.filter((e) => e[0] === 'category'), [['category', 'skin', 'skin'], ['category', 'gloves', 'gloves']]);
    assert.equal(customize.pose, 'gloves');
  });

  test('the chosen category is aria-selected and its panel is named by it', async () => {
    const { customize } = await made();
    cat('shorts').click();
    assert.equal(cat('shorts').getAttribute('aria-selected'), 'true');
    assert.equal(cat('body').getAttribute('aria-selected'), 'false');
    assert.equal(one('cr-cust-panel').getAttribute('aria-labelledby'), cat('shorts').id);
    assert.equal(one('cr-cust-title').textContent, 'Shorts');
    assert.equal(customize.category, 'shorts');
  });

  test('click equips: the service is asked once, the card says Equipped, the old one Owned', async () => {
    const { customize, calls } = await made();
    customize.setCategory('shorts');
    card('shorts-blue').click();
    await settle();
    assert.deepEqual(calls, [['equip', 'shorts', 'shorts-blue']]);
    assert.equal(stateOf('shorts-blue'), 'equipped');
    assert.equal(stateOf('shorts-red'), 'owned');
    assert.equal(card('shorts-blue').getAttribute('aria-pressed'), 'true');
    assert.equal(card('shorts-red').getAttribute('aria-pressed'), 'false');
    assert.equal(customize.message, '');
  });

  test('Enter on a focused card equips it (a card is a button)', async () => {
    const { customize, calls } = await made();
    customize.setCategory('gloves');
    card('gloves-white').focus();
    card('gloves-white').click(); // what Enter and Space do on a button
    await settle();
    assert.deepEqual(calls, [['equip', 'gloves', 'gloves-white']]);
    assert.equal(stateOf('gloves-white'), 'equipped');
  });

  test('the worn card does nothing when clicked, and a second click during an equip is ignored', async () => {
    const { customize, calls } = await made({ equip: () => new Promise(() => {}) });
    customize.setCategory('shorts');
    card('shorts-red').click();
    assert.deepEqual(calls, []);
    card('shorts-blue').click();
    card('shorts-black').click();
    assert.equal(calls.length, 1);
  });

  test('a failed equip shows the contract\'s plain words in an alert, and the next action clears it', async () => {
    const { customize } = await made({ equip: async () => fail('ITEM_NOT_OWNED') });
    customize.setCategory('shorts');
    card('shorts-blue').click();
    await settle();
    assert.equal(customize.message, 'You do not own that item yet. Buy it in the shop first.');
    assert.equal(one('cr-cust-line-text').getAttribute('role'), 'alert');
    assert.equal(stateOf('shorts-red'), 'equipped', 'the card went back');
    customize.setCategory('skin');
    assert.equal(customize.message, '', 'another category starts clean');
  });

  test('a service that rejects is treated as a failure, never as a crash', async () => {
    const { customize } = await made({ equip: async () => { throw new Error('boom'); } });
    customize.setCategory('shorts');
    card('shorts-blue').click();
    await settle();
    assert.match(customize.message, /could not be saved/);
    assert.equal(stateOf('shorts-red'), 'equipped');
  });

  test('hover previews after the pointer settles, and leaving puts the look back after a moment', async () => {
    const { customize, events } = await made();
    customize.setCategory('shorts');
    fire(card('shorts-blue'), 'pointerenter', { pointerType: 'mouse' });
    assert.deepEqual(events.filter((e) => e[0] === 'preview'), []);
    await sleep(120);
    assert.deepEqual(events.filter((e) => e[0] === 'preview'), [['preview', { shorts: '#1d4fd6' }, 'Previewing: Blue shorts']]);
    assert.equal(wordOf('shorts-blue'), 'Previewing');
    fire(card('shorts-blue'), 'pointerleave', { pointerType: 'mouse' });
    await sleep(220);
    assert.deepEqual(events.filter((e) => e[0] === 'preview').at(-1), ['preview', null, '']);
    assert.equal(wordOf('shorts-blue'), 'Owned');
    assert.equal(customize.previewId, null);
  });

  test('keyboard focus previews too, and blur restores', async () => {
    const { customize, events } = await made();
    customize.setCategory('gloves');
    fire(card('gloves-blue'), 'focus');
    await sleep(120);
    assert.deepEqual(events.filter((e) => e[0] === 'preview').at(-1)[1], { gloves: '#1d4fd6' });
    fire(card('gloves-blue'), 'blur');
    await sleep(220);
    assert.equal(events.filter((e) => e[0] === 'preview').at(-1)[1], null);
  });

  test('a preview never survives: closing the tab, changing category or equipping the item takes it off or keeps it right', async () => {
    const { customize, events } = await made();
    customize.setCategory('shorts');
    fire(card('shorts-blue'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(120);
    customize.setCategory('skin');
    assert.equal(customize.previewId, null);
    assert.deepEqual(events.filter((e) => e[0] === 'preview').at(-1), ['preview', null, '']);
    customize.setCategory('gloves');
    fire(card('gloves-blue'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(120);
    assert.equal(customize.previewId, 'gloves-blue');
    customize.setActive(false);
    assert.equal(customize.previewId, null);
    assert.deepEqual(events.filter((e) => e[0] === 'preview').at(-1), ['preview', null, '']);
  });

  test('moving the pointer on and off quickly previews nothing', async () => {
    const { customize, events } = await made();
    customize.setCategory('shorts');
    fire(card('shorts-blue'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(30);
    fire(card('shorts-blue'), 'pointerleave', { pointerType: 'mouse' });
    await sleep(300);
    assert.deepEqual(events.filter((e) => e[0] === 'preview'), []);
  });

  test('touch: the first tap previews and shows the action, the second equips (D24)', async () => {
    globalThis.matchMedia = (query) => ({ matches: query === '(hover: none)' });
    const { customize, calls, events } = await made();
    customize.setCategory('shorts');
    fire(card('shorts-blue'), 'pointerenter', { pointerType: 'touch' }); // a touch makes no hover preview
    await sleep(120);
    assert.deepEqual(events.filter((e) => e[0] === 'preview'), []);
    card('shorts-blue').click();
    assert.deepEqual(calls, []);
    assert.equal(customize.previewId, 'shorts-blue');
    assert.equal(wordOf('shorts-blue'), 'Equip');
    card('shorts-blue').click();
    await settle();
    assert.deepEqual(calls, [['equip', 'shorts', 'shorts-blue']]);
    assert.equal(stateOf('shorts-blue'), 'equipped');
  });

  test('touch: tapping another card previews that one instead', async () => {
    globalThis.matchMedia = (query) => ({ matches: query === '(hover: none)' });
    const { customize, calls } = await made();
    customize.setCategory('shorts');
    card('shorts-blue').click();
    card('shorts-black').click();
    assert.equal(customize.previewId, 'shorts-black');
    assert.deepEqual(calls, []);
  });

  test('Body: a picker change is reported with its field and value, and shows the new value', async () => {
    const { customize, events } = await made();
    const select = allNodes().find((n) => n.tagName === 'select' && n.name === 'height');
    select.value = '1.90';
    fire(select, 'change');
    assert.deepEqual(events.filter((e) => e[0] === 'body'), [['body', 'height', '1.90']]);
    customize.setBody({ model: 'Character_Male_45', height: '1.80', weight: 'Heavyweight' });
    assert.equal(allNodes().find((n) => n.tagName === 'select' && n.name === 'model').value, 'Character_Male_45');
    assert.equal(select.value, '1.80');
  });

  test('Body: the sliders report a clean shape when one is let go', async () => {
    const { events } = await made();
    const slider = allNodes().find((n) => n.tagName === 'input' && n.name === 'arms') ?? allNodes().find((n) => n.tagName === 'input');
    assert.ok(slider, 'there is a slider');
    slider.value = '3';
    fire(slider, 'change');
    const shape = events.find((e) => e[0] === 'shape');
    assert.ok(shape, 'a shape was reported');
    assert.equal(typeof shape[1], 'object');
  });

  test('Body: setShape shows a saved shape in the section', async () => {
    const { customize } = await made();
    customize.setShape({ arms: 4 });
    const summary = allNodes().find((n) => n.classList?.contains('cr-body-state'));
    assert.equal(summary.textContent, 'Custom');
    customize.setShape(null);
    assert.equal(summary.textContent, 'Stock');
  });

  test('a service with no inventory offers Body alone and never asks for a catalog', async () => {
    let asked = 0;
    const customize = createCustomize({ roster: ROSTER, catalog: () => { asked += 1; return ok([]); }, equip: () => ok() });
    parent.append(customize.panel);
    customize.setHasInventory(false);
    customize.setActive(true);
    await settle();
    assert.deepEqual(customize.categories, ['body']);
    assert.equal(asked, 0);
  });

  test('Try again loads the catalog again', async () => {
    let attempts = 0;
    const { customize, inventory } = await made({
      catalog: async () => { attempts += 1; return attempts === 1 ? fail('TIMEOUT') : inventory.catalog(); },
    });
    customize.setCategory('shorts');
    assert.equal(customize.catalogState, 'failed');
    assert.equal(one('cr-cust-retry').hidden, false);
    one('cr-cust-retry').click();
    await settle();
    assert.equal(customize.catalogState, 'ready');
    assert.equal(customize.message, '');
    assert.equal(stateOf('shorts-red'), 'equipped');
    assert.equal(attempts, 2);
  });

  test('opening the tab again after a failure tries again by itself', async () => {
    let attempts = 0;
    const { customize, inventory } = await made({
      catalog: async () => { attempts += 1; return attempts === 1 ? fail('TIMEOUT') : inventory.catalog(); },
    });
    customize.setActive(false);
    customize.setActive(true);
    await settle();
    assert.equal(customize.catalogState, 'ready');
    assert.equal(attempts, 2);
  });

  test('busy locks every control: cards, pickers and the sliders; a click does nothing', async () => {
    const { customize, calls } = await made();
    customize.setCategory('shorts');
    customize.setBusy(true);
    assert.equal(card('shorts-blue').getAttribute('aria-disabled'), 'true');
    card('shorts-blue').click();
    assert.deepEqual(calls, []);
    assert.ok(allNodes().filter((n) => n.tagName === 'select').every((n) => n.disabled));
    customize.setBusy(false);
    assert.equal(card('shorts-blue').getAttribute('aria-disabled'), null);
    card('shorts-blue').click();
    assert.equal(calls.length, 1);
  });

  test('an inventory update from outside (another tab, a repaired file) is drawn', async () => {
    const { customize, inventory } = await made();
    customize.setCategory('gloves');
    await inventory.equip('gloves', 'gloves-red');
    assert.equal(stateOf('gloves-red'), 'equipped');
    assert.equal(stateOf('gloves-black'), 'owned');
  });
});

describe('customize, keyboard and focus', () => {
  test('the category list is one Tab stop, the chosen one, and arrows move the focus without choosing', async () => {
    const { customize } = await made();
    assert.equal(cat('body').tabIndex, 0);
    assert.ok(['skin', 'shorts', 'gloves'].every((id) => cat(id).tabIndex === -1));
    cat('body').focus();
    key(cat('body'), 'ArrowDown');
    assert.equal(document.activeElement, cat('skin'));
    assert.equal(customize.category, 'body', 'an arrow only moves focus');
    key(cat('skin'), 'End');
    assert.equal(document.activeElement, cat('gloves'));
    key(cat('gloves'), 'ArrowDown');
    assert.equal(document.activeElement, cat('body'), 'wraps round');
  });

  test('the item grid is one Tab stop (the worn card), and arrows move in two dimensions', async () => {
    const { customize } = await made();
    customize.setCategory('skin');
    const cards = byClass('cr-cust-card');
    assert.equal(cards.filter((n) => n.tabIndex === 0).length, 1);
    assert.equal(card('skin-tan').tabIndex, 0);
    card('skin-tan').focus();
    key(card('skin-tan'), 'ArrowRight');
    assert.equal(document.activeElement, card('skin-olive'));
    key(card('skin-olive'), 'ArrowDown');
    assert.equal(document.activeElement, card('skin-olive'), 'there is no row under the last full one: it stays');
    key(card('skin-olive'), 'ArrowLeft');
    key(card('skin-tan'), 'ArrowDown'); // three columns when the page cannot measure them
    assert.equal(document.activeElement, card('skin-dark'));
    key(card('skin-dark'), 'Home');
    assert.equal(document.activeElement, card('skin-light'));
    assert.equal(customize.category, 'skin');
  });

  test('equipping keeps focus on the card: the grid is not rebuilt under the player', async () => {
    const { customize } = await made();
    customize.setCategory('shorts');
    card('shorts-blue').focus();
    card('shorts-blue').click();
    await settle();
    assert.equal(document.activeElement, card('shorts-blue'));
    assert.equal(card('shorts-blue').isConnected, true);
  });

  test('choosing a category keeps focus on its button', async () => {
    await made();
    cat('skin').focus();
    cat('skin').click();
    assert.equal(document.activeElement, cat('skin'));
  });

  test('focusCategory puts focus on the chosen category', async () => {
    const { customize } = await made();
    customize.setCategory('gloves');
    customize.focusCategory();
    assert.equal(document.activeElement, cat('gloves'));
  });
});

describe('customize, what it must never do', () => {
  test('no text says "Coming later" or offers a Hair category, and no priced item is shown without a wallet', async () => {
    const { customize } = await made();
    for (const id of ['body', 'skin', 'shorts', 'gloves']) {
      customize.setCategory(id);
      const text = allNodes(parent).map((n) => (n.tagName === '#text' ? n._text : '')).join(' ');
      assert.doesNotMatch(text, /coming later|hair|cage cash|costs/i, id);
    }
    assert.equal(byClass('cr-cust-card').filter((n) => n.dataset.state === 'locked').length, 0);
  });

  test('an item\'s name is text, never markup', async () => {
    const hostile = [{
      id: 'shorts-x', slot: 'shorts', label: '<img src=x onerror=alert(1)>', price: 0, value: '#c0182b',
    }];
    const customize = createCustomize({ roster: ROSTER, catalog: async () => ok(hostile), equip: async () => ok() });
    parent.append(customize.panel);
    customize.setHasInventory(true);
    customize.setInventory({ owned: ['shorts-x'], equipped: { shorts: 'shorts-x' } });
    customize.setActive(true);
    await settle();
    customize.setCategory('shorts');
    const name = byClass('cr-cust-card-name')[0];
    assert.equal(name.textContent, '<img src=x onerror=alert(1)>');
    assert.equal(name.children.length, 1);
    assert.equal(name.children[0].tagName, '#text');
  });

  test('every card says its state in words', async () => {
    const { customize } = await made();
    for (const id of ['skin', 'shorts', 'gloves']) {
      customize.setCategory(id);
      for (const node of byClass('cr-cust-card')) assert.match(wordOf(node.dataset.item), /^(Equipped|Owned)$/);
    }
  });

  test('insets: none while hidden, and a right or bottom share while open', async () => {
    globalThis.innerWidth = 1000;
    globalThis.innerHeight = 600;
    const { customize } = await made({ activate: false });
    assert.equal(customize.insets(), null);
    customize.setActive(true);
    const box = one('cr-cust-panel');
    box.getBoundingClientRect = () => ({ left: 600, right: 984, top: 56, bottom: 584 });
    assert.deepEqual(customize.insets(), { right: 400, bottom: 0 });
    box.getBoundingClientRect = () => ({ left: 0, right: 1000, top: 300, bottom: 400 });
    assert.deepEqual(customize.insets(), { right: 0, bottom: 300 });
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  });
});

describe('customize with a wallet: Locked cards (spec 4.5, 5.5)', () => {
  // The roster can dress the three priced colours, so the shorts and gloves categories hold them.
  const PRICED = { ...ROSTER, colors: { ...ROSTER.colors, Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3' } };

  async function withWallet({ balance = 1250, ...rest } = {}) {
    const made_ = await made({ roster: PRICED, ...rest });
    const bought = [];
    made_.customize.onBuy((item, node) => bought.push([item.id, node === card(item.id), item.price]));
    made_.customize.setWallet({ on: true, balance });
    made_.customize.setCategory('shorts');
    return { ...made_, bought };
  }

  test('without a wallet the priced colours are not listed at all (D21)', async () => {
    const { customize } = await made({ roster: PRICED });
    customize.setCategory('shorts');
    assert.deepEqual(allNodes().filter((n) => n.dataset?.item).map((n) => n.dataset.item), ['shorts-red', 'shorts-blue', 'shorts-black', 'shorts-white']);
  });

  test('with a wallet they are listed after the free ones, each Locked with its price in words', async () => {
    await withWallet();
    assert.deepEqual(allNodes().filter((n) => n.dataset?.item).map((n) => `${n.dataset.item}:${n.dataset.state}`), [
      'shorts-red:equipped', 'shorts-blue:owned', 'shorts-black:owned', 'shorts-white:owned',
      'shorts-gold:locked', 'shorts-green:locked', 'shorts-purple:locked',
    ]);
    assert.equal(wordOf('shorts-gold'), 'Costs 300 Cage Cash.');
    look('shorts with a wallet', 'cr-cust-grid');
  });

  test('a short balance says how much more, in words', async () => {
    await withWallet({ balance: 120 });
    assert.equal(wordOf('shorts-gold'), 'Costs 300 Cage Cash. You need 180 more.');
  });

  test('a wallet that has not answered lists them with the price and no shortfall', async () => {
    const { customize } = await withWallet();
    customize.setWallet({ on: true, balance: null });
    assert.equal(stateOf('shorts-gold'), 'locked');
    assert.equal(wordOf('shorts-gold'), 'Costs 300 Cage Cash.');
  });

  test('a Locked card asks the page for the confirm and neither equips nor buys by itself', async () => {
    const { calls, bought } = await withWallet();
    card('shorts-gold').click();
    await settle();
    assert.deepEqual(bought, [['shorts-gold', true, 300]]);
    assert.deepEqual(calls, []);
    assert.equal(stateOf('shorts-gold'), 'locked');
  });

  test('hovering a Locked card previews it, so it can be seen before it is paid for', async () => {
    const { events } = await withWallet();
    fire(card('shorts-purple'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(120);
    assert.deepEqual(events.at(-1), ['preview', { shorts: '#6b2fb3' }, 'Previewing: Purple shorts']);
  });

  test('touch: the first tap previews and the card reads Buy with the price; the second tap asks for the confirm', async () => {
    globalThis.matchMedia = (query) => ({ matches: query === '(hover: none)' });
    const { bought, customize } = await withWallet();
    card('shorts-gold').click();
    assert.equal(customize.previewId, 'shorts-gold');
    assert.equal(wordOf('shorts-gold'), 'Buy, 300 Cage Cash');
    assert.deepEqual(bought, []);
    card('shorts-gold').click();
    assert.deepEqual(bought, [['shorts-gold', true, 300]]);
  });

  test('a bought item is Owned, and the next press equips it', async () => {
    const { customize, calls, inventory } = await withWallet();
    customize.setInventory({ owned: [...inventory.current().owned, 'shorts-gold'], equipped: inventory.current().equipped });
    assert.equal(stateOf('shorts-gold'), 'owned');
    card('shorts-gold').click();
    await settle();
    assert.deepEqual(calls, [['equip', 'shorts', 'shorts-gold']]);
  });

  test('a fight loading locks the Locked cards too', async () => {
    const { customize, bought } = await withWallet();
    customize.setBusy(true);
    card('shorts-gold').click();
    assert.deepEqual(bought, []);
  });

  test('say() puts the service\'s words under the grid, and an empty text takes them away', async () => {
    const { customize } = await withWallet();
    customize.say('That item is not in the shop. Reload the page and try again.');
    assert.equal(customize.message, 'That item is not in the shop. Reload the page and try again.');
    customize.say('');
    assert.equal(customize.message, '');
  });
});
