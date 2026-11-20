// The referee in the cage, driven by a scripted fight: two plain capsules
// stand in for the fighters and walk a fixed timeline of views.
//
// Extra URL options:
//   &show=<step>        play the timeline up to that step and hold still there:
//                       start, chop, fight, knockdown, getup, separate, break,
//                       roundstart, ko, over, draw
//   &at=12.5            the same, at a time in seconds
//   &tier=high | medium | lite
//   &positions=off      the view carries no fighter positions
//   &referee=off        no referee, to measure what he adds
//   &camhint=off        do not tell him where the camera is
//   &gallery=on         every pose side by side on the floor instead
// Without &show or &at the timeline loops.

import { buildOctagon } from '../../../src/arena/octagon.js';
import { mergeStatic } from '../../../src/arena/merge-static.js';
import { createReferee } from '../../../src/arena/referee.js';
import { SPACING } from '../../../src/arena/referee-spacing.js';
import { bakeReferee } from '../../../src/arena/referee-poses.js';
import { loadCharacter } from '../../../src/arena/people-bake.js';
import { TIERS } from '../../../src/quality.js';

const STEP = 1 / 30;
const CAMERA = { position: [0, 5.4, 6.6], target: [0, 1.5, 0] };
const LENGTH = 42;
// Seconds into the timeline where each step is shown.
const SHOW = {
  start: 0.3, chop: 0.6, fight: 7, knockdown: 12.5, getup: 16, separate: 18.9, break: 23,
  roundstart: 25.85, ko: 31.5, over: 36.5, draw: 40.5,
};

// The scripted fight: where the fighters are and what the page would say.
function script(t, spawns, centre) {
  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k });
  const angle0 = Math.atan2(spawns[0].z - centre.z, spawns[0].x - centre.x);
  const circling = (time, radius = 0.8) => {
    const a = angle0 + 0.45 * time;
    return [
      { x: centre.x + Math.cos(a) * radius, z: centre.z + Math.sin(a) * radius, down: false },
      { x: centre.x - Math.cos(a) * radius, z: centre.z - Math.sin(a) * radius, down: false },
    ];
  };
  // Wait in the corners while the referee starts the round, then walk in
  // over `walk` seconds.
  const round = (time, wait = 1.6, walk = 2.5) => {
    if (time < wait) return spawns.map((p) => ({ x: p.x, z: p.z, down: false }));
    if (time >= wait + walk) return circling(time - wait - walk);
    const to = circling(0);
    return to.map((p, i) => ({ ...lerp(spawns[i], p, (time - wait) / walk), down: false }));
  };
  const view = { phase: 'fight', fighters: null, knockdown: null, winner: null, roundJustStarted: false, roundJustEnded: false };
  if (t < 10) view.fighters = round(t);
  else if (t < 14) {
    view.phase = 'knockdown';
    view.knockdown = { fighter: 1 };
    view.fighters = round(10);
    view.fighters[1].down = true;
  } else if (t < 18) {
    view.fighters = round(10 + (t - 14));
  } else if (t < 24) {
    // The bell: they back off toward their corners.
    view.phase = 'break';
    const from = round(14);
    const k = Math.min(1, (t - 18) / 3);
    view.fighters = from.map((p, i) => ({ ...lerp(p, spawns[i], k), down: false }));
  } else if (t < 30) {
    view.fighters = round(t - 24);
  } else if (t < 33) {
    view.phase = 'ko';
    view.winner = 0;
    view.fighters = round(6);
    view.fighters[1].down = true;
  } else if (t < 38) {
    view.phase = 'over';
    view.winner = 0;
    view.fighters = round(6);
    view.fighters[1].down = true;
  } else {
    view.phase = 'over';
    view.fighters = round(3);
  }
  return view;
}

// Every pose in a row, facing the camera, for judging the shapes.
async function gallery(THREE) {
  const character = await loadCharacter('Character_Male_36');
  const { poses, texture: map } = bakeReferee(character);
  const material = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.82 });
  const group = new THREE.Group();
  const names = Object.keys(poses);
  names.forEach((name, i) => {
    const mesh = new THREE.Mesh(poses[name], material);
    mesh.position.x = (i - (names.length - 1) / 2) * 1.05;
    mesh.rotation.y = i % 2 ? 0.5 : 0;
    group.add(mesh);
  });
  console.info(`[preview] gallery: ${names.join(', ')}`);
  return { object: group, camera: { position: [0, 1.3, 7.5], target: [0, 1, 0] } };
}

