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
import { buildSeats, dropSeats } from './seats.js';
import { buildPeople } from './people.js';
import { createFightBackdrop } from './fight-backdrop.js';
import { mergeStatic } from './merge-static.js';

// Where the fight-mode backdrop is captured from: head height inside the cage.
const BACKDROP_ORIGIN = new THREE.Vector3(0, 2.6, 0);
const viewpoint = new THREE.Vector3();

// `renderer` lets the people module pre-render its distant crowd and lets fight
// mode bake its backdrop. `tier` is one of the entries in src/quality.js; it
// picks the chair models, the number of people, the backdrop's size and
// whether the backdrop is a plain dome (fightDome).
export function createArena({ config = ARENA, brand = BRAND, renderer = null, tier = null } = {}) {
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
  const seating = buildSeats(path, config, materials, tier?.chairs === 'cheap' ? 'low' : 'high');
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
    renderer, options: tier?.people,
  }).then((result) => {
    people = result;
    collectGlow('people', result);
    group.add(result.group);
    // On slow machines, chairs hidden behind a spectator are not drawn.
    if (tier?.thinSeats) {
      const byChunk = new Map();
      for (const [chunk, index] of result.covered ?? []) {
        if (!byChunk.has(chunk)) byChunk.set(chunk, []);
        byChunk.get(chunk).push(index);
      }
      for (const [chunk, indices] of byChunk) dropSeats(seating.group.children[chunk], indices);
    }
    // The backdrop was made without the people, so it is made again. The page
    // usually changes the lights next and asks for a new picture, so the
    // picture is not taken here; update() takes it if nobody asks.
    dropBackdrop();
    if (mode === 'fight') enterFight(false);
    return result;
  });

  // ---- Modes -------------------------------------------------------------
  // 'walkout' draws everything. 'fight' hides the seats and crowd in the
  // stands and shows a baked image of them on the stands' bare structure.
  let mode = 'walkout';
  // The backdrop is made on the first fight and kept, with its picture, for
  // the ones after: the picture is only taken again when it no longer
  // matches the arena (the lights changed or the people arrived).
  let backdrop = null;
  let backdropStale = true;

  const sceneRoot = () => {
    let root = group;
    while (root.parent) root = root.parent;
    return root;
  };

  function partition() {
    const structure = [];
    const detail = [];
    for (const part of [bowl.group, suites.group]) {
      part.traverse((object) => {
        if (!object.isMesh) return;
        const seeThrough = [].concat(object.material).some((material) => material.transparent);
        (object.isInstancedMesh || seeThrough ? detail : structure).push(object);
      });
    }
    const floorSeats = [];
    for (const mesh of seating.group.children) (mesh.userData.tier === 'floor' ? floorSeats : detail).push(mesh);
    // The people module may keep its distant crowd in `far`.
    const farPeople = people?.far ?? null;
    if (farPeople) detail.push(farPeople);
    const nearPeople = people ? (farPeople ? people.group.children.filter((child) => child !== farPeople) : [people.group]) : [];
    const near = [floor.group, ringside.group, octagon.group, rig.group, ...floorSeats, ...nearPeople];
    return { structure, detail, near };
  }

  // The backdrop is a picture of the arena only. Anything else in the scene
  // (fighters, effects) is hidden while it is taken, so it is not painted
  // onto the stands. Lights stay on.
  function bakeBackdrop() {
    const root = sceneRoot();
    const hidden = root.children.filter((child) => child !== group && !child.isLight && child.visible);
    for (const child of hidden) child.visible = false;
    // Chair detail as seen from the bake point, so the picture is the same
    // whichever camera the page used last; the next frame resets it.
    seating.updateDetail(BACKDROP_ORIGIN);
    backdrop.bake(root);
    backdropStale = false;
    for (const child of hidden) child.visible = true;
  }

  function dropBackdrop() {
    if (backdrop) backdrop.dispose();
    backdrop = null;
    backdropStale = true;
  }

  function leaveFight() {
    if (backdrop) backdrop.apply(false);
  }

  function enterFight(bakeNow = true) {
    if (!renderer) return;
    if (!backdrop) {
      backdrop = createFightBackdrop({
        renderer, size: tier?.backdropSize ?? 1024, origin: BACKDROP_ORIGIN, ...partition(),
        dome: tier?.fightDome ? { parent: group } : null,
      });
      backdropStale = true;
    }
    if (bakeNow && backdropStale) bakeBackdrop();
    backdrop.apply(true);
  }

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
    // 'walkout' for the entrance and anything that shows the whole arena,
    // 'fight' while the fight is on.
    get mode() { return mode; },
    setMode(next) {
      if (next !== 'walkout' && next !== 'fight') return;
      mode = next;
      if (mode === 'fight') enterFight();
      else leaveFight();
    },
    // Call after the lighting changes. In fight mode the picture is taken
    // again at once; otherwise on the next fight.
    refreshBackdrop() {
      backdropStale = true;
      if (backdrop && mode === 'fight') bakeBackdrop();
    },
    // Every seat as [x, y, z, yaw], grouped by tier, and every ringside station.
    seats: seating.seats,
    seatStride: seating.stride,
    seatCount: seating.total,
    stations: ringside.stations,
    peopleReady,
    get peopleCount() { return people ? people.count : 0; },
    // Call once per frame with the elapsed time in seconds and the camera the
    // frame is drawn through; the camera picks how much detail far parts get.
    update(seconds, camera = null) {
      if (camera) {
        camera.getWorldPosition(viewpoint);
        seating.updateDetail(viewpoint);
        if (people) people.updateDetail(viewpoint);
      }
      if (backdrop && backdropStale && mode === 'fight') bakeBackdrop();
      if (people) people.update(seconds);
      if (octagon.update) octagon.update(seconds);
      if (rig.update) rig.update(seconds);
    },
    beam: rig.beam,
    glow,
    materials,
  };
}
