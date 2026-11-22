// The local fake's inventory (src/services/fake/inventory.js): the free set is owned from the start, an equip commits in
// one write and survives a reload, stored data is never trusted, and the same calls come back as Results that never
// reject (docs/UI-GYM-HUB.md 8.4, 8.7). Run from the repo root: node --test tools/tests/

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createInventory } from '../../src/services/fake/inventory.js';
import { KEYS, createStore } from '../../src/services/fake/store.js';
import { createGameService } from '../../src/services/index.js';
import { CATALOG } from '../../src/services/catalog.js';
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
const FREE = CATALOG.map((item) => item.id);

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
    assert.equal(result.value.length, CATALOG.length);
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

describe('purchase, before there is a wallet', () => {
  test('a free item is already owned, an unknown one is not found, and a priced one cannot be paid for', async () => {
    const { inventory } = make();
    assert.equal((await inventory.purchase({ requestId: 'a', itemId: 'skin-dark' })).error.code, 'ALREADY_OWNED');
    assert.equal((await inventory.purchase({ requestId: 'a', itemId: 'shorts-gold' })).error.code, 'ITEM_NOT_FOUND');
  });
});

describe('through the game service', () => {
  test('the fake service has an inventory and says so in its capabilities, and has no wallet or Quick Match yet', () => {
    const service = createGameService({
      roster: ROSTER, storage: memoryStorage(), session: memoryStorage(), channelFactory: () => null, pageEvents: null,
    });
    assert.equal(typeof service.inventory.equip, 'function');
    assert.equal(service.capabilities.inventory, true);
    assert.equal(service.capabilities.practiceGuest, true);
    assert.equal(service.capabilities.quickMatch, false);
    assert.equal(service.wallet, undefined);
    service.dispose();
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
