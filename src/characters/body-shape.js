// Body sliders: a fighter config's optional `shape`, e.g. { arms: 4, waist: -3 }, whole numbers from -10 to 10
// (0 or missing = the stock body). Looks only. The visible kit body's mesh is reshaped once, when it loads,
// the same way bulkUp in fight.js adds weight-class muscle: in bind pose, each vertex moves away from (or
// toward) the bones it is skinned to. No bone is ever scaled, moved or turned, so joints, gloves, hitboxes,
// reach, footwork and every fight number stay tied to the height and weight class. Head, hands, fingers,
// feet and toes have no entry, the pelvis only widens (never up or down), and every shin, forearm and neck
// push fades to 0 at its far joint, so the soles (which poseBody reads every frame to keep the feet on the
// floor), head top and wrists never move.
import * as THREE from 'three';

// Same names, order and range as the page's contract (src/shell/fight-contract.js).
export const SHAPE_KEYS = ['build', 'shoulders', 'chest', 'arms', 'forearms', 'waist', 'legs', 'neck'];
export const SHAPE_MAX = 10;

// One slider as -1..1. Anything that is not a whole number from -10 to 10 counts as 0, as does a shape
// that is not a plain object: a bad shape never throws, it just leaves that part stock.
export function sliderValue(shape, key) {
  if (shape === null || typeof shape !== 'object' || Array.isArray(shape)) return 0;
  const v = shape[key];
  return Number.isInteger(v) && Math.abs(v) <= SHAPE_MAX ? v / SHAPE_MAX : 0;
}
export const isStock = shape => SHAPE_KEYS.every(k => sliderValue(shape, k) === 0);

