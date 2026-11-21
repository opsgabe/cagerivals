// Knockout ragdoll: every joint is a point mass (Verlet integration) and the bones are distance constraints.
// The torso (pelvis, spine, collarbones) moves as one rigid block. The rest is held to human ranges: the head
// tips inside a cone on the neck, hips and shoulders swing inside their ranges, knees and elbows only bend the
// way they bend. Muscle tone holds the limbs in the pose they had when the ragdoll took over and fades from stiff
// to limp in under a second. Joints are damped, the canvas grips what lies on it (Coulomb friction), and once the
// whole body has come to rest it sleeps, so nothing twitches on the floor. The cage is the octagon of
// arena/cage-bounds.js (flats and padded posts), so no point of the body goes through the fence.
// The simulation runs in fixed steps of SUBSTEP seconds whatever the frame rate, so a fall does not depend on it.
import * as THREE from 'three';
import { setWorldQuaternion } from './ik.js';
import { fenceDistance, keepInCage } from '../arena/cage-bounds.js';

const V = () => new THREE.Vector3();
const _pt = { x: 0, z: 0 }, _mv = { x: 0, z: 0 };
const D2R = Math.PI / 180;
const clamp = THREE.MathUtils.clamp;
const SIDES = ['Left', 'Right'];
const BONES = [ // [bone, child it points at] in parent-first order, for posing the skeleton
  ['Spine', 'Spine1'], ['Spine1', 'Spine2'], ['Spine2', 'Neck'], ['Neck', 'Head'], ['Head', 'HeadTop_End'],
  ...SIDES.flatMap(s => [[`${s}Shoulder`, `${s}Arm`], [`${s}Arm`, `${s}ForeArm`], [`${s}ForeArm`, `${s}Hand`], [`${s}Hand`, `${s}HandMiddle2`]]),
  ...SIDES.flatMap(s => [[`${s}UpLeg`, `${s}Leg`], [`${s}Leg`, `${s}Foot`], [`${s}Foot`, `${s}ToeBase`]]),
];
// One rigid block: shape-matched every iteration.
const TORSO = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', ...SIDES.flatMap(s => [`${s}Shoulder`, `${s}Arm`, `${s}UpLeg`])];
// Free segments [joint, end]: the end is a simulated point hanging off the joint.
const SEGMENTS = [['Neck', 'HeadTop_End'], ['LeftArm', 'LeftForeArm'], ['LeftForeArm', 'LeftHand'], ['LeftUpLeg', 'LeftLeg'], ['LeftLeg', 'LeftFoot']];
// Points carried rigidly by a segment (skull base on the neck line, fingers on the forearm, toes on the shin).
const CARRIED = { Head: 'Neck', HandMiddle2: 'ForeArm', ToeBase: 'Leg' };
// Share of body mass per point (each limb point carries the segment above it).
const MASS = {
  Hips: 0.08, Spine: 0.06, Spine1: 0.06, Spine2: 0.08, Neck: 0.03, Shoulder: 0.015, Arm: 0.02, UpLeg: 0.04,
  HeadTop_End: 0.08, ForeArm: 0.028, Hand: 0.022, Leg: 0.1, Foot: 0.05,
};
// Collision radius of each point (how far the body's surface is from the joint).
const RADIUS = {
  Hips: 0.12, Spine: 0.12, Spine1: 0.13, Spine2: 0.13, Neck: 0.05, Head: 0.1, HeadTop_End: 0.09, Shoulder: 0.04, Arm: 0.06,
  ForeArm: 0.045, Hand: 0.05, HandMiddle2: 0.04, UpLeg: 0.09, Leg: 0.06, Foot: 0.05, ToeBase: 0.03,
};
// Clamp an angle into [lo, hi] going the short way round the circle (no flip where atan2 wraps).
const clampAngle = (a, lo, hi) => {
  if (a >= lo && a <= hi) return a;
  const off = x => Math.abs(Math.atan2(Math.sin(a - x), Math.cos(a - x)));
  return off(lo) < off(hi) ? lo : hi;
};
const baseName = n => n.replace(/^(Left|Right)/, '');
// Human ranges, degrees. Hip/shoulder/neck: [min, max] per axis in the torso's frame. Hinges: bend range and how
// far the bend plane may turn about the upper bone (the thigh and upper arm rotate in their sockets).
const LIMITS = {
  hip: { flex: [-30, 120], out: [-60, 45] },
  shoulder: { swing: [-45, 150] },
  neck: { flex: [-50, 60], side: [-40, 40], tilt: 0.15 }, // tilt: the head's neutral line leans this far forward of the spine's
  knee: { bend: 145, turn: 10 },
  elbow: { bend: 145, turn: 15 },
};
const TONE = { stiff: 0.03, fade: 0.2, limp: 0 }; // pull per substep toward the pose at the start, and its decay time (s)
const MAX_SPEED = 7; // m/s: nothing in a fall moves faster
// Damping numbers are per substep. JOINT_DAMP is how much of a limb's speed relative to its joint goes each substep: low,
// so the limbs swing loose and whip with the body instead of hanging stiff.
export const SUBSTEP = 1 / 180;
const GRAVITY = -9.8, AIR = 0.998, JOINT_DAMP = 0.02, SETTLE_DAMP = 0.985, ITERATIONS = 8, MAX_STEPS = 12;
const STOP_SPEED = 0.5; // share of a joint stop's position fix that does not become speed
const FRICTION = { mu: 0.6 }; // Coulomb friction of the canvas: sliding loses mu * g of speed per second, never past standing still
// Coming to rest: from `from` seconds whatever lies on or just above the canvas (within `near` m) loses speed
// faster and faster (up to `rate` per second, and `joints` more joint damping per substep everywhere, reached
// `ramp` seconds later), like a heavy body settling into it; falling is never slowed, and nothing higher up, so
// nothing is left propped up. It sleeps once the torso lies low (centre under `low` m, or slumped against the
// fence) and has been still (under `speed` m/s) with nothing still dropping (faster than `falling` m/s) for `hold`
// seconds, or at the latest once every point is slow after `latest` seconds (and whatever happens at `forced`).
// The sleep test looks at every point of the body, so a limb still swinging keeps it awake.
const SETTLE = { from: 0.6, ramp: 0.6, rate: 4, joints: 0.06, near: 0.12 };
const SLEEP = { speed: 0.2, falling: 0.5, hold: 0.15, after: 0.9, low: 0.28, latest: 1.9, slow: 0.45, forced: 4 };

