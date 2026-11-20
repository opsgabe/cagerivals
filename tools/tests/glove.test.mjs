// MMA gloves (src/characters/glove.js), grown on the real kit bodies: hand-sized leather that sits on the skin,
// a thin knuckle pad, open fingers and thumb, a wrist wrap with a strap, and a small budget. Checked in the bind
// pose and in the fist the fight forces the hand into (curlFist), where a pad can pinch into the knuckles or balloon.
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
// The FBX loader only touches the DOM for textures, which these checks never draw.
globalThis.self ??= globalThis;
globalThis.document ??= { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} }), createElement: () => ({ style: {}, getContext: () => null }) };
const THREE = await import('three');
const { FBXLoader } = await import('../../src/vendor/three/addons/loaders/FBXLoader.js');
const { GLOVE, curlFist, gloveSurface } = await import('../../src/characters/glove.js');
const { shapeBody } = await import('../../src/characters/body-shape.js');
const { KIT_TO_MIXAMO } = await import('../../src/characters/base-character.js');

function kitBody(body, shape = null) {
  const buf = fs.readFileSync(new URL(`../../assets/models/characters/base/Superhero_${body}_FullBody.fbx`, import.meta.url));
  const warn = console.warn; console.warn = () => {};
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  console.warn = warn;
  let mesh = null;
  obj.traverse(o => { if (o.isSkinnedMesh && (!mesh || o.geometry.attributes.position.count > mesh.geometry.attributes.position.count)) mesh = o; });
  if (shape) shapeBody(mesh, shape, b => KIT_TO_MIXAMO[b.name.replace(/^mixamorig:?/, '')]); // the way fight.js shapes it before growing the gloves
  obj.updateMatrixWorld(true);
  const names = mesh.skeleton.bones.map(b => b.name.replace(/^.*:/, ''));
  const bone = n => new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[names.indexOf(n)].clone().invert());
  const toBind = a => Array.from({ length: a.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(mesh.bindMatrix));
  const surface = gloveSurface(mesh), glove = surface.geometry;
  const byName = Object.fromEntries(mesh.skeleton.bones.map(b => [b.name.replace(/^.*:/, ''), b]));
  return { mesh, bone, skin: toBind(mesh.geometry.attributes.position), glove, source: surface.source, toBind, byName };
}
// Posed in the fist (metres, and shares of the made thickness): a few vertices in the finger webs, where the skin itself
// crumples, dip up to 6 mm under it; 99% of the leather stays outside it. Measured: -6 mm, -0.4 mm, 16.7 mm, 0.68, 1.00.
const MIN_SINK = 0.0075, MIN_SINK_P1 = 0.001, MAX_BALLOON = 0.0185, MIN_KEEP = 0.6, MAX_STRETCH = 1.01; // metres: how far the posed leather may sink into, or stand off, the skin
const BODIES = Object.fromEntries(['Male', 'Female'].map(b => [b, kitBody(b)]));
// Nearest point of a cloud, brute force over the points near the hand only.
const nearest = (p, cloud) => cloud.reduce((d, q) => Math.min(d, p.distanceToSquared(q)), Infinity) ** 0.5;

