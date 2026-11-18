// The people in the arena: ringside staff at their stations and spectators in
// the seats. Loading is asynchronous, so the arena appears first and the
// people are added when they are ready.
//
// Contract:
//   buildPeople({ cfg, mats, seats, seatStride, stations, renderer, options }) returns a promise of
//     { group, far, count, update(seconds), updateDetail(cameraPosition), setBrightness(level), info }
//   `far` is the mesh of flat cards in the stands, or null; fight mode hides it.
//   `covered` lists the stands' seats that have a card in front of them, as
//   [index into `seats`, seat number] pairs, so their chairs can be left out.
//   `seats` is the seat list from seats.js: [{ tier, kind, data }], where data
//   holds x, y, z, yaw per seat and `kind` names the chair in chairs.js.
//   `stations` is the list from ringside.js.
//   `renderer` is optional; with it the far seats get a crowd of flat cards.
//   `options` is optional: { maxDetailed, floorOccupancy, bowlOccupancy }.
//   It never rejects: if nothing can be loaded the group is empty.
//
// Near people are real figures: each character model is posed in code, baked
// to static geometry (people-bake.js) and drawn with one InstancedMesh per
// baked figure, all sharing one material and one texture atlas.

import * as THREE from 'three';
import { VIEWS } from './camera-views.js';
import { bakeFigure, createAtlas, loadCharacter } from './people-bake.js';
import { buildImpostors } from './people-impostors.js';
import { SEAT_ID_STEP } from './seats.js';

const male = (n) => `Character_Male_${n}`;
const female = (n) => `Character_${n}_Female`;

export const CHARACTER_NAMES = [
  ...[33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45].map(male),
  ...[34, 35, 36, 37, 38, 39, 40, 41, 43, 44, 45, 46].map(female),
];

// Spectators: each character sits one way, with its own turn of the head
// (radians, positive to its left) so a row does not look stamped out. One
// model is left out because it is dressed for a gym, not a night out.
const CROWD = [
  [male(33), 'thighs', 0.12], [male(34), 'knees', -0.1], [male(35), 'folded', 0.0], [male(36), 'lap', -0.18],
  [male(37), 'thighs', -0.2], [male(38), 'chin', 0.08], [male(39), 'knees', 0.15], [male(40), 'thighs', 0.0],
  [male(41), 'lap', 0.2], [male(42), 'folded', -0.12], [male(43), 'thighs', 0.25], [male(44), 'chin', -0.15],
  [male(45), 'knees', 0.0],
  [female(34), 'lap', 0.1], [female(35), 'thighs', -0.14], [female(36), 'chin', 0.0], [female(37), 'knees', -0.2],
  [female(38), 'thighs', 0.18], [female(39), 'lap', -0.08], [female(40), 'folded', 0.1], [female(41), 'thighs', -0.05],
  [female(43), 'lap', 0.0], [female(44), 'thighs', 0.22], [female(45), 'chin', -0.1], [female(46), 'lap', -0.22],
];

// Staff: who may fill each kind of station, in the pose that station needs.
// Desks get the smartly dressed, cameras the crew in dark casual clothes.
const STAFF = {
  desk: [[male(36), 0.0], [female(37), 0.1], [male(40), -0.12], [female(36), 0.05], [male(38), 0.0]],
  grips: [[male(37), 0.0], [female(44), 0.0]],
  clasped: [[male(38), 0.15], [male(40), -0.2]],
  down: [[male(36), -0.1]],
};

const RINGSIDE_OCCUPANCY = 0.92;
const DEFAULTS = { maxDetailed: 450, floorOccupancy: 0.85, bowlOccupancy: 0.8 };
const TRIANGLE_BUDGET = 640000;
const LOADS_AT_ONCE = 4;
// Values kept per placed figure: x, y, z, yaw, scale, seed, and whether the
// figure is staff (always drawn in full) or a spectator (a card when far off).
const SPOT = 7;
const ROLE_STAFF = 0;
const ROLE_SPECTATOR = 1;

// A geometry that draws from the same buffers as `source`, so one baked
// figure can be instanced by several meshes, each with attributes of its own.
function shareBuffers(source) {
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (!attribute.isInstancedBufferAttribute) geometry.setAttribute(name, attribute);
  }
  geometry.setIndex(source.index);
  for (const { start, count, materialIndex } of source.groups) geometry.addGroup(start, count, materialIndex);
  geometry.boundingBox = source.boundingBox?.clone() ?? null;
  geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
  geometry.userData = source.userData;
  return geometry;
}

