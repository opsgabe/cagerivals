// Hitboxes that follow the animated skeleton every frame:
// hurtboxes = capsules between two bones covering the body; strikers = spheres on fists, feet and knees.
// A strike lands where its sphere's path this frame first touches a capsule.
import * as THREE from 'three';

// a → b: the capsule's axis between two bones. r: radius in metres at middleweight bulk.
export const HURTBOXES = [
  // The head runs up the head bone's own frame from the base of the skull (the model's HeadTop_End bone sits 15 cm to
  // one side of it, which tilted the capsule off the face). 0.084 is bone units: the visible head is about 0.2 m tall.
  { name: 'head',      a: 'Head',         b: 'Head',        bAt: [0, 0.084, 0], r: 0.105, zone: 'head' },
  { name: 'neck',      a: 'Neck',         b: 'Head',        r: 0.06,  zone: 'head' },
  // The torso is wider than deep: a slim centre capsule plus one across the shoulders.
  { name: 'chest',     a: 'Spine2',       b: 'Neck',        r: 0.11,  zone: 'body' },
  { name: 'shoulders', a: 'LeftArm',      b: 'RightArm',    r: 0.075, zone: 'body' },
  { name: 'abdomen',   a: 'Hips',         b: 'Spine2',      r: 0.12,  zone: 'body' },
  { name: 'upperArmL', a: 'LeftArm',      b: 'LeftForeArm', r: 0.055, zone: 'arm' },
  { name: 'upperArmR', a: 'RightArm',     b: 'RightForeArm', r: 0.055, zone: 'arm' },
  { name: 'forearmL',  a: 'LeftForeArm',  b: 'LeftHand',    r: 0.05,  zone: 'arm' },
  { name: 'forearmR',  a: 'RightForeArm', b: 'RightHand',   r: 0.05,  zone: 'arm' },
  // The glove sits past the wrist, over the fingers: a 4 oz glove, the fist plus a thin knuckle pad.
  { name: 'gloveL',    a: 'LeftHand',     b: 'LeftHandMiddle2',  r: 0.06, zone: 'arm' },
  { name: 'gloveR',    a: 'RightHand',    b: 'RightHandMiddle2', r: 0.06, zone: 'arm' },
  { name: 'thighL',    a: 'LeftUpLeg',    b: 'LeftLeg',     r: 0.085, zone: 'leg' },
  { name: 'thighR',    a: 'RightUpLeg',   b: 'RightLeg',    r: 0.085, zone: 'leg' },
  { name: 'shinL',     a: 'LeftLeg',      b: 'LeftFoot',    r: 0.06,  zone: 'leg' },
  { name: 'shinR',     a: 'RightLeg',     b: 'RightFoot',   r: 0.06,  zone: 'leg' },
];

// Striker spheres. `glove`: use the glove mesh centre; `toward`: blend toward a second bone.
export const STRIKERS = {
  // The sphere sits on the knuckles (fight.js buildGloves), so its front reaches as far as it did when it was
  // bigger and further back: punches land at the same range with a fist-sized sphere.
  LeftHand:  { r: 0.055, glove: 'Left' },
  RightHand: { r: 0.055, glove: 'Right' },
  LeftFoot:  { r: 0.07, bone: 'LeftFoot', toward: 'LeftToeBase', at: 0.5 },
  RightFoot: { r: 0.07, bone: 'RightFoot', toward: 'RightToeBase', at: 0.5 },
  LeftForeArm:  { r: 0.06, bone: 'LeftForeArm' },  // elbow
  RightForeArm: { r: 0.06, bone: 'RightForeArm' }, // elbow
  LeftLeg:   { r: 0.08, bone: 'LeftLeg' },   // knee
  RightLeg:  { r: 0.08, bone: 'RightLeg' },  // knee
};

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

export function strikerPosition(f, limb, out = new THREE.Vector3()) {
  const s = STRIKERS[limb];
  if (s.glove) return f.gloves[s.glove].getWorldPosition(out);
  f.bones[s.bone].getWorldPosition(out);
  if (s.toward && f.bones[s.toward]) out.lerp(f.bones[s.toward].getWorldPosition(_a), s.at);
  return out;
}

