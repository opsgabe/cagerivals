// The player's look put together (src/ui/look.js, docs/UI-GYM-HUB.md 5.4, M8): the body picks kept in
// `cage-rivals.look.v1`, checked against the roster on every load, and the FighterChoice made from them, the equipped items
// and the body sliders. Run from the repo root: node --test tools/tests/

import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { corruptStorage, memoryStorage, ROSTER as SMALL, throwingStorage } from './fake-env.mjs';
import { installFakeDom } from './fake-dom.mjs';

let look;
before(async () => {
  installFakeDom(); // look.js reaches menu.js for the roster's picker tables, which builds no DOM until a menu is made
  look = await import('../../src/ui/look.js');
});

// The small test roster, with every picker on and the same defaults the real one has.
const ROSTER = {
  ...SMALL,
  pickers: undefined,
  skins: { Light: '#f1d2bb', Tan: '#d6a173', Dark: '#4a2f22' },
  shape: ['build', 'arms', 'neck'],
};
const BODY = { model: 'Character_Male_34', height: '1.80', weight: 'Middleweight' };

describe('bodyOptions', () => {
  test('the three picks, as [text, value] pairs from the roster\'s tables', () => {
    const options = look.bodyOptions(ROSTER);
    assert.deepEqual(options.model, [['Male 34', 'Character_Male_34'], ['Male 45', 'Character_Male_45']]);
    assert.deepEqual(options.height, [['Average', '1.80'], ['Tall', '1.90']]);
    assert.deepEqual(options.weight.map(([text]) => text), ['Lightweight', 'Middleweight', 'Heavyweight']);
  });

  test('a pick the roster does not list is missing, and a roster with no tables gives nothing', () => {
    assert.deepEqual(Object.keys(look.bodyOptions({ ...ROSTER, pickers: ['model', 'skin'] })), ['model']);
    assert.deepEqual(look.bodyOptions({}), {});
    assert.deepEqual(look.bodyOptions(null), {});
  });

  test('plain model ids are shown as their own label', () => {
    assert.deepEqual(look.bodyOptions({ models: ['Male', 'Female'] }).model, [['Male', 'Male'], ['Female', 'Female']]);
  });
});

describe('loadLook and saveLook (M8)', () => {
  test('nothing saved: the first default\'s picks', () => {
    assert.deepEqual(look.loadLook(ROSTER, memoryStorage()), BODY);
  });

  test('picks are saved and come back', () => {
    const storage = memoryStorage();
    assert.equal(look.saveLook(ROSTER, { model: 'Character_Male_45', height: '1.90', weight: 'Heavyweight' }, storage), true);
    assert.deepEqual(look.loadLook(ROSTER, storage), { model: 'Character_Male_45', height: '1.90', weight: 'Heavyweight' });
    assert.deepEqual(JSON.parse(storage.getItem(look.LOOK_KEY)), {
      version: 1, main: { model: 'Character_Male_45', height: '1.90', weight: 'Heavyweight' },
    });
  });

  test('a value that is not on the roster is replaced by the first default\'s value, field by field', () => {
    const storage = memoryStorage();
    storage.setItem(look.LOOK_KEY, JSON.stringify({ version: 1, main: { model: 'Character_Alien_9', height: '1.90', weight: 'Strawweight' } }));
    assert.deepEqual(look.loadLook(ROSTER, storage), { model: 'Character_Male_34', height: '1.90', weight: 'Middleweight' });
  });

  test('a pick is compared as text: the number 1.9 is not the text 1.90 and gives the default', () => {
    const storage = memoryStorage();
    storage.setItem(look.LOOK_KEY, JSON.stringify({ version: 1, main: { height: 1.9 } }));
    assert.equal(look.loadLook(ROSTER, storage).height, '1.80');
    storage.setItem(look.LOOK_KEY, JSON.stringify({ version: 1, main: { height: '1.90' } }));
    assert.equal(look.loadLook(ROSTER, storage).height, '1.90');
  });

  test('a wrong version, broken JSON, junk or storage that throws gives the roster\'s defaults', () => {
    for (const text of [JSON.stringify({ version: 2, main: { height: '1.90' } }), '{broken', 'null', '3', '[]', JSON.stringify({ version: 1 }), JSON.stringify({ version: 1, main: 'x' })]) {
      const storage = memoryStorage();
      storage.setItem(look.LOOK_KEY, text);
      assert.deepEqual(look.loadLook(ROSTER, storage), BODY, text);
    }
    assert.deepEqual(look.loadLook(ROSTER, corruptStorage()), BODY);
    assert.deepEqual(look.loadLook(ROSTER, throwingStorage()), BODY);
    assert.deepEqual(look.loadLook(ROSTER, null), BODY);
  });

  test('a pick the roster does not offer is not kept, and not returned', () => {
    const storage = memoryStorage();
    look.saveLook(ROSTER, { model: 'Character_Alien_9', height: '1.90', extra: 1 }, storage);
    assert.deepEqual(JSON.parse(storage.getItem(look.LOOK_KEY)).main, { height: '1.90' });
    const narrow = { ...ROSTER, pickers: ['height'] };
    assert.deepEqual(look.loadLook(narrow, storage), { height: '1.90' });
  });

  test('saving to storage that refuses says so', () => {
    assert.equal(look.saveLook(ROSTER, BODY, throwingStorage()), false);
    assert.equal(look.saveLook(ROSTER, BODY, null), false);
  });

  test('a roster default with no value for a pick falls back to the first option', () => {
    const roster = { ...ROSTER, defaults: [{ model: 'Character_Male_34' }, ROSTER.defaults[1]] };
    assert.deepEqual(look.loadLook(roster, memoryStorage()), { model: 'Character_Male_34', height: '1.80', weight: 'Lightweight' });
  });
});

