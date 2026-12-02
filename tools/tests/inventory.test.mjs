// The local fake's inventory (src/services/fake/inventory.js): the free set is owned from the start, an equip commits in
// one write and survives a reload, stored data is never trusted, and the same calls come back as Results that never
// reject (docs/UI-GYM-HUB.md 8.4, 8.7). Run from the repo root: node --test tools/tests/

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createInventory } from '../../src/services/fake/inventory.js';
import { KEYS, createStore } from '../../src/services/fake/store.js';
import { createGameService } from '../../src/services/index.js';
import { CATALOG, isFree } from '../../src/services/catalog.js';
import { createWallet } from '../../src/services/fake/wallet.js';
import { ERRORS } from '../../src/services/contract.js';
import {
  ROSTER as SMALL, memoryStorage, throwingStorage,
} from './fake-env.mjs';

// The test roster with the real skin tones, so every catalog item can be dressed.
const ROSTER = {
  ...SMALL,
  pickers: undefined,
  skins: { Light: '#f1d2bb', Tan: '#d6a173', Olive: '#b08355', Brown: '#7d5236', Dark: '#4a2f22' },
};

const make = (storage = memoryStorage(), roster = ROSTER) => {
  const store = createStore(storage);
  return { storage, store, inventory: createInventory({ store, roster }) };
};
const FREE = CATALOG.filter(isFree).map((item) => item.id);
// The test roster says which items it can dress: this one has the three priced colours too, so the whole catalog is on offer.
const FULL = { ...ROSTER, colors: { ...ROSTER.colors, Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3' } };

describe('what a new player owns', () => {
  test('every free item is owned, and the roster\'s own defaults are worn', () => {
    const { inventory } = make();
    const state = inventory.current();
    assert.deepEqual([...state.owned].sort(), [...FREE].sort());
    assert.deepEqual(state.equipped, { skin: 'skin-tan', shorts: 'shorts-red', gloves: 'gloves-black' });
    assert.equal(state.revision, 0);
  });

  test('the catalog answers a Result with copies, so a screen cannot change the list', async () => {
    const { inventory } = make();
    const result = await inventory.catalog();
    assert.equal(result.ok, true);
    assert.equal(result.value.length, FREE.length, 'the test roster cannot dress the priced colours');
    result.value[0].label = 'Changed';
    assert.notEqual((await inventory.catalog()).value[0].label, 'Changed');
  });

  test('a roster that can dress fewer items is offered fewer', async () => {
    const { inventory } = make(memoryStorage(), SMALL);
    const ids = (await inventory.catalog()).value.map((item) => item.id);
    assert.equal(ids.includes('skin-brown'), false);
    assert.ok(ids.includes('skin-tan'));
  });

  test('current() is a copy: changing it changes nothing', () => {
    const { inventory } = make();
    const state = inventory.current();
    state.owned.push('x');
    state.equipped.skin = 'x';
    assert.equal(inventory.current().owned.includes('x'), false);
    assert.equal(inventory.current().equipped.skin, 'skin-tan');
  });
});

describe('equip', () => {
  test('changes what is worn, raises the revision once, and writes the whole file in one go', async () => {
    const { inventory, storage } = make();
    const result = await inventory.equip('shorts', 'shorts-blue');
    assert.deepEqual(result, { ok: true, value: undefined });
    assert.equal(inventory.current().equipped.shorts, 'shorts-blue');
    assert.equal(inventory.current().revision, 1);
    const file = JSON.parse(storage.getItem(KEYS.inventory));
    assert.equal(file.version, 1);
    assert.equal(file.equipped.shorts, 'shorts-blue');
    assert.equal(file.revision, 1);
  });

  test('survives a reload: a new inventory over the same storage wears the same things', async () => {
    const { inventory, storage } = make();
    await inventory.equip('skin', 'skin-dark');
    await inventory.equip('gloves', 'gloves-white');
    const again = createInventory({ store: createStore(storage), roster: ROSTER });
    assert.deepEqual(again.current().equipped, { skin: 'skin-dark', shorts: 'shorts-red', gloves: 'gloves-white' });
    assert.equal(again.current().revision, 2);
  });

  test('wearing what is already worn is a success that changes nothing', async () => {
    const { inventory, storage } = make();
    assert.equal((await inventory.equip('skin', 'skin-tan')).ok, true);
    assert.equal(inventory.current().revision, 0);
    assert.equal(storage.getItem(KEYS.inventory), null, 'nothing was written');
  });

  test('ITEM_NOT_FOUND for an id the catalog does not have', async () => {
    const { inventory } = make();
    const result = await inventory.equip('shorts', 'shorts-gold');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'ITEM_NOT_FOUND');
    assert.equal(result.error.message, ERRORS.ITEM_NOT_FOUND);
  });

  test('WRONG_STATE for an item that belongs to another slot, or a slot that does not exist', async () => {
    const { inventory } = make();
    assert.equal((await inventory.equip('gloves', 'shorts-blue')).error.code, 'WRONG_STATE');
    assert.equal((await inventory.equip('hair', 'shorts-blue')).error.code, 'WRONG_STATE');
    assert.equal(inventory.current().equipped.gloves, 'gloves-black');
  });

  test('STORAGE_UNAVAILABLE when the browser refuses the write, and nothing changes', async () => {
    const { inventory } = make(throwingStorage());
    const result = await inventory.equip('shorts', 'shorts-blue');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'STORAGE_UNAVAILABLE');
    assert.equal(inventory.current().equipped.shorts, 'shorts-red');
    assert.equal(inventory.current().revision, 0);
  });

  test('every call returns a Result and none rejects', async () => {
    const { inventory } = make();
    for (const call of [() => inventory.equip(), () => inventory.equip(null, null), () => inventory.equip('skin', {}), () => inventory.purchase(), () => inventory.purchase(null)]) {
      const result = await call();
      assert.equal(typeof result.ok, 'boolean');
      if (!result.ok) assert.equal(typeof result.error.message, 'string');
    }
  });
});

