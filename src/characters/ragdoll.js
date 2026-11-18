// Knockout ragdoll: every joint becomes a point mass (Verlet integration), bones become distance
// constraints, extra braces keep the torso rigid, and the skeleton is posed from the points each frame.
import * as THREE from 'three';
import { setWorldQuaternion } from './ik.js';

const SIDES = ['Left', 'Right'];
const BONES = [ // [bone, child it points at] in parent-first order
  ['Spine', 'Spine1'], ['Spine1', 'Spine2'], ['Spine2', 'Neck'], ['Neck', 'Head'], ['Head', 'HeadTop_End'],
  ...SIDES.flatMap(s => [[`${s}Shoulder`, `${s}Arm`], [`${s}Arm`, `${s}ForeArm`], [`${s}ForeArm`, `${s}Hand`], [`${s}Hand`, `${s}HandMiddle2`]]),
  ...SIDES.flatMap(s => [[`${s}UpLeg`, `${s}Leg`], [`${s}Leg`, `${s}Foot`], [`${s}Foot`, `${s}ToeBase`]]),
];
const LINKS = [ // bones as distance constraints
  ['Hips', 'Spine'], ...BONES,
  ...SIDES.flatMap(s => [['Spine2', `${s}Shoulder`], ['Hips', `${s}UpLeg`]]),
];
const BRACES = [ // keep the torso, shoulders and hips one solid block
  ['Hips', 'Spine2'], ['Hips', 'Neck'], ['Spine', 'Neck'], ['Spine2', 'Head'],
  ['LeftArm', 'RightArm'], ['LeftUpLeg', 'RightUpLeg'], ['LeftArm', 'LeftUpLeg'], ['RightArm', 'RightUpLeg'],
  ['LeftArm', 'RightUpLeg'], ['RightArm', 'LeftUpLeg'], ['LeftArm', 'Hips'], ['RightArm', 'Hips'], ['Neck', 'LeftArm'], ['Neck', 'RightArm'],
  // the head, feet and hands keep their angle to the neck, shins and forearms (otherwise they spin freely)
  ['Neck', 'HeadTop_End'], ['Spine2', 'HeadTop_End'],
  ...SIDES.flatMap(s => [[`${s}Leg`, `${s}ToeBase`], [`${s}ForeArm`, `${s}HandMiddle2`]]),
  // soft limits so knees and elbows can't fold through themselves
  ...SIDES.flatMap(s => [[`${s}UpLeg`, `${s}Foot`, 0.55], [`${s}Arm`, `${s}Hand`, 0.35], [`${s}UpLeg`, `${s}ToeBase`, 0.6]]),
];
const RADIUS = { Head: 0.11, HeadTop_End: 0.06, Hips: 0.12, Spine1: 0.13, Spine2: 0.13, LeftHand: 0.06, RightHand: 0.06 };
const GRAVITY = -9.8, DAMPING = 0.992, FRICTION = 0.9, ITERATIONS = 10, SUBSTEPS = 3;

export class Ragdoll {
  // impulse: world velocity (m/s) for the head; it fades toward the feet so the body tips over. floorY: floor height.
  constructor(bones, impulse, fenceRadius, floorY, onImpact) {
    this.bones = bones; this.fence = fenceRadius; this.floor = floorY; this.onImpact = onImpact;
    this.p = {};
    const names = new Set(LINKS.flat().filter(n => typeof n === 'string' && bones[n]));
    const headY = bones.Head.getWorldPosition(new THREE.Vector3()).y - floorY || 1;
    for (const n of names) {
      const pos = bones[n].getWorldPosition(new THREE.Vector3());
      const v = impulse.clone().multiplyScalar(THREE.MathUtils.clamp((pos.y - floorY) / headY, 0, 1) ** 1.5);
      this.p[n] = { pos, prev: pos.clone().addScaledVector(v, -1 / 60), r: RADIUS[n] ?? 0.05, grounded: false };
    }
    const dist = (a, b) => this.p[a].pos.distanceTo(this.p[b].pos);
    this.links = [...LINKS, ...BRACES]
      .filter(([a, b]) => this.p[a] && this.p[b])
      .map(([a, b, slack]) => ({ a, b, len: dist(a, b), min: slack ? dist(a, b) * slack : null }));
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
    this.time = 0;
  }

  basis() { // hips orientation from up (spine) and across (thighs)
    const P = this.p, up = P.Spine.pos.clone().sub(P.Hips.pos).normalize();
    const across = P.LeftUpLeg.pos.clone().sub(P.RightUpLeg.pos);
    const fwd = new THREE.Vector3().crossVectors(across, up).normalize();
    const right = new THREE.Vector3().crossVectors(up, fwd);
    return new THREE.Matrix4().makeBasis(right, up, fwd);
  }

  step(dt) {
    this.time += dt;
    const h = dt / SUBSTEPS;
    for (let s = 0; s < SUBSTEPS; s++) {
      for (const q of Object.values(this.p)) {
        const vel = q.pos.clone().sub(q.prev).multiplyScalar(DAMPING);
        q.prev.copy(q.pos);
        q.pos.add(vel).y += GRAVITY * h * h;
      }
      for (let i = 0; i < ITERATIONS; i++) {
        for (const l of this.links) {
          const A = this.p[l.a].pos, B = this.p[l.b].pos, d = B.clone().sub(A), len = d.length() || 1e-6;
          if (l.min !== null && len >= l.min) continue; // soft limit only pushes apart
          const fix = d.multiplyScalar((len - (l.min ?? l.len)) / len / 2);
          A.add(fix); B.sub(fix);
        }
        this.collide();
      }
    }
    this.pose();
  }

  collide() {
    for (const [name, q] of Object.entries(this.p)) {
      const ground = this.floor + q.r;
      if (q.pos.y < ground) {
        const speed = (q.prev.y - q.pos.y) / (1 / 60 / SUBSTEPS);
        if (!q.grounded && speed > 1.2) this.onImpact?.(name, speed);
        q.pos.y = ground; q.grounded = true;
        q.prev.x = THREE.MathUtils.lerp(q.prev.x, q.pos.x, FRICTION); // floor friction
        q.prev.z = THREE.MathUtils.lerp(q.prev.z, q.pos.z, FRICTION);
        q.prev.y = Math.min(q.prev.y, q.pos.y);
      } else if (q.pos.y > ground + 0.03) q.grounded = false;
      const r = Math.hypot(q.pos.x, q.pos.z);
      if (r > this.fence) { q.pos.x *= this.fence / r; q.pos.z *= this.fence / r; }
    }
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

  get settled() { // everything resting on the floor and barely moving
    return this.time > 1 && Object.values(this.p).every(q => q.pos.distanceTo(q.prev) < 0.0015);
  }
}
