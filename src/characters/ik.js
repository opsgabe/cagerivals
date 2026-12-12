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
// A planted or stepping foot is kept within REACH of the leg's length from the hip, so the knee never locks straight: a target
// past the leg's reach straightened it, and a straight leg has no bend plane, so the next frame swung it round (68 to 127
// degrees in a frame, tools/strike-harness/leg-probe.mjs). A locked foot the body has moved past that steps instead of being
// dragged. LEAD caps how fast the step leads the body (m/s, about a fighter's top footwork speed): the lead is the animated
// foot's speed, and a jump in the animation read as tens of metres a second threw the foot a metre. SWING caps how fast a
// stepping foot moves (m/s; an ordinary step peaks under 2): the step heads for where the body is going, and when a clip
// switch turned that round, the foot jumped with it (32 cm in a frame after a heavy hit, leg-probe).
const REACH = 0.95, LEAD = 3, SWING = 4;
const smooth = k => k * k * (3 - 2 * k);
const _hip = new THREE.Vector3(), _knee = new THREE.Vector3(), _ball = new THREE.Vector3(), _toeNow = new THREE.Vector3(), _toeWant = new THREE.Vector3();
const _pitch = new THREE.Quaternion();
// Pulls `v` level toward `hip` until it is within `far` of it, keeping its height (straight under the hip if even that is too far).
function inReach(v, hip, far) {
  const dy = v.y - hip.y, flat = Math.sqrt(Math.max(0, far * far - dy * dy));
  const dx = v.x - hip.x, dz = v.z - hip.z, d = Math.hypot(dx, dz);
  if (d > flat) { const s = d > 1e-6 ? flat / d : 0; v.x = hip.x + dx * s; v.z = hip.z + dz * s; }
  return v;
}

// Keeps a foot planted where it landed and steps it when the body drifts too far,
// so feet don't slide while the fighter moves around the cage.
// hold: a kick's standing foot. It turns on its ball, as a kicker's does: the heel swings round and the toes stay put (turned about
// the ankle, the toes swept 1.8 cm a frame through the pivot; turned on the ball in stance too, the idle sway carried the ankle 3.7 cm
// off the clip's and stretched the leg into a step). It never steps (a hop at the moment of impact, 7.8 cm off the canvas): the clip's drift is ignored,
// and a body that outreaches it raises its heel, the ball kept on the canvas, as a kicker comes up on their toes (held flat, it
// skidded 2 to 3 cm a frame as a head kick came down: the hip 2.3 cm past the leg's reach).
export class FootPlanter {
  constructor(upLeg, leg, foot, groundY) {
    Object.assign(this, { upLeg, leg, foot, groundY });
    this.toe = foot.children.find(c => /ToeBase/.test(c.name)) ?? null;
    this.lock = null; this.step = null; this.weight = 0; this.ballOff = null; this.solved = new THREE.Vector3(); this.pole = null;
    this.prev = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.hasPrev = false;
  }

  update(dt, enabled, other, poleHint, hold = false) {
    const anim = this.foot.getWorldPosition(new THREE.Vector3());
    const ball = this.toe ? this.toe.getWorldPosition(_ball).sub(anim).setY(0) : null; // the ball of the foot from the ankle, as the clip turns it
    if (this.hasPrev && dt > 0) this.vel.subVectors(anim, this.prev).divideScalar(dt).setY(0).clampLength(0, LEAD);
    this.prev.copy(anim); this.hasPrev = true;
    this.weight = enabled ? Math.min(1, this.weight + dt * 6) : Math.max(0, this.weight - dt * 6);
    if (this.weight <= 0.001) { this.lock = null; this.step = null; return; }
    if (!this.lock) this.lock = anim.clone();
    else if (hold && !this.step && ball && this.ballOff) this.lock.add(this.ballOff).sub(ball); // turn on the ball: it stays where it was
    if (ball) (this.ballOff ??= new THREE.Vector3()).copy(ball);
    this.upLeg.getWorldPosition(_hip);
    this.length ??= _hip.distanceTo(this.leg.getWorldPosition(_knee)) + _knee.distanceTo(anim);
    const far = Math.max(this.length * REACH, _hip.distanceTo(anim)); // never straighter than the clip has the leg itself

    let target;
    if (this.step) {
      this.step.t += dt / STEP_TIME;
      const k = Math.min(1, this.step.t);
      const dest = inReach(anim.clone().addScaledVector(this.vel, OVERSHOOT), _hip, far);
      const want = this.step.from.clone().lerp(dest, smooth(k)).sub(this.step.at).setY(0);
      target = this.step.at.add(want.clampLength(0, SWING * dt)).clone();
      target.y = Math.max(anim.y, this.groundY) + Math.sin(Math.PI * k) * STEP_HEIGHT;
      if (k >= 1) { this.lock = target.clone().setY(anim.y); this.step = null; }
    } else {
      target = new THREE.Vector3(this.lock.x, Math.max(anim.y, this.groundY), this.lock.z);
      // Measured at the height the leg is solved to, or a lock that tested in reach was still pulled across the floor below.
      // 1 mm of slack: a step lands clamped to exactly `far`, and rounding alone then read it as stretched and stepped it again.
      const drift = Math.hypot(anim.x - this.lock.x, anim.z - this.lock.z) > STEP_DIST, stretched = _hip.distanceTo(target) > far + 0.001;
      // A stretched foot steps even while the other is in the air, as a fighter knocked past their stance does: held until the
      // other landed, it was dragged across the floor (up to 7 cm in footwork, 34 cm under a body shot; slide-probe in the harness).
      if (!hold && (stretched || (drift && !other.step))) {
        this.step = { from: this.lock.clone(), at: this.lock.clone(), t: 0 };
      }
    }
    target.y = Math.max(target.y, this.groundY);
    let lift = 0;
    if (hold && !this.step) {
      const flat = Math.hypot(target.x - _hip.x, target.z - _hip.z), y = flat < far ? _hip.y - Math.sqrt(far * far - flat * flat) : target.y;
      if (y > target.y) { lift = y - target.y; target.y = y; }
    }
    inReach(target, _hip, far);

    const footRotation = this.foot.getWorldQuaternion(new THREE.Quaternion());
    twoBoneIK(this.upLeg, this.leg, this.foot, target, this.weight, poleHint);
    setWorldQuaternion(this.foot, footRotation);
    this.solved.copy(target); this.pole = poleHint;
    if (lift && this.toe) { // the heel up, the ball where it was: pitch the foot down about the ankle by the lift
      this.foot.getWorldPosition(_knee);
      this.toe.getWorldPosition(_toeNow).sub(_knee);
      _toeWant.copy(_toeNow).setY(_toeNow.y - lift);
      _pitch.setFromUnitVectors(_toeNow.normalize(), _toeWant.normalize());
      setWorldQuaternion(this.foot, footRotation.premultiply(_pitch));
    }
  }

  // The body was moved after this frame's update (the fight's spacing barrier): the foot goes back to where it was solved to,
  // turned as it was. Returns whether it moved the leg. Call with the fighter's world matrices up to date.
  replant() {
    if (!this.lock || this.weight <= 0.001) return false;
    const rotation = this.foot.getWorldQuaternion(new THREE.Quaternion());
    twoBoneIK(this.upLeg, this.leg, this.foot, this.solved, this.weight, this.pole);
    setWorldQuaternion(this.foot, rotation);
    return true;
  }
}