describe('subscribe', () => {
  test('calls back at once with the current state, then on each change, and stops when asked', async () => {
    const { inventory } = make();
    const seen = [];
    const stop = inventory.subscribe((state) => seen.push([state.revision, state.equipped.skin]));
    assert.deepEqual(seen, [[0, 'skin-tan']]);
    await inventory.equip('skin', 'skin-light');
    assert.deepEqual(seen, [[0, 'skin-tan'], [1, 'skin-light']]);
    stop();
    await inventory.equip('skin', 'skin-olive');
    assert.equal(seen.length, 2);
  });

  test('a subscriber that throws does not stop the others or the equip', async () => {
    const { inventory } = make();
    const errors = console.error;
    console.error = () => {};
    try {
      let second = 0;
      inventory.subscribe((state) => { if (state.revision > 0) throw new Error('boom'); });
      inventory.subscribe(() => { second += 1; });
      assert.equal((await inventory.equip('skin', 'skin-light')).ok, true);
      assert.equal(second, 2);
    } finally {
      console.error = errors;
    }
  });

  test('a callback that is not a function is ignored', () => {
    const { inventory } = make();
    assert.equal(typeof inventory.subscribe(null), 'function');
  });

  test('a snapshot handed out is never changed later (revisions only go up)', async () => {
    const { inventory } = make();
    const first = inventory.current();
    await inventory.equip('skin', 'skin-light');
    assert.equal(first.revision, 0);
    assert.equal(first.equipped.skin, 'skin-tan');
    assert.ok(inventory.current().revision > first.revision);
  });
});

