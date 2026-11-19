// The referee in the cage. On the high and medium tiers he is built from the
// fighters' own character kit (referee-body.js): a black shirt, dark slacks
// and black shoes painted onto the kit's body, walking with his legs and
// idling on his feet, with his signals laid over that as bone poses. On the lite tier, or when that body
// cannot load, he is the cheaper posed figure from the arena's figure baker
// (people-bake.js, poses in referee-poses.js): one mesh that glides about the
// mat and blends between a few baked poses, one draw call.
//
//   const referee = createReferee({ arena, tier })   // loads in the background
//   await referee.ready                               // never rejects
//   scene.add(referee.group)
//   referee.update(dt, view)    once per frame while a fight is on screen
//   referee.reset()             fight start or rematch: back to the centre
//   referee.setVisible(on)
//   referee.dispose()
//
// `arena` needs bounds ({ inradius, floorY }) and spawnPoints ({ red, blue }).
// `tier` is an entry of TIERS in src/quality.js or its label; null is 'high'.
// `figure` picks the body: 'kit' or 'baked'; by default the tier decides.
//
// view = {
//   phase: 'loading' | 'fight' | 'knockdown' | 'ko' | 'over' | 'break',
//   fighters: [{ x, z, down }, { x, z, down }] | null,   mat positions in metres
//   knockdown: { fighter } | null,  winner: 0 | 1 | null,
//   roundJustStarted, roundJustEnded,                    true for one frame
//   camera,                    optional: the camera drawing the frame (an
//                              Object3D, or { x, z }); he keeps to its far side
//                              and out of its line to the fighters
// }
// Without fighter positions he keeps to a fixed spot by the fence, facing the
// centre, and still changes pose with the fight.
//
// Creating him loads and sets up a character (or bakes eleven poses) on the
// main thread, tens to a few hundred milliseconds, so create him on a loading
// or walkout screen, not on a live fight frame, and keep him across rematches
// (reset()).

import * as THREE from 'three';
import { loadCharacter } from './people-bake.js';
import { bakeReferee } from './referee-poses.js';
import { loadRefereeBody } from './referee-body.js';
import { TIERS } from '../quality.js';

const MODELS = ['Character_Male_36', 'Character_Male_40', 'Character_Male_34'];
const FENCE_GAP = 0.35; // inside the fighters' bounds, so his body clears the fence
const CLEAR = 0.9; // closest he comes to a fighter's centre
const WATCH = { near: 1.8, at: 2.2, far: 2.6 }; // from the fighters' midpoint
const COUNT_DISTANCE = 1.2; // from a downed fighter
const BESIDE = 0.95; // from the winner, arm raised
const SPEED = { walk: 1.6, rush: 3.6, accel: 6, ease: 2.4 };
const DETOUR = { steps: 12, margin: 0.3 }; // waypoints round a fighter in the way
const TURN = 6; // radians per second at most
const BLEND = 0.18; // seconds to blend between poses
const WAVE = 0.34; // seconds per half wave
const START = [['start', 0.4], ['chop', 0.35], ['start', 0.45]]; // the opening gesture
const START_SECONDS = START.reduce((sum, [, seconds]) => sum + seconds, 0);
const START_LATE = 2.2; // seconds to reach the centre before the gesture is dropped
const START_CLOSE = 1.5; // a fighter this near the centre is already fighting
const SIDE_SWITCH = 4; // cost of crossing to the fighters' other side: more than any camera preference
const PAIR = 1.2; // fighters closer than 2 * CLEAR + PAIR are walked round as one
const SEPARATE_HOLD = 1.6; // seconds in the centre at the bell before he walks off
const HEADING = { speed: 0.8, far: 1.0 }; // faster than this (m/s), with the goal further than this (m), he faces where he walks
const SIGHT = 0.5; // a watch spot this near the camera's line to the fighters, on the camera's side, blocks the view
const HEIGHT = 1.78; // metres, the character body

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const smooth = (t) => t * t * (3 - 2 * t);
const fighterIndex = (i) => (i === 0 || i === 1 ? i : null);
const viewPoint = new THREE.Vector3();

function tierOf(tier) {
  if (typeof tier === 'string') return TIERS[tier] ?? TIERS.high;
  return tier ?? TIERS.high;
}

