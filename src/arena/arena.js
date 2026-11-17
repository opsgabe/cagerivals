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

// `renderer` lets the people module pre-render its distant crowd; `quality`
// 'low' swaps in the cheap chairs and fewer people for slower machines.
export function createArena({ config = ARENA, brand = BRAND, renderer = null, quality = 'high' } = {}) {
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
  const seating = buildSeats(path, config, materials, quality);
  for (const part of [floor, ringside, bowl, suites, octagon, rig]) mergeStatic(part.group);
  group.add(floor.group, bowl.group, suites.group, seating.group, ringside.group, octagon.group, rig.group);

  // Glowing materials made by the parts, keyed by part, for the lighting presets.
  const glow = {};
  const collectGlow = (part, source) => {
    for (const [name, material] of Object.entries(source.glow ?? {})) glow[`${part}.${name}`] = material;
  };
  collectGlow('octagon', octagon);
  collectGlow('rig', rig);
  collectGlow('ringside', ringside);
  collectGlow('suites', suites);

  // People load in the background and join the scene when they are ready.
  let people = null;
  const peopleReady = buildPeople({
    cfg: config, mats: materials, seats: seating.seats, seatStride: seating.stride, stations: ringside.stations,
    renderer, options: quality === 'low' ? { maxDetailed: 120, bowlOccupancy: 0 } : undefined,
  }).then((result) => {
    people = result;
    collectGlow('people', result);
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
    glow,
    materials,
  };
}