// The limb behind each striker sphere: a forearm behind a fist, a shin behind a foot, the thigh behind a knee. It is swept
// along with the sphere, so a strike at close range that passes the target with the sphere still lands where the limb
// is already inside it. Points sit between two bones (`toward`, `at` along the way); r is the limb's thickness.
export const TRAILS = {
  LeftHand:  { r: 0.05, points: [{ bone: 'LeftHand' }, { bone: 'LeftForeArm', toward: 'LeftHand', at: 0.5 }] },
  RightHand: { r: 0.05, points: [{ bone: 'RightHand' }, { bone: 'RightForeArm', toward: 'RightHand', at: 0.5 }] },
  LeftFoot:  { r: 0.06, points: [{ bone: 'LeftFoot' }, { bone: 'LeftLeg', toward: 'LeftFoot', at: 0.5 }] },
  RightFoot: { r: 0.06, points: [{ bone: 'RightFoot' }, { bone: 'RightLeg', toward: 'RightFoot', at: 0.5 }] },
  LeftForeArm:  { r: 0.05, points: [{ bone: 'LeftForeArm', toward: 'LeftHand', at: 0.4 }] },
  RightForeArm: { r: 0.05, points: [{ bone: 'RightForeArm', toward: 'RightHand', at: 0.4 }] },
  LeftLeg:   { r: 0.08, points: [{ bone: 'LeftUpLeg', toward: 'LeftLeg', at: 0.6 }] },
  RightLeg:  { r: 0.08, points: [{ bone: 'RightUpLeg', toward: 'RightLeg', at: 0.6 }] },
};
export function trailPoints(f, limb, out = []) {
  const points = TRAILS[limb].points;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    out[i] ??= new THREE.Vector3();
    f.bones[p.bone].getWorldPosition(out[i]);
    if (p.toward) out[i].lerp(f.bones[p.toward].getWorldPosition(_a), p.at);
  }
  out.length = points.length;
  return out;
}

// The two ends of a hurtbox's axis in the world. `bAt` puts the far end at a point in the far bone's own frame instead
// of on the bone itself (the head capsule runs up the head, not to the model's end bone).
export function hurtboxEnds(f, box, a, b) {
  f.bones[box.a].getWorldPosition(a);
  const far = f.bones[box.b];
  far.getWorldPosition(b);
  if (box.bAt) b.set(box.bAt[0], box.bAt[1], box.bAt[2]).applyMatrix4(far.matrixWorld);
}

// Radii grow a little with muscle so heavier fighters are bigger targets.
export function hurtboxRadius(f, box, blocking) {
  const guard = box.zone === 'arm' && blocking ? 1.35 : 1; // a tight guard covers more
  const muscle = box.zone === 'head' ? 1 : 0.85 + 0.5 * f.bulk; // muscle doesn't make the head bigger
  return box.r * muscle * guard;
}

// Closest points between segments p1-q1 and p2-q2 (Ericson, Real-Time Collision Detection 5.1.9).
const d1 = new THREE.Vector3(), d2 = new THREE.Vector3(), rr = new THREE.Vector3();
export function closestSegments(p1, q1, p2, q2, c1, c2) {
  d1.subVectors(q1, p1); d2.subVectors(q2, p2); rr.subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(rr);
  let s, t;
  if (a <= 1e-9 && e <= 1e-9) { s = t = 0; }
  else if (a <= 1e-9) { s = 0; t = THREE.MathUtils.clamp(f / e, 0, 1); }
  else {
    const c = d1.dot(rr);
    if (e <= 1e-9) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); }
    else {
      const b = d1.dot(d2), denom = a * e - b * b;
      s = denom > 1e-9 ? THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((b - c) / a, 0, 1); }
    }
  }
  c1.copy(p1).addScaledVector(d1, s); c2.copy(p2).addScaledVector(d2, t);
  return { s, dist: c1.distanceTo(c2) };
}

