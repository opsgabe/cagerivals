// Chair models, built in code and drawn with instancing.
//
// Contract used by seats.js, ringside.js and people.js:
//   - A chair's origin is on the floor under the centre of its seat.
//   - It faces local +Z (the back rest is on the -Z side).
//   - CHAIR.<kind>.seatHeight is the top of the cushion, where a person sits.
//   - A kind's `material` may be one material or an array matched to the
//     geometry's groups.
//   - `tint: true` means seats.js may colour each instance; `tint: false`
//     means the chair keeps its own material colours.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CHAIR = {
  ringside: { seatHeight: 0.47, width: 0.5, depth: 0.5 },
  floor: { seatHeight: 0.47, width: 0.5, depth: 0.5 },
  stadium: { seatHeight: 0.44, width: 0.48, depth: 0.45 },
  stadiumFar: { seatHeight: 0.44, width: 0.48, depth: 0.45 },
};

function simpleSeat(seatHeight) {
  const pan = new THREE.BoxGeometry(0.44, 0.07, 0.4);
  pan.translate(0, seatHeight - 0.035, 0.02);
  const back = new THREE.BoxGeometry(0.44, 0.46, 0.06);
  back.translate(0, seatHeight + 0.24, -0.2);
  return mergeGeometries([pan, back]);
}

export function createChairs(mats) {
  const stadium = simpleSeat(CHAIR.stadium.seatHeight);
  return {
    // Padded stacking chair for the rows nearest the cage, seen up close.
    ringside: { geometry: simpleSeat(CHAIR.ringside.seatHeight), material: mats.seat, tint: true },
    // The same chair with less detail, for the floor rows further back.
    floor: { geometry: simpleSeat(CHAIR.floor.seatHeight), material: mats.seat, tint: true },
    // Moulded stadium seat for the lower bowl.
    stadium: { geometry: stadium, material: mats.seat, tint: true },
    // Cheapest version of the stadium seat, for the distant upper deck.
    stadiumFar: { geometry: stadium, material: mats.seat, tint: true },
  };
}
