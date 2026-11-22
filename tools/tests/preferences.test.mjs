// The saved settings (src/ui/preferences.js), with the text size added in the Gym Hub work: the default, the three
// choices, what a bad or missing value does, and that a save made before the setting existed still loads whole.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_PREFERENCES, PREFERENCES_KEY, PREFERENCE_CHOICES, clearPreferences, loadPreferences, savePreferences, validatePreferences,
} from '../../src/ui/preferences.js';

const memory = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    removeItem: (key) => { delete data[key]; },
  };
};

describe('text size', () => {
  test('is normal by default, and the version did not change, so every older save is still understood', () => {
    assert.equal(DEFAULT_PREFERENCES.textSize, 'normal');
    assert.equal(DEFAULT_PREFERENCES.version, 1);
  });

  test('has three choices in the order the dialog shows them, with plain labels', () => {
    assert.deepEqual(PREFERENCE_CHOICES.textSize, [['normal', 'Normal'], ['large', 'Large'], ['larger', 'Larger']]);
    assert.ok(Object.isFrozen(PREFERENCE_CHOICES.textSize));
  });

  test('each choice is accepted as it is', () => {
    for (const [value] of PREFERENCE_CHOICES.textSize) {
      const { preferences, problems } = validatePreferences({ version: 1, textSize: value });
      assert.equal(preferences.textSize, value);
      assert.deepEqual(problems, []);
    }
  });

  test('a value that is not a choice goes back to normal and says so; the rest of the save is kept', () => {
    for (const bad of ['huge', '', 1.4, '1.4', null, true, ['large'], {}, 'toString']) {
      const { preferences, problems } = validatePreferences({ version: 1, textSize: bad, glow: 'off' });
      assert.equal(preferences.textSize, 'normal', String(bad));
      assert.equal(preferences.glow, 'off');
      assert.equal(problems.length, 1);
      assert.match(problems[0], /textSize/);
    }
  });

  test('a save from before the setting existed loads whole, with normal text and no complaint', () => {
    const old = { version: 1, quality: 'lite', glow: 'off', shadows: 'on', resolution: '1.5', frameCounter: true, reduceMotion: 'on', hudSize: 'large' };
    const { preferences, problems } = loadPreferences(memory({ [PREFERENCES_KEY]: JSON.stringify(old) }));
    assert.deepEqual(problems, []);
    assert.deepEqual({ ...preferences }, { ...old, textSize: 'normal' });
  });

  test('is saved and read back, and Restore defaults (clear) forgets it', () => {
    const storage = memory();
    assert.equal(savePreferences({ ...DEFAULT_PREFERENCES, textSize: 'larger' }, storage), true);
    assert.equal(JSON.parse(storage.data[PREFERENCES_KEY]).textSize, 'larger');
    assert.equal(loadPreferences(storage).preferences.textSize, 'larger');
    clearPreferences(storage);
    assert.equal(loadPreferences(storage).preferences.textSize, 'normal');
  });

  test('a bad value is never written: what is saved is what was checked', () => {
    const storage = memory();
    savePreferences({ ...DEFAULT_PREFERENCES, textSize: 'enormous' }, storage);
    assert.equal(JSON.parse(storage.data[PREFERENCES_KEY]).textSize, 'normal');
  });
});

describe('the other settings are as they were', () => {
  test('every default has a check, and nothing else came in', () => {
    assert.deepEqual(Object.keys(DEFAULT_PREFERENCES).sort(),
      ['frameCounter', 'glow', 'hudSize', 'quality', 'reduceMotion', 'resolution', 'shadows', 'textSize', 'version']);
    for (const key of Object.keys(PREFERENCE_CHOICES)) assert.ok(Object.hasOwn(DEFAULT_PREFERENCES, key), key);
  });

  test('every default is one of its own choices', () => {
    for (const [key, choices] of Object.entries(PREFERENCE_CHOICES)) {
      assert.ok(choices.some(([value]) => value === DEFAULT_PREFERENCES[key]), key);
    }
  });

  test('unknown keys are dropped, a wrong version is replaced, junk is not an object', () => {
    assert.match(validatePreferences({ version: 1, colour: 'red' }).problems[0], /colour/);
    assert.match(validatePreferences({ version: 2, textSize: 'large' }).problems[0], /version/);
    assert.equal(validatePreferences({ version: 2, textSize: 'large' }).preferences.textSize, 'normal');
    assert.match(validatePreferences([]).problems[0], /not an object/);
    assert.match(validatePreferences('x').problems[0], /not an object/);
  });

  test('no storage at all is not a crash', () => {
    const { preferences, available } = loadPreferences(null);
    assert.equal(available, false);
    assert.equal(preferences.textSize, 'normal');
    assert.equal(savePreferences(DEFAULT_PREFERENCES, null), false);
  });

  test('a save that is not JSON starts clean', () => {
    const { preferences, problems } = loadPreferences(memory({ [PREFERENCES_KEY]: '{oops' }));
    assert.equal(preferences.textSize, 'normal');
    assert.equal(problems.length, 1);
  });
});
