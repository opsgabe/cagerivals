// Shows the four chair kinds side by side, rows of ringside and floor chairs
// at the real spacing, and stadium seats on a few steps of concrete, drawn the
// same way seats.js draws them (instanced, with a colour per seat).
//
//   &tint=light    draws the stadium seats pale so their shape is easy to read

import { ARENA } from '../../../src/arena/arena-config.js';
import { buildChairMesh, createChairs } from '../../../src/arena/chairs.js';

export function build({ THREE, materials }) {
  const group = new THREE.Group();
  const chairs = createChairs(materials);
  const light = new URLSearchParams(window.location.search).get('tint') === 'light';
  const [lower, upper] = ARENA.tiers;

  // Report what each kind costs and how much room it takes.
  for (const [kind, chair] of Object.entries(chairs)) {
    const { min, max } = chair.geometry.boundingBox;
    const size = [max.x - min.x, max.y - min.y, max.z - min.z].map((v) => v.toFixed(3)).join(' x ');
    const triangles = chair.geometry.index.count / 3;
    console.info(`[preview] ${kind}: ${triangles} triangles, ${size} m, z ${min.z.toFixed(3)} to ${max.z.toFixed(3)}`);
  }

  // Draws one kind at a list of [x, y, z, yaw] spots.
  const place = (kind, spots, colour) => {
    const chair = chairs[kind];
    const mesh = new THREE.InstancedMesh(chair.geometry, chair.material, spots.length);
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const tone = new THREE.Color();
    spots.forEach(([x, y, z, yaw = 0], i) => {
      matrix.compose(new THREE.Vector3(x, y, z), turn.setFromAxisAngle(up, yaw), one);
      mesh.setMatrixAt(i, matrix);
      const noise = Math.sin(i * 12.9898) * 43758.5453;
      const jitter = 0.9 + 0.2 * (noise - Math.floor(noise));
      mesh.setColorAt(i, tone.set(chair.tint ? colour : 0xffffff).multiplyScalar(chair.tint ? jitter : 1));
    });
    group.add(mesh);
  };

  // Steps of concrete with seats on them, as in the bowl: the seat origin sits
  // 55 % of the way back on its tread.
  const steps = (kind, tier, x0, z0, rows, seats) => {
    const spots = [];
    for (let row = 0; row < rows; row++) {
      const depth = tier.rowDepth;
      const tread = new THREE.Mesh(
        new THREE.BoxGeometry(seats * 0.5 + 0.4, (row + 1) * tier.rowRise, depth),
        materials.slab,
      );
      tread.position.set(x0, ((row + 1) * tier.rowRise) / 2, z0 - row * depth);
      group.add(tread);
      for (let s = 0; s < seats; s++) {
        spots.push([x0 + (s - (seats - 1) / 2) * 0.5, (row + 1) * tier.rowRise, z0 - row * depth - depth * 0.05]);
      }
    }
    place(kind, spots, light ? 0x9aa2b4 : tier.seatColor);
  };

  // The four kinds, 0.9 m apart.
  place('ringside', [[-1.35, 0, 0]]);
  place('floor', [[-0.45, 0, 0]]);
  place('stadium', [[0.45, 0, 0]], light ? 0x9aa2b4 : lower.seatColor);
  place('stadiumFar', [[1.35, 0, 0]], light ? 0x9aa2b4 : upper.seatColor);

  // Five ringside chairs in a row, a second row 0.9 m behind, then two rows
  // of the cut-down chair, as the floor blocks are laid out.
  const row = (z) => [-1, -0.5, 0, 0.5, 1].map((x) => [x - 4.6, 0, z]);
  place('ringside', [...row(0.9), ...row(0)]);
  place('floor', [...row(-0.9), ...row(-1.8)]);

  // A chair as desks use it: one plain mesh, turned a little.
  const prop = buildChairMesh('ringside', materials);
  prop.position.set(-2.5, 0, 0.3);
  prop.rotation.y = 0.7;
  group.add(prop);

  steps('stadium', lower, 4.2, 0.6, 3, 5);
  steps('stadiumFar', upper, 7.4, 0.6, 3, 5);

  return { object: group, camera: { position: [-0.6, 1.5, 4.2], target: [0, 0.45, 0] } };
}