export async function build({ THREE, config, materials }) {
  const params = new URLSearchParams(window.location.search);
  if (params.get('gallery') === 'on') return gallery(THREE);
  const tier = TIERS[params.get('tier')] ?? TIERS.high;
  const cage = buildOctagon(config, materials);
  mergeStatic(cage.group);
  for (const material of Object.values(cage.glow ?? {})) material.emissiveIntensity = material.userData.intensity.fight;
  const arena = { bounds: cage.bounds, spawnPoints: cage.spawnPoints, corners: cage.corners };
  const { floorY } = arena.bounds;
  const spawns = [arena.spawnPoints.red, arena.spawnPoints.blue];
  const centre = { x: (spawns[0].x + spawns[1].x) / 2, z: (spawns[0].z + spawns[1].z) / 2 };

  const root = new THREE.Group();
  root.add(cage.group);

  // Stand-in fighters: a capsule while he stands; once down, the shape the real fighter lies in (the knockdown
  // clip's hips over his root, head behind him, legs out toward the other one), drawn from the same measured
  // capsules the referee keeps clear of (SPACING.body.parts). In the holder's frame, which faces the other
  // fighter, `along` (the way he fell) is -z and `side` is +x.
  const fighterMeshes = [0xc0182b, 0x1d4fd6].map((color) => {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.36, 4, 12), material);
    body.position.y = 0.88;
    const lying = new THREE.Group();
    for (const [a, b, r] of SPACING.body.parts) {
      const from = new THREE.Vector3(a[1], 0, -a[0]);
      const to = new THREE.Vector3(b[1], 0, -b[0]);
      const length = from.distanceTo(to);
      const part = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(length, 0.001), 4, 10), material);
      part.position.copy(from).lerp(to, 0.5).setY(r);
      part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
      lying.add(part);
    }
    lying.visible = false;
    const holder = new THREE.Group().add(body, lying);
    holder.userData.standing = body;
    holder.userData.lying = lying;
    root.add(holder);
    return holder;
  });

  const referee = params.get('referee') === 'off' ? null : createReferee({ arena, tier });
  if (referee) {
    await referee.ready;
    root.add(referee.group);
  }

  const positions = params.get('positions') !== 'off';
  const camHint = params.get('camhint') === 'off' ? null : { x: CAMERA.position[0], z: CAMERA.position[2] };
  let time = 0;
  let lastPhase = null;
  let lastAct = null;
  const advance = (dt) => {
    const before = time;
    time += dt;
    const view = script(time % LENGTH, spawns, centre);
    // One-frame flags at the bell and at the start of round 2.
    view.roundJustEnded = before % LENGTH < 18 && time % LENGTH >= 18;
    view.roundJustStarted = before % LENGTH < 24 && time % LENGTH >= 24;
    if (time % LENGTH < before % LENGTH) referee?.reset();
    fighterMeshes.forEach((holder, i) => {
      const f = view.fighters[i];
      const other = view.fighters[1 - i];
      holder.position.set(f.x, floorY, f.z);
      holder.rotation.y = Math.atan2(other.x - f.x, other.z - f.z);
      holder.userData.standing.visible = !f.down;
      holder.userData.lying.visible = Boolean(f.down);
    });
    const sent = { ...view, fighters: positions ? view.fighters : null, camera: camHint };
    if (sent.phase !== lastPhase) {
      lastPhase = sent.phase;
      console.info(`[preview] ${time.toFixed(2)}s phase ${sent.phase}`);
    }
    referee?.update(dt, sent);
    if (referee && referee.act !== lastAct) {
      lastAct = referee.act;
      console.info(`[preview] ${time.toFixed(2)}s referee act ${referee.act}`);
    }
    if (referee && positions) {
      const p = referee.position;
      const near = Math.min(...view.fighters.map((f) => Math.hypot(f.x - p.x, f.z - p.z)));
      const fromCentre = Math.hypot(p.x - centre.x, p.z - centre.z);
      if (near < 0.899) console.warn(`[preview] referee ${near.toFixed(2)} m from a fighter at ${time.toFixed(2)}s`);
      if (fromCentre > arena.bounds.inradius) console.warn(`[preview] referee outside the bounds at ${time.toFixed(2)}s`);
    }
    return view;
  };

  const at = params.has('show') ? SHOW[params.get('show')] : params.has('at') ? Number(params.get('at')) : null;
  if (params.has('show') && at === undefined) throw new Error(`unknown step ${params.get('show')}`);
  const hold = at !== null && at !== undefined;
  referee?.reset();
  advance(0);
  if (hold) while (time < at - 1e-6) advance(Math.min(STEP, at - time));
  if (referee) {
    const p = referee.position;
    console.info(`[preview] referee at ${time.toFixed(2)}s act ${referee.act} pose ${referee.pose} x ${p.x.toFixed(2)} z ${p.z.toFixed(2)} goal ${referee.goal.x.toFixed(2)},${referee.goal.z.toFixed(2)} triangles ${referee.triangles}`);
  }

  // The preview turns shadows on for every mesh; give the referee his own back.
  let restored = false;
  let last = null;
  return {
    object: root,
    camera: CAMERA,
    update(seconds) {
      if (!restored && referee) {
        restored = true;
        referee.group.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = tier.shadows;
            o.receiveShadow = false;
          }
        });
      }
      const dt = last === null ? 0 : Math.min(Math.max(seconds - last, 0), 0.05);
      last = seconds;
      if (!hold) advance(dt);
    },
  };
}