describe('stored data is never trusted', () => {
  const holding = (file) => {
    const storage = memoryStorage();
    storage.setItem(KEYS.inventory, JSON.stringify(file));
    return storage;
  };

  test('an item the catalog does not have is dropped, and a worn one goes back to the free default with a notice', () => {
    const { inventory } = make(holding({
      version: 1, revision: 4, owned: ['shorts-gold', 'skin-dark'], equipped: { shorts: 'shorts-gold', skin: 'skin-dark', gloves: 'gloves-blue' },
    }));
    const state = inventory.current();
    assert.equal(state.owned.includes('shorts-gold'), false);
    assert.deepEqual(state.equipped, { skin: 'skin-dark', shorts: 'shorts-red', gloves: 'gloves-blue' });
    assert.equal(state.revision, 4);
    assert.deepEqual(inventory.notices(), ['Your Gold shorts are not available. Using Red shorts.']);
    assert.deepEqual(inventory.notices(), [], 'said once');
  });

  test('a worn item for the wrong slot is replaced, and a skin notice reads in the singular', () => {
    const { inventory } = make(holding({ version: 1, owned: [], equipped: { skin: 'shorts-blue', gloves: 'gloves-purple' } }));
    assert.equal(inventory.current().equipped.skin, 'skin-tan');
    assert.deepEqual(inventory.notices(), [
      'Your Blue skin tone is not available. Using Tan skin tone.',
      'Your Purple gloves are not available. Using Black gloves.',
    ]);
  });

  test('junk in the file is ignored: not an object, wrong types, a negative revision', () => {
    for (const file of [null, 3, 'x', [], { version: 1, owned: 'x', equipped: 7, revision: -2 }, { version: 1, owned: [1, null, {}], equipped: { skin: 4 } }]) {
      const { inventory } = make(holding(file));
      assert.deepEqual(inventory.current().equipped, { skin: 'skin-tan', shorts: 'shorts-red', gloves: 'gloves-black' });
      assert.equal(inventory.current().revision, 0);
    }
  });

  test('a file of another version is left alone: this session runs in memory and nothing is written over it', async () => {
    const storage = holding({ version: 9, owned: ['future-item'], equipped: { skin: 'skin-dark' } });
    const before = storage.getItem(KEYS.inventory);
    const { inventory } = make(storage);
    assert.equal(inventory.current().equipped.skin, 'skin-tan', 'the file is not read');
    assert.equal((await inventory.equip('skin', 'skin-light')).ok, true);
    assert.equal(inventory.current().equipped.skin, 'skin-light');
    assert.equal(storage.getItem(KEYS.inventory), before);
  });

  test('broken JSON is the same as nothing saved', () => {
    const storage = memoryStorage();
    storage.setItem(KEYS.inventory, '{broken');
    assert.equal(make(storage).inventory.current().equipped.skin, 'skin-tan');
  });
});

describe('purchase, with no wallet to pay from', () => {
  test('a free item is already owned, an unknown one is not found, and a priced one cannot be paid for', async () => {
    const { inventory } = make(memoryStorage(), FULL);
    assert.equal((await inventory.purchase({ requestId: 'a', itemId: 'skin-dark' })).error.code, 'ALREADY_OWNED');
    assert.equal((await inventory.purchase({ requestId: 'a', itemId: 'shorts-pink' })).error.code, 'ITEM_NOT_FOUND');
    assert.equal((await inventory.purchase({ requestId: 'a', itemId: 'shorts-gold' })).error.code, 'UNSUPPORTED');
  });
});

// An inventory over a wallet over one device store, the way the fake service builds them.
function shop({ storage = memoryStorage(), balance = 0, roster = FULL, now = () => 1000 } = {}) {
  if (balance > 0) {
    storage.setItem(KEYS.wallet, JSON.stringify({ version: 1, revision: 1, balance, entries: [], seen: [] }));
  }
  const store = createStore(storage);
  const wallet = createWallet({ store, now });
  const inventory = createInventory({ store, roster, wallet });
  return { storage, store, wallet, inventory };
}
const walletFile = (storage) => JSON.parse(storage.getItem(KEYS.wallet));
const inventoryFile = (storage) => JSON.parse(storage.getItem(KEYS.inventory));

