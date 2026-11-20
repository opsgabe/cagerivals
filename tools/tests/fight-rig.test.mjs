// Tests for where the fight's back lights hang (src/arena/fight-rig.js).
// Run from the repo root: node --test tools/tests/fight-rig.test.mjs
// How the light looks is checked in the browser; this checks the geometry.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BACK, FOLLOW, POOL, placeBackLight } from '../../src/arena/fight-rig.js';

const FLOOR = 1.2;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test('a back light hangs behind the fighters as the camera sees them', () => {
  const focus = { x: 1, z: -0.5, spread: 1.8 };
  for (const camera of [[0, 9], [9, 0], [-6, -6], [3, -8]]) {
    const b = placeBackLight(focus, camera, 0, FLOOR);
    // Camera and light are on opposite sides of the fighters.
    const toCam = [camera[0] - focus.x, camera[1] - focus.z];
    const toLight = [b.position[0] - focus.x, b.position[2] - focus.z];
    assert.ok(toCam[0] * toLight[0] + toCam[1] * toLight[1] < 0, `camera ${camera}`);
    // Straight behind: the light, the fighters and the camera line up from above.
    assert.ok(near(toCam[0] * toLight[1] - toCam[1] * toLight[0], 0, 1e-6));
    // High above shoulder height, aimed at it, at the set distance.
    assert.deepEqual(b.target, [focus.x, FLOOR + BACK.aim, focus.z]);
    assert.ok(b.position[1] > FLOOR + BACK.aim + 3);
    const d = Math.hypot(b.position[0] - b.target[0], b.position[1] - b.target[1], b.position[2] - b.target[2]);
    assert.ok(near(d, BACK.distance, 1e-6));
  }
});

test('a pair turns either side of straight behind, symmetrically', () => {
  const focus = { x: 0, z: 0, spread: 1.5 };
  const a = placeBackLight(focus, [0, 10], BACK.side, FLOOR);
  const b = placeBackLight(focus, [0, 10], -BACK.side, FLOOR);
  assert.ok(near(a.position[0], -b.position[0], 1e-9));
  assert.ok(near(a.position[2], b.position[2], 1e-9));
  assert.ok(a.position[2] < 0 && b.position[2] < 0);
});

test('the cone covers both fighters within its limits, and the range stops past them', () => {
  for (const spread of [0, 1, 2.5, 6, 40]) {
    const b = placeBackLight({ x: 0, z: 0, spread }, [0, 9], 0, FLOOR);
    assert.ok(b.angle >= BACK.narrowest && b.angle <= BACK.widest);
    assert.ok(b.range > BACK.distance && b.range < BACK.distance * 2);
  }
  const close = placeBackLight({ x: 0, z: 0, spread: 1 }, [0, 9], 0, FLOOR);
  const apart = placeBackLight({ x: 0, z: 0, spread: 3 }, [0, 9], 0, FLOOR);
  assert.ok(apart.angle >= close.angle);
});

test('bad input still gives a usable light', () => {
  for (const [focus, camera] of [[null, [0, 0]], [{ x: NaN, z: 2 }, [0, 2]], [{}, [Infinity, 1]]]) {
    const b = placeBackLight(focus, camera, 0.4, FLOOR);
    for (const v of [...b.position, ...b.target, b.angle, b.range]) assert.ok(Number.isFinite(v), JSON.stringify(b));
  }
});

test('the follow settings are sane', () => {
  assert.ok(FOLLOW.elevation > 0 && FOLLOW.elevation < Math.PI / 2);
  assert.ok(FOLLOW.reach > 1);
  assert.ok(POOL.narrowest < POOL.widest);
});
