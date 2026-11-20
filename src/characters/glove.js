// 4 oz MMA gloves (open-finger grappling gloves), grown from each fighter's own hand: the leather is the
// body mesh's hand and wrist surface pushed out along its normals, skinned to the same bones, so the glove
// is the size of that hand, bends with the fingers and can never float off the hand or lag behind it.
// Covered: a knuckle pad over the back of the hand, the knuckles and the first finger joint; thin finger
// loops round the first joint of each finger; a thin strip across the palm at the base of the fingers; a
// thin collar at the base of the thumb; a wrist wrap with a strap. Bare: the fingers past their first joint,
// the thumb, and the middle of the palm.
import * as THREE from 'three';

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
export function gloveGeometry(mesh) {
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
  // Cut the forearm square across where the wrap ends and where the strap starts and ends, so those
  // edges are straight however long the forearm's triangles are. New vertices blend their two ends' weights.
  const mixSkin = (a, b, t) => {
    const w = new Map();
    for (const [i, x] of a) w.set(i, (w.get(i) ?? 0) + x * (1 - t));
    for (const [i, x] of b) w.set(i, (w.get(i) ?? 0) + x * t);
    const top = [...w].sort((p, q) => q[1] - p[1]).slice(0, 4), sum = top.reduce((n, [, x]) => n + x, 0) || 1;
    while (top.length < 4) top.push([0, 0]);
    return top.map(([i, x]) => [i, x / sum]);
  };
  for (const h of hands) {
    const up = p => (p.distanceTo(h.wrist) * unit < 0.3 ? -p.clone().sub(h.wrist).dot(h.fwd) * unit : NaN);
    for (const level of [GLOVE.wrap, ...GLOVE.strap]) {
      const mids = new Map(), next = [];
      const midOf = (a, b) => {
        const k = a < b ? `${a},${b}` : `${b},${a}`;
        if (!mids.has(k)) {
          const t = (level - up(P[a])) / (up(P[b]) - up(P[a]));
          mids.set(k, P.length); P.push(P[a].clone().lerp(P[b], t)); S.push(mixSkin(S[a], S[b], t));
        }
        return mids.get(k);
      };
      for (const t of tris) {
        const d = t.map(i => up(P[i]) - level);
        const lone = d.findIndex((x, k) => (x >= 0) !== (d[(k + 1) % 3] >= 0) && (x >= 0) !== (d[(k + 2) % 3] >= 0));
        if (d.some(Number.isNaN) || lone < 0) { next.push(t); continue; }
        const [a, b, c] = [t[lone], t[(lone + 1) % 3], t[(lone + 2) % 3]], ab = midOf(a, b), ac = midOf(a, c);
        next.push([a, ab, ac], [ab, b, c], [ab, c, ac]);
      }
      tris = next;
    }
  }
  const normalsOf = Q => {
    const N = Q.map(() => new THREE.Vector3()), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (const [a, b, c] of tris) {
      e1.subVectors(Q[b], Q[a]); e2.subVectors(Q[c], Q[a]); e1.cross(e2); // area-weighted
      N[a].add(e1); N[b].add(e1); N[c].add(e1);
    }
    return N.map(n => n.normalize());
  };
  const N = normalsOf(P);

  // Each welded vertex: how much of its weight is on each part of each hand.
  const T = new Float32Array(P.length).fill(-1); // leather thickness in metres; -1: not covered
  const strapZone = new Uint8Array(P.length);
  const EPS = 1e-4;
  for (const { s, wrist, len, fwd, back } of hands) {
    const part = new Map([[`lowerarm_${s}`, 'arm'], [`hand_${s}`, 'hand']]);
    for (const f of FINGERS) for (let k = 1; k <= 4; k++) part.set(k < 4 ? `${f}_0${k}_${s}` : `${f}_04_leaf_${s}`, k === 1 ? `${f}1` : `${f}+`);
    for (let k = 1; k <= 4; k++) part.set(k < 4 ? `thumb_0${k}_${s}` : `thumb_04_leaf_${s}`, k === 1 ? 'thumb1' : 'thumb+');
    // How far p runs along the bone a → b (0 at a, 1 at b).
    const along = (p, a, b) => { const d = b.clone().sub(a); return p.clone().sub(a).dot(d) / d.lengthSq(); };
    for (let i = 0; i < P.length; i++) {
      const w = {};
      let total = 0;
      for (const [b, x] of S[i]) { const p = part.get(names[b]); if (p && x > 0) { w[p] = (w[p] ?? 0) + x; total += x; } }
      if (total < 0.5) continue;                                           // not this hand or wrist
      const top = Object.keys(w).reduce((a, b) => (w[a] > w[b] ? a : b));
      const rel = P[i].clone().sub(wrist), z = rel.dot(fwd) / len, dorsal = N[i].dot(back);
      const onBack = THREE.MathUtils.smoothstep(dorsal, 0.1, 0.6);         // 1 on the back of the hand, 0 round the sides
      const up = -rel.dot(fwd) * unit;                                      // metres up the forearm from the wrist joint
      if (up > GLOVE.strap[0] - EPS && up < GLOVE.strap[1] + EPS) strapZone[i] = 1;
      let t = -1;
      if (top === 'arm') {
        if (up > GLOVE.wrap + EPS) continue;
        t = GLOVE.cuff;
      } else if (top === 'hand') {
        if (dorsal < -0.2 && z > GLOVE.palm[0] && z < GLOVE.palm[1]) continue; // the open palm
        const knuckle = THREE.MathUtils.smoothstep(z, 0.55, 0.95), wristEnd = THREE.MathUtils.smoothstep(z, 0.05, 0.35);
        const pad = GLOVE.cuff + (GLOVE.back + (GLOVE.pad - GLOVE.back) * knuckle - GLOVE.cuff) * wristEnd;
        t = GLOVE.thin + (pad - GLOVE.thin) * onBack;
        if (z < 0.2) t = Math.max(t, GLOVE.cuff);                           // the wrap runs onto the heel of the hand
      } else if (top.startsWith('thumb')) {
        if (top !== 'thumb1') continue;
        if (along(P[i], bone(`thumb_01_${s}`), bone(`thumb_02_${s}`)) > GLOVE.thumb) continue;
        t = GLOVE.thin;
      } else {
        const f = top.slice(0, -1);
        if (along(P[i], bone(`${f}_01_${s}`), bone(`${f}_02_${s}`)) > GLOVE.loop) continue;
        t = GLOVE.thin + (GLOVE.pad - GLOVE.thin) * onBack;
      }
      T[i] = t;
    }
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
  const face = (pts, nrm, ids, strap) => groups[strap ? 1 : 0].push({ pts, nrm, ids });
  for (const t of cover) {
    face(t.map(i => out.get(i)), t.map(i => outN.get(i)), t, t.every(i => strapZone[i]));
  }
  const fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const { a, b } of rimEdges) { // a → b runs the way the covered triangle winds, so the rim faces out of the opening
    const strap = strapZone[a] && strapZone[b];
    for (const [tri, ids] of [[[out.get(b), out.get(a), skin.get(a)], [b, a, a]], [[out.get(b), skin.get(a), skin.get(b)], [b, a, b]]]) {
      fn.crossVectors(e1.subVectors(tri[1], tri[0]), e2.subVectors(tri[2], tri[0])).normalize();
      face(tri, [fn.clone(), fn.clone(), fn.clone()], ids, strap);
    }
  }
  const count = (groups[0].length + groups[1].length) * 3;
  const gp = new Float32Array(count * 3), gn = new Float32Array(count * 3), guv = new Float32Array(count * 2);
  const gi = new Uint16Array(count * 4), gw = new Float32Array(count * 4);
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
  return geo;
}
