// The people in the arena: ringside staff at their stations and spectators in
// the seats. Loading is asynchronous, so the arena appears first and the
// people are added when they are ready.
//
// Contract:
//   buildPeople({ cfg, mats, seats, seatStride, stations }) returns a promise of
//     { group, count, update(seconds) }
//   `seats` is the seat list from seats.js: [{ tier, kind, data }], where data
//   holds x, y, z, yaw per seat and `kind` names the chair in chairs.js.
//   `stations` is the list from ringside.js.

import * as THREE from 'three';

export async function buildPeople() {
  const group = new THREE.Group();
  group.name = 'people';
  return { group, count: 0, update() {} };
}
