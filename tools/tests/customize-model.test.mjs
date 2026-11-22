// The Customize tab's logic with no DOM in it (src/ui/customize-model.js): which categories exist, what each card says,
// what a tap does on a screen with and without hover, and when a hover becomes a preview. Time is stepped by hand.
// Run from the repo root: node --test tools/tests/

import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom } from './fake-dom.mjs';
import { ROSTER } from './fake-env.mjs';
import { CATALOG, isFree } from '../../src/services/catalog.js';

let model;
before(async () => {
  installFakeDom();
  model = await import('../../src/ui/customize-model.js');
});

// What a new player owns: the free items. The priced ones are in `ALL`, for the cases that have a wallet.
const OWNED = CATALOG.filter(isFree).map((item) => item.id);
const INVENTORY = { owned: OWNED, equipped: { skin: 'skin-tan', shorts: 'shorts-red', gloves: 'gloves-black' } };
const ITEMS = CATALOG.filter(isFree).map((item) => ({ ...item }));
const ALL = CATALOG.map((item) => ({ ...item }));
const GOLD = {
  id: 'shorts-gold', slot: 'shorts', label: 'Gold', price: 300, value: '#d4a017',
};
const ids = (list) => list.map((entry) => entry.id);

describe('categoriesFor', () => {
  test('Body first, then Skin, Shorts and Gloves when there is an inventory with items', () => {
    assert.deepEqual(ids(model.categoriesFor({ roster: ROSTER, items: ITEMS, hasInventory: true })), ['body', 'skin', 'shorts', 'gloves']);
  });

  test('without an inventory only Body is offered, since it needs none', () => {
    assert.deepEqual(ids(model.categoriesFor({ roster: ROSTER, items: ITEMS, hasInventory: false })), ['body']);
  });

  test('a category with no items is not listed', () => {
    const noGloves = ITEMS.filter((item) => item.slot !== 'gloves');
    assert.deepEqual(ids(model.categoriesFor({ roster: ROSTER, items: noGloves, hasInventory: true })), ['body', 'skin', 'shorts']);
  });

  test('Hair is never a category (Q2)', () => {
    const withHair = [...ITEMS, { id: 'hair-long', slot: 'hair', label: 'Long', price: 0, value: 'Long' }];
    assert.equal(ids(model.categoriesFor({ roster: ROSTER, items: withHair, hasInventory: true })).includes('hair'), false);
    assert.equal(model.CATEGORIES.some((c) => c.id === 'hair'), false);
  });

  test('priced items alone do not make a category until there is a wallet (D21)', () => {
    assert.deepEqual(ids(model.categoriesFor({ roster: ROSTER, items: [GOLD], hasInventory: true, wallet: false })), ['body']);
    assert.deepEqual(ids(model.categoriesFor({ roster: ROSTER, items: [GOLD], hasInventory: true, wallet: true })), ['body', 'shorts']);
  });

  test('until the catalog has answered the three cosmetic categories are listed, so the grid can show its skeleton or its error', () => {
    assert.deepEqual(ids(model.categoriesFor({ roster: ROSTER, items: [], hasInventory: true, loaded: false })), ['body', 'skin', 'shorts', 'gloves']);
    assert.deepEqual(ids(model.categoriesFor({ roster: ROSTER, items: [], hasInventory: false, loaded: false })), ['body']);
  });

  test('Body is there when the roster has sliders only, and absent when the roster offers nothing to change', () => {
    assert.deepEqual(ids(model.categoriesFor({ roster: { pickers: [], shape: ['arms'] } })), ['body']);
    assert.deepEqual(ids(model.categoriesFor({ roster: { pickers: [] } })), []);
  });

  test('each category names its camera pose', () => {
    assert.deepEqual({ ...model.POSE_OF }, { body: 'body', skin: 'skin', shorts: 'shorts', gloves: 'gloves' });
  });
});