// The skin as triangles in a grid: the closest triangle to a point, to read the skin's normal there.
class Skin {
  constructor(points, triangles, bones, cell = 0.04) {
    this.cell = cell; this.grid = new Map();
    const normals = new Map(), n = new THREE.Vector3(); // smooth normals: the faces round each position (the mesh is split at its seams), by area
    const key = p => `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)},${Math.round(p.z * 1e5)}`;
    for (const [a, b, c] of triangles) {
      n.crossVectors(points[b].clone().sub(points[a]), points[c].clone().sub(points[a]));
      for (const i of [a, b, c]) normals.set(key(points[i]), (normals.get(key(points[i])) ?? new THREE.Vector3()).add(n));
    }
    for (const [a, b, c] of triangles) {
      const tri = new THREE.Triangle(points[a], points[b], points[c]), box = new THREE.Box3().setFromPoints([points[a], points[b], points[c]]);
      tri.ns = [a, b, c].map(i => normals.get(key(points[i])).clone().normalize());
      tri.bone = bones[a];
      for (let x = Math.floor(box.min.x / cell); x <= Math.floor(box.max.x / cell); x++)
        for (let y = Math.floor(box.min.y / cell); y <= Math.floor(box.max.y / cell); y++)
          for (let z = Math.floor(box.min.z / cell); z <= Math.floor(box.max.z / cell); z++) {
            const k = `${x},${y},${z}`;
            if (!this.grid.has(k)) this.grid.set(k, []);
            this.grid.get(k).push(tri);
          }
    }
  }
  // The skin's smooth normal at the point of the part (bone) nearest to p: where skin touches skin, as the
  // fingers do against the palm in a fist, only the part's own surface counts.
  normalAt(p, bone) {
    const cx = Math.floor(p.x / this.cell), cy = Math.floor(p.y / this.cell), cz = Math.floor(p.z / this.cell), q = new THREE.Vector3();
    let best = Infinity, n = new THREE.Vector3();
    const w = new THREE.Vector3();
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++)
      for (const tri of this.grid.get(`${x},${y},${z}`) ?? []) {
        if (tri.bone !== bone) continue;
        tri.closestPointToPoint(p, q);
        const d = p.distanceTo(q);
        if (d < best) { best = d; tri.getBarycoord(q, w); n.set(0, 0, 0).addScaledVector(tri.ns[0], w.x).addScaledVector(tri.ns[1], w.y).addScaledVector(tri.ns[2], w.z); }
      }
    return n.normalize();
  }
}
const REACH = 0.2; // metres from the wrist joint: the hand, the wrap and a margin
// How the leather sits on one hand as it is posed now (a body from kitBody): for every glove vertex, how far it
// stands off the skin point it grew from along the skin's normal there (`along`, negative: sunk into the skin),
// its straight distance from that point (`length`) and the thickness it was made with (`made`). Leather only.
function fit({ mesh, glove, source }, wristName) {
  const world = (m, i) => m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld);
  const wrist = new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.bones.find(b => b.name.replace(/^.*:/, '') === wristName).matrixWorld);
  const idx = mesh.geometry.index ? mesh.geometry.index.array : null, n = idx ? idx.length : mesh.geometry.attributes.position.count;
  const pts = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) => world(mesh, i)), tris = [];
  for (let c = 0; c < n; c += 3) {
    const t = [0, 1, 2].map(k => (idx ? idx[c + k] : c + k));
    if (t.every(i => pts[i].distanceTo(wrist) < REACH)) tris.push(t);
  }
  const dominant = (m, i) => { let best = -1, id = 0; for (let j = 0; j < 4; j++) { const w = m.geometry.attributes.skinWeight.getComponent(i, j); if (w > best) { best = w; id = m.geometry.attributes.skinIndex.getComponent(i, j); } } return id; };
  const skin = new Skin(pts, tris, Array.from({ length: pts.length }, (_, i) => dominant(mesh, i)));
  const gm = new THREE.SkinnedMesh(glove, new THREE.MeshBasicMaterial());
  gm.bind(mesh.skeleton, mesh.bindMatrix); gm.position.copy(mesh.position); gm.quaternion.copy(mesh.quaternion); gm.scale.copy(mesh.scale);
  gm.parent = mesh.parent; gm.updateMatrixWorld(true);
  const si = glove.attributes.skinIndex, sw = glove.attributes.skinWeight, bone = new THREE.Matrix4(), from = new THREE.Vector3(), to = new THREE.Vector3();
  const out = { along: [], length: [], made: [], leather: [] };
  for (let c = 0; c < glove.attributes.position.count; c++) {
    const g = world(gm, c);
    if (g.distanceTo(wrist) > REACH || source.offset[c] < GLOVE.rim - 1e-6) continue; // (the rims close down under the skin on purpose)
    // The skin point it grew from, carried by the same bones with the same weights.
    from.fromArray(source.skin, c * 3).applyMatrix4(mesh.bindMatrix); to.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const w = sw.getComponent(c, j);
      if (w) to.addScaledVector(from.clone().applyMatrix4(bone.multiplyMatrices(mesh.skeleton.bones[si.getComponent(c, j)].matrixWorld, mesh.skeleton.boneInverses[si.getComponent(c, j)])), w);
    }
    to.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld);
    const nrm = skin.normalAt(to, dominant({ geometry: glove }, c));
    out.along.push(g.clone().sub(to).dot(nrm)); out.length.push(g.distanceTo(to)); out.made.push(source.offset[c]);
  }
  return out;
}
const sorted = a => [...a].sort((x, y) => x - y), pct = (a, q) => a[Math.floor((a.length - 1) * q)];

