// The saved body sliders and their move from the old slots 'red' and 'online' to 'main' (docs/UI-GYM-HUB.md 5.4, rules
// M1 to M10). Run from the repo root: node --test tools/tests/

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FIGHTERS_KEY, FIGHTER_SLOTS, LEGACY_SLOTS, loadShape, migrateFighters, saveShape,
} from '../../src/ui/fighter-store.js';
import { corruptStorage, memoryStorage, throwingStorage } from './fake-env.mjs';

const RED = { build: 3, neck: 2 };
const ONLINE = { legs: -4 };
const MAIN = { arms: 5 };

// A storage that already holds this file.
function holding(file) {
  const storage = memoryStorage();
  storage.setItem(FIGHTERS_KEY, typeof file === 'string' ? file : JSON.stringify(file));
  return storage;
}
const stored = (storage) => JSON.parse(storage.getItem(FIGHTERS_KEY));

describe('M1: the slots', () => {
  test('main and blue are live, red and online are legacy', () => {
    assert.deepEqual(FIGHTER_SLOTS, ['main', 'blue']);
    assert.deepEqual(LEGACY_SLOTS, ['red', 'online']);
  });
});

describe('M3: the main shape is main, else online, else red, else stock', () => {
  test('only red', () => {
    assert.deepEqual(loadShape('main', holding({ red: RED })), RED);
  });

  test('only online', () => {
    assert.deepEqual(loadShape('main', holding({ online: ONLINE })), ONLINE);
  });

  test('red and online: online wins', () => {
    assert.deepEqual(loadShape('main', holding({ red: RED, online: ONLINE })), ONLINE);
  });

  test('main present: it wins over both', () => {
    assert.deepEqual(loadShape('main', holding({ red: RED, online: ONLINE, main: MAIN })), MAIN);
  });

  test('M4: main {} is stock and beats the legacy slots', () => {
    assert.equal(loadShape('main', holding({ red: RED, online: ONLINE, main: {} })), null);
  });

  test('M4: main with only zeros is stock too', () => {
    assert.equal(loadShape('main', holding({ online: ONLINE, main: { arms: 0 } })), null);
  });

  test('M2: an invalid main falls through to the legacy slots', () => {
    assert.deepEqual(loadShape('main', holding({ main: { arms: 99 }, online: ONLINE, red: RED })), ONLINE);
    assert.deepEqual(loadShape('main', holding({ main: 'x', red: RED })), RED);
    assert.deepEqual(loadShape('main', holding({ main: [1], red: RED })), RED);
    assert.deepEqual(loadShape('main', holding({ main: null, red: RED })), RED);
  });

  test('M2: an invalid legacy slot is absent', () => {
    assert.deepEqual(loadShape('main', holding({ online: { arms: 99 }, red: RED })), RED);
    assert.equal(loadShape('main', holding({ online: { nope: 1 } })), null);
  });

  test('M2: a valid slot is cleaned (zeros out, keys in order)', () => {
    assert.deepEqual(Object.keys(loadShape('main', holding({ main: { neck: 2, arms: 0, build: 3 } }))), ['build', 'neck']);
  });

  test('blue is its own slot and the legacy slots are not blue', () => {
    assert.equal(loadShape('blue', holding({ red: RED, online: ONLINE, main: MAIN })), null);
    assert.deepEqual(loadShape('blue', holding({ blue: ONLINE, main: MAIN })), ONLINE);
  });

  test('the legacy slots can still be read by name, and nothing else can', () => {
    const file = holding({ red: RED, online: ONLINE });
    assert.deepEqual(loadShape('red', file), RED);
    assert.deepEqual(loadShape('online', file), ONLINE);
    assert.equal(loadShape('other', file), null);
  });
});

describe('M2: nothing is trusted, nothing throws', () => {
  test('JSON that is not an object', () => {
    for (const text of ['null', '3', '"red"', '[1,2]', 'true']) assert.equal(loadShape('main', holding(text)), null, text);
  });

  test('broken JSON and storage that throws or is missing', () => {
    assert.equal(loadShape('main', corruptStorage()), null);
    assert.equal(loadShape('main', throwingStorage()), null);
    assert.equal(loadShape('main', null), null);
  });

  test('unknown keys in the file are dropped when it is written again', () => {
    const storage = holding({ extra: { arms: 1 }, main: MAIN, junk: 7 });
    assert.equal(saveShape('blue', ONLINE, storage), true);
    assert.deepEqual(stored(storage), { main: MAIN, blue: ONLINE });
  });
});

describe('M1: legacy slots are carried through every write', () => {
  test('saving main leaves red and online as they were', () => {
    const storage = holding({ red: RED, online: ONLINE });
    assert.equal(saveShape('main', MAIN, storage), true);
    assert.deepEqual(stored(storage), { main: MAIN, red: RED, online: ONLINE });
  });

  test('saving a stock main leaves a tombstone and the legacy slots, so they cannot come back', () => {
    const storage = holding({ red: RED, online: ONLINE });
    assert.equal(saveShape('main', null, storage), true);
    assert.deepEqual(stored(storage), { main: {}, red: RED, online: ONLINE });
    assert.equal(loadShape('main', storage), null);
  });

  test('saving or removing blue leaves main and the legacy slots alone', () => {
    const storage = holding({ red: RED, main: MAIN });
    saveShape('blue', ONLINE, storage);
    assert.deepEqual(stored(storage), { main: MAIN, blue: ONLINE, red: RED });
    saveShape('blue', null, storage);
    assert.deepEqual(stored(storage), { main: MAIN, red: RED });
  });

  test('a legacy slot cannot be written', () => {
    const storage = holding({ red: RED });
    assert.equal(saveShape('red', ONLINE, storage), false);
    assert.equal(saveShape('online', ONLINE, storage), false);
    assert.deepEqual(stored(storage), { red: RED });
  });

  test('a bad shape is refused and changes nothing', () => {
    const storage = holding({ red: RED });
    assert.equal(saveShape('main', { arms: 11 }, storage), false);
    assert.deepEqual(stored(storage), { red: RED });
  });

  test('storage that refuses the write says so', () => {
    assert.equal(saveShape('main', MAIN, throwingStorage()), false);
    assert.equal(saveShape('main', MAIN, null), false);
  });
});

