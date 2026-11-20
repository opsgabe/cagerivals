// Body sliders: a fighter config's optional `shape`, e.g. { arms: 4, waist: -3 }, whole numbers from -10 to 10
// (0 or missing = the stock body). Looks only. The visible kit body's mesh is reshaped once, when it loads,
// the same way bulkUp in fight.js adds weight-class muscle: in bind pose, each vertex moves away from (or
// toward) the bones it is skinned to. No bone is ever scaled, moved or turned, so joints, gloves, hitboxes,
// reach, footwork and every fight number stay tied to the height and weight class. Hips, head, hands,
// fingers, feet and toes have no entry and every shin, forearm and neck push fades to 0 at its far joint, so
// the soles (which poseBody reads every frame to keep the feet on the floor), head top and wrists never move.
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

// Build is a little more or less of the weight class's own muscle: fight.js's BULK table (passed in as
// `bulk`), up to BUILD_SPAN of it either way, on top of the class's stock bulk. The class still sets f.bulk.
export const BUILD_SPAN = 0.1;

// What each of the other sliders pushes, by Mixamo bone name. up / down: the push at +10 / -10, as a share
// of the vertex's distance from the bone. Each bone's fade(t) is its strength along the bone, from t = 0 at
// the bone to 1 at its first child joint: the wrist, ankle and head ends fade to 0, so the glove cuff, shoes
// and jaw stay put. front: mostly the side of the body that faces forward (the chest, not the back).
// The ranges are kept in proportion: the waist moves least (a thick waist loses the V), the shoulders only
// touch the top of the deltoid, and a limb thickens evenly from shoulder to wrist and hip to ankle: arms
// also drive most of the forearm (FOLLOW of its share) and legs most of the calf, so the forearms slider is
// a small tweak on top. tools/tests/body-shape.test.mjs checks the proportions on a made-up body.
const ease = THREE.MathUtils.smoothstep; // (x, min, max)
const full = () => 1;
const fadeOut = (from, to, floor = 0) => t => 1 - (1 - floor) * ease(t, from, to);
const both = (name, fade) => ({ [`Left${name}`]: fade, [`Right${name}`]: fade });
export const FOLLOW = { arms: 0.8, legs: 0.85 }; // the share of the upper limb's push its lower limb gets
// Build fades out at the wrist, ankle and head like the sliders below (fight.js's bulkUp pushes evenly to
// the end of a bone, which would move the soles); every other BULK bone gets build at full strength.
const BUILD_FADE = { ...both('ForeArm', fadeOut(0.75, 1)), ...both('Leg', fadeOut(0.8, 1)), Neck: fadeOut(0.6, 1) };
const SLIDERS = {
  shoulders: { up: 0.08, down: 0.1, bones: { ...both('Shoulder', full), ...both('Arm', fadeOut(0, 0.3)) } }, // clavicles + deltoid cap
  chest: { up: 0.12, down: 0.08, front: true, bones: { Spine2: full, Spine1: t => ease(t, 0.3, 0.5) } },
  // Half strength on the deltoid (the shoulders slider's part), full down the arm, FOLLOW of it at the elbow.
  arms: { up: 0.14, down: 0.12, bones: {
    ...both('Arm', t => (0.5 + 0.5 * ease(t, 0.05, 0.35)) * (1 - (1 - FOLLOW.arms) * ease(t, 0.8, 1))),
    ...both('ForeArm', t => FOLLOW.arms * (1 - ease(t, 0.75, 1))),
  } },
  forearms: { up: 0.08, down: 0.08, bones: both('ForeArm', fadeOut(0.75, 1)) },
  waist: { up: 0.06, down: 0.1, bones: { Spine: full, Spine1: fadeOut(0.4, 0.6) } },
  legs: { up: 0.12, down: 0.1, bones: { ...both('UpLeg', full), ...both('Leg', t => FOLLOW.legs * (1 - ease(t, 0.8, 1))) } },
  neck: { up: 0.1, down: 0.06, bones: { Neck: fadeOut(0.6, 1) } },
};
// Thighs (the UpLeg bones) never push toward the body's midline, and keep the top of their outer side under
// the hip line: see shapeBody.
// All sliders together never pull a vertex more than 15% of the way to its bone or push it out past 22%.
// The deltoid (Arm), traps (Shoulder) and forearm have a lower push-out cap, so build, shoulders and arms
// all at +10 still give a rounder shoulder, not a balloon.
export const BONE_GAIN = [-0.15, 0.22];
export const BONE_CAP = { ...both('Shoulder', 0.14), ...both('Arm', 0.14), ...both('ForeArm', 0.15) };

