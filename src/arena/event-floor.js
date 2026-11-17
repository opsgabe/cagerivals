// Everything on the arena floor around the cage: the floor itself, the
// barricaded cageside ring with judges' tables, a commentary desk and camera
// platforms, and the walkway from the tunnel to the cage.

import * as THREE from 'three';
import { rowOffset } from './bowl-path.js';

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

export function buildEventFloor(cfg, mats) {
  const group = new THREE.Group();
  group.name = 'event-floor';
  const { halfX, halfZ, cornerRadius } = cfg.floor;
  const ring = cfg.cageside;
  const walk = cfg.walkout;

  const { slab, runner, cloth, steel, monitor, ledStrip } = mats;
  const carpet = mats.floorCover;
  const black = mats.plastic;

  const add = (geometry, material, x, y, z, yaw = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    group.add(mesh);
    return mesh;
  };

  // Building slab under everything, then the dark event-floor covering.
  const ground = add(new THREE.PlaneGeometry(240, 200), slab, 0, 0, 0);
  ground.rotation.x = -Math.PI / 2;
  const cover = add(new THREE.ShapeGeometry(roundedRectShape(halfX, halfZ, cornerRadius), 16), carpet, 0, 0.01, 0);
  cover.rotation.x = -Math.PI / 2;

  // Fake contact shadows: soft dark patches that ground objects on the floor.
  const patch = new THREE.PlaneGeometry(1, 1);
  const shadow = (x, z, width, depth) => {
    const mesh = add(patch, mats.contactShadow, x, 0.025, z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.set(width, depth, 1);
  };
  shadow(0, 0, 19, 19); // under the cage platform

  // Walkway from the tunnel portal to the cageside ring.
  const tunnelEnd = halfX + rowOffset(cfg.tiers[0], walk.rows);
  const runLength = tunnelEnd - ring.half;
  const runMid = ring.half + runLength / 2;
  const lane = add(new THREE.PlaneGeometry(runLength, 4.4), runner, runMid, 0.02, 0);
  lane.rotation.x = -Math.PI / 2;
  for (const z of [-2.1, 2.1]) {
    add(new THREE.BoxGeometry(runLength, 0.03, 0.08), ledStrip, runMid, 0.04, z);
  }
  // Barricades along the walkway, across the open floor only.
  const laneRail = new THREE.BoxGeometry(halfX - ring.half - 0.6, ring.barrierHeight, 0.1);
  for (const z of [-2.4, 2.4]) {
    add(laneRail, black, ring.half + (halfX - ring.half - 0.6) / 2, ring.barrierHeight / 2, z);
  }

  // Cageside ring: barricade on all four sides, open where the walkway enters.
  const full = new THREE.BoxGeometry(ring.half * 2, ring.barrierHeight, 0.12);
  add(full, black, 0, ring.barrierHeight / 2, ring.half);
  add(full, black, 0, ring.barrierHeight / 2, -ring.half);
  add(full, black, -ring.half, ring.barrierHeight / 2, 0, Math.PI / 2);
  const partLength = ring.half - 2.4;
  const part = new THREE.BoxGeometry(partLength, ring.barrierHeight, 0.12);
  for (const sign of [-1, 1]) {
    add(part, black, ring.half, ring.barrierHeight / 2, sign * (2.4 + partLength / 2), Math.PI / 2);
  }

  // A table that faces the cage, with monitors on it and chairs behind it.
  const chairGeometry = new THREE.BoxGeometry(0.45, 0.85, 0.45);
  const monitorGeometry = new THREE.BoxGeometry(0.42, 0.26, 0.04);
  const table = (x, z, length, seats) => {
    const holder = new THREE.Group();
    holder.position.set(x, 0, z);
    // Square the table to the nearest side of the ring; local +Z points at the cage.
    holder.rotation.y = Math.abs(x) > Math.abs(z) ? Math.sign(-x) * Math.PI / 2 : (z > 0 ? Math.PI : 0);
    const top = new THREE.Mesh(new THREE.BoxGeometry(length, 0.76, 0.75), cloth);
    top.position.y = 0.38;
    holder.add(top);
    for (let i = 0; i < seats; i++) {
      const offset = (i - (seats - 1) / 2) * (length / seats);
      const screen = new THREE.Mesh(monitorGeometry, monitor);
      screen.position.set(offset, 0.95, 0.1);
      screen.rotation.x = -0.25;
      screen.rotation.y = Math.PI; // screen faces the chair, away from the cage
      holder.add(screen);
      const chair = new THREE.Mesh(chairGeometry, black);
      chair.position.set(offset, 0.425, -0.75);
      holder.add(chair);
    }
    group.add(holder);
    shadow(x, z, length + 1.6, length + 1.6);
  };
  table(-3.2, 8.3, 4.2, 3); // commentary desk
  table(4.8, 8.3, 1.8, 1); // judge
  table(0, -8.3, 1.8, 1); // judge
  table(-8.5, 2.6, 1.8, 1); // judge

  // Camera platforms at the four corners of the ring.
  const deck = new THREE.BoxGeometry(1.9, 0.5, 1.9);
  const leg = new THREE.CylinderGeometry(0.04, 0.04, 1.2, 6);
  const body = new THREE.BoxGeometry(0.3, 0.3, 0.6);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * 8.7;
      const z = sz * 8.7;
      add(deck, steel, x, 0.25, z);
      shadow(x, z, 4, 4);
      add(leg, black, x, 1.1, z);
      add(body, black, x, 1.82, z, Math.atan2(-x, -z));
    }
  }

  return { group };
}