for (const [body, { mesh, bone, skin, glove, toBind }] of Object.entries(BODIES)) {
  const P = toBind(glove.attributes.position);
  for (const s of ['l', 'r']) {
    const wrist = bone(`hand_${s}`), knuckle = bone(`middle_01_${s}`);
    const near = (pts, r) => pts.filter(p => p.distanceTo(wrist) < r);
    const hand = near(skin, 0.3), mine = near(P, 0.3);

    const handOf = b => ({ left: s === 'l', wrist: b.byName[`hand_${s}`], finger: (n, k) => b.byName[k < 4 ? `${n}_0${k}_${s}` : `${n}_04_leaf_${s}`], thumb: k => b.byName[k < 4 ? `thumb_0${k}_${s}` : `thumb_04_leaf_${s}`] });
    const check = (name, f) => {
      const along = sorted(f.along), ratio = sorted(f.length.map((l, i) => l / f.made[i])), asked = sorted(f.along.map((a, i) => a / f.made[i]));
      if (process.env.GLOVE_STATS) console.log(`      ${body} ${s} ${name}: along skin min ${(along[0] * 1000).toFixed(2)} mm, p1 ${(pct(along, 0.01) * 1000).toFixed(2)}, max ${(along.at(-1) * 1000).toFixed(2)}; share of made thickness min ${asked[0].toFixed(2)}, p1 ${pct(asked, 0.01).toFixed(2)}, p99 ${pct(asked, 0.99).toFixed(2)}, max ${asked.at(-1).toFixed(2)}; length ratio min ${ratio[0].toFixed(2)} max ${ratio.at(-1).toFixed(2)}`);
      return { along, ratio, asked };
    };

    test(`${body} ${s}: the glove sits on the skin, never inside it or more than the knuckle pad off it`, () => {
      assert.ok(mine.length > 300, `${mine.length} glove vertices on this hand`);
      const f = check('bind', fit(BODIES[body], `hand_${s}`));
      assert.ok(f.along[0] > 0.0005, `closest leather to the skin ${f.along[0]}`);
      assert.ok(f.along.at(-1) <= GLOVE.pad + 0.001, `furthest leather from the skin ${f.along.at(-1)}`);
      assert.ok(GLOVE.pad >= 0.015 && GLOVE.pad <= 0.02, 'a 4 oz knuckle pad: 1.5 to 2 cm');
    });

    test(`${body} ${s}: in the fist the fight forces the hand into, the leather neither sinks into the knuckles nor balloons`, () => {
      const fist = kitBody(body);
      curlFist(handOf(fist));
      fist.mesh.parent.updateMatrixWorld(true);
      const f = check('fist', fit(fist, `hand_${s}`));
      // The minimum: the leather stays outside the skin, and no pad pinches to a fraction of its thickness.
      assert.ok(f.along[0] > -MIN_SINK, `deepest into the skin ${f.along[0]}`);
      assert.ok(pct(f.along, 0.01) > -MIN_SINK_P1, `1% of the leather is more than ${MIN_SINK_P1} inside the skin: ${pct(f.along, 0.01)}`);
      assert.ok(f.ratio[0] > MIN_KEEP, `the leather pinches to ${f.ratio[0]} of its thickness`);
      // The maximum: the pad stays a thin pad.
      assert.ok(f.along.at(-1) < MAX_BALLOON, `furthest leather from the skin ${f.along.at(-1)}`);
      assert.ok(f.ratio.at(-1) < MAX_STRETCH, `the leather balloons to ${f.ratio.at(-1)} times its thickness`);
    });

    test(`${body} ${s}: hand-sized, the fingers past their first joint and the thumb are bare`, () => {
      const fwd = knuckle.clone().sub(wrist).normalize();
      const reach = Math.max(...mine.map(p => p.clone().sub(wrist).dot(fwd)));
      // Nothing past the first finger joint plus the pad's own roll-off.
      for (const f of ['index', 'middle', 'ring', 'pinky']) {
        const tip = bone(`${f}_03_${s}`), mid = bone(`${f}_02_${s}`);
        assert.ok(nearest(tip, mine) > 0.015, `${f} tip bare`);
        assert.ok(nearest(mid, mine) > 0.005, `${f} middle joint bare`);
      }
      for (const t of ['thumb_03', 'thumb_04_leaf']) assert.ok(nearest(bone(`${t}_${s}`), mine) > 0.015, `${t} bare`);
      const firstJoint = Math.max(...['index', 'middle', 'ring', 'pinky'].map(f => bone(`${f}_02_${s}`).sub(wrist).dot(fwd)));
      assert.ok(reach < firstJoint + 0.01, `the glove ends at the first finger joint: ${reach} vs ${firstJoint}`);
      // The wrap: up the forearm by GLOVE.wrap, plus its thickness.
      const back = -Math.min(...mine.map(p => p.clone().sub(wrist).dot(fwd)));
      assert.ok(back > GLOVE.wrap - 0.01 && back < GLOVE.wrap + 0.01, `wrap length ${back}`);
    });
  }

  test(`${body}: one leather and one strap group, weights intact, a small triangle budget`, () => {
    assert.deepEqual(glove.groups.map(g => g.materialIndex), [0, 1]);
    assert.ok(glove.groups[1].count / 3 > 60, 'the strap is a full band');
    const tris = glove.attributes.position.count / 3;
    assert.ok(tris < 9000, `${tris} triangles for both gloves`); // the boxes they replace were about 7400
    const w = glove.attributes.skinWeight, idx = glove.attributes.skinIndex, bones = mesh.skeleton.bones.length;
    for (let i = 0; i < w.count; i++) {
      const sum = w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i);
      assert.ok(Math.abs(sum - 1) < 1e-3, `weights sum to 1 at ${i}: ${sum}`);
      for (let j = 0; j < 4; j++) assert.ok(idx.getComponent(i, j) < bones);
    }
  });
}

