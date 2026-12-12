// Takedown, ground hold, stand-up, knockdown and knockout at the cage fence: no bone of either fighter goes more than a few cm
// past the fence line (the hips and feet stay inside), at all 8 flats and all 8 posts. The fight runs headless
// (tools/strike-harness/fence-probe.mjs): the victim backed against the fence, the whole ground hold mashed for 5 s so ground and
// pound lands, then the referee's stand-up and the get-up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { open, runTakedownAt, runFallAt, SPOTS } from '../strike-harness/fence-probe.mjs';

let ctx;
before(async () => { ctx = await open(); });
after(() => { ctx.runner.dispose(); });

const LEAN = 0.06;   // m: the head and hands may lean this far over the fence line (the fight allows 0.05; a frame of root slide adds a hair)
const INSIDE = 1e-9; // m: hips and feet stay inside the line (a foot the fence clamps onto the line rounds up to 1e-15 m past it)
const FLAT = SPOTS.find(s => s.kind === 'flat'), POST = SPOTS.find(s => s.kind === 'post');

const label = (r, extra = '') => `${r.angle}${extra}: worst ${r.worst.bone} ${r.worst.depth.toFixed(3)} m past the fence (${r.worst.who}, ${r.worst.phase} at ${r.worst.t.toFixed(2)} s)`;
function check(r, what) {
  const d = g => r.groups[g]?.depth ?? -Infinity;
  assert.ok(d('hips') <= INSIDE, `${what} ${label(r)}: hips ${d('hips').toFixed(3)}`);
  assert.ok(d('feet') <= INSIDE, `${what} ${label(r)}: feet ${d('feet').toFixed(3)}`);
  for (const g of ['head', 'hands', 'trunk']) assert.ok(d(g) <= LEAN, `${what} ${label(r)}: ${g} ${r.groups[g].bone} ${d(g).toFixed(3)}`);
}

test('a takedown, the 5 s ground hold with ground and pound and the stand-up stay inside the cage: every flat and every post', () => {
  for (const spot of SPOTS) {
    const r = runTakedownAt(ctx, { angle: spot.angle, fps: 30 });
    assert.ok(r.started && r.hold >= 5, `${spot.angle}: the takedown reaches a hold of at least 5 s (${r.hold})`);
    assert.ok(r.damage > 0, `${spot.angle}: ground and pound landed (${r.damage} damage)`);
    assert.ok(r.phases.shot && r.phases.hold && r.phases.up, `${spot.angle}: the shot, the hold and the stand-up were all measured`);
    check(r, `takedown at a ${spot.kind}`);
  }
});

test('the same at 60 fps, from the side along the fence, with the attacker at the fence, and a stuffed shot', () => {
  for (const spot of [FLAT, POST]) {
    for (const opts of [{}, { side: 0.8 }, { side: -0.8 }, { pinned: 'att' }, { finish: false }]) {
      const r = runTakedownAt(ctx, { angle: spot.angle, ...opts });
      assert.ok(r.started, `${spot.angle} ${JSON.stringify(opts)}: the takedown starts`);
      check(r, `takedown ${JSON.stringify(opts)} at a ${spot.kind}`);
    }
  }
});

test('a knockdown with its get-up and a knockout stay inside the cage: every flat and every post', () => {
  for (const spot of SPOTS) {
    for (const kind of ['down', 'ko']) {
      const r = runFallAt(ctx, { angle: spot.angle, kind, seconds: kind === 'down' ? 6 : 4, fps: 30 });
      check(r, `${kind} at a ${spot.kind}`);
    }
  }
});
