// The broadcast camera's lens on a page with no size. A stage that is 0 by 0 (a tab that is not showing, or a window that reports
// no size for a moment) makes the fight camera's aspect 0 / 0 = NaN. The lens is smoothed frame to frame (camFov = lerp(camFov,
// fit)), so one frame of NaN stayed in it for the rest of the fight: the projection never became finite
// again, even after the window got its size (resize() sets the aspect and the projection, but not the lens), and the 3D view
// stayed black until the page was reloaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const THREE = await import('three');
const { createFight } = await import('../../src/gameplay/fight.js');

const ARENA = { bounds: { shape: 'octagon', inradius: 4.37, floorY: 0 } };

for (const aspect of [NaN, 0, Infinity]) {
  test(`a fight that starts with a camera aspect of ${aspect} has a finite lens once the window has a size`, async () => {
    const camera = new THREE.PerspectiveCamera(50, aspect, 0.2, 400);
    const fight = createFight({ scene: new THREE.Scene(), camera, arena: ARENA });
    try {
      for (let i = 0; i < 400 && window.cageRivals?.fighters().length !== 2; i++) await new Promise((r) => setTimeout(r, 25));
      assert.equal(window.cageRivals.fighters().length, 2, 'the fighters loaded');
      fight.update(1 / 60); // the first frame, with no size
      camera.aspect = 16 / 9; // the window is shown: the page's resize()
      camera.updateProjectionMatrix();
      for (let i = 0; i < 120; i++) fight.update(1 / 60);
      assert.ok(Number.isFinite(camera.fov) && camera.fov >= 12 && camera.fov <= 75, `fov ${camera.fov}`);
      assert.ok(camera.projectionMatrix.elements.every(Number.isFinite), 'the projection is finite');
      assert.ok(camera.position.toArray().every(Number.isFinite), 'and the camera is somewhere');
    } finally {
      fight.dispose();
    }
  });
}
