// Tests for the body sliders: the contract checks (checkShape, cleanShape,
// roster.shape in checkRoster), checkFighter's words, the fake room carrying
// a shape from setFighter into the loadout, the saved sliders and the names
// the menu shows. Run from the repo root: node --test tools/tests/

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SHAPE_KEYS, SHAPE_MAX, SHAPE_MIN, SHAPE_SLIDERS, checkRoster, checkShape, cleanShape,
} from '../../src/shell/fight-contract.js';
import { checkFighter } from '../../src/services/contract.js';
import { GAME_VERSION } from '../../src/services/config.js';
import { FIGHTERS_KEY, loadShape, saveShape, savedFighters } from '../../src/ui/fighter-store.js';
import { SHAPE_PRESETS, shapeKeysFor, shapeName } from '../../src/ui/body-sliders.js';
import {
  BLUE, RED, ROSTER, corruptStorage, createEnv, memoryStorage, throwingStorage,
} from './fake-env.mjs';

const room = (tab) => tab.service.rooms.current();
const member = (tab, corner) => room(tab).members.find((m) => m.corner === corner);

async function pair(env) {
  const host = env.tab('host');
  const guest = env.tab('guest');
  const created = await host.service.rooms.create();
  assert.equal(created.ok, true);
  assert.equal((await guest.service.rooms.join(created.value.code)).ok, true);
  assert.equal((await host.service.rooms.setFighter(RED)).ok, true);
  assert.equal((await guest.service.rooms.setFighter(BLUE)).ok, true);
  await env.flush();
  return { host, guest };
}

// ---- the contract ----

test('the sliders are the eight agreed keys, from -10 to 10', () => {
  assert.deepEqual(SHAPE_KEYS, ['build', 'shoulders', 'chest', 'arms', 'forearms', 'waist', 'legs', 'neck']);
  assert.equal(SHAPE_MIN, -10);
  assert.equal(SHAPE_MAX, 10);
  for (const slider of SHAPE_SLIDERS) {
    assert.ok(slider.label && slider.less && slider.more, `${slider.key} has a label and words for both ends`);
  }
});

test('checkShape accepts missing, empty and edge values', () => {
  assert.deepEqual(checkShape(undefined), []);
  assert.deepEqual(checkShape(null), []);
  assert.deepEqual(checkShape({}), []);
  assert.deepEqual(checkShape({ arms: -10, legs: 10, waist: 0 }), []);
  assert.deepEqual(checkShape(Object.fromEntries(SHAPE_KEYS.map((key) => [key, 10]))), []);
});

test('checkShape refuses out of range, fractions, text, unknown keys and non-objects', () => {
  for (const value of [11, -11, 2.5, '3', NaN, Infinity, true, null]) {
    const problems = checkShape({ arms: value });
    assert.equal(problems.length, 1, `arms: ${String(value)}`);
    assert.match(problems[0], /^The arms slider should be a whole number from -10 to 10, but is /);
  }
  assert.equal(checkShape({ arms: '3' })[0], "The arms slider should be a whole number from -10 to 10, but is '3'.");
  assert.equal(checkShape({ wings: 3 })[0],
    "There is no body slider called 'wings'. The sliders are build, shoulders, chest, arms, forearms, waist, legs, neck.");
  assert.match(checkShape([1, 2])[0], /^Body sliders should be a set of numbers such as \{ arms: 3 \}, but are \[1,2\]\.$/);
  assert.match(checkShape('big')[0], /but are 'big'\./);
  assert.match(checkShape(4)[0], /but are 4\./);
  // Every problem is reported, not just the first.
  assert.equal(checkShape({ arms: 20, wings: 1, legs: 'x' }).length, 3);
});

