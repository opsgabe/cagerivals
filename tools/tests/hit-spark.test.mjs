// The hit spark (src/gameplay/fight.js): a burst is drawn once under the floor on the first update, so the renderer
// compiles its shaders and uploads the flash texture before the first real hit, and the flash material goes back to
// a pool after each burst instead of being disposed (disposing it would drop the compiled shader with it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const THREE = await import('three');
const { createFight } = await import('../../src/gameplay/fight.js');

test('the spark is warmed on the first update, kept between bursts, and released with the fight', async () => {
  const warn = console.warn;
  console.warn = (...a) => { if (!String(a[0]).startsWith('THREE.FBXLoader')) warn(...a); };
  const scene = new THREE.Scene();
  const fight = createFight({ scene });
  for (let i = 0; i < 1200 && window.cageRivals?.fighters().length !== 2; i++) await new Promise(r => setTimeout(r, 25));
  console.warn = warn;
  const hooks = window.cageRivals, [you, cpu] = hooks.fighters();
  const sprites = () => { const out = []; scene.traverse(o => { if (o.isSprite) out.push(o); }); return out; };
  const bursts = () => { const out = []; scene.traverse(o => { if (o.isMesh && o.material?.vertexColors) out.push(o); }); return out; };
  assert.equal(sprites().length, 0, 'no burst before the fight starts');

  fight.update(1 / 60);
  assert.equal(sprites().length, 1, 'the first update leaves one burst for the renderer to compile');
  assert.equal(bursts().length, 1);
  const [flash] = sprites(), [streaks] = bursts();
  assert.ok(flash.frustumCulled === false && streaks.frustumCulled === false, 'drawn even when out of view');
  assert.ok(flash.position.y < -1, 'and out of sight, under the floor');
  const material = flash.material;
  let disposed = 0;
  material.addEventListener('dispose', () => disposed++);

  for (let i = 0; i < 20; i++) fight.update(1 / 60); // past the burst's life
  assert.equal(sprites().length, 0, 'the warm burst is gone');
  assert.equal(disposed, 0, 'its flash material is kept, so the compiled shader stays');

  // a real hit reuses that material
  hooks.setPractice('still');
  you.root.position.set(0, you.root.position.y, 0); cpu.root.position.set(0, cpu.root.position.y, 0.8);
  you.root.rotation.y = 0; cpu.root.rotation.y = Math.PI;
  for (let i = 0; i < 60; i++) fight.update(1 / 60);
  hooks.startMove(you, 'cross');
  let seen = null;
  for (let i = 0; i < 90 && !seen; i++) { fight.update(1 / 60); seen = sprites()[0] ?? null; }
  assert.ok(seen, 'a landed cross shows a burst');
  assert.ok(seen.position.y > 0.5, 'at the fighters, not under the floor');
  assert.equal(seen.material, material, 'drawn with the flash material the warm-up compiled');
  for (let i = 0; i < 20; i++) fight.update(1 / 60);
  assert.equal(disposed, 0, 'and still kept after it');

  fight.dispose();
  assert.equal(disposed, 1, 'released with the fight');
});