describe('cardsFor', () => {
  const cards = (extra = {}) => model.cardsFor({ slot: 'shorts', items: ITEMS, inventory: INVENTORY, ...extra });

  test('one card per item of the slot, in catalog order, the worn one Equipped and the rest Owned', () => {
    const list = cards();
    assert.deepEqual(ids(list), ['shorts-red', 'shorts-blue', 'shorts-black', 'shorts-white']);
    assert.deepEqual(list.map((c) => c.state), ['equipped', 'owned', 'owned', 'owned']);
    assert.deepEqual(list.map((c) => c.text), ['Equipped', 'Owned', 'Owned', 'Owned']);
    assert.equal(list[0].value, '#c0182b');
  });

  test('an equip in flight already says Equipped, is busy, and the old one says Owned', () => {
    const list = cards({ pending: { slot: 'shorts', itemId: 'shorts-blue' } });
    assert.deepEqual(list.map((c) => c.state), ['owned', 'equipped', 'owned', 'owned']);
    assert.deepEqual(list.map((c) => c.busy), [false, true, false, false]);
  });

  test('an equip in flight for another slot changes nothing here', () => {
    const list = cards({ pending: { slot: 'gloves', itemId: 'gloves-blue' } });
    assert.equal(list[0].state, 'equipped');
    assert.ok(list.every((c) => !c.busy));
  });

  test('the previewed card is marked, unless it is the worn one', () => {
    assert.deepEqual(cards({ previewId: 'shorts-blue' }).map((c) => c.previewing), [false, true, false, false]);
    assert.ok(cards({ previewId: 'shorts-red' }).every((c) => !c.previewing));
  });

  test('items of other slots are not listed', () => {
    assert.ok(cards().every((c) => c.slot === 'shorts'));
    assert.deepEqual(model.cardsFor({ slot: 'hair', items: ITEMS, inventory: INVENTORY }), []);
  });

  test('an item the player does not own is not listed without a wallet (D21)', () => {
    const list = model.cardsFor({ slot: 'shorts', items: [...ITEMS, GOLD], inventory: INVENTORY });
    assert.equal(ids(list).includes('shorts-gold'), false);
  });

  test('with a wallet every priced item is listed after the free ones, Locked until bought, and a bought one is Owned', () => {
    const list = model.cardsFor({ slot: 'shorts', items: ALL, inventory: INVENTORY, balance: 1000 });
    assert.deepEqual(list.map((c) => [c.id, c.state]), [
      ['shorts-red', 'equipped'], ['shorts-blue', 'owned'], ['shorts-black', 'owned'], ['shorts-white', 'owned'],
      ['shorts-gold', 'locked'], ['shorts-green', 'locked'], ['shorts-purple', 'locked'],
    ]);
    const bought = model.cardsFor({ slot: 'shorts', items: ALL, inventory: { ...INVENTORY, owned: [...OWNED, 'shorts-gold'] }, balance: 700 });
    assert.equal(bought.find((c) => c.id === 'shorts-gold').state, 'owned');
    assert.equal(bought.find((c) => c.id === 'shorts-gold').text, 'Owned');
  });

  test('a wallet that has not answered lists the priced items as Locked with the price and no shortfall, never a wrong one', () => {
    for (const balance of [null, undefined, NaN, -1]) {
      const list = model.cardsFor({ slot: 'gloves', items: ALL, inventory: INVENTORY, balance, wallet: true });
      const gold = list.find((c) => c.id === 'gloves-gold');
      assert.equal(gold.state, 'locked');
      assert.equal(gold.text, 'Costs 250 Cage Cash.');
    }
    assert.equal(model.cardsFor({ slot: 'gloves', items: ALL, inventory: INVENTORY, balance: null }).some((c) => c.state === 'locked'), false, 'and with no wallet at all they are not listed');
  });

  test('with a wallet a priced item is Locked and says its price in words, and how much more is needed (7.5)', () => {
    const rich = model.cardsFor({ slot: 'shorts', items: [...ITEMS, GOLD], inventory: INVENTORY, balance: 1250 });
    const gold = rich.find((c) => c.id === 'shorts-gold');
    assert.equal(gold.state, 'locked');
    assert.equal(gold.text, 'Costs 300 Cage Cash.');
    const poor = model.cardsFor({ slot: 'shorts', items: [...ITEMS, GOLD], inventory: INVENTORY, balance: 180 });
    assert.equal(poor.find((c) => c.id === 'shorts-gold').text, 'Costs 300 Cage Cash. You need 120 more.');
    const exact = model.cardsFor({ slot: 'shorts', items: [...ITEMS, GOLD], inventory: INVENTORY, balance: 300 });
    assert.equal(exact.find((c) => c.id === 'shorts-gold').text, 'Costs 300 Cage Cash.');
  });

  test('state is always said in words', () => {
    for (const card of cards()) assert.ok(card.text.length > 0);
  });

  test('a missing inventory shows nothing owned and so no cards', () => {
    assert.deepEqual(model.cardsFor({ slot: 'shorts', items: ITEMS, inventory: undefined }), []);
  });
});

describe('cardAction', () => {
  const card = (state) => ({ id: 'x', state });

  test('with hover: Equipped does nothing, Owned equips, Locked opens the buy confirm', () => {
    assert.equal(model.cardAction(card('equipped')), 'none');
    assert.equal(model.cardAction(card('owned')), 'equip');
    assert.equal(model.cardAction(card('locked')), 'buy');
  });

  test('on touch the first tap previews and the second does the action (D24)', () => {
    assert.equal(model.cardAction(card('owned'), { touch: true, previewId: null }), 'preview');
    assert.equal(model.cardAction(card('owned'), { touch: true, previewId: 'other' }), 'preview');
    assert.equal(model.cardAction(card('owned'), { touch: true, previewId: 'x' }), 'equip');
    assert.equal(model.cardAction(card('locked'), { touch: true, previewId: 'x' }), 'buy');
    assert.equal(model.cardAction(card('equipped'), { touch: true, previewId: null }), 'none');
  });
});