// What each slider pushes, by Mixamo bone name. up / down: the push at +10 / -10, as a share of the vertex's
// distance from the bone. Each bone's fade(t) is its strength along the bone, from t = 0 at the bone to 1 at
// its first child joint: the wrist, ankle and head ends fade to 0, so the glove cuff, shoes and jaw stay put.
// A bone can also be { fade, up, down, dir } with gains of its own, or a list of those. dir (or the slider's)
// says which side of the bone gets the push (FACING): 'front' mostly the side that faces forward (the chest,
// not the back); 'top', 'back' and 'side' only the side that faces up, back or out to the side. Those three
// are the traps: the top of a clavicle, the upper back under the neck and the base of the neck.
// The ranges are kept in proportion: the shoulders widen the clavicles and only touch the top of the
// deltoid, and a limb thickens evenly from shoulder to wrist and
// hip to ankle: arms also drive most of the forearm (FOLLOW of its share) and legs most of the calf, so the
// forearms slider is a tweak on top (which still drags the lower upper arm a little, for the same reason).
// Legs also fill out the pelvis a little, so thicker thighs sit under wider hips and shorts, never past them.
// Waist is the waist and the top of the pelvis at the belt line (only wider there, never narrower), so a
// thick waist shows above the shorts; with build it stays within 15%.
// Build is overall muscle: most on the chest, arms and thighs, some on the clavicles, traps and deltoids
// (under their caps), least on the waist. Neck is the neck and the traps around it: the slope from the neck
// to the shoulder rises well above the clavicle and the back of the neck and the upper back fill out, so it
// shows beside the guard from the front and behind the head from the side (the gloves hide the neck itself).
// tools/tests/body-shape.test.mjs checks the proportions on a made-up body.
const ease = THREE.MathUtils.smoothstep; // (x, min, max)
const full = () => 1;
const fadeOut = (from, to, floor = 0) => t => 1 - (1 - floor) * ease(t, from, to);
const both = (name, fade) => ({ [`Left${name}`]: fade, [`Right${name}`]: fade });
export const FOLLOW = { arms: 0.8, legs: 0.85 }; // the share of the upper limb's push its lower limb gets
// Half strength on the deltoid (the shoulders slider's part), full down the arm, FOLLOW of it at the elbow.
const UPPER_ARM = t => (0.5 + 0.5 * ease(t, 0.05, 0.35)) * (1 - (1 - FOLLOW.arms) * ease(t, 0.8, 1));
// Build fills the whole deltoid (up to the deltoid cap), so the shoulder outline grows with it.
const BUILD_ARM = t => 1 - (1 - FOLLOW.arms) * ease(t, 0.8, 1);
const FOREARM = t => FOLLOW.arms * (1 - ease(t, 0.75, 1));
const CALF = t => FOLLOW.legs * (1 - ease(t, 0.8, 1));
// The pelvis only widens (see shapeBody), up to the spine.
const PELVIS = fadeOut(0.5, 1);
// The top of the pelvis, under the waist: the belt line.
const BELT = t => ease(t, 0.3, 0.8);
// The traps on a clavicle: from the neck to most of the way out, gone before the deltoid.
const TRAPS = t => 1 - ease(t, 0.6, 0.95);
// The base of the neck, where the traps run into it.
const NECK_BASE = t => 1 - ease(t, 0.15, 0.4);
// The upper back: the top of Spine2, under the neck.
const UPPER_BACK = t => ease(t, 0.5, 0.85);
const SLIDERS = {
  build: { up: 0, down: 0, bones: { // every bone with gains of its own
    Spine2: { fade: full, up: 0.12, down: 0.08 }, Spine1: { fade: full, up: 0.07, down: 0.06 },
    Spine: { fade: full, up: 0.02, down: 0.05 }, // the waist least
    Hips: { fade: PELVIS, up: 0.12, down: 0 },
    ...both('Shoulder', [{ fade: full, up: 0.14, down: 0.1 }, { fade: TRAPS, up: 0.3, down: 0.1, dir: 'top' }]),
    ...both('Arm', { fade: BUILD_ARM, up: 0.14, down: 0.12 }),
    ...both('ForeArm', { fade: FOREARM, up: 0.14, down: 0.12 }),
    ...both('UpLeg', { fade: full, up: 0.15, down: 0.11 }), ...both('Leg', { fade: CALF, up: 0.15, down: 0.11 }),
    Neck: { fade: fadeOut(0.6, 1), up: 0.08, down: 0.06 },
  } },
  shoulders: { up: 0.14, down: 0.12, bones: { ...both('Shoulder', full), ...both('Arm', fadeOut(0, 0.3)) } }, // clavicles + deltoid cap
  chest: { up: 0.12, down: 0.08, dir: 'front', bones: { Spine2: full, Spine1: t => ease(t, 0.3, 0.5) } },
  arms: { up: 0.14, down: 0.12, bones: { ...both('Arm', UPPER_ARM), ...both('ForeArm', FOREARM) } },
  // The forearm, and a quarter of it on the upper arm below the deltoid, rising to all of it at the elbow.
  forearms: { up: 0.12, down: 0.12, bones: {
    ...both('ForeArm', fadeOut(0.75, 1)),
    ...both('Arm', t => ease(t, 0.15, 0.45) * (0.25 + 0.75 * ease(t, 0.6, 1))),
  } },
  waist: { up: 0.13, down: 0.12, bones: {
    Spine: full, Spine1: fadeOut(0.4, 0.6),
    Hips: { fade: BELT, up: 0.12, down: 0 }, // the top of the pelvis, at the belt line: wider, never narrower
  } },
  legs: { up: 0.14, down: 0.1, bones: {
    ...both('UpLeg', full), ...both('Leg', CALF),
    Hips: { fade: PELVIS, up: 0.12, down: 0 }, // the pelvis: wider, never narrower
  } },
  neck: { up: 0.15, down: 0.1, bones: {
    Neck: [
      fadeOut(0.6, 1), // the neck itself
      { fade: NECK_BASE, up: 0.8, down: 0.12, dir: 'back' }, { fade: NECK_BASE, up: 0.7, down: 0.1, dir: 'side' },
    ],
    ...both('Shoulder', { fade: TRAPS, up: 1.6, down: 0.15, dir: 'top' }),
    Spine2: { fade: UPPER_BACK, up: 0.4, down: 0.1, dir: 'back' },
  } },
};
// How much of a push a vertex gets by which way it sits from the bone: f and u are the share of its offset
// that points forward and up (-1..1); what is left points out to the side.
const FACING = {
  all: () => 1,
  front: f => 0.35 + 0.65 * ease(f, 0, 0.6),
  top: (f, u) => ease(u, 0.15, 0.6),
  back: f => ease(-f, 0.2, 0.7),
  side: (f, u) => ease(Math.sqrt(Math.max(0, 1 - f * f - u * u)), 0.5, 0.9) * (1 - ease(f, 0, 0.5)),
};
const TRAP_DIRS = new Set(['top', 'back', 'side']);
// Thighs (the UpLeg bones) never push toward the body's midline, and keep the top of their outer side under
// the hip line: see shapeBody.
// All sliders together never pull a vertex more than 15% of the way to its bone or push it out past 22%.
// The deltoid (Arm), clavicle (Shoulder), forearm, thigh, calf, neck and chest (Spine2) have a lower push-out
// cap, so build, shoulders and arms all at +10 still give a rounder shoulder, not a balloon, and no limb or
// chest grows past 15%.
// The traps (the 'top', 'back' and 'side' pushes) add up on their own, within TRAP_CAP, so they show even
// when the rest of the bone is at its cap, and a bone's total push out stays within TRAP_TOTAL.
export const BONE_GAIN = [-0.15, 0.22];
export const BONE_CAP = {
  ...both('Shoulder', 0.14), ...both('Arm', 0.14), ...both('ForeArm', 0.15), ...both('UpLeg', 0.19), ...both('Leg', 0.15),
  Neck: 0.15, Spine2: 0.15,
};
export const TRAP_CAP = [-0.15, 1.6];
export const TRAP_TOTAL = 1.66;

