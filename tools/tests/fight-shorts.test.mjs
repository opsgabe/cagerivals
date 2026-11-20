// Fight shorts (src/characters/fight-shorts.js), built on the real kit bodies, stock and with the Lean and Heavy slider
// presets: the weights (they sum to one, the band rides the pelvis alone, the thigh weight only grows down a column, and
// over several rows), the room off the thighs, and the cloth in the poses a fight puts it in: the band must not move when
// a thigh is raised, no triangle may stretch far, and no skin may show through (counted, stance and kicks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

// 'three' is a bare name the page maps in its import map; here it maps to the vendored copy.
const THREE_URL = new URL('../../src/vendor/three/three.module.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(name, context, next) {
  if (name === 'three') return { url: ${JSON.stringify(THREE_URL)}, shortCircuit: true };
  return next(name, context);
}`)}`);
// The FBX loader only touches the DOM for textures; the cloth's texture is drawn on a canvas that takes any call and keeps nothing.
const canvas2d = new Proxy({}, {
  get: (t, k) => (k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : k in t ? t[k] : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
});
globalThis.self ??= globalThis;
globalThis.document ??= {
  createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} }),
  createElement: () => ({ style: {}, width: 1, height: 1, getContext: () => canvas2d }),
};
const THREE = await import('three');
const { FBXLoader } = await import('../../src/vendor/three/addons/loaders/FBXLoader.js');
const { shapeBody } = await import('../../src/characters/body-shape.js');
const { KIT_TO_MIXAMO } = await import('../../src/characters/base-character.js');
const { buildShorts } = await import('../../src/characters/fight-shorts.js');

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
// fight.js's BULK and bulkUp (not exported): a Middleweight, the bodies as thick as in a fight.
const BULK = { Spine: 1.08, Spine1: 1.12, Spine2: 1.12, Neck: 1.1, LeftShoulder: 1.05, RightShoulder: 1.05, LeftArm: 1.25, RightArm: 1.25, LeftForeArm: 1.2, RightForeArm: 1.2, LeftUpLeg: 1.25, RightUpLeg: 1.25, LeftLeg: 1.2, RightLeg: 1.2 };
const keyOf = b => KIT_TO_MIXAMO[b.name.replace(/^mixamorig:?/, '').replace(/^.*:/, '')];
function bulkUp(mesh, amount) {
  const { bones, boneInverses } = mesh.skeleton, bindPos = boneInverses.map(m => V().setFromMatrixPosition(m.clone().invert()));
  const segs = bones.map((b, i) => { const f = BULK[keyOf(b)], ci = bones.findIndex(c => c.parent === b); return f ? { line: new THREE.Line3(bindPos[i], ci >= 0 ? bindPos[ci] : bindPos[i]), f: (f - 1) * amount } : null; });
  const pos = mesh.geometry.attributes.position, si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight, v = V(), p = V(), d = V();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix); d.set(0, 0, 0);
    for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j), s = segs[si.getComponent(i, j)]; if (w && s) { s.line.closestPointToPoint(v, true, p); d.addScaledVector(p.subVectors(v, p), s.f * w); } }
    v.add(d).applyMatrix4(mesh.bindMatrixInverse); pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
}
// The slider presets of ui/body-sliders.js (that module draws a menu, so its table is copied here).
const SHAPES = {
  Lean: { build: -8, shoulders: -4, chest: -4, arms: -4, forearms: -2, waist: -6, legs: -5, neck: -4 },
  Heavy: { build: 10, shoulders: 7, chest: 10, arms: 9, forearms: 5, waist: 5, legs: 10, neck: 5 },
};

