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
//   fighters[winner].wrists: { left, right } ({ x, y, z } in the world), optional: at the result his raised hand takes the
//                              winner's nearer wrist, and he stands on a side of the winner to do it
//   roundJustStarted, roundJustEnded,                    true for one frame
//   camera,                    optional: the camera drawing the frame (an
//                              Object3D, or { x, z }); he keeps to its far side
//                              and out of its line to the fighters
// }
// Without fighter positions he keeps to a fixed spot by the fence, facing the
// centre, and still changes pose with the fight.
//
// Where he stands while they fight and on a knockdown, and how he walks round
// them, is worked out in referee-spacing.js: a couple of metres off, never
// between them, out of the camera's line, giving way when they come at him.
// He reads where the fighters are heading from how they moved last frames.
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
import {
  SPACING, besideSpot, cameraAhead, cameraSide, countSpot, dist, downedBody, gapSpot, segmentDistance, segmentsDistance, waypoint, watchSpot,
} from './referee-spacing.js';

const MODELS = ['Character_Male_36', 'Character_Male_40', 'Character_Male_34'];
const CLEAR = 0.9; // closest he ever comes to a standing fighter's centre (bodies touching)
// m/s, and m/s per s. giveWay: when the fight comes at him; step: stepping in on a knockdown; run: hurrying
// across the cage to one (a run, so he is beside the fallen fighter inside three seconds from anywhere).
const SPEED = { walk: 1.6, step: 2.6, giveWay: 2.6, rush: 3.4, run: 4.0, accel: 8, ease: 3, easeCount: 12 };
const GIVE = 0.9; // inside SPACING.room + this, a standing fighter pushes him straight off
const TURN = 4.5; // radians per second at most
const TURN_SMOOTH = 0.12; // seconds: the facing settles on its target like a critically damped spring (no jerk, no overshoot)
const BLEND = 0.18; // seconds to blend between poses
const WAVE = 0.34; // seconds per half wave
const START = [['start', 0.4], ['chop', 0.35], ['start', 0.45]]; // the opening gesture
const START_SECONDS = START.reduce((sum, [, seconds]) => sum + seconds, 0);
const START_LATE = 2.2; // seconds to reach the centre before the gesture is dropped
const START_CLOSE = 2.6; // a fighter this near the centre is already fighting
const PAIR = 1.2; // fighters closer than 2 * CLEAR + PAIR are walked round as one
const SEPARATE_HOLD = 1.6; // seconds in the centre at the bell before he walks off
const HEADING = { speed: 1.2, far: 2.5, keep: 0.75 }; // faster than this (m/s), with the goal further than this (m), he faces where he walks, until he is under `keep` of both
const TRACK = 0.12; // seconds over which the fighters' speeds are smoothed
const BACK_OFF = 2.5; // metres the standing fighter backs off to from a downed one (the fight's KNOCKDOWN.backOff)
const RETHINK = 0.05; // seconds between choosing a new spot while they fight or on a knockdown
const HEIGHT = 1.78; // metres, the character body
const HOLD_TURN = (55 * Math.PI) / 180; // at the result, the winner is at least this far round to the side of the hand that holds him

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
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
  // The bounds sit 0.2 m inside the fence; he keeps SPACING.fence off it.
  const limit = arena.bounds.inradius + 0.2 - SPACING.fence;
  const cage = { centre, radius: limit };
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
  let yawVelocity = 0; // rad/s, the spring's speed
  let heading = false; // facing where he walks rather than at the fight
  let fenceSide = 1;
  let watchSide = 0; // which side of the fighters' line he keeps to; 0 picks anew
  let countSide = 0;
  let counting = null; // the downed fighter he is counting over (0 or 1) during a knockdown
  let countGoal = null; // the spot he chose to count from, so he sticks to it
  // A fighter who is down, from the frame he goes down: the way he fell (away from the other one), fixed then,
  // and the seconds since, for how far he has landed. null while he stands.
  const fallen = [null, null];
  let seen = null; // the fighters last frame, for their speeds
  const fighterVel = [{ x: 0, z: 0 }, { x: 0, z: 0 }];
  let ahead = null; // where the fighters will be SPACING.ahead from now
  let rethink = 0; // seconds until the spot is chosen again
  let startClose = false; // a fighter was near the centre when the round started
  let fresh = true; // the first update after reset() may move him clear at once
  let hold = null; // { side, point }: the winner's wrist his raised hand takes this frame
  let holdArm = null; // the hand he raises at the result, kept for the act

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
      setReach: (side, point) => body.setReach(side, point),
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

  function fenceSpot(cam) {
    if (cam) {
      // The neutral side away from the camera, unless it is nearly square-on.
      const s = cameraSide(cam, centre, { x: centre.x + across.x, z: centre.z + across.z });
      if (Math.abs(s) > 0.2) fenceSide = s > 0 ? -1 : 1;
    }
    const r = limit * 0.96;
    return { x: centre.x + across.x * fenceSide * r, z: centre.z + across.z * fenceSide * r };
  }

  // While they fight: a watch spot from referee-spacing.js, kept on one side
  // of the fighters' line (picked away from the camera at the start of the
  // act) and steady (he weighs staying where he is and where he was going).
  function watchFor(fighters, cam) {
    if (rethink > 0 && actTime > lastDt + 1e-9) return { ...goal };
    rethink = RETHINK;
    const keep = act === 'observe' && actTime > lastDt + 1e-9 ? [{ ...pos }, { ...goal }] : [{ ...pos }];
    const camera = cam ? [cam, cameraAhead(cam, fighters, centre) ?? cam] : null;
    // The way he is going: his speed, and the way to the spot he chose last.
    const togo = dist(pos, goal);
    const lead = act === 'observe' && togo > 0.5 ? 1.5 / togo : 0;
    const moving = { x: vel.x + (goal.x - pos.x) * lead, z: vel.z + (goal.z - pos.z) * lead };
    const found = watchSpot({ fighters, ahead, camera, from: pos, moving, keep, side: watchSide, commit: act === 'observe' && actTime > lastDt + 1e-9 ? { ...goal } : null, cage });
    watchSide = found.side;
    return found.spot;
  }

  // A knockdown, or the count over a knockout: beside the downed fighter's
  // upper body, away from the one still up (referee-spacing.js).
  function countFor(fighters, down, cam) {
    if (rethink > 0 && actTime > lastDt + 1e-9) return { ...goal };
    rethink = RETHINK * 2; // the dearest of them: a tenth of a second between choices
    const keep = actTime > lastDt + 1e-9 ? [{ ...pos }, { ...goal }] : [];
    const camera = cam ? [cam, cameraAhead(cam, fighters, centre) ?? cam] : null;
    const found = countSpot({ fighters, down, fall: fallen[down].fall, ahead, retreat: retreatOf(fighters, down), camera, from: pos, keep, side: countSide, commit: countGoal, cage });
    countSide = found.side;
    countGoal = found.spot;
    return found.spot;
  }

  // The downed fighters' bodies, as far as they have landed (`due`: where they will lie, or as they are now).
  function lying(fighters, due) {
    return fighters.map((f, i) => (f.down && fallen[i]
      ? downedBody(f, fallen[i].fall, due ? 1 : smooth(Math.min(1, fallen[i].t / SPACING.fall))) : null));
  }

  // Near both of them but on neither (spacing's gapSpot), steady between frames like the others.
  function gapFor(fighters, cam) {
    if (rethink > 0 && actTime > lastDt + 1e-9) return { ...goal };
    rethink = RETHINK;
    const camera = cam ? [cam, cameraAhead(cam, fighters, centre) ?? cam] : null;
    const keep = actTime > lastDt + 1e-9 ? [{ ...pos }, { ...goal }] : [];
    return gapSpot({ fighters, bodies: lying(fighters, true), camera, from: pos, keep, cage }).spot;
  }

  // Beside the winner, both facing the camera (or the centre), on a side of him with room, off the loser. Returns the
  // spot, the way to face and the arm: his hand toward the winner, which takes the winner's wrist when the fight
  // reports where it is.
  function besideFor(fighters, winner, cam) {
    const w = fighters[winner];
    const l = fighters[1 - winner];
    const gap = dist(w, l);
    const ahead = gap > 0.3 ? { x: (l.x - w.x) / gap, z: (l.z - w.z) / gap } : null; // the winner faces the loser
    let fx;
    let fz;
    if (cam && dist(cam, w) > 0.5) [fx, fz] = [cam.x - w.x, cam.z - w.z];
    else if (dist(centre, w) > 0.6) [fx, fz] = [centre.x - w.x, centre.z - w.z];
    else [fx, fz] = [-across.x * fenceSide, -across.z * fenceSide];
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl;
    fz /= fl;
    const { spot } = besideSpot({ fighters, winner, bodies: lying(fighters, true), face: { x: fx, z: fz }, ahead, camera: cam, from: pos, cage });
    // The winner's wrist on his side of him (his left is (ahead.z, -ahead.x)), where his hand rests at 0.3 m off him,
    // and which of the referee's hands is toward it: his left in the world, facing (fx, fz), is (fz, -fx).
    let wrist = null;
    let target = w;
    if (ahead) {
      const sign = (spot.x - w.x) * ahead.z + (spot.z - w.z) * -ahead.x >= 0 ? 1 : -1;
      wrist = sign > 0 ? 'left' : 'right';
      target = { x: w.x + ahead.z * sign * 0.3, z: w.z - ahead.x * sign * 0.3 };
    }
    const left = (target.x - spot.x) * fz + (target.z - spot.z) * -fx;
    if (!holdArm || Math.abs(left) > 0.15) holdArm = left > 0 ? 'raiseLeft' : 'raiseRight'; // dead ahead of him, he does not flip hands
    // Facing the camera, with the shoulder of that hand turned in toward the winner as far as it takes to reach him
    // (a turn of up to HOLD_TURN from the camera; his arm is 0.48 m long).
    const toward = Math.atan2(w.x - spot.x, w.z - spot.z); // yaw angles: a yaw plus a quarter turn is his left
    const bearing = wrapAngle(toward - Math.atan2(fx, fz)); // the winner's, positive on his left
    const turned = holdArm === 'raiseLeft' ? Math.max(bearing, HOLD_TURN) : Math.min(bearing, -HOLD_TURN);
    const yawTo = toward - turned;
    return { spot, face: { x: spot.x + Math.sin(yawTo), z: spot.z + Math.cos(yawTo) }, arm: holdArm, wrist };
  }

  // The winner's wrist his raised hand takes (the one on his side of the winner), or null when the fight does not say
  // where it is.
  function wristFor(winner, arm, side) {
    const wrists = winner?.wrists;
    if (!wrists || !wrists.left || !wrists.right) return null;
    const point = wrists[side ?? (dist(pos, wrists.left) <= dist(pos, wrists.right) ? 'left' : 'right')];
    return Number.isFinite(point.x + point.y + point.z) ? { side: arm === 'raiseLeft' ? 'Left' : 'Right', point } : null;
  }

  // ---- acts ----
  function begin(next) {
    act = next;
    actTime = 0;
    held = 0;
    rethink = 0;
    watchSide = 0; // the side is picked anew (away from the camera) once per act
    countSide = 0;
    counting = null;
    countGoal = null;
    holdArm = null;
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
    let ease = SPEED.ease;
    const go = (p) => { goal.x = p.x; goal.z = p.z; };
    hold = null;
    const atGoal = () => dist(pos, goal) < 0.25;

    switch (act) {
      case 'start': {
        // Hurries to the centre (or beside it, when a fighter is standing on
        // it), then plays the gesture once. If he is late, or the fighters
        // come in toward the middle, the gesture is dropped (or cut short).
        speed = SPEED.rush;
        const near = fighters && fighters.some((f) => dist(f, centre) < CLEAR + 0.05);
        go(near ? gapFor(fighters, cam) : centre);
        // Face across the cage, toward the camera when it is known.
        const s = cam ? (cameraSide(cam, centre, { x: centre.x + across.x, z: centre.z + across.z }) >= 0 ? 1 : -1) : -fenceSide;
        look = { x: centre.x + across.x * s * 3, z: centre.z + across.z * s * 3 };
        const close = fighters ? fighters.some((f) => dist(f, centre) < START_CLOSE) : false;
        if (actTime <= lastDt + 1e-9) startClose = close;
        if ((close && !startClose) || (held === 0 && actTime > START_LATE)) {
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
          go(watchFor(fighters, cam));
          look = { x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 };
          // The fight coming his way: he gives ground at a quicker step.
          if (crowded(fighters, [0, 1], SPACING.room + SPACING.spare + 0.2)) speed = SPEED.giveWay;
        } else go(fenceSpot(cam));
        break;
      case 'knockdown': {
        next = 'watch';
        const down = fighterIndex(view?.knockdown?.fighter) ?? (downIndex(1) ? 1 : 0);
        counting = fighters && fallen[down] ? down : null;
        if (counting !== null) {
          go(countFor(fighters, down, cam));
          look = fighters[down]; // his hips are over his root
          // Hurrying in from across the cage (round the fighter still up, if
          // need be), stepping in the last metres.
          speed = dist(pos, goal) > 2 ? SPEED.run
            : crowded(fighters, [1 - down], SPACING.room + 0.3) ? SPEED.giveWay : SPEED.step;
          ease = SPEED.easeCount;
        } else go(fenceSpot(cam));
        break;
      }
      case 'ko': {
        // He steps in beside the loser, as for a count, and stops the fight.
        speed = SPEED.run;
        next = Math.floor(actTime / WAVE) % 2 === 0 ? 'waveCross' : 'waveOpen';
        const winner = fighterIndex(view?.winner) ?? (downIndex(1) ? 0 : downIndex(0) ? 1 : null);
        const loser = winner !== null ? 1 - winner : null;
        if (fighters && loser !== null && fallen[loser]) {
          go(countFor(fighters, loser, cam));
          // The signal is for the crowd: he faces the camera when it is known, otherwise the loser.
          look = cam ?? fighters[loser];
        } else if (fighters) {
          go(gapFor(fighters, cam));
          look = cam ?? { x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 };
        } else go(fenceSpot(cam));
        break;
      }
      case 'over': {
        const winner = fighterIndex(view?.winner);
        if (winner !== null) {
          if (fighters) {
            const { spot, face, arm, wrist } = besideFor(fighters, winner, cam);
            go(spot);
            look = face;
            next = atGoal() || dist(pos, goal) < 0.6 ? arm : 'stand';
            if (next === arm) hold = wristFor(fighters[winner], arm, wrist);
          } else {
            go(fenceSpot(cam));
            next = 'raiseRight';
          }
        } else {
          next = 'draw';
          if (fighters) {
            go(gapFor(fighters, cam));
            look = cam ?? { x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 };
          } else go(fenceSpot(cam));
        }
        break;
      }
      case 'separate': {
        next = 'separate';
        if (fighters) {
          // He steps in near them, on neither: a spot that is clear of both already.
          go(gapFor(fighters, cam));
          look = { x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 };
          if (dist(pos, goal) < 0.4 || actTime > 2.5) held += lastDt;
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
    return { look, pose: next, speed, ease };
  }

  // ---- moving ----
  let lastDt = 0;
  let warned = false;

  // What he keeps clear of, as discs ({ a, r }) and capsules ({ a, b, r }):
  // `hard`, the bodies he is never inside (pushed out if one walks into him),
  // `path`, what he walks round on the way to his spot (the fighters, where
  // they are heading and, while they fight, the camera's lines to them), and
  // `now`, the fighters alone, for when that leaves him no way at all. A
  // downed fighter is the five capsules of his hull, fatter by a margin.
  const hullOf = (body, margin) => body.hull.map((h) => ({ a: h.a, b: h.b, r: h.r + margin }));

  function bodies(fighters, cam) {
    if (!fighters) return { hard: [], path: [], tight: [], now: [] };
    const [a, b] = fighters;
    // Giving way comes before keeping out of the picture.
    const pressed = crowded(fighters, [0, 1], SPACING.room + SPACING.spare + 0.2);
    const sight = (list) => (cam && !pressed ? list.map((f) => ({ a: cam, b: f, r: SPACING.sight - 0.1, soft: true })) : []);
    const landing = lying(fighters, false); // where they are now: it only shoves him as it falls
    const landed = lying(fighters, true); // where they will lie: he walks round that
    if (act === 'knockdown' && counting !== null && landed[counting]) {
      // The fighter still up keeps his room; the downed one is a body on the mat, walked round.
      const up = fighters[1 - counting];
      const now = [{ a: up, r: SPACING.pass }, ...hullOf(landed[counting], 0.5)];
      // He backs off from the downed one: the way he backs is his too, so the
      // referee goes round the side of it he is on, not round the end of it
      // that the fighter is backing toward.
      const path = [...now, { a: up, b: retreatOf(fighters, counting), r: SPACING.pass, soft: true }];
      // Where that leaves no way (he is in the pocket by the downed fighter's feet), a tighter way past the
      // feet and the fighter still up: a step off the body, a metre and a quarter off him.
      const tight = [{ a: up, b: retreatOf(fighters, counting), r: SPACING.room - 0.25 }, ...hullOf(landed[counting], 0.3)];
      return { hard: [{ a: up, r: CLEAR }, ...hullOf(landing[counting], 0.3)], path, tight, now };
    }
    const hard = fighters.flatMap((f, i) => (landing[i] ? hullOf(landing[i], 0.3) : [{ a: f, r: CLEAR }]));
    if (act === 'observe') {
      // The pair and the line between them are one obstacle: round the
      // outside, never between them, now and where they are heading.
      const now = [{ a, b, r: SPACING.room }];
      const path = [...now, ...(ahead ? [{ a: ahead[0], b: ahead[1], r: SPACING.room, soft: true }] : []), ...sight([a, b])];
      return { hard, path, tight: path, now };
    }
    // Stopping the fight and the result: the standing fighters keep their room, bodies keep theirs.
    const room = act === 'start' ? CLEAR : SPACING.room;
    const path = fighters.flatMap((f, i) => (landed[i] ? hullOf(landed[i], 0.5) : [{ a: f, r: room }]));
    if (!landed[0] && !landed[1] && dist(a, b) < 2 * CLEAR + PAIR) path.push({ a, b, r: room }); // walked round as one, not squeezed between
    return { hard, path, tight: path, now: path };
  }

  // On a knockdown, where the fighter still standing backs off to: BACK_OFF
  // from the downed one, straight away from him, inside the fence.
  function retreatOf(fighters, down) {
    const up = fighters[1 - down];
    const downed = fighters[down];
    const gap = dist(up, downed);
    const back = gap > 0.05 ? Math.max(0, BACK_OFF - gap) / gap : 0;
    return clampInside({ x: up.x + (up.x - downed.x) * back, z: up.z + (up.z - downed.z) * back });
  }

  const outside = (p, list) => list.every((o) => segmentDistance(o.a, o.b ?? o.a, p) >= o.r);

  // The nearest spot inside the fence and outside every body that he gets to
  // without going through one: straight out of the one he is in, where two
  // of them meet, along the fence when he is backed onto it, or failing
  // those the nearest free point on rings round him. Of two as near, the one
  // toward his goal.
  function clearSpot(hard) {
    let best = null;
    const now = hard.map((o) => segmentDistance(o.a, o.b ?? o.a, pos));
    const ok = (p) => inside(p) && outside(p, hard)
      && hard.every((o, i) => segmentsDistance(pos, p, o.a, o.b ?? o.a) >= Math.min(o.r, now[i]) - 0.05);
    const better = (p) => !best || dist(p, pos) < dist(best, pos) - 1e-6
      || (Math.abs(dist(p, pos) - dist(best, pos)) <= 1e-6 && dist(p, goal) < dist(best, goal));
    const discs = hard.filter((o) => !o.b);
    for (let i = 0; i < discs.length; i++) {
      for (let j = i + 1; j < discs.length; j++) {
        const [a, b] = [discs[i].a, discs[j].a];
        const r = Math.max(discs[i].r, discs[j].r) + 0.004;
        const d = dist(a, b);
        if (d < 1e-4 || d >= 2 * r) continue;
        const h = Math.sqrt(r * r - (d / 2) ** 2);
        const nx = -(b.z - a.z) / d;
        const nz = (b.x - a.x) / d;
        for (const s of [1, -1]) {
          const p = { x: (a.x + b.x) / 2 + nx * s * h, z: (a.z + b.z) / 2 + nz * s * h };
          if (ok(p) && better(p)) best = p;
        }
      }
    }
    for (const o of hard) {
      const b = o.b ?? o.a;
      const ex = b.x - o.a.x;
      const ez = b.z - o.a.z;
      const l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? THREE.MathUtils.clamp(((pos.x - o.a.x) * ex + (pos.z - o.a.z) * ez) / l2, 0, 1) : 0;
      const q = { x: o.a.x + ex * t, z: o.a.z + ez * t };
      const d = dist(pos, q);
      const ux = d > 1e-4 ? (pos.x - q.x) / d : across.x;
      const uz = d > 1e-4 ? (pos.z - q.z) / d : across.z;
      const p = { x: q.x + ux * (o.r + 0.004), z: q.z + uz * (o.r + 0.004) };
      if (ok(p) && better(p)) best = p;
    }
    const out = dist(pos, centre);
    if (!best && out > limit - 0.3) {
      const angle = Math.atan2(pos.z - centre.z, pos.x - centre.x);
      for (let k = 1; !best && k <= 40; k++) {
        for (const s of [1, -1]) {
          const a2 = angle + s * k * 0.04;
          const p = { x: centre.x + Math.cos(a2) * out, z: centre.z + Math.sin(a2) * out };
          if (ok(p) && better(p)) best = p;
        }
      }
    }
    for (let ring = 1; !best && ring <= 30; ring++) {
      for (let k = 0; k < 24; k++) {
        const a2 = (k / 24) * Math.PI * 2;
        const p = { x: pos.x + Math.cos(a2) * ring * 0.1, z: pos.z + Math.sin(a2) * ring * 0.1 };
        if (ok(p) && better(p)) best = p;
      }
    }
    return best;
  }

  // Never inside a body or the fence. Out of a body he moves at most a quick
  // step per frame, except on the first frame after reset(), when he is put
  // clear at once. At the fence the part of his speed that runs into it goes.
  function keepClear(hard, dt) {
    const out = dist(pos, centre);
    if (out > limit) {
      const ux = (pos.x - centre.x) / out;
      const uz = (pos.z - centre.z) / out;
      const into = vel.x * ux + vel.z * uz;
      if (into > 0) {
        vel.x -= into * ux;
        vel.z -= into * uz;
      }
      clampInside(pos);
    }
    if (outside(pos, hard)) return;
    const spot = clearSpot(hard);
    if (!spot) return;
    const dx = spot.x - pos.x;
    const dz = spot.z - pos.z;
    const d = Math.hypot(dx, dz);
    const most = fresh ? Infinity : SPEED.rush * 1.5 * dt;
    const k = d > most ? most / d : 1;
    pos.x += dx * k;
    pos.z += dz * k;
    // Drop the part of his speed that runs back into the bodies.
    if (d > 1e-6) {
      const into = (vel.x * dx + vel.z * dz) / d;
      if (into < 0) {
        vel.x -= (into * dx) / d;
        vel.z -= (into * dz) / d;
      }
    }
  }

  // Whether one of the fighters `which` (indices) is standing nearer than
  // `gap`, now or where he is heading.
  function crowded(fighters, which, gap) {
    return which.some((i) => !fighters[i].down
      && (dist(pos, fighters[i]) < gap || (ahead && dist(pos, ahead[i]) < gap)));
  }

  // The fighters' speeds, smoothed over TRACK, and where that takes them
  // SPACING.ahead from now. A jump (a reset, a new round) is no speed.
  function track(fighters, dt) {
    if (!fighters) {
      seen = null;
      ahead = null;
    }
    if (!fighters || dt <= 0) return;
    const k = 1 - Math.exp(-dt / TRACK);
    fighters.forEach((f, i) => {
      const v = fighterVel[i];
      let vx = seen ? (f.x - seen[i].x) / dt : 0;
      let vz = seen ? (f.z - seen[i].z) / dt : 0;
      if (Math.hypot(vx, vz) > 8) vx = vz = 0;
      v.x += (vx - v.x) * k;
      v.z += (vz - v.z) * k;
      if (!seen) v.x = v.z = 0;
    });
    seen = fighters.map((f) => ({ x: f.x, z: f.z }));
    ahead = fighters.map((f, i) => (f.down ? { x: f.x, z: f.z }
      : { x: f.x + fighterVel[i].x * SPACING.ahead, z: f.z + fighterVel[i].z * SPACING.ahead }));
  }

  // Which fighters are down, the way each fell (away from the other one, fixed when he went down) and for how long.
  function trackDown(fighters, dt) {
    for (let i = 0; i < 2; i++) {
      const f = fighters?.[i];
      if (!f?.down) {
        fallen[i] = null;
      } else if (fallen[i]) {
        fallen[i].t += dt;
      } else {
        const other = fighters[1 - i];
        const l = dist(f, other);
        const out = dist(f, centre);
        const fall = l > 0.05 ? { x: (f.x - other.x) / l, z: (f.z - other.z) / l }
          : out > 0.05 ? { x: (f.x - centre.x) / out, z: (f.z - centre.z) / out } : { x: across.x, z: across.z };
        fallen[i] = { fall, t: 0 };
      }
    }
  }

  // What pushes him off when it comes at him, as [from, to] lines (a point when from and to are the same one):
  // the fight and where it is heading while they fight, the fighter still up and the way he backs on a
  // knockdown, the fighters standing at the bell and at a knockout.
  function pushers(fighters) {
    const standing = [0, 1].filter((i) => !fighters[i].down);
    if (act === 'observe') return [[fighters[0], fighters[1]], ...(ahead ? [[ahead[0], ahead[1]]] : [])];
    if (act === 'knockdown' && counting !== null) {
      return [[fighters[1 - counting], retreatOf(fighters, counting)]];
    }
    if (act === 'separate' || act === 'ko') return standing.flatMap((i) => [[fighters[i], fighters[i]], ...(ahead ? [[ahead[i], ahead[i]]] : [])]);
    return [];
  }

  function move(dt, speed, fighters, cam, ease = SPEED.ease) {
    const { hard, path, tight, now } = bodies(fighters, cam);
    const start = { x: pos.x, z: pos.z };
    // A way round everything; failing that a tighter way past the bodies;
    // failing that a way round the fighters and bodies as they are now (where
    // they are heading and the camera's lines are only guesses and wishes);
    // failing that a step that gets him nearer round everything (the way may
    // open up as he goes), or round the fighters alone; failing that as far
    // as he can get.
    const deep = act === 'knockdown' || act === 'ko'; // a long way round the body and the fighter still up is worth searching for
    const toward = waypoint(pos, goal, path, cage, false, deep)
      ?? (tight === path ? null : waypoint(pos, goal, tight, cage, false, deep))
      ?? (now === path ? null : waypoint(pos, goal, now, cage, false, deep))
      ?? waypoint(pos, goal, path, cage) ?? waypoint(pos, goal, now, cage) ?? pos;
    const dx = toward.x - pos.x;
    const dz = toward.z - pos.z;
    const d = Math.hypot(dx, dz);
    // Wanted speed slows near the goal (not near a waypoint on the way), then
    // the real speed eases toward it.
    const left = toward === goal ? d : d + dist(toward, goal);
    const want = d > 0.02 ? Math.min(speed, left * ease) / d : 0;
    let wx = dx * want;
    let wz = dz * want;
    // The fight (or where it is heading) nearer than SPACING.room + GIVE
    // pushes him straight off, the harder the nearer: he gives way. While they
    // fight that is off the line between the two of them (so caught between
    // them he steps out sideways, not toward one of them); on a knockdown,
    // off the fighter still standing and the way he is backing. Inside
    // SPACING.room he hurries.
    let fast = Math.max(speed, SPEED.giveWay);
    const pairs = fighters ? pushers(fighters) : [];
    if (pairs.length) {
      for (const [a, b = a] of pairs) {
        const ex = b.x - a.x;
        const ez = b.z - a.z;
        const l2 = ex * ex + ez * ez;
        const t = l2 > 0 ? THREE.MathUtils.clamp(((pos.x - a.x) * ex + (pos.z - a.z) * ez) / l2, 0, 1) : 0;
        const q = { x: a.x + ex * t, z: a.z + ez * t };
        const gap = dist(pos, q);
        const edge = act === 'knockdown' ? SPACING.pass + 0.1 : SPACING.room + GIVE; // on a knockdown the fighter still up backs away: he only needs room to run past
        if (gap >= edge) continue;
        if (gap < SPACING.room) fast = SPEED.rush;
        // Exactly on their line: out the side he was going to anyway.
        const [ux, uz] = gap > 1e-4 ? [(pos.x - q.x) / gap, (pos.z - q.z) / gap]
          : l2 > 0 ? [-ez / Math.sqrt(l2), ex / Math.sqrt(l2)] : [across.x, across.z];
        const push = Math.min(1.5, (edge - gap) / GIVE) * SPEED.giveWay;
        wx += ux * push;
        wz += uz * push;
      }
      // Backed onto the fence he gives way along it instead, toward the side
      // he is already going, or else away from the nearer fighter.
      const out = dist(pos, centre);
      if (out > limit - 0.15 && out > 1e-6) {
        const ux = (pos.x - centre.x) / out;
        const uz = (pos.z - centre.z) / out;
        const into = wx * ux + wz * uz;
        if (into > 0) {
          wx -= into * ux;
          wz -= into * uz;
          let tx = -uz;
          let tz = ux;
          const near = dist(pos, fighters[0]) < dist(pos, fighters[1]) ? fighters[0] : fighters[1];
          // The way along the fence that gets him past the end of what is coming at him in the shorter run.
          const ends = pairs.flatMap(([a, b = a]) => [a, b]);
          const need = (sign) => Math.max(...ends.map((e) => ((e.x - pos.x) * tx + (e.z - pos.z) * tz) * sign));
          const gain = need(-1) - need(1); // positive: the run to the + side is the shorter
          const pick = Math.abs(gain) > 1.0 ? gain : (wx * tx + wz * tz) || ((pos.x - near.x) * tx + (pos.z - near.z) * tz) || 1;
          if (pick < 0) [tx, tz] = [-tx, -tz];
          wx += tx * into;
          wz += tz * into;
        }
      }
      const s = Math.hypot(wx, wz);
      if (s > fast) {
        wx *= fast / s;
        wz *= fast / s;
      }
    }
    const k = 1 - Math.exp(-SPEED.accel * dt);
    vel.x += (wx - vel.x) * k;
    vel.z += (wz - vel.z) * k;
    // He slows into the fence rather than stopping dead on it.
    const fromCentre = dist(pos, centre);
    if (fromCentre > 1e-6) {
      const ux = (pos.x - centre.x) / fromCentre;
      const uz = (pos.z - centre.z) / fromCentre;
      const outward = vel.x * ux + vel.z * uz;
      const most = Math.max(0, limit - fromCentre) * 5;
      if (outward > most) {
        vel.x -= (outward - most) * ux;
        vel.z -= (outward - most) * uz;
      }
    }
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    keepClear(hard, dt);
    // However hard he is shoved, he never moves faster than a run: no jumps.
    const step = dist(pos, start);
    const most = SPEED.run * 1.1 * dt;
    if (!fresh && step > most) {
      pos.x = start.x + ((pos.x - start.x) * most) / step;
      pos.z = start.z + ((pos.z - start.z) * most) / step;
    }
  }

  // Faces `look`, or where he is walking while he covers ground fast. The switch between the two has a margin
  // (a speed or a distance hovering at its threshold would flip his facing every few frames), and the turn is a
  // critically damped spring with a top speed, so the body never starts or stops turning in a single frame.
  function face(dt, look, snap = false) {
    const before = yaw;
    const speed = Math.hypot(vel.x, vel.z);
    const far = dist(pos, goal);
    heading = heading ? speed > HEADING.speed * HEADING.keep && far > HEADING.far * HEADING.keep : speed > HEADING.speed && far > HEADING.far;
    const target = heading ? { x: pos.x + vel.x, z: pos.z + vel.z } : look;
    if (dist(target, pos) >= 0.05) {
      const want = Math.atan2(target.x - pos.x, target.z - pos.z);
      const turn = wrapAngle(want - yaw);
      if (snap) {
        yaw = want;
        yawVelocity = 0;
      } else if (dt > 0) {
        // Smooth damping: the same step at any frame rate.
        const omega = 2 / TURN_SMOOTH;
        const x = omega * dt;
        const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
        const reach = TURN * TURN_SMOOTH;
        const change = THREE.MathUtils.clamp(-turn, -reach, reach);
        const temp = (yawVelocity + omega * change) * dt;
        yawVelocity = (yawVelocity - omega * temp) * decay;
        let step = -change + (change + temp) * decay; // how far he turns this frame
        if (turn !== 0 && (turn > 0) === (step > turn)) {
          step = turn; // arrived: no overshoot
          yawVelocity = 0;
        }
        yaw += step;
      }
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
    fresh = true;
    seen = null;
    ahead = null;
    fallen[0] = fallen[1] = null;
    begin('start');
    yaw = Math.atan2(-across.x * fenceSide, -across.z * fenceSide);
    yawRate = 0;
    yawVelocity = 0;
    heading = false;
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
        rethink -= lastDt;
        const fighters = readFighters(view);
        const cam = readCamera(view);
        track(fighters, lastDt);
        trackDown(fighters, lastDt);
        choose(view);
        const { look, pose: next, speed, ease } = plan(view, fighters, cam);
        setPose(next, next.startsWith('wave') ? WAVE * 0.9 : BLEND);
        move(lastDt, speed, fighters, cam, ease);
        if (fighters) fresh = false;
        face(lastDt, look);
        place();
        if (loaded) {
          figure.setReach?.(hold?.side ?? null, hold?.point ?? null);
          figure.step(lastDt, { vx: vel.x, vz: vel.z, yaw, yawRate });
        }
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
