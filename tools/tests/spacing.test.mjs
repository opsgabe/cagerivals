// Tests for the soft barrier between the fighters (src/gameplay/spacing.js).
// Run from the repo root: node --test tools/tests/spacing.test.mjs
// How it plays is checked with tools/spacing-probe.mjs; this checks the numbers.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CLINCH, FIGHT_GAP, KNEE_GAP, MIN_GAP, PUSH, clinchPress, gapOf, gapPush, pushApart, walkStop } from '../../src/gameplay/spacing.js';

const DT = 1 / 60;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const pair = d => [{ x: 0, y: 1, z: 0 }, { x: d, y: 1, z: 0 }];

test('the fighting distance is well clear of the old hard floor', () => {
  assert.equal(MIN_GAP, 0.6);
  assert.ok(FIGHT_GAP >= 0.9 && FIGHT_GAP <= 1);
  assert.equal(gapOf(false), FIGHT_GAP);
  assert.equal(gapOf(true), MIN_GAP);
});

test('the push is zero at the gap and grows steadily as the bodies get closer', () => {
  assert.equal(gapPush(FIGHT_GAP, DT), 0);
  assert.equal(gapPush(FIGHT_GAP + 0.5, DT), 0);
  let last = 0;
  for (let d = FIGHT_GAP - 0.01; d >= MIN_GAP; d -= 0.01) {
    const push = gapPush(d, DT);
    assert.ok(push > last, `push at ${d.toFixed(2)} m is ${push}, after ${last}`);
    last = push;
  }
});

test('the push is gentle near the gap and firm near the floor, as a speed', () => {
  const softSpeed = gapPush(FIGHT_GAP - 0.01, DT) / DT, firmSpeed = gapPush(MIN_GAP + 0.01, DT) / DT;
  assert.ok(softSpeed < PUSH.soft * 1.2, `${softSpeed}`);
  assert.ok(firmSpeed > PUSH.firm * 0.9, `${firmSpeed}`);
  assert.ok(firmSpeed > 3 * softSpeed);
});

test('the push never goes past the gap, and below the floor it restores the floor at once', () => {
  for (const dt of [DT, 0.05, 1]) for (let d = 0.05; d < FIGHT_GAP; d += 0.05) assert.ok(gapPush(d, dt) <= FIGHT_GAP - d + 1e-12);
  assert.ok(near(gapPush(0.4, DT), MIN_GAP - 0.4));
  assert.ok(near(gapPush(0.1, DT, true), MIN_GAP - 0.1));
});

test('the push moves both fighters the same distance in opposite directions', () => {
  for (const d of [0.62, 0.7, 0.8, 0.89]) {
    const [a, b] = pair(d);
    const moved = pushApart(a, b, DT);
    assert.ok(moved > 0);
    assert.ok(near(-a.x, b.x - d), `a moved ${-a.x}, b moved ${b.x - d}`);
    assert.ok(near(dist(a, b), d + moved));
    assert.equal(a.y, 1); assert.equal(b.y, 1);
  }
  // Along a slanted line too, and from either side.
  const a = { x: 1, z: 2 }, b = { x: 1.4, z: 2.3 };
  const before = { ax: a.x, az: a.z, bx: b.x, bz: b.z };
  pushApart(b, a, DT);
  assert.ok(near(a.x - before.ax, -(b.x - before.bx)) && near(a.z - before.az, -(b.z - before.bz)));
});

test('it holds them at the fighting distance and no farther', () => {
  const [a, b] = pair(0.62);
  for (let i = 0; i < 600; i++) pushApart(a, b, DT);
  assert.ok(near(dist(a, b), FIGHT_GAP, 1e-6), `${dist(a, b)}`);
  const [c, d] = pair(FIGHT_GAP + 0.2);
  assert.equal(pushApart(c, d, DT), 0);
  assert.equal(dist(c, d), FIGHT_GAP + 0.2);
});

test('it does nothing during a grapple or a knockout', () => {
  for (const state of [{ grappling: true }, { ko: true }, { grappling: true, ko: true }]) {
    const [a, b] = pair(0.3);
    assert.equal(pushApart(a, b, DT, state), 0);
    assert.equal(dist(a, b), 0.3);
  }
});

test('a clinch drops the barrier to the old floor', () => {
  const [a, b] = pair(0.7);
  assert.equal(pushApart(a, b, DT, { clinching: true }), 0);
  assert.equal(dist(a, b), 0.7);
  assert.ok(pushApart(a, b, DT, { clinching: false }) > 0);
  // Under the floor even a clinch pushes back to it.
  const [c, d] = pair(0.5);
  pushApart(c, d, DT, { clinching: true });
  assert.ok(near(dist(c, d), MIN_GAP));
  // On the ground (someone down or in a paired move) only the floor holds, as before the barrier.
  const [e, f] = pair(0.7);
  assert.equal(pushApart(e, f, DT, { loose: true }), 0);
  assert.equal(walkStop(true), MIN_GAP + 0.05);
  assert.equal(walkStop(false), FIGHT_GAP);
});

test('holding forward at the barrier starts a clinch after the press time, not before', () => {
  let timer = 0, frames = 0;
  while (timer < CLINCH.press) { timer = clinchPress(timer, true, FIGHT_GAP, DT); frames++; assert.ok(frames < 600); }
  assert.ok(near(frames * DT, CLINCH.press, DT * 1.01));
  // Letting go, or being too far from the barrier, starts the count over.
  assert.equal(clinchPress(0.3, false, FIGHT_GAP, DT), 0);
  assert.equal(clinchPress(0.3, true, FIGHT_GAP + CLINCH.reach + 0.01, DT), 0);
  assert.ok(clinchPress(0.3, true, FIGHT_GAP + CLINCH.reach, DT) > 0.3);
  // After a clinch the count starts behind, so the next one takes a longer hold.
  assert.ok(clinchPress(-CLINCH.rest, true, FIGHT_GAP, DT) < 0);
});

test('a clinch is short', () => {
  assert.ok(CLINCH.dur >= 1 && CLINCH.dur <= 2);
  assert.ok(CLINCH.press > 0.2 && CLINCH.press < 1);
});

test('a knee lowers the floor to KNEE_GAP, and only while it is thrown', () => {
  assert.ok(KNEE_GAP < MIN_GAP);
  assert.equal(gapOf(true, KNEE_GAP), KNEE_GAP);
  assert.equal(gapPush(KNEE_GAP + 0.02, DT, true, KNEE_GAP), 0); // inside MIN_GAP, but the knee lets them stand there
  assert.ok(near(gapPush(KNEE_GAP - 0.03, DT, true, KNEE_GAP), 0.03)); // below the knee's floor, restored at once
  const [a, b] = pair(KNEE_GAP + 0.02);
  pushApart(a, b, DT, { clinching: true, floor: KNEE_GAP });
  assert.ok(near(dist(a, b), KNEE_GAP + 0.02));
  assert.ok(near(gapPush(KNEE_GAP + 0.02, DT, true), MIN_GAP - KNEE_GAP - 0.02)); // without it, the usual floor
});
