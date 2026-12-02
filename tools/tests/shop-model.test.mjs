// The logic of the Shop, the buy dialog and the wallet in the bar (src/ui/shop-model.js) and what a finished fight pays
// (src/shell/fight-pay.js), with no page in them: the cards and their words, the confirm's rows and when Buy may be
// pressed, the wallet's faces (a loading balance is never a made-up 0), the request id, and the pay-once rule.

import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom } from './fake-dom.mjs';
import { CATALOG } from '../../src/services/catalog.js';
import { createWallet } from '../../src/services/fake/wallet.js';
import { createStore } from '../../src/services/fake/store.js';
import { memoryStorage } from './fake-env.mjs';

let model;
let payFight;
before(async () => {
  installFakeDom();
  model = await import('../../src/ui/shop-model.js');
  ({ payFight } = await import('../../src/shell/fight-pay.js'));
});

const ITEMS = CATALOG.map((item) => ({ ...item }));
const FREE = CATALOG.filter((item) => item.price === 0).map((item) => item.id);
const INVENTORY = { owned: FREE, equipped: { skin: 'skin-tan', shorts: 'shorts-red', gloves: 'gloves-black' } };
const ids = (list) => list.map((entry) => entry.id);

describe('shopFilters', () => {
  test('All, then a button for each slot that has something for sale: Shorts and Gloves, not Skin', () => {
    assert.deepEqual(ids(model.shopFilters(ITEMS)), ['all', 'shorts', 'gloves']);
    assert.deepEqual(model.shopFilters(ITEMS).map((f) => f.label), ['All', 'Shorts', 'Gloves']);
  });

  test('nothing for sale means no filter at all, and a junk list is the same as none', () => {
    assert.deepEqual(model.shopFilters(ITEMS.filter((item) => item.price === 0)), []);
    assert.deepEqual(model.shopFilters([]), []);
    assert.deepEqual(model.shopFilters(undefined), []);
    assert.deepEqual(model.shopFilters('x'), []);
  });

  test('a slot with one priced item still gets its button, in the order of the slots', () => {
    const only = ITEMS.filter((item) => item.id === 'gloves-gold' || item.id === 'skin-tan');
    assert.deepEqual(ids(model.shopFilters(only)), ['all', 'gloves']);
  });
});

describe('shopCards', () => {
  const cards = (extra = {}) => model.shopCards({ items: ITEMS, inventory: INVENTORY, balance: 1250, ...extra });

  test('lists only what costs Cage Cash: six cards, shorts then gloves, each named with its slot', () => {
    const list = cards();
    assert.deepEqual(ids(list), ['shorts-gold', 'shorts-green', 'shorts-purple', 'gloves-gold', 'gloves-green', 'gloves-purple']);
    assert.deepEqual(list.map((c) => c.name), ['Gold shorts', 'Green shorts', 'Purple shorts', 'Gold gloves', 'Green gloves', 'Purple gloves']);
    assert.ok(list.every((c) => c.state === 'locked' && c.price > 0));
  });

  test('a Locked card names its price in words, and how much more when the balance is short', () => {
    assert.equal(cards({ balance: 1250 })[0].text, 'Costs 300 Cage Cash.');
    assert.equal(cards({ balance: 120 })[0].text, 'Costs 300 Cage Cash. You need 180 more.');
    assert.equal(cards({ balance: 120 })[3].text, 'Costs 250 Cage Cash. You need 130 more.');
    assert.equal(cards({ balance: 300 })[0].text, 'Costs 300 Cage Cash.');
    assert.equal(cards({ balance: 0 })[0].text, 'Costs 300 Cage Cash. You need 300 more.');
  });

  test('a balance that is not known says the price and never a shortfall', () => {
    for (const balance of [null, undefined, -5, 1.5]) assert.equal(cards({ balance })[0].text, 'Costs 300 Cage Cash.');
  });

  test('a bought item is Owned, a worn one Equipped, and the others stay Locked', () => {
    const list = cards({ inventory: { owned: [...FREE, 'shorts-gold', 'gloves-green'], equipped: { ...INVENTORY.equipped, shorts: 'shorts-gold' } } });
    assert.deepEqual(list.map((c) => c.state), ['equipped', 'locked', 'locked', 'locked', 'owned', 'locked']);
    assert.deepEqual(list.map((c) => c.text).slice(0, 1), ['Equipped']);
    assert.equal(list[4].text, 'Owned');
  });

  test('the filter keeps one slot, the previewed card is marked, a pending equip is busy', () => {
    assert.deepEqual(ids(cards({ filter: 'gloves' })), ['gloves-gold', 'gloves-green', 'gloves-purple']);
    assert.deepEqual(ids(cards({ filter: 'skin' })), [], 'nothing in a slot with nothing for sale');
    assert.deepEqual(cards({ previewId: 'shorts-green' }).map((c) => c.previewing), [false, true, false, false, false, false]);
    const owned = { owned: [...FREE, 'shorts-gold'], equipped: INVENTORY.equipped };
    const list = cards({ inventory: owned, pending: { slot: 'shorts', itemId: 'shorts-gold' } });
    assert.equal(list[0].state, 'equipped');
    assert.equal(list[0].busy, true);
  });

  test('a junk catalog is no cards', () => {
    assert.deepEqual(model.shopCards({ items: undefined, inventory: INVENTORY }), []);
    assert.deepEqual(model.shopCards({ items: [], inventory: undefined }), []);
  });
});