// The terms one bone gets from a shape: { list: [{ g, fade, front }], max }, or null when no slider touches it.
function boneTerms(name, shape, bulk) {
  const list = [];
  const b = sliderValue(shape, 'build'), f = bulk?.[name];
  if (b && f > 1) list.push({ g: b * BUILD_SPAN * (f - 1), fade: BUILD_FADE[name] ?? full, front: false });
  for (const [key, sl] of Object.entries(SLIDERS)) {
    const s = sliderValue(shape, key), fade = sl.bones[name];
    if (s && fade) list.push({ g: s * (s > 0 ? sl.up : sl.down), fade, front: !!sl.front });
  }
  return list.length ? { list, max: Math.min(BONE_GAIN[1], BONE_CAP[name] ?? Infinity) } : null;
}
const termsGain = ({ list, max }, t, facing) => THREE.MathUtils.clamp(
  list.reduce((sum, { g, fade, front }) => sum + g * fade(t) * (front ? 0.35 + 0.65 * ease(facing, 0, 0.6) : 1), 0), BONE_GAIN[0], max);

// The push for one bone, as a share of the radial offset: t along the bone (0..1), facing = how much the
// vertex sits in front of the bone (-1..1, only used by front sliders), bulk = fight.js's BULK table (for
// build). Pure, for tests and tuning.
export function boneGain(name, t, shape, facing = 1, bulk = null) {
  const terms = boneTerms(name, shape, bulk);
  return terms ? termsGain(terms, t, facing) : 0;
}

// Reshape one skinned mesh of the kit body (skin, outfit parts, hair, eyes all get it, so clothes stay
// matched). key maps a bone to its Mixamo name; bulk is fight.js's BULK table, which build scales. Runs once
// per loaded body, after the weight class's bulkUp and before anything measures it; does nothing at all for
// a stock shape.
const V = () => new THREE.Vector3();
// How much of its push to the outside a thigh keeps along the bone: none at the top, under the hip, all by t 0.65.
export const THIGH_OUTER = t => ease(t, 0.3, 0.65);
const PARTNER = { LeftUpLeg: 'RightUpLeg', RightUpLeg: 'LeftUpLeg' };
export function shapeBody(mesh, shape, key, bulk = null) {
  if (isStock(shape)) return;
  const { bones, boneInverses } = mesh.skeleton;
  const bindPos = boneInverses.map(m => V().setFromMatrixPosition(m.clone().invert()));
  const at = name => bindPos[bones.findIndex(b => key(b) === name)];
  // Forward, in bind space and flat to the floor: toe minus ankle, less its share along hips-to-head.
  let front = null;
  const [foot, toe, hips, head] = ['LeftFoot', 'LeftToeBase', 'Hips', 'Head'].map(at);
  if (foot && toe && hips && head) {
    const up = V().subVectors(head, hips).normalize(), f = V().subVectors(toe, foot);
    f.addScaledVector(up, -f.dot(up));
    if (f.lengthSq() > 1e-12) front = f.normalize();
  }
  const segs = bones.map((b, i) => {
    const name = key(b), terms = boneTerms(name, shape, bulk);
    if (!terms) return null;
    const ci = bones.findIndex(c => c.parent === b);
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
    return { line, terms, front: terms.list.some(x => x.front), medial };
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
      r.subVectors(v, s.line.at(t, q));
      const len = r.length();
      if (len < 1e-9) continue;
      const facing = s.front && front ? r.dot(front) / len : 1;
      const g = termsGain(s.terms, t, facing);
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