// The terms one bone gets from a shape: { list: [{ g, fade, dir }], max }, or null when no slider touches it.
function boneTerms(name, shape) {
  const list = [];
  for (const [key, sl] of Object.entries(SLIDERS)) {
    const s = sliderValue(shape, key), bone = sl.bones[name];
    if (!s || !bone) continue;
    for (const part of [bone].flat()) {
      const { fade, up = sl.up, down = sl.down, dir = sl.dir ?? 'all' } = typeof part === 'function' ? { fade: part } : part;
      const g = s * (s > 0 ? up : down);
      if (g) list.push({ g, fade, dir });
    }
  }
  return list.length ? { list, max: Math.min(BONE_GAIN[1], BONE_CAP[name] ?? Infinity) } : null;
}
function termsGain({ list, max }, t, f, u) {
  let body = 0, traps = 0;
  for (const { g, fade, dir } of list) {
    const x = g * fade(t) * FACING[dir](f, u);
    if (TRAP_DIRS.has(dir)) traps += x; else body += x;
  }
  const clamp = THREE.MathUtils.clamp;
  return clamp(clamp(body, BONE_GAIN[0], max) + clamp(traps, ...TRAP_CAP), BONE_GAIN[0], Math.max(max, TRAP_TOTAL));
}

// The push for one bone, as a share of the radial offset: t along the bone (0..1), facing = which way the
// vertex sits from the bone: a number, how much it faces forward (-1..1), or { front, up }. Pure, for tests
// and tuning.
export function boneGain(name, t, shape, facing = 1) {
  const terms = boneTerms(name, shape);
  const { front = 0, up = 0 } = typeof facing === 'number' ? { front: facing } : facing;
  return terms ? termsGain(terms, t, front, up) : 0;
}

