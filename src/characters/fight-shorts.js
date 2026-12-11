// Loose mid-thigh fight shorts, built to each body: a wide ribbed waistband with a small woven patch, a roomy seat,
// two leg tubes with side slits at the hem, and piping along the hem and up the side seams. Sized by scanning the (bulked)
// body's vertices in its bind pose, skinned to the body's own skeleton and kept off the legs by a small per-frame cloth
// pass on the CPU (see clothMotion). The hem has weight: it hangs a few cm lower in stance and lags the legs on a damped spring
// (the game feeds it time with tick(dt)).
import * as THREE from 'three';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const smoothstep = THREE.MathUtils.smoothstep;

// Shape, in metres unless noted. waist: band top above the hip joints (share of the thigh bone); hem: how far from
// the crotch toward the knee the hem sits (share). ease: room between body and cloth. slit: height of the side slits.
const CUT = {
  waist: 0.27, band: 0.06, hem: 0.42, ribs: 4, rib: 0.0022, flare: 0.006,
  ease: { band: 0.009, seat: 0.03, crotch: 0.018, leg: 0.045, hem: 0.065 },
  slit: 0.075, slitWidth: 0.014, flap: 0.008, drape: 0.35, pipe: 0.0055, stripe: 0.006,
};
const ITERATIONS = 14, STRETCH = 1.2;               // rounds of cloth relaxation per pose; the longest an edge may get, in times its rest length
const LIMB_SHARE = 0.5;                            // a body vertex counts towards a leg's radius with at least this much of its weight on that leg
const MARGIN = 0.006, LIMB_STATIONS = 5;           // metres of cloth kept off a leg where there was that much at rest; radius stations along a leg
const INSIDE = '#a8a8a8';                          // the cloth's inside: a shade darker than its outside
const COLS = 32;                                   // around each leg (+1: the side seam is split for the slit)
const ROWS = { band: 8, seat: 7, leg: 9 };
const BAND_ROWS = ROWS.band + 2;                   // the lip and the band: these rows ride the pelvis and spine alone
const ramp = s => smoothstep(s, 0, 1);              // how the thigh weight grows with the share of the distance down a column
const MIN_RAMP = 12, HANDOVER = 0.9;                // fewest rows the thigh weight takes to ramp up, share of its final value that counts as handed over
const LEG_BLEND = 0.12;                            // metres under the crotch over which the hip loop turns into two separate leg tubes
const SPLIT_BLUR = 10;                              // passes feathering the crotch wall's left/right thigh split over the columns
const EASE_ROWS = 9;                               // leg rows below the crotch over which the thigh weight finishes ramping up
const CROTCH_EASE = 0.6;                           // share of the leg, from the crotch down, over which the crotch lets go
const MASK_MIN = 0.02;                             // the shorts mask above this is cloth (it is soft at the hem)
// The weighted hem (see clothMotion): each leg row has a mass share that grows to 1 at the hem. Worn in the pelvis's frame, a hem
// vertex hangs droop metres below where the legs put it (gravity), and follows it on a damped spring that is stiff and well damped
// near the crotch and loose and underdamped at the hem, so a fast kick leaves the hem behind (at most lag metres) and it swings
// back. hz and zeta run from the first leg row to the hem. A frame that moves a hem vertex more than teleport metres (a knockout,
// a takedown snap) resets the hem instead of letting it whip; maxDt caps the time one update may take in (a hitch).
const HEM = { droop: 0.04, lag: 0.07, hz: [9, 3], zeta: [0.8, 0.4], mass: 1.6, teleport: 0.35, maxDt: 0.1, rest: { v: 0.002, e: 0.0003 } };
const A1 = 0.375, A2 = 0.625;                      // column share: lateral→front centre | crotch | back centre→lateral
// Bones by role: kit (Quaternius) names first, Mixamo driver names as the fallback.
const NAMES = {
  pelvis: ['pelvis', 'Hips'], spine: ['spine_01', 'Spine'], thighL: ['thigh_l', 'LeftUpLeg'], thighR: ['thigh_r', 'RightUpLeg'],
  calfL: ['calf_l', 'LeftLeg'], calfR: ['calf_r', 'RightLeg'], footL: ['foot_l', 'LeftFoot'], footR: ['foot_r', 'RightFoot'], ballL: ['ball_l', 'LeftToeBase'],
};
const boneName = b => b.name.replace(/^.*:/, '');
const SHORTS_BONES = ['pelvis', 'spine', 'thighL', 'thighR'];

// The skeleton to skin to, and each role's bone index and bind-pose position.
function rig({ bones, kitBones, body }) {
  const skeleton = body?.skeleton ?? (() => {
    const src = kitBones ?? bones, list = [...new Set(Object.values(NAMES).flatMap(n => n.map(k => src[k]).filter(Boolean)))];
    return new THREE.Skeleton(list);                // inverses from the current pose
  })();
  const byName = new Map(skeleton.bones.map((b, i) => [boneName(b), i]));
  const idx = {}, at = {};
  for (const [role, names] of Object.entries(NAMES)) {
    const i = names.map(n => byName.get(n)).find(i => i !== undefined);
    if (i === undefined) { if (role !== 'ballL' && role !== 'footR') throw new Error(`fight shorts: no ${role} bone`); continue; }
    idx[role] = i; at[role] = V().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
  }
  return { skeleton, idx, at };
}

// Body vertices in the shorts' frame (x: the body's left, y: up, z: front; origin between the hip joints), with
// each one's weights on the four shorts bones. Arms and anything else are left out.
function scanBody(body, r, frame) {
  if (!body) return null;
  const g = body.geometry, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const keep = new Map(SHORTS_BONES.map((k, j) => [r.idx[k], j]));
  const lower = new Set([...keep.keys(), r.idx.calfL, r.idx.calfR]);
  const pts = [], v = V(), all = [];
  for (let i = 0; i < pos.count; i++) {
    let best = -1, bw = 0;
    const w = [0, 0, 0, 0];
    for (let j = 0; j < 4; j++) {
      const b = si.getComponent(i, j), x = sw.getComponent(i, j);
      if (x > bw) { bw = x; best = b; }
      if (keep.has(b)) w[keep.get(b)] += x;
    }
    v.fromBufferAttribute(pos, i).applyMatrix4(body.bindMatrix).applyMatrix4(frame.toLocal);
    all.push({ x: v.x, y: v.y, z: v.z, w, pelvis: best === r.idx.pelvis, lower: lower.has(best) });
  }
  // the lower body's triangles, for exact slices (its vertices are too far apart to slice by)
  const tris = [], ix = k => (g.index ? g.index.getX(k) : k), n = (g.index ? g.index.count : pos.count) / 3;
  for (let t = 0; t < n; t++) {
    const a = all[ix(t * 3)], b = all[ix(t * 3 + 1)], c = all[ix(t * 3 + 2)];
    if (a.lower || b.lower || c.lower) tris.push([a, b, c, Math.min(a.y, b.y, c.y), Math.max(a.y, b.y, c.y)]);
  }
  for (const p of all) if (p.lower) pts.push(p);
  return { pts, tris };
}

// Where a horizontal plane cuts the triangles: points along each crossing, plus the corners lying on it.
function cut(tris, y) {
  const out = [];
  for (const [a, b, c, lo, hi] of tris) {
    if (lo > y || hi < y) continue;
    const e = [];
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      if ((p.y - y) * (q.y - y) > 0 || p.y === q.y) continue;
      const t = (y - p.y) / (q.y - p.y);
      e.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
    }
    out.push(...e);
    if (e.length === 2) out.push({ x: (e[0].x + e[1].x) / 2, z: (e[0].z + e[1].z) / 2 });
  }
  return out;
}