// The torso's frame from its points: columns are its left, up and forward.
function torsoFrame(P, out = new THREE.Matrix4()) {
  const up = P.Neck.clone().sub(P.Hips).normalize();
  const left = P.LeftArm.clone().add(P.LeftUpLeg).sub(P.RightArm).sub(P.RightUpLeg);
  const fwd = V().crossVectors(left, up).normalize();
  left.crossVectors(up, fwd);
  return out.makeBasis(left, up, fwd);
}
const axes = m => { const x = V(), y = V(), z = V(); m.extractBasis(x, y, z); return { L: x, U: y, F: z }; };

export class Ragdoll {
  // bones: the rig. opts: { velocity(name, pos) → initial world velocity, fence: the fence panels' inradius, floor: height,
  // tumble: share of each point's start speed relative to the body's own that is kept (below 1 the body starts with less spin),
  // onImpact(part, speed) }.
  constructor(bones, { velocity, fence, floor, tumble = 1, onImpact } = {}) {
    this.bones = bones; this.fence = fence ?? Infinity; this.floor = floor ?? 0; this.onImpact = onImpact;
    this.p = {};
    for (const n of [...TORSO, ...Ragdoll.segments().flat(), 'Head', ...SIDES.flatMap(s => [`${s}HandMiddle2`, `${s}ToeBase`])]) {
      if (!bones[n] || this.p[n]) continue;
      const pos = bones[n].getWorldPosition(V());
      const b = baseName(n);
      this.p[n] = { pos, prev: pos.clone(), v0: velocity?.(n, pos) ?? V(), r: RADIUS[b] ?? 0.05, w: 1 / (MASS[b] ?? 0.02), grounded: false };
    }
    const vc = V(); let mass = 0;
    for (const q of Object.values(this.p)) { vc.addScaledVector(q.v0, 1 / q.w); mass += 1 / q.w; }
    vc.divideScalar(mass);
    for (const q of Object.values(this.p)) { q.v0.sub(vc).multiplyScalar(tumble).add(vc); q.prev.addScaledVector(q.v0, -SUBSTEP); }
    const P = this.positions();
    // Torso: rest shape in its own frame, around its centre of mass.
    this.frame0 = torsoFrame(P);
    const inv0 = this.frame0.clone().invert();
    this.torso = TORSO.filter(n => this.p[n]);
    const c0 = this.centre();
    this.torsoLocal = Object.fromEntries(this.torso.map(n => [n, this.p[n].pos.clone().sub(c0).applyMatrix4(inv0)]));
    this.torsoQ = new THREE.Quaternion().setFromRotationMatrix(this.frame0);
    this.torsoR = new THREE.Matrix4().makeRotationFromQuaternion(this.torsoQ);
    // Free segments and their lengths.
    this.segs = Ragdoll.segments().filter(([a, b]) => this.p[a] && this.p[b])
      .map(([a, b]) => ({ a, b, len: this.p[a].pos.distanceTo(this.p[b].pos) }));
    // Each segment's direction in the torso's frame at the start: what the muscle tone holds.
    this.restDir = Object.fromEntries(this.segs.map(s => [s.b, this.p[s.b].pos.clone().sub(this.p[s.a].pos).normalize().applyMatrix4(inv0)]));
    this.carried = [];
    for (const [c, seg] of Object.entries(CARRIED)) {
      for (const side of c === 'Head' ? [''] : SIDES) {
        const name = side + c, joint = side + seg, end = c === 'Head' ? 'HeadTop_End' : joint.replace(/ForeArm$/, 'Hand').replace(/Leg$/, 'Foot');
        if (!this.p[name] || !this.p[joint] || !this.p[end]) continue;
        const F = this.segFrame(joint, end); // carried points sit fixed in their segment's frame
        this.carried.push({ name, joint, end, local: this.p[name].pos.clone().sub(this.p[end].pos).applyMatrix4(F.invert()) });
        this.p[name].carried = this.p[end];
      }
    }
    // Remember each bone's world rotation and direction to its child at the start, for re-posing.
    this.rest = {};
    for (const [b, c] of [['Hips', 'Spine'], ...BONES]) {
      if (!this.p[b] || !this.p[c]) continue;
      this.rest[b] = {
        q: bones[b].getWorldQuaternion(new THREE.Quaternion()), parent: bones[b].parent.getWorldQuaternion(new THREE.Quaternion()),
        dir: this.p[c].pos.clone().sub(this.p[b].pos).normalize(),
      };
    }
    this.hipsBasis = this.basis();
    // Knees and elbows bend in the plane the clip had them bent in at the start (that is the plane the mesh's
    // joint really bends in, whatever the bone's twist); nearly straight ones fall back to the textbook plane.
    this.hinges = SIDES.flatMap(side => {
      const out = side === 'Left' ? V().set(1, 0, 0) : V().set(-1, 0, 0);
      return [[`${side}UpLeg`, `${side}Leg`, `${side}Foot`, V().set(0, -1, 0), V().set(0, 0, -1), LIMITS.knee],
        [`${side}Arm`, `${side}ForeArm`, `${side}Hand`, out, V().set(0, 0, 1), LIMITS.elbow]];
    }).filter(([a, b, c]) => this.p[a] && this.p[b] && this.p[c]).map(([a, b, c, up0, bend0, lim]) => {
      const up = this.p[b].pos.clone().sub(this.p[a].pos).normalize().applyMatrix4(inv0);
      const lower = this.p[c].pos.clone().sub(this.p[b].pos).normalize().applyMatrix4(inv0);
      let bend = lower.clone().addScaledVector(up, -lower.dot(up));
      if (bend.length() < 0.2) bend = bend0.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up0, up));
      return { a, b, c, up, bend: bend.normalize(), lim };
    });
    this.time = 0; this.owed = 0; this.still = 0; this.asleep = false;
  }

  positions() { return Object.fromEntries(Object.entries(this.p).map(([n, q]) => [n, q.pos])); }

  centre() {
    const c = V(); let m = 0;
    for (const n of this.torso) { const q = this.p[n]; c.addScaledVector(q.pos, 1 / q.w); m += 1 / q.w; }
    return c.divideScalar(m);
  }

  // A segment's frame: its parent's frame (the torso's for the neck, thighs and upper arms) swung the shortest
  // way onto it. Swinging from the parent keeps the swing inside the joint's range, so it never flips.
  segFrame(a, b, out = new THREE.Matrix4()) {
    const up = this.segs.find(s => s.b === a);
    const T = up ? this.segFrame(up.a, up.b) : this.torsoR;
    const d = this.p[b].pos.clone().sub(this.p[a].pos).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(this.restDir[b].clone().applyMatrix4(T), d);
    return out.copy(T).premultiply(new THREE.Matrix4().makeRotationFromQuaternion(q));
  }
  // Every free segment with its side filled in (the neck has no side).
  static segments() {
    return SEGMENTS.flatMap(([a, b]) => (a.startsWith('Left') ? SIDES.map(s => [a, b].map(n => n.replace(/^Left/, s))) : [[a, b]]));
  }

  basis() { // hips orientation from up (spine) and across (thighs)
    const P = this.p, up = P.Spine.pos.clone().sub(P.Hips.pos).normalize();
    const across = P.LeftUpLeg.pos.clone().sub(P.RightUpLeg.pos);
    const fwd = V().crossVectors(across, up).normalize();
    const right = V().crossVectors(up, fwd);
    return new THREE.Matrix4().makeBasis(right, up, fwd);
  }

  get tone() { return TONE.limp + (TONE.stiff - TONE.limp) * Math.exp(-this.time / TONE.fade); }

  // Advance by a frame: whole SUBSTEPs of simulation, the remainder carried to the next frame, so the fall does not depend
  // on the frame rate (a slow frame just runs more steps, up to MAX_STEPS).
  step(dt) {
    if (this.asleep) return;
    this.owed = Math.min(this.owed + dt, MAX_STEPS * SUBSTEP);
    let ran = false;
    while (this.owed >= SUBSTEP - 1e-9 && !this.asleep) { this.substep(SUBSTEP); this.owed -= SUBSTEP; ran = true; }
    if (ran) this.pose();
  }

  substep(h) {
    this.time += h;
    const toneDirs = this.toneTargets();
    const ramp = clamp((this.time - SETTLE.from) / SETTLE.ramp, 0, 1), settle = Math.exp(-h * SETTLE.rate * ramp);
    const c1 = this.centre(), R1 = this.torsoR.clone();
    for (const q of Object.values(this.p)) {
      if (q.carried) continue; // placed by its segment (carry)
      const vel = q.pos.clone().sub(q.prev).multiplyScalar(AIR * (q.grounded ? SETTLE_DAMP : 1)); // resting on the canvas bleeds speed
      if (q.pos.y < this.floor + q.r + SETTLE.near) { vel.x *= settle; vel.z *= settle; if (vel.y > 0) vel.y *= settle; }
      q.prev.copy(q.pos);
      q.pos.add(vel).y += GRAVITY * h * h;
    }
    this.damp(JOINT_DAMP + SETTLE.joints * ramp);
    this.pullToward(toneDirs, this.tone);
    for (let i = 0; i < ITERATIONS; i++) {
      this.solveSegments();
      this.limits();
      this.rigidTorso();
      this.carry();
      this.collide(h);
    }
    this.rigidVelocity(c1, R1, h);
    this.grip(h);
    this.collide(h); // the shape matching above can leave a point a hair past the floor or the fence: put it back
    let fast = 0, falling = 0;
    for (const q of Object.values(this.p)) {
      if (q.carried) continue;
      const v = q.pos.distanceTo(q.prev) / h;
      if (v > MAX_SPEED) q.prev.lerp(q.pos, 1 - MAX_SPEED / v); // a solver kick, not a real speed
      fast = Math.max(fast, Math.min(v, MAX_SPEED));
      if (!q.grounded) falling = Math.max(falling, (q.prev.y - q.pos.y) / h);
    }
    const c = this.centre();
    const down = c.y - this.floor < SLEEP.low || fenceDistance(c.x, c.z, this.fence) < 0.6; // lying, or slumped on the fence
    this.still = fast < SLEEP.speed && falling < SLEEP.falling && down ? this.still + h : 0;
    if ((this.time > SLEEP.after && this.still > SLEEP.hold) || (this.time > SLEEP.latest && fast < SLEEP.slow) || this.time > SLEEP.forced) this.asleep = true;
  }

  // Where the muscles pull each segment: the way it pointed from the torso when the ragdoll took over.
  toneTargets() {
    return Object.fromEntries(this.segs.map(s => [s.b, this.restDir[s.b].clone().applyMatrix4(this.torsoR)]));
  }

  pullToward(dirs, k) {
    for (const s of this.segs) {
      const A = this.p[s.a], B = this.p[s.b];
      const want = A.pos.clone().addScaledVector(dirs[s.b], s.len).sub(B.pos).multiplyScalar(k);
      const wa = A.w, wb = B.w; // muscles pull both ways
      B.pos.addScaledVector(want, wb / (wa + wb));
      A.pos.addScaledVector(want, -wa / (wa + wb));
    }
  }

  // Joint damping: bleed off part of each segment's speed relative to the joint it hangs from.
  damp(k) {
    for (const s of this.segs) {
      const A = this.p[s.a], B = this.p[s.b];
      const rel = B.pos.clone().sub(B.prev).sub(A.pos.clone().sub(A.prev)).multiplyScalar(k);
      const wa = A.w, wb = B.w;
      B.prev.addScaledVector(rel, wb / (wa + wb));
      A.prev.addScaledVector(rel, -wa / (wa + wb));
    }
  }

  solveSegments() {
    for (const s of this.segs) {
      const A = this.p[s.a], B = this.p[s.b], d = B.pos.clone().sub(A.pos), len = d.length() || 1e-6;
      const fix = d.multiplyScalar((len - s.len) / len / (A.w + B.w));
      A.pos.addScaledVector(fix, A.w); B.pos.addScaledVector(fix, -B.w);
    }
  }

  // Turn segment a→b toward `dir`, moving both ends by their weights. An end resting on the canvas is held by
  // it, so the joint moves instead (a knee bends rather than the planted foot skating).
  setDir(a, b, dir, len, k = 0.6) {
    const A = this.p[a], B = this.p[b];
    const fix = A.pos.clone().addScaledVector(dir, len).sub(B.pos).multiplyScalar(k);
    const wa = A.w, wb = (B.carried ?? B).grounded || B.grounded ? B.w * 0.1 : B.w;
    const fb = wb / (wa + wb), fa = -wa / (wa + wb);
    B.pos.addScaledVector(fix, fb); A.pos.addScaledVector(fix, fa);
    // A joint stop moves the limb without giving it speed (a position fix put into the Verlet speed would kick the limb
    // and the whole body with it).
    B.prev.addScaledVector(fix, fb * STOP_SPEED); A.prev.addScaledVector(fix, fa * STOP_SPEED);
  }

  limits() {
    const { L, U, F } = axes(this.torsoR);
    const P = this.p, seg = n => this.segs.find(s => s.b === n);
    // Neck: the head tips forward/back and to the side within range of its neutral line along the spine.
    const neck = seg('HeadTop_End');
    if (neck) {
      const d0 = U.clone().addScaledVector(F, LIMITS.neck.tilt).normalize();
      const f0 = F.clone().addScaledVector(d0, -F.dot(d0)).normalize(), l0 = V().crossVectors(d0, f0);
      const d = P.HeadTop_End.pos.clone().sub(P.Neck.pos).normalize();
      const flex = Math.atan2(d.dot(f0), d.dot(d0)), side = Math.asin(clamp(d.dot(l0), -1, 1));
      const fc = clamp(flex, LIMITS.neck.flex[0] * D2R, LIMITS.neck.flex[1] * D2R), sc = clamp(side, LIMITS.neck.side[0] * D2R, LIMITS.neck.side[1] * D2R);
      if (fc !== flex || sc !== side) {
        const nd = d0.clone().multiplyScalar(Math.cos(fc)).addScaledVector(f0, Math.sin(fc)).multiplyScalar(Math.cos(sc)).addScaledVector(l0, Math.sin(sc));
        this.setDir('Neck', 'HeadTop_End', nd.normalize(), neck.len);
      }
    }
    for (const side of SIDES) {
      const out = side === 'Left' ? L : L.clone().negate();
      // Hip: thigh forward up to the chest, only a little behind, out to the side more than across.
      const thigh = seg(`${side}Leg`);
      if (thigh) {
        const d = P[`${side}Leg`].pos.clone().sub(P[`${side}UpLeg`].pos).normalize();
        const flex = Math.atan2(d.dot(F), -d.dot(U)), abd = Math.asin(clamp(d.dot(out), -1, 1));
        const fc = clampAngle(flex, LIMITS.hip.flex[0] * D2R, LIMITS.hip.flex[1] * D2R), ac = clamp(abd, LIMITS.hip.out[0] * D2R, LIMITS.hip.out[1] * D2R);
        if (fc !== flex || ac !== abd) {
          const nd = U.clone().multiplyScalar(-Math.cos(fc)).addScaledVector(F, Math.sin(fc)).multiplyScalar(Math.cos(ac)).addScaledVector(out, Math.sin(ac));
          this.setDir(`${side}UpLeg`, `${side}Leg`, nd.normalize(), thigh.len);
        }
      }
      // Shoulder: the upper arm can't swing far behind the back or through the chest.
      const upper = seg(`${side}ForeArm`);
      if (upper) {
        const d = P[`${side}ForeArm`].pos.clone().sub(P[`${side}Arm`].pos).normalize();
        const y = d.dot(U), hz = Math.sqrt(Math.max(0, 1 - y * y));
        // Pointing along the body (up or down) the swing angle means nothing, so the limit fades out there.
        const az = Math.atan2(d.dot(F), d.dot(out)), azc = clampAngle(az, LIMITS.shoulder.swing[0] * D2R, LIMITS.shoulder.swing[1] * D2R);
        if (azc !== az && hz > 0.2) {
          const nd = U.clone().multiplyScalar(y).addScaledVector(out, hz * Math.cos(azc)).addScaledVector(F, hz * Math.sin(azc));
          this.setDir(`${side}Arm`, `${side}ForeArm`, nd.normalize(), upper.len, 0.6 * THREE.MathUtils.smoothstep(hz, 0.2, 0.6));
        }
      }
    }
    // Knees and elbows: hinges that only bend the way they bend.
    for (const h of this.hinges) this.hinge(h);
  }

  // a→b is the upper bone, b→c the lower. up/bend: the upper bone's direction and the way the joint bends, in
  // the torso's frame at the start; the bend swings with the upper bone the shortest way, as the bones are posed.
  // That swing has no answer when the bone points straight back the other way, so near there the joint is left free.
  hinge({ a, b, c, up: up0, bend: bend0, lim }) {
    const P = this.p, restUp = up0.clone().applyMatrix4(this.torsoR), restBend = bend0.clone().applyMatrix4(this.torsoR);
    const up = P[b].pos.clone().sub(P[a].pos).normalize();
    if (up.dot(restUp) < -0.9) return;
    const bend = restBend.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(restUp, up));
    bend.addScaledVector(up, -bend.dot(up)).normalize();
    const axis = V().crossVectors(up, bend);
    const lower = P[c].pos.clone().sub(P[b].pos), len = lower.length() || 1e-6;
    lower.divideScalar(len);
    const beta = Math.acos(clamp(lower.dot(up), -1, 1)); // how far it bends
    const phi = Math.atan2(lower.dot(axis), lower.dot(bend)); // which way, around the upper bone
    const maxB = lim.bend * D2R, maxP = lim.turn * D2R;
    if (beta <= maxB && (Math.abs(phi) <= maxP || beta < 0.05)) return;
    // Bent off the plane is turned back onto its edge, and the further off (bent the wrong way) the straighter it
    // ends up; this changes smoothly with the angle, so the joint never snaps from one fix to another.
    const np = clamp(phi, -maxP, maxP), nb = Math.min(beta, maxB) * Math.max(0, Math.cos(Math.abs(phi) - Math.abs(np)));
    const nd = up.clone().multiplyScalar(Math.cos(nb)).addScaledVector(bend, Math.sin(nb) * Math.cos(np)).addScaledVector(axis, Math.sin(nb) * Math.sin(np));
    this.setDir(b, c, nd.normalize(), len, 0.5);
  }

  // The torso moves as one body: end the substep rigid, with every torso point moving as the whole block moved
  // since c1/R1 (the solver's per-point pushes would otherwise leave it shaking).
  rigidVelocity(c1, R1, h) {
    this.rigidTorso();
    const c = this.centre();
    for (const n of this.torso) this.p[n].prev.copy(this.torsoLocal[n]).applyMatrix4(R1).add(c1);
    this.torsoMove = { x: c.x - c1.x, z: c.z - c1.z };
  }

  // Coulomb friction of the canvas on what lies on it: each point on the floor, and the torso as one body (by the share
  // of its mass that touches), loses mu * g of its sliding speed per second, and stops once that is all it had.
  grip(h) {
    const drop = FRICTION.mu * -GRAVITY * h;
    let share = 0, total = 0;
    for (const n of this.torso) { const q = this.p[n]; total += 1 / q.w; if (q.pos.y <= this.floor + q.r + 0.005) share += 1 / q.w; }
    const { x, z } = this.torsoMove, v = Math.hypot(x, z) / h;
    if (share > 0 && v > 0) {
      const keep = Math.max(0, v - drop * (share / total)) / v;
      for (const n of this.torso) { const q = this.p[n]; q.prev.x = q.pos.x - (q.pos.x - q.prev.x) * keep; q.prev.z = q.pos.z - (q.pos.z - q.prev.z) * keep; }
    }
    const done = new Set(this.torso.map(n => this.p[n]));
    for (const q of Object.values(this.p)) {
      const body = q.carried ?? q;
      if (!q.grounded || done.has(body)) continue;
      done.add(body);
      const vx = body.pos.x - body.prev.x, vz = body.pos.z - body.prev.z, s = Math.hypot(vx, vz) / h;
      const keep = s > drop ? 1 - drop / s : 0;
      body.prev.x = body.pos.x - vx * keep; body.prev.z = body.pos.z - vz * keep;
    }
  }

  // Shape matching: put the torso points back in their rest shape around their centre of mass, turned by the
  // rotation that best fits where they are now (found iteratively from last step's, so it is cheap and stable).
  rigidTorso() {
    const c = this.centre(), A = [V(), V(), V()];
    for (const n of this.torso) {
      const q = this.p[n], d = q.pos.clone().sub(c), l = this.torsoLocal[n], m = 1 / q.w;
      A[0].addScaledVector(d, l.x * m); A[1].addScaledVector(d, l.y * m); A[2].addScaledVector(d, l.z * m);
    }
    const r = [V(), V(), V()], turn = new THREE.Quaternion();
    for (let i = 0; i < 4; i++) {
      this.torsoR.makeRotationFromQuaternion(this.torsoQ).extractBasis(r[0], r[1], r[2]);
      const w = V(); let den = 0;
      for (let j = 0; j < 3; j++) { w.add(V().crossVectors(r[j], A[j])); den += r[j].dot(A[j]); }
      w.divideScalar(Math.abs(den) + 1e-9);
      const angle = w.length();
      if (angle < 1e-7) break;
      this.torsoQ.premultiply(turn.setFromAxisAngle(w.divideScalar(angle), angle)).normalize();
    }
    this.torsoR.makeRotationFromQuaternion(this.torsoQ);
    for (const n of this.torso) this.p[n].pos.copy(this.torsoLocal[n]).applyMatrix4(this.torsoR).add(c);
  }

  carry() {
    for (const k of this.carried) {
      const F = this.segFrame(k.joint, k.end);
      this.p[k.name].pos.copy(k.local).applyMatrix4(F).add(this.p[k.end].pos);
    }
  }

  // Floor and fence. A carried point (toes, fingers, skull) pushes the point that carries it instead. The fence is the
  // octagon's flats and padded posts (cage-bounds.js), not a circle: a point keeps its own radius off them, loses the
  // speed it had into the fence and keeps what slides along it.
  collide(h) {
    for (const [name, q] of Object.entries(this.p)) {
      const body = q.carried ?? q;
      const ground = this.floor + q.r, depth = ground - q.pos.y;
      if (depth > 0) {
        const speed = (body.prev.y - body.pos.y) / h;
        if (!q.grounded && speed > 1.2) this.onImpact?.(name, speed);
        q.grounded = true;
        body.pos.y += depth; q.pos.y = ground;
        body.prev.y = Math.min(body.prev.y, body.pos.y); // no bounce
      } else if (depth < -0.03) q.grounded = false;
      _pt.x = q.pos.x; _pt.z = q.pos.z;
      keepInCage(_pt, this.fence, q.r, _mv);
      this.push(q, body, _mv.x, _mv.z);
    }
  }

  // Move point q (and the point carrying it) by (mx, mz), losing the speed it had along the push (no bounce).
  push(q, body, mx, mz) {
    const m = Math.hypot(mx, mz);
    if (!(m > 0)) return;
    const nx = mx / m, nz = mz / m;
    const into = (body.pos.x - body.prev.x) * nx + (body.pos.z - body.prev.z) * nz; // before the push: < 0 is moving against it
    body.pos.x += mx; body.pos.z += mz;
    if (q !== body) { q.pos.x += mx; q.pos.z += mz; }
    body.prev.x += mx + (into < 0 ? nx * into : 0); body.prev.z += mz + (into < 0 ? nz * into : 0);
  }

  pose() {
    const B = this.bones, P = this.p;
    const hipsDelta = new THREE.Quaternion().setFromRotationMatrix(this.basis().multiply(this.hipsBasis.clone().invert()));
    setWorldQuaternion(B.Hips, hipsDelta.multiply(this.rest.Hips.q.clone()));
    B.Hips.position.copy(B.Hips.parent.worldToLocal(P.Hips.pos.clone()));
    B.Hips.updateMatrixWorld(true);
    // Each bone first follows its parent's turn (so twist carries down the limb instead of piling up),
    // then swings the shortest way onto its simulated direction.
    for (const [b, c] of BONES) {
      const rest = this.rest[b];
      if (!rest) continue;
      const follow = B[b].parent.getWorldQuaternion(new THREE.Quaternion()).multiply(rest.parent.clone().invert());
      const now = P[c].pos.clone().sub(P[b].pos).normalize();
      const swing = new THREE.Quaternion().setFromUnitVectors(rest.dir.clone().applyQuaternion(follow), now);
      setWorldQuaternion(B[b], swing.multiply(follow).multiply(rest.q));
    }
  }

  get settled() { return this.asleep; }
}
