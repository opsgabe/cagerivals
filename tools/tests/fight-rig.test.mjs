// Tests for where the fight's back lights hang and how its levels ease
// (src/arena/fight-rig.js).
// Run from the repo root: node --test tools/tests/fight-rig.test.mjs
// How the light looks is checked in the browser; this checks the geometry.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BACK, FOLLOW, POOL, backLightOut, ease, placeBackLight } from '../../src/arena/fight-rig.js';

const FLOOR = 1.2;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const place = (focus, camera, turn = 0) => placeBackLight(focus.x, focus.z, focus.spread, camera[0], camera[1], turn, FLOOR, backLightOut());
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

test('a back light hangs behind the fighters as the camera sees them', () => {
  const focus = { x: 1, z: -0.5, spread: 1.8 };
  for (const camera of [[0, 9], [9, 0], [-6, -6], [3, -8]]) {
    const b = place(focus, camera);
    // Camera and light are on opposite sides of the fighters.
    const toCam = [camera[0] - focus.x, camera[1] - focus.z];
    const toLight = [b.position[0] - focus.x, b.position[2] - focus.z];
    assert.ok(toCam[0] * toLight[0] + toCam[1] * toLight[1] < 0, `camera ${camera}`);
    // Straight behind: the light, the fighters and the camera line up from above.
    assert.ok(near(toCam[0] * toLight[1] - toCam[1] * toLight[0], 0, 1e-6));
    // High above shoulder height and steep, aimed at it, at the set distance.
    assert.deepEqual(b.target, [focus.x, FLOOR + BACK.aim, focus.z]);
    assert.ok(b.position[1] > FLOOR + BACK.aim + 5);
    assert.ok(near(dist(b.position, b.target), BACK.distance, 1e-6));
  }
});

test('the light writes into the object it is given and returns it', () => {
  const out = backLightOut();
  const b = placeBackLight(0, 0, 1.5, 0, 9, 0, FLOOR, out);
  assert.equal(b, out);
  const { position, target } = out;
  placeBackLight(2, 1, 2, 9, 0, 0.3, FLOOR, out);
  assert.equal(out.position, position);
  assert.equal(out.target, target);
});

test('a pair turns either side of straight behind, symmetrically', () => {
  const focus = { x: 0, z: 0, spread: 1.5 };
  const a = place(focus, [0, 10], BACK.side);
  const b = place(focus, [0, 10], -BACK.side);
  assert.ok(near(a.position[0], -b.position[0], 1e-9));
  assert.ok(near(a.position[2], b.position[2], 1e-9));
  assert.ok(a.position[2] < 0 && b.position[2] < 0);
});

test('the cone covers both fighters within its limits', () => {
  for (const spread of [0, 1, 2.5, 6, 40]) {
    const b = place({ x: 0, z: 0, spread }, [0, 9]);
    assert.ok(b.angle >= BACK.narrowest && b.angle <= BACK.widest);
  }
  const close = place({ x: 0, z: 0, spread: 1 }, [0, 9]);
  const apart = place({ x: 0, z: 0, spread: 3 }, [0, 9]);
  assert.ok(apart.angle >= close.angle);
});

// Fighters lined up in depth from the camera: the nearer one is farthest
// from the back light. Both must sit well inside its range, or the range
// falloff takes the rim off the nearer one.
test('fighters in depth both get the rim, at any spread the range allows', () => {
  const camera = [0, 9];
  for (const spread of [0, 1.5, 3, 4.5]) {
    const focus = { x: 0.4, z: -0.3, spread };
    const dz = (focus.z - camera[1]) / Math.abs(focus.z - camera[1]);
    const shoulders = [-1, 1].map((k) => [focus.x, FLOOR + BACK.aim, focus.z + k * dz * spread / 2]);
    for (const turn of [0, BACK.side, -BACK.side]) {
      const b = place(focus, camera, turn);
      for (const s of shoulders) {
        const share = dist(b.position, s) / b.range;
        assert.ok(share <= 0.85, `spread ${spread} turn ${turn}: shoulder at ${share.toFixed(2)} of the range`);
      }
    }
  }
});

test('the range ends at the canvas just past the fighters, and grows with spread', () => {
  let last = 0;
  for (const spread of [0, 1, 2, 3, 5]) {
    const focus = { x: 0, z: 0, spread };
    const b = place(focus, [0, 9]);
    // The canvas a margin past the fighter nearest the camera, under the centre line.
    const canvas = [0, FLOOR, spread / 2 + BACK.margin];
    assert.ok(b.range <= dist(b.position, canvas) + 1e-9, `spread ${spread}`);
    assert.ok(b.range > last);
    last = b.range;
  }
});

test('bad input still gives a usable light', () => {
  for (const args of [[NaN, 2, NaN, 0, 2], [0, 0, 1, 0, 0], [Infinity, 1, -3, Infinity, 1]]) {
    const b = placeBackLight(args[0], args[1], args[2], args[3], args[4], 0.4, FLOOR, backLightOut());
    for (const v of [...b.position, ...b.target, b.angle, b.range]) assert.ok(Number.isFinite(v), JSON.stringify(b));
  }
});

test('levels ease toward their target over about half a second', () => {
  let v = 0;
  for (let t = 0; t < 0.45 - 1e-9; t += 1 / 60) v = ease(v, 100, 1 / 60, 0.15);
  assert.ok(v > 94 && v < 100, `after 0.45 s: ${v}`);
  // One long frame gets there as well as many short ones.
  assert.ok(near(ease(0, 100, 0.45, 0.15), v, 1e-6));
  // No time, or a bad frame time, changes nothing.
  assert.equal(ease(5, 100, 0, 0.15), 5);
  assert.equal(ease(5, 100, NaN, 0.15), 5);
  assert.equal(ease(100, 100, 1 / 60, 0.15), 100);
});

test('the follow settings are sane', () => {
  assert.ok(FOLLOW.elevation > 0 && FOLLOW.elevation < Math.PI / 2);
  assert.ok(FOLLOW.reach > 1);
  // The front fill's range ends a few metres past the far fence, short of the stands.
  assert.ok(FOLLOW.distance * FOLLOW.reach < 22);
  assert.ok(POOL.narrowest < POOL.widest);
  assert.ok(BACK.elevation > 0.9 && BACK.elevation < 1.3);
});