// A fighter as fight.js dresses one: bulked, 1.8 m tall, reshaped by its sliders, then the shorts.
function fighter(body, shape) {
  const buf = fs.readFileSync(new URL(`../../assets/models/characters/base/Superhero_${body}_FullBody.fbx`, import.meta.url));
  const warn = console.warn; console.warn = () => {};
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  console.warn = warn;
  let mesh = null;
  obj.traverse(o => { if (o.isSkinnedMesh && (!mesh || o.geometry.attributes.position.count > mesh.geometry.attributes.position.count)) mesh = o; });
  const holder = new THREE.Group(); holder.add(obj);
  bulkUp(mesh, 0.55 / 2);
  const box = new THREE.Box3().setFromObject(obj), h = box.max.y - box.min.y;
  obj.scale.multiplyScalar(1.8 / h);
  // The sliders reshape the mesh after the height is set, and before any matrices are updated (a skinned mesh takes its
  // inverse bind matrix from its world matrix once they are, which this pass must not see), as fight.js does.
  if (shape) shapeBody(mesh, SHAPES[shape], keyOf);
  holder.updateMatrixWorld(true);
  const bones = Object.fromEntries(mesh.skeleton.bones.map(b => [b.name.replace(/^.*:/, ''), b]));
  const shorts = buildShorts({ bones, body: mesh, color: '#c0182b' });
  obj.add(shorts.group); holder.updateMatrixWorld(true);
  const f = { body, shape, holder, mesh, bones, shorts, bind: Object.values(bones).map(b => [b, b.quaternion.clone()]) };
  f.frame = frameOf(f);
  return f;
}
const at = b => V().setFromMatrixPosition(b.matrixWorld);
// The body's own axes in the world: up, to its left, to its front.
function frameOf({ bones }) {
  const up = at(bones.spine_01).sub(at(bones.pelvis)).normalize(), left = at(bones.thigh_l).sub(at(bones.thigh_r));
  left.addScaledVector(up, -left.dot(up)).normalize();
  const front = V().crossVectors(left, up);
  if (at(bones.ball_l).sub(at(bones.foot_l)).dot(front) < 0) front.negate();
  return { up, left, front: front.normalize() };
}
// Turn a bone about a world axis by deg, in the direction that carries `from` (a vector along the limb) toward `want`.
function turn(bone, axis, from, want, deg) {
  const wq = bone.getWorldQuaternion(new THREE.Quaternion()), pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  const sign = Math.sign(V().crossVectors(axis, from).dot(want)) || 1;
  const q = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(deg * sign)).multiply(wq);
  bone.quaternion.copy(pq.invert().multiply(q)); bone.updateMatrixWorld(true);
}
const POSES = {
  stance() {},
  'front kick': f => turn(f.bones.thigh_l, f.frame.left, at(f.bones.calf_l).sub(at(f.bones.thigh_l)), f.frame.front, 60),
  knee(f) {
    turn(f.bones.thigh_l, f.frame.left, at(f.bones.calf_l).sub(at(f.bones.thigh_l)), f.frame.front, 100);
    turn(f.bones.calf_l, f.frame.left, at(f.bones.foot_l).sub(at(f.bones.calf_l)), f.frame.front.clone().negate(), 100);
  },
};
function setPose(f, name) {
  for (const [b, q] of f.bind) b.quaternion.copy(q);
  f.holder.updateMatrixWorld(true);
  POSES[name](f);
  f.holder.updateMatrixWorld(true);
}
const posed = (mesh, n = mesh.geometry.attributes.position.count) => Array.from({ length: n }, (_, i) => mesh.getVertexPosition(i, V()).applyMatrix4(mesh.matrixWorld));

// The thighs' total weight at each cloth vertex of the left panel, by row and column.
function thighWeights(f) {
  const { NR, NC } = f.shorts.mesh.userData, g = f.shorts.mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const thighs = ['thigh_l', 'thigh_r'].map(n => f.mesh.skeleton.bones.indexOf(f.bones[n]));
  const total = (i) => { let t = 0; for (let k = 0; k < 4; k++) if (thighs.includes(si.getComponent(i, k))) t += sw.getComponent(i, k); return t; };
  return { NR, NC, at: (side, j, c) => total(side * NR * NC + j * NC + c) };
}

// Skin showing through: body vertices under the shorts (in the bind pose, the side slits excepted) that the posed cloth
// leaves outside, found against the nearest triangle of the cloth panel on the vertex's own side (the two panels' inner
// walls meet on the midline). Returns how many are out by more than 5 mm.
function skinThrough(f) {
  const cloth = f.shorts.mesh, ud = cloth.userData, ix = cloth.geometry.index.array;
  setPose(f, 'stance');
  const o = at(f.bones.pelvis), side = posed(f.mesh).map(p => (V().subVectors(p, o).dot(f.frame.left) >= 0 ? 0 : 1));
  return () => {
    const P = posed(cloth), B = posed(f.mesh), q = V(), tris = [];
    for (let t = 0; t < ix.length; t += 3) {
      const tri = new THREE.Triangle(P[ix[t]], P[ix[t + 1]], P[ix[t + 2]]), c = tri.getMidpoint(V());
      tris.push({ side: t < ix.length / 2 ? 0 : 1, tri, c, r: Math.max(c.distanceTo(tri.a), c.distanceTo(tri.b), c.distanceTo(tri.c)), n: tri.getNormal(V()) });
    }
    let out = 0, worst = -Infinity;
    for (let i = 0; i < B.length; i++) {
      if (!ud.zone[i]) continue;
      let best = Infinity, hit = null;
      for (const t of tris) {
        if (t.side !== side[i] || B[i].distanceTo(t.c) - t.r > best) continue;
        t.tri.closestPointToPoint(B[i], q);
        const d = q.distanceTo(B[i]);
        if (d < best) { best = d; hit = { t, q: q.clone() }; }
      }
      const s = V().subVectors(B[i], hit.q).dot(hit.t.n);   // > 0: outside the cloth
      if (s > 0.005) out++;
      worst = Math.max(worst, s);
    }
    return { out, worst };
  };
}

