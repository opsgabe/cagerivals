// Contact on the skin the player sees. The hit capsules decide what lands; this says how far a striking glove, foot, shin or elbow
// has sunk into the other fighter's visible skin, so it can be stopped on it. The capsules stand 0.5 to 4 cm off the face and up to
// 8 cm off the belly, and the striker sphere 1 to 2 cm past the glove, so a limb stopped on the capsules showed air in the hit-stop
// (tools/clip-harness, "air between strike and target at hit").
import * as THREE from 'three';

// The driver-rig bones whose skin strikes with each striker (fight.js MOVES limb); a hand strikes with its glove.
const STRIKE = {
  LeftHand: { glove: 'Left' }, RightHand: { glove: 'Right' },
  LeftFoot: ['LeftFoot', 'LeftToeBase', 'LeftLeg'], RightFoot: ['RightFoot', 'RightToeBase', 'RightLeg'],
  LeftForeArm: ['LeftForeArm', 'LeftArm'], RightForeArm: ['RightForeArm', 'RightArm'],
  LeftLeg: ['LeftLeg', 'LeftUpLeg'], RightLeg: ['RightLeg', 'RightUpLeg'],
};
// The skin around each hurtbox (hitboxes.js HURTBOXES).
const AROUND = {
  head: ['Head', 'HeadTop_End', 'Neck'], neck: ['Neck', 'Head'],
  chest: ['Spine1', 'Spine2', 'LeftShoulder', 'RightShoulder'], shoulders: ['Spine2', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm'],
  abdomen: ['Hips', 'Spine', 'Spine1', 'Spine2'],
  upperArmL: ['LeftArm'], upperArmR: ['RightArm'], forearmL: ['LeftForeArm'], forearmR: ['RightForeArm'],
  gloveL: { glove: 'Left' }, gloveR: { glove: 'Right' },
  thighL: ['LeftUpLeg'], thighR: ['RightUpLeg'], shinL: ['LeftLeg', 'LeftFoot'], shinR: ['RightLeg', 'RightFoot'],
};
const KEEP = { strike: 120, target: 700 }; // vertices kept per set: about a centimetre apart on a face
const NEAR = 0.1; // metres past the striking skin's own size that target skin is looked at

// Every vertex of a mesh, by the driver-rig bone that moves it most (once per fighter).
function byBone(f, mesh) {
  const driverOf = new Map(f.retargeter.pairs.map(p => [p.dst, p.src.name.replace(/^mixamorig:?/, '')]));
  const g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, bones = mesh.skeleton.bones, out = {};
  for (let i = 0; i < g.attributes.position.count; i++) {
    let best = 0, w = -1;
    for (let j = 0; j < 4; j++) if (sw.getComponent(i, j) > w) { w = sw.getComponent(i, j); best = j; }
    const name = driverOf.get(bones[si.getComponent(i, best)]);
    if (name) (out[name] ??= []).push(i);
  }
  return out;
}
// A set of skin vertices (`spec`: bone names, or { glove: side }), thinned to `keep`: { mesh, idx }.
function skinSet(f, spec, keep) {
  f.skinSets ??= {};
  const key = JSON.stringify(spec);
  if (f.skinSets[key]) return f.skinSets[key];
  let mesh, idx;
  if (spec.glove) {
    mesh = f.gloveMesh;
    f.gloveBones ??= byBone(f, mesh);
    idx = Object.entries(f.gloveBones).filter(([n]) => n.startsWith(spec.glove)).flatMap(([, v]) => v);
  } else {
    mesh = f.body;
    f.bodyBones ??= byBone(f, mesh);
    idx = spec.flatMap(n => f.bodyBones[n] ?? []);
  }
  const stride = Math.max(1, Math.round(idx.length / keep));
  return (f.skinSets[key] = { mesh, idx: Int32Array.from(idx.filter((_, i) => i % stride === 0)) });
}
const _v = new THREE.Vector3();
function worldPoints(set, out) {
  set.mesh.updateWorldMatrix(true, false);
  for (let k = 0; k < set.idx.length; k++) {
    set.mesh.getVertexPosition(set.idx[k], _v).applyMatrix4(set.mesh.matrixWorld);
    out[k * 3] = _v.x; out[k * 3 + 1] = _v.y; out[k * 3 + 2] = _v.z;
  }
  return set.idx.length;
}
let _a = new Float32Array(KEEP.strike * 6), _b = new Float32Array(KEEP.target * 6);

// How far the striking skin of `att`'s `limb` is inside `def`'s visible skin around `boxName`, and which way is out, and how close the
// two skins come: { depth, out, gap } (depth > 0: sunk that far, out: the unit direction that brings it back to the surface; gap: the
// least distance between a striking and a target skin point, Infinity when nothing is within NEAR), or null when there is no skin to
// judge by. A skin point counts as inside when it lies nearer the box's axis (a-b, world) than the target skin point nearest to it;
// that says which way is out, but not whether two skins touch: a hanging arm counts as 'shoulders' skin far off that box's axis.
export function skinDepth(att, limb, def, boxName, a, b) {
  if (!STRIKE[limb] || !AROUND[boxName] || !att.gloveMesh || !def.body) return null;
  const s = skinSet(att, STRIKE[limb], KEEP.strike), t = skinSet(def, AROUND[boxName], KEEP.target);
  if (_a.length < s.idx.length * 3) _a = new Float32Array(s.idx.length * 3);
  if (_b.length < t.idx.length * 3) _b = new Float32Array(t.idx.length * 3);
  const n = worldPoints(s, _a);
  let cx = 0, cy = 0, cz = 0, r2 = 0; // the striking skin's centre and reach: target skin further than that can't be the nearest
  for (let i = 0; i < n; i++) { cx += _a[i * 3]; cy += _a[i * 3 + 1]; cz += _a[i * 3 + 2]; }
  cx /= n; cy /= n; cz /= n;
  for (let i = 0; i < n; i++) r2 = Math.max(r2, (_a[i * 3] - cx) ** 2 + (_a[i * 3 + 1] - cy) ** 2 + (_a[i * 3 + 2] - cz) ** 2);
  const reach = (Math.sqrt(r2) + NEAR) ** 2;
  let m = 0;
  const all = worldPoints(t, _b);
  for (let j = 0; j < all; j++) {
    const x = _b[j * 3], y = _b[j * 3 + 1], z = _b[j * 3 + 2];
    if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 > reach) continue;
    _b[m * 3] = x; _b[m * 3 + 1] = y; _b[m * 3 + 2] = z; m++;
  }
  if (!m) return { depth: -Infinity, out: null, gap: Infinity };
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z, ab2 = abx * abx + aby * aby + abz * abz;
  const axisDist = (x, y, z, o) => { // distance from the axis; o gets the unit direction away from it
    let k = ab2 > 1e-12 ? ((x - a.x) * abx + (y - a.y) * aby + (z - a.z) * abz) / ab2 : 0;
    k = k < 0 ? 0 : k > 1 ? 1 : k;
    const dx = x - a.x - abx * k, dy = y - a.y - aby * k, dz = z - a.z - abz * k, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (o && d > 1e-9) o.set(dx / d, dy / d, dz / d);
    return d;
  };
  let best = -Infinity, out = null, gap = Infinity;
  const dir = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const x = _a[i * 3], y = _a[i * 3 + 1], z = _a[i * 3 + 2];
    let near = Infinity, j0 = -1;
    for (let j = 0; j < m; j++) {
      const dx = _b[j * 3] - x, dy = _b[j * 3 + 1] - y, dz = _b[j * 3 + 2] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < near) { near = d; j0 = j; }
    }
    gap = Math.min(gap, near);
    const skin = axisDist(_b[j0 * 3], _b[j0 * 3 + 1], _b[j0 * 3 + 2], dir), depth = skin - axisDist(x, y, z);
    if (depth > best) { best = depth; out = dir.clone(); }
  }
  return { depth: best, out, gap: Math.sqrt(gap) };
}
