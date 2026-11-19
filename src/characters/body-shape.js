// Body sliders: a fighter config's optional `shape`, e.g. { arms: 4, waist: -3 }, whole numbers from -10 to 10
// (0 or missing = the stock body). Looks only. The visible kit body's mesh is reshaped once, when it loads,
// the same way bulkUp in fight.js adds weight-class muscle: in bind pose, each vertex moves away from (or
// toward) the bones it is skinned to. No bone is ever scaled, moved or turned, so joints, gloves, hitboxes,
// reach, footwork and every fight number stay tied to the height and weight class. Hips, head, hands,
// fingers, feet and toes have no entry, so their vertices (and the soles, head top and wrists) never move.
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

// Build only changes how much of fight.js's BULK the body gets (the weight class still sets f.bulk).
// Lightweight spans 0 to 0.30, Middleweight 0.125 to 0.425, Heavyweight 0.30 to 0.60.
export const buildAmount = (classBulk, shape) => THREE.MathUtils.clamp(classBulk / 2 + 0.15 * sliderValue(shape, 'build'), 0, 0.6);

// What each of the other sliders pushes, by Mixamo bone name. up / down: the push at +10 / -10, as a share
// of the vertex's distance from the bone. Each bone's fade(t) is its strength along the bone, from t = 0 at
// the bone to 1 at its first child joint: the wrist, ankle and head ends fade to 0, so the glove cuff, shoes
// and jaw stay put. front: mostly the side of the body that faces forward (the chest, not the back).
const ease = THREE.MathUtils.smoothstep; // (x, min, max)
const full = () => 1;
const fadeOut = (from, to, floor = 0) => t => 1 - (1 - floor) * ease(t, from, to);
const both = (name, fade) => ({ [`Left${name}`]: fade, [`Right${name}`]: fade });
const SLIDERS = {
  shoulders: { up: 0.22, down: 0.12, bones: { ...both('Shoulder', full), ...both('Arm', fadeOut(0, 0.45)) } }, // clavicles + deltoid cap
  chest: { up: 0.18, down: 0.1, front: true, bones: { Spine2: full, Spine1: t => ease(t, 0.3, 0.5) } },
  arms: { up: 0.25, down: 0.15, bones: both('Arm', fadeOut(0.8, 1, 0.4)) },
  forearms: { up: 0.22, down: 0.12, bones: both('ForeArm', fadeOut(0.75, 1)) },
  waist: { up: 0.16, down: 0.12, bones: { Spine: full, Spine1: fadeOut(0.4, 0.6) } },
  legs: { up: 0.22, down: 0.12, bones: { ...both('UpLeg', full), ...both('Leg', fadeOut(0.8, 1)) } },
  neck: { up: 0.18, down: 0.08, bones: { Neck: fadeOut(0.6, 1) } },
};
// All sliders together never pull a vertex more than 20% of the way to its bone or push it out past 35%.
export const BONE_GAIN = [-0.2, 0.35];

// The terms one bone gets from a shape: [{ g, fade, front }], or null when no slider touches it.
function boneTerms(name, shape) {
  const terms = [];
  for (const [key, sl] of Object.entries(SLIDERS)) {
    const s = sliderValue(shape, key), fade = sl.bones[name];
    if (s && fade) terms.push({ g: s * (s > 0 ? sl.up : sl.down), fade, front: !!sl.front });
  }
  return terms.length ? terms : null;
}
const termsGain = (terms, t, facing) => THREE.MathUtils.clamp(
  terms.reduce((sum, { g, fade, front }) => sum + g * fade(t) * (front ? 0.35 + 0.65 * ease(facing, 0, 0.6) : 1), 0), ...BONE_GAIN);

// The push for one bone, as a share of the radial offset: t along the bone (0..1), facing = how much the
// vertex sits in front of the bone (-1..1, only used by front sliders). Pure, for tests and tuning.
export function boneGain(name, t, shape, facing = 1) {
  const terms = boneTerms(name, shape);
  return terms ? termsGain(terms, t, facing) : 0;
}

// Reshape one skinned mesh of the kit body (skin, outfit parts, hair, eyes all get it, so clothes stay
// matched). key maps a bone to its Mixamo name. Runs once per loaded body, after bulkUp and before
// anything measures it; does nothing at all for a stock shape.
const V = () => new THREE.Vector3();
export function shapeBody(mesh, shape, key) {
  if (SHAPE_KEYS.every(k => k === 'build' || sliderValue(shape, k) === 0)) return;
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
    const terms = boneTerms(key(b), shape);
    if (!terms) return null;
    const ci = bones.findIndex(c => c.parent === b);
    return { line: new THREE.Line3(bindPos[i], ci >= 0 ? bindPos[ci] : bindPos[i]), terms, front: terms.some(x => x.front) };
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
      disp.addScaledVector(r, termsGain(s.terms, t, facing) * w);
    }
    if (disp.lengthSq() === 0) continue;
    v.add(disp).applyMatrix4(mesh.bindMatrixInverse);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  mesh.geometry.computeBoundingBox(); mesh.geometry.computeBoundingSphere();
}