describe('purchase (spec 5.5, 8.4)', () => {
  test('takes the price, adds the item and answers the balance after, which is what the wallet then holds', async () => {
    const { inventory, wallet, storage } = shop({ balance: 1250 });
    const result = await inventory.purchase({ requestId: 'r1', itemId: 'shorts-gold' });
    assert.equal(result.ok, true);
    assert.equal(result.value.balanceAfter, 950);
    assert.equal(result.value.repeated, false);
    assert.equal(result.value.item.id, 'shorts-gold');
    assert.equal(wallet.current().balance, 950);
    assert.ok(inventory.current().owned.includes('shorts-gold'));
    assert.equal(inventory.current().equipped.shorts, 'shorts-red', 'nothing is equipped by a purchase');
    assert.equal(walletFile(storage).balance, 950);
    assert.ok(inventoryFile(storage).owned.includes('shorts-gold'));
    assert.deepEqual((await wallet.history(1)).value[0], {
      id: 'r1', at: 1000, amount: -300, reason: 'purchase', balanceAfter: 950, itemId: 'shorts-gold',
    });
  });

  test('gloves cost 250 and shorts 300', async () => {
    const { inventory } = shop({ balance: 1000 });
    assert.equal((await inventory.purchase({ requestId: 'g', itemId: 'gloves-purple' })).value.balanceAfter, 750);
    assert.equal((await inventory.purchase({ requestId: 's', itemId: 'shorts-purple' })).value.balanceAfter, 450);
  });

  test('a double click charges once: the same request id answers the first balance with repeated true', async () => {
    const { inventory, wallet } = shop({ balance: 1000 });
    const both = await Promise.all([
      inventory.purchase({ requestId: 'same', itemId: 'shorts-gold' }),
      inventory.purchase({ requestId: 'same', itemId: 'shorts-gold' }),
    ]);
    assert.deepEqual(both.map((r) => r.ok), [true, true]);
    assert.deepEqual(both.map((r) => r.value.repeated), [false, true]);
    assert.deepEqual(both.map((r) => r.value.balanceAfter), [700, 700]);
    assert.equal(wallet.current().balance, 700);
    assert.equal((await wallet.history()).value.length, 1);
  });

  test('a retry after the answer was lost is still the first answer, even once the item is owned', async () => {
    const { inventory } = shop({ balance: 1000 });
    await inventory.purchase({ requestId: 'again', itemId: 'gloves-gold' });
    const again = await inventory.purchase({ requestId: 'again', itemId: 'gloves-gold' });
    assert.equal(again.ok, true);
    assert.equal(again.value.repeated, true);
    assert.equal(again.value.balanceAfter, 750);
  });

  test('another request for an item that is already owned is ALREADY_OWNED and charges nothing', async () => {
    const { inventory, wallet } = shop({ balance: 1000 });
    await inventory.purchase({ requestId: 'one', itemId: 'shorts-gold' });
    const second = await inventory.purchase({ requestId: 'two', itemId: 'shorts-gold' });
    assert.equal(second.ok, false);
    assert.equal(second.error.code, 'ALREADY_OWNED');
    assert.equal(second.error.message, ERRORS.ALREADY_OWNED);
    assert.equal(wallet.current().balance, 700);
  });

  test('INSUFFICIENT_FUNDS when the balance is short by one, and nothing changes', async () => {
    const { inventory, wallet, storage } = shop({ balance: 299 });
    const result = await inventory.purchase({ requestId: 'r', itemId: 'shorts-gold' });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INSUFFICIENT_FUNDS');
    assert.equal(result.error.message, ERRORS.INSUFFICIENT_FUNDS);
    assert.equal(wallet.current().balance, 299);
    assert.equal(inventory.current().owned.includes('shorts-gold'), false);
    assert.equal(storage.getItem(KEYS.inventory), null, 'nothing was written');
  });

  test('a balance of exactly the price buys it and leaves 0', async () => {
    const { inventory, wallet } = shop({ balance: 300 });
    assert.equal((await inventory.purchase({ requestId: 'r', itemId: 'shorts-green' })).value.balanceAfter, 0);
    assert.equal(wallet.current().balance, 0);
  });

  test('a new player has 0 and so cannot buy anything', async () => {
    const { inventory } = shop();
    assert.equal((await inventory.purchase({ requestId: 'r', itemId: 'gloves-green' })).error.code, 'INSUFFICIENT_FUNDS');
  });

  test('ITEM_NOT_FOUND for an item the catalog (or this roster) does not have, WRONG_STATE for no request id', async () => {
    const { inventory } = shop({ balance: 1000 });
    assert.equal((await inventory.purchase({ requestId: 'r', itemId: 'shorts-pink' })).error.code, 'ITEM_NOT_FOUND');
    assert.equal((await inventory.purchase({ requestId: '', itemId: 'shorts-gold' })).error.code, 'WRONG_STATE');
    assert.equal((await inventory.purchase({ itemId: 'shorts-gold' })).error.code, 'WRONG_STATE');
    const small = shop({ balance: 1000, roster: ROSTER });
    assert.equal((await small.inventory.purchase({ requestId: 'r', itemId: 'shorts-gold' })).error.code, 'ITEM_NOT_FOUND');
  });

  test('the item is worn only when the player says so, and what was bought survives a reload', async () => {
    const { inventory, storage } = shop({ balance: 1000 });
    await inventory.purchase({ requestId: 'r', itemId: 'shorts-gold' });
    assert.equal((await inventory.equip('shorts', 'shorts-gold')).ok, true);
    const again = shop({ storage });
    assert.equal(again.inventory.current().equipped.shorts, 'shorts-gold');
    assert.equal(again.wallet.current().balance, 700);
  });

  test('without the purchase an item that costs cash cannot be worn: ITEM_NOT_OWNED', async () => {
    const { inventory } = shop({ balance: 1000 });
    assert.equal((await inventory.equip('shorts', 'shorts-gold')).error.code, 'ITEM_NOT_OWNED');
  });

  test('subscribers hear one change for a purchase, and the wallet and the inventory agree when they do', async () => {
    const { inventory, wallet } = shop({ balance: 1000 });
    const seen = [];
    inventory.subscribe((state) => seen.push(['inventory', state.owned.includes('shorts-gold'), wallet.current().balance]));
    await inventory.purchase({ requestId: 'r', itemId: 'shorts-gold' });
    assert.deepEqual(seen, [['inventory', false, 1000], ['inventory', true, 700]]);
  });

  test('storage that refuses the write: STORAGE_UNAVAILABLE, nothing charged and nothing owned', async () => {
    const storage = throwingStorage();
    const store = createStore(storage);
    // The balance has to come from somewhere: a wallet that remembers one in memory only.
    store.write(KEYS.wallet, { version: 1, revision: 1, balance: 1000, entries: [], seen: [] });
    const wallet = createWallet({ store });
    const inventory = createInventory({ store, roster: FULL, wallet });
    const result = await inventory.purchase({ requestId: 'r', itemId: 'shorts-gold' });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'STORAGE_UNAVAILABLE');
    assert.equal(result.error.message, 'This browser does not allow saving, so this purchase could not be kept. Nothing was charged.');
    assert.equal(wallet.current().balance, 1000);
    assert.equal(inventory.current().owned.includes('shorts-gold'), false);
    // And a read after the refusal does not treat the refused write as news.
    wallet.sync();
    inventory.sync();
    assert.equal(wallet.current().balance, 1000);
    assert.equal(inventory.current().owned.includes('shorts-gold'), false);
  });

  test('when the cash cannot be taken the item goes back (the second write is the one refused)', async () => {
    const storage = memoryStorage();
    const { inventory, wallet } = shop({ storage, balance: 1000 });
    const store = createStore(storage);
    const failing = { ...wallet, charge: () => ({ ok: false, error: { code: 'STORAGE_UNAVAILABLE', message: ERRORS.STORAGE_UNAVAILABLE } }) };
    const mine = createInventory({ store, roster: FULL, wallet: failing });
    const told = [];
    mine.subscribe((state) => told.push(state.owned.includes('shorts-gold')));
    const result = await mine.purchase({ requestId: 'r', itemId: 'shorts-gold' });
    assert.equal(result.error.code, 'STORAGE_UNAVAILABLE');
    assert.match(result.error.message, /Nothing was charged\.$/);
    assert.equal(mine.current().owned.includes('shorts-gold'), false);
    assert.equal(inventoryFile(storage)?.owned.includes('shorts-gold') ?? false, false, 'the file does not keep it either');
    assert.deepEqual(told, [false], 'nobody was told an item arrived that was not paid for');
    assert.equal(inventory.current().owned.includes('shorts-gold'), false);
  });

  test('two tabs of one browser: the second finds what the first bought and cannot buy it again', async () => {
    const storage = memoryStorage();
    const a = shop({ storage, balance: 1000 });
    const b = shop({ storage });
    await a.inventory.purchase({ requestId: 'ta', itemId: 'shorts-gold' });
    const second = await b.inventory.purchase({ requestId: 'tb', itemId: 'shorts-gold' });
    assert.equal(second.error.code, 'ALREADY_OWNED');
    assert.equal(b.wallet.current().balance, 700, 'the second tab read the first tab\'s write');
    // A different item from the stale tab is paid from the true balance, not from what that tab last saw.
    const third = await b.inventory.purchase({ requestId: 'tb2', itemId: 'gloves-gold' });
    assert.equal(third.value.balanceAfter, 450);
    assert.ok(inventoryFile(storage).owned.includes('shorts-gold') && inventoryFile(storage).owned.includes('gloves-gold'));
  });

  test('every call returns a Result and none rejects', async () => {
    const { inventory } = shop({ balance: 10 });
    for (const call of [() => inventory.purchase(), () => inventory.purchase(null), () => inventory.purchase({}), () => inventory.purchase({ requestId: 5, itemId: {} })]) {
      const result = await call();
      assert.equal(typeof result.ok, 'boolean');
    }
  });
});