const BODIES = [['Male', null], ['Female', null], ['Male', 'Lean'], ['Male', 'Heavy'], ['Female', 'Lean'], ['Female', 'Heavy']];
const FIGHTERS = BODIES.map(([body, shape]) => fighter(body, shape));
const name = f => `${f.body} ${f.shape ?? 'stock'}`;

test('weights: every vertex sums to one, and the band and its lip carry no thigh weight at all', () => {
  for (const f of FIGHTERS) {
    const g = f.shorts.mesh.geometry, sw = g.attributes.skinWeight, th = thighWeights(f), { bandRows } = f.shorts.mesh.userData;
    assert.ok(bandRows >= 9, 'the band is several rows');
    for (let i = 0; i < sw.count; i++) {
      const sum = [0, 1, 2, 3].reduce((s, k) => s + sw.getComponent(i, k), 0);
      assert.ok(Math.abs(sum - 1) < 1e-4, `${name(f)} vertex ${i}: weights sum to ${sum}`);
    }
    for (let side = 0; side < 2; side++) for (let j = 0; j < bandRows; j++) for (let c = 0; c < th.NC; c++) {
      assert.ok(th.at(side, j, c) < 1e-6, `${name(f)} band row ${j} column ${c} has thigh weight ${th.at(side, j, c)}`);
    }
  }
});

test('weights: the thigh weight only grows down a column, and takes several rows to do it', () => {
  for (const f of FIGHTERS) {
    const th = thighWeights(f), { bandRows } = f.shorts.mesh.userData;
    for (let side = 0; side < 2; side++) for (let c = 0; c < th.NC; c++) {
      let jump = 0;
      for (let j = bandRows; j < th.NR; j++) {
        const d = th.at(side, j, c) - th.at(side, j - 1, c);
        assert.ok(d > -1e-6, `${name(f)} column ${c}: the thigh weight drops by ${-d} at row ${j}`);
        if (j > bandRows) jump = Math.max(jump, th.at(side, j, c) - th.at(side, j - 2, c));
      }
      // no jump from nothing to all inside two rows: a raised thigh would pull one row into long thin triangles
      assert.ok(jump < 0.6, `${name(f)} column ${c}: the thigh weight rises by ${jump.toFixed(2)} within two rows`);
      // the first three rows under the band stay mostly with the pelvis
      assert.ok(th.at(side, bandRows + 2, c) < 0.5, `${name(f)} column ${c}: ${th.at(side, bandRows + 2, c).toFixed(2)} thigh three rows under the band`);
    }
  }
});

test('room: the legs stand well off the thighs, and the hem is looser than the seat', () => {
  for (const f of FIGHTERS) {
    setPose(f, 'stance');
    const P = posed(f.shorts.mesh), B = posed(f.mesh).filter((_, i) => f.shorts.mesh.userData.zone[i]);
    const { NC } = f.shorts.mesh.userData, n = f.shorts.mesh.userData.NR;
    // the outer half of the left panel (lateral, front and back; not the inner wall on the midline), at a row near the hem and one under the crotch
    const gap = j => {
      let sum = 0, k = 0;
      for (let c = 2; c < 10; c++) { const p = P[j * NC + c]; sum += Math.sqrt(B.reduce((d, b) => Math.min(d, b.distanceToSquared(p)), Infinity)); k++; }
      return sum / k;
    };
    const hem = gap(n - 2), upper = gap(n - 8);
    assert.ok(hem > 0.045, `${name(f)}: ${(hem * 100).toFixed(1)} cm of room at the hem`);
    assert.ok(upper > 0.03, `${name(f)}: ${(upper * 100).toFixed(1)} cm of room under the crotch`);
    assert.ok(hem > upper, `${name(f)}: the hem (${hem.toFixed(3)}) is looser than under the crotch (${upper.toFixed(3)})`);
  }
});

