// Ringside working area: the commentary desk, judges' and officials' tables,
// press tables and the raised broadcast camera platforms.
//
// Contract:
//   buildRingside(cfg, mats) returns { group, stations }.
//   `stations` lists every place a person belongs, for people.js:
//     { id, role, pose: 'seated' | 'standing', x, y, z, yaw, deskId? }
//   For a seated station (x, y, z) is the floor point under the chair and y
//   is the floor height; for a standing station it is where the feet go.
//   `yaw` turns local +Z to the way the person faces.

import * as THREE from 'three';
import { CHAIR } from './chairs.js';
import { cameraPlatformLayout, deskLayout } from './floor-layout.js';

export function buildRingside(cfg, mats) {
  const group = new THREE.Group();
  group.name = 'ringside';
  const stations = [];

  // Desks: a simple top with a monitor per seat and a chair behind.
  const chairGeometry = new THREE.BoxGeometry(0.45, CHAIR.ringside.seatHeight, 0.45);
  const monitorGeometry = new THREE.BoxGeometry(0.4, 0.25, 0.04);
  for (const desk of deskLayout(cfg)) {
    const holder = new THREE.Group();
    holder.position.set(desk.x, 0, desk.z);
    holder.rotation.y = desk.yaw; // local +Z points at the cage
    const top = new THREE.Mesh(new THREE.BoxGeometry(desk.length, 0.74, 0.75), mats.cloth);
    top.position.y = 0.37;
    holder.add(top);
    for (const chair of desk.chairs) {
      const screen = new THREE.Mesh(monitorGeometry, mats.monitor);
      screen.position.set(chair.offset, 0.9, 0.12);
      screen.rotation.set(-0.25, Math.PI, 0); // faces the chair, away from the cage
      holder.add(screen);
    }
    group.add(holder);
    desk.chairs.forEach((chair, i) => {
      const seat = new THREE.Mesh(chairGeometry, mats.plastic);
      seat.position.set(chair.x, CHAIR.ringside.seatHeight / 2, chair.z);
      seat.rotation.y = chair.yaw;
      group.add(seat);
      stations.push({
        id: `${desk.id}-${i}`, role: desk.role, pose: 'seated', deskId: desk.id,
        x: chair.x, y: 0, z: chair.z, yaw: chair.yaw,
      });
    });
  }

  // Raised camera platforms: a deck on a block, a tripod and a camera body.
  for (const [i, p] of cameraPlatformLayout(cfg).entries()) {
    const holder = new THREE.Group();
    holder.position.set(p.x, 0, p.z);
    holder.rotation.y = p.yaw;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(p.size, p.deckHeight, p.size), mats.steel);
    deck.position.y = p.deckHeight / 2;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 6), mats.plastic);
    leg.position.set(0, p.deckHeight + 0.7, 0.4);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.6), mats.plastic);
    body.position.set(0, p.deckHeight + 1.5, 0.4);
    holder.add(deck, leg, body);
    group.add(holder);
    // The operator stands behind the camera, on the deck.
    const back = 0.35;
    stations.push({
      id: `camera-${i}`, role: 'camera', pose: 'standing',
      x: p.x + Math.sin(p.yaw) * -back, y: p.deckHeight, z: p.z + Math.cos(p.yaw) * -back, yaw: p.yaw,
    });
  }

  return { group, stations };
}
