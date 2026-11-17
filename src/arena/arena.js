// Assembles the whole arena and returns the handles other code needs.

import * as THREE from 'three';
import { ARENA, BRAND } from './arena-config.js';
import { createBowlPath } from './bowl-path.js';
import { createMaterials } from './materials.js';
import { buildOctagon } from './octagon.js';
import { buildOverheadRig } from './overhead-rig.js';
import { buildEventFloor } from './event-floor.js';
import { buildRingside } from './ringside.js';
import { buildSeatingBowl } from './seating-bowl.js';
import { buildSuites } from './suites.js';
import { buildSeats } from './seats.js';
import { buildPeople } from './people.js';
import { mergeStatic } from './merge-static.js';

export function createArena({ config = ARENA, brand = BRAND } = {}) {
  const path = createBowlPath(config.floor);
  const materials = createMaterials(brand);
  const group = new THREE.Group();
  group.name = 'arena';

  const octagon = buildOctagon(config, materials);
  const rig = buildOverheadRig(config, materials);
  const floor = buildEventFloor(path, config, materials);
  const ringside = buildRingside(config, materials);
  const bowl = buildSeatingBowl(path, config, materials);
  const suites = buildSuites(path, config, materials);
  const seating = buildSeats(path, config, materials);
  for (const part of [floor, ringside, bowl, suites, octagon, rig]) mergeStatic(part.group);
  group.add(floor.group, bowl.group, suites.group, seating.group, ringside.group, octagon.group, rig.group);

  // People load in the background and join the scene when they are ready.
  let people = null;
  const peopleReady = buildPeople({
    cfg: config, mats: materials, seats: seating.seats, seatStride: seating.stride, stations: ringside.stations,
  }).then((result) => {
    people = result;
    group.add(result.group);
    return result;
  });

  return {
    group,
    config,
    path,
    // For gameplay: where fighters may stand and where they start.
    bounds: octagon.bounds,
    spawnPoints: octagon.spawnPoints,
    corners: octagon.corners,
    // Lets the fight code put a message on the LED boards round the cage.
    setApronMessage: octagon.setApronMessage ?? (() => {}),
    // Every seat as [x, y, z, yaw], grouped by tier, and every ringside station.
    seats: seating.seats,
    seatStride: seating.stride,
    seatCount: seating.total,
    stations: ringside.stations,
    peopleReady,
    get peopleCount() { return people ? people.count : 0; },
    // Call once per frame with the elapsed time in seconds.
    update(seconds) {
      if (people) people.update(seconds);
      if (octagon.update) octagon.update(seconds);
      if (rig.update) rig.update(seconds);
    },
    beam: rig.beam,
    materials,
  };
}
