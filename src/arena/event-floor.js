// The arena floor: the slab and its covering, the barricade ring round the
// ringside area, and the diagonal walkout aisle from the fighter tunnel to
// the cage. Desks, cameras and people are added in ringside.js and people.js.

import * as THREE from 'three';
import { rowOffset, walkoutMouth } from './bowl-path.js';
import { barrierRing, cameraPlatformLayout, deskLayout, distanceToAisle, walkoutAisle } from './floor-layout.js';

function roundedRectShape(halfX, halfZ, radius) {
  const s = new THREE.Shape();
  s.moveTo(-halfX + radius, -halfZ);
  s.lineTo(halfX - radius, -halfZ);
  s.absarc(halfX - radius, -halfZ + radius, radius, -Math.PI / 2, 0, false);
  s.lineTo(halfX, halfZ - radius);
  s.absarc(halfX - radius, halfZ - radius, radius, 0, Math.PI / 2, false);
  s.lineTo(-halfX + radius, halfZ);
  s.absarc(-halfX + radius, halfZ - radius, radius, Math.PI / 2, Math.PI, false);
  s.lineTo(-halfX, -halfZ + radius);
  s.absarc(-halfX + radius, -halfZ + radius, radius, Math.PI, Math.PI * 1.5, false);
  return s;
}

export function buildEventFloor(path, cfg, mats) {
  const group = new THREE.Group();
  group.name = 'event-floor';
  const { halfX, halfZ, cornerRadius } = cfg.floor;
  const ring = cfg.ringside;
  const walk = cfg.walkout;
  const aisle = walkoutAisle(cfg);

  const add = (geometry, material, x, y, z, yaw = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    group.add(mesh);
    return mesh;
  };
  const flat = (geometry, material, x, y, z, yaw = 0) => {
    const mesh = add(geometry, material, x, y, z);
    mesh.rotation.set(-Math.PI / 2, 0, yaw);
    return mesh;
  };

  // Building slab under everything, then the dark event-floor covering.
  flat(new THREE.PlaneGeometry(240, 200), mats.slab, 0, 0, 0);
  flat(new THREE.ShapeGeometry(roundedRectShape(halfX, halfZ, cornerRadius), 16), mats.floorCover, 0, 0.01, 0);

  // Fake contact shadows: soft dark patches that ground objects on the floor.
  const patch = new THREE.PlaneGeometry(1, 1);
  const shadow = (x, z, width, depth, yaw = 0) => {
    flat(patch, mats.contactShadow, x, 0.025, z, yaw).scale.set(width, depth, 1);
  };
  shadow(0, 0, 17, 17); // under the cage platform
  for (const desk of deskLayout(cfg)) shadow(desk.x, desk.z, desk.length + 1.2, 2.6, desk.yaw);
  for (const p of cameraPlatformLayout(cfg)) shadow(p.x, p.z, p.size + 1.6, p.size + 1.6);

  // A straight fence run between two floor points.
  const fenceRun = (x0, z0, x1, z1, height) => {
    const length = Math.hypot(x1 - x0, z1 - z0);
    if (length < 0.05) return;
    const yaw = -Math.atan2(z1 - z0, x1 - x0);
    add(new THREE.BoxGeometry(length, height, 0.1), mats.barrier, (x0 + x1) / 2, height / 2, (z0 + z1) / 2, yaw);
    add(new THREE.BoxGeometry(length, 0.05, 0.16), mats.chairFrame, (x0 + x1) / 2, height + 0.025, (z0 + z1) / 2, yaw);
    shadow((x0 + x1) / 2, (z0 + z1) / 2, length + 0.4, 0.9, yaw);
  };

  // Barricade ring round ringside, left open where the walkout aisle crosses.
  const gap = aisle.halfWidth + 0.15;
  const points = barrierRing(cfg);
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const ux = (b.x - a.x) / length;
    const uz = (b.z - a.z) / length;
    // Split the edge wherever it passes within the aisle.
    let runStart = null;
    const pieces = Math.ceil(length / 0.1);
    for (let k = 0; k <= pieces; k++) {
      const s = (length * k) / pieces;
      const x = a.x + ux * s;
      const z = a.z + uz * s;
      const open = distanceToAisle(aisle, x, z) < gap;
      if (!open && runStart === null) runStart = s;
      if ((open || k === pieces) && runStart !== null) {
        const end = open ? s - length / pieces : s;
        fenceRun(a.x + ux * runStart, a.z + uz * runStart, a.x + ux * end, a.z + uz * end, ring.barrierHeight);
        runStart = null;
      }
    }
  }

  // Walkout aisle: a runner from the gate steps to the tunnel, lit along both
  // edges, with a barricade on each side.
  const midX = (aisle.start.x + aisle.end.x) / 2;
  const midZ = (aisle.start.z + aisle.end.z) / 2;
  const along = -Math.atan2(aisle.dz, aisle.dx);
  flat(new THREE.PlaneGeometry(aisle.length + 0.6, aisle.halfWidth * 2), mats.runner, midX, 0.02, midZ, along);
  const sideX = -aisle.dz;
  const sideZ = aisle.dx;
  for (const side of [-1, 1]) {
    const edge = aisle.halfWidth - 0.08;
    add(new THREE.BoxGeometry(aisle.length, 0.03, 0.07), mats.ledStrip,
      midX + sideX * edge * side, 0.04, midZ + sideZ * edge * side, along);
    // The barricade starts where the aisle leaves the ringside ring (the middle
    // of the cut-off corner) and ends at the stand.
    const off = aisle.halfWidth + 0.15;
    const cornerDistance = (ring.barrier - ring.chamfer / 2) * Math.SQRT2;
    const startT = Math.max(0, cornerDistance - Math.hypot(aisle.start.x, aisle.start.z));
    fenceRun(
      aisle.start.x + aisle.dx * startT + sideX * off * side, aisle.start.z + aisle.dz * startT + sideZ * off * side,
      aisle.end.x - aisle.dx * 0.6 + sideX * off * side, aisle.end.z - aisle.dz * 0.6 + sideZ * off * side,
      walk.barrierHeight,
    );
  }

  // Runner through the open cut and into the tunnel itself.
  const mouth = walkoutMouth(path, cfg);
  const depth = rowOffset(cfg.tiers[0], walk.rows) + walk.tunnelDepth;
  flat(
    new THREE.PlaneGeometry(walk.halfWidth * 2 - 0.1, depth + 0.6), mats.runner,
    mouth.x + mouth.nx * (depth / 2 - 0.3), 0.02, mouth.z + mouth.nz * (depth / 2 - 0.3),
    Math.atan2(mouth.nx, mouth.nz),
  );

  return { group };
}
