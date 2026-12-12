// The walk-in (fight.js: startWalkIn, walkIn): the player walks down the aisle, outside the cage, and must stand on the
// aisle floor. The cage pass (pushFence) once bent every foot toward the fence from out there, so the legs stuck out
// level with the hips and the fighter looked to be flying down the aisle. Measured on the drawn skin, not only the bones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();

test('walking down the aisle, the drawn fighter stands on the floor with the feet under the hips', async () => {
  const THREE = await import('three');
  const { createFight } = await import('../../src/gameplay/fight-shell.js');
  const arena = { bounds: { shape: 'octagon', inradius: 4.37, floorY: 1.2, fenceTop: 3.2 } };
  const warn = console.warn;
  console.warn = (...a) => { if (!String(a[0]).startsWith('THREE.FBXLoader')) warn(...a); };
  const fight = await createFight({ scene: new THREE.Scene(), arena });
  console.warn = warn;
  try {
    fight.update(1 / 30); // the first update starts the walk-in
    const f = window.cageRivals.fighters()[0], m = f.body, v = new THREE.Vector3(), count = m.geometry.attributes.position.count;
    assert.ok(f.intro, 'the walk-in is playing');
    let samples = 0, worstLow = 0, worstFoot = 0;
    for (let n = 0; n < 30 * 25 && f.intro && f.intro.i < 3; n++) { // the aisle: the walk, the crowd moment, the walk to the steps
      fight.update(1 / 30);
      if (n % 6) continue;
      m.updateWorldMatrix(true, false);
      let low = Infinity;
      for (let i = 0; i < count; i += 40) low = Math.min(low, m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).y);
      worstLow = Math.max(worstLow, low - f.root.position.y);
      for (const foot of ['LeftFoot', 'RightFoot']) worstFoot = Math.max(worstFoot, f.bones[foot].getWorldPosition(v).y - f.root.position.y);
      samples++;
    }
    assert.ok(samples > 40, `measured ${samples} frames of the aisle`);
    assert.ok(worstLow < 0.1, `the lowest skin is ${worstLow.toFixed(2)} m above the aisle floor (was 0.8 m with the feet pulled to the fence)`);
    assert.ok(worstFoot < 0.4, `a foot rises to ${worstFoot.toFixed(2)} m (a stride lifts it about 0.3 m)`);
  } finally { fight.dispose(); }
});