// Horizontal slices of the body: a radius for every direction around a centre, bridging dips the cloth spans.
function radial(pts, cx, cz, angle, bins) {
  const r = new Float32Array(bins);
  for (const p of pts) {
    const a = angle(p.x - cx, p.z - cz), b = Math.max(0, Math.min(bins - 1, Math.floor(a * bins)));
    r[b] = Math.max(r[b], Math.hypot(p.x - cx, p.z - cz));
  }
  const m = Float32Array.from(r, (_, i) => Math.max(r[i], r[(i + 1) % bins], r[(i + bins - 1) % bins]));
  for (let i = 0; i < bins; i++) if (!m[i]) { let k = 1; while (k < bins && !m[(i + k) % bins] && !m[(i - k + bins) % bins]) k++; m[i] = Math.max(m[(i + k) % bins], m[(i - k + bins) % bins]); }
  return t => { const f = t * bins - 0.5, i = Math.floor(f), k = f - i, g = j => m[Math.max(0, Math.min(bins - 1, j))]; return g(i) * (1 - k) + g(i + 1) * k; };
}

export function buildShorts({ bones, kitBones, body, color = '#c0182b', trim, mark = true, scale, tuck = true, weighted = true }) {
  const r = rig({ bones, kitBones, body });
  const { at } = r;
  // Frame: up from knees to hips, x to the body's left, z to the front (toes point forward).
  const hip = at.thighL.clone().add(at.thighR).multiplyScalar(0.5), knee = at.calfL.clone().add(at.calfR).multiplyScalar(0.5);
  const up = hip.clone().sub(knee).normalize(), left = at.thighL.clone().sub(at.thighR);
  left.addScaledVector(up, -left.dot(up)).normalize();
  const front = V().crossVectors(left, up);
  if (at.ballL && at.ballL.clone().sub(at.footL).dot(front) < 0) front.negate();
  const toWorld = new THREE.Matrix4().makeBasis(left, up, front).setPosition(hip);
  const frame = { toLocal: toWorld.clone().invert() };
  const thigh = at.thighL.distanceTo(at.calfL), halfHip = at.thighL.distanceTo(at.thighR) / 2;
  // Bind units per world metre: the thigh bone's length now vs at bind time.
  const unit = 1 / (scale ?? (body ? body.skeleton.bones[r.idx.thighL].getWorldPosition(V()).distanceTo(body.skeleton.bones[r.idx.calfL].getWorldPosition(V())) / thigh : 1));
  const M = x => x * unit;
  const scan = scanBody(body, r, frame), pts = scan?.pts;

  // Slices of the body, every centimetre: the half hip loop (from the midline) and the left thigh.
  const slice = y => (scan ? cut(scan.tris, y) : []);
  // The crotch: the lowest point of the pelvis on the midline (the inner thighs may touch below it).
  const low = pts?.filter(p => p.pelvis && Math.abs(p.x) < M(0.03) && Math.abs(p.z) < M(0.1)).map(p => p.y);
  const crotchY = THREE.MathUtils.clamp(low?.length ? Math.min(...low) : -thigh * 0.12, -thigh * 0.25, 0);
  const yTop = thigh * CUT.waist, yBand = yTop - M(CUT.band), yGus = crotchY - M(CUT.ease.crotch), kneeY = at.calfL.clone().applyMatrix4(frame.toLocal).y;
  const yHem = crotchY - (crotchY - kneeY) * CUT.hem;
  const hipCache = new Map(), legCache = new Map();
  const step = M(0.01), key = y => Math.round(y / step);
  const hipAt = y => {
    const k = key(y);
    if (!hipCache.has(k)) {
      const s = slice(k * step).filter(p => p.x > -M(0.01)), mid = s.filter(p => Math.abs(p.x) < M(0.04));
      const z0 = mid.length ? Math.min(...mid.map(p => p.z)) : -halfHip, z1 = mid.length ? Math.max(...mid.map(p => p.z)) : halfHip;
      const cz = (z0 + z1) / 2;
      // θ: 0 front centre, ½ the side, 1 back centre
      const rad = s.length ? radial(s, 0, cz, (x, z) => Math.max(0, Math.atan2(x, z)) / Math.PI, 24) : () => halfHip * 1.6;
      hipCache.set(k, { cz, rad });
    }
    return hipCache.get(k);
  };
  const legAt = y => {
    const k = key(y);
    if (!legCache.has(k)) {
      const s = slice(k * step).filter(p => p.x > M(0.003));
      let cx = halfHip, cz = 0, rad = () => thigh * 0.2;
      if (s.length > 8) {
        const xs = s.map(p => p.x), zs = s.map(p => p.z);
        cx = (Math.min(...xs) + Math.max(...xs)) / 2; cz = (Math.min(...zs) + Math.max(...zs)) / 2;
        // ψ: 0 lateral, ¼ front, ½ medial, ¾ back
        rad = radial(s, cx, cz, (x, z) => ((Math.atan2(z, x) / (2 * Math.PI)) + 1) % 1, 36);
      }
      legCache.set(k, { cx, cz, rad });
    }
    return legCache.get(k);
  };
  const lerpY = (f, y) => { const k = y / step, i = Math.floor(k), t = k - i, a = f(i * step), b = f((i + 1) * step); return [a, b, t]; };

  // One point of the left panel. a: around (0 lateral, A1 front centre, A2 back centre, 1 lateral again).
  // Room between body and cloth: snug at the band, filling out through the seat, then the loose leg opening out to the hem.
  // Continuous, so the cloth has no step where the seat ends and the legs begin. (Heights run downward here, so
  // `down` is a smoothstep over a range given from its top to its bottom.)
  const down = (y, top, bottom) => smoothstep((top - y) / (top - bottom), 0, 1);
  const yFull = yBand - 0.45 * (yBand - yGus);
  const ease = y => (y > yBand ? CUT.ease.band
    : y > yGus ? THREE.MathUtils.lerp(CUT.ease.band, CUT.ease.seat, down(y, yBand, yFull)) + (CUT.ease.leg - CUT.ease.seat) * down(y, yFull, yGus)
      : THREE.MathUtils.lerp(CUT.ease.leg, CUT.ease.hem, down(y, yGus, yHem)));
  function hipPoint(a, y, out) {
    const [h0, h1, t] = lerpY(hipAt, y), cz = h0.cz * (1 - t) + h1.cz * t;
    const R = th => h0.rad(th) * (1 - t) + h1.rad(th) * t + M(ease(y));
    if (a < A1 || a > A2) {
      const th = a < A1 ? 0.5 * (1 - a / A1) : 1 - 0.5 * (a - A2) / (1 - A2), ang = th * Math.PI;
      return out.set(Math.sin(ang) * R(th), y, cz + Math.cos(ang) * R(th));
    }
    const k = (a - A1) / (A2 - A1);                // inside: the crotch wall on the midline, front centre to back centre
    return out.set(0, y, THREE.MathUtils.lerp(cz + R(0), cz - R(1), k));
  }
  function legPoint(a, y, out) {
    const [l0, l1, t] = lerpY(legAt, y);
    const ps = a < A1 ? 0.375 * a / A1 : a < A2 ? 0.375 + 0.25 * (a - A1) / (A2 - A1) : 0.625 + 0.375 * (a - A2) / (1 - A2);
    const R = l0.rad(ps) * (1 - t) + l1.rad(ps) * t + M(ease(y)), ang = ps * 2 * Math.PI;
    return out.set(l0.cx * (1 - t) + l1.cx * t + Math.cos(ang) * R, y, l0.cz * (1 - t) + l1.cz * t + Math.sin(ang) * R);
  }

  // Columns crowd a little toward the side seam, where the slit is.
  const as = Array.from({ length: COLS + 1 }, (_, i) => { const u = i / COLS; return 0.75 * u + 0.25 * (0.5 - 0.5 * Math.cos(Math.PI * u)); });
  const seams = [A1, A2].map(A => { const c = as.reduce((b, a, i) => (Math.abs(a - A) < Math.abs(as[b] - A) ? i : b), 0); as[c] = A; return c; });
  const hemCirc = (() => { let c = 0; const p = V(), q = V(); for (let i = 0; i <= COLS; i++) { legPoint(as[i], yHem, p); if (i) c += p.distanceTo(q); q.copy(p); } return c; })();
  const seamDist = a => Math.min(a, 1 - a) * hemCirc / unit;               // metres from the side seam, at the hem
  const rise = a => M(CUT.slit) * Math.exp(-((seamDist(a) / CUT.slitWidth) ** 2));
  // Rows: the lip folded in at the top, the ribbed band, the seat down to the crotch, the leg down to the hem.
  const rows = [];
  rows.push({ kind: 'lip', t: 0 });
  for (let i = 0; i <= ROWS.band; i++) rows.push({ kind: 'band', t: i / ROWS.band });
  for (let i = 1; i <= ROWS.seat; i++) rows.push({ kind: 'seat', t: i / ROWS.seat });
  for (let i = 1; i <= ROWS.leg; i++) rows.push({ kind: 'leg', t: i / ROWS.leg });
  const NR = rows.length, NC = COLS + 1;
  const P = Array.from({ length: NR * NC }, () => V()), uv = new Float32Array(NR * NC * 2);
  const tmp = V(), tmp2 = V();
  for (let c = 0; c < NC; c++) {
    const a = as[c], hemY = yHem + rise(a), near = Math.max(0, 1 - seamDist(a) / 0.04);
    for (let j = 0; j < NR; j++) {
      const row = rows[j], p = P[j * NC + c];
      if (row.kind === 'lip' || row.kind === 'band') {
        const y = row.kind === 'lip' ? yTop - M(0.004) : yTop - row.t * M(CUT.band);
        hipPoint(a, y, p);
        const out = tmp.set(p.x, 0, p.z - hipAt(y).cz).normalize();
        const rib = row.kind === 'band' ? M(CUT.rib) * (0.5 - 0.5 * Math.cos(2 * Math.PI * CUT.ribs * row.t)) + M(CUT.flare) * row.t : -M(0.006);
        if (a <= A1 || a >= A2) p.addScaledVector(out, rib);
        else p.z += (a - A1 < A2 - a ? 1 : -1) * rib;
      } else if (row.kind === 'seat') {
        hipPoint(a, THREE.MathUtils.lerp(yBand, yGus, row.t), p);
      } else {
        const y = THREE.MathUtils.lerp(yGus, hemY, row.t), s = down(y, yGus, yGus - M(LEG_BLEND));
        hipPoint(a, y, tmp); legPoint(a, y, tmp2);
        p.lerpVectors(tmp, tmp2, s);
        if (near && y < yHem + M(CUT.slit)) {          // the slit's flaps stand off the thigh a touch
          const l = legAt(y), dir = tmp.set(p.x - l.cx, 0, p.z - l.cz).normalize();
          p.addScaledVector(dir, M(CUT.flap) * near * smoothstep(yHem + M(CUT.slit) - y, 0, M(CUT.slit)));
        }
      }
      p.x = Math.max(0, p.x);
    }
  }
  // Drape: below the seat's widest point the cloth hangs, it doesn't follow the body back in (glutes, thigh front).
  for (let c = 0; c < NC; c++) {
    if (as[c] > A1 - 0.03 && as[c] < A2 + 0.03) continue;
    const ps = as[c] < A1 ? 0.375 * as[c] / A1 : 0.625 + 0.375 * (as[c] - A2) / (1 - A2), n = V(Math.cos(ps * 2 * Math.PI), 0, Math.sin(ps * 2 * Math.PI));
    for (let j = ROWS.band + 3; j < NR; j++) {
      const p = P[j * NC + c], q = P[(j - 1) * NC + c], need = q.dot(n) - CUT.drape * (q.y - p.y) - p.dot(n);
      if (need > 0) p.addScaledVector(n, need);
      p.x = Math.max(0, p.x);
    }
  }
  // Texture coordinates: u by arc length around the leg; v up from the hem, the band gets the top quarter.
  const us = [0];
  for (let c = 1; c < NC; c++) us.push(us[c - 1] + P[(NR - 3) * NC + c].distanceTo(P[(NR - 3) * NC + c - 1]));
  for (let c = 0; c < NC; c++) us[c] /= us[NC - 1];
  const vOf = (j, y) => (rows[j].kind === 'lip' ? 1 : rows[j].kind === 'band' ? 1 - 0.25 * rows[j].t : 0.75 * (y - yHem) / (yBand - yHem));
  for (let j = 0; j < NR; j++) for (let c = 0; c < NC; c++) { const i = j * NC + c; uv[i * 2] = us[c] * 0.5; uv[i * 2 + 1] = vOf(j, P[i].y); }

  // Weights on pelvis, spine, left and right thigh: from the nearest body vertices, smoothed over the panel.
  const W = Array.from({ length: NR * NC }, () => [0, 0, 0, 0]);
  if (pts) {
    const cell = M(0.05), grid = new Map(), gk = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (const p of pts) {                          // the left panel copies the left side
      if (p.x < -M(0.005)) continue;
      const k = gk(p.x, p.y, p.z);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(p);
    }
    for (let i = 0; i < P.length; i++) {
      const p = P[i], cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell), cz = Math.floor(p.z / cell), near = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const q of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) near.push([(q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2, q]);
      }
      near.sort((a, b) => a[0] - b[0]);
      for (const [d, q] of near.slice(0, 12)) for (let k = 0; k < 4; k++) W[i][k] += q.w[k] / (d + M(0.01) ** 2);
    }
  }
  for (let j = 0; j < NR; j++) for (let c = 0; c < NC; c++) {
    const w = W[j * NC + c], s = w.reduce((a, b) => a + b, 0), y = P[j * NC + c].y;
    if (s > 1e-9) { for (let k = 0; k < 4; k++) w[k] /= s; continue; }
    const t = down(y, yGus + M(0.03), yHem);            // no body to copy: pelvis, blending into the thigh down the leg
    w.splice(0, 4, 1 - t, 0, t, 0);
  }
  for (let it = 0; it < 4; it++) {
    const prev = W.map(w => w.slice());
    for (let j = 0; j < NR; j++) for (let c = 0; c < NC; c++) {
      const nb = [[j - 1, c], [j + 1, c], [j, c - 1], [j, c + 1]].filter(([a, b]) => a >= 0 && a < NR && b >= 0 && b < NC);
      const w = W[j * NC + c];
      for (let k = 0; k < 4; k++) w[k] = 0.5 * prev[j * NC + c][k] + 0.5 * nb.reduce((s, [a, b]) => s + prev[a * NC + b][k], 0) / nb.length;
    }
  }
  // Down the leg the tube belongs to its own thigh: the other thigh's pull (smoothed in from the crotch) fades out.
  for (let j = 0; j < NR; j++) {
    if (rows[j].kind !== 'leg') continue;
    const f = smoothstep(rows[j].t, 0, 1);
    for (let c = 0; c < NC; c++) { const w = W[j * NC + c], d = w[3] * f; w[3] -= d; w[2] += d; }
  }
  // The side seam's two edges and the midline must move as one: share their weights.
  const share = () => {
    for (let j = 0; j < NR; j++) {
      const a = W[j * NC], b = W[j * NC + COLS];
      for (let k = 0; k < 4; k++) a[k] = b[k] = (a[k] + b[k]) / 2;
      for (let c = 0; c < NC; c++) if (P[j * NC + c].x < M(0.001) && P[j * NC + c].y >= yGus - M(0.001)) { const w = W[j * NC + c]; w[2] = w[3] = (w[2] + w[3]) / 2; }
    }
  };
  share();
  // The band and the lip ride the pelvis and spine alone, whatever the hip skin under them does in a high kick:
  // no thigh weight at all, and the pelvis/spine split kept from the body.
  const bandLast = BAND_ROWS - 1, split = W.map(w => (w[2] + w[3] > 1e-6 ? w[3] / (w[2] + w[3]) : 0));
  // The other thigh's share runs from nothing at the side of a leg to half and half on the crotch wall. It is feathered over a few
  // columns, or the wall's edge columns, one column apart, would pull in opposite directions when one leg is raised.
  for (let it = 0; it < SPLIT_BLUR; it++) for (let j = bandLast + 1; j < NR; j++) {
    const row = split.slice(j * NC, (j + 1) * NC);
    for (let c = 1; c < NC - 1; c++) split[j * NC + c] = 0.25 * row[c - 1] + 0.5 * row[c] + 0.25 * row[c + 1];
  }
  for (let j = 0; j <= bandLast; j++) for (let c = 0; c < NC; c++) {
    const w = W[j * NC + c], r = w[0] + w[1];
    w[0] = r > 1e-6 ? w[0] / r : 1; w[1] = r > 1e-6 ? w[1] / r : 0; w[2] = w[3] = 0;
  }
  // Below the band the thighs' total weight ramps up smoothly down each column, from none at the band's bottom edge to what
  // the body has once its own hip has handed over (never over fewer than MIN_RAMP rows, and by arc length): some bodies hand
  // the hip to the thigh within a few centimetres, and a raised thigh would then drag one row of cloth into long thin
  // triangles. After the ramp the total only grows. How it splits between the two thighs, and how the rest splits between
  // pelvis and spine, stays as the body has it.
  const jEnd = bandLast + ROWS.seat + EASE_ROWS;
  for (let c = 0; c < NC; c++) {
    const total = j => W[j * NC + c][2] + W[j * NC + c][3], end = total(jEnd);
    let j1 = bandLast + MIN_RAMP;                  // the ramp's last row: where the body has handed over, at least MIN_RAMP down
    while (j1 < jEnd && total(j1) < HANDOVER * end) j1++;
    const arc = [0];
    for (let j = bandLast + 1; j <= j1; j++) arc.push(arc[arc.length - 1] + P[j * NC + c].distanceTo(P[(j - 1) * NC + c]));
    let top = 0;
    for (let j = bandLast + 1; j < NR; j++) {
      const w = W[j * NC + c];
      const t = top = Math.max(top, j <= j1 ? end * ramp(arc[j - bandLast] / arc[arc.length - 1]) : total(j));  // never decreasing down the column
      const r = w[0] + w[1], sp = split[j * NC + c];
      w[3] = t * sp; w[2] = t - w[3];
      w[0] = r > 1e-6 ? (1 - t) * w[0] / r : 1 - t; w[1] = r > 1e-6 ? (1 - t) * w[1] / r : 0;
    }
  }
  // Under the crotch the leg's inner side blends from the crotch seam's weights to its own thigh over the upper leg:
  // a raised thigh then stretches the cloth over several rows, not one row torn into a sawtooth.
  const j0 = ROWS.band + ROWS.seat + 1;
  for (let j = j0 + 1; j < NR; j++) {
    const s = smoothstep(rows[j].t, 0, CROTCH_EASE);
    for (let c = 0; c < NC; c++) {
      const hold = (1 - s) * (1 - smoothstep(Math.max(0, A1 - as[c], as[c] - A2), 0, 0.08));   // feathered past the seams
      const w = W[j * NC + c], m = W[j0 * NC + c];
      for (let k = 0; k < 4; k++) w[k] = m[k] * hold + w[k] * (1 - hold);
    }
  }
  share();

  // Both panels in one geometry: the right one is the left mirrored, with its thigh weights swapped.
  const n = NR * NC, nv = 2 * n, rest = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2), skinIndex = new Uint16Array(nv * 4), skinWeight = new Float32Array(nv * 4);
  const bi = SHORTS_BONES.map(k => r.idx[k]);
  for (let side = 0; side < 2; side++) for (let i = 0; i < n; i++) {
    const o = side * n + i, p = tmp.copy(P[i]);
    if (side) p.x = -p.x;
    p.applyMatrix4(toWorld);
    rest.set([p.x, p.y, p.z], o * 3);
    uvs.set([uv[i * 2] + side * 0.5, uv[i * 2 + 1]], o * 2);
    skinIndex.set(bi, o * 4);
    const w = W[i];
    skinWeight.set(side ? [w[0], w[1], w[3], w[2]] : w, o * 4);
  }
  const index = [], flip = toWorld.determinant() < 0;   // keep faces pointing out whichever way the frame turned
  for (let side = 0; side < 2; side++) for (let j = 0; j < NR - 1; j++) for (let c = 0; c < COLS; c++) {
    const a = side * n + j * NC + c, b = a + 1, d = a + NC, e = d + 1;
    if (!side !== flip) index.push(a, b, d, b, e, d); else index.push(a, d, b, b, d, e);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(rest.slice(), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geo.setIndex(index);

  const trimHex = trim ?? (new THREE.Color(color).getHSL({}).l > 0.5 ? '#161616' : '#f2f2f2');
  const hem = Array.from({ length: NC }, (_, c) => [us[c], vOf(NR - 1, P[(NR - 1) * NC + c].y)]);
  const map = clothTexture({ color, trim: trimHex, mark, hem, stripe: CUT.stripe / (hemCirc / unit), pipe: CUT.pipe, height: (yTop - yHem) / unit, patchU: us[seams[0]] - 0.11 / (hemCirc / unit) });
  const mat = new THREE.MeshPhysicalMaterial({
    map, roughness: 0.8, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.2),
  });
  // The inside of the cloth: the same cloth, lit like the outside but a shade darker (it is in the shade of the outside), and
  // pushed a little back in depth, so where two layers meet (the legs' inner walls) the outside always wins.
  const inMat = new THREE.MeshLambertMaterial({ map, color: INSIDE, side: THREE.BackSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
  const mesh = new THREE.Mesh(geo, mat), inside = new THREE.Mesh(geo, inMat);
  mesh.name = 'fight-shorts'; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
  inside.name = 'fight-shorts-inside'; inside.frustumCulled = false;
  // The cloth is skinned and pushed off the legs on the CPU, in world coordinates: the meshes ignore their parents' transforms.
  for (const m of [mesh, inside]) { m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.matrixWorld.identity(); }
  const group = new THREE.Group(); group.name = 'fight-shorts'; group.add(mesh, inside);
  mesh.userData = { NR, NC, bandRows: BAND_ROWS, zone: body && underShorts(body, frame, yBand - M(0.02), yHem + M(0.025), v => {
    const l = legAt(v.y);                           // the slits leave the side of the thigh open
    return v.y < yHem + M(CUT.slit + 0.02) && Math.abs(Math.atan2(v.z - l.cz, Math.abs(v.x) - l.cx)) < 0.7;
  }) };

  // The cloth's motion: skin it to the bones, keep it from stretching far, and hold it off the legs.
  const cloth = clothMotion({ geo, rest, index, NR, NC, bandRows: BAND_ROWS, skeleton: r.skeleton, bi, seams, limbs: body ? limbsOf(body, r, unit) : [], unit, legRows: weighted ? ROWS.leg : 0 });
  // It moves with the frame's matrix update, after the bones' (the group is added to the body's object after them), so it
  // is ready before the renderer uploads the vertices: a render hook would show the cloth one frame late. While held (hold),
  // matrix updates in the middle of a game step leave the cloth alone: only the pose the frame ends with is drawn.
  const updateMatrixWorld = group.updateMatrixWorld;
  let held = false;
  group.updateMatrixWorld = function (force) { updateMatrixWorld.call(this, force); if (!held) cloth.update(); };

  // Tuck the body in under the cloth so skin can't push through it in deep hip bends.
  const restore = tuck && body ? tuckBody(body, r, frame, { yTop: yBand, yLow: yHem + M(CUT.slit) + M(0.03), depth: M(0.012) }) : null;
  cloth.update(true);
  return {
    group, mesh, triangles: index.length / 3,
    update(force) { if (body) mesh.visible = inside.visible = body.visible; cloth.update(force === true); },
    hold(on) { held = on; },
    tick: cloth.tick,                               // seconds of game time since the last frame: the hem swings in these
    dispose() {
      group.removeFromParent(); geo.dispose(); mat.dispose(); inMat.dispose(); map.dispose();
      if (restore) restore();
    },
  };
}

// The legs as tapered capsules (hip to knee, knee to ankle), with the body's own radius at five stations along each,
// in the bind pose (bind units). The cloth is kept outside them.
function limbsOf(body, r, unit) {
  const out = [], specs = [['thighL', 'calfL'], ['thighR', 'calfR'], ['calfL', 'footL'], ['calfR', 'footR']];
  const g = body.geometry, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, v = V(), q = V();
  const share = (i, bone) => { let w = 0; for (let j = 0; j < 4; j++) if (si.getComponent(i, j) === bone) w += sw.getComponent(i, j); return w; };
  for (const [from, to] of specs) {
    if (r.idx[from] === undefined || r.idx[to] === undefined) continue;
    const a = r.at[from], b = r.at[to], ab = b.clone().sub(a), len2 = ab.lengthSq(), rad = new Float32Array(LIMB_STATIONS);
    for (let i = 0; i < pos.count; i++) {
      if (share(i, r.idx[from]) < LIMB_SHARE) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(body.bindMatrix);
      const t = v.clone().sub(a).dot(ab) / len2;
      if (t < -0.1 || t > 1.1) continue;
      const tc = THREE.MathUtils.clamp(t, 0, 1), k = Math.round(tc * (LIMB_STATIONS - 1));
      rad[k] = Math.max(rad[k], v.distanceTo(q.copy(a).addScaledVector(ab, tc)));
    }
    for (let k = 0; k < LIMB_STATIONS; k++) if (!rad[k]) { let m = 1; while (m < LIMB_STATIONS && !rad[k - m] && !rad[k + m]) m++; rad[k] = rad[k + m] || rad[k - m] || 0.05 * unit; }
    out.push({ bone: r.idx[from], end: r.idx[to], a, b, rad });
  }
  return out;
}

// Signed distance from (x, y, z) to a tapered capsule: axis a + ab * t, round caps, radius rad[] at evenly spaced stations.
// Leaves the vector away from the axis and its length in HIT (the caller divides, for the few points it pushes).
const HIT = { dx: 0, dy: 0, dz: 0, d: 0 };
function clearance(x, y, z, a, ab, len2, rad) {
  const t = ((x - a.x) * ab.x + (y - a.y) * ab.y + (z - a.z) * ab.z) / len2, tc = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = x - (a.x + ab.x * tc), dy = y - (a.y + ab.y * tc), dz = z - (a.z + ab.z * tc), d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const f = tc * (rad.length - 1), lo = Math.min(rad.length - 2, Math.floor(f)), rr = rad[lo] + (rad[lo + 1] - rad[lo]) * (f - lo);
  HIT.dx = dx; HIT.dy = dy; HIT.dz = dz; HIT.d = d;
  return d - rr;
}

// Per frame: skin the cloth to the bones (on the CPU, in world coordinates), let the weighted hem sag and lag (weigh), then a few rounds of
//   - stretch limits: no edge longer than STRETCH times its rest length (the band is held; welded vertices move as one),
//   - collision: no vertex (below the band) closer to a leg than it was in the bind pose, or than a small margin, whichever is less.
// Only the weighted hem carries anything over between frames: its lag (below). Everything else is a function of the pose.
function clothMotion({ geo, rest, index, NR, NC, bandRows, skeleton, bi, seams, limbs, unit, legRows }) {
  const nv = rest.length / 3, n = NR * NC, pos = geo.attributes.position, nrm = geo.attributes.normal;
  const sw = geo.attributes.skinWeight.array, scale = 1 / unit;                // scale: bind units to metres
  const X = new Float32Array(nv * 3), S = new Float32Array(nv * 3), fixed = new Uint8Array(nv);
  // the band does not give way to a leg (the thigh passes in front of it); everything below it does
  const yield_ = new Float32Array(nv);
  for (let i = 0; i < nv; i++) { const row = Math.floor((i % n) / NC); fixed[i] = row < bandRows ? 1 : 0; yield_[i] = row < bandRows ? 0 : 1; }
  // edges (every triangle's), with their rest lengths in metres
  const seen = new Set(), ea = [], eb = [], el = [];
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = index[t + k], b = index[t + (k + 1) % 3], key = a < b ? a * nv + b : b * nv + a;
    if (seen.has(key)) continue;
    seen.add(key); ea.push(a); eb.push(b);
    el.push(Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]) * scale);
  }
  // The edges the stretch limit can move (not both ends held), as flat typed arrays: vertex offsets, the longest each may get,
  // and which ends give way. YIELD: the vertices that give way to a leg.
  const movable = [...ea.keys()].filter(k => !(fixed[ea[k]] && fixed[eb[k]])), nm = movable.length;
  const EA = Int32Array.from(movable, k => ea[k] * 3), EB = Int32Array.from(movable, k => eb[k] * 3), EMAX = Float64Array.from(movable, k => el[k] * STRETCH);
  const WA = Uint8Array.from(movable, k => (fixed[ea[k]] ? 0 : 1)), WB = Uint8Array.from(movable, k => (fixed[eb[k]] ? 0 : 1));
  const YIELD = Int32Array.from({ length: nv }, (_, i) => i).filter(i => yield_[i]);
  // welded vertices: the same place and the same weights (the side seam's two edges, the seat's midline wall)
  const cell = 0.0015 * unit, grid = new Map(), parent = Int32Array.from({ length: nv }, (_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const gk = (x, y, z) => `${Math.round(x / cell)},${Math.round(y / cell)},${Math.round(z / cell)}`;
  for (let i = 0; i < nv; i++) {
    const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (const j of grid.get(gk(x + dx * cell, y + dy * cell, z + dz * cell)) ?? []) {
      if (Math.hypot(rest[j * 3] - x, rest[j * 3 + 1] - y, rest[j * 3 + 2] - z) > cell) continue;
      if ([0, 1, 2, 3].every(k => Math.abs(sw[j * 4 + k] - sw[i * 4 + k]) < 0.02)) parent[find(i)] = find(j);
    }
    const k = gk(x, y, z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
  }
  const byRoot = new Map();
  for (let i = 0; i < nv; i++) { const k = find(i); if (!byRoot.has(k)) byRoot.set(k, []); byRoot.get(k).push(i); }
  const welds = [...byRoot.values()].filter(g => g.length > 1);
  const alike = welds.flatMap(g => [g.filter(i => i < n), g.filter(i => i >= n)]).filter(g => g.length > 1);   // within one panel: they share a normal
  // collision: each limb's clearance to the cloth in the bind pose, per vertex (kept at least, up to the margin), in metres
  const caps = limbs.map(l => {
    const ab = l.b.clone().sub(l.a), len2 = ab.lengthSq(), lim = new Float32Array(nv);
    for (let i = 0; i < nv; i++) lim[i] = Math.min(MARGIN * unit, clearance(rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2], l.a, ab, len2, l.rad)) * scale;
    return { l, lim, rad: l.rad.map(x => x * scale), a: V(), b: V(), ab: V(), c: V(), len2: 1, reach2: 1 };
  });
  // the normals: area weighted, except that where the crotch wall meets the front and the back, the wall's triangles stay out
  // of the corner's normal, so the shading runs on round the corner (the wall is flat, on the midline)
  const skip = new Uint8Array(index.length);
  for (let t = 0; t < index.length; t++) {
    const c = (index[t] % n) % NC, quadCol = Math.floor(t / 6) % COLS;
    if ((c === seams[0] && quadCol === seams[0]) || (c === seams[1] && quadCol === seams[1] - 1)) skip[t] = 1;
  }
  const watch = [...bi, ...limbs.flatMap(l => [l.bone, l.end])].map(i => skeleton.bones[i]), key = new Float32Array(watch.length * 16);
  const M = bi.map(() => new THREE.Matrix4()), me = M.map(m => m.elements);
  // The weighted hem: the leg rows' vertices, with a mass share m (0 to 1, down the leg) each. Their state lives in the pelvis's
  // frame, so walking, turning and a body thrown across the cage do not swing the hem, only the legs moving against the hips do.
  const legTop = NR - legRows - 1, hemV = [];
  for (let i = 0; i < nv; i++) if (legRows && Math.floor((i % n) / NC) > legTop) hemV.push(i);
  const nh = hemV.length, hemR = Uint8Array.from(hemV, i => Math.floor((i % n) / NC) - legTop);   // 1 (first leg row) to legRows (the hem)
  const hemP = new Float32Array(nh * 3), hemVel = new Float32Array(nh * 3), hemT = new Float32Array(nh * 3), hemN = new Float32Array(nh * 3);
  const hem = Array.from({ length: legRows + 1 }, (_, r) => {
    const m = (r / Math.max(1, legRows)) ** HEM.mass, lerp = THREE.MathUtils.lerp;
    const w = 2 * Math.PI * lerp(HEM.hz[0], HEM.hz[1], m), z = lerp(HEM.zeta[0], HEM.zeta[1], m);
    return { drop: HEM.droop * m, lag: HEM.lag * m, w, z, k: 2 * z / w, a: 0, b: 0, c: 0, d: 0 };
  });
  let hemDt = -1, settled = true, pending = 0;
  // The exact motion of x'' = -2 z w x' - w^2 x over dt, as x1 = a x0 + b v0, v1 = c x0 + d v0 (stable for any dt, so the same at any frame rate).
  // The spring is driven by a target that moves in a straight line over the frame (speed r): relative to the target it settles at -k r, k = 2 z / w.
  const hemSpring = dt => {
    if (dt === hemDt) return;
    hemDt = dt;
    for (const h of hem) {
      const g = h.z * h.w, wd = h.w * Math.sqrt(1 - h.z * h.z), e = Math.exp(-g * dt), co = Math.cos(wd * dt), si = Math.sin(wd * dt);
      h.a = e * (co + g * si / wd); h.b = e * si / wd; h.c = -e * si * h.w * h.w / wd; h.d = e * (co - g * si / wd);
    }
  };
  // Move the hem vertices in X (and S) from where the legs put them to where the weighted cloth is. reset: no history (the build, a snap).
  function weigh(dt, reset) {
    const pe = skeleton.bones[bi[0]].matrixWorld.elements, ax = [0, 4, 8].map(o => { const l = Math.hypot(pe[o], pe[o + 1], pe[o + 2]) || 1; return [pe[o] / l, pe[o + 1] / l, pe[o + 2] / l]; });
    const [c0, c1, c2] = ax;
    // The weight pulls the hem down along its own leg (the tube slides down the thigh): the part of world down that lies along it,
    // none once the thigh is horizontal or raised, so a kick never drops one side of the ring onto the skin. In the pelvis's frame.
    const down = [0, 1].map(side => {
      const l = limbs[side], u = l ? V().setFromMatrixPosition(skeleton.bones[l.end].matrixWorld).sub(V().setFromMatrixPosition(skeleton.bones[l.bone].matrixWorld)).normalize() : V(0, -1, 0);
      u.multiplyScalar(Math.max(0, -u.y));
      return [u.x * c0[0] + u.y * c0[1] + u.z * c0[2], u.x * c1[0] + u.y * c1[1] + u.z * c1[2], u.x * c2[0] + u.y * c2[1] + u.z * c2[2]];
    });
    let jump = 0;
    for (let k = 0; k < nh; k++) {                    // where the legs put each vertex, and the weight's pull on it, in the pelvis's frame
      const i = hemV[k] * 3, x = X[i] - pe[12], y = X[i + 1] - pe[13], z = X[i + 2] - pe[14], o = k * 3;
      const d = down[hemV[k] < n ? 0 : 1], m = hem[hemR[k]].drop;
      const tx = x * c0[0] + y * c0[1] + z * c0[2] + d[0] * m, ty = x * c1[0] + y * c1[1] + z * c1[2] + d[1] * m, tz = x * c2[0] + y * c2[1] + z * c2[2] + d[2] * m;
      hemN[o] = tx; hemN[o + 1] = ty; hemN[o + 2] = tz;
      jump = Math.max(jump, Math.hypot(tx - hemT[o], ty - hemT[o + 1], tz - hemT[o + 2]));
    }
    if (reset || jump > HEM.teleport) { hemP.set(hemN); hemT.set(hemN); hemVel.fill(0); }
    if (dt > 0) hemSpring(dt);
    let busy = 0;
    for (let k = 0; k < nh; k++) {
      const h = hem[hemR[k]], o = k * 3;
      for (let q = 0; q < 3; q++) {
        const t = hemN[o + q];
        if (dt > 0) {                                  // the spring follows the target as it moved over this frame (a straight line)
          const r = (t - hemT[o + q]) / dt, yp = -h.k * r, x0 = hemP[o + q] - hemT[o + q] - yp, w0 = hemVel[o + q] - r;
          hemP[o + q] = t + yp + h.a * x0 + h.b * w0; hemVel[o + q] = r + h.c * x0 + h.d * w0;
        } else hemP[o + q] += t - hemT[o + q];         // no time passed: it keeps its lag
      }
      let ex = hemP[o] - hemN[o], ey = hemP[o + 1] - hemN[o + 1], ez = hemP[o + 2] - hemN[o + 2];
      const l = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (l > h.lag) { const s = h.lag / l; ex *= s; ey *= s; ez *= s; for (let q = 0; q < 3; q++) hemVel[o + q] *= s; }
      busy = Math.max(busy, Math.min(l, h.lag) / HEM.rest.e, Math.hypot(hemVel[o], hemVel[o + 1], hemVel[o + 2]) / HEM.rest.v);
      hemP[o] = hemN[o] + ex; hemP[o + 1] = hemN[o + 1] + ey; hemP[o + 2] = hemN[o + 2] + ez;
    }
    settled = busy < 1;
    if (settled) { hemP.set(hemN); hemVel.fill(0); }
    hemT.set(hemN);
    for (let k = 0; k < nh; k++) {                     // back to the world
      const i = hemV[k] * 3, o = k * 3, x = hemP[o], y = hemP[o + 1], z = hemP[o + 2];
      X[i] = S[i] = pe[12] + c0[0] * x + c1[0] * y + c2[0] * z;
      X[i + 1] = S[i + 1] = pe[13] + c0[1] * x + c1[1] * y + c2[1] * z;
      X[i + 2] = S[i + 2] = pe[14] + c0[2] * x + c1[2] * y + c2[2] * z;
    }
  }
  const tick = dt => { pending = Math.min(HEM.maxDt, pending + Math.max(0, dt)); };
  let first = true;
  function update(force) {
    const dt = pending; pending = 0;
    let same = force !== true && !first;
    for (let b = 0; b < watch.length; b++) {
      const el = watch[b].matrixWorld.elements;
      for (let k = 0; k < 16; k++) if (key[b * 16 + k] !== el[k]) { same = false; key[b * 16 + k] = el[k]; }
    }
    if (same && (settled || !(dt > 0))) return;
    const reset = first || force === true;
    first = false;
    for (let k = 0; k < bi.length; k++) M[k].multiplyMatrices(skeleton.bones[bi[k]].matrixWorld, skeleton.boneInverses[bi[k]]);
    for (let i = 0; i < nv; i++) {
      let x = 0, y = 0, z = 0;
      const px = rest[i * 3], py = rest[i * 3 + 1], pz = rest[i * 3 + 2];
      for (let k = 0; k < 4; k++) {
        const w = sw[i * 4 + k], m = me[k];
        if (w < 1e-6) continue;
        x += w * (m[0] * px + m[4] * py + m[8] * pz + m[12]); y += w * (m[1] * px + m[5] * py + m[9] * pz + m[13]); z += w * (m[2] * px + m[6] * py + m[10] * pz + m[14]);
      }
      X[i * 3] = S[i * 3] = x; X[i * 3 + 1] = S[i * 3 + 1] = y; X[i * 3 + 2] = S[i * 3 + 2] = z;
    }
    if (nh) weigh(dt, reset);
    for (const c of caps) {
      c.a.setFromMatrixPosition(skeleton.bones[c.l.bone].matrixWorld); c.b.setFromMatrixPosition(skeleton.bones[c.l.end].matrixWorld);
      c.ab.subVectors(c.b, c.a); c.len2 = c.ab.lengthSq(); c.c.addVectors(c.a, c.b).multiplyScalar(0.5);
      c.reach2 = (Math.sqrt(c.len2) / 2 + Math.max(...c.rad) + MARGIN + 0.02) ** 2;
    }
    for (let it = 0; it < ITERATIONS; it++) {
      for (let k = 0; k < nm; k++) {
        const a = EA[k], b = EB[k], max = EMAX[k];
        const dx = X[b] - X[a], dy = X[b + 1] - X[a + 1], dz = X[b + 2] - X[a + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (l <= max) continue;
        const wa = WA[k], wb = WB[k];
        const f = (l - max) / l / (wa + wb);
        X[a] += dx * f * wa; X[a + 1] += dy * f * wa; X[a + 2] += dz * f * wa;
        X[b] -= dx * f * wb; X[b + 1] -= dy * f * wb; X[b + 2] -= dz * f * wb;
      }
      for (const g of welds) {                     // welded vertices move as one, each keeping its own small offset from the others
        let x = 0, y = 0, z = 0, sx = 0, sy = 0, sz = 0;
        for (const i of g) { x += X[i * 3]; y += X[i * 3 + 1]; z += X[i * 3 + 2]; sx += S[i * 3]; sy += S[i * 3 + 1]; sz += S[i * 3 + 2]; }
        x = (x - sx) / g.length; y = (y - sy) / g.length; z = (z - sz) / g.length;
        for (const i of g) { X[i * 3] = S[i * 3] + x; X[i * 3 + 1] = S[i * 3 + 1] + y; X[i * 3 + 2] = S[i * 3 + 2] + z; }
      }
      for (const c of caps) {
        const cx = c.c.x, cy = c.c.y, cz = c.c.z, reach2 = c.reach2, lim = c.lim, a = c.a, ab = c.ab, len2 = c.len2, rad = c.rad;
        for (let j = 0; j < YIELD.length; j++) {
          const i = YIELD[j];                      // the band stays round the waist, the thigh passes in front of it
          const x = X[i * 3], y = X[i * 3 + 1], z = X[i * 3 + 2];
          if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 > reach2) continue;
          const push = lim[i] - clearance(x, y, z, a, ab, len2, rad);
          if (push > 0 && HIT.d > 1e-9) { const d = HIT.d; X[i * 3] += HIT.dx / d * push; X[i * 3 + 1] += HIT.dy / d * push; X[i * 3 + 2] += HIT.dz / d * push; }
        }
      }
    }
    pos.array.set(X); pos.needsUpdate = true;
    normals();
  }
  function normals() {
    const N = nrm.array; N.fill(0);
    const a = V(), b = V(), c = V();
    for (let t = 0; t < index.length; t += 3) {
      a.fromArray(X, index[t] * 3); b.fromArray(X, index[t + 1] * 3).sub(a); c.fromArray(X, index[t + 2] * 3).sub(a);
      b.cross(c);                                                       // twice the area, along the face normal
      for (let k = 0; k < 3; k++) if (!skip[t + k]) { const o = index[t + k] * 3; N[o] += b.x; N[o + 1] += b.y; N[o + 2] += b.z; }
    }
    for (const g of alike) {
      let x = 0, y = 0, z = 0;
      for (const i of g) { x += N[i * 3]; y += N[i * 3 + 1]; z += N[i * 3 + 2]; }
      for (const i of g) { N[i * 3] = x; N[i * 3 + 1] = y; N[i * 3 + 2] = z; }
    }
    for (let i = 0; i < nv; i++) {
      const l = Math.sqrt(N[i * 3] * N[i * 3] + N[i * 3 + 1] * N[i * 3 + 1] + N[i * 3 + 2] * N[i * 3 + 2]) || 1;
      N[i * 3] /= l; N[i * 3 + 1] /= l; N[i * 3 + 2] /= l;
    }
    nrm.needsUpdate = true;
  }
  return { update, tick };
}

// Which body vertices the shorts cover (for tests).
function underShorts(body, frame, top, low, open) {
  const pos = body.geometry.attributes.position, out = new Uint8Array(pos.count), v = V();
  for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(body.bindMatrix).applyMatrix4(frame.toLocal); out[i] = v.y < top && v.y > low && !open(v) ? 1 : 0; }
  return out;
}

