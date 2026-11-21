// Fight shorts (src/characters/fight-shorts.js), built on the real kit bodies, stock and with the Lean and Heavy slider
// presets: the weights (they sum to one, the band rides the pelvis alone, the thigh weight only grows down a column, and
// over several rows), the room off the thighs, and the cloth in the poses a fight puts it in: the band must not move when
// a thigh is raised, no triangle may stretch far, and no skin may show through (counted: stance, kicks, knee, a sprawl).
// The cloth is skinned and pushed off the legs on the CPU, in world coordinates, so these tests read its vertex positions.
// The weighted hem (a spring per hem vertex, in the pelvis's frame) is tested at the end: sag, lag and swing back, frame rate, snaps.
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
function fighter(body, shape, weighted = true) {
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
  const shorts = buildShorts({ bones, body: mesh, color: '#c0182b', weighted });
  obj.add(shorts.group); holder.updateMatrixWorld(true);
  const f = { body, shape, holder, mesh, bones, shorts, bind: Object.values(bones).map(b => [b, b.quaternion.clone()]) };
  f.frame = frameOf(f);
  f.rest = { from: at(bones.calf_l).sub(at(bones.thigh_l)), left: f.frame.left.clone(), front: f.frame.front.clone() };   // the left thigh in stance, for kickAt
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
  'head kick': f => turn(f.bones.thigh_l, f.frame.left, at(f.bones.calf_l).sub(at(f.bones.thigh_l)), f.frame.front, 125),
  // a knocked-down or ragdoll body: one leg out and bent, the other out to the side, the spine folded forward
  sprawl(f) {
    turn(f.bones.thigh_l, f.frame.left, at(f.bones.calf_l).sub(at(f.bones.thigh_l)), f.frame.front, 80);
    turn(f.bones.thigh_l, f.frame.front, at(f.bones.calf_l).sub(at(f.bones.thigh_l)), f.frame.left, 40);
    turn(f.bones.calf_l, f.frame.left, at(f.bones.foot_l).sub(at(f.bones.calf_l)), f.frame.front.clone().negate(), 90);
    turn(f.bones.thigh_r, f.frame.front, at(f.bones.calf_r).sub(at(f.bones.thigh_r)), f.frame.left.clone().negate(), 30);
    turn(f.bones.spine_01, f.frame.left, f.frame.up, f.frame.front, 50);
  },
};
function setPose(f, name) {
  for (const [b, q] of f.bind) b.quaternion.copy(q);
  f.holder.updateMatrixWorld(true);
  POSES[name](f);
  f.holder.updateMatrixWorld(true);
}
const posed = (mesh, n = mesh.geometry.attributes.position.count) => Array.from({ length: n }, (_, i) => mesh.getVertexPosition(i, V()).applyMatrix4(mesh.matrixWorld));
// The cloth's vertices in the world, as the last matrix update left them (the shorts follow the update by themselves).
const clothAt = f => { const a = f.shorts.mesh.geometry.attributes.position; return Array.from({ length: a.count }, (_, i) => V().fromBufferAttribute(a, i)); };

// The thighs' total weight at each cloth vertex of the left panel, by row and column.
function thighWeights(f) {
  const { NR, NC } = f.shorts.mesh.userData, g = f.shorts.mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const thighs = ['thigh_l', 'thigh_r'].map(n => f.mesh.skeleton.bones.indexOf(f.bones[n]));
  const total = (i) => { let t = 0; for (let k = 0; k < 4; k++) if (thighs.includes(si.getComponent(i, k))) t += sw.getComponent(i, k); return t; };
  return { NR, NC, at: (side, j, c) => total(side * NR * NC + j * NC + c) };
}