describe('through the game service', () => {
  test('the fake service has an inventory, a wallet and Quick Match and says so in its capabilities', () => {
    const service = createGameService({
      roster: ROSTER, storage: memoryStorage(), session: memoryStorage(), channelFactory: () => null, pageEvents: null,
    });
    assert.equal(typeof service.inventory.equip, 'function');
    assert.equal(service.capabilities.inventory, true);
    assert.equal(service.capabilities.practiceGuest, true);
    assert.equal(service.capabilities.quickMatch, true);
    assert.deepEqual(Object.keys(service.matchmaking).sort(), ['cancel', 'current', 'find', 'subscribe']);
    assert.equal(service.matchmaking.current().status, 'idle');
    assert.equal(service.capabilities.wallet, true);
    assert.deepEqual(Object.keys(service.wallet).sort(), ['current', 'earn', 'history', 'subscribe'], 'the charge half is not handed to the page');
    assert.equal(service.wallet.current().balance, 0);
    service.dispose();
  });

  test('a purchase through the service is paid from what a fight earned', async () => {
    const service = createGameService({
      roster: FULL, storage: memoryStorage(), session: memoryStorage(), channelFactory: () => null, pageEvents: null,
    });
    for (let i = 1; i <= 3; i += 1) await service.wallet.earn({ requestId: `m${i}`, reason: 'fight-win', matchId: `m${i}`, mode: 'offline' });
    assert.equal(service.wallet.current().balance, 300);
    const bought = await service.inventory.purchase({ requestId: 'p', itemId: 'shorts-gold' });
    assert.equal(bought.value.balanceAfter, 0);
    assert.equal(service.wallet.current().balance, 0);
    service.dispose();
  });

  test('a storage event makes a service read what another tab wrote', async () => {
    const storage = memoryStorage();
    const target = new EventTarget();
    const mk = (pageEvents) => createGameService({ roster: FULL, storage, session: memoryStorage(), channelFactory: () => null, pageEvents });
    const a = mk(target);
    const b = mk(null);
    await b.wallet.earn({ requestId: 'x', reason: 'fight-win', matchId: 'x', mode: 'offline' });
    assert.equal(a.wallet.current().balance, 0, 'not yet looked');
    target.dispatchEvent(new Event('storage'));
    assert.equal(a.wallet.current().balance, 100);
    a.dispose();
    b.dispose();
    target.dispatchEvent(new Event('storage'));
  });

  test('two services on one storage share the inventory, as two tabs of a browser do', async () => {
    const storage = memoryStorage();
    const mk = () => createGameService({ roster: ROSTER, storage, session: memoryStorage(), channelFactory: () => null, pageEvents: null });
    const a = mk();
    await a.inventory.equip('gloves', 'gloves-blue');
    const b = mk();
    assert.equal(b.inventory.current().equipped.gloves, 'gloves-blue');
    a.dispose();
    b.dispose();
  });
});
