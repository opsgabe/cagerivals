// 4 oz MMA gloves (open-finger grappling gloves), grown from each fighter's own hand: the leather is the
// body mesh's hand and wrist surface pushed out along its normals, skinned to the same bones, so the glove
// is the size of that hand, bends with the fingers and can never float off the hand or lag behind it.
// Covered: a knuckle pad over the back of the hand, the knuckles and the first finger joint; thin finger
// loops round the first joint of each finger; a thin strip across the palm at the base of the fingers; a
// thin collar at the base of the thumb; a wrist wrap with a strap. Bare: the fingers past their first joint,
// the thumb, and the middle of the palm. The hand's triangles are subdivided once and curved (so the facets
// round off), and every edge of the leather is cut along a smooth line through them, then rolled down to a thin lip.
import * as THREE from 'three';
import { rotateFresh, worldPos } from './ik.js';

// Metres. pad: knuckles, back: back of the hand (both thinning to `thin` round the sides and the palm),
// thin: leather alone, cuff: the wrist wrap, rim: the edge of every opening, which rolls down to it over `round`.
export const GLOVE = {
  pad: 0.017, back: 0.01, thin: 0.0025, cuff: 0.0045, rim: 0.0015, round: 0.01,
  wrap: 0.07,              // wrist wrap: how far it runs up the forearm from the wrist joint
  strap: [0.012, 0.052],   // the strap's band on the wrap, measured up the forearm from the wrist joint
  loop: 0.7,               // finger loops end this share of the way from the knuckle to the next joint
  thumb: 0.55,             // the thumb collar ends this share of the way along the thumb's first bone
  palm: [0.3, 0.68],       // the open palm, in hand lengths (wrist to middle knuckle) from the wrist
};
const FINGERS = ['index', 'middle', 'ring', 'pinky'];

// The glove for both hands as one geometry, in the body mesh's own space, skinned like it.
// Groups: 0 leather, 1 strap. mesh: the body (SkinnedMesh), already shaped; nothing on it changes.
export const gloveGeometry = mesh => gloveSurface(mesh).geometry;

