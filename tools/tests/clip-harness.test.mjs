// The clip harness (tools/clip-harness.mjs): its maths on synthetic poses, its report on synthetic rows, and a small run against
// the real fight that repeats exactly and measures what it says it does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capsuleDepth, closestOnSegment, deepest, percentile, pointSegment, quatAngle, regionOf } from '../clip-harness/metrics.mjs';
import { METRICS, compare, stat, summary } from '../clip-harness/report.mjs';

const HARNESS = fileURLToPath(new URL('../clip-harness.mjs', import.meta.url));
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);

test('a point is measured against a segment, clamped at its ends', () => {
  near(pointSegment(0.1, 0.5, 0, 0, 0, 0, 0, 1, 0), 0.1);
  near(pointSegment(0, 2, 0, 0, 0, 0, 0, 1, 0), 1);          // past the end: distance to the end point
  near(pointSegment(1, 1, 1, 0, 0, 0, 0, 0, 0), Math.sqrt(3)); // a segment of no length
  assert.deepEqual(closestOnSegment(5, 0.25, 0, [0, 0, 0], [0, 1, 0]), [0, 0.25, 0]);
});

test('depth into a capsule is how far inside the skin the point is, and negative outside', () => {
  const cap = { a: [0, 0, 0], b: [0, 1, 0], r: 0.1 };
  near(capsuleDepth([0.04, 0.5, 0], cap), 0.06);
  near(capsuleDepth([0.1, 0.5, 0], cap), 0);
  near(capsuleDepth([0.25, 0.5, 0], cap), -0.15);
  near(capsuleDepth([0, 1.05, 0], cap), 0.05);                // the rounded end
  // A torso wider than deep, facing +z (yaw 0): 0.18 across, 0.10 along.
  const torso = { a: [0, 0, 0], b: [0, 1, 0], r: 0.1, rx: 0.18, rz: 0.1, ry: 0.14, yaw: 0 };
  near(capsuleDepth([0, 0.5, 0.08], torso), 0.02);            // 8 cm out in front: 2 cm inside the 10 cm depth
  near(capsuleDepth([0.12, 0.5, 0], torso), 0.06);            // 12 cm out to the side: 6 cm inside the 18 cm width
  assert.ok(capsuleDepth([0, 0.5, 0.15], torso) < 0, 'a glove 15 cm in front of the chest is outside it');
  const turned = { ...torso, yaw: Math.PI / 2 };              // facing +x: the 10 cm depth is now along x
  near(capsuleDepth([0.08, 0.5, 0], turned), 0.02);
});

test('the deepest of several points in several capsules', () => {
  const caps = [{ a: [0, 0, 0], b: [0, 1, 0], r: 0.1 }, { a: [1, 0, 0], b: [1, 1, 0], r: 0.1 }];
  const points = new Float32Array([0.5, 0.5, 0, 0.98, 0.5, 0, 0.09, 0.5, 0]);
  const best = deepest(points, 3, caps);
  assert.equal(best.i, 1);                                    // 2 cm from the second axis beats 9 cm from the first
  assert.equal(best.c, 1);
  near(best.depth, 0.08, 1e-6);
});

test('rotation angle, percentiles and region names', () => {
  const id = { x: 0, y: 0, z: 0, w: 1 }, quarter = { x: Math.sin(Math.PI / 4), y: 0, z: 0, w: Math.cos(Math.PI / 4) };
  near(quatAngle(id, quarter), Math.PI / 2, 1e-9);
  near(quatAngle(quarter, { x: -quarter.x, y: 0, z: 0, w: -quarter.w }), 0, 1e-9); // q and -q are the same rotation
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
  assert.equal(percentile([], 95), 0);
  assert.equal(regionOf('LeftForeArm'), 'forearmL');
  assert.equal(regionOf('RightHandIndex2'), 'handR');
  assert.equal(regionOf('LeftUpLeg'), 'thighL');
  assert.equal(regionOf('RightLeg'), 'shinR');
  assert.equal(regionOf('Spine1'), 'torso');
  assert.equal(regionOf('Head'), 'head');
});

const row = (extra = {}) => ({ s: 'strike:jab@0.9/still', g: 'strike', t: 0, who: 0, st: 'striking', clip: 'jab', mv: 'jab', x: { cm: 0, at: '' }, b: { cm: 0, at: '' }, self: { cm: 0, at: '' }, fn: { cm: 0, at: '' }, pop: { deg: 5, bone: 'Hips', cause: 'continuous' }, hip: 0.5, sl: 0, ...extra });

test('the report counts frames over each limit and names the worst one', () => {
  const rows = [row(), row({ t: 1, x: { cm: 3.2, at: 'handL>head' } }), row({ t: 2, x: { cm: 1.1, at: 'handL>chest' } })];
  const x = METRICS.find(m => m.key === 'x');
  const s = stat(rows, x);
  assert.equal(s.n, 3); assert.equal(s.max, 3.2); assert.equal(s.over, 1); assert.equal(s.worst.t, 1);
  assert.match(summary(rows), /limb into the other fighter/);
  assert.match(compare(rows, rows), /pose pop/);
});

// (a cross: a jab on a fighter standing still is only a flinch, with no reaction clip, since feel.flinch)
test('a run against the real fight repeats exactly and measures a cross landing on a still opponent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clip-harness-'));
  try {
    const run = out => new Promise((resolve, reject) => execFile(process.execPath, [HARNESS, '--only', 'strike:cross@0.9/still', '--out', join(dir, out)], { maxBuffer: 1 << 24 }, err => (err ? reject(err) : resolve())));
    await run('a.jsonl'); await run('b.jsonl');
    const a = readFileSync(join(dir, 'a.jsonl'), 'utf8'), b = readFileSync(join(dir, 'b.jsonl'), 'utf8');
    assert.equal(a, b, 'the same run twice gives the same rows');
    const lines = a.trim().split('\n').map(l => JSON.parse(l)), rows = lines.filter(l => !l.meta);
    assert.ok(lines[0].meta.calibration.length === 2, 'both fighters were fitted to their skin');
    assert.ok(rows.length > 150 && rows.every(r => Number.isFinite(r.x.cm) && Number.isFinite(r.fn.cm)), 'every frame has finite measurements');
    assert.ok(rows.some(r => r.st === 'striking') && rows.some(r => r.st === 'hit'), 'the cross and the reaction both showed up');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
