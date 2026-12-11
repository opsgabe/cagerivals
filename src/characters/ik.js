// Inverse kinematics applied on top of the animation each frame: two-bone limb IK,
// head/neck look-at, and foot planting with procedural steps.
import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;
const IDENTITY = new THREE.Quaternion();
const _q = new THREE.Quaternion(), _wq = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _d = new THREE.Quaternion();
const _qu = new THREE.Quaternion(), _ql = new THREE.Quaternion(), _keep = new THREE.Quaternion();
const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
const ab = new THREE.Vector3(), cb = new THREE.Vector3(), axis = new THREE.Vector3();
const t1 = new THREE.Vector3(), t2 = new THREE.Vector3();

const _t = new THREE.Vector3(), _s = new THREE.Vector3();
// A world rotation or position read straight from matrixWorld, for a caller that has just brought it up to date. Reading this
// way gives exactly what getWorldQuaternion / getWorldPosition give, without their walk up every parent on each call.
export const worldQuat = (o, q) => (o.matrixWorld.decompose(_t, q, _s), q);
export const worldPos = (o, v) => v.setFromMatrixPosition(o.matrixWorld);

export function rotateWorld(bone, delta) {
  bone.updateWorldMatrix(true, false); // one walk brings the bone and its parent up to date
  rotateFresh(bone, delta);
}
// rotateWorld for a bone whose matrixWorld (and its parent's) is already up to date.
export function rotateFresh(bone, delta) {
  turnWorld(bone, delta);
  bone.updateMatrixWorld(true);
}
// rotateFresh without bringing the bones under `bone` up to date: for several turns in a row on one chain, after which the
// caller updates the top bone's subtree once (rotateWorld's own walk up keeps each turn exact in between).
function turnWorld(bone, delta) {
  worldQuat(bone, _wq); worldQuat(bone.parent, _pq);
  bone.quaternion.copy(_pq.invert().multiply(_q.copy(delta).multiply(_wq)));
}
export function rotateWorldDeferred(bone, delta) {
  bone.updateWorldMatrix(true, false);
  turnWorld(bone, delta);
}
// True when `chain` (top first) is a line of parents down to `end`, so one walk from `end` brings all of them up to date.
const inLine = (end, ...chain) => {
  let o = end;
  for (let i = chain.length - 1; i >= 0; i--) { while (o && o !== chain[i]) o = o.parent; if (!o) return false; }
  return true;
};

export function setWorldQuaternion(bone, q) {
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(q));
  bone.updateMatrixWorld(true);
}

// Bend upper→lower→end so `end` reaches `target`. Keeps the animation's bend plane;
// `poleHint` (world direction the joint should point) is only used when the limb is straight.
// `elbow` (optional, a world direction) turns the whole limb about the line from the shoulder to the end so the bend
// points that way: the animation's own bend plane carries no steady direction once the target swings far from where
// the animation had the end, and the limb then twists half a turn in a frame. `elbowWeight` (0..1) is how far it turns.
export function twoBoneIK(upper, lower, end, target, weight = 1, poleHint = null, elbow = null, elbowWeight = 1) {
  if (weight <= 0.001) return;
  _qu.copy(upper.quaternion); _ql.copy(lower.quaternion);
  // Bring the three bones up to date once (one walk, for a limb that is one line of parents); each turn below then
  // updates the bones under the turned one, so every read can come straight from matrixWorld.
  end.updateWorldMatrix(true, false);
  if (!inLine(end, upper, lower)) { upper.updateWorldMatrix(true, false); lower.updateWorldMatrix(true, false); }
  worldPos(upper, A); worldPos(lower, B); worldPos(end, C);
  const lab = A.distanceTo(B), lbc = B.distanceTo(C);
  const lat = clamp(A.distanceTo(target), Math.abs(lab - lbc) + 1e-4, (lab + lbc) * 0.999);
  ab.subVectors(A, B); cb.subVectors(C, B);
  const current = ab.angleTo(cb);
  const wanted = Math.acos(clamp((lab * lab + lbc * lbc - lat * lat) / (2 * lab * lbc), -1, 1));
  axis.crossVectors(ab, cb);
  if (axis.lengthSq() < 1e-10) {
    if (!poleHint) return;
    axis.crossVectors(poleHint, ab);
  }
  rotateFresh(lower, _d.setFromAxisAngle(axis.normalize(), wanted - current));
  worldPos(end, C);
  rotateFresh(upper, _d.setFromUnitVectors(t1.subVectors(C, A).normalize(), t2.subVectors(target, A).normalize()));
  if (elbow) {
    worldPos(lower, B); worldPos(end, C);
    t1.subVectors(C, A).normalize();
    ab.subVectors(B, A); ab.addScaledVector(t1, -ab.dot(t1));
    cb.copy(elbow); cb.addScaledVector(t1, -cb.dot(t1));
    if (ab.lengthSq() > 1e-8 && cb.lengthSq() > 1e-8) {
      axis.crossVectors(ab, cb);
      rotateFresh(upper, _d.setFromAxisAngle(t1, Math.atan2(axis.dot(t1), ab.dot(cb)) * elbowWeight));
    }
  }
  if (weight < 1) {
    upper.quaternion.copy(_keep.copy(_qu).slerp(upper.quaternion, weight));
    lower.quaternion.copy(_keep.copy(_ql).slerp(lower.quaternion, weight));
    upper.updateMatrixWorld(true);
  }
}