describe('M5: migrateFighters', () => {
  test('nothing saved: nothing is written', () => {
    const storage = memoryStorage();
    assert.deepEqual(migrateFighters(storage), { from: null, hadRed: false });
    assert.equal(storage.getItem(FIGHTERS_KEY), null);
  });

  test('only online: main is written from it, and nothing is deleted', () => {
    const storage = holding({ online: ONLINE });
    assert.deepEqual(migrateFighters(storage), { from: 'online', hadRed: false });
    assert.deepEqual(stored(storage), { main: ONLINE, online: ONLINE });
  });

  test('only red: main is written from it', () => {
    const storage = holding({ red: RED });
    assert.deepEqual(migrateFighters(storage), { from: 'red', hadRed: false });
    assert.deepEqual(stored(storage), { main: RED, red: RED });
  });

  test('both: online wins, and main is its clean shape', () => {
    const storage = holding({ red: RED, online: { legs: -4, arms: 0 }, blue: { neck: 1 } });
    assert.equal(migrateFighters(storage).from, 'online');
    assert.deepEqual(stored(storage), { main: ONLINE, blue: { neck: 1 }, red: RED, online: { legs: -4, arms: 0 } });
  });

  test('main already there: nothing changes', () => {
    const storage = holding({ main: MAIN, red: RED, online: ONLINE });
    const before = storage.getItem(FIGHTERS_KEY);
    assert.deepEqual(migrateFighters(storage), { from: null, hadRed: false });
    assert.equal(storage.getItem(FIGHTERS_KEY), before);
  });

  test('a stock main ({}) counts as there', () => {
    const storage = holding({ main: {}, online: ONLINE });
    assert.deepEqual(migrateFighters(storage), { from: null, hadRed: false });
    assert.equal(loadShape('main', storage), null);
  });

  test('a stock legacy source gives the tombstone', () => {
    const storage = holding({ online: { arms: 0 } });
    assert.equal(migrateFighters(storage).from, 'online');
    assert.deepEqual(stored(storage).main, {});
  });

  test('an invalid legacy slot is not a source', () => {
    const storage = holding({ online: { arms: 99 }, red: RED });
    assert.equal(migrateFighters(storage).from, 'red');
    assert.deepEqual(stored(storage).main, RED);
  });

  test('twice: the second run finds main and does nothing', () => {
    const storage = holding({ red: RED, online: ONLINE });
    assert.equal(migrateFighters(storage).from, 'online');
    const after = storage.getItem(FIGHTERS_KEY);
    assert.deepEqual(migrateFighters(storage), { from: null, hadRed: false });
    assert.equal(storage.getItem(FIGHTERS_KEY), after);
  });

  test('migration does not change what the player sees', () => {
    for (const file of [{ red: RED }, { online: ONLINE }, { red: RED, online: ONLINE }]) {
      const storage = holding(file);
      const before = loadShape('main', storage);
      migrateFighters(storage);
      assert.deepEqual(loadShape('main', storage), before);
    }
  });

  test('storage that throws or is missing: nothing happens and nothing throws', () => {
    assert.deepEqual(migrateFighters(throwingStorage()), { from: null, hadRed: false });
    assert.deepEqual(migrateFighters(corruptStorage()), { from: null, hadRed: false });
    assert.deepEqual(migrateFighters(null), { from: null, hadRed: false });
  });

  test('a write that is refused leaves the answer to M3, which is the same', () => {
    const storage = holding({ online: ONLINE });
    storage.setItem = () => { throw new Error('full'); };
    assert.deepEqual(migrateFighters(storage), { from: null, hadRed: false });
    assert.deepEqual(loadShape('main', storage), ONLINE);
  });
});

describe('M10: the one visible effect is said once', () => {
  test('online replaced a different, non-stock red: hadRed', () => {
    const storage = holding({ red: RED, online: ONLINE });
    assert.deepEqual(migrateFighters(storage), { from: 'online', hadRed: true });
    assert.deepEqual(migrateFighters(storage), { from: null, hadRed: false }, 'a second boot says nothing');
  });

  test('the same shape in both, a stock red or no red: nothing to say', () => {
    assert.equal(migrateFighters(holding({ red: ONLINE, online: ONLINE })).hadRed, false);
    assert.equal(migrateFighters(holding({ red: { arms: 0 }, online: ONLINE })).hadRed, false);
    assert.equal(migrateFighters(holding({ online: ONLINE })).hadRed, false);
  });

  test('from red alone there is nothing to say', () => {
    assert.equal(migrateFighters(holding({ red: RED })).hadRed, false);
  });

  test('red is kept, so it can still be restored by editing the stored file', () => {
    const storage = holding({ red: RED, online: ONLINE });
    migrateFighters(storage);
    assert.deepEqual(stored(storage).red, RED);
  });
});

describe('M7: an older build drops main, and the next boot migrates again', () => {
  test('a file an older build rewrote (red and online only) is migrated from online again', () => {
    const storage = holding({ main: MAIN, red: RED, online: ONLINE });
    storage.setItem(FIGHTERS_KEY, JSON.stringify({ red: RED, online: ONLINE }));
    assert.equal(migrateFighters(storage).from, 'online');
    assert.deepEqual(loadShape('main', storage), ONLINE);
  });
});