// Repeatable pseudo-random number in 0..1 for a whole number.
function hash(n, salt = 0) {
  const s = Math.sin(n * 127.1 + salt * 311.7 + 1.3) * 43758.5453;
  return s - Math.floor(s);
}

// A named camera view that sits at head height among the seats is somebody's
// seat: it and the seats touching it stay empty, so the view is not blocked
// by the back of a head.
const VIEW_SEATS = Object.values(VIEWS).map((view) => view.position);
function isViewSeat(x, y, z) {
  for (const [vx, vy, vz] of VIEW_SEATS) {
    if (vy > y + 0.6 && vy < y + 2.1 && Math.hypot(vx - x, vz - z) < 0.62) return true;
  }
  return false;
}

const pause = () => new Promise((resolve) => { setTimeout(resolve, 0); });

async function loadCast(names) {
  const loaded = new Map();
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const name = names[next++];
      try {
        loaded.set(name, await loadCharacter(name));
      } catch (error) {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: LOADS_AT_ONCE }, worker));
  return { loaded, failed };
}

// The shared material. A slow sway is added in the vertex shader: each
// person leans a few millimetres about their seat or hips, out of step with
// their neighbours. aSway is (phase, height the sway starts at).
function createPeopleMaterial(map, time) {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.84, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPeopleTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSway;\nuniform float uPeopleTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float swayLift = max(transformed.y - aSway.y, 0.0);
        transformed.x += sin(uPeopleTime * 0.7 + aSway.x) * 0.006 * swayLift;
        transformed.z += sin(uPeopleTime * 0.45 + aSway.x * 1.7) * 0.005 * swayLift;`);
  };
  return material;
}

export async function buildPeople({
  seats = [], seatStride = 4, stations = [], renderer = null, options,
} = {}) {
  const group = new THREE.Group();
  group.name = 'people';
  const result = {
    group, far: null, covered: [], count: 0, update() {}, updateDetail() {}, setBrightness() {}, info: {},
  };
  try {
    await fill(result, { seats, seatStride, stations, renderer, options: { ...DEFAULTS, ...(options ?? {}) } });
  } catch (error) {
    console.warn(`[arena] people could not be built: ${error?.message ?? error}`);
    group.clear();
    result.count = 0;
  }
  return result;
}

async function fill(result, { seats, seatStride, stations, renderer, options }) {
  const { group } = result;
  const { loaded, failed } = await loadCast(CHARACTER_NAMES);
  if (loaded.size === 0) throw new Error('no character model loaded');
  if (failed > 0) console.warn(`[arena] ${failed} character models did not load; the crowd uses the rest`);
  const characters = [...loaded.values()];
  const atlas = createAtlas(characters);

  // Baked figures are made on demand and shared by everyone who uses them.
  const variants = new Map();
  const variant = (name, pose, yaw) => {
    const key = `${name}|${pose}`;
    if (!variants.has(key)) {
      const c = loaded.get(name);
      if (!c) return null;
      variants.set(key, { key, name, pose, yaw, character: c, triangles: c.triangles, spots: [] });
    }
    return variants.get(key);
  };
  const crowd = CROWD.map(([name, pose, yaw]) => variant(name, pose, yaw)).filter(Boolean);
  const staff = {};
  for (const [pose, list] of Object.entries(STAFF)) {
    staff[pose] = list.map(([name, yaw]) => variant(name, pose, yaw)).filter(Boolean);
    // If a staff model is missing, any spectator model stands in.
    if (staff[pose].length === 0) staff[pose] = [variant(characters[0].name, pose, 0)];
  }

  let triangles = 0;
  let detailed = 0;
  const put = (v, x, y, z, yaw, scale, seed, role = ROLE_STAFF) => {
    v.spots.push(x, y, z, yaw, scale, seed, role);
    triangles += v.triangles;
    detailed++;
  };

  // 1. Stations: always filled, in the pose their furniture expects.
  const turns = {};
  stations.forEach((station, i) => {
    if (!station || !Number.isFinite(station.x) || !Number.isFinite(station.z)) return;
    let pose = 'down';
    if (station.pose === 'seated') pose = station.deskId ? 'desk' : 'knees';
    else if (station.equipment === 'camera' || station.role === 'camera') pose = 'grips';
    else if (station.role === 'security') pose = 'clasped';
    const pool = pose === 'knees' ? crowd.filter((v) => v.pose === 'knees') : staff[pose];
    if (!pool || pool.length === 0) return;
    turns[pose] = (turns[pose] ?? 0) + 1;
    const v = pool[(turns[pose] - 1) % pool.length];
    // Standing figures are baked with their soles on bare floor; at floor
    // level they stand on the covering instead.
    const lift = pose !== 'desk' && pose !== 'knees' && (station.y ?? 0) < 0.005 ? 0.009 : 0;
    put(v, station.x, (station.y ?? 0) + lift, station.z, station.yaw ?? 0, 1, i + 0.5);
  });

  // 2. Spectators. Every seat gets a yes or no and a figure in seat order, so
  // neighbours differ; then the nearest seats are filled first.
  const near = [];
  const far = [];
  seats.forEach((chunk, chunkIndex) => {
    if (!chunk || !chunk.data) return;
    const close = chunk.kind === 'ringside' || chunk.kind === 'floor';
    const occupancy = chunk.kind === 'ringside' ? RINGSIDE_OCCUPANCY
      : chunk.tier === 'floor' ? options.floorOccupancy : options.bowlOccupancy;
    const count = Math.floor(chunk.data.length / seatStride);
    let last = -1;
    let before = -1;
    // A seat's number, which decides who sits there, survives the seats being
    // split into smaller batches (see seats.js).
    const idBase = chunk.idBase ?? chunkIndex * SEAT_ID_STEP;
    for (let i = 0; i < count; i++) {
      const id = chunk.ids ? chunk.ids[i] : idBase + i;
      if (hash(id, 1) >= occupancy) continue;
      const o = i * seatStride;
      const [x, y, z, yaw] = chunk.data.subarray(o, o + 4);
      if (isViewSeat(x, y, z)) continue;
      const seat = { x, y, z, yaw, kind: chunk.kind, tier: chunk.tier, chunk: chunkIndex, index: i, id, pick: 0, order: 0 };
      if (close && crowd.length > 0) {
        let pick = Math.floor(hash(id, 2) * crowd.length);
        for (let tries = 0; tries < 4 && crowd.length > 2 && (pick === last || pick === before); tries++) {
          pick = (pick + 1 + Math.floor(hash(id, 3 + tries) * (crowd.length - 1))) % crowd.length;
        }
        before = last;
        last = pick;
        seat.pick = pick;
        // Rows are square rings round the cage: whole rows first, their middles before their corners.
        const ring = Math.max(Math.abs(x), Math.abs(z));
        seat.order = (chunk.kind === 'ringside' ? 0 : 1000) + ring + Math.hypot(x, z) * 0.01;
        near.push(seat);
      } else {
        far.push(seat);
      }
    }
  });
  near.sort((a, b) => a.order - b.order);
  const stand = []; // stand-in cards for the detailed spectators
  for (const seat of near) {
    const v = crowd[seat.pick];
    if (detailed >= options.maxDetailed || triangles + v.triangles > TRIANGLE_BUDGET) {
      far.push(seat);
      continue;
    }
    // Mostly square to the seat, eased a little toward the cage and jittered.
    const toCage = Math.atan2(-seat.x, -seat.z);
    let off = toCage - seat.yaw;
    off = Math.atan2(Math.sin(off), Math.cos(off));
    const yaw = seat.yaw + THREE.MathUtils.clamp(off * 0.3, -0.12, 0.12) + (hash(seat.id, 7) - 0.5) * 0.14;
    put(v, seat.x, seat.y, seat.z, yaw, 0.96 + hash(seat.id, 8) * 0.08, seat.id, ROLE_SPECTATOR);
    // The same person as a flat card, shown instead when the camera is far off.
    stand.push({ ...seat, figure: seat.pick });
  }

  // 3. Bake the figures that are used and draw each as one instanced mesh.
  const time = { value: 0 };
  const material = createPeopleMaterial(atlas.texture, time);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const tone = new THREE.Color();
  const usedCharacters = new Set();
  const usedPoses = new Set();
  let meshes = 0;
  const spectators = []; // the meshes of detailed spectators
  for (const v of variants.values()) {
    const total = v.spots.length / SPOT;
    if (total === 0) continue;
    const baked = bakeFigure(v.character, v.pose, { yaw: v.yaw, pitch: -0.05, cell: atlas.cells.get(v.name) });
    const seated = baked.userData.seated;
    // Staff and spectators using the same figure get a mesh each, so the
    // spectators can be swapped for cards on their own. The meshes share the
    // baked figure's buffers; only the sway, a per-instance value, is their own.
    const roles = new Map();
    for (let i = 0; i < total; i++) {
      const role = v.spots[i * SPOT + 6];
      if (!roles.has(role)) roles.set(role, []);
      roles.get(role).push(i);
    }
    let first = true;
    for (const [role, list] of roles) {
      const geometry = first ? baked : shareBuffers(baked);
      first = false;
      const count = list.length;
      const sway = new Float32Array(count * 2);
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.name = role === ROLE_STAFF ? `people-${v.key}-staff` : `people-${v.key}`;
      list.forEach((spot, i) => {
        const [x, y, z, yaw, scale, seed] = v.spots.slice(spot * SPOT, spot * SPOT + 6);
        matrix.compose(position.set(x, y, z), turn.setFromAxisAngle(up, yaw), size.setScalar(scale));
        mesh.setMatrixAt(i, matrix);
        // Small differences in how light or dark the same clothes are.
        const shade = 0.8 + hash(seed, 11) * 0.2;
        const warmth = (hash(seed, 12) - 0.5) * 0.06;
        mesh.setColorAt(i, tone.setRGB(shade + warmth, shade, shade - warmth));
        sway[i * 2] = hash(seed, 13) * Math.PI * 2;
        sway[i * 2 + 1] = seated ? 0.47 : 0.9;
      });
      geometry.setAttribute('aSway', new THREE.InstancedBufferAttribute(sway, 2));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      // Only the staff round the cage stand in the one shadow-casting light.
      // Spectators skip the shadow pass, which would draw them all a second time.
      mesh.castShadow = v.pose in STAFF;
      mesh.receiveShadow = true;
      group.add(mesh);
      if (role === ROLE_SPECTATOR) spectators.push(mesh);
      meshes++;
    }
    usedCharacters.add(v.name);
    usedPoses.add(v.pose);
    if (meshes % 3 === 0) await pause();
  }

  // 4. Everyone further away is a flat card, when there is a renderer to
  // draw the cards' pictures with. The detailed spectators get cards too,
  // hidden until the camera is far from the floor.
  let cards = 0;
  const swaps = [];
  if (renderer && (far.length > 0 || stand.length > 0)) {
    try {
      // The stands' cards are a mesh of their own, so fight mode can hide them
      // along with the stands' seats while the floor's cards stay.
      const groups = {
        stands: far.filter((seat) => seat.tier !== 'floor'),
        floor: far.filter((seat) => seat.tier === 'floor'),
      };
      groups.near = stand;
      const built = buildImpostors({ renderer, figures: crowd, atlas, groups });
      if (built) {
        group.add(...Object.values(built.meshes));
        result.far = built.meshes.stands ?? null;
        // Which seats in the stands sit behind a card: [chunk index, seat index] pairs.
        result.covered = groups.stands.map((seat) => [seat.chunk, seat.index]);
        cards = groups.stands.length + groups.floor.length;
        result.setBrightness = built.setBrightness;
        const cardsMesh = built.meshes.near;
        if (cardsMesh && spectators.length > 0) {
          cardsMesh.visible = false;
          const bounds = new THREE.Box3();
          for (const mesh of spectators) bounds.union(mesh.boundingBox);
          swaps.push({ figures: spectators, cards: cardsMesh, sphere: bounds.getBoundingSphere(new THREE.Sphere()), far: false });
        }
      }
    } catch (error) {
      console.warn(`[arena] distant crowd skipped: ${error?.message ?? error}`);
    }
  }

  // The detailed spectators turn into cards when the camera is more than
  // FAR_SWITCH metres from the nearest of them (the upper deck, the overview)
  // and back inside NEAR_SWITCH; the gap stops flicking at the boundary. At
  // that distance a seated person is a few dozen pixels tall. Staff are never
  // swapped.
  const FAR_SWITCH = 32;
  const NEAR_SWITCH = 29;
  result.updateDetail = (cameraPosition) => {
    for (const swap of swaps) {
      const gap = swap.sphere.distanceToPoint(cameraPosition);
      const far = swap.far ? gap > NEAR_SWITCH : gap > FAR_SWITCH;
      if (far === swap.far) continue;
      swap.far = far;
      swap.cards.visible = far;
      for (const mesh of swap.figures) mesh.visible = !far;
    }
  };

  result.count = detailed + cards;
  result.update = (seconds) => { time.value = seconds; };
  result.info = {
    characters: usedCharacters.size, poses: usedPoses.size, figures: meshes, detailed, triangles, cards,
    drawCalls: group.children.length,
  };
}
