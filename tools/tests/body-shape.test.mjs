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
const { BONE_GAIN, SHAPE_KEYS, boneGain, buildAmount, isStock, shapeBody, sliderValue } = await import('../../src/characters/body-shape.js');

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

test('build: each weight class keeps its own range, and stock is exactly what it was', () => {
  for (const [bulk, lo, hi] of [[0.3, 0, 0.3], [0.55, 0.125, 0.425], [0.9, 0.3, 0.6]]) {
    assert.equal(buildAmount(bulk, undefined), bulk / 2);
    assert.equal(buildAmount(bulk, { build: 0 }), bulk / 2);
    near(buildAmount(bulk, { build: -10 }), lo, 'build -10');
    near(buildAmount(bulk, { build: 10 }), hi, 'build +10');
  }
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
    for (const t of [0, 0.5, 1]) assert.equal(boneGain(name, t, ALL(10)), 0, `${name} never moves`);
  }
  for (const name of ['Spine', 'Spine1', 'Spine2', 'Neck', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftUpLeg', 'LeftLeg']) {
    for (let t = 0; t <= 1; t += 0.05) {
      for (const shape of [ALL(10), ALL(-10)]) {
        const g = boneGain(name, t, shape, -1);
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
