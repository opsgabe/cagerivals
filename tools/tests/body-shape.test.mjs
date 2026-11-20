// Body sliders (src/characters/body-shape.js): the slider maths, and the mesh pass on a small made-up rig.
// Looks only: the pass may move vertices, never bones, and a stock or broken shape changes nothing at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// 'three' is a bare name the page maps in its import map; here it maps to the vendored copy.
const THREE_URL = new URL('../../src/vendor/three/three.module.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(name, context, next) {
  if (name === 'three') return { url: ${JSON.stringify(THREE_URL)}, shortCircuit: true };
  return next(name, context);
}`)}`);
const THREE = await import('three');
const {
  BONE_CAP, BONE_GAIN, FOLLOW, SHAPE_KEYS, TRAP_CAP, TRAP_TOTAL, boneGain, isStock, shapeBody, sliderValue,
} = await import('../../src/characters/body-shape.js');

const ALL = v => Object.fromEntries(SHAPE_KEYS.map(k => [k, v]));
const near = (a, b, msg, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${msg ?? ''} ${a} should be ${b}`);

test('slider values: whole numbers from -10 to 10, anything else is stock', () => {
  assert.deepEqual(SHAPE_KEYS, ['build', 'shoulders', 'chest', 'arms', 'forearms', 'waist', 'legs', 'neck']);
  assert.equal(sliderValue({ arms: 10 }, 'arms'), 1);
  assert.equal(sliderValue({ arms: -10 }, 'arms'), -1);
  assert.equal(sliderValue({ arms: 3 }, 'arms'), 0.3);
  for (const bad of ['3', 2.5, NaN, Infinity, 11, -11, true, null, undefined]) assert.equal(sliderValue({ arms: bad }, 'arms'), 0, String(bad));
  for (const shape of [undefined, null, 'arms', 4, [10], {}]) assert.equal(sliderValue(shape, 'arms'), 0);
  assert.ok(isStock(undefined) && isStock({}) && isStock({ arms: 0, legs: -0 }) && isStock({ wings: 5, arms: '3' }));
  assert.ok(!isStock({ neck: -1 }));
});

test('build: overall muscle, most on the chest, arms and thighs, least on the waist, off the wrist, ankle and head', () => {
  near(boneGain('LeftArm', 0.5, { build: 10 }), BONE_CAP.LeftArm, 'the upper arm, as far as its cap');
  near(boneGain('LeftArm', 0.5, { build: -10 }), -0.12);
  near(boneGain('LeftUpLeg', 0, { build: 10 }), 0.15, 'full at the hip end');
  near(boneGain('LeftLeg', 0.5, { build: 10 }), 0.15 * FOLLOW.legs, 'the calf follows the thigh');
  const torso = v => ['Spine2', 'Spine1', 'Spine'].map(n => boneGain(n, 0.5, { build: v }));
  assert.ok(torso(10)[0] > torso(10)[1] && torso(10)[1] > torso(10)[2], `chest, belly, waist at +10: ${torso(10)}`);
  assert.ok(torso(10)[2] <= 0.03, 'the waist least');
  assert.ok(boneGain('LeftArm', 0.5, { build: 10 }) > torso(10)[0] && boneGain('LeftUpLeg', 0.5, { build: 10 }) > torso(10)[0]);
  for (const [name, t] of [['LeftLeg', 1], ['RightLeg', 1], ['LeftForeArm', 1], ['Neck', 1]]) {
    for (const v of [10, -10]) near(boneGain(name, t, { build: v }), 0, `${name} far end, build ${v}`);
  }
  for (const name of ['Head', 'LeftHand', 'LeftFoot', 'RightToeBase']) assert.equal(boneGain(name, 0.5, { build: 10 }), 0, name);
  near(boneGain('Hips', 0, { build: 10 }), 0.12, 'the pelvis fills out with the thighs');
  assert.equal(boneGain('Hips', 0, { build: -10 }), 0, 'but never gets narrower');
});

test('neck: the neck and the traps around it, never the head or the deltoid', () => {
  const top = { front: 0, up: 1 }, back = -1, side = { front: 0, up: 0 };
  near(boneGain('Neck', 0.5, { neck: 10 }, 1), 0.15, 'the front of the neck');
  near(boneGain('Neck', 1, { neck: 10 }, back), 0, 'the head end, back');
  near(boneGain('Neck', 1, { neck: 10 }, side), 0, 'the head end, side');
  assert.ok(boneGain('Neck', 0.1, { neck: 10 }, back) >= 0.5, 'the back of the neck base fills out');
  assert.ok(boneGain('Neck', 0.1, { neck: 10 }, side) >= 0.4, 'the sides of the neck base run into the traps');
  near(boneGain('Neck', 0.5, { neck: 10 }, side), 0.15, 'mid neck: just the neck');
  near(boneGain('LeftShoulder', 0.3, { neck: 10 }, top), TRAP_CAP[1], 'the traps on top of the clavicle, well above it');
  assert.ok(TRAP_CAP[1] >= 1.2, 'enough to read beside the guard at the game camera');
  near(boneGain('LeftShoulder', 0.3, { neck: 10 }, { front: 0, up: -1 }), 0, 'never under it');
  near(boneGain('LeftShoulder', 0.95, { neck: 10 }, top), 0, 'gone before the deltoid');
  assert.equal(boneGain('LeftArm', 0, { neck: 10 }, top), 0, 'the deltoid never');
  assert.ok(boneGain('Spine2', 0.9, { neck: 10 }, back) >= 0.2, 'the upper back under the neck');
  near(boneGain('Spine2', 0.9, { neck: 10 }, 1), 0, 'but not the chest');
  near(boneGain('Spine2', 0.3, { neck: 10 }, back), 0, 'nor the middle of the back');
  near(boneGain('LeftShoulder', 0.3, { neck: -10 }, top), BONE_GAIN[0], 'and -10 drops the traps');
  // The traps stack on a bone already at its cap, within their own caps.
  const all = boneGain('LeftShoulder', 0.3, ALL(10), top);
  assert.ok(all > BONE_CAP.LeftShoulder && all <= BONE_CAP.LeftShoulder + TRAP_CAP[1] && all <= TRAP_TOTAL, String(all));
});

test('bone gains follow the slider table, fade at the wrist, ankle and head, and stay clamped', () => {
  near(boneGain('LeftForeArm', 0, { forearms: 10 }), 0.12);
  near(boneGain('RightForeArm', 0.5, { forearms: -10 }), -0.12);
  near(boneGain('LeftArm', 0.5, { forearms: 10 }), 0.12 * 0.25, 'a quarter of it on the upper arm');
  near(boneGain('LeftArm', 1, { forearms: 10 }), 0.12, 'all of it at the elbow');
  near(boneGain('LeftArm', 0.1, { forearms: 10 }), 0, 'none on the deltoid');
  near(boneGain('LeftForeArm', 1, { forearms: 10 }), 0, 'wrist');
  near(boneGain('LeftLeg', 1, { legs: 10 }), 0, 'ankle');
  near(boneGain('Neck', 1, { neck: 10 }), 0, 'head');
  near(boneGain('LeftArm', 1, { arms: 10 }), 0.14 * FOLLOW.arms, 'elbow keeps the forearm share');
  near(boneGain('LeftForeArm', 0, { arms: 10 }), 0.14 * FOLLOW.arms, 'the forearm follows the arm from the elbow');
  near(boneGain('LeftForeArm', 1, { arms: 10 }), 0, 'and lets go at the wrist');
  near(boneGain('LeftLeg', 0.5, { legs: 10 }), 0.14 * FOLLOW.legs, 'the calf follows the thigh');
  near(boneGain('Hips', 0, { legs: 10 }), 0.12, 'legs fill out the pelvis');
  near(boneGain('Hips', 1, { legs: 10 }), 0, 'up to the spine');
  for (const shape of [{ legs: -10 }, { waist: 10 }, ALL(-10)]) assert.equal(boneGain('Hips', 0, shape, 1), 0, `pelvis never narrower, ${JSON.stringify(shape)}`);
  near(boneGain('LeftShoulder', 0.5, { shoulders: 10 }), 0.14, 'clavicles');
  near(boneGain('LeftShoulder', 0.5, ALL(10), 1), BONE_CAP.LeftShoulder, 'clavicle capped');
  near(boneGain('LeftLeg', 0.3, ALL(10), 1), BONE_CAP.LeftLeg, 'calf capped');
  near(boneGain('LeftUpLeg', 0.3, ALL(10), 1), BONE_CAP.LeftUpLeg, 'thigh capped');
  near(boneGain('LeftArm', 0.3, { shoulders: 10 }), 0, 'deltoid cap ends');
  near(boneGain('Spine1', 0.2, { chest: 10 }), 0, 'chest starts at t 0.3');
  near(boneGain('Spine2', 0.5, { chest: 10 }, 1), 0.12, 'front of the chest');
  near(boneGain('Spine2', 0.5, { chest: 10 }, -1), 0.12 * 0.35, 'back of the chest');
  near(boneGain('LeftArm', 0, ALL(10)), BONE_CAP.LeftArm, 'clamped at +10');
  near(boneGain('LeftArm', 0, { build: 10, shoulders: 10, arms: 10 }, 1), BONE_CAP.LeftArm, 'deltoid capped');
  for (const name of ['Head', 'LeftHand', 'RightHandIndex1', 'LeftFoot', 'RightToeBase']) {
    for (const t of [0, 0.5, 1]) assert.equal(boneGain(name, t, ALL(10), 1), 0, `${name} never moves`);
  }
  // Facing forward no trap push applies: every bone stays within its cap. The traps (up, back, out to the
  // side) may add to that, within TRAP_TOTAL.
  for (const name of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftUpLeg', 'LeftLeg']) {
    for (let t = 0; t <= 1; t += 0.05) {
      for (const shape of [ALL(10), ALL(-10)]) {
        const g = boneGain(name, t, shape, 1);
        assert.ok(g >= BONE_GAIN[0] && g <= Math.min(BONE_GAIN[1], BONE_CAP[name] ?? 1), `${name} at ${t}: ${g}`);
        for (const facing of [-1, { front: 0, up: 1 }, { front: 0, up: 0 }, { front: -0.5, up: 0.7 }]) {
          const h = boneGain(name, t, shape, facing);
          assert.ok(h >= BONE_GAIN[0] && h <= TRAP_TOTAL, `${name} at ${t}, ${JSON.stringify(facing)}: ${h}`);
        }
      }
    }
  }
  for (const name of ['Hips', 'Spine', 'LeftArm', 'LeftForeArm', 'LeftUpLeg', 'LeftLeg']) {
    assert.equal(boneGain(name, 0.5, ALL(10), -1), boneGain(name, 0.5, ALL(10), 1), `${name} has no traps`);
  }
  assert.equal(boneGain('LeftForeArm', 0, { forearms: '10', arms: 2.5 }), 0, 'bad values count as 0');
});

// A forearm 1 m long on +Y, from (0,1,0) to the hand at (0,2,0), with rings of 8 vertices around it.
// Ring at y 1.5 (t 0.5) and y 2 (the wrist) are skinned to the forearm, the ring at y 2.2 to the hand.
function rig() {
  const hips = new THREE.Bone(); hips.name = 'Hips';
  const fore = new THREE.Bone(); fore.name = 'LeftForeArm'; fore.position.set(0, 1, 0);
  const hand = new THREE.Bone(); hand.name = 'LeftHand'; hand.position.set(0, 1, 0);
  hips.add(fore); fore.add(hand);
  const pos = [], idx = [], wts = [];
  for (const [y, bone] of [[1.5, 1], [2, 1], [2.2, 2]]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      pos.push(Math.cos(a) * 0.1, y, Math.sin(a) * 0.1); idx.push(bone, 0, 0, 0); wts.push(1, 0, 0, 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  mesh.add(hips);
  mesh.bind(new THREE.Skeleton([hips, fore, hand]));
  return mesh;
}
const key = b => b.name;
const radius = (mesh, ring) => {
  const p = mesh.geometry.attributes.position;
  return Math.hypot(p.getX(ring * 8), p.getZ(ring * 8));
};
const boneState = mesh => mesh.skeleton.bones.flatMap(b => [...b.position.toArray(), ...b.quaternion.toArray(), ...b.scale.toArray()]);

test('shapeBody: stock and broken shapes leave the mesh exactly as it was', () => {
  for (const shape of [undefined, null, {}, ALL(0), { arms: '3', legs: 2.5, waist: 11, wings: 4 }, 'thick', [5]]) {
    const mesh = rig(), before = mesh.geometry.attributes.position.array.slice(), version = mesh.geometry.attributes.position.version;
    assert.doesNotThrow(() => shapeBody(mesh, shape, key));
    assert.deepEqual(mesh.geometry.attributes.position.array, before, JSON.stringify(shape));
    assert.equal(mesh.geometry.attributes.position.version, version);
  }
});

test('shapeBody: pushes the limb out or in, keeps the wrist and hand, never touches a bone', () => {
  for (const [v, scale] of [[10, 1.12], [-10, 0.88], [5, 1.06]]) {
    const mesh = rig(), bones = boneState(mesh), p = mesh.geometry.attributes.position, wrist = p.array.slice(24);
    shapeBody(mesh, { forearms: v }, key);
    near(radius(mesh, 0), 0.1 * scale, `forearms ${v}: radius mid forearm`, 1e-6); // float32 buffer
    assert.ok(Math.abs(p.getY(0) - 1.5) < 1e-6, 'pushed straight out, not along the bone');
    assert.deepEqual(p.array.slice(24), wrist, 'wrist ring and hand untouched');
    assert.deepEqual(boneState(mesh), bones, 'bones untouched');
  }
});

test('shapeBody: always works from the buffer it is given (no hidden state between bodies)', () => {
  const a = rig(), b = rig();
  shapeBody(a, { forearms: 10 }, key);
  shapeBody(b, { forearms: 10 }, key);
  assert.deepEqual(a.geometry.attributes.position.array, b.geometry.attributes.position.array);
});

// Legs from a hip at (0,1,0), the spine 0.12 m above it: each thigh 0.45 m straight down from x = +-0.1, the
// shin to the ankle at y 0.1, the foot to the toe 0.12 m forward (+Z, so +Z is the front). One vertex per
// case, named below.
const LEG_VERTS = {
  inner: [[0.04, 0.8, 0], { LeftUpLeg: 1 }], // inner thigh, toward the other leg
  outer: [[0.16, 0.65, 0], { LeftUpLeg: 1 }], // lower thigh: its outside grows
  outerTop: [[0.18, 0.97, 0], { LeftUpLeg: 1 }], // top of the thigh, under the hip: its outside stays
  outerHigh: [[0.18, 0.9, 0], { LeftUpLeg: 1 }], // a little lower: its outside grows, less than the hip beside it
  hip: [[0.18, 1.02, 0.02], { Hips: 1 }], // the side of the pelvis
  front: [[0.1, 0.8, 0.06], { LeftUpLeg: 1 }],
  crotch: [[0.01, 0.95, 0], { Hips: 0.3, LeftUpLeg: 0.7 }],
  shin: [[0.15, 0.3, 0], { LeftLeg: 1 }],
  ankle: [[0.15, 0.05, 0], { LeftLeg: 1 }], // below the ankle joint: t clamps to 1
  heel: [[0.1, 0.02, -0.03], { LeftLeg: 0.5, LeftFoot: 0.5 }],
  sole: [[0.1, 0, 0.05], { LeftFoot: 1 }],
  toe: [[0.1, 0, 0.15], { LeftToeBase: 1 }],
};
const FEET = ['ankle', 'heel', 'sole', 'toe'];
function legRig() {
  const bone = (name, x, y, z, parent) => { const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent?.add(b); return b; };
  const hips = bone('Hips', 0, 1, 0), spine = bone('Spine', 0, 0.12, 0, hips);
  const lUp = bone('LeftUpLeg', 0.1, 0, 0, hips), lLeg = bone('LeftLeg', 0, -0.45, 0, lUp), lFoot = bone('LeftFoot', 0, -0.45, 0, lLeg);
  const lToe = bone('LeftToeBase', 0, -0.1, 0.12, lFoot), rUp = bone('RightUpLeg', -0.1, 0, 0, hips), rLeg = bone('RightLeg', 0, -0.45, 0, rUp);
  const list = [hips, spine, lUp, lLeg, lFoot, lToe, rUp, rLeg], at = Object.fromEntries(list.map((b, i) => [b.name, i]));
  const pos = [], idx = [], wts = [];
  for (const [p, w] of Object.values(LEG_VERTS)) {
    const e = Object.entries(w);
    pos.push(...p); idx.push(...[0, 1, 2, 3].map(j => (e[j] ? at[e[j][0]] : 0))); wts.push(...[0, 1, 2, 3].map(j => (e[j] ? e[j][1] : 0)));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  mesh.add(hips);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(list));
  return mesh;
}
const vert = (mesh, name) => new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, Object.keys(LEG_VERTS).indexOf(name));

test('shapeBody: build and every slider leave the feet exactly where they were (poseBody reads the soles)', () => {
  for (const shape of [{ build: 10 }, { build: -10 }, { legs: 10 }, { legs: -10 }, ALL(10), ALL(-10)]) {
    const mesh = legRig(), before = Object.fromEntries(FEET.map(n => [n, vert(mesh, n)])), shin = vert(mesh, 'shin');
    shapeBody(mesh, shape, key);
    for (const n of FEET) assert.deepEqual(vert(mesh, n).toArray(), before[n].toArray(), `${n}, ${JSON.stringify(shape)}`);
    assert.notDeepEqual(vert(mesh, 'shin').toArray(), shin.toArray(), `the shin itself does change, ${JSON.stringify(shape)}`);
  }
});

test('shapeBody: thighs grow to the front, back and outside, never across the midline or out past the hips', () => {
  for (const shape of [{ legs: 10 }, { build: 10 }, ALL(10)]) {
    const mesh = legRig(), was = Object.fromEntries(Object.keys(LEG_VERTS).map(n => [n, vert(mesh, n)]));
    shapeBody(mesh, shape, key);
    const label = JSON.stringify(shape);
    near(vert(mesh, 'inner').x, was.inner.x, `inner thigh stays put, ${label}`, 1e-6);
    const crotch = vert(mesh, 'crotch');
    assert.ok(crotch.x >= was.crotch.x - 1e-6 && crotch.x < was.crotch.x + 0.001, `crotch stays on its side, ${label}`);
    near(crotch.y, was.crotch.y, `crotch keeps its height, ${label}`, 1e-6);
    assert.ok(vert(mesh, 'outer').x > was.outer.x + 0.0005, `outer thigh grows out, ${label}`);
    near(vert(mesh, 'outerTop').x, was.outerTop.x, `top of the thigh stays under the hip, ${label}`, 1e-6);
    const hip = vert(mesh, 'hip'), high = vert(mesh, 'outerHigh');
    assert.ok(hip.x > was.hip.x + 0.003 && hip.z > was.hip.z, `the pelvis widens, ${label}`);
    near(hip.y, was.hip.y, `the pelvis keeps its height, ${label}`, 1e-6);
    assert.ok(high.x > was.outerHigh.x && high.x / was.outerHigh.x <= hip.x / was.hip.x, `the thigh grows less than the hip, ${label}`);
    assert.ok(vert(mesh, 'front').z > was.front.z + 0.001, `front of the thigh grows forward, ${label}`);
  }
  for (const shape of [{ legs: -10 }, { build: -10 }, ALL(-10)]) {
    const mesh = legRig(), hip = vert(mesh, 'hip');
    shapeBody(mesh, shape, key);
    assert.deepEqual(vert(mesh, 'hip').toArray(), hip.toArray(), `the pelvis never gets narrower, ${JSON.stringify(shape)}`);
  }
  // Slimming still pulls every side in toward the thigh bone, which moves the inner thigh away from the midline.
  const mesh = legRig(), inner = vert(mesh, 'inner'), outer = vert(mesh, 'outer');
  shapeBody(mesh, { legs: -10 }, key);
  assert.ok(vert(mesh, 'outer').x < outer.x - 0.005 && vert(mesh, 'inner').x > inner.x + 0.005);
});

// Proportions, on a made-up mannequin in the kit body's T-pose (bone positions taken from the male kit body,
// Y up, X to the fighter's left, +Z to the front). Each part is a ring of vertices around its bone, skinned
// the way the kit body is: the hip ring is shared by the pelvis and the thigh, the rest by one bone each.
// tools/ has no copy of the real body, so a probe on the real FBX confirmed the same limits per weight class.
// [bone, parent, position], parents first; the right side mirrors the left.
const LEFT = [
  ['LeftShoulder', 'Spine2', 0.03, 1.495, 0], ['LeftArm', 'LeftShoulder', 0.21, 1.456, 0], ['LeftForeArm', 'LeftArm', 0.46, 1.456, 0],
  ['LeftHand', 'LeftForeArm', 0.71, 1.456, 0], ['LeftUpLeg', 'Hips', 0.114, 0.97, 0], ['LeftLeg', 'LeftUpLeg', 0.114, 0.54, 0],
  ['LeftFoot', 'LeftLeg', 0.114, 0.086, 0], ['LeftToeBase', 'LeftFoot', 0.114, 0.015, 0.14],
];
const MANNEQUIN = [
  ['Hips', null, 0, 0.95, 0], ['Spine', 'Hips', 0, 1.07, 0], ['Spine1', 'Spine', 0, 1.18, 0], ['Spine2', 'Spine1', 0, 1.31, 0],
  ['Neck', 'Spine2', 0, 1.52, 0], ['Head', 'Neck', 0, 1.6, 0], ...LEFT,
  ...LEFT.map(([n, p, x, y, z]) => [n.replace('Left', 'Right'), p.replace('Left', 'Right'), -x, y, z]),
];
const BONE_AT = Object.fromEntries(MANNEQUIN.map(([n, , x, y, z]) => [n, new THREE.Vector3(x, y, z)]));
// [part, from bone, to child, t along it, half width across (x, or y on an arm), half depth (z), skin weights]
const RINGS = [
  ['chest', 'Spine2', 'Neck', 0, 0.195, 0.12, { Spine2: 1 }],
  ['waist', 'Spine', 'Spine1', 0.5, 0.15, 0.1, { Spine: 1 }],
  ['hips', 'Hips', 'Spine', 0, 0.176, 0.11, { Hips: 0.6, LeftUpLeg: 0.4 }], // the shorts at the pelvis; only its left half is used
  ['thighTop', 'LeftUpLeg', 'LeftLeg', 0.26, 0.08, 0.09, { LeftUpLeg: 1 }], // just below the crotch
  ['delt', 'LeftArm', 'LeftForeArm', 0.15, 0.08, 0.075, { LeftArm: 1 }],
  ['upperArm', 'LeftArm', 'LeftForeArm', 0.5, 0.065, 0.06, { LeftArm: 1 }],
  ['forearm', 'LeftForeArm', 'LeftHand', 0.5, 0.048, 0.045, { LeftForeArm: 1 }],
  ['thigh', 'LeftUpLeg', 'LeftLeg', 0.5, 0.085, 0.095, { LeftUpLeg: 1 }],
  ['calf', 'LeftLeg', 'LeftFoot', 0.5, 0.06, 0.065, { LeftLeg: 1 }],
  ['neck', 'Neck', 'Head', 0.4, 0.055, 0.06, { Neck: 1 }],
  // The traps: the base of the neck, the clavicle (a ring around it, its top is the trap) and the upper back.
  ['neckBase', 'Neck', 'Head', 0.05, 0.065, 0.07, { Neck: 1 }],
  ['clavicle', 'LeftShoulder', 'LeftArm', 0.35, 0.05, 0.05, { LeftShoulder: 1 }],
  ['upperBack', 'Spine2', 'Neck', 0.8, 0.13, 0.1, { Spine2: 1 }],
  // The belt line: the top of the shorts, between the pelvis and the waist, where the game camera sees the waist.
  ['belt', 'Hips', 'Spine', 0.85, 0.165, 0.105, { Hips: 0.7, Spine: 0.3 }],
];
const RING = 24;
function mannequin() {
  const at = Object.fromEntries(MANNEQUIN.map(([n], i) => [n, i]));
  const bones = MANNEQUIN.map(([n, parent]) => {
    const b = new THREE.Bone(); b.name = n;
    b.position.copy(BONE_AT[n]);
    if (parent) b.position.sub(BONE_AT[parent]);
    return b;
  });
  MANNEQUIN.forEach(([, parent], i) => parent && bones[at[parent]].add(bones[i]));
  const pos = [], idx = [], wts = [], v = new THREE.Vector3();
  for (const [, from, to, t, across, depth, weights] of RINGS) {
    const c = BONE_AT[from].clone().lerp(BONE_AT[to], t), arm = /Arm|Shoulder/.test(from); // across the bone in y and z
    const e = Object.entries(weights);
    for (let k = 0; k < RING; k++) {
      const s = Math.sin((k / RING) * Math.PI * 2), co = Math.cos((k / RING) * Math.PI * 2);
      v.copy(c).add(arm ? new THREE.Vector3(0, co * across, s * depth) : new THREE.Vector3(co * across, 0, s * depth));
      pos.push(...v.toArray()); idx.push(...[0, 1, 2, 3].map(j => (e[j] ? at[e[j][0]] : 0))); wts.push(...[0, 1, 2, 3].map(j => (e[j] ? e[j][1] : 0)));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wts, 4));
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  mesh.add(bones[0]);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  return mesh;
}
// The measures, on the mannequin after shapeBody: front-view widths (chest, waist, hips across both sides,
// both thighs just below the crotch, both deltoids once the arms come down), how far the chest stands out
// in front, and thickness (the average distance of a ring from its bone: deltoid, limbs, neck). measure().traps
// has the traps on their own: how high the top of the clavicle stands over the bone, how far its underside
// hangs below it, the width and depth of the neck base, and how far the upper back stands out behind.
function measure(shape) {
  const mesh = mannequin();
  shapeBody(mesh, shape, key);
  const p = mesh.geometry.attributes.position, ring = n => {
    const r = RINGS.findIndex(x => x[0] === n);
    return Array.from({ length: RING }, (_, k) => new THREE.Vector3().fromBufferAttribute(p, r * RING + k));
  };
  const maxX = n => Math.max(...ring(n).map(q => q.x)), minX = n => Math.min(...ring(n).map(q => q.x));
  const thick = n => {
    const [, from, to] = RINGS.find(x => x[0] === n), line = new THREE.Line3(BONE_AT[from], BONE_AT[to]), q = new THREE.Vector3();
    return ring(n).reduce((s, v) => s + v.distanceTo(line.closestPointToPoint(v, false, q)), 0) / RING;
  };
  return {
    chest: maxX('chest') - minX('chest'), waist: maxX('waist') - minX('waist'), belt: maxX('belt') - minX('belt'),
    hips: 2 * maxX('hips'), thighs: 2 * maxX('thighTop'), // the body is mirrored
    delt: 2 * (BONE_AT.LeftArm.x + Math.max(...ring('delt').map(q => q.y)) - BONE_AT.LeftArm.y),
    chestFront: Math.max(...ring('chest').map(q => q.z)) - BONE_AT.Spine2.z, deltoid: thick('delt'),
    upperArm: thick('upperArm'), forearm: thick('forearm'), thigh: thick('thigh'), calf: thick('calf'), neck: thick('neck'),
    traps: {
      top: Math.max(...ring('clavicle').map(q => q.y)) - BONE_AT.LeftShoulder.clone().lerp(BONE_AT.LeftArm, 0.35).y,
      under: BONE_AT.LeftShoulder.clone().lerp(BONE_AT.LeftArm, 0.35).y - Math.min(...ring('clavicle').map(q => q.y)),
      neckBase: maxX('neckBase') - minX('neckBase'), neckBack: -Math.min(...ring('neckBase').map(q => q.z)),
      upperBack: -Math.min(...ring('upperBack').map(q => q.z)),
    },
  };
}
const REGIONS = ['chest', 'waist', 'hips', 'thighs', 'delt', 'chestFront', 'deltoid', 'upperArm', 'forearm', 'thigh', 'calf', 'neck'];
// The menu's presets (src/ui/body-sliders.js) when this branch has them, else a copy of them.
const PRESETS = await import('../../src/ui/body-sliders.js').then(m => m.SHAPE_PRESETS).catch(() => [
  { label: 'Lean', shape: { build: -8, shoulders: -4, chest: -4, arms: -4, forearms: -2, waist: -8, legs: -5, neck: -4 } },
  { label: 'Athletic', shape: { build: 0, shoulders: 10, chest: 10, arms: 5, forearms: 2, waist: -10, legs: 0, neck: 2 } },
  { label: 'Stocky', shape: { build: 0, shoulders: -10, chest: 8, arms: -3, forearms: 10, waist: 10, legs: 10, neck: 10 } },
  { label: 'Heavy', shape: { build: 10, shoulders: 10, chest: 10, arms: 10, forearms: 6, waist: -4, legs: 10, neck: 0 } },
]);
// Whole-body shapes: the extremes and every preset. CASES adds each slider alone at +10 and -10.
const BODIES = [
  ['all +10', ALL(10)], ['all -10', ALL(-10)], ['build, shoulders, arms +10', { build: 10, shoulders: 10, arms: 10 }],
  ...PRESETS.map(p => [p.label, p.shape]),
];
const CASES = [...BODIES, ...SHAPE_KEYS.flatMap(k => [[`${k} +10`, { [k]: 10 }], [`${k} -10`, { [k]: -10 }]])];
const STOCK = measure({}), grow = (m, k) => m[k] / STOCK[k] - 1;

test('proportions: the waist stays narrower than the chest, the torso keeps its V', () => {
  for (const [label, shape] of CASES) {
    const m = measure(shape);
    assert.ok(m.waist <= m.chest, `${label}: waist ${m.waist} wider than chest ${m.chest}`);
  }
  // Only the waist slider itself may change the waist much more than the chest: the extremes keep the stock
  // ratio, and a preset (Stocky, whose waist comes close to the chest on purpose) moves it by 10% at most.
  for (const [label, shape] of BODIES) {
    const m = measure(shape), most = PRESETS.some(p => p.shape === shape) ? 1.1 : 1.02;
    assert.ok(m.waist / m.chest <= (STOCK.waist / STOCK.chest) * most, `${label}: waist grows past the chest, ${m.waist / m.chest}`);
  }
});

test('proportions: the thighs never stick out past the hips more than the stock body does', () => {
  const stock = STOCK.thighs / STOCK.hips;
  for (const [label, shape] of CASES) {
    const m = measure(shape);
    assert.ok(m.thighs / m.hips <= Math.max(1, stock) + 1e-6, `${label}: thighs/hips ${m.thighs / m.hips}, stock ${stock}`);
  }
});

test('proportions: arms and legs taper evenly, forearm/upper arm and calf/thigh within 10% of stock', () => {
  const arm = STOCK.forearm / STOCK.upperArm, leg = STOCK.calf / STOCK.thigh;
  for (const [label, shape] of CASES) {
    const m = measure(shape);
    const a = m.forearm / m.upperArm / arm, l = m.calf / m.thigh / leg;
    assert.ok(Math.abs(a - 1) <= 0.1, `${label}: forearm/upper arm x${a}`);
    assert.ok(Math.abs(l - 1) <= 0.1, `${label}: calf/thigh x${l}`);
  }
  // The arms and legs sliders alone keep the taper much closer than that.
  for (const v of [10, -10]) {
    const a = measure({ arms: v }), l = measure({ legs: v });
    assert.ok(Math.abs(a.forearm / a.upperArm / arm - 1) <= 0.04, `arms ${v}`);
    assert.ok(Math.abs(l.calf / l.thigh / leg - 1) <= 0.04, `legs ${v}`);
  }
});

test('proportions: no balloon deltoids, no region past +15% even with everything at +10', () => {
  for (const [label, shape] of CASES) {
    const m = measure(shape);
    assert.ok(grow(m, 'delt') <= 0.07, `${label}: deltoids ${grow(m, 'delt')}`);
    for (const k of REGIONS) assert.ok(grow(m, k) <= 0.15 + 1e-6, `${label}: ${k} ${grow(m, k)}`);
  }
});

test('proportions: the sliders still read, all +10 clearly bigger and all -10 clearly leaner', () => {
  const big = measure(ALL(10)), lean = measure(ALL(-10));
  for (const k of ['chest', 'waist', 'delt', 'upperArm', 'forearm', 'thigh', 'calf']) {
    assert.ok(grow(big, k) >= 0.02, `all +10 ${k} ${grow(big, k)}`);
    assert.ok(grow(lean, k) <= -0.02, `all -10 ${k} ${grow(lean, k)}`);
  }
  assert.ok(grow(big, 'upperArm') >= 0.1 && grow(big, 'thigh') >= 0.06, 'the limbs show it most');
});

test('proportions: the pelvis grows with the legs, so the thighs fill out under it, never past it', () => {
  for (const [label, shape] of [['all +10', ALL(10)], ['legs +10', { legs: 10 }], ...PRESETS.filter(p => p.shape.legs > 0).map(p => [p.label, p.shape])]) {
    const m = measure(shape);
    assert.ok(grow(m, 'hips') >= 0.02, `${label}: hips ${grow(m, 'hips')}`);
    assert.ok(grow(m, 'thighs') > 0.005, `${label}: the thighs below the crotch grow too, ${grow(m, 'thighs')}`);
    assert.ok(grow(m, 'thighs') <= grow(m, 'hips'), `${label}: thighs ${grow(m, 'thighs')} grow past the hips ${grow(m, 'hips')}`);
  }
});

test('every slider reads on its own: +10 and -10 each move its own part by at least 4%', () => {
  const OWN = {
    build: 'upperArm', shoulders: 'deltoid', chest: 'chestFront', arms: 'upperArm',
    forearms: 'forearm', waist: 'waist', legs: 'thigh', neck: 'neck',
  };
  assert.deepEqual(Object.keys(OWN), SHAPE_KEYS);
  for (const [k, part] of Object.entries(OWN)) {
    for (const v of [10, -10]) {
      const g = grow(measure({ [k]: v }), part) * Math.sign(v);
      assert.ok(g >= 0.04 - 1e-4, `${k} ${v}: ${part} ${g}`);
    }
  }
});

// Build is the headline slider: on its own it has to read at the game camera, so it moves the parts that make
// the outline (arms, thighs, chest) by about as much as their own sliders, and the waist least.
test('build alone reads: +10 clearly more muscular, -10 clearly leaner, the waist least', () => {
  const big = measure({ build: 10 }), lean = measure({ build: -10 });
  for (const [k, more, less] of [['upperArm', 0.12, -0.1], ['thigh', 0.1, -0.1], ['chest', 0.1, -0.06], ['chestFront', 0.1, -0.06],
    ['forearm', 0.08, -0.08], ['calf', 0.1, -0.08], ['deltoid', 0.08, -0.08]]) {
    assert.ok(grow(big, k) >= more, `build +10 ${k} ${grow(big, k)}`);
    assert.ok(grow(lean, k) <= less, `build -10 ${k} ${grow(lean, k)}`);
  }
  assert.ok(grow(big, 'waist') > 0 && grow(big, 'waist') <= grow(big, 'chest') / 4, 'the waist grows least');
  assert.ok(grow(big, 'delt') > 0.02 && grow(lean, 'delt') < -0.02, 'the shoulders follow, under the deltoid cap');
  assert.ok(big.traps.top / STOCK.traps.top - 1 >= 0.2, 'and some traps');
  // As much as the arms and legs sliders on their own.
  assert.ok(grow(big, 'upperArm') >= grow(measure({ arms: 10 }), 'upperArm') - 1e-9);
  assert.ok(grow(big, 'thigh') >= grow(measure({ legs: 10 }), 'thigh') * 0.9);
});

// Neck: the guard covers the front of the neck, so the slider is the neck and the traps around it, which show
// beside the gloves from the front (the slope from neck to shoulder) and behind the head from the side.
test('neck reads past the guard: the traps rise, the back of the neck and upper back fill out, the deltoid stays', () => {
  const thick = measure({ neck: 10 }), thin = measure({ neck: -10 });
  const t = (m, k) => m.traps[k] / STOCK.traps[k] - 1;
  assert.ok(t(thick, 'top') >= 1, `the top of the traps rises ${t(thick, 'top')}`);
  assert.ok(t(thick, 'neckBase') >= 0.3 && t(thick, 'neckBack') >= 0.4, 'the neck base widens and fills out behind');
  assert.ok(t(thick, 'upperBack') >= 0.15, `the upper back fills out ${t(thick, 'upperBack')}`);
  assert.ok(grow(thick, 'neck') >= 0.1 && grow(thick, 'neck') <= 0.15 + 1e-6, 'the neck itself, within its cap');
  near(t(thick, 'under'), 0, 'nothing under the clavicle');
  for (const k of ['delt', 'deltoid', 'chest', 'chestFront', 'upperArm']) near(grow(thick, k), 0, `neck leaves ${k}`);
  for (const k of ['top', 'neckBase', 'neckBack', 'upperBack']) assert.ok(t(thin, k) <= -0.08, `neck -10 ${k} ${t(thin, k)}`);
});

// Seen from the front at the game camera, a body reads by its outline: the width across the shoulders, the
// waist at the belt line (the guard hides the waist above it) and the thighs. Every pair of presets has to
// differ clearly in two of the three: 4% here was 4 px or more on the real body at the game camera.
test('the presets have their own outline: every pair differs by 4% or more in two of shoulders, belt and thighs', () => {
  const m = PRESETS.map(p => [p.label, measure(p.shape)]);
  for (let i = 0; i < m.length; i++) {
    for (let j = i + 1; j < m.length; j++) {
      const apart = ['delt', 'belt', 'thigh'].filter(k => Math.abs(m[i][1][k] / m[j][1][k] - 1) >= 0.04);
      assert.ok(apart.length >= 2, `${m[i][0]} and ${m[j][0]} differ only in ${apart.join(', ') || 'nothing'}`);
    }
  }
});

test('each preset reads as its type: Lean narrow, Athletic a V, Stocky thick neck and waist, Heavy the biggest', () => {
  const m = Object.fromEntries(PRESETS.map(p => [p.label, measure(p.shape)]));
  assert.deepEqual(Object.keys(m), ['Lean', 'Athletic', 'Stocky', 'Heavy']);
  const all = Object.values(m), least = k => Math.min(...all.map(x => x[k])), most = k => Math.max(...all.map(x => x[k]));
  for (const k of ['chest', 'waist', 'delt', 'upperArm', 'forearm', 'thigh', 'calf', 'neck']) {
    assert.equal(m.Lean[k], least(k), `Lean is the narrowest in ${k}`);
    assert.ok(m.Lean[k] < STOCK[k], `Lean is narrower than stock in ${k}`);
  }
  const vee = x => x.delt / x.waist;
  assert.equal(vee(m.Athletic), Math.max(...all.map(vee)), 'Athletic has the biggest V');
  assert.ok(m.Athletic.waist < STOCK.waist && m.Athletic.delt > STOCK.delt, 'Athletic: broad shoulders, narrow waist');
  const trapsMost = k => Math.max(...all.map(x => x.traps[k]));
  for (const k of ['neckBase', 'neckBack']) assert.equal(m.Stocky.traps[k], trapsMost(k), `Stocky leads the neck in ${k}`);
  const square = x => x.waist / x.chest;
  assert.equal(square(m.Stocky), Math.max(...all.map(square)), 'Stocky has the waist closest to the chest');
  assert.ok(m.Stocky.delt < m.Athletic.delt && m.Stocky.forearm >= m.Athletic.forearm && m.Stocky.thigh > m.Athletic.thigh,
    'Stocky: narrower shoulders than Athletic, thicker forearms and legs');
  for (const k of ['chest', 'delt', 'upperArm', 'thigh', 'calf']) assert.equal(m.Heavy[k], most(k), `Heavy is the biggest in ${k}`);
});


// The order the outlines keep, so the presets cannot drift back together: Athletic has the clearest V
// (shoulders over the belt line), Stocky the least and the most traps, Heavy the most of the rest.
test('preset order: Athletic the V, Stocky the square waist and traps, each by a clear margin', () => {
  const m = Object.fromEntries(PRESETS.map(p => [p.label, measure(p.shape)]));
  const vee = x => x.delt / x.belt, others = label => Object.entries(m).filter(([l]) => l !== label).map(([, x]) => x);
  for (const x of others('Athletic')) assert.ok(vee(m.Athletic) >= vee(x) * 1.05, `Athletic V ${vee(m.Athletic)} vs ${vee(x)}`);
  for (const x of others('Stocky')) {
    assert.ok(vee(m.Stocky) <= vee(x) * 0.9, `Stocky V ${vee(m.Stocky)} vs ${vee(x)}`);
    assert.ok(m.Stocky.traps.top >= x.traps.top * 1.5, `Stocky traps ${m.Stocky.traps.top} vs ${x.traps.top}`);
    assert.ok(m.Stocky.belt >= x.belt * 1.08, `Stocky belt ${m.Stocky.belt} vs ${x.belt}`);
  }
  assert.ok(m.Heavy.delt >= m.Stocky.delt * 1.04, 'Heavy is broader than Stocky across the shoulders');
  assert.ok(m.Athletic.belt <= m.Heavy.belt * 0.95 && m.Heavy.thigh >= m.Athletic.thigh * 1.1, 'Heavy has the waist and legs Athletic has not');
  assert.ok(m.Athletic.delt >= m.Lean.delt * 1.05 && m.Athletic.thigh >= m.Lean.thigh * 1.1, 'Athletic is broader and thicker-legged than Lean');
});