test('the band rides the pelvis: a raised thigh does not move it', () => {
  for (const f of FIGHTERS) {
    const { NR, NC, bandRows } = f.shorts.mesh.userData, nv = f.shorts.mesh.geometry.attributes.position.count;
    setPose(f, 'stance'); const rest = posed(f.shorts.mesh, nv);
    for (const pose of ['front kick', 'knee']) {
      setPose(f, pose);
      const P = posed(f.shorts.mesh, nv);
      let worst = 0;
      for (let side = 0; side < 2; side++) for (let j = 0; j < bandRows; j++) for (let c = 0; c < NC; c++) worst = Math.max(worst, P[side * NR * NC + j * NC + c].distanceTo(rest[side * NR * NC + j * NC + c]));
      assert.ok(worst < 0.002, `${name(f)} ${pose}: the band moved ${(worst * 1000).toFixed(1)} mm`);
    }
    setPose(f, 'stance');
  }
});

// Measured worst case of the longest edge of a seat or leg triangle, posed over bound, over the six bodies: 2.7 (front
// kick) and 3.7 (knee); triangles over twice their length: 8 and 36 at most. The bounds only guard against going back.
test('kicks: the cloth stretches a bounded amount, never a few rows of cloth dragged over the whole thigh', () => {
  const bound = { 'front kick': { worst: 3.0, over: 11 }, knee: { worst: 4.1, over: 42 } };
  for (const f of FIGHTERS) {
    const cloth = f.shorts.mesh, { NR, NC, bandRows } = cloth.userData, nv = cloth.geometry.attributes.position.count, ix = cloth.geometry.index.array, n1 = NR * NC;
    setPose(f, 'stance'); const rest = posed(cloth, nv);
    const len = (P, a, b, c) => Math.max(P[a].distanceTo(P[b]), P[b].distanceTo(P[c]), P[c].distanceTo(P[a]));
    for (const pose of ['front kick', 'knee']) {
      setPose(f, pose);
      const P = posed(cloth, nv);
      let worst = 0, over = 0;
      for (let t = 0; t < ix.length; t += 3) {
        const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]];
        if (Math.floor((a % n1) / NC) < bandRows) continue;
        const s = len(P, a, b, c) / Math.max(1e-6, len(rest, a, b, c));
        worst = Math.max(worst, s); if (s > 2) over++;
      }
      assert.ok(worst < bound[pose].worst, `${name(f)} ${pose}: a triangle stretched ${worst.toFixed(2)} times`);
      assert.ok(over <= bound[pose].over, `${name(f)} ${pose}: ${over} triangles stretched past twice their length`);
    }
    setPose(f, 'stance');
  }
});

// Measured, skin more than 5 mm outside the cloth (vertices): stance 0 for all six bodies; front kick at most 53, knee at
// most 230, for the Lean and Heavy bodies. In the knee the raised thigh crosses the waist line, where the band rides the
// pelvis by design. The bounds guard against the count growing, not against it existing.
test('no skin through the cloth in stance, and a bounded count in the kick and the knee (Lean and Heavy)', () => {
  const bound = { 'front kick': 60, knee: 270 };
  for (const f of FIGHTERS.filter(f => f.shape)) {
    const count = skinThrough(f);
    setPose(f, 'stance');
    const rest = count();
    assert.equal(rest.out, 0, `${name(f)} stance: ${rest.out} vertices show through, up to ${(rest.worst * 1000).toFixed(1)} mm`);
    assert.ok(rest.worst < 0.001, `${name(f)} stance: the skin is at most ${(rest.worst * 1000).toFixed(1)} mm outside the cloth`);
    for (const pose of ['front kick', 'knee']) {
      setPose(f, pose);
      const r = count();
      assert.ok(r.out <= bound[pose], `${name(f)} ${pose}: ${r.out} vertices show through, up to ${(r.worst * 1000).toFixed(0)} mm`);
    }
    setPose(f, 'stance');
  }
});

test('the shorts are two meshes on one geometry and a small budget', () => {
  for (const f of FIGHTERS) {
    const { group, mesh, triangles } = f.shorts;
    assert.equal(group.children.length, 2, 'outside and inside');
    assert.equal(group.children[1].geometry, mesh.geometry, 'the inside shares the outside geometry');
    assert.ok(mesh.userData.zone.reduce((a, b) => a + b, 0) > 1000, `${name(f)}: the zone the skin test looks at is not empty`);
    assert.ok(triangles > 2000 && triangles <= 3400, `${name(f)}: ${triangles} triangles`);
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.array.length; i++) assert.ok(Number.isFinite(pos.array[i]), `${name(f)}: a vertex is not a number`);
  }
});