describe('ownsEverything', () => {
  test('true only when there is something for sale and all of it is owned', () => {
    const all = { owned: ITEMS.map((i) => i.id), equipped: {} };
    assert.equal(model.ownsEverything(ITEMS, all), true);
    assert.equal(model.ownsEverything(ITEMS, INVENTORY), false);
    assert.equal(model.ownsEverything(ITEMS, { owned: [...all.owned.filter((id) => id !== 'gloves-purple')], equipped: {} }), false);
    assert.equal(model.ownsEverything([], all), false, 'an empty shop is not a full cupboard');
    assert.equal(model.ownsEverything(ITEMS.filter((i) => i.price === 0), all), false);
    assert.equal(model.ownsEverything(ITEMS, undefined), false);
  });
});

describe('the words', () => {
  test('itemName, ownedNote, boughtLine and equippedLine', () => {
    assert.equal(model.itemName({ label: 'Gold', slot: 'shorts' }), 'Gold shorts');
    assert.equal(model.itemName({ label: 'Olive', slot: 'skin' }), 'Olive skin');
    assert.equal(model.itemName({ label: 'Odd', slot: 'hat' }), 'Odd');
    assert.equal(model.ownedNote(), 'You own this. Equip it in Customize.');
    assert.equal(model.boughtLine({ label: 'Gold', slot: 'shorts' }), 'Bought Gold shorts. Equip them in Customize.');
    assert.equal(model.boughtLine({ label: 'Gold', slot: 'skin' }), 'Bought Gold skin. Equip it in Customize.');
    assert.equal(model.equippedLine({ label: 'Gold', slot: 'gloves' }), 'Gold gloves are on your fighter.');
    assert.equal(model.equippedLine({ label: 'Dark', slot: 'skin' }), 'Dark skin is on your fighter.');
  });
});

describe('buyFacts', () => {
  const gold = { price: 300 };

  test('the price, the balance now and the balance after, when it can be afforded', () => {
    assert.deepEqual(model.buyFacts(gold, 1250), { price: 300, balance: 1250, after: 950, known: true, affordable: true, shortfall: 0, reason: '' });
  });

  test('exactly the price leaves 0 and is affordable', () => {
    const facts = model.buyFacts(gold, 300);
    assert.equal(facts.affordable, true);
    assert.equal(facts.after, 0);
  });

  test('one short is not affordable, says how much more, and has no balance after', () => {
    const facts = model.buyFacts(gold, 299);
    assert.equal(facts.affordable, false);
    assert.equal(facts.shortfall, 1);
    assert.equal(facts.after, null);
    assert.equal(facts.reason, 'Not enough Cage Cash. You need 1 more.');
    assert.equal(model.buyFacts({ price: 3000 }, 100).reason, 'Not enough Cage Cash. You need 2,900 more.');
  });

  test('a balance nobody knows is not affordable and says why', () => {
    for (const balance of [null, undefined, NaN, -1, 2.5, '300']) {
      const facts = model.buyFacts(gold, balance);
      assert.equal(facts.known, false, String(balance));
      assert.equal(facts.affordable, false);
      assert.equal(facts.balance, null);
      assert.match(facts.reason, /could not be loaded/);
    }
  });
});

describe('walletFace', () => {
  test('a balance reads as its figure with the commas, and its name for a screen reader says it opens the Shop', () => {
    assert.deepEqual(model.walletFace({ status: 'ready', balance: 1250 }), { status: 'ready', figure: '1,250', label: 'Cage Cash 1,250. Open the shop.' });
    assert.deepEqual(model.walletFace({ balance: 0 }), { status: 'ready', figure: '0', label: 'Cage Cash 0. Open the shop.' });
  });

  test('without a Shop to open, the name does not promise one', () => {
    assert.equal(model.walletFace({ balance: 40, link: false }).label, 'Cage Cash 40.');
    assert.equal(model.walletFace({ status: 'error', link: false }).label, 'Cage Cash could not be loaded.');
  });

  test('loading is ---- and never a 0; an error is ? and points at the Shop', () => {
    assert.deepEqual(model.walletFace({ status: 'loading' }), { status: 'loading', figure: '----', label: 'Cage Cash is loading.' });
    assert.deepEqual(model.walletFace({ status: 'error' }), { status: 'error', figure: '?', label: 'Cage Cash could not be loaded. Open the shop for details.' });
  });

  test('a ready wallet with no real balance is an error, not a 0', () => {
    for (const balance of [null, undefined, -1, 1.5, NaN]) assert.equal(model.walletFace({ status: 'ready', balance }).figure, '?', String(balance));
  });
});