// Skin showing through: body vertices under the shorts (in the bind pose, the side slits excepted) that the posed cloth
// leaves outside, found against the nearest triangle of the cloth panel on the vertex's own side (the two panels' inner
// walls meet on the midline). Returns how many are out by more than 5 mm. A vertex whose nearest cloth is the top half of
// the band (the lip and the first rows) is not counted: that is a raised thigh passing in front of the waist, which the
// band, riding the pelvis, does not cover by design (waist: how many of those there are).
const WAIST_ROWS = 5;
function skinThrough(f) {
  const cloth = f.shorts.mesh, ud = cloth.userData, ix = cloth.geometry.index.array;
  setPose(f, 'stance');
  const o = at(f.bones.pelvis), side = posed(f.mesh).map(p => (V().subVectors(p, o).dot(f.frame.left) >= 0 ? 0 : 1));
  return () => {
    const P = clothAt(f), B = posed(f.mesh), q = V(), tris = [];
    for (let t = 0; t < ix.length; t += 3) {
      const tri = new THREE.Triangle(P[ix[t]], P[ix[t + 1]], P[ix[t + 2]]), c = tri.getMidpoint(V());
      tris.push({ i: ix[t], side: t < ix.length / 2 ? 0 : 1, tri, c, r: Math.max(c.distanceTo(tri.a), c.distanceTo(tri.b), c.distanceTo(tri.c)), n: tri.getNormal(V()) });
    }
    let out = 0, waist = 0, worst = -Infinity;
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
      if (s > 0.005 && Math.floor((hit.t.i % (ud.NR * ud.NC)) / ud.NC) < WAIST_ROWS) waist++;
      else if (s > 0.005) out++;
      if (!(Math.floor((hit.t.i % (ud.NR * ud.NC)) / ud.NC) < WAIST_ROWS)) worst = Math.max(worst, s);
    }
    return { out, waist, worst };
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
    const P = clothAt(f), B = posed(f.mesh).filter((_, i) => f.shorts.mesh.userData.zone[i]);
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
    setPose(f, 'stance'); const rest = clothAt(f);
    for (const pose of ['front kick', 'knee', 'head kick']) {
      setPose(f, pose);
      const P = clothAt(f);
      let worst = 0;
      for (let side = 0; side < 2; side++) for (let j = 0; j < bandRows; j++) for (let c = 0; c < NC; c++) worst = Math.max(worst, P[side * NR * NC + j * NC + c].distanceTo(rest[side * NR * NC + j * NC + c]));
      assert.ok(worst < 0.002, `${name(f)} ${pose}: the band moved ${(worst * 1000).toFixed(1)} mm`);
    }
    setPose(f, 'stance');
  }
});

const MEASURE = !!process.env.SHORTS_MEASURE;           // SHORTS_MEASURE=1 prints the numbers the bounds below are set from
const POSE_BOUND = ['front kick', 'knee', 'head kick', 'sprawl'];

// Measured over the six bodies, the longest edge of a seat or leg triangle, posed over bind (worst), and how many triangles
// are over twice their length (over). The bounds sit just above the measurements: they guard against going back.
const STRETCH = { 'front kick': { worst: 2.1, over: 1 }, knee: { worst: 2.8, over: 12 }, 'head kick': { worst: 3.9, over: 40 }, sprawl: { worst: 3.9, over: 32 } };
test('kicks: the cloth stretches a bounded amount, never a few rows of cloth dragged over the whole thigh', () => {
  for (const f of FIGHTERS) {
    const cloth = f.shorts.mesh, { NR, NC, bandRows } = cloth.userData, ix = cloth.geometry.index.array, n1 = NR * NC;
    setPose(f, 'stance'); const rest = clothAt(f);
    const len = (P, a, b, c) => Math.max(P[a].distanceTo(P[b]), P[b].distanceTo(P[c]), P[c].distanceTo(P[a]));
    for (const pose of POSE_BOUND) {
      setPose(f, pose);
      const P = clothAt(f);
      let worst = 0, over = 0;
      for (let t = 0; t < ix.length; t += 3) {
        const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]];
        if (Math.floor((a % n1) / NC) < bandRows) continue;
        const s = len(P, a, b, c) / Math.max(1e-6, len(rest, a, b, c));
        worst = Math.max(worst, s); if (s > 2) over++;
      }
      if (MEASURE) console.log(`STRETCH ${name(f)} ${pose}: worst ${worst.toFixed(2)}, over twice ${over}`);
      assert.ok(MEASURE || worst < STRETCH[pose].worst, `${name(f)} ${pose}: a triangle stretched ${worst.toFixed(2)} times`);
      assert.ok(MEASURE || over <= STRETCH[pose].over, `${name(f)} ${pose}: ${over} triangles stretched past twice their length`);
    }
    setPose(f, 'stance');
  }
});

