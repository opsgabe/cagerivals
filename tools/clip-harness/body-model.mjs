// The visible fighter, as the clip harness measures it: points sampled from the skinned body mesh and the glove mesh
// (what the player sees), grouped by the bone that moves them most, plus body capsules whose radii are fitted to that
// surface. The hurtboxes are only a guide for hit registration; clipping is judged against the visible skin.
import { regionOf, percentile, pointSegment, closestOnSegment } from './metrics.mjs';

const BODY_BOXES = ['head', 'neck', 'chest', 'shoulders', 'abdomen']; // what a limb must not sink into (HURTBOXES names)
const ELLIPSE = new Set(['chest', 'abdomen']);                          // fitted as an across/along ellipse: a torso is wider than deep
const SAMPLES = 70;                                                    // points kept per region for the per-frame checks

// Which capsule(s) each region's skin is fitted to when the radii are calibrated.
const FIT = {
  head: ['head'], neck: ['neck'], torso: ['chest', 'abdomen'], shoulderL: ['shoulders'], shoulderR: ['shoulders'],
  upperArmL: ['upperArmL'], upperArmR: ['upperArmR'], forearmL: ['forearmL'], forearmR: ['forearmR'],
  gloveL: ['gloveL'], gloveR: ['gloveR'], thighL: ['thighL'], thighR: ['thighR'], shinL: ['shinL'], shinR: ['shinR'],
};