// Reshape one skinned mesh of the kit body (skin, outfit parts, hair, eyes all get it, so clothes stay
// matched). key maps a bone to its Mixamo name. Runs once per loaded body, after the weight class's bulkUp
// and before anything measures it; does nothing at all for a stock shape.
const V = () => new THREE.Vector3();
// How much of its push to the outside a thigh keeps along the bone: none at the top, under the hip, all by
// t 0.5. The pelvis widens a little too (legs), so the top of the thigh may follow it, a little.
export const THIGH_OUTER = t => ease(t, 0.15, 0.5);
const PARTNER = { LeftUpLeg: 'RightUpLeg', RightUpLeg: 'LeftUpLeg' };
// The pelvis is pushed out from its own axis, up to the spine: sideways, front and back, never up or down,
// so the crotch keeps its height and side. Without a Spine bone, the pelvis is left alone.
const AXIS = { Hips: 'Spine' };
export function shapeBody(mesh, shape, key) {
  if (isStock(shape)) return;
  const { bones, boneInverses } = mesh.skeleton;
  const bindPos = boneInverses.map(m => V().setFromMatrixPosition(m.clone().invert()));
  const at = name => bindPos[bones.findIndex(b => key(b) === name)];
  // Up (hips to head) and forward (toe minus ankle, flat to the floor), in bind space.
  let front = null, up = null;
  const [foot, toe, hips, head] = ['LeftFoot', 'LeftToeBase', 'Hips', 'Head'].map(at);
  if (hips && head) up = V().subVectors(head, hips).normalize();
  if (foot && toe && up) {
    const f = V().subVectors(toe, foot);
    f.addScaledVector(up, -f.dot(up));
    if (f.lengthSq() > 1e-12) front = f.normalize();
  }
  const segs = bones.map((b, i) => {
    const name = key(b), terms = boneTerms(name, shape);
    if (!terms) return null;
    const ci = AXIS[name] ? bones.findIndex(c => c.parent === b && key(c) === AXIS[name]) : bones.findIndex(c => c.parent === b);
    if (AXIS[name] && ci < 0) return null;
    const line = new THREE.Line3(bindPos[i], ci >= 0 ? bindPos[ci] : bindPos[i]);
    // A thigh pushed straight out from its bone drives the inner thigh and crotch across the midline into
    // the other leg, folding the triangles there. So a thigh drops the part of its push that points at the
    // other thigh: it grows to the front, back and outside only. Its outside grows only from the middle of
    // the thigh down (THIGH_OUTER), so the top of the thigh never bulges out past the hips and shorts.
    let medial = null;
    const other = PARTNER[name] && at(PARTNER[name]);
    if (other && line.distanceSq() > 0) {
      const dir = line.delta(V()).normalize();
      medial = V().subVectors(other, bindPos[i]);
      medial.addScaledVector(dir, -medial.dot(dir));
      medial = medial.lengthSq() > 1e-12 ? medial.normalize() : null;
    }
    return { line, terms, medial, flat: !!AXIS[name] };
  });
  if (!segs.some(Boolean)) return;
  const pos = mesh.geometry.attributes.position, si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
  const v = V(), q = V(), r = V(), disp = V();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
    disp.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const w = sw.getComponent(i, j), s = segs[si.getComponent(i, j)];
      if (!w || !s) continue;
      const t = s.line.distanceSq() > 0 ? s.line.closestPointToPointParameter(v, true) : 0;
      r.subVectors(v, s.line.at(s.flat ? s.line.closestPointToPointParameter(v, false) : t, q));
      const len = r.length();
      if (len < 1e-9) continue;
      // Without a forward or up direction, every vertex counts as facing forward and none as facing up.
      const g = termsGain(s.terms, t, front ? r.dot(front) / len : 1, up ? r.dot(up) / len : 0);
      if (s.medial && g > 0) {
        const m = r.dot(s.medial);
        if (m > 0) r.addScaledVector(s.medial, -m); // the push toward the other leg
        else r.addScaledVector(s.medial, -m * (1 - THIGH_OUTER(t))); // the outer side, held in at the top
      }
      disp.addScaledVector(r, g * w);
    }
    if (disp.lengthSq() === 0) continue;
    v.add(disp).applyMatrix4(mesh.bindMatrixInverse);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  mesh.geometry.computeBoundingBox(); mesh.geometry.computeBoundingSphere();
}