// Push the body's vertices that sit under the shorts in toward their bone, fading out above the hem and below the band.
function tuckBody(body, r, frame, { yTop, yLow, depth }) {
  const g = body.geometry, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const inv = body.bindMatrix.clone().invert(), v = V(), l = V(), q = V();
  const segs = {
    [r.idx.pelvis]: new THREE.Line3(r.at.pelvis, r.at.spine), [r.idx.spine]: new THREE.Line3(r.at.pelvis, r.at.spine),
    [r.idx.thighL]: new THREE.Line3(r.at.thighL, r.at.calfL), [r.idx.thighR]: new THREE.Line3(r.at.thighR, r.at.calfR),
  };
  const saved = new Map();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(body.bindMatrix);
    l.copy(v).applyMatrix4(frame.toLocal);
    if (l.y > yTop || l.y < yLow - (yTop - yLow) * 0.2) continue;
    const f = smoothstep(l.y, yLow - 0.2 * (yTop - yLow), yLow) * (1 - smoothstep(l.y, yTop - 0.02, yTop));
    let best = -1, bw = 0;
    for (let j = 0; j < 4; j++) if (sw.getComponent(i, j) > bw) { bw = sw.getComponent(i, j); best = si.getComponent(i, j); }
    const s = segs[best];
    if (!s || !f) continue;
    s.closestPointToPoint(v, true, q);
    const d = v.distanceTo(q);
    if (d < depth * 3) continue;
    saved.set(i, [pos.getX(i), pos.getY(i), pos.getZ(i)]);
    v.addScaledVector(q.sub(v).normalize(), depth * f).applyMatrix4(inv);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  return () => { for (const [i, p] of saved) pos.setXYZ(i, ...p); pos.needsUpdate = true; };
}

