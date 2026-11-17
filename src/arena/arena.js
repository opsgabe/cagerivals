// Assembles the whole arena and returns the handles other code needs.

import * as THREE from 'three';
import { ARENA, BRAND } from './arena-config.js';
import { createBowlPath } from './bowl-path.js';
import { createMaterials } from './materials.js';
import { buildOctagon } from './octagon.js';
import { buildOverheadRig } from './overhead-rig.js';
import { buildEventFloor } from './event-floor.js';
import { buildSeatingBowl } from './seating-bowl.js';
import { buildSeats } from './seats.js';
import { mergeStatic } from './merge-static.js';

export function createArena({ config = ARENA, brand = BRAND } = {}) {
  const path = createBowlPath(config.floor);
  const materials = createMaterials(brand);
  const group = new THREE.Group();
  group.name = 'arena';

  const octagon = buildOctagon(config, materials);
  const rig = buildOverheadRig(config, materials);
  const floor = buildEventFloor(config, materials);
  const bowl = buildSeatingBowl(path, config, materials);
  const seating = buildSeats(path, config, materials);
  for (const part of [floor, bowl, octagon, rig]) mergeStatic(part.group);
  group.add(floor.group, bowl.group, seating.group, octagon.group, rig.group);

  return {
    group,
    config,
    path,
    // For gameplay: where fighters may stand and where they start.
    bounds: octagon.bounds,
    spawnPoints: octagon.spawnPoints,
    corners: octagon.corners,
    // For the crowd: every seat as [x, y, z, yaw], grouped by tier.
    seats: seating.seats,
    seatStride: seating.stride,
    seatCount: seating.total,
    beam: rig.beam,
    materials,
  };
}
