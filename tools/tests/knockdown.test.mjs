// Knockdown and knockout: no bone of a downed fighter goes through the cage (all 8 flats, the posts, a hard fling at
// the fence), and the fall is the same at 30, 60 and 144 fps. The fight runs headless (tools/strike-harness/knockdown-probe.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CAGE_INRADIUS, CAGE_POST_RADIUS, cageDepth, keepInCage } from '../../src/arena/cage-bounds.js';
import { open, runFall } from '../strike-harness/knockdown-probe.mjs';

let ctx;
before(async () => { ctx = await open(); });
after(() => { ctx.runner.dispose(); });

const FEW_CM = 0.03; // a bone may not pass the fence line by more than this (the fall keeps its bones inside it by their own thickness)
const FLATS = [0, 45, 90, 135, 180, 225, 270, 315], POSTS = [22.5, 112.5, 202.5, 292.5];

test('keepInCage keeps a point off the flats and off the padded posts', () => {
  const F = CAGE_INRADIUS, corner = F / Math.cos(Math.PI / 8);
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 8 + (k * Math.PI) / 4, post = { x: Math.cos(a) * corner, z: Math.sin(a) * corner };
    for (const reach of [0.02, 0.3, 1]) { // a point at the post, 0.3 m and 1 m outside it along the post's line
      const p = { x: post.x + Math.cos(a) * reach, z: post.z + Math.sin(a) * reach };
      keepInCage(p, F, 0.05);
      assert.ok(cageDepth(p.x, p.z) <= F - 0.05 + 1e-9, `post ${k}: past the flats`);
      for (let j = 0; j < 8; j++) {
        const b = Math.PI / 8 + (j * Math.PI) / 4;
        assert.ok(Math.hypot(p.x - Math.cos(b) * corner, p.z - Math.sin(b) * corner) >= CAGE_POST_RADIUS + 0.05 - 1e-6, `post ${k}: inside post ${j}'s pad`);
      }
    }
  }
  const inside = { x: 1, z: 2 };
  keepInCage(inside, F, 0.05);
  assert.deepEqual(inside, { x: 1, z: 2 }, 'nothing moves when there is room');
});

const worstOf = (cases, opts = {}) => cases.map(c => ({ ...c, ...runFall(ctx, { fps: 60, seconds: 3, ...opts, ...c }) }));
const report = rows => rows.map(r => `${r.kind} at ${r.angle}${r.fling ? ` fling ${r.fling}` : ''}: ${r.worst.bone} ${r.worst.depth} m past the fence at ${r.worst.t}s`).join('\n');

test('a knockout never takes a bone past the fence: every flat, a hard fling at it', () => {
  const rows = worstOf(FLATS.map(angle => ({ angle, kind: 'ko', fling: 6 })));
  const bad = rows.filter(r => r.worst.depth > FEW_CM);
  assert.equal(bad.length, 0, report(bad));
  assert.ok(rows.every(r => r.ragdoll), 'the body went to the ragdoll');
});

test('a knockout never takes a bone past the fence: a body shot folding at a flat, and every post', () => {
  const rows = worstOf([
    { angle: 0, kind: 'koBody' }, { angle: 135, kind: 'koBody' },
    ...POSTS.flatMap(angle => [{ angle, kind: 'ko' }, { angle, kind: 'ko', fling: 6 }, { angle, kind: 'koBody' }]),
    { angle: 22.5, kind: 'ko', side: 0.8 }, { angle: 0, kind: 'ko', side: -0.8 }, // hit from the side
  ]);
  const bad = rows.filter(r => r.worst.depth > FEW_CM);
  assert.equal(bad.length, 0, report(bad));
});

test('a knockdown (the exhausted fall) never takes a bone past the fence: every flat and post', () => {
  const rows = worstOf([...FLATS, ...POSTS].map(angle => ({ angle, kind: 'down' })), { seconds: 3.5 });
  const bad = rows.filter(r => r.worst.depth > FEW_CM);
  assert.equal(bad.length, 0, report(bad));
});

test('the winner gives way to the falling body instead of standing in it', () => {
  for (const c of [{ kind: 'ko', angle: 0 }, { kind: 'koBody', angle: 0 }, { kind: 'koBody', angle: 135 }, { kind: 'ko', angle: 22.5, side: 0.5 }]) {
    const r = runFall(ctx, { fps: 60, seconds: 3.2, ...c });
    assert.ok(r.clear >= -0.03, `${c.kind} at ${c.angle}: the winner's body is ${(-r.clear).toFixed(2)} m inside the fallen one`);
  }
});

// The same knockout at 30, 60 and 144 fps: where the hips and head lie after the fall, and the time of the first
// landing, must agree. The ragdoll runs in fixed steps, so only the frame the clip hands over on differs.
const SAME = 0.5; // m: lying positions agree to this (a body is 1.8 m long; before this the spread was up to 2 m)
test('a knockout lands the same way at 30, 60 and 144 fps', () => {
  const cases = [{ kind: 'ko', angle: 0, edge: 0 }, { kind: 'ko', angle: 0, edge: 4.1 }, { kind: 'koBody', angle: 0, edge: 0 }, { kind: 'koBody', angle: 45, edge: 4.1 }, { kind: 'ko', angle: 22.5, edge: 4.1 }];
  for (const c of cases) {
    const ends = [30, 60, 144].map(fps => {
      const r = runFall(ctx, { ...c, fps, seconds: 3.4 }), last = r.frames[r.frames.length - 1];
      const at1 = r.frames[Math.round(1 * fps) - 1];
      return { fps, hips: last.pos.Hips, head: last.pos.Head, hips1: at1.pos.Hips, ragdoll: r.ragdoll };
    });
    const spread = key => Math.max(...ends.flatMap(a => ends.map(b => Math.hypot(a[key][0] - b[key][0], a[key][2] - b[key][2]))));
    const label = `${c.kind} at ${c.angle}, ${c.edge} m out`;
    assert.ok(ends.every(e => e.ragdoll), label);
    assert.ok(spread('hips') <= SAME, `${label}: hips lie ${spread('hips').toFixed(2)} m apart across frame rates`);
    assert.ok(spread('head') <= SAME, `${label}: head lies ${spread('head').toFixed(2)} m apart across frame rates`);
    assert.ok(spread('hips1') <= 0.3, `${label}: the hips are ${spread('hips1').toFixed(2)} m apart across frame rates at 1 s`);
    for (const e of ends) assert.ok(Math.abs(e.hips[1] - ends[0].hips[1]) < 0.05, `${label}: lying height differs`);
  }
});