export function createReferee({ arena, tier = null, models = MODELS, figure: wanted = null } = {}) {
  if (!arena?.bounds || !arena.spawnPoints?.red || !arena.spawnPoints?.blue) {
    throw new Error('The referee needs an arena with bounds and spawn points.');
  }
  const quality = tierOf(tier);
  const lite = quality.label === 'lite';
  const { floorY } = arena.bounds;
  const spawns = [arena.spawnPoints.red, arena.spawnPoints.blue];
  const centre = { x: (spawns[0].x + spawns[1].x) / 2, z: (spawns[0].z + spawns[1].z) / 2 };
  const limit = arena.bounds.inradius - FENCE_GAP;
  // Across the spawn line: the two neutral sides of the cage.
  const axis = { x: spawns[1].x - spawns[0].x, z: spawns[1].z - spawns[0].z };
  const axisLength = Math.hypot(axis.x, axis.z) || 1;
  const across = { x: -axis.z / axisLength, z: axis.x / axisLength };

  const group = new THREE.Group();
  group.name = 'referee';
  let figure = null; // what draws him: { kind, object, setPose, step, triangles, drawCalls, dispose }
  let loaded = false;
  let shown = true;
  let disposed = false;

  // ---- state, all set by reset() ----
  const pos = { x: 0, z: 0 };
  const vel = { x: 0, z: 0 };
  const goal = { x: 0, z: 0 };
  let yaw = 0;
  let act = 'fence';
  let actTime = 0;
  let held = 0; // time spent at the goal in the current act
  let pose = 'stand';
  let yawRate = 0;
  let fenceSide = 1;
  let watchSide = 1;
  let watchTurn = 0;
  let watchFresh = true; // the side is picked anew (by the camera) once per act
  let countSide = 1;
  let startClose = false; // a fighter was near the centre when the round started
  let fresh = true; // the first update after reset() may move him clear at once

  // ---- loading ----
  const kitFirst = wanted ? wanted === 'kit' : !lite;
  const ready = (async () => {
    let made = null;
    if (kitFirst) {
      try {
        made = await kitFigure();
      } catch (error) {
        console.warn(`[referee] the character body did not load, using the baked figure: ${error?.message ?? error}`);
      }
    }
    if (!made && !disposed) made = await bakedFigure();
    if (!made) return false;
    if (disposed) {
      made.dispose();
      return false;
    }
    figure = made;
    figure.object.name = 'referee-body';
    group.add(figure.object);
    figure.setPose(pose, 0);
    loaded = true;
    group.visible = shown;
    place();
    figure.step(0, { vx: 0, vz: 0, yaw, yawRate: 0 });
    return true;
  })().catch((error) => {
    console.warn(`[referee] could not be built: ${error?.message ?? error}`);
    return false;
  });
  group.visible = false;

  // The character kit's body, moved by a hidden animation rig.
  async function kitFigure() {
    const body = await loadRefereeBody({ height: HEIGHT, shadows: quality.shadows !== false });
    body.object.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; // high and medium; only drawn where the tier has a shadow map
      o.receiveShadow = quality.shadows !== false;
    });
    return {
      kind: 'kit',
      object: body.object,
      triangles: body.triangles,
      drawCalls: body.drawCalls,
      setPose: (name, seconds) => body.setPose(name, seconds),
      step: (dt, motion) => body.update(dt, motion),
      dispose: () => body.dispose(),
    };
  }

  // The baked figure: every pose is baked once to static geometry, and one
  // display geometry that the poses are copied into is drawn, so only one pose
  // is ever on the GPU and a pose change uploads nothing new. Lite snaps from
  // pose to pose; the others blend.
  async function bakedFigure() {
    let character = null;
    for (const name of models) {
      try {
        character = await loadCharacter(name);
        break;
      } catch (error) {
        console.warn(`[referee] ${name} did not load: ${error?.message ?? error}`);
      }
    }
    if (!character || disposed) return null;
    const baked = bakeReferee(character, { textureSize: lite ? 256 : 512 });
    const map = baked.texture;
    const material = lite
      ? new THREE.MeshLambertMaterial({ map, vertexColors: true })
      : new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.82, metalness: 0 });
    const poses = baked.poses;
    let current = 'stand';
    const first = poses[current];
    const display = new THREE.BufferGeometry();
    for (const name of ['position', 'normal']) {
      const attribute = new THREE.BufferAttribute(first.attributes[name].array.slice(), 3);
      attribute.setUsage(THREE.DynamicDrawUsage);
      display.setAttribute(name, attribute);
    }
    display.setAttribute('uv', first.attributes.uv);
    display.setAttribute('color', first.attributes.color);
    display.setIndex(first.index);
    const box = new THREE.Box3();
    for (const geometry of Object.values(poses)) box.union(geometry.boundingBox);
    display.boundingBox = box;
    display.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const fromPos = new Float32Array(first.attributes.position.array.length);
    const fromNormal = new Float32Array(fromPos.length);
    const owned = [...Object.values(poses), map, material, display];
    const mesh = new THREE.Mesh(display, material);
    mesh.castShadow = quality.shadows !== false;
    mesh.receiveShadow = false;
    let blend = 1;
    let blendTime = BLEND;

    const copyPose = (k) => {
      const target = poses[current];
      const p = display.attributes.position;
      const n = display.attributes.normal;
      if (k >= 1) {
        p.array.set(target.attributes.position.array);
        n.array.set(target.attributes.normal.array);
      } else {
        const tp = target.attributes.position.array;
        const tn = target.attributes.normal.array;
        for (let i = 0; i < tp.length; i++) {
          p.array[i] = fromPos[i] + (tp[i] - fromPos[i]) * k;
          n.array[i] = fromNormal[i] + (tn[i] - fromNormal[i]) * k;
        }
      }
      p.needsUpdate = true;
      n.needsUpdate = true;
    };

    return {
      kind: 'baked',
      object: mesh,
      triangles: baked.triangles,
      drawCalls: 1,
      setPose(name, seconds) {
        if (name === current || !poses[name]) return;
        current = name;
        if (lite || seconds <= 0) {
          blend = 1;
          copyPose(1);
          return;
        }
        fromPos.set(display.attributes.position.array);
        fromNormal.set(display.attributes.normal.array);
        blend = 0;
        blendTime = seconds;
      },
      step(dt) {
        if (blend >= 1) return;
        blend = Math.min(1, blend + dt / blendTime);
        copyPose(blend >= 1 ? 1 : smooth(blend));
      },
      dispose() {
        for (const item of owned) item.dispose();
      },
    };
  }

  // ---- poses ----
  function setPose(name, seconds = BLEND) {
    if (name === pose) return;
    pose = name;
    if (loaded) figure.setPose(name, seconds);
  }

  // ---- where to stand ----
  const inside = (p, margin = 0) => dist(p, centre) <= limit - margin;

  function clampInside(p) {
    const d = dist(p, centre);
    if (d > limit) {
      p.x = centre.x + ((p.x - centre.x) / d) * limit;
      p.z = centre.z + ((p.z - centre.z) / d) * limit;
    }
    return p;
  }

  // How much a spot lies on the camera's side of `from`, -1 to 1 (0 when unknown).
  function cameraSide(cam, from, p) {
    if (!cam) return 0;
    const cx = cam.x - from.x;
    const cz = cam.z - from.z;
    const px = p.x - from.x;
    const pz = p.z - from.z;
    const l = Math.hypot(cx, cz) * Math.hypot(px, pz) || 1;
    return (cx * px + cz * pz) / l;
  }

  function fenceSpot(cam) {
    if (cam) {
      // The neutral side away from the camera, unless it is nearly square-on.
      const s = cameraSide(cam, centre, { x: centre.x + across.x, z: centre.z + across.z });
      if (Math.abs(s) > 0.2) fenceSide = s > 0 ? -1 : 1;
    }
    const r = limit * 0.96;
    return { x: centre.x + across.x * fenceSide * r, z: centre.z + across.z * fenceSide * r };
  }

  const clearOf = (p, fighters, gap) => !fighters || fighters.every((f) => dist(p, f) >= gap);

  // Square-on to the fighters' line, between WATCH.near and WATCH.far from
  // their midpoint. The side is picked once per act, away from the camera
  // when it is known; after that he keeps to it while the fighters circle
  // (crossing over costs more than any camera preference) and only changes
  // when the fence leaves no room there. The camera then only nudges the swing.
  function watchSpot(fighters, cam) {
    const [a, b] = fighters;
    const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.05) [dx, dz] = [axis.x, axis.z];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    let best = null;
    for (const side of [1, -1]) {
      for (const turn of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9]) {
        const c = Math.cos(turn);
        const s = Math.sin(turn);
        const ux = (nx * c - nz * s) * side;
        const uz = (nx * s + nz * c) * side;
        for (const r of [WATCH.at, WATCH.near, WATCH.far]) {
          const p = { x: mid.x + ux * r, z: mid.z + uz * r };
          if (!inside(p) || !clearOf(p, fighters, CLEAR + 0.15)) continue;
          const score = Math.abs(turn) * 1.2 + Math.abs(r - WATCH.at) * 0.6 + blocksView(cam, mid, p)
            + (watchFresh ? cameraSide(cam, mid, p) * 1.6
              : dist(p, pos) * 0.25 + (side !== watchSide ? SIDE_SWITCH : 0) + (turn !== watchTurn ? 0.25 : 0)
                + cameraSide(cam, mid, p) * 0.5);
          if (!best || score < best.score) best = { p, score, side, turn };
        }
      }
    }
    if (!best) return clampInside({ x: mid.x + nx * watchSide * WATCH.at, z: mid.z + nz * watchSide * WATCH.at });
    watchFresh = false;
    watchSide = best.side;
    watchTurn = best.turn;
    return best.p;
  }

  // A spot on the camera's side of the fighters and near its line of sight
  // to them blocks the view: a cost above any other preference, the nearer
  // the line the more.
  function blocksView(cam, mid, p) {
    if (!cam || cameraSide(cam, mid, p) <= 0) return 0;
    const off = segmentDistance(mid, cam, p);
    return off < SIGHT ? 8 + (SIGHT - off) * 8 : 0;
  }

  // Close to the downed fighter, beside the body rather than over it (a
  // fighter falls away from the other one), and clear of the standing one.
  function countSpot(fighters, down, cam) {
    const d = fighters[down];
    const up = fighters[1 - down];
    const base = Math.atan2(d.z - up.z, d.x - up.x);
    let best = null;
    for (const side of [1, -1]) {
      for (const off of [1.2, 0.9, 1.6, 2.0]) {
        const angle = base + side * off;
        for (const r of [COUNT_DISTANCE, 1.05, 1.4]) {
          const p = { x: d.x + Math.cos(angle) * r, z: d.z + Math.sin(angle) * r };
          if (!inside(p) || dist(p, up) < CLEAR + 0.15) continue;
          const score = Math.abs(off - 1.2) * 0.8 + Math.abs(r - COUNT_DISTANCE) * 1.5 + dist(p, pos) * 0.3
            + (side !== countSide ? 0.8 : 0) + cameraSide(cam, d, p) * 0.8;
          if (!best || score < best.score) best = { p, score, side };
        }
      }
    }
    if (!best) return clampInside({ x: d.x + across.x * COUNT_DISTANCE, z: d.z + across.z * COUNT_DISTANCE });
    countSide = best.side;
    return best.p;
  }

  // Between two fighters, pushed off their line when they are too close for that.
  function betweenSpot(a, b, cam) {
    const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const half = dist(a, b) / 2;
    if (half >= CLEAR + 0.05) return mid;
    const len = half * 2 || 1;
    const nx = -(b.z - a.z) / len;
    const nz = (b.x - a.x) / len;
    const h = Math.sqrt(Math.max((CLEAR + 0.05) ** 2 - half * half, 0));
    const options = [1, -1].map((s) => ({ x: mid.x + nx * s * h, z: mid.z + nz * s * h }))
      .filter((p) => inside(p));
    options.sort((p, q) => (dist(p, pos) + cameraSide(cam, mid, p)) - (dist(q, pos) + cameraSide(cam, mid, q)));
    return options[0] ?? clampInside(mid);
  }

  // Beside the winner, both facing the camera (or the centre), on the side
  // away from the loser. Returns the spot, the way to face and the arm.
  function besideSpot(fighters, winner, cam) {
    const w = fighters[winner];
    const l = fighters[1 - winner];
    let fx;
    let fz;
    if (cam && dist(cam, w) > 0.5) [fx, fz] = [cam.x - w.x, cam.z - w.z];
    else if (dist(centre, w) > 0.6) [fx, fz] = [centre.x - w.x, centre.z - w.z];
    else [fx, fz] = [-across.x * fenceSide, -across.z * fenceSide];
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl;
    fz /= fl;
    const options = [1, -1].map((s) => ({ x: w.x + fz * s * BESIDE, z: w.z - fx * s * BESIDE }))
      .filter((p) => inside(p) && dist(p, l) >= CLEAR + 0.1);
    options.sort((p, q) => (dist(q, l) - dist(p, l)) * 0.5 + (dist(p, pos) - dist(q, pos)) * 0.3);
    const spot = options[0] ?? clampInside({ x: w.x + fz * BESIDE, z: w.z - fx * BESIDE });
    // His left in the world, facing (fx, fz), is (fz, -fx).
    const left = (w.x - spot.x) * fz + (w.z - spot.z) * -fx > 0;
    return { spot, face: { x: spot.x + fx, z: spot.z + fz }, arm: left ? 'raiseLeft' : 'raiseRight' };
  }

  // ---- acts ----
  function begin(next) {
    act = next;
    actTime = 0;
    held = 0;
    watchFresh = true;
  }

  function readFighters(view) {
    const list = view?.fighters;
    if (!Array.isArray(list) || list.length < 2) return null;
    for (const f of list.slice(0, 2)) if (!f || !Number.isFinite(f.x) || !Number.isFinite(f.z)) return null;
    return list.slice(0, 2);
  }

  function readCamera(view) {
    const cam = view?.camera;
    if (!cam) return null;
    if (cam.isObject3D) {
      cam.getWorldPosition(viewPoint);
      return { x: viewPoint.x, z: viewPoint.z };
    }
    return Number.isFinite(cam.x) && Number.isFinite(cam.z) ? { x: cam.x, z: cam.z } : null;
  }

  // What the fight says decides the act; the acts that play out over time
  // (the opening gesture, separating at the bell) finish on their own.
  function choose(view) {
    const phase = view?.phase ?? 'fight';
    if (phase === 'loading') {
      if (act !== 'fence') begin('fence');
    } else if (view?.roundJustStarted) begin('start');
    else if (view?.roundJustEnded || (phase === 'break' && act !== 'separate' && act !== 'neutral')) begin('separate');
    else if (phase === 'knockdown') {
      if (act !== 'knockdown') begin('knockdown');
    } else if (phase === 'ko') {
      if (act !== 'ko') begin('ko');
    } else if (phase === 'over') {
      if (act !== 'over') begin('over');
    } else if (phase === 'fight' && act !== 'start' && act !== 'observe') begin('observe');
  }

  // Sets `goal`, returns { look, pose, speed }.
  function plan(view, fighters, cam) {
    const phase = view?.phase ?? 'fight';
    const downIndex = (i) => fighters?.[i]?.down;
    let look = centre;
    let next = 'stand';
    let speed = SPEED.walk;
    const go = (p) => { goal.x = p.x; goal.z = p.z; };
    const atGoal = () => dist(pos, goal) < 0.25;

    switch (act) {
      case 'start': {
        // Hurries to the centre (or beside it, when a fighter is standing on
        // it), then plays the gesture once. If he is late, or the fighters
        // have already met in the middle, the gesture is dropped.
        speed = SPEED.rush;
        const near = fighters && fighters.some((f) => dist(f, centre) < CLEAR + 0.05);
        go(near ? betweenSpot(fighters[0], fighters[1], cam) : centre);
        // Face across the cage, toward the camera when it is known.
        const s = cam ? (cameraSide(cam, centre, { x: centre.x + across.x, z: centre.z + across.z }) >= 0 ? 1 : -1) : -fenceSide;
        look = { x: centre.x + across.x * s * 3, z: centre.z + across.z * s * 3 };
        const close = fighters ? fighters.some((f) => dist(f, centre) < START_CLOSE) : false;
        if (actTime <= lastDt + 1e-9) startClose = close;
        if (held === 0 && ((close && !startClose) || actTime > START_LATE)) {
          begin(phase === 'fight' ? 'observe' : 'neutral');
          return plan(view, fighters, cam);
        }
        if (held > 0 || dist(pos, goal) < 0.3) held += lastDt;
        if (held >= START_SECONDS) {
          begin(phase === 'fight' ? 'observe' : 'neutral');
          return plan(view, fighters, cam);
        }
        next = 'observe';
        if (held > 0) {
          let t = held;
          for (const [name, seconds] of START) {
            next = name;
            if (t < seconds) break;
            t -= seconds;
          }
        }
        break;
      }
      case 'observe':
        next = 'observe';
        if (fighters) {
          go(watchSpot(fighters, cam));
          look = { x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 };
        } else go(fenceSpot(cam));
        break;
      case 'knockdown': {
        next = 'watch';
        const down = fighterIndex(view?.knockdown?.fighter) ?? (downIndex(1) ? 1 : 0);
        if (fighters) {
          go(countSpot(fighters, down, cam));
          look = fighters[down];
        } else go(fenceSpot(cam));
        break;
      }
      case 'ko': {
        speed = SPEED.rush;
        next = Math.floor(actTime / WAVE) % 2 === 0 ? 'waveCross' : 'waveOpen';
        const winner = fighterIndex(view?.winner) ?? (downIndex(1) ? 0 : downIndex(0) ? 1 : null);
        if (fighters && winner !== null) {
          go(betweenSpot(fighters[winner], fighters[1 - winner], cam));
          // The signal is for the crowd: he faces the camera when it is
          // known, otherwise the winner.
          look = cam ?? fighters[winner];
        } else if (fighters) {
          go(betweenSpot(fighters[0], fighters[1], cam));
        } else go(fenceSpot(cam));
        break;
      }
      case 'over': {
        const winner = fighterIndex(view?.winner);
        if (winner !== null) {
          if (fighters) {
            const { spot, face, arm } = besideSpot(fighters, winner, cam);
            go(spot);
            look = face;
            next = atGoal() || dist(pos, goal) < 0.6 ? arm : 'stand';
          } else {
            go(fenceSpot(cam));
            next = 'raiseRight';
          }
        } else {
          next = 'draw';
          if (fighters) {
            go(betweenSpot(fighters[0], fighters[1], cam));
            const [a, b] = fighters;
            const len = dist(a, b) || 1;
            const nx = -(b.z - a.z) / len;
            const nz = (b.x - a.x) / len;
            const s = cam ? (cameraSide(cam, goal, { x: goal.x + nx, z: goal.z + nz }) >= 0 ? 1 : -1) : 1;
            look = { x: goal.x + nx * s, z: goal.z + nz * s };
          } else go(fenceSpot(cam));
        }
        break;
      }
      case 'separate': {
        next = 'separate';
        if (fighters) {
          go({ x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 });
          const [a, b] = fighters;
          const len = dist(a, b) || 1;
          const nx = -(b.z - a.z) / len;
          const nz = (b.x - a.x) / len;
          const s = cam ? (cameraSide(cam, goal, { x: goal.x + nx, z: goal.z + nz }) >= 0 ? 1 : -1) : -fenceSide;
          look = { x: goal.x + nx * s, z: goal.z + nz * s };
          // He cannot stand inside a fighter; the push below keeps him clear,
          // so "there" is as close as that allows.
          if (dist(pos, goal) < CLEAR + 0.35 || actTime > 2.5) held += lastDt;
        } else {
          go(fenceSpot(cam));
          held += lastDt;
        }
        if (held > SEPARATE_HOLD) {
          begin('neutral');
          return plan(view, fighters, cam);
        }
        break;
      }
      default: // 'neutral' between rounds, 'fence' while loading
        go(fenceSpot(cam));
        next = 'stand';
    }
    return { look, pose: next, speed };
  }

  // ---- moving ----
  let lastDt = 0;
  let warned = false;

  // The nearest spot inside the fence at least CLEAR from both fighters: out
  // from one fighter, where the two clearance circles meet, or failing those
  // the nearest free point on rings round him.
  function clearSpot(fighters) {
    const r = CLEAR + 0.004;
    const options = [];
    for (const f of fighters) {
      const d = dist(pos, f);
      const ux = d > 1e-4 ? (pos.x - f.x) / d : across.x;
      const uz = d > 1e-4 ? (pos.z - f.z) / d : across.z;
      options.push({ x: f.x + ux * r, z: f.z + uz * r });
    }
    const [a, b] = fighters;
    const d = dist(a, b);
    if (d > 1e-4 && d < 2 * r) {
      const h = Math.sqrt(r * r - (d / 2) ** 2);
      const nx = -(b.z - a.z) / d;
      const nz = (b.x - a.x) / d;
      for (const s of [1, -1]) options.push({ x: (a.x + b.x) / 2 + nx * s * h, z: (a.z + b.z) / 2 + nz * s * h });
    }
    const ok = (p) => inside(p) && clearOf(p, fighters, CLEAR);
    let best = null;
    for (const p of options) if (ok(p) && (!best || dist(p, pos) < dist(best, pos))) best = p;
    for (let ring = 1; !best && ring <= 30; ring++) {
      for (let k = 0; k < 24; k++) {
        const a2 = (k / 24) * Math.PI * 2;
        const p = { x: pos.x + Math.cos(a2) * ring * 0.1, z: pos.z + Math.sin(a2) * ring * 0.1 };
        if (ok(p) && (!best || dist(p, pos) < dist(best, pos))) best = p;
      }
    }
    return best;
  }

  // Never inside a fighter or the fence. Out of a fighter he moves at most a
  // sprint's step per frame (a fighter walking into him is never faster), except
  // on the first frame after reset(), when he is put clear at once.
  function keepClear(fighters, dt) {
    clampInside(pos);
    if (!fighters || clearOf(pos, fighters, CLEAR)) return;
    const spot = clearSpot(fighters);
    if (!spot) return;
    const dx = spot.x - pos.x;
    const dz = spot.z - pos.z;
    const d = Math.hypot(dx, dz);
    const most = fresh ? Infinity : SPEED.rush * 2 * dt;
    const k = d > most ? most / d : 1;
    pos.x += dx * k;
    pos.z += dz * k;
    // Drop the part of his speed that runs back into the fighters.
    if (d > 1e-6) {
      const into = (vel.x * dx + vel.z * dz) / d;
      if (into < 0) {
        vel.x -= (into * dx) / d;
        vel.z -= (into * dz) / d;
      }
    }
  }

  // Distance from `f` to the segment a to b.
  function segmentDistance(a, b, f) {
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const l2 = ex * ex + ez * ez;
    const t = l2 > 0 ? THREE.MathUtils.clamp(((f.x - a.x) * ex + (f.z - a.z) * ez) / l2, 0, 1) : 0;
    return Math.hypot(a.x + ex * t - f.x, a.z + ez * t - f.z);
  }

  const pathClear = (a, b, fighters) => fighters.every((f) => segmentDistance(a, b, f) >= CLEAR - 0.03);

  // Whether the line a to b passes within CLEAR of the line between the fighters.
  function crossesPair(a, b, [f, g]) {
    for (let k = 0; k <= 16; k++) {
      const t = k / 16;
      if (segmentDistance(f, g, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }) < CLEAR - 0.03) return true;
    }
    return false;
  }

  // Two fighters close together are one obstacle: to reach the far side he
  // walks round the outside of the pair, along a circle about their midpoint,
  // never through the gap between them.
  function orbit(fighters) {
    const [f, g] = fighters;
    const gap = dist(f, g);
    if (gap > 2 * CLEAR + PAIR || segmentDistance(f, g, goal) < CLEAR - 0.03) return null;
    if (segmentDistance(f, g, pos) < CLEAR - 0.03) {
      // Caught between them (a reset mid-fight): step straight out, square to
      // their line, which keeps clear of both, before going round.
      const mid = { x: (f.x + g.x) / 2, z: (f.z + g.z) / 2 };
      const [ex, ez] = gap > 0.05 ? [(g.x - f.x) / gap, (g.z - f.z) / gap] : [axis.x / axisLength, axis.z / axisLength];
      const side = Math.sign((pos.x - mid.x) * -ez + (pos.z - mid.z) * ex)
        || Math.sign((goal.x - mid.x) * -ez + (goal.z - mid.z) * ex) || 1;
      for (const s of [side, -side]) {
        const w = { x: mid.x - ez * s * (CLEAR + 0.5), z: mid.z + ex * s * (CLEAR + 0.5) };
        if (inside(w)) return w;
      }
      return null;
    }
    if (!crossesPair(pos, goal, fighters)) return null;
    const mid = { x: (f.x + g.x) / 2, z: (f.z + g.z) / 2 };
    const from = Math.atan2(pos.z - mid.z, pos.x - mid.x);
    const turn = wrapAngle(Math.atan2(goal.z - mid.z, goal.x - mid.x) - from);
    // Far enough out to pass the fighters' ends; a shorter step (or straight
    // out) when a long one would cut in toward them.
    const reach = gap / 2 + CLEAR;
    for (const way of [Math.sign(turn) || 1, -(Math.sign(turn) || 1)]) {
      for (let r = Math.max(WATCH.near, reach + 0.25); r >= reach + 0.05; r -= 0.1) {
        for (const step of [0.7, 0.45, 0.25, 0]) {
          const a = from + way * step;
          const w = { x: mid.x + Math.cos(a) * r, z: mid.z + Math.sin(a) * r };
          if (inside(w) && clearOf(w, fighters, CLEAR + 0.05) && !crossesPair(pos, w, fighters)) return w;
        }
      }
    }
    return null;
  }

  // The point to head for: the goal itself when the straight line is clear,
  // otherwise a point round the outside of the fighters in the way (two
  // fighters standing close together are walked round, not squeezed between).
  function waypoint(fighters) {
    if (!fighters) return goal;
    const round = orbit(fighters);
    if (round) return round;
    if (pathClear(pos, goal, fighters)) return goal;
    let best = null;
    let fallback = null;
    for (const f of fighters) {
      for (let k = 0; k < DETOUR.steps; k++) {
        const a = (k / DETOUR.steps) * Math.PI * 2;
        const w = { x: f.x + Math.cos(a) * (CLEAR + DETOUR.margin), z: f.z + Math.sin(a) * (CLEAR + DETOUR.margin) };
        if (!inside(w) || !clearOf(w, fighters, CLEAR) || !pathClear(pos, w, fighters)) continue;
        const length = dist(pos, w) + dist(w, goal);
        if (pathClear(w, goal, fighters)) {
          if (!best || length < best.length) best = { w, length };
        } else if (!fallback || dist(w, goal) < fallback.left) fallback = { w, left: dist(w, goal) };
      }
    }
    return best?.w ?? fallback?.w ?? goal;
  }

  function move(dt, speed, fighters) {
    const toward = waypoint(fighters);
    const dx = toward.x - pos.x;
    const dz = toward.z - pos.z;
    const d = Math.hypot(dx, dz);
    // Wanted speed slows near the goal (not near a waypoint on the way), then
    // the real speed eases toward it.
    const left = toward === goal ? d : d + dist(toward, goal);
    const want = d > 0.02 ? Math.min(speed, left * SPEED.ease) / d : 0;
    const k = 1 - Math.exp(-SPEED.accel * dt);
    vel.x += (dx * want - vel.x) * k;
    vel.z += (dz * want - vel.z) * k;
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    keepClear(fighters, dt);
  }

  // Faces `look`, or where he is walking while he covers ground fast.
  function face(dt, look, snap = false) {
    const before = yaw;
    const speed = Math.hypot(vel.x, vel.z);
    const target = speed > HEADING.speed && dist(pos, goal) > HEADING.far
      ? { x: pos.x + vel.x, z: pos.z + vel.z }
      : look;
    if (dist(target, pos) >= 0.05) {
      const want = Math.atan2(target.x - pos.x, target.z - pos.z);
      const turn = wrapAngle(want - yaw);
      yaw = snap ? want : yaw + THREE.MathUtils.clamp(turn * (1 - Math.exp(-dt * 8)), -TURN * dt, TURN * dt);
    }
    yawRate = dt > 0 ? wrapAngle(yaw - before) / dt : 0;
  }

  function place() {
    group.position.set(pos.x, floorY, pos.z);
    group.rotation.set(0, yaw, 0);
    group.updateWorldMatrix(true, false); // the body poses itself from this, this frame
  }

  function reset() {
    pos.x = centre.x;
    pos.z = centre.z;
    vel.x = vel.z = 0;
    goal.x = centre.x;
    goal.z = centre.z;
    watchTurn = 0;
    fresh = true;
    begin('start');
    yaw = Math.atan2(-across.x * fenceSide, -across.z * fenceSide);
    yawRate = 0;
    setPose('start', 0);
    place();
  }

  reset();

  return {
    group,
    ready,
    get loaded() { return loaded; },
    // For checks and previews.
    get pose() { return pose; },
    get act() { return act; },
    get position() { return { x: pos.x, z: pos.z }; },
    get goal() { return { x: goal.x, z: goal.z }; },
    get triangles() { return figure?.triangles ?? 0; },
    // Which body draws him ('kit' or 'baked', null while loading) and its draw calls.
    get figure() { return figure?.kind ?? null; },
    get drawCalls() { return figure?.drawCalls ?? 0; },
    update(dt, view = null) {
      if (disposed) return;
      try {
        lastDt = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
        actTime += lastDt;
        const fighters = readFighters(view);
        const cam = readCamera(view);
        choose(view);
        const { look, pose: next, speed } = plan(view, fighters, cam);
        setPose(next, next.startsWith('wave') ? WAVE * 0.9 : BLEND);
        move(lastDt, speed, fighters);
        if (fighters) fresh = false;
        face(lastDt, look);
        place();
        if (loaded) figure.step(lastDt, { vx: vel.x, vz: vel.z, yaw, yawRate });
      } catch (error) {
        // A bad view must not take the page's frame down with it.
        if (!warned) console.warn(`[referee] update failed: ${error?.message ?? error}`);
        warned = true;
      }
    },
    reset() {
      if (!disposed) reset();
    },
    setVisible(on) {
      shown = Boolean(on);
      group.visible = shown && loaded;
    },
    // Nothing runs on its own (no timers or listeners); this frees what he owns.
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      if (figure) {
        group.remove(figure.object);
        figure.dispose();
      }
      figure = null;
      loaded = false;
    },
  };
}