describe('newRequestId', () => {
  test('is made from a uuid when there is one, and from the time and a random number when there is not', () => {
    assert.equal(model.newRequestId({ uuid: () => 'abc-123' }), 'buy-abc-123');
    assert.equal(model.newRequestId({ uuid: () => undefined, now: () => 1000, random: () => 0.5 }), `buy-${(1000).toString(36)}-${Math.floor(0.5 * 1e9).toString(36)}`);
  });

  test('two ids are never the same, and one fits what the wallet accepts (120 characters)', () => {
    const made = new Set(Array.from({ length: 50 }, () => model.newRequestId()));
    assert.equal(made.size, 50);
    for (const id of made) assert.ok(id.length <= 120 && id.startsWith('buy-'), id);
  });
});

describe('payFight: what a finished fight pays', () => {
  const make = () => createWallet({ store: createStore(memoryStorage()), now: () => 1 });

  test('a win, a draw and a loss pay 100, 60 and 40 under the match id, in the mode that was played', async () => {
    const wallet = make();
    const win = await payFight(wallet, { matchId: 'm1', mode: 'offline', result: { winner: 0 }, corner: 0 });
    assert.equal(win.value.entry.amount, 100);
    assert.equal(win.value.entry.reason, 'fight-win');
    assert.equal(win.value.entry.id, 'm1');
    assert.equal(win.value.entry.mode, 'offline');
    assert.equal((await payFight(wallet, { matchId: 'm2', mode: 'private', result: { winner: null, method: 'draw' }, corner: 0 })).value.entry.amount, 60);
    assert.equal((await payFight(wallet, { matchId: 'm3', mode: 'offline', result: { winner: 1 }, corner: 0 })).value.entry.amount, 40);
    assert.equal(wallet.current().balance, 200);
  });

  test('the outcome is the player\'s corner: the blue corner winning is a win for the blue player', async () => {
    const wallet = make();
    assert.equal((await payFight(wallet, { matchId: 'a', mode: 'private', result: { winner: 'blue' }, corner: 1 })).value.entry.reason, 'fight-win');
    assert.equal((await payFight(wallet, { matchId: 'b', mode: 'private', result: { winner: 'blue' }, corner: 'red' })).value.entry.reason, 'fight-loss');
  });

  test('a no-contest, a missing result or a missing match id pays nothing and asks nothing', async () => {
    const wallet = make();
    assert.equal(await payFight(wallet, { matchId: 'x', mode: 'offline', result: { winner: null, method: 'no-contest' } }), null);
    assert.equal(await payFight(wallet, { matchId: 'x', mode: 'offline', result: null }), null);
    assert.equal(await payFight(wallet, { matchId: '', mode: 'offline', result: { winner: 0 } }), null);
    assert.equal(await payFight(wallet, { matchId: undefined, mode: 'offline', result: { winner: 0 } }), null);
    assert.equal(wallet.current().balance, 0);
  });

  test('told twice, or told by a second tab of the browser, it pays once and says repeated', async () => {
    const storage = memoryStorage();
    const a = createWallet({ store: createStore(storage) });
    const b = createWallet({ store: createStore(storage) });
    const fight = { matchId: 'once', mode: 'offline', result: { winner: 0 } };
    assert.equal((await payFight(a, fight)).value.repeated, false);
    assert.equal((await payFight(a, fight)).value.repeated, true);
    assert.equal((await payFight(b, fight)).value.repeated, true);
    assert.equal(a.current().balance, 100);
    assert.equal(b.current().balance, 100);
  });

  test('no wallet means nothing to pay into; a wallet that throws is an answer, not an error', async () => {
    assert.equal(await payFight(null, { matchId: 'x', mode: 'offline', result: { winner: 0 } }), null);
    assert.equal(await payFight(undefined, { matchId: 'x', mode: 'offline', result: { winner: 0 } }), null);
    const broken = { earn: () => { throw new Error('the relay fell over'); } };
    const answer = await payFight(broken, { matchId: 'x', mode: 'offline', result: { winner: 0 } });
    assert.equal(answer.ok, false);
    assert.match(answer.error.message, /relay fell over/);
  });

  test('a storage that refuses leaves the balance alone and says so', async () => {
    const wallet = createWallet({ store: createStore({ getItem: () => null, setItem: () => { throw new Error('no'); }, removeItem() {} }) });
    const answer = await payFight(wallet, { matchId: 'x', mode: 'offline', result: { winner: 0 } });
    assert.equal(answer.ok, false);
    assert.equal(answer.error.code, 'STORAGE_UNAVAILABLE');
    assert.equal(wallet.current().balance, 0);
  });
});
