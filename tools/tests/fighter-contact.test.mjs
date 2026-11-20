// Fighter contact (separateBodies in src/gameplay/fight.js) on the real fight, through the strike harness's lab: the
// head, neck and torso hurtboxes of the two fighters stay out of each other at clinch range, and the push never
// carries a fighter past the cage limit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installNodeEnv } from '../strike-harness/node-env.mjs';
import { createRunner } from '../strike-harness/runner.mjs';

installNodeEnv();
const THREE = await import('three');
const hb = await import('../../src/gameplay/hitboxes.js');
const bodyShape = await import('../../src/characters/body-shape.js');
const { cageDepth } = await import('../../src/arena/cage-bounds.js');

let runner, lab, you, cpu;
before(async () => {
  runner = await createRunner({ fps: 60 });
  ({ lab, you, cpu } = runner);
});
after(() => runner?.dispose());

const BODY = hb.HURTBOXES.filter(b => b.zone === 'head' || b.zone === 'body');
// Without the push the head and torso boxes sank 16 to 19 cm into each other at the closest gap (a hook against the live
// AI); with it the worst case left is a head resting on a shoulder (the contact normal is vertical, so a sideways push
// barely opens it), about 4 cm. MAX_OVERLAP sits between the two.
const MAX_OVERLAP = 0.05;
const v = () => new THREE.Vector3();
const [a1, a2, b1, b2, c1, c2] = [v(), v(), v(), v(), v(), v()];
const radius = (f, box) => hb.hurtboxRadius(f, box, false) * (box.zone === 'head' ? 1 : 1 + Math.max(0, bodyShape.boneGain('Spine2', 0.5, f.cfg.shape, 1)));

// How far the deepest pair of head or torso boxes overlaps, as separateBodies sees them (the chest grown by the sliders).
function bodyOverlap() {
  let worst = -Infinity;
  for (const f of [you, cpu]) f.bones.Hips.updateWorldMatrix(true, true);
  for (const x of BODY) for (const y of BODY) {
    hb.hurtboxEnds(you, x, a1, a2); hb.hurtboxEnds(cpu, y, b1, b2);
    const { dist } = hb.closestSegments(a1, a2, b1, b2, c1, c2);
    worst = Math.max(worst, radius(you, x) + radius(cpu, y) - dist);
  }
  return worst;
}
// The same fighters with the sliders at their widest chest and build: thick torsos at the closest gap the roots keep.
const THICK = { build: 10, chest: 10, shoulders: 10, waist: 10, neck: 10 };
function withShape(shape, fn) {
  const was = [you.cfg.shape, cpu.cfg.shape];
  you.cfg.shape = cpu.cfg.shape = shape; you.sliderGrow = cpu.sliderGrow = undefined;
  try { return fn(); } finally { [you.cfg.shape, cpu.cfg.shape] = was; you.sliderGrow = cpu.sliderGrow = undefined; }
}
const CLINCH = ['jab', 'cross', 'hook', 'rearHook', 'uppercut', 'overhand', 'knee', 'leadElbow', 'rearElbow', 'bodyKick', 'headKick'];

test('the sliders thicken the chest the push allows for (or the thick runs below say nothing)', () => {
  assert.ok(bodyShape.boneGain('Spine2', 0.5, THICK, 1) > 0.05);
  assert.equal(bodyShape.boneGain('Spine2', 0.5, null, 1), 0);
});

test('at clinch range two fighters do not sink into each other: head and torso overlap stays small through every strike, stock and thick, against the live AI', () => {
  for (const shape of [null, THICK]) withShape(shape, () => {
    for (const name of ['idle', ...CLINCH]) for (const range of [0.6, 0.75]) {
      lab.prepare({ seed: 3, range, practice: null });
      if (name !== 'idle') lab.chord(name);
      let worst = -Infinity;
      for (let i = 0; i < 70; i++) { lab.step(); worst = Math.max(worst, bodyOverlap()); }
      assert.ok(worst <= MAX_OVERLAP, `${name} at ${range} m (${shape ? 'thick' : 'stock'}): overlap ${worst.toFixed(3)} m`);
    }
  });
});

test('a fighter held at the cage limit is not pushed out of it: the other fighter gives way', () => {
  // The CPU is held still: this is about the cage, and a live CPU's own choices (a counter, a body-hit reaction, during which
  // separation is off by design) change what overlaps for a few frames.
  lab.prepare({ seed: 3, range: 0.6, practice: 'still' });
  // you stand on the cage limit along +x, the opponent between you and the centre, both facing in
  const limit = 6.0;
  you.root.position.set(limit, you.root.position.y, 0); you.root.rotation.y = -Math.PI / 2;
  cpu.root.position.set(limit - 0.6, cpu.root.position.y, 0); cpu.root.rotation.y = Math.PI / 2;
  // the root limit is a flat of the octagon (cage-bounds.js), so how far out a fighter is = how far along the flat it stands on
  const r = f => cageDepth(f.root.position.x, f.root.position.z);
  let worst = 0, over = -Infinity;
  for (const name of ['hook', 'overhand', 'leadElbow', 'rearHook']) {
    lab.chord(name);
    for (let i = 0; i < 40; i++) { lab.step(); worst = Math.max(worst, r(you)); over = Math.max(over, bodyOverlap()); }
  }
  assert.ok(worst <= limit + 1e-6, `held fighter reached r = ${worst.toFixed(4)}`);
  assert.ok(over <= MAX_OVERLAP, `and still apart: ${over.toFixed(3)} m`);
});