describe('previewPatch and previewingLine', () => {
  test('a patch for a slot, null for anything else', () => {
    assert.deepEqual(model.previewPatch(ITEMS.find((i) => i.id === 'shorts-blue')), { shorts: '#1d4fd6' });
    assert.deepEqual(model.previewPatch(ITEMS.find((i) => i.id === 'skin-dark')), { skin: '#4a2f22' });
    assert.equal(model.previewPatch(null), null);
    assert.equal(model.previewPatch({ slot: 'hair', value: 'Long' }), null);
  });

  test('the line under the fighter', () => {
    assert.equal(model.previewingLine(GOLD), 'Previewing: Gold shorts');
    assert.equal(model.previewingLine(ITEMS.find((i) => i.id === 'skin-olive')), 'Previewing: Olive skin');
    assert.equal(model.previewingLine(ITEMS.find((i) => i.id === 'gloves-white')), 'Previewing: White gloves');
    assert.equal(model.previewingLine(null), '');
  });
});

describe('createPreviewGate: hover to preview without flicker', () => {
  // A clock the test moves by hand.
  function clock() {
    let now = 0;
    let next = 1;
    const timers = new Map();
    return {
      setTimer(fn, ms) { const id = next++; timers.set(id, { at: now + ms, fn }); return id; },
      clearTimer(id) { timers.delete(id); },
      advance(ms) {
        now += ms;
        for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && timers.has(id)) { timers.delete(id); t.fn(); }
      },
      get pending() { return timers.size; },
    };
  }
  const A = { id: 'a' };
  const B = { id: 'b' };

  function gate() {
    const c = clock();
    const log = [];
    const g = model.createPreviewGate({
      onPreview: (item) => log.push(`preview ${item.id}`),
      onRestore: () => log.push('restore'),
      setTimer: c.setTimer, clearTimer: c.clearTimer,
    });
    return { c, log, g };
  }

  test('a card is previewed 80 ms after the pointer settles, not before', () => {
    const { c, log, g } = gate();
    g.enter(A);
    c.advance(79);
    assert.deepEqual(log, []);
    c.advance(1);
    assert.deepEqual(log, ['preview a']);
    assert.equal(g.shown, 'a');
  });

  test('passing over a card faster than that previews nothing', () => {
    const { c, log, g } = gate();
    g.enter(A);
    c.advance(40);
    g.leave();
    c.advance(1000);
    assert.deepEqual(log, []);
    assert.equal(c.pending, 0);
  });

  test('leaving restores the committed look only after 150 ms', () => {
    const { c, log, g } = gate();
    g.enter(A);
    c.advance(80);
    g.leave();
    c.advance(149);
    assert.deepEqual(log, ['preview a']);
    c.advance(1);
    assert.deepEqual(log, ['preview a', 'restore']);
    assert.equal(g.shown, null);
  });

  test('moving from one card to the next never shows the committed look in between', () => {
    const { c, log, g } = gate();
    g.enter(A);
    c.advance(80);
    g.leave();
    c.advance(100);
    g.enter(B);
    c.advance(80);
    c.advance(1000);
    assert.deepEqual(log, ['preview a', 'preview b']);
  });

  test('coming back to the card already shown does nothing', () => {
    const { c, log, g } = gate();
    g.enter(A);
    c.advance(80);
    g.leave();
    c.advance(50);
    g.enter(A);
    c.advance(1000);
    assert.deepEqual(log, ['preview a']);
  });

  test('a second leave while a restore waits does not start another', () => {
    const { c, log, g } = gate();
    g.enter(A);
    c.advance(80);
    g.leave();
    g.leave();
    c.advance(1000);
    assert.deepEqual(log, ['preview a', 'restore']);
  });

  test('show() previews at once (a touch tap) and a leave still restores it', () => {
    const { c, log, g } = gate();
    g.show(A);
    assert.deepEqual(log, ['preview a']);
    g.leave();
    c.advance(150);
    assert.deepEqual(log, ['preview a', 'restore']);
  });

  test('reset() drops everything pending and forgets what was shown, with no restore call', () => {
    const { c, log, g } = gate();
    g.enter(A);
    c.advance(80);
    g.leave();
    g.reset();
    c.advance(1000);
    assert.deepEqual(log, ['preview a']);
    assert.equal(g.shown, null);
    assert.equal(c.pending, 0);
  });

  test('a leave with nothing shown restores nothing', () => {
    const { c, log, g } = gate();
    g.leave();
    c.advance(1000);
    assert.deepEqual(log, []);
  });
});