test('cleanShape drops zeros, orders keys and gives null for the stock body', () => {
  assert.deepEqual(cleanShape({ neck: 2, arms: 0, build: -3, legs: -0 }), { build: -3, neck: 2 });
  assert.deepEqual(Object.keys(cleanShape({ neck: 1, waist: 1, build: 1, chest: 1 })), ['build', 'chest', 'waist', 'neck']);
  assert.equal(cleanShape({ arms: 0, legs: -0 }), null);
  assert.equal(cleanShape({}), null);
  assert.equal(cleanShape(null), null);
  assert.equal(cleanShape(undefined), null);
  assert.equal(cleanShape([3]), null);
  // Bad values are left out, not fixed.
  assert.deepEqual(cleanShape({ arms: 11, legs: '3', chest: 2.5, wings: 4, neck: 4 }), { neck: 4 });
  // Two equal shapes built in different orders stringify the same.
  const a = cleanShape({ legs: 3, arms: -2, shoulders: 5 });
  const b = cleanShape({ shoulders: 5, legs: 3, arms: -2 });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('checkRoster accepts roster.shape as a subset and refuses bad lists', () => {
  assert.deepEqual(checkRoster(ROSTER), [], 'a roster without shape is fine');
  assert.deepEqual(checkRoster({ ...ROSTER, shape: SHAPE_KEYS }), []);
  assert.deepEqual(checkRoster({ ...ROSTER, shape: ['legs', 'arms'] }), []);
  assert.deepEqual(checkRoster({ ...ROSTER, shape: [] }), []);

  let problems = checkRoster({ ...ROSTER, shape: ['arms', 'wings'] });
  assert.deepEqual(problems, [`roster.shape[1] is 'wings', which is not one of ${SHAPE_KEYS.join(', ')}`]);
  problems = checkRoster({ ...ROSTER, shape: ['arms', 'arms'] });
  assert.deepEqual(problems, ["roster.shape[1] 'arms' is listed twice"]);
  problems = checkRoster({ ...ROSTER, shape: 'arms' });
  assert.deepEqual(problems, ["roster.shape should be a list of body slider names, but is 'arms'"]);
});

test('checkRoster checks a default fighter\'s shape', () => {
  const good = { ...ROSTER, shape: SHAPE_KEYS, defaults: [{ ...RED, shape: { arms: 3 } }, BLUE] };
  assert.deepEqual(checkRoster(good), []);
  const bad = { ...ROSTER, defaults: [RED, { ...BLUE, shape: { arms: 30 } }] };
  assert.deepEqual(checkRoster(bad), ['roster.defaults[1]: The arms slider should be a whole number from -10 to 10, but is 30.']);
});

test('checkFighter reports bad sliders in plain words and allows good ones', () => {
  assert.deepEqual(checkFighter(RED, {}, ROSTER), []);
  assert.deepEqual(checkFighter({ ...RED, shape: null }, {}, ROSTER), []);
  assert.deepEqual(checkFighter({ ...RED, shape: { build: -10, neck: 10 } }, {}, ROSTER), []);
  assert.deepEqual(checkFighter({ ...RED, shape: { arms: '3' } }, {}, ROSTER),
    ["The arms slider should be a whole number from -10 to 10, but is '3'."]);
  // Checked whether or not the roster lists sliders.
  assert.equal(checkFighter({ ...RED, shape: { wings: 1 } }, {}, { ...ROSTER, shape: SHAPE_KEYS }).length, 1);
  // A shape never decides a room rule: the same weight class still compares weights only.
  assert.deepEqual(checkFighter({ ...RED, shape: { build: 9 } }, { weightClass: 'matched' }, ROSTER, { ...BLUE, shape: { build: -9 } }), []);
});

// ---- the fake room ----

test('setFighter keeps a valid shape, cleaned and ordered, and old choices stay as they were', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  assert.deepEqual(member(host, 'red').fighter, RED, 'a choice without shape is unchanged');
  assert.equal('shape' in member(host, 'red').fighter, false);

  const r = await guest.service.rooms.setFighter({ ...BLUE, shape: { neck: 2, arms: 0, build: -4 } });
  assert.equal(r.ok, true, JSON.stringify(r));
  await env.flush();
  const stored = member(host, 'blue').fighter;
  assert.deepEqual(stored.shape, { build: -4, neck: 2 });
  assert.equal(Object.keys(stored).at(-1), 'shape', 'shape is always the last key');
  assert.deepEqual(Object.keys(stored.shape), ['build', 'neck']);

  // An all-zero shape is the stock body: no shape key at all.
  await guest.service.rooms.setFighter({ ...BLUE, shape: { arms: 0 } });
  await env.flush();
  assert.deepEqual(member(host, 'blue').fighter, BLUE);
  env.disposeAll();
});

test('setFighter refuses bad slider values with INVALID_FIGHTER', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  for (const shape of [{ arms: 11 }, { arms: 2.5 }, { arms: '3' }, { wings: 1 }, [1], 'big']) {
    const r = await guest.service.rooms.setFighter({ ...BLUE, shape });
    assert.equal(r.ok, false, JSON.stringify(shape));
    assert.equal(r.error.code, 'INVALID_FIGHTER');
  }
  const r = await guest.service.rooms.setFighter({ ...BLUE, shape: { arms: '3' } });
  assert.equal(r.error.message, "The arms slider should be a whole number from -10 to 10, but is '3'.");
  await env.flush();
  assert.deepEqual(member(host, 'blue').fighter, BLUE, 'a refused change leaves the fighter as it was');
  env.disposeAll();
});

