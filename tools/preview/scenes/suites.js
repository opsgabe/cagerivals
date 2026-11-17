// The suite ring at its real place and height, built and merged the way the
// arena does it, with plain stand-ins for what meets it: the walkway in
// front, the last rows of the lower bowl, and the upper deck's underside and
// fascia above.
//
// Extra URL options:
//   &glow=house | fight   emissive level to show (default fight)
//   &context=off          hides the stand-ins
//
// Useful views (the -Z side and the -X/-Z corner face the studio light):
//   straight run from 30 m   cam=0,10.6,-6.8&target=0,10.4,-36.8
//   corner from 30 m         cam=-22.8,10.6,-8.8&target=-42.4,10.4,-28.4
//   one bay from 6 m         cam=2.2,10.3,-30.8&target=2.2,10.3,-36.8
//   raking along the ring    cam=20,10.4,-34&target=-10,10.3,-37

import { buildSuites } from '../../../src/arena/suites.js';
import { mergeStatic } from '../../../src/arena/merge-static.js';
import { QuadBuilder } from '../../../src/arena/quad-builder.js';
import { rowOffset, rowY, suiteFrame } from '../../../src/arena/bowl-path.js';

export function build({ THREE, config, materials, path }) {
  const params = new URLSearchParams(window.location.search);
  const root = new THREE.Group();
  const suites = buildSuites(path, config, materials);
  mergeStatic(suites.group);
  root.add(suites.group);

  const level = params.get('glow') === 'house' ? 'house' : 'fight';
  for (const material of Object.values(suites.glow ?? {})) {
    material.emissiveIntensity = material.userData.intensity[level];
  }

  // Numbers to hold against the brief.
  let calls = 0;
  let triangles = 0;
  suites.group.traverse((o) => {
    if (!o.isMesh) return;
    calls += 1;
    const count = (o.geometry.index ? o.geometry.index.count : o.geometry.getAttribute('position').count) / 3;
    const total = count * (o.isInstancedMesh ? o.count : 1);
    triangles += total;
    console.info(`[preview] ${o.name || o.material.type}: ${total} triangles${o.isInstancedMesh ? `, ${o.count} instances` : ''}`);
  });
  console.info(`[preview] suites: bays=${suites.bays} drawCalls=${calls} triangles=${triangles}`);

  if (params.get('context') !== 'off') {
    const frame = suiteFrame(config);
    const [lower, upper] = config.tiers;
    const steps = new QuadBuilder();
    const dark = new QuadBuilder();
    const ribbon = new QuadBuilder();
    for (let row = lower.rows - 4; row < lower.rows; row++) {
      const d = rowOffset(lower, row);
      const y = rowY(lower, row);
      steps.strip(path, d, y - lower.rowRise, d, y, { shade: 0.6 });
      steps.strip(path, d, y, d + lower.rowDepth, y);
    }
    const lowerEnd = rowOffset(lower, lower.rows);
    steps.strip(path, lowerEnd, frame.floorY - lower.rowRise, lowerEnd, frame.floorY, { shade: 0.4 });
    steps.strip(path, lowerEnd, frame.floorY, frame.front, frame.floorY, { shade: 0.55 });
    const fasciaTop = upper.startY - upper.rowRise;
    dark.strip(path, upper.startOffset, frame.topY, frame.front, frame.topY);
    ribbon.strip(path, upper.startOffset, frame.topY, upper.startOffset, fasciaTop, { fitV: true, uScale: 16 });
    materials.ribbon.emissiveIntensity = level === 'house' ? 1.2 : 2;
    root.add(steps.mesh(materials.concrete), dark.mesh(materials.darkWall), ribbon.mesh(materials.ribbon));
  }

  return { object: root, camera: { position: [0, 10.6, -6.8], target: [0, 10.4, -36.8] } };
}
