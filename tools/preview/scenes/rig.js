// The overhead rig alone at its real height, built and merged the way the
// arena does it, over a plain stand-in for the cage.
//
// Extra URL options:
//   &glow=house | fight   emissive level to show (default fight)
//   &beam=off             hides the light shafts (default on)
//   &roof=on              adds a dark roof plane, to judge the work lights

import { buildOverheadRig } from '../../../src/arena/overhead-rig.js';
import { mergeStatic } from '../../../src/arena/merge-static.js';

const LEVELS = { house: { screen: 1.1, lens: 1.5 }, fight: { screen: 1.6, lens: 6 } };

export function build({ THREE, config, materials }) {
  const params = new URLSearchParams(window.location.search);
  const root = new THREE.Group();
  const rig = buildOverheadRig(config, materials);
  mergeStatic(rig.group);
  root.add(rig.group);

  const level = params.get('glow') === 'house' ? 'house' : 'fight';
  for (const material of Object.values(rig.glow ?? {})) {
    material.emissiveIntensity = material.userData.intensity[level];
  }
  materials.screen.emissiveIntensity = LEVELS[level].screen;
  materials.lens.emissiveIntensity = LEVELS[level].lens;
  rig.beam.visible = params.get('beam') !== 'off';

  // Numbers to hold against the brief: draw calls, triangles, the lowest
  // solid point, and how far the truss and its fixtures reach from the centre.
  let calls = 0;
  let triangles = 0;
  let lowest = Infinity;
  let reach = 0;
  const box = new THREE.Box3();
  rig.group.traverse((o) => {
    if (!o.isMesh) return;
    calls += 1;
    const count = (o.geometry.index ? o.geometry.index.count : o.geometry.getAttribute('position').count) / 3;
    triangles += count * (o.isInstancedMesh ? o.count : 1);
    if (o.name === 'light-shafts') return;
    box.setFromObject(o);
    lowest = Math.min(lowest, box.min.y);
    if (!/truss|led|fixture/.test(o.name)) return;
    if (o.isInstancedMesh) {
      // The far corner of the box: an upper bound.
      reach = Math.max(reach, Math.hypot(Math.max(-box.min.x, box.max.x), Math.max(-box.min.z, box.max.z)));
    } else {
      const p = o.geometry.getAttribute('position');
      for (let i = 0; i < p.count; i++) reach = Math.max(reach, Math.hypot(p.getX(i), p.getZ(i)));
    }
  });
  console.info(`[preview] rig alone: ${calls} draw calls, ${triangles} triangles, lowest point ${lowest.toFixed(2)} m, `
    + `truss reach ${reach.toFixed(2)} m`);

  // Cage stand-in: the platform, a fence-height ring and a pale mat.
  const cage = config.cage;
  const solid = (colour, extra = {}) => new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9, ...extra });
  const cos = Math.cos(Math.PI / 8);
  const outer = (cage.acrossFlats / 2 + cage.apron) / cos;
  const fence = cage.acrossFlats / 2 / cos;
  const block = new THREE.Mesh(new THREE.CylinderGeometry(outer, outer, cage.platformHeight, 8), solid(0x24262c));
  block.position.y = cage.platformHeight / 2;
  block.rotation.y = Math.PI / 8;
  const mat = new THREE.Mesh(new THREE.CylinderGeometry(fence, fence, 0.02, 8), solid(0xd8d5cc));
  mat.position.y = cage.platformHeight + 0.01;
  mat.rotation.y = Math.PI / 8;
  const ring = new THREE.Mesh(
    new THREE.CylinderGeometry(fence, fence, cage.fenceHeight, 8, 1, true),
    solid(0x2a2c31, { transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
  );
  ring.position.y = cage.platformHeight + cage.fenceHeight / 2;
  ring.rotation.y = Math.PI / 8;
  root.add(block, mat, ring);

  if (params.get('roof') === 'on') {
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(170, 140), materials.darkWall);
    roof.rotation.x = Math.PI / 2;
    roof.position.y = config.roofY;
    root.add(roof);
  }

  // The preview turns shadows on for every mesh. The rig hangs above the
  // light that casts them, so put its own flags back on the first frame.
  const flags = [];
  rig.group.traverse((o) => { if (o.isMesh) flags.push(o); });
  let restored = false;

  return {
    object: root,
    camera: { position: [0, 3.4, 13.5], target: [0, 6, 0] },
    update(seconds) {
      rig.update(seconds);
      if (restored) return;
      restored = true;
      for (const mesh of flags) {
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
      ring.castShadow = false;
    },
  };
}