// Turn `bone` so its local forward axis points at `target`, limited to `maxAngle` radians.
export function lookAt(bone, target, localForward, maxAngle, weight) {
  if (weight <= 0.001) return;
  bone.updateWorldMatrix(true, false);
  worldQuat(bone, _wq);
  t1.copy(localForward).applyQuaternion(_wq);
  worldPos(bone, A);
  t2.subVectors(target, A).normalize();
  _d.setFromUnitVectors(t1, t2);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(_d.w)));
  const limit = angle > maxAngle ? maxAngle / angle : 1;
  rotateFresh(bone, _keep.copy(IDENTITY).slerp(_d, limit * weight));
}

const STEP_DIST = 0.2, STEP_TIME = 0.26, STEP_HEIGHT = 0.06, OVERSHOOT = 0.1;
const smooth = k => k * k * (3 - 2 * k);

// Keeps a foot planted where it landed and steps it when the body drifts too far,
// so feet don't slide while the fighter moves around the cage.
export class FootPlanter {
  constructor(upLeg, leg, foot, groundY) {
    Object.assign(this, { upLeg, leg, foot, groundY });
    this.lock = null; this.step = null; this.weight = 0;
    this.prev = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.hasPrev = false;
  }

  update(dt, enabled, other, poleHint) {
    const anim = this.foot.getWorldPosition(new THREE.Vector3());
    if (this.hasPrev && dt > 0) this.vel.subVectors(anim, this.prev).divideScalar(dt).setY(0);
    this.prev.copy(anim); this.hasPrev = true;
    this.weight = enabled ? Math.min(1, this.weight + dt * 6) : Math.max(0, this.weight - dt * 6);
    if (this.weight <= 0.001) { this.lock = null; this.step = null; return; }
    if (!this.lock) this.lock = anim.clone();

    let target;
    if (this.step) {
      this.step.t += dt / STEP_TIME;
      const k = Math.min(1, this.step.t);
      const dest = anim.clone().addScaledVector(this.vel, OVERSHOOT);
      target = this.step.from.clone().lerp(dest, smooth(k));
      target.y = Math.max(anim.y, this.groundY) + Math.sin(Math.PI * k) * STEP_HEIGHT;
      if (k >= 1) { this.lock = dest.setY(anim.y); this.step = null; }
    } else {
      if (Math.hypot(anim.x - this.lock.x, anim.z - this.lock.z) > STEP_DIST && !other.step) {
        this.step = { from: this.lock.clone(), t: 0 };
      }
      target = new THREE.Vector3(this.lock.x, anim.y, this.lock.z);
    }
    target.y = Math.max(target.y, this.groundY);

    const footRotation = this.foot.getWorldQuaternion(new THREE.Quaternion());
    twoBoneIK(this.upLeg, this.leg, this.foot, target, this.weight, poleHint);
    setWorldQuaternion(this.foot, footRotation);
  }
}
