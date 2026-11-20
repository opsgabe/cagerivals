// MMA gloves (src/characters/glove.js), grown on the real kit bodies in their bind pose: hand-sized leather that
// sits on the skin, a thin knuckle pad, open fingers and thumb, a wrist wrap with a strap, and a small budget.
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
const { GLOVE, gloveGeometry } = await import('../../src/characters/glove.js');

function kitBody(body) {
  const buf = fs.readFileSync(new URL(`../../assets/models/characters/base/Superhero_${body}_FullBody.fbx`, import.meta.url));
  const warn = console.warn; console.warn = () => {};
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  console.warn = warn;
  let mesh = null;
  obj.traverse(o => { if (o.isSkinnedMesh && (!mesh || o.geometry.attributes.position.count > mesh.geometry.attributes.position.count)) mesh = o; });
  obj.updateMatrixWorld(true);
  const names = mesh.skeleton.bones.map(b => b.name.replace(/^.*:/, ''));
  const bone = n => new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[names.indexOf(n)].clone().invert());
  const toBind = a => Array.from({ length: a.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(mesh.bindMatrix));
  return { mesh, bone, skin: toBind(mesh.geometry.attributes.position), glove: gloveGeometry(mesh), toBind };
}
const BODIES = Object.fromEntries(['Male', 'Female'].map(b => [b, kitBody(b)]));
// Nearest point of a cloud, brute force over the points near the hand only.
const nearest = (p, cloud) => cloud.reduce((d, q) => Math.min(d, p.distanceToSquared(q)), Infinity) ** 0.5;

for (const [body, { mesh, bone, skin, glove, toBind }] of Object.entries(BODIES)) {
  const P = toBind(glove.attributes.position);
  for (const s of ['l', 'r']) {
    const wrist = bone(`hand_${s}`), knuckle = bone(`middle_01_${s}`);
    const near = (pts, r) => pts.filter(p => p.distanceTo(wrist) < r);
    const hand = near(skin, 0.3), mine = near(P, 0.3);

    test(`${body} ${s}: the glove sits on the skin, never inside it or more than the knuckle pad off it`, () => {
      assert.ok(mine.length > 300, `${mine.length} glove vertices on this hand`);
      let most = 0;
      for (const p of mine.filter((_, i) => i % 3 === 0)) {
        const d = nearest(p, hand);
        most = Math.max(most, d);
      }
      assert.ok(most <= GLOVE.pad + 0.002, `furthest leather from the skin ${most}`);
      assert.ok(GLOVE.pad >= 0.015 && GLOVE.pad <= 0.02, 'a 4 oz knuckle pad: 1.5 to 2 cm');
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
    assert.ok(tris < 3000, `${tris} triangles for both gloves`);
    const w = glove.attributes.skinWeight, idx = glove.attributes.skinIndex, bones = mesh.skeleton.bones.length;
    for (let i = 0; i < w.count; i++) {
      const sum = w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i);
      assert.ok(Math.abs(sum - 1) < 1e-3, `weights sum to 1 at ${i}: ${sum}`);
      for (let j = 0; j < 4; j++) assert.ok(idx.getComponent(i, j) < bones);
    }
  });
}