export function buildBodyModel(THREE, f, { HURTBOXES, hurtboxEnds, hurtboxRadius }) {
  const driverOf = new Map(f.retargeter.pairs.map(p => [p.dst, p.src.name.replace(/^mixamorig:?/, '')]));
  const regions = {};
  const addMesh = (mesh, rename) => {
    const g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, bones = mesh.skeleton.bones;
    for (let i = 0; i < g.attributes.position.count; i++) {
      let best = 0, w = -1;
      for (let j = 0; j < 4; j++) if (sw.getComponent(i, j) > w) { w = sw.getComponent(i, j); best = j; }
      const driver = driverOf.get(bones[si.getComponent(i, best)]);
      if (!driver) continue;
      const region = rename ? rename(driver) : regionOf(driver);
      (regions[region] ??= { mesh, all: [] }).all.push(i);
    }
  };
  addMesh(f.body);
  addMesh(f.gloveMesh, name => (name.startsWith('Left') ? 'gloveL' : name.startsWith('Right') ? 'gloveR' : 'other'));
  for (const r of Object.values(regions)) {
    const stride = Math.max(1, Math.floor(r.all.length / SAMPLES));
    r.pick = r.all.filter((_, i) => i % stride === 0);
  }
  const boxes = Object.fromEntries(HURTBOXES.map(b => [b.name, b]));
  const v = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();

  const world = (region, which, out) => {
    const r = regions[region];
    const list = r[which];
    r.mesh.updateWorldMatrix(true, false);
    for (let k = 0; k < list.length; k++) {
      r.mesh.getVertexPosition(list[k], v).applyMatrix4(r.mesh.matrixWorld);
      out[k * 3] = v.x; out[k * 3 + 1] = v.y; out[k * 3 + 2] = v.z;
    }
    return list.length;
  };
  const axis = (name, a, b) => {
    const box = boxes[name];
    // The glove capsules run from the wrist to the middle finger's second joint (HURTBOXES), the others between their bones.
    hurtboxEnds(f, box, A, B);
    a[0] = A.x; a[1] = A.y; a[2] = A.z; b[0] = B.x; b[1] = B.y; b[2] = B.z;
  };

  // The torso's own axes now: up along the capsule, across along the line of the shoulders (chest) or hips (abdomen), and along
  // the facing perpendicular to both. A lying or leaning body keeps its ellipse oriented with it.
  const FRAME_ACROSS = { chest: ['LeftArm', 'RightArm'], abdomen: ['LeftUpLeg', 'RightUpLeg'] };
  const frame = (name, a, b) => {
    const [l, r] = FRAME_ACROSS[name].map(n => f.bones[n].getWorldPosition(new THREE.Vector3()));
    const up = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const lat = r.sub(l); lat.addScaledVector(up, -lat.dot(up)).normalize();
    const fwd = new THREE.Vector3().crossVectors(up, lat).normalize();
    return { lat: lat.toArray(), fwd: fwd.toArray(), up: up.toArray() };
  };

  const model = {
    regions, visible: {}, hurt: {}, ellipse: {},
    // The fitted radii: the 90th percentile of the skin's distance from each capsule's axis, in the pose the fight starts in.
    calibrate() {
      f.obj.updateMatrixWorld(true);
      const ends = {}, rows = [];
      for (const name of Object.keys(boxes)) { const a = [0, 0, 0], b = [0, 0, 0]; axis(name, a, b); ends[name] = { a, b }; }
      const dists = {}, width = {}, depth = {};
      const frames = {};
      for (const name of ELLIPSE) frames[name] = frame(name, ends[name].a, ends[name].b);
      const q = [0, 0, 0];
      for (const [region, names] of Object.entries(FIT)) {
        if (!regions[region]) continue;
        const buf = new Float32Array(regions[region].all.length * 3);
        const n = world(region, 'all', buf);
        for (let i = 0; i < n; i++) {
          const px = buf[i * 3], py = buf[i * 3 + 1], pz = buf[i * 3 + 2];
          let best = Infinity, who = null;
          for (const name of names) {
            const { a, b } = ends[name];
            const d = pointSegment(px, py, pz, a[0], a[1], a[2], b[0], b[1], b[2]);
            if (d < best) { best = d; who = name; }
          }
          (dists[who] ??= []).push(best);
          if (ELLIPSE.has(who)) {
            closestOnSegment(px, py, pz, ends[who].a, ends[who].b, q);
            const v = [px - q[0], py - q[1], pz - q[2]], { lat, fwd } = frames[who];
            (width[who] ??= []).push(Math.abs(v[0] * lat[0] + v[1] * lat[1] + v[2] * lat[2]));
            (depth[who] ??= []).push(Math.abs(v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2]));
          }
        }
      }
      for (const [name, d] of Object.entries(dists)) {
        const hurtR = hurtboxRadius(f, boxes[name], false), p90 = percentile(d, 90);
        model.visible[name] = p90; model.hurt[name] = hurtR;
        if (width[name]) model.ellipse[name] = { rx: percentile(width[name], 90), rz: percentile(depth[name], 90) };
        rows.push({ box: name, hurt: hurtR, p50: percentile(d, 50), p90, max: Math.max(...d), n: d.length, ...(width[name] ? model.ellipse[name] : {}) });
      }
      return rows;
    },
    // This fighter's body capsules in the current pose, at the visible radii.
    capsules() {
      return BODY_BOXES.filter(n => model.visible[n] !== undefined).map(name => {
        const cap = { name, a: [0, 0, 0], b: [0, 0, 0], r: model.visible[name] };
        axis(name, cap.a, cap.b);
        const e = model.ellipse[name];
        if (e) Object.assign(cap, { rx: e.rx, rz: e.rz, ry: (e.rx + e.rz) / 2, frame: frame(name, cap.a, cap.b) });
        return cap;
      });
    },
    // Distance from p to the nearest skin vertex of the given regions (every vertex, cached per frame stamp). A point inside the body
    // is about that far under the surface, which is a tighter depth than the fitted ellipse gives near its edge.
    skinDistance(names, p, stamp) {
      let best = Infinity;
      for (const name of names) {
        const r = regions[name];
        if (!r) continue;
        if (r.stamp !== stamp) { r.full = new Float32Array(r.all.length * 3); world(name, 'all', r.full); r.stamp = stamp; }
        const f = r.full;
        for (let i = 0; i < f.length; i += 3) {
          const dx = f[i] - p[0], dy = f[i + 1] - p[1], dz = f[i + 2] - p[2], d = dx * dx + dy * dy + dz * dz;
          if (d < best) best = d;
        }
      }
      return Math.sqrt(best);
    },
    // World points of a region's sampled skin into `out`; returns how many.
    points: (region, out, which = 'pick') => (regions[region] ? world(region, which, out) : 0), // 'all': every vertex (out sized for it)
    has: region => !!regions[region],
  };
  return model;
}
