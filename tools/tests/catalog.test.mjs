// The fixed catalog (src/services/catalog.js): ids are unique and kebab-case, every value is on the real roster so
// checkFighter accepts every equipped item, and the free set is the one every player starts with (docs/UI-GYM-HUB.md
// 8.5). The roster is read through the strike harness's Node environment, the way gym-hair-parity.test.mjs reads it.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installNodeEnv } from '../strike-harness/node-env.mjs';
import { checkFighter } from '../../src/services/contract.js';
import {
  CATALOG, SLOTS, availableItems, defaultEquipped, isFree, itemById, itemsBySlot,
} from '../../src/services/catalog.js';
import { ROSTER as TEST_ROSTER } from './fake-env.mjs';

installNodeEnv();
const { roster } = await import('../../src/gameplay/fight-shell.js');

describe('the catalog list', () => {
  test('ids are unique, kebab-case and start with their slot', () => {
    const ids = CATALOG.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const item of CATALOG) {
      assert.match(item.id, /^[a-z]+-[a-z0-9]+(-[a-z0-9]+)*$/, item.id);
      assert.ok(item.id.startsWith(`${item.slot}-`), item.id);
    }
  });

  test('every item has a slot, a label, a whole non-negative price and a colour', () => {
    for (const item of CATALOG) {
      assert.ok(SLOTS.includes(item.slot), item.id);
      assert.ok(item.label.length > 0 && item.label.length <= 16, item.id);
      assert.ok(Number.isInteger(item.price) && item.price >= 0, item.id);
      assert.match(item.value, /^#[0-9a-f]{6}$/, item.id);
    }
  });

  test('there is no Hair slot yet (Q2): the fight takes hair from its default fighter', () => {
    assert.deepEqual([...SLOTS], ['skin', 'shorts', 'gloves']);
    assert.equal(CATALOG.some((item) => item.slot === 'hair'), false);
  });

  test('the list is frozen, so nothing can change what a shop sells', () => {
    assert.ok(Object.isFrozen(CATALOG));
    assert.ok(CATALOG.every((item) => Object.isFrozen(item)));
    assert.throws(() => { CATALOG.push({}); });
  });

  test('step 3 holds the free set only: five skins and four colours of shorts and gloves, all price 0', () => {
    assert.equal(CATALOG.length, 5 + 4 + 4);
    assert.ok(CATALOG.every(isFree));
    assert.deepEqual(itemsBySlot('skin').map((item) => item.label), ['Light', 'Tan', 'Olive', 'Brown', 'Dark']);
    assert.deepEqual(itemsBySlot('shorts').map((item) => item.label), ['Red', 'Blue', 'Black', 'White']);
    assert.deepEqual(itemsBySlot('gloves').map((item) => item.label), ['Red', 'Blue', 'Black', 'White']);
  });
});

describe('the catalog against the real roster', () => {
  test('every value is on the roster for its slot', () => {
    const skins = Object.values(roster.skins);
    const colors = Object.values(roster.colors);
    for (const item of CATALOG) {
      assert.ok((item.slot === 'skin' ? skins : colors).includes(item.value), `${item.id} ${item.value}`);
    }
  });

  test('the label is the roster\'s own name for the value', () => {
    for (const item of CATALOG) {
      const table = item.slot === 'skin' ? roster.skins : roster.colors;
      assert.equal(table[item.label], item.value, item.id);
    }
  });

  test('checkFighter accepts a fighter wearing any one item', () => {
    for (const item of CATALOG) {
      const choice = { ...roster.defaults[0], [item.slot]: item.value };
      assert.deepEqual(checkFighter(choice, null, roster), [], item.id);
    }
  });

  test('the roster\'s own defaults are all in the free set, so the first look is owned', () => {
    const equipped = defaultEquipped(roster);
    assert.deepEqual(equipped, { skin: 'skin-tan', shorts: 'shorts-red', gloves: 'gloves-black' });
    for (const id of Object.values(equipped)) assert.ok(isFree(itemById(id)), id);
  });

  test('every item can be offered by the real roster', () => {
    assert.equal(availableItems(roster).length, CATALOG.length);
  });
});

describe('lookups', () => {
  test('itemById finds an item and answers null for anything else', () => {
    assert.equal(itemById('shorts-blue').value, '#1d4fd6');
    assert.equal(itemById('shorts-gold'), null);
    assert.equal(itemById(undefined), null);
    assert.equal(itemById('__proto__'), null);
  });

  test('itemsBySlot keeps the grid order and answers an empty list for an unknown slot', () => {
    assert.equal(itemsBySlot('hair').length, 0);
    assert.equal(itemsBySlot('shorts')[0].id, 'shorts-red');
  });

  test('availableItems offers only what a smaller roster can dress', () => {
    const ids = availableItems(TEST_ROSTER).map((item) => item.id);
    assert.ok(ids.includes('skin-tan'));
    assert.equal(ids.includes('skin-brown'), false, 'the test roster\'s Brown is another colour');
    assert.ok(ids.includes('shorts-white') && ids.includes('gloves-black'));
    assert.deepEqual(availableItems({}), []);
    assert.deepEqual(availableItems(null), []);
  });

  test('defaultEquipped leaves out a slot whose default is not in the catalog', () => {
    assert.deepEqual(defaultEquipped({ defaults: [{ skin: '#123456', shorts: '#c0182b', gloves: '#1a1a1a' }] }), { shorts: 'shorts-red', gloves: 'gloves-black' });
    assert.deepEqual(defaultEquipped({}), {});
    assert.deepEqual(defaultEquipped(null), {});
  });
});