test('a shape-only change clears ready, and the same shape again does not', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  await guest.service.rooms.setFighter({ ...BLUE, shape: { legs: 4 } });
  assert.equal((await host.service.rooms.setReady(true)).ok, true);
  assert.equal((await guest.service.rooms.setReady(true)).ok, true);
  await env.flush();

  // Built in another key order with a zero: the same clean shape, so no change.
  await guest.service.rooms.setFighter({ shape: { arms: 0, legs: 4 }, ...BLUE });
  await env.flush();
  assert.ok(room(host).members.every((m) => m.ready), 'the same shape keeps ready');

  await guest.service.rooms.setFighter({ ...BLUE, shape: { legs: 5 } });
  await env.flush();
  assert.ok(room(host).members.every((m) => !m.ready), 'a shape change clears every ready flag');
  env.disposeAll();
});

test('the loadout carries both shapes to both sides', async () => {
  const env = createEnv();
  const { host, guest } = await pair(env);
  const red = { ...RED, shape: { build: 10, shoulders: 10 } };
  const blue = { ...BLUE, shape: { build: -10, waist: -10 } };
  await host.service.rooms.setFighter(red);
  await guest.service.rooms.setFighter(blue);
  await host.service.rooms.setReady(true);
  await guest.service.rooms.setReady(true);
  await env.flush();
  const started = await host.service.rooms.start();
  assert.equal(started.ok, true, JSON.stringify(started));
  await env.flush();
  assert.deepEqual(room(host).match.loadout, [red, blue]);
  assert.deepEqual(room(guest).match.loadout, [red, blue]);
  env.disposeAll();
});

test('the version moved for the shape, and a different version still cannot join', async () => {
  assert.equal(GAME_VERSION, '0.2.0');
  const env = createEnv();
  const old = env.tab('old', { gameVersion: '0.1.0' });
  const created = await old.service.rooms.create();
  const now = env.tab('now');
  const r = await now.service.rooms.join(created.value.code);
  assert.equal(r.error.code, 'VERSION_MISMATCH');
  env.disposeAll();
});

// ---- saved sliders ----

test('saved sliders are kept per slot, clean; a stock main stays as {} and a stock blue is removed', () => {
  const storage = memoryStorage();
  assert.equal(loadShape('main', storage), null);
  assert.equal(saveShape('main', { neck: 2, arms: 0, build: 3 }, storage), true);
  assert.equal(saveShape('blue', { legs: -4 }, storage), true);
  assert.deepEqual(loadShape('main', storage), { build: 3, neck: 2 });
  assert.deepEqual(loadShape('blue', storage), { legs: -4 });
  assert.equal(storage.getItem(FIGHTERS_KEY), JSON.stringify({ main: { build: 3, neck: 2 }, blue: { legs: -4 } }));

  // M4: a stock main is the tombstone {}, so an older slot cannot come back through it.
  assert.equal(saveShape('main', { arms: 0 }, storage), true);
  assert.equal(loadShape('main', storage), null);
  assert.equal(saveShape('blue', null, storage), true);
  assert.equal(storage.getItem(FIGHTERS_KEY), JSON.stringify({ main: {} }), 'blue goes; main stays as the tombstone');
  assert.equal(saveShape('main', null, storage), true);
  assert.equal(storage.getItem(FIGHTERS_KEY), JSON.stringify({ main: {} }));

  assert.equal(saveShape('main', { arms: 40 }, storage), false, 'a bad shape is not saved');
  assert.equal(saveShape('green', { arms: 1 }, storage), false, 'only the two live slots');
  assert.equal(saveShape('red', { arms: 1 }, storage), false, 'red is legacy: read, never written');
  assert.equal(saveShape('online', { arms: 1 }, storage), false, 'so is online');
});

