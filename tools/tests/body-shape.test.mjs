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
const { BONE_GAIN, BUILD_SPAN, SHAPE_KEYS, boneGain, isStock, shapeBody, sliderValue } = await import('../../src/characters/body-shape.js');
// A stand-in for fight.js's BULK table (build scales whatever table the caller passes).
const BULK = {
  Spine: 1.08, Spine1: 1.12, Spine2: 1.12, Neck: 1.1, LeftShoulder: 1.05, RightShoulder: 1.05,
  LeftArm: 1.25, RightArm: 1.25, LeftForeArm: 1.2, RightForeArm: 1.2,
  LeftUpLeg: 1.25, RightUpLeg: 1.25, LeftLeg: 1.2, RightLeg: 1.2,
};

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

test('build: more or less of the BULK table, fading out at the wrist, ankle and head', () => {
  near(boneGain('LeftArm', 0.5, { build: 10 }, 1, BULK), BUILD_SPAN * 0.25);
  near(boneGain('Spine', 0, { build: -10 }, 1, BULK), -BUILD_SPAN * 0.08);
  near(boneGain('LeftUpLeg', 0, { build: 10 }, 1, BULK), BUILD_SPAN * 0.25, 'full at the hip end');
  near(boneGain('LeftLeg', 0.5, { build: 10 }, 1, BULK), BUILD_SPAN * 0.2);
  for (const [name, t] of [['LeftLeg', 1], ['RightLeg', 1], ['LeftForeArm', 1], ['Neck', 1]]) {
    for (const v of [10, -10]) near(boneGain(name, t, { build: v }, 1, BULK), 0, `${name} far end, build ${v}`);
  }
  for (const name of ['Hips', 'Head', 'LeftHand', 'LeftFoot', 'RightToeBase']) assert.equal(boneGain(name, 0.5, { build: 10 }, 1, BULK), 0, name);
  assert.equal(boneGain('LeftArm', 0.5, { build: 10 }), 0, 'no BULK table, no build');
});

test('bone gains follow the slider table, fade at the wrist, ankle and head, and stay clamped', () => {
  near(boneGain('LeftForeArm', 0, { forearms: 10 }), 0.22);
  near(boneGain('RightForeArm', 0.5, { forearms: -10 }), -0.12);
  near(boneGain('LeftForeArm', 1, { forearms: 10 }), 0, 'wrist');
  near(boneGain('LeftLeg', 1, { legs: 10 }), 0, 'ankle');
  near(boneGain('Neck', 1, { neck: 10 }), 0, 'head');
  near(boneGain('LeftArm', 1, { arms: 10 }), 0.25 * 0.4, 'elbow keeps 40%');
  near(boneGain('LeftArm', 0.45, { shoulders: 10 }), 0, 'deltoid cap ends');
  near(boneGain('Spine1', 0.2, { chest: 10 }), 0, 'chest starts at t 0.3');
  near(boneGain('Spine2', 0.5, { chest: 10 }, 1), 0.18, 'front of the chest');
  near(boneGain('Spine2', 0.5, { chest: 10 }, -1), 0.18 * 0.35, 'back of the chest');
  near(boneGain('LeftArm', 0, ALL(10)), BONE_GAIN[1], 'clamped at +10');
  for (const name of ['Hips', 'Head', 'LeftHand', 'RightHandIndex1', 'LeftFoot', 'RightToeBase']) {
    for (const t of [0, 0.5, 1]) assert.equal(boneGain(name, t, ALL(10), 1, BULK), 0, `${name} never moves`);
  }
  for (const name of ['Spine', 'Spine1', 'Spine2', 'Neck', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftUpLeg', 'LeftLeg']) {
    for (let t = 0; t <= 1; t += 0.05) {
      for (const shape of [ALL(10), ALL(-10)]) {
        const g = boneGain(name, t, shape, -1, BULK);
        assert.ok(g >= BONE_GAIN[0] && g <= BONE_GAIN[1], `${name} at ${t}: ${g}`);
      }
    }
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
  for (const shape of [undefined, null, {}, ALL(0), { build: 10 }, { arms: '3', legs: 2.5, waist: 11, wings: 4 }, 'thick', [5]]) {
    const mesh = rig(), before = mesh.geometry.attributes.position.array.slice(), version = mesh.geometry.attributes.position.version;
    assert.doesNotThrow(() => shapeBody(mesh, shape, key));
    assert.deepEqual(mesh.geometry.attributes.position.array, before, JSON.stringify(shape));
    assert.equal(mesh.geometry.attributes.position.version, version);
  }
});

test('shapeBody: pushes the limb out or in, keeps the wrist and hand, never touches a bone', () => {
  for (const [v, scale] of [[10, 1.22], [-10, 0.88], [5, 1.11]]) {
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

// Legs from a hip at (0,1,0): each thigh 0.45 m straight down from x = +-0.1, the shin to the ankle at y 0.1,
// the foot to the toe 0.12 m forward (+Z, so +Z is the front). One vertex per case, named below.
const LEG_VERTS = {
  inner: [[0.04, 0.8, 0], { LeftUpLeg: 1 }], // inner thigh, toward the other leg
  outer: [[0.16, 0.8, 0], { LeftUpLeg: 1 }],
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
  const hips = bone('Hips', 0, 1, 0);
  const lUp = bone('LeftUpLeg', 0.1, 0, 0, hips), lLeg = bone('LeftLeg', 0, -0.45, 0, lUp), lFoot = bone('LeftFoot', 0, -0.45, 0, lLeg);
  const lToe = bone('LeftToeBase', 0, -0.1, 0.12, lFoot), rUp = bone('RightUpLeg', -0.1, 0, 0, hips), rLeg = bone('RightLeg', 0, -0.45, 0, rUp);
  const list = [hips, lUp, lLeg, lFoot, lToe, rUp, rLeg], at = Object.fromEntries(list.map((b, i) => [b.name, i]));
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
    shapeBody(mesh, shape, key, BULK);
    for (const n of FEET) assert.deepEqual(vert(mesh, n).toArray(), before[n].toArray(), `${n}, ${JSON.stringify(shape)}`);
    assert.notDeepEqual(vert(mesh, 'shin').toArray(), shin.toArray(), `the shin itself does change, ${JSON.stringify(shape)}`);
  }
});

test('shapeBody: thighs grow to the front, back and outside, never across the midline into the other leg', () => {
  for (const shape of [{ legs: 10 }, { build: 10 }, ALL(10)]) {
    const mesh = legRig(), was = Object.fromEntries(Object.keys(LEG_VERTS).map(n => [n, vert(mesh, n)]));
    shapeBody(mesh, shape, key, BULK);
    const label = JSON.stringify(shape);
    near(vert(mesh, 'inner').x, was.inner.x, `inner thigh stays put, ${label}`, 1e-6);
    near(vert(mesh, 'crotch').x, was.crotch.x, `crotch stays on its side, ${label}`, 1e-6);
    assert.ok(vert(mesh, 'outer').x > was.outer.x + 0.001, `outer thigh grows out, ${label}`);
    assert.ok(vert(mesh, 'front').z > was.front.z + 0.001, `front of the thigh grows forward, ${label}`);
  }
  // Slimming still pulls every side in toward the thigh bone, which moves the inner thigh away from the midline.
  const mesh = legRig(), inner = vert(mesh, 'inner'), outer = vert(mesh, 'outer');
  shapeBody(mesh, { legs: -10 }, key, BULK);
  assert.ok(vert(mesh, 'outer').x < outer.x - 0.005 && vert(mesh, 'inner').x > inner.x + 0.005);
});