// Skin more than 5 mm outside the cloth (vertices of the body under the shorts in the bind pose), over the Lean and Heavy
// bodies: none at all in stance. In the kicks the raised thigh crosses the waist line, where the band rides the pelvis by
// design and the thigh passes in front of it, and the hip skin that follows the thigh pushes out round the back: the
// bounds guard against the count growing, not against it existing.
const SKIN = { 'front kick': 70, knee: 130, 'head kick': 160, sprawl: 95 };
test('no skin through the cloth in stance, and a bounded count in the kicks, the knee and a sprawl (Lean and Heavy)', () => {
  for (const f of FIGHTERS.filter(f => f.shape)) {
    const count = skinThrough(f);
    setPose(f, 'stance');
    const rest = count();
    assert.equal(rest.out, 0, `${name(f)} stance: ${rest.out} vertices show through, up to ${(rest.worst * 1000).toFixed(1)} mm`);
    assert.ok(rest.worst < 0.001, `${name(f)} stance: the skin is at most ${(rest.worst * 1000).toFixed(1)} mm outside the cloth`);
    for (const pose of POSE_BOUND) {
      setPose(f, pose);
      const r = count();
      if (MEASURE) console.log(`SKIN ${name(f)} ${pose}: ${r.out} vertices, worst ${(r.worst * 1000).toFixed(0)} mm, at the waist ${r.waist}`);
      assert.ok(MEASURE || r.out <= SKIN[pose], `${name(f)} ${pose}: ${r.out} vertices show through, up to ${(r.worst * 1000).toFixed(0)} mm`);
    }
    setPose(f, 'stance');
  }
});