test('a bad save is dropped slot by slot, and broken storage never throws', () => {
  const storage = memoryStorage();
  storage.setItem(FIGHTERS_KEY, JSON.stringify({ red: { arms: 99 }, blue: { legs: 2 }, online: 'x', extra: { arms: 1 } }));
  assert.equal(loadShape('red', storage), null);
  assert.deepEqual(loadShape('blue', storage), { legs: 2 });
  assert.equal(loadShape('online', storage), null);
  assert.equal(loadShape('main', storage), null, 'both legacy slots are bad, so main is stock');
  assert.equal(loadShape('main', corruptStorage()), null);
  assert.equal(loadShape('main', throwingStorage()), null);
  assert.equal(saveShape('main', { arms: 1 }, throwingStorage()), false);
  assert.equal(loadShape('main', null), null);
  assert.equal(saveShape('main', { arms: 1 }, null), false);
});

test('?screen=fight starts with the saved shapes for each corner, else the defaults', () => {
  const roster = { ...ROSTER, shape: ['build', 'arms', 'neck'] };
  const storage = memoryStorage();
  const same = (list) => list.length === 2 && list.every((f, i) => f === roster.defaults[i]);
  assert.ok(same(savedFighters(roster, storage)), 'nothing saved: the defaults as they are');
  saveShape('main', { arms: 4, legs: 3 }, storage);
  const [red, blue] = savedFighters(roster, storage);
  assert.deepEqual(red, { ...RED, shape: { arms: 4 } }, 'the player wears the main slot, only the sliders the module applies');
  assert.deepEqual(blue, BLUE, 'blue has nothing saved');
  saveShape('blue', { neck: -2, build: 10 }, storage);
  assert.deepEqual(savedFighters(roster, storage)[1], { ...BLUE, shape: { build: 10, neck: -2 } });
  assert.deepEqual(RED.shape, undefined, 'the roster itself is never changed');

  // A body an older build saved for the offline corner is still worn, until main says otherwise (M3).
  const old = memoryStorage();
  old.setItem(FIGHTERS_KEY, JSON.stringify({ red: { build: 9 } }));
  assert.deepEqual(savedFighters(roster, old)[0], { ...RED, shape: { build: 9 } });

  // A saved shape the module cannot apply leaves the corner stock, as the menu shows it.
  const withDefault = { ...roster, defaults: [{ ...RED, shape: { build: 2 } }, BLUE] };
  saveShape('main', { legs: 5 }, storage);
  assert.deepEqual(savedFighters(withDefault, storage)[0], RED);

  // The player's whole look takes the place of the first default, whatever is saved.
  const mine = { ...RED, skin: '#4a2f22', shorts: '#e8e8e8' };
  assert.equal(savedFighters(roster, storage, mine)[0], mine);
  assert.deepEqual(savedFighters(roster, storage, mine)[1], { ...BLUE, shape: { build: 10, neck: -2 } });
  assert.equal(savedFighters(ROSTER, storage, mine)[0], mine, 'a module without sliders still gets the look');

  // A module without sliders, broken storage or a bad save: the defaults.
  assert.equal(savedFighters(ROSTER, storage), ROSTER.defaults);
  assert.ok(same(savedFighters(roster, throwingStorage())));
  assert.ok(same(savedFighters(roster, corruptStorage())));
  assert.ok(same(savedFighters(roster, null)));
  storage.setItem(FIGHTERS_KEY, JSON.stringify({ main: { arms: 99 } }));
  assert.ok(same(savedFighters(roster, storage)));
  assert.equal(savedFighters({ shape: ['arms'] }, storage), undefined);
});