// The cloth: fight colour, ribs on the band, piping along the hem and slit, a stripe up each side seam, and a
// small woven "CR" patch on the front of the band. Left panel on the left half, right panel on the right half.
function clothTexture({ color, trim, mark, hem, stripe, pipe, height, patchU }) {
  const W = 1024, H = 512, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), px = 0.75 * H / height;   // pixels per metre, up the panel (roughly)
  g.fillStyle = color; g.fillRect(0, 0, W, H);
  const yv = v => (1 - v) * H;
  for (let side = 0; side < 2; side++) {
    const x0 = side * W / 2, xw = W / 2, X = u => x0 + u * xw;
    g.save(); g.beginPath(); g.rect(x0, 0, xw, H); g.clip();
    // ribs on the band (top quarter)
    for (let i = 0; i < 4; i++) {
      const y0 = yv(1 - (i + 0.5) / 16), gr = g.createLinearGradient(0, y0 - H / 32, 0, y0 + H / 32);
      gr.addColorStop(0, 'rgba(0,0,0,0.16)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.05)'); gr.addColorStop(1, 'rgba(0,0,0,0.16)');
      g.fillStyle = gr; g.fillRect(x0, y0 - H / 32, xw, H / 16);
    }
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x0, yv(0.75) - 2, xw, 3);      // the band's stitch line
    g.fillStyle = 'rgba(0,0,0,0.1)';
    for (let x = 0; x < xw; x += 3) g.fillRect(x0 + x, yv(1), 1, H / 4);        // fine vertical knit
    // side seam stripes (both edges of the panel are the side seam)
    g.fillStyle = trim;
    const sw = Math.max(2, stripe * xw);
    g.fillRect(x0, yv(0.75), sw, H); g.fillRect(x0 + xw - sw, yv(0.75), sw, H);
    // hem and slit piping: a thick line along the hem; only the half above it is on the cloth
    g.strokeStyle = trim; g.lineWidth = Math.max(3, 2 * pipe * px); g.lineJoin = 'round';
    g.beginPath(); hem.forEach(([u, v], i) => (i ? g.lineTo(X(u), yv(v)) : g.moveTo(X(u), yv(v)))); g.stroke();
    if (mark && side === 0) {
      const pw = 0.045 * stripe / CUT.stripe * xw, ph = H * 0.17, cx = X(patchU), cy = yv(0.875);
      g.save(); g.translate(cx, cy); g.scale(-1, 1);                            // the panel's u runs right to left as seen from the front
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(-pw / 2 + 1, -ph / 2 + 2, pw, ph);
      g.fillStyle = trim; g.fillRect(-pw / 2, -ph / 2, pw, ph);
      g.fillStyle = color; g.fillRect(-pw / 2 + 2, -ph / 2 + 2, pw - 4, ph - 4);
      g.fillStyle = trim; g.font = `900 ${Math.round(ph * 0.42)}px system-ui, Arial, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.save(); g.scale(pw / (ph * 0.9), 1); g.fillText('CR', 0, 1); g.restore();
      g.fillStyle = 'rgba(0,0,0,0.12)';
      for (let y = -ph / 2 + 3; y < ph / 2 - 2; y += 2) g.fillRect(-pw / 2 + 2, y, pw - 4, 1); // weave
      g.restore();
    }
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

// Paint the kit's own shorts (the grey cloth in the skin texture, or that cloth already recoloured to `cloth`) back
// to skin, only where the body is under the shorts (pelvis and thighs), so a sports top painted elsewhere stays.
// target: the skin canvas, its CanvasTexture or the body material. A material that carries the shorts mask
// skinTexture found (material.userData.shortsMask, { mask, w, h }) is repainted by that mask, which also takes the
// half-grey fringe at the painted hem; without one the cloth is found again by its colour.
export function hidePaintedShorts(target, body, cloth = '#808080') {
  const tex = target.isMaterial ? target.map : target.isTexture ? target : null, c = tex ? tex.image : target;
  const W = c.width, H = c.height, g = c.getContext('2d'), d = g.getImageData(0, 0, W, H), p = d.data;
  // where the shorts' body parts sit in the texture
  const geo = body.geometry, uv = geo.attributes.uv, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const names = body.skeleton.bones.map(boneName), zone = new Set(['pelvis', 'spine_01', 'thigh_l', 'thigh_r', 'Hips', 'Spine', 'LeftUpLeg', 'RightUpLeg'].map(n => names.indexOf(n)));
  const mask = document.createElement('canvas'); mask.width = W; mask.height = H;
  const mg = mask.getContext('2d'); mg.fillStyle = '#fff'; mg.strokeStyle = '#fff'; mg.lineWidth = 3;
  const flip = tex ? tex.flipY !== false : true;
  const inZone = i => { let b = -1, w = 0; for (let j = 0; j < 4; j++) if (sw.getComponent(i, j) > w) { w = sw.getComponent(i, j); b = si.getComponent(i, j); } return zone.has(b); };
  const ix = k => (geo.index ? geo.index.getX(k) : k), tris = (geo.index ? geo.index.count : uv.count) / 3;
  for (let t = 0; t < tris; t++) {
    const vs = [ix(t * 3), ix(t * 3 + 1), ix(t * 3 + 2)];
    if (!vs.some(inZone)) continue;
    mg.beginPath();
    vs.forEach((v, k) => { const x = uv.getX(v) * W, y = (flip ? 1 - uv.getY(v) : uv.getY(v)) * H; k ? mg.lineTo(x, y) : mg.moveTo(x, y); });
    mg.closePath(); mg.fill(); mg.stroke();
  }
  const m = mg.getImageData(0, 0, W, H).data;
  const given = target.userData?.shortsMask, shorts = given && given.w === W && given.h === H ? given.mask : null;
  const cc = new THREE.Color(cloth), cr = [cc.r, cc.g, cc.b].map(x => x * 255), cn = Math.hypot(...cr) || 1;
  const isCloth = shorts ? (i => shorts[i >> 2] > MASK_MIN) : (i => {
    const k = (p[i] * cr[0] + p[i + 1] * cr[1] + p[i + 2] * cr[2]) / (cn * cn), e = Math.hypot(p[i] - k * cr[0], p[i + 1] - k * cr[1], p[i + 2] - k * cr[2]);
    const grey = Math.max(p[i], p[i + 1], p[i + 2]), spread = grey - Math.min(p[i], p[i + 1], p[i + 2]);
    return e < 0.1 * Math.max(1, Math.hypot(p[i], p[i + 1], p[i + 2])) || (grey > 0 && spread / grey < 0.12);
  });
  // skin colour around each spot: mean of the non-cloth pixels on a coarse grid, spread into the gaps
  const G = 64, sx = W / G, sy = H / G, acc = new Float32Array(G * G * 4);
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    const i = (y * W + x) * 4;
    if (isCloth(i) || p[i] + p[i + 1] + p[i + 2] < 60) continue;
    const k = (Math.floor(y / sy) * G + Math.floor(x / sx)) * 4;
    acc[k] += p[i]; acc[k + 1] += p[i + 1]; acc[k + 2] += p[i + 2]; acc[k + 3]++;
  }
  for (let pass = 0; pass < G; pass++) {
    let empty = 0;
    const prev = acc.slice();
    for (let k = 0; k < G * G; k++) {
      if (prev[k * 4 + 3]) continue;
      empty++;
      const x = k % G, y = Math.floor(k / G);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = (y + dy) * G + (x + dx);
        if (x + dx < 0 || x + dx >= G || y + dy < 0 || y + dy >= G || !prev[n * 4 + 3]) continue;
        for (let j = 0; j < 3; j++) acc[k * 4 + j] += prev[n * 4 + j] / prev[n * 4 + 3];
        acc[k * 4 + 3]++;
      }
    }
    if (!empty) break;
  }
  // cloth pixels in the zone, grown by two pixels to take the cloth's soft edge too
  let hit = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) hit[i] = m[i * 4] && isCloth(i * 4) ? 1 : 0;
  for (let pass = 0; pass < 2; pass++) {
    const prev = hit.slice();
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!prev[i] && m[i * 4] && (prev[i - 1] || prev[i + 1] || prev[i - W] || prev[i + W])) hit[i] = 1;
    }
  }
  const cell = (gx, gy, j) => { const k = (Math.max(0, Math.min(G - 1, gy)) * G + Math.max(0, Math.min(G - 1, gx))) * 4; return acc[k + j] / acc[k + 3]; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!hit[i]) continue;
    const fx = x / sx - 0.5, fy = y / sy - 0.5, gx = Math.floor(fx), gy = Math.floor(fy), tx = fx - gx, ty = fy - gy;
    for (let j = 0; j < 3; j++) {
      p[i * 4 + j] = (cell(gx, gy, j) * (1 - tx) + cell(gx + 1, gy, j) * tx) * (1 - ty) + (cell(gx, gy + 1, j) * (1 - tx) + cell(gx + 1, gy + 1, j) * tx) * ty;
    }
  }
  g.putImageData(d, 0, 0);
  if (tex) tex.needsUpdate = true;
}