test('with no time passing the cloth is a function of the pose: back in stance it is the same shape again, and the same pose gives the same cloth', () => {
  for (const f of FIGHTERS) {
    setPose(f, 'stance'); const rest = clothAt(f);
    setPose(f, 'head kick'); const a = clothAt(f);
    setPose(f, 'knee'); setPose(f, 'head kick'); const b = clothAt(f);
    setPose(f, 'stance'); const again = clothAt(f);
    for (let i = 0; i < rest.length; i++) {
      assert.ok(rest[i].distanceTo(again[i]) < 1e-4, `${name(f)} vertex ${i} does not come back to stance`);
      assert.ok(a[i].distanceTo(b[i]) < 1e-4, `${name(f)} vertex ${i} depends on the pose before`);
    }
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

// The weighted hem. A kick is driven by hand, frame by frame at a given rate: the left thigh up to 125 degrees in 0.15 s, held 0.1 s,
// back down in 0.2 s, then still. The hem is read as the mean of the left panel's hem ring in the pelvis's frame, and compared with
// the same fighter's unweighted shorts (which are rigid with the legs): the difference is the hem's sag and lag.
const kickDeg = t => 125 * (t < 0.15 ? THREE.MathUtils.smoothstep(t / 0.15, 0, 1) : t < 0.25 ? 1 : t < 0.45 ? 1 - THREE.MathUtils.smoothstep((t - 0.25) / 0.2, 0, 1) : 0);
// The pose without touching the cloth (the bones' own matrices only: the shorts follow at the frame's one matrix update).
function kickAt(f, deg) {
  for (const [b, q] of f.bind) b.quaternion.copy(q);
  if (deg) turn(f.bones.thigh_l, f.rest.left, f.rest.from, f.rest.front, deg);
}
function frameOn(f, deg, dt) { kickAt(f, deg); f.shorts.tick(dt); f.holder.updateMatrixWorld(true); }
// Back to stance, the hem hanging at rest (no lag), the way a fresh build is.
function hangAt(f) { kickAt(f, 0); f.holder.updateMatrixWorld(true); f.shorts.update(true); }
function hemRing(f, side = 0) {
  const { NR, NC } = f.shorts.mesh.userData, P = clothAt(f), inv = f.bones.pelvis.matrixWorld.clone().invert();
  return Array.from({ length: NC }, (_, c) => P[side * NR * NC + (NR - 1) * NC + c].applyMatrix4(inv));
}
const hemMean = (f, side) => hemRing(f, side).reduce((a, p) => a.add(p), V()).multiplyScalar(1 / 33);
const BARE = fighter('Male', 'Lean', false), HEAVY_BARE = fighter('Male', 'Heavy', false);
const WEIGHTED = FIGHTERS.find(f => f.body === 'Male' && f.shape === 'Lean'), HEAVY = FIGHTERS.find(f => f.body === 'Male' && f.shape === 'Heavy');
// The kick at fps over T seconds: per frame, time, the hem's offset from the unweighted hem, and the hem itself.
function kick(f, bare, fps, T = 2) {
  const dt = 1 / fps, out = [];
  hangAt(f); hangAt(bare);
  const hang = hemMean(f, 0).sub(hemMean(bare, 0));
  for (let k = 1; k <= Math.round(T * fps); k++) {
    const t = k * dt, d = kickDeg(t);
    frameOn(f, d, dt); frameOn(bare, d, dt);
    const h = hemMean(f, 0);
    out.push({ t, lag: h.clone().sub(hemMean(bare, 0)), hem: h });
  }
  return { out, hang };
}
const lagAt = (out, t) => { const i = out.findIndex(e => e.t >= t - 1e-9), a = out[Math.max(0, i - 1)], b = out[i], f = i > 0 ? (t - a.t) / (b.t - a.t) : 1; return a.lag.clone().lerp(b.lag, f); };

test('the hem hangs a few cm lower in stance (the band does not move, the seat hardly), and the build has no lag', () => {
  for (const [f, bare] of [[WEIGHTED, BARE], [HEAVY, HEAVY_BARE]]) {
    hangAt(f); hangAt(bare);
    const A = clothAt(f), B = clothAt(bare), { NR, NC } = f.shorts.mesh.userData, rows = 9;
    let band = 0, seat = 0, drop = 0, most = 0;
    for (let side = 0; side < 2; side++) for (let j = 0; j < NR; j++) for (let c = 0; c < NC; c++) {
      const i = side * NR * NC + j * NC + c;
      if (j < f.shorts.mesh.userData.bandRows) band = Math.max(band, A[i].distanceTo(B[i]));
      else if (j < NR - rows) seat = Math.max(seat, A[i].distanceTo(B[i]));
      else if (j === NR - 1) { drop += B[i].y - A[i].y; most = Math.max(most, B[i].y - A[i].y); }
    }
    drop /= 2 * NC;
    if (MEASURE) console.log(`HEM ${name(f)}: the hem hangs ${(drop * 100).toFixed(2)} cm lower (most ${(most * 100).toFixed(2)}), the band moved ${(band * 1000).toFixed(3)} mm, the seat ${(seat * 1000).toFixed(2)} mm`);
    assert.ok(band < 0.0005, `${name(f)}: the band moved ${(band * 1000).toFixed(2)} mm`);
    assert.ok(seat < 0.008, `${name(f)}: the seat moved ${(seat * 1000).toFixed(2)} mm`);
    assert.ok(drop > 0.025 && drop < 0.05, `${name(f)}: the hem hangs ${(drop * 100).toFixed(1)} cm lower, not a few`);
  }
});

test('the hem lags a fast kick, swings back past where it hangs, settles without jitter and comes back to the same hang', () => {
  for (const [f, bare] of [[WEIGHTED, BARE], [HEAVY, HEAVY_BARE]]) {
    const { out, hang } = kick(f, bare, 60);
    const move = out.map(e => e.lag.clone().sub(hang));          // the lag proper: the hem's offset beyond its hang
    const peak = Math.max(...move.map(m => m.length()));
    const stop = out.findIndex(e => Math.abs(e.t - 0.45) < 1e-6), trail = move[stop], dir = trail.clone().normalize();   // the leg stops at 0.45 s
    const over = Math.max(...move.slice(stop).map(m => -m.dot(dir)));
    const last = out.at(-1), unsettled = out.filter(e => e.lag.distanceTo(last.lag) > 0.001).at(-1).t;
    let wobble = 0;
    for (let i = 2; i < out.length; i++) if (out[i].t > 1.2) wobble = Math.max(wobble, out[i].hem.clone().sub(out[i - 1].hem).sub(out[i - 1].hem.clone().sub(out[i - 2].hem)).length());
    if (MEASURE) console.log(`HEM ${name(f)} kick: hem off the rigid cloth by up to ${(peak * 100).toFixed(1)} cm, trails ${(trail.length() * 100).toFixed(1)} cm when the leg stops, swings ${(over * 100).toFixed(1)} cm past its hang, within 1 mm of it at ${unsettled.toFixed(2)} s, wobble ${(wobble * 1000).toFixed(3)} mm, hang off by ${(last.lag.distanceTo(hang) * 1000).toFixed(3)} mm`);
    assert.ok(peak > 0.03 && peak < 0.1, `${name(f)}: the hem is ${(peak * 100).toFixed(1)} cm off the rigid cloth in a kick`);
    assert.ok(trail.length() > 0.03, `${name(f)}: the hem trails the stopped leg by only ${(trail.length() * 100).toFixed(1)} cm`);
    assert.ok(over > 0.005, `${name(f)}: the hem swings only ${(over * 100).toFixed(1)} cm back past its hang`);
    assert.ok(unsettled < 1.2, `${name(f)}: still moving ${unsettled.toFixed(2)} s into the kick's recovery`);
    assert.ok(wobble < 0.0005, `${name(f)}: the settled hem jitters ${(wobble * 1000).toFixed(3)} mm`);
    assert.ok(last.lag.distanceTo(hang) < 0.0005, `${name(f)}: the hem hangs ${(last.lag.distanceTo(hang) * 1000).toFixed(2)} mm off where it hung before the kick`);
  }
});

test('the same kick at 30, 60 and 144 fps gives the same hem swing and the same hang', () => {
  const run = Object.fromEntries([30, 60, 144].map(fps => [fps, kick(WEIGHTED, BARE, fps)]));
  const worst = (a, b) => { let w = 0; for (let k = 2; k < 60; k++) w = Math.max(w, lagAt(run[a].out, k / 30).distanceTo(lagAt(run[b].out, k / 30))); return w; };
  const peaks = [30, 60, 144].map(fps => Math.max(...run[fps].out.map(e => e.lag.clone().sub(run[fps].hang).length())));
  if (MEASURE) console.log(`HEM fps: 30 vs 144 ${(worst(30, 144) * 1000).toFixed(2)} mm, 60 vs 144 ${(worst(60, 144) * 1000).toFixed(2)} mm, peaks ${peaks.map(p => (p * 100).toFixed(2)).join(' ')} cm`);
  assert.ok(worst(60, 144) < 0.006, `60 and 144 fps differ by ${(worst(60, 144) * 1000).toFixed(1)} mm`);
  assert.ok(worst(30, 144) < 0.012, `30 and 144 fps differ by ${(worst(30, 144) * 1000).toFixed(1)} mm`);
  assert.ok(Math.max(...peaks) - Math.min(...peaks) < 0.003, `the peak lag differs by ${((Math.max(...peaks) - Math.min(...peaks)) * 1000).toFixed(1)} mm between frame rates`);
  const final = [30, 60, 144].map(fps => run[fps].out.at(-1).hem);
  assert.ok(final[0].distanceTo(final[2]) < 0.0003 && final[1].distanceTo(final[2]) < 0.0003, 'the settled hem is not the same at every frame rate');
});

test('a snap (a knockout, a takedown, a pose blend) or a thrown body does not whip the hem', () => {
  const f = WEIGHTED, bare = BARE;
  const off = () => hemMean(f, 0).distanceTo(hemMean(bare, 0));
  for (const deg of [125, 60, 0]) {
    hangAt(f); hangAt(bare);
    for (let i = 0; i < 30; i++) { frameOn(f, 90 - deg * 0.5, 1 / 60); frameOn(bare, 90 - deg * 0.5, 1 / 60); }   // settled in some other pose first
    frameOn(f, deg, 1 / 60); frameOn(bare, deg, 1 / 60);
    let worst = off();
    for (let i = 0; i < 90; i++) { frameOn(f, deg, 1 / 60); frameOn(bare, deg, 1 / 60); worst = Math.max(worst, off()); }
    if (MEASURE) console.log(`HEM snap to ${deg}: hem at most ${(worst * 100).toFixed(1)} cm from the rigid cloth`);
    assert.ok(worst < 0.1, `a snap to ${deg} degrees threw the hem ${(worst * 100).toFixed(1)} cm out`);
    for (const p of clothAt(f)) assert.ok(Number.isFinite(p.x + p.y + p.z), 'a cloth vertex is not a number after a snap');
  }
  // The whole body moved 3.6 m and turned in one frame: only the legs against the hips swing the hem, so nothing happens to it.
  hangAt(f); const before = hemMean(f, 0);
  f.holder.position.add(V(3, 0, -2)); f.holder.rotation.y += 2;
  frameOn(f, 0, 1 / 60); const after = hemMean(f, 0);
  f.holder.position.add(V(-3, 0, 2)); f.holder.rotation.y -= 2; f.holder.updateMatrixWorld(true);
  assert.ok(before.distanceTo(after) < 0.0005, `a thrown body moved the hem ${(before.distanceTo(after) * 1000).toFixed(2)} mm in its own frame`);
  hangAt(f);
});

test('no skin through the cloth while the hem is swinging (Lean and Heavy, a head kick at 60 fps)', () => {
  for (const [f, bare] of [[WEIGHTED, BARE], [HEAVY, HEAVY_BARE]]) {
    const count = skinThrough(f);
    hangAt(f); hangAt(bare);
    const marks = new Set([3, 6, 9, 12, 18, 24, 30, 36]);
    for (let k = 1; k <= 40; k++) {
      frameOn(f, kickDeg(k / 60), 1 / 60);
      if (!marks.has(k)) continue;
      const r = count();
      if (MEASURE) console.log(`SWING ${name(f)} frame ${k}: ${r.out} vertices show through, worst ${(r.worst * 1000).toFixed(0)} mm`);
      assert.ok(r.out <= SKIN['head kick'], `${name(f)} frame ${k} of a kick: ${r.out} vertices show through`);
    }
    hangAt(f);
  }
});