// ---- what the menu calls a shape ----

test('shapeName says Stock, a preset or Custom, counting only the roster\'s sliders', () => {
  assert.equal(shapeName(null, SHAPE_KEYS), 'Stock');
  assert.equal(shapeName({ arms: 0 }, SHAPE_KEYS), 'Stock');
  for (const preset of SHAPE_PRESETS) assert.equal(shapeName(preset.shape, SHAPE_KEYS), preset.label);
  assert.equal(shapeName({ ...SHAPE_PRESETS[1].shape, arms: 9 }, SHAPE_KEYS), 'Custom');
  // With only two sliders, a preset is judged on those two.
  assert.equal(shapeName({ arms: 4, legs: 3 }, ['legs', 'arms']), 'Athletic');
  assert.equal(shapeName({ neck: 5 }, ['legs', 'arms']), 'Stock', 'a slider the module ignores changes nothing');
  assert.deepEqual(shapeKeysFor(['neck', 'wings', 'build']), ['build', 'neck']);
  assert.deepEqual(shapeKeysFor(undefined), []);
  for (const preset of SHAPE_PRESETS) assert.deepEqual(checkShape(preset.shape), [], `${preset.label} is a valid shape`);
});

test('presets stay in proportion: a heavy waist never leads, the athlete keeps a V', () => {
  const by = Object.fromEntries(SHAPE_PRESETS.map((p) => [p.id, p.shape]));
  assert.deepEqual(SHAPE_PRESETS.map((p) => [p.id, p.label]),
    [['lean', 'Lean'], ['athletic', 'Athletic'], ['stocky', 'Stocky'], ['heavy', 'Heavy']]);
  for (const preset of SHAPE_PRESETS) {
    const s = preset.shape;
    assert.ok(Math.abs(s.waist) <= 6, `${preset.label}: waist ${s.waist} stays a small part of the look`);
    // The waist slider moves half as much as the chest one, so an equal setting still keeps the V.
    if (s.waist > 0) assert.ok(s.waist <= s.chest && s.waist < s.legs, `${preset.label}: the waist never grows past the chest or legs`);
  }
  assert.ok(by.heavy.waist <= 5 && by.heavy.build >= 8, 'Heavy is heavy through build, not a thick waist');
  // Each preset has its own role, so clicking from one to the next shows a change.
  const top = (key) => Math.max(...SHAPE_PRESETS.map((p) => p.shape[key]));
  for (const key of ['build', 'chest', 'arms', 'legs']) assert.equal(by.heavy[key], top(key), `Heavy leads on ${key}`);
  for (const key of ['forearms', 'neck']) assert.equal(by.stocky[key], top(key), `Stocky leads on ${key}`);
  assert.ok(by.heavy.build - by.stocky.build >= 5 && by.heavy.arms - by.stocky.arms >= 5, 'Stocky stays well short of Heavy');
  assert.ok(by.athletic.waist < 0 && by.athletic.shoulders > 0 && by.athletic.chest > 0, 'Athletic keeps the V');
  // The outlines that tell them apart at the game camera (tools/tests/body-shape.test.mjs measures them).
  assert.equal(by.athletic.shoulders, top('shoulders'), 'Athletic has the broadest shoulders');
  assert.equal(by.athletic.waist, Math.min(...SHAPE_PRESETS.map((p) => p.shape.waist)), 'and the narrowest waist');
  assert.ok(by.stocky.shoulders < by.athletic.shoulders && by.stocky.shoulders < by.heavy.shoulders, 'Stocky: narrower shoulders');
  assert.ok(by.stocky.waist > 0 && by.stocky.legs > by.athletic.legs, 'Stocky: a thick waist and legs');
  for (const key of SHAPE_KEYS) {
    assert.ok(by.lean[key] < 0, `Lean is narrow everywhere: ${key}`);
    assert.ok(by.heavy[key] > 0, `Heavy is big everywhere: ${key}`);
  }
});