// The same, plus where each glove vertex grew from: `skin` (3 numbers a vertex, in the body mesh's local
// space, skinned like the vertex) and `offset` (metres along the skin's normal: the leather's thickness, or
// -1 mm for the rims that close down under the skin). The tests pose the body and check the offsets hold.
export function gloveSurface(mesh) {
  const src = mesh.geometry, pos = src.attributes.position, si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
  const names = mesh.skeleton.bones.map(b => b.name.replace(/^.*:/, ''));
  const bind = mesh.skeleton.boneInverses.map(m => new THREE.Vector3().setFromMatrixPosition(m.clone().invert()));
  const bone = n => bind[names.indexOf(n)];
  const unit = mesh.getWorldScale(new THREE.Vector3()).x * new THREE.Vector3().setFromMatrixScale(mesh.bindMatrix).x; // metres per bind unit
  const m = x => x / unit;
  const index = src.index ? src.index.array : null, corners = index ? index.length : pos.count;
  const cornerAt = c => (index ? index[c] : c);

  // Weld the corners by position (the mesh is split at its UV seams), in bind space.
  const keyOf = new Map(), weld = new Int32Array(pos.count), P = [], S = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
    const k = `${Math.round(v.x / m(1e-5))},${Math.round(v.y / m(1e-5))},${Math.round(v.z / m(1e-5))}`;
    let w = keyOf.get(k);
    if (w === undefined) {
      w = P.length; keyOf.set(k, w); P.push(v.clone());
      S.push([0, 1, 2, 3].map(j => [si.getComponent(i, j), sw.getComponent(i, j)]));
    }
    weld[i] = w;
  }
  let tris = [];
  for (let c = 0; c < corners; c += 3) {
    const t = [weld[cornerAt(c)], weld[cornerAt(c + 1)], weld[cornerAt(c + 2)]];
    if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) tris.push(t);
  }

  // Each hand's frame: the wrist joint, along the hand (to the middle knuckle) and out of its back.
  const hands = ['l', 'r'].map(s => {
    const wrist = bone(`hand_${s}`), mid = bone(`middle_01_${s}`), len = wrist.distanceTo(mid);
    const fwd = mid.clone().sub(wrist).normalize(), across = bone(`index_01_${s}`).clone().sub(bone(`pinky_01_${s}`));
    const back = new THREE.Vector3().crossVectors(across, fwd).normalize();
    if (s === 'r') back.negate();                                           // mirror hand: "back" stays on the back
    return { s, wrist, len, fwd, back };
  });
  // Only the surface round the hands matters.
  tris = tris.filter(t => t.every(i => hands.some(h => P[i].distanceTo(h.wrist) * unit < 0.3)));

  const normalsOf = Q => {
    const N = Q.map(() => new THREE.Vector3()), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (const [a, b, c] of tris) {
      e1.subVectors(Q[b], Q[a]); e2.subVectors(Q[c], Q[a]); e1.cross(e2); // area-weighted
      N[a].add(e1); N[b].add(e1); N[c].add(e1);
    }
    return N.map(n => n.normalize());
  };
  // A vertex made halfway along an edge blends its two ends' skin weights.
  const mixSkin = (a, b, t) => {
    const w = new Map();
    for (const [i, x] of a) w.set(i, (w.get(i) ?? 0) + x * (1 - t));
    for (const [i, x] of b) w.set(i, (w.get(i) ?? 0) + x * t);
    const top = [...w].sort((p, q) => q[1] - p[1]).slice(0, 4), sum = top.reduce((n, [, x]) => n + x, 0) || 1;
    while (top.length < 4) top.push([0, 0]);
    return top.map(([i, x]) => [i, x / sum]);
  };
  // One round of smooth subdivision: every triangle becomes four, the new corner halfway along each edge curved
  // along the normals at its ends (PN triangles), so the hand's coarse facets round off and the cuts below
  // have finer triangles to follow.
  {
    const N0 = normalsOf(P), mids = new Map(), next = [];
    const midOf = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (!mids.has(k)) {
        const ab = P[b].clone().sub(P[a]);
        const m = P[a].clone().add(P[b]).multiplyScalar(0.5)
          .addScaledVector(N0[a], -ab.dot(N0[a]) / 8).addScaledVector(N0[b], ab.dot(N0[b]) / 8);
        mids.set(k, P.length); P.push(m); S.push(mixSkin(S[a], S[b], 0.5));
      }
      return mids.get(k);
    };
    for (const [a, b, c] of tris) {
      const ab = midOf(a, b), bc = midOf(b, c), ca = midOf(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    tris = next;
  }
  // Cut every triangle the value crosses zero in, along that line: values >= 0 stay on one side. val is
  // parallel to P (NaN: leave alone); the new vertices get 0.
  const cut = val => {
    const mids = new Map(), next = [];
    const midOf = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (!mids.has(k)) {
        const t = val[a] / (val[a] - val[b]);
        mids.set(k, P.length); P.push(P[a].clone().lerp(P[b], t)); S.push(mixSkin(S[a], S[b], t)); val.push(0);
      }
      return mids.get(k);
    };
    for (const t of tris) {
      const d = t.map(i => val[i] >= 0);
      const lone = d.findIndex((x, k) => x !== d[(k + 1) % 3] && x !== d[(k + 2) % 3]);
      if (t.some(i => Number.isNaN(val[i])) || lone < 0) { next.push(t); continue; }
      const [a, b, c] = [t[lone], t[(lone + 1) % 3], t[(lone + 2) % 3]], ab = midOf(a, b), ac = midOf(a, c);
      next.push([a, ab, ac], [ab, b, c], [ab, c, ac]);
    }
    tris = next;
  };
  // Metres up the forearm from the wrist joint (negative towards the fingers); NaN away from a hand.
  const upOf = (p, h) => (p.distanceTo(h.wrist) * unit < 0.3 ? -p.clone().sub(h.wrist).dot(h.fwd) * unit : NaN);
  // Straight edges where the strap starts and ends, however long the forearm's triangles are.
  for (const h of hands) for (const level of GLOVE.strap) cut(P.map(p => upOf(p, h) - level));
  let N = normalsOf(P);

  // Which part of which hand a vertex belongs to (the bones with most of its weight), or null.
  const parts = hands.map(({ s }) => {
    const part = new Map([[`lowerarm_${s}`, 'arm'], [`hand_${s}`, 'hand']]);
    for (const f of FINGERS) for (let k = 1; k <= 4; k++) part.set(k < 4 ? `${f}_0${k}_${s}` : `${f}_04_leaf_${s}`, k === 1 ? `${f}1` : `${f}+`);
    for (let k = 1; k <= 4; k++) part.set(k < 4 ? `thumb_0${k}_${s}` : `thumb_04_leaf_${s}`, k === 1 ? 'thumb1' : 'thumb+');
    return part;
  });
  // How far p runs along the bone a → b (0 at a, 1 at b), and that bone's length in metres.
  const along = (p, a, b) => { const d = b.clone().sub(a); return p.clone().sub(a).dot(d) / d.lengthSq(); };
  const reach = (a, b) => a.distanceTo(b) * unit;
  const describe = i => {
    for (const [hi, part] of parts.entries()) {
      const w = {};
      let total = 0;
      for (const [b, x] of S[i]) { const p = part.get(names[b]); if (p && x > 0) { w[p] = (w[p] ?? 0) + x; total += x; } }
      if (total < 0.5) continue;                                           // not this hand or wrist
      const h = hands[hi], rel = P[i].clone().sub(h.wrist);
      return { h, top: Object.keys(w).reduce((a, b) => (w[a] > w[b] ? a : b)), z: rel.dot(h.fwd) / h.len, dorsal: N[i].dot(h.back), up: -rel.dot(h.fwd) * unit };
    }
    return null;
  };
  // Where the leather ends, as a signed distance in metres (>= 0: covered), so the edge is cut as a smooth
  // line through the triangles rather than following their corners. Round the fingers and thumb it is how far
  // short of the loop's end a vertex is, along the bone; the open palm is the part of the hand facing away
  // from the back, between two lines across it.
  const covered = i => {
    const d = describe(i);
    if (!d) return -1;
    const { h, top, z, dorsal, up } = d;
    if (top === 'arm') return GLOVE.wrap - up;
    if (top === 'hand') return Math.max((dorsal + 0.2) * 0.03, (GLOVE.palm[0] - z) * h.len * unit, (z - GLOVE.palm[1]) * h.len * unit);
    const [a, b] = top.startsWith('thumb') ? [`thumb_01_${h.s}`, `thumb_02_${h.s}`] : [`${top.slice(0, -1)}_01_${h.s}`, `${top.slice(0, -1)}_02_${h.s}`];
    return ((top.startsWith('thumb') ? GLOVE.thumb : GLOVE.loop) - along(P[i], bone(a), bone(b))) * reach(bone(a), bone(b));
  };
  const C = P.map((_, i) => covered(i));
  cut(C);
  N = normalsOf(P);

  // Leather thickness in metres at each covered vertex; -1: not covered.
  const T = new Float32Array(P.length).fill(-1);
  const strapZone = new Uint8Array(P.length);
  const EPS = 1e-4;
  for (let i = 0; i < P.length; i++) {
    const d = describe(i);
    if (!d || C[i] < 0) continue;
    const { top, z, dorsal, up } = d;
    const onBack = THREE.MathUtils.smoothstep(dorsal, 0.1, 0.6);           // 1 on the back of the hand, 0 round the sides
    if (up > GLOVE.strap[0] - EPS && up < GLOVE.strap[1] + EPS) strapZone[i] = 1;
    if (top === 'arm') T[i] = GLOVE.cuff;
    else if (top === 'hand') {
      const knuckle = THREE.MathUtils.smoothstep(z, 0.55, 0.95), wristEnd = THREE.MathUtils.smoothstep(z, 0.05, 0.35);
      const pad = GLOVE.cuff + (GLOVE.back + (GLOVE.pad - GLOVE.back) * knuckle - GLOVE.cuff) * wristEnd;
      T[i] = GLOVE.thin + (pad - GLOVE.thin) * onBack;
      if (z < 0.2) T[i] = Math.max(T[i], GLOVE.cuff);                      // the wrap runs onto the heel of the hand
    } else if (top.startsWith('thumb')) T[i] = GLOVE.thin;
    else T[i] = GLOVE.thin + (GLOVE.pad - GLOVE.thin) * onBack;
  }

  // Covered triangles, their neighbours, and the edges where the leather ends.
  const cover = tris.filter(t => t.every(i => T[i] >= 0));
  const edgeUse = new Map(), nb = new Map();
  const ek = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const [a, b, c] of cover) {
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = ek(x, y), e = edgeUse.get(k);
      if (e) e.n++; else edgeUse.set(k, { a: x, b: y, n: 1 });
      if (!nb.has(x)) nb.set(x, new Set());
      if (!nb.has(y)) nb.set(y, new Set());
      nb.get(x).add(y); nb.get(y).add(x);
    }
  }
  const rimEdges = [...edgeUse.values()].filter(e => e.n === 1);
  // The cut lines follow the triangles' edges, so they zigzag a little: relax each rim vertex toward its two
  // neighbours along the rim. (Not the wrap: its ends are straight cuts round the forearm, and relaxing a
  // circle only shrinks it.)
  {
    const ring = new Map();
    for (const { a, b } of rimEdges) {
      if (!ring.has(a)) ring.set(a, []);
      if (!ring.has(b)) ring.set(b, []);
      ring.get(a).push(b); ring.get(b).push(a);
    }
    const loose = [...ring].filter(([i, n]) => n.length === 2 && describe(i)?.top !== 'arm');
    for (let it = 0; it < 3; it++) {
      const next = loose.map(([i, [a, b]]) => P[i].clone().multiplyScalar(0.5).addScaledVector(P[a], 0.25).addScaledVector(P[b], 0.25));
      loose.forEach(([i], k) => P[i].copy(next[k]));
    }
  }
  // Even out the thickness (no steps where parts meet), then roll it down to the rim near every opening:
  // distance to the nearest open edge, along the surface.
  const used = [...nb.keys()];
  for (let it = 0; it < 4; it++) {
    const next = new Map();
    for (const i of used) { let s = T[i]; for (const j of nb.get(i)) s += T[j]; next.set(i, s / (nb.get(i).size + 1)); }
    for (const [i, t] of next) T[i] = t;
  }
  const dist = new Map(used.map(i => [i, Infinity]));
  const queue = [];
  for (const e of rimEdges) for (const i of [e.a, e.b]) { dist.set(i, 0); queue.push(i); }
  while (queue.length) { // the surface graph is small: a plain relaxation queue is enough
    const i = queue.shift();
    for (const j of nb.get(i)) {
      const d = dist.get(i) + P[i].distanceTo(P[j]) * unit;
      if (d < dist.get(j)) { dist.set(j, d); queue.push(j); }
    }
  }
  for (const i of used) T[i] = GLOVE.rim + (T[i] - GLOVE.rim) * THREE.MathUtils.smoothstep(dist.get(i), 0, GLOVE.round);

  // The outside of the leather, and the skin line the rims close down to (a millimetre under the skin).
  const out = new Map(), skin = new Map();
  for (const i of used) {
    out.set(i, P[i].clone().addScaledVector(N[i], m(T[i])));
    skin.set(i, P[i].clone().addScaledVector(N[i], -m(0.001)));
  }
  const outN = new Map();
  { // smooth normals of the outside surface
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (const i of used) outN.set(i, new THREE.Vector3());
    for (const [a, b, c] of cover) {
      e1.subVectors(out.get(b), out.get(a)); e2.subVectors(out.get(c), out.get(a)); e1.cross(e2);
      outN.get(a).add(e1); outN.get(b).add(e1); outN.get(c).add(e1);
    }
    for (const n of outN.values()) n.normalize();
  }

  // Triangle soup, leather first, then strap. UVs: projected on the plane the face looks along, 10 cm per unit.
  const groups = [[], []];
  const SKIN = -0.001;
  const face = (pts, nrm, ids, strap, off) => groups[strap ? 1 : 0].push({ pts, nrm, ids, off });
  for (const t of cover) {
    face(t.map(i => out.get(i)), t.map(i => outN.get(i)), t, t.every(i => strapZone[i]), t.map(i => T[i]));
  }
  const fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const { a, b } of rimEdges) { // a → b runs the way the covered triangle winds, so the rim faces out of the opening
    const strap = strapZone[a] && strapZone[b];
    for (const [tri, ids, off] of [[[out.get(b), out.get(a), skin.get(a)], [b, a, a], [T[b], T[a], SKIN]], [[out.get(b), skin.get(a), skin.get(b)], [b, a, b], [T[b], SKIN, SKIN]]]) {
      fn.crossVectors(e1.subVectors(tri[1], tri[0]), e2.subVectors(tri[2], tri[0])).normalize();
      face(tri, [fn.clone(), fn.clone(), fn.clone()], ids, strap, off);
    }
  }
  const count = (groups[0].length + groups[1].length) * 3;
  const gp = new Float32Array(count * 3), gn = new Float32Array(count * 3), guv = new Float32Array(count * 2);
  const gi = new Uint16Array(count * 4), gw = new Float32Array(count * 4), gs = new Float32Array(count * 3), go = new Float32Array(count);
  const toLocal = mesh.bindMatrix.clone().invert(), nm = new THREE.Matrix3().getNormalMatrix(toLocal);
  let c = 0;
  const geo = new THREE.BufferGeometry();
  groups.forEach((g, material) => {
    const start = c;
    for (const f of g) {
      const ax = Math.abs(fn.copy(f.nrm[0]).add(f.nrm[1]).add(f.nrm[2]).x), ay = Math.abs(fn.y), az = Math.abs(fn.z);
      const [u, w] = ax >= ay && ax >= az ? ['y', 'z'] : ay >= az ? ['x', 'z'] : ['x', 'y'];
      for (let k = 0; k < 3; k++, c++) {
        v.copy(f.pts[k]); guv[c * 2] = (v[u] * unit) / 0.1; guv[c * 2 + 1] = (v[w] * unit) / 0.1;
        v.applyMatrix4(toLocal); gp.set([v.x, v.y, v.z], c * 3);
        v.copy(f.nrm[k]).applyMatrix3(nm).normalize(); gn.set([v.x, v.y, v.z], c * 3);
        v.copy(P[f.ids[k]]).applyMatrix4(toLocal); gs.set([v.x, v.y, v.z], c * 3); go[c] = f.off[k];
        const sk = S[f.ids[k]];
        for (let j = 0; j < 4; j++) { gi[c * 4 + j] = sk[j][0]; gw[c * 4 + j] = sk[j][1]; }
      }
    }
    if (c > start) geo.addGroup(start, c - start, material);
  });
  geo.setAttribute('position', new THREE.BufferAttribute(gp, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(gn, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(guv, 2));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(gi, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(gw, 4));
  return { geometry: geo, source: { skin: gs, offset: go } };
}

// ---------- The fist the gloves are made for ----------
// A hand is { left, wrist, finger(name, k), thumb(k) }: bones with k = 1 (knuckle) to 4 (tip), whatever rig they are on.
// The frame from where the wrist, the middle knuckle and the index and little-finger knuckles are right now.
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export function handFrame(hand, out = {}) {
  const at = (n, k = 1) => hand.finger(n, k)?.getWorldPosition(v3());
  const wrist = hand.wrist.getWorldPosition(v3()), mid = at('middle'), index = at('index'), pinky = at('pinky') ?? at('ring');
  const fwd = mid.clone().sub(wrist).normalize(), across = index.clone().sub(pinky);
  const back = v3().crossVectors(across, fwd).normalize();
  if (!hand.left) back.negate();                                          // mirror hand: keep "back" on the back of the hand
  across.crossVectors(fwd, back).normalize();
  return Object.assign(out, { wrist, fwd, back, across, len: mid.distanceTo(wrist) });
}
// Each finger joint is set to a fixed bend (degrees toward the palm at the knuckle, middle and tip joints),
// whatever the clip holds, so the fist is the same every frame. The thumb is bare, tucked across the front
// of the curled index and middle fingers: THUMB holds where its middle joint, last joint and tip go, in hand
// lengths from the wrist (toward the index finger, toward the back of the hand, along the hand).
export const FIST = { bend: [90, 95, 45] };
export const THUMB = [[0.35, -0.42, 0.61], [0.11, -0.5, 0.81], [-0.12, -0.53, 0.9]];
const _frame = {}, _d0 = v3(), _d1 = v3(), _a = v3(), _b = v3(), _ax = v3(), _q = new THREE.Quaternion();
export function curlFist(hand) {
  // The fingers and thumb hang under the wrist, so one pass brings them all up to date, and each turn below (rotateFresh)
  // keeps the bones under it so: positions come straight from matrixWorld instead of a walk to the root for each one.
  hand.wrist.updateWorldMatrix(true, true);
  const h = handFrame(hand, _frame);
  for (const n of FINGERS) {
    const k1 = hand.finger(n, 1);
    if (!k1) continue;
    // Each finger hinges across its own line from the wrist (the outer fingers fan out), or it curls out of the glove.
    const line = worldPos(k1, _ax).sub(h.wrist), axis = line.addScaledVector(h.back, -line.dot(h.back)).cross(h.back).normalize();
    for (const k of [1, 2, 3]) {
      const b = hand.finger(n, k), next = hand.finger(n, k + 1);
      if (!b || !next) continue;
      const from = k === 1 ? hand.wrist : b.parent;
      _d0.copy(worldPos(b, _d1)).sub(worldPos(from, _a)).normalize();
      _d1.copy(worldPos(next, _a)).sub(worldPos(b, _b)).normalize();
      // Set the whole direction, not just the bend about the axis: a joint the clip twists sideways would
      // otherwise keep following the clip (and the last joint can end up folded back).
      _d0.addScaledVector(axis, -_d0.dot(axis)).normalize().applyAxisAngle(axis, -THREE.MathUtils.degToRad(FIST.bend[k - 1]));
      rotateFresh(b, _q.setFromUnitVectors(_d1, _d0));
    }
  }
  const index = hand.left ? 1 : -1;
  for (let k = 1; k <= 3; k++) {
    const b = hand.thumb(k), next = hand.thumb(k + 1);
    if (!b || !next) break;
    const [x, y, z] = THUMB[k - 1];
    _d0.copy(h.wrist).addScaledVector(h.across, index * x * h.len).addScaledVector(h.back, y * h.len).addScaledVector(h.fwd, z * h.len)
      .sub(worldPos(b, _d1)).normalize();
    _d1.copy(worldPos(next, _a)).sub(worldPos(b, _b)).normalize();
    rotateFresh(b, _q.setFromUnitVectors(_d1, _d0));
  }
}