// Sweep the striker sphere from `from` to `to` against every hurtbox of `def`.
// Returns the first box touched along the path, with the world contact point, or null.
// aimZone: where the strike was thrown at. A punch that only grazes something else a hair earlier on its
// way there (a shoulder under a head punch) is scored on its target; a real obstacle (a raised guard) still wins.
// trail: { r, from, to }, the limb behind the sphere (TRAILS) as the points it passed this frame. When the sphere
// touched nothing, or only something other than the aimed zone or a guard, the limb touching the aimed zone or a
// guard counts: at close range the sphere can pass the target while the forearm or shin is already inside it.
// onlyZone: look at that zone's boxes only (the guard, for a punch still on its way in).
export function sweepStrike(from, to, radius, def, aimZone = null, trail = null, onlyZone = null) {
  const hits = [], limbHits = [];
  const c1 = new THREE.Vector3(), c2 = new THREE.Vector3();
  for (const box of HURTBOXES) {
    if (onlyZone && box.zone !== onlyZone) continue;
    // Arms only stop strikes when the guard is up; relaxed hands between exchanges get punched past.
    if (box.zone === 'arm' && !def.blocking) continue;
    hurtboxEnds(def, box, _a, _b);
    const r = hurtboxRadius(def, box, def.blocking);
    const { s, dist } = closestSegments(from, to, _a, _b, c1, c2);
    if (dist <= radius + r) hits.push(contactOf(box, s, dist, r, from, c1, c2));
    if (trail && (box.zone === aimZone || box.zone === 'arm')) {
      for (let i = 0; i < trail.from.length; i++) {
        const t = closestSegments(trail.from[i], trail.to[i], _a, _b, c1, c2);
        if (t.dist <= trail.r + r) limbHits.push(contactOf(box, t.s, t.dist, r, trail.from[i], c1, c2));
      }
    }
  }
  // Earliest along the swing; on a tie, the one hit most squarely. The zone it is in decides what was hit, and
  // within that zone the deepest box counts: a fist that comes up past the neck on its way into the face hit the face.
  const earliest = list => {
    list.sort((a, b) => (Math.abs(a.s - b.s) > 1e-3 ? a.s - b.s : a.depth - b.depth));
    return list.reduce((best, h) => (h.zone === list[0].zone && h.depth < best.depth ? h : best), list[0]);
  };
  let first = null;
  if (hits.length) {
    first = earliest(hits);
    if (aimZone && first.zone !== aimZone && first.zone !== 'arm') {
      // Against an open body, whatever the fist brushed on the way does not take it off its target: a fist that climbs past the
      // chest or shoulder into the face (a short fighter's jab at a tall one's head) is scored on the face wherever along the
      // path it was touched. Against a guard only a hair earlier counts, so a punch onto a raised guard still lands on it.
      const aimed = hits.filter(h => h.zone === aimZone);
      if (aimed.length && (!def.blocking || aimed.some(h => h.s - hits[0].s < GRAZE))) first = aimed.reduce((best, h) => (h.depth < best.depth ? h : best), aimed[0]);
    }
  }
  if (limbHits.length && (!first || (first.zone !== aimZone && first.zone !== 'arm'))) return earliest(limbHits);
  return first;
}
// Contact sits on the capsule surface facing the strike; if the path crosses the axis, face where it came from.
function contactOf(box, s, dist, r, from, c1, c2) {
  const out = c1.clone().sub(c2);
  if (out.lengthSq() < 1e-8) out.subVectors(from, c2);
  return { box, zone: box.zone, s, depth: dist - r, point: c2.clone().addScaledVector(out.normalize(), r) };
}
const GRAZE = 0.25; // share of this frame's swing path: how much later than the first thing touched the aimed zone may be and still win over a guard

// ---------- Debug view (H): wireframe capsules and striker spheres that track the bones ----------
const ZONE_COLORS = { head: 0xff4040, body: 0xffa020, arm: 0x40a0ff, leg: 0x40ff80 };
const UP = new THREE.Vector3(0, 1, 0);

export function createDebug(f, scene) {
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const capsules = HURTBOXES.map(box => {
    // Bones are rigid, so each capsule's length is fixed; build it once at the real size.
    hurtboxEnds(f, box, _a, _b);
    const len = _a.distanceTo(_b);
    const r = hurtboxRadius(f, box, false);
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10),
      new THREE.MeshBasicMaterial({ color: ZONE_COLORS[box.zone], wireframe: true, transparent: true, opacity: 0.55, depthTest: false }));
    group.add(mesh); return { box, mesh, r };
  });
  const strikers = Object.entries(STRIKERS).map(([limb, s]) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(s.r, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, depthTest: false }));
    group.add(mesh); return { limb, mesh };
  });
  return { group, capsules, strikers };
}

export function updateDebug(f, active) {
  const dbg = f.debug;
  if (!dbg.group.visible) return;
  for (const { box, mesh, r } of dbg.capsules) {
    hurtboxEnds(f, box, _a, _b);
    mesh.position.copy(_a).lerp(_b, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, _b.sub(_a).normalize());
    const grow = hurtboxRadius(f, box, f.blocking) / r; // guard widens the arm boxes
    mesh.scale.set(grow, 1, grow);
  }
  for (const { limb, mesh } of dbg.strikers) {
    strikerPosition(f, limb, mesh.position);
    mesh.material.color.set(limb === active ? 0xffff00 : 0xffffff);
  }
}