// Body sliders at the top of their range (src/characters/body-shape.js) thicken the arms and forearms the gloves
// grow from; the wrap, pad and loops have to follow, bind pose and fist, for both hands.
for (const body of ['Male', 'Female']) {
  for (const s of ['l', 'r']) {
    test(`${body} ${s}: arms and forearms sliders at +10, the gloves still fit in the bind pose and the fist`, () => {
      const thick = kitBody(body, { arms: 10, forearms: 10 });
      const bind = fit(thick, `hand_${s}`);
      const a = sorted(bind.along);
      assert.ok(a[0] > 0.0005 && a.at(-1) <= GLOVE.pad + 0.001, `bind pose: ${a[0]} to ${a.at(-1)} off the skin`);
      const hand = { left: s === 'l', wrist: thick.byName[`hand_${s}`], finger: (n, k) => thick.byName[k < 4 ? `${n}_0${k}_${s}` : `${n}_04_leaf_${s}`], thumb: k => thick.byName[k < 4 ? `thumb_0${k}_${s}` : `thumb_04_leaf_${s}`] };
      curlFist(hand);
      thick.mesh.parent.updateMatrixWorld(true);
      const f = fit(thick, `hand_${s}`), along = sorted(f.along), ratio = sorted(f.length.map((l, i) => l / f.made[i]));
      assert.ok(along[0] > -MIN_SINK && pct(along, 0.01) > -MIN_SINK_P1, `fist: deepest ${along[0]}, 1% ${pct(along, 0.01)}`);
      assert.ok(ratio[0] > MIN_KEEP && ratio.at(-1) < MAX_STRETCH && along.at(-1) < MAX_BALLOON, `fist: pinch ${ratio[0]}, stretch ${ratio.at(-1)}, furthest ${along.at(-1)}`);
    });
  }
}