describe('lookToChoice', () => {
  const equipped = { skin: 'skin-dark', shorts: 'shorts-blue', gloves: 'gloves-white' };

  test('the first default wearing the picks, the equipped items and the sliders', () => {
    const choice = look.lookToChoice({
      roster: ROSTER, body: { model: 'Character_Male_45', height: '1.90', weight: 'Heavyweight' }, equipped, shape: { arms: 3, build: 2 },
    });
    assert.deepEqual(choice, {
      model: 'Character_Male_45', height: '1.90', weight: 'Heavyweight', skin: '#4a2f22', shorts: '#1d4fd6', gloves: '#e8e8e8', shape: { build: 2, arms: 3 },
    });
  });

  test('nothing given: the roster\'s first default as it is, with no shape key', () => {
    assert.deepEqual(look.lookToChoice({ roster: ROSTER }), SMALL.defaults[0]);
    assert.equal('shape' in look.lookToChoice({ roster: ROSTER, shape: {} }), false);
  });

  test('the roster is never changed', () => {
    const before = JSON.stringify(ROSTER);
    look.lookToChoice({ roster: ROSTER, body: { height: '1.90' }, equipped, shape: { arms: 3 } });
    assert.equal(JSON.stringify(ROSTER), before);
  });

  test('only the sliders the roster applies are kept', () => {
    assert.deepEqual(look.lookToChoice({ roster: ROSTER, shape: { arms: 3, legs: 4 } }).shape, { arms: 3 });
    assert.equal('shape' in look.lookToChoice({ roster: { ...ROSTER, shape: undefined }, shape: { arms: 3 } }), false, 'a module without sliders ignores them');
  });

  test('an item the roster cannot dress, an unknown id or an item of another slot is left out', () => {
    const choice = look.lookToChoice({
      roster: { ...ROSTER, skins: { Tan: '#d6a173' } }, equipped: { skin: 'skin-dark', shorts: 'gloves-blue', gloves: 'gloves-nope' },
    });
    assert.equal(choice.skin, '#d6a173');
    assert.equal(choice.shorts, '#c0182b');
    assert.equal(choice.gloves, '#1a1a1a');
  });

  test('a slot whose picker the roster does not list is not applied', () => {
    const roster = { ...ROSTER, pickers: ['model', 'height', 'weight', 'shorts'] };
    const choice = look.lookToChoice({ roster, equipped });
    assert.equal(choice.shorts, '#1d4fd6');
    assert.equal(choice.skin, '#d6a173');
    assert.equal(choice.gloves, '#1a1a1a');
  });

  test('a roster with no default fighter gives null', () => {
    assert.equal(look.lookToChoice({ roster: { defaults: [] } }), null);
    assert.equal(look.lookToChoice({ roster: {} }), null);
    assert.equal(look.lookToChoice({ roster: null }), null);
  });

  test('every choice it makes passes the contract\'s own check', async () => {
    const { checkFighter } = await import('../../src/services/contract.js');
    const choice = look.lookToChoice({
      roster: ROSTER, body: { model: 'Character_Male_45', height: '1.90', weight: 'Heavyweight' }, equipped, shape: { arms: 3 },
    });
    assert.deepEqual(checkFighter(choice, null, ROSTER), []);
  });
});

describe('withPatch', () => {
  test('lays a preview over the look and leaves the look alone', () => {
    const choice = { skin: '#111111', shorts: '#222222' };
    assert.deepEqual(look.withPatch(choice, { shorts: '#333333' }), { skin: '#111111', shorts: '#333333' });
    assert.equal(choice.shorts, '#222222');
    assert.equal(look.withPatch(choice, null), choice);
  });
});
