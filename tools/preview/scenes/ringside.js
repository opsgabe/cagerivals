// The ringside working area on the floor, built and merged the way the arena
// does it, round the cage so sight lines can be judged.
//
// Extra URL options:
//   &glow=house | fight     emissive level to show (default fight)
//   &people=on              stand-in figures at every station, drawn from the
//                           numbers in body-contract.js
//   &cage=block             a plain stand-in for the cage (an eight-sided block
//                           with a fence-height ring) instead of the real one
//   &guides=off             hides the cage, barricade and aisle

import { BODY } from '../../../src/arena/body-contract.js';
import { CHAIR } from '../../../src/arena/chairs.js';
import { barrierRing, sidePoint, walkoutAisle } from '../../../src/arena/floor-layout.js';
import { mergeStatic } from '../../../src/arena/merge-static.js';
import { buildOctagon } from '../../../src/arena/octagon.js';
import { buildRingside } from '../../../src/arena/ringside.js';

export function build({ THREE, config, materials }) {
  const params = new URLSearchParams(window.location.search);
  const root = new THREE.Group();
  const ringside = buildRingside(config, materials);
  mergeStatic(ringside.group);
  root.add(ringside.group);

  const level = params.get('glow') === 'house' ? 'house' : 'fight';
  for (const material of Object.values(ringside.glow ?? {})) {
    material.emissiveIntensity = material.userData.intensity[level];
  }
  materials.monitor.emissiveIntensity = level === 'house' ? 0.6 : 1.2;

  let triangles = 0;
  ringside.group.traverse((o) => {
    if (!o.isMesh) return;
    const count = (o.geometry.index ? o.geometry.index.count : o.geometry.getAttribute('position').count) / 3;
    triangles += count * (o.isInstancedMesh ? o.count : 1);
  });
  const meshes = ringside.group.children.filter((o) => o.isMesh);
  const calls = meshes.reduce((n, o) => n + (Array.isArray(o.material) ? o.material.length : 1), 0);
  const count = `${calls} draw calls, ${triangles} triangles, ${ringside.stations.length} stations`;
  console.info(`[preview] ringside alone: ${count}`);

  const solid = (colour, extra = {}) => new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9, ...extra });

  const guides = params.get('guides') !== 'off';
  if (guides && params.get('cage') !== 'block') {
    const octagon = buildOctagon(config, materials);
    mergeStatic(octagon.group);
    for (const material of Object.values(octagon.glow ?? {})) {
      material.emissiveIntensity = material.userData.intensity[level];
    }
    root.add(octagon.group);
  } else if (guides) {
    const cage = config.cage;
    const top = cage.platformHeight;
    const outer = config.ringside.aisleInner;
    const fence = cage.acrossFlats / 2;
    const cos = Math.cos(Math.PI / 8);
    // Platform block and fence ring, with flats facing k * 45 degrees.
    const block = new THREE.Mesh(new THREE.CylinderGeometry(outer / cos, outer / cos, top, 8), solid(0x24262c));
    block.position.y = top / 2;
    block.rotation.y = Math.PI / 8;
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(fence / cos, fence / cos, cage.fenceHeight, 8, 1, true),
      solid(0x8a8d96, { transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }),
    );
    mesh.position.y = top + cage.fenceHeight / 2;
    mesh.rotation.y = Math.PI / 8;
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(fence / cos + 0.085, fence / cos + 0.085, 0.22, 8, 1, true),
      solid(0x0d0e11, { side: THREE.DoubleSide }));
    rail.position.y = top + cage.fenceHeight - 0.09;
    rail.rotation.y = Math.PI / 8;
    root.add(block, mesh, rail);
    // Gate steps.
    for (const flat of cage.gateFlats) {
      const at = sidePoint(flat * 45, outer + cage.stepRun / 2);
      const steps = new THREE.Mesh(new THREE.BoxGeometry(1.58, top * 0.6, cage.stepRun), solid(0x2c2e35));
      steps.position.set(at.x, top * 0.3, at.z);
      steps.rotation.y = at.yaw;
      root.add(steps);
    }
  }
  if (guides) {
    // Barricade ring and the walkout aisle.
    const aisle = walkoutAisle(config);
    const points = barrierRing(config);
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(length, config.ringside.barrierHeight, 0.1), solid(0x15171c));
      bar.position.set((a.x + b.x) / 2, config.ringside.barrierHeight / 2, (a.z + b.z) / 2);
      bar.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
      root.add(bar);
    });
    const runner = new THREE.Mesh(new THREE.PlaneGeometry(aisle.halfWidth * 2, aisle.length), solid(0x30333f));
    runner.rotation.set(-Math.PI / 2, 0, aisle.yaw);
    runner.position.set((aisle.start.x + aisle.end.x) / 2, 0.01, (aisle.start.z + aisle.end.z) / 2);
    root.add(runner);
  }

  if (params.get('people') === 'on') {
    const skin = solid(0xb98a6a);
    const shirt = solid(0x3a4660);
    const head = new THREE.SphereGeometry(BODY.headRadius, 16, 12);
    const hand = new THREE.SphereGeometry(0.045, 10, 8);
    for (const s of ringside.stations) {
      const person = new THREE.Group();
      person.position.set(s.x, s.y, s.z);
      person.rotation.y = s.yaw;
      const add = (geometry, material, x, y, z) => {
        const part = new THREE.Mesh(geometry, material);
        part.position.set(x, y, z);
        person.add(part);
      };
      if (s.pose === 'seated') {
        const seat = s.seatHeight ?? CHAIR.ringside.seatHeight;
        const b = BODY.seated;
        add(head, skin, 0, seat + b.headAboveSeat, b.headForward);
        const torso = new THREE.BoxGeometry(b.shoulderHalfWidth * 2, b.shoulderAboveSeat, 0.2);
        add(torso, shirt, 0, seat + b.shoulderAboveSeat / 2, 0);
        add(new THREE.BoxGeometry(0.34, 0.14, b.kneeForward), shirt, 0, seat + 0.07, b.kneeForward / 2);
        add(new THREE.BoxGeometry(0.3, seat, 0.12), shirt, 0, seat / 2, b.kneeForward);
        if (s.deskId) {
          for (const side of [-1, 1]) add(hand, skin, side * b.deskHandHalfSpread, b.deskHandHeight, b.deskHandForward);
        }
      } else {
        const b = BODY.standing;
        add(head, skin, 0, b.headHeight, 0);
        add(new THREE.BoxGeometry(b.shoulderHalfWidth * 2, b.shoulderHeight, 0.2), shirt, 0, b.shoulderHeight / 2, 0);
        if (s.equipment === 'camera') {
          for (const side of [-1, 1]) add(hand, skin, side * b.gripHalfSpread, b.gripHeight, b.gripForward);
        }
      }
      root.add(person);
    }
  }

  return { object: root, camera: { position: [0, 26, 0.01], target: [0, 0, 0] } };
}
