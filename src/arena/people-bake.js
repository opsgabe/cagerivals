// Loads the character models, poses their skeletons in code and bakes each
// pose to plain static geometry. Nothing skinned is left at runtime.
//
// A baked figure is in the frame of body-contract.js: the origin is on the
// floor under the person (the chair origin for a seated pose), +Y is up and
// +Z is the way they face. Seated figures are baked for CHAIR.ringside.

import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { fetchBuffer, loadImage } from '../characters/asset-cache.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { BODY } from './body-contract.js';
import { CHAIR } from './chairs.js';

const MODEL_PATH = 'assets/models/characters';
const TEXTURE_PATH = 'assets/textures/characters';

// The models name a texture file that is not in the repo. Every address the
// loader asks for, other than the model itself, is swapped for this empty
// image so that no request leaves the page.
const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const WEIGHT_NOTICE = 'THREE.FBXLoader: Vertex has more than 4 skinning weights';

const quietManager = new THREE.LoadingManager();
quietManager.setURLModifier((url) => (/\.fbx(\?.*)?$/i.test(url) ? url : BLANK_IMAGE));

const SEAT = CHAIR.ringside.seatHeight;
const SEAT_SINK = 0.012; // how far a sitter presses into the cushion
const BACK_PAD = -0.172; // just in front of the chair's back pad
const FLOOR_COVER = 0.011; // top of the event-floor covering under the chairs
const STAND_SOLE = 0.002;
// The models have a long body and short limbs for their height. The arms are
// stretched by these factors; the spine and shins are fitted per character so
// that the head and the feet land where the body contract puts them.
const UPPER_ARM_STRETCH = 1.25;
const FOREARM_STRETCH = 1.15;
const THIGH_RADIUS = 0.075;

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const SIDES = [['Left', 1], ['Right', -1]];

const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();
const vd = new THREE.Vector3();
const ve = new THREE.Vector3();
const vf = new THREE.Vector3();
const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const qc = new THREE.Quaternion();
const qd = new THREE.Quaternion();
const ma = new THREE.Matrix4();
const mb = new THREE.Matrix4();

// ---------------------------------------------------------------------------
// Loading

// Parses a model. The loader reports that it trims vertices to four bone
// weights, which is expected for these files, so that one notice is dropped.
function parseModel(buffer, base) {
  const loader = new FBXLoader(quietManager);
  const warn = console.warn;
  console.warn = (...args) => {
    if (typeof args[0] === 'string' && args[0].startsWith(WEIGHT_NOTICE)) return;
    warn.apply(console, args);
  };
  try {
    return loader.parse(buffer, base);
  } finally {
    console.warn = warn;
  }
}

const folderOf = (name) => (name.includes('Female') ? 'female' : 'male');

export async function loadCharacter(name, baseUrl = new URL('../../', import.meta.url).href) {
  const folder = folderOf(name);
  // Shared with the fight, which loads some of the same characters at the same time.
  const root = parseModel(await fetchBuffer(`${baseUrl}${MODEL_PATH}/${folder}/${name}.fbx`), `${baseUrl}${MODEL_PATH}/${folder}/`);
  let mesh = null;
  root.traverse((o) => {
    if (o.isSkinnedMesh && !mesh) mesh = o;
  });
  if (!mesh) throw new Error(`model ${name}: no skinned mesh`);
  const image = await loadImage(`${baseUrl}${TEXTURE_PATH}/${name}.png`);
  return prepare(name, root, mesh, image);
}

// ---------------------------------------------------------------------------
// Rig: world-space operations on the skeleton

const worldPos = (bone, out) => bone.getWorldPosition(out);
const worldQuat = (bone, out) => bone.getWorldQuaternion(out);

// Turns a bone by a rotation given in world space.
function rotateWorld(bone, q) {
  worldQuat(bone.parent, qc);
  qd.copy(qc).invert().multiply(q).multiply(qc);
  bone.quaternion.premultiply(qd);
}

function setWorldQuat(bone, q) {
  worldQuat(bone.parent, qc);
  bone.quaternion.copy(qc.invert().multiply(q));
}

const turnX = (bone, angle) => rotateWorld(bone, qa.setFromAxisAngle(X, angle));

// Swings a bone so that the line to its child points along `dir`.
function aim(bone, child, dir) {
  worldPos(bone, va);
  worldPos(child, vb).sub(va).normalize();
  rotateWorld(bone, qa.setFromUnitVectors(vb, vc.copy(dir).normalize()));
}

// Bones whose length is changed by scaling them along their own axis.
const STRETCHED = [
  'Spine', 'Spine1', 'Spine2', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm', 'LeftLeg', 'RightLeg',
];
const SPINE = ['Spine', 'Spine1', 'Spine2'];

// A child of a stretched bone keeps its own shape: the parent's stretch moves
// it along the bone but does not deform it.
function keepShape(child) {
  child.updateMatrix = function updateMatrix() {
    const k = this.parent.scale.y;
    const e = this.matrix.compose(ZERO, this.quaternion, this.scale).elements;
    e[1] /= k;
    e[5] /= k;
    e[9] /= k;
    e[12] = this.position.x;
    e[13] = this.position.y;
    e[14] = this.position.z;
    this.matrixWorldNeedsUpdate = true;
  };
}

function basisQuat(forward, palm, out) {
  va.copy(forward).normalize();
  vc.crossVectors(va, palm).normalize();
  vb.crossVectors(vc, va);
  return out.setFromRotationMatrix(ma.makeBasis(va, vb, vc));
}

// Some models store a bone, usually a finger, away from where the mesh was
// bound to it, which drags a long spike out of the hand. Any bone more than a
// few centimetres from its bound place is put back there, parents first.
// The bound places are in the mesh's own frame; the hips, which are always
// stored correctly, give the step from that frame to the skeleton's.
function restoreBindPose(root, mesh) {
  const { bones, boneInverses } = mesh.skeleton;
  const hips = bones.findIndex((bone) => /Hips$/.test(bone.name));
  if (hips < 0) return;
  const frame = new THREE.Matrix4().multiplyMatrices(bones[hips].matrixWorld, boneInverses[hips]);
  const bound = new Map(bones.map((bone, i) => [bone, boneInverses[i].clone().invert().premultiply(frame)]));
  root.traverse((bone) => {
    const target = bound.get(bone);
    if (!target) return;
    bone.updateWorldMatrix(true, false);
    if (va.setFromMatrixPosition(bone.matrixWorld).distanceTo(vb.setFromMatrixPosition(target)) < 0.03) return;
    ma.copy(bone.parent.matrixWorld).invert().multiply(target).decompose(bone.position, bone.quaternion, bone.scale);
    bone.scale.set(1, 1, 1);
  });
}

function prepare(name, root, mesh, image) {
  root.updateMatrixWorld(true);
  restoreBindPose(root, mesh);
  root.updateMatrixWorld(true);
  const bones = {};
  root.traverse((o) => {
    if (o.isBone) bones[o.name.replace(/^mixamorig:?/, '')] = o;
  });
  for (const key of ['Hips', 'Spine', 'Neck', 'Head', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftArm', 'LeftForeArm',
    'LeftHand', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightArm', 'RightForeArm', 'RightHand']) {
    if (!bones[key]) throw new Error(`model ${name}: no bone ${key}`);
  }
  const rest = Object.values(bones).map((bone) => ({ bone, p: bone.position.clone(), q: bone.quaternion.clone() }));
  const restQuat = {};
  for (const [key, bone] of Object.entries(bones)) restQuat[key] = worldQuat(bone, new THREE.Quaternion());

  // Welded copy of the mesh data, so a baked figure has shared vertices.
  const source = mergeVertices(mesh.geometry, 1e-4);
  const count = source.attributes.position.count;
  const skinIndex = source.attributes.skinIndex;
  const skinWeight = source.attributes.skinWeight;
  const skeletonBones = mesh.skeleton.bones;
  // Which part of the body each vertex mostly follows.
  const part = new Uint8Array(count);
  const PART = { core: 0, thigh: 1, shin: 2, foot: 3, arm: 4, head: 5 };
  const partOf = (boneName) => {
    const n = boneName.replace(/^mixamorig:?/, '');
    if (/UpLeg/.test(n)) return PART.thigh;
    if (/Leg/.test(n)) return PART.shin;
    if (/Foot|Toe/.test(n)) return PART.foot;
    if (/Shoulder|Arm|Hand/.test(n)) return PART.arm;
    if (/Neck|Head/.test(n)) return PART.head;
    return PART.core;
  };
  let top = 0;
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
    part[i] = partOf(skeletonBones[skinIndex.getComponent(i, best)].name);
    p.fromBufferAttribute(source.attributes.position, i).applyMatrix4(mesh.matrixWorld);
    top = Math.max(top, p.y);
  }

  // Hand axes, kept in each hand bone's own frame so they follow the pose.
  const hands = {};
  for (const [side] of SIDES) {
    const hand = bones[`${side}Hand`];
    const knuckle = bones[`${side}HandMiddle1`] ?? bones[`${side}HandIndex1`];
    const finger = new THREE.Vector3();
    if (knuckle) worldPos(knuckle, finger).sub(worldPos(hand, va));
    else worldPos(hand, finger).sub(worldPos(bones[`${side}ForeArm`], va));
    finger.normalize();
    // In the rest pose the palm faces down and in toward the body.
    const palm = new THREE.Vector3(finger.y, -finger.x, 0);
    if (palm.y > 0) palm.negate();
    palm.normalize();
    const inverse = restQuat[`${side}Hand`].clone().invert();
    hands[side] = {
      finger: finger.applyQuaternion(inverse),
      palm: palm.applyQuaternion(inverse),
      // Only bones the mesh is bound to: an unbound one may be stored far
      // from the hand, and turning it would swing its finger out of place.
      fingers: Object.keys(bones).filter((key) => new RegExp(`^${side}Hand(Index|Middle|Ring|Pinky)[123]$`).test(key))
        .sort().map((key) => bones[key]).filter((bone) => skeletonBones.includes(bone)),
    };
  }
  for (const key of STRETCHED) {
    for (const child of bones[key]?.children ?? []) if (child.isBone) keepShape(child);
  }

  const headBone = worldPos(bones.Head, new THREE.Vector3());
  const c = {
    name, root, mesh, image, bones, rest, restQuat, source, count, part, PART, hands,
    // Centre of the head, in the head bone's frame.
    headOffset: new THREE.Vector3(0, (top - headBone.y) * 0.5, 0.015).applyQuaternion(restQuat.Head.clone().invert()),
    triangles: source.index.count / 3,
    shinStretch: 1,
    spineStretch: 1,
    scale: 1,
    work: new Float32Array(count * 3),
  };
  calibrate(c);
  return c;
}

function reset(c) {
  for (const { bone, p, q } of c.rest) {
    bone.position.copy(p);
    bone.quaternion.copy(q);
    bone.scale.set(1, 1, 1);
  }
  for (const [side] of SIDES) {
    c.bones[`${side}Arm`].scale.y = UPPER_ARM_STRETCH;
    c.bones[`${side}ForeArm`].scale.y = FOREARM_STRETCH;
    c.bones[`${side}Leg`].scale.y = c.shinStretch;
  }
  for (const key of SPINE) if (c.bones[key]) c.bones[key].scale.y = c.spineStretch;
}

function headCentre(c, out) {
  worldQuat(c.bones.Head, qa);
  return out.copy(c.headOffset).applyQuaternion(qa).add(worldPos(c.bones.Head, va));
}

// Two-bone reach: bends the arm so the wrist lands on `wrist`, with the elbow
// pushed toward `pole`.
function reach(c, side, wrist, pole) {
  const upper = c.bones[`${side}Arm`];
  const fore = c.bones[`${side}ForeArm`];
  const hand = c.bones[`${side}Hand`];
  const s = worldPos(upper, new THREE.Vector3());
  const a = worldPos(fore, vd).distanceTo(s);
  const b = worldPos(hand, ve).distanceTo(vd);
  const dir = vd.copy(wrist).sub(s);
  const span = THREE.MathUtils.clamp(dir.length(), Math.abs(a - b) + 0.005, (a + b) * 0.995);
  dir.normalize();
  const along = (a * a - b * b + span * span) / (2 * span);
  const out = Math.sqrt(Math.max(a * a - along * along, 0));
  ve.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  const elbow = new THREE.Vector3().copy(s).addScaledVector(dir, along).addScaledVector(ve, out);
  const end = new THREE.Vector3().copy(s).addScaledVector(dir, span);
  aim(upper, fore, vf.copy(elbow).sub(s));
  aim(fore, hand, vf.copy(end).sub(elbow));
}

const armLength = (c, side) => worldPos(c.bones[`${side}Arm`], va).distanceTo(worldPos(c.bones[`${side}ForeArm`], vb))
  + vb.distanceTo(worldPos(c.bones[`${side}Hand`], vc));

// Points the fingers along `finger` with the palm facing `palm`. Part of the
// roll is taken by the forearm so the wrist does not twist sharply.
function orientHand(c, side, finger, palm) {
  const hand = c.bones[`${side}Hand`];
  const fore = c.bones[`${side}ForeArm`];
  const axes = c.hands[side];
  const target = basisQuat(finger, palm, new THREE.Quaternion());
  const delta = new THREE.Quaternion();
  const current = new THREE.Quaternion();
  const measure = () => {
    worldQuat(hand, qb);
    basisQuat(vd.copy(axes.finger).applyQuaternion(qb), ve.copy(axes.palm).applyQuaternion(qb), current);
    return delta.copy(target).multiply(current.invert());
  };
  measure();
  // Roll about the forearm's own axis.
  const axis = worldPos(hand, new THREE.Vector3()).sub(worldPos(fore, va)).normalize();
  const along = axis.x * delta.x + axis.y * delta.y + axis.z * delta.z;
  let roll = 2 * Math.atan2(along, delta.w);
  if (roll > Math.PI) roll -= Math.PI * 2;
  if (roll < -Math.PI) roll += Math.PI * 2;
  rotateWorld(fore, qa.setFromAxisAngle(axis, roll * 0.55));
  rotateWorld(hand, measure());
}

function curlFingers(c, side, angle) {
  const hand = c.bones[`${side}Hand`];
  const axes = c.hands[side];
  worldQuat(hand, qb);
  vd.copy(axes.finger).applyQuaternion(qb);
  ve.copy(axes.palm).applyQuaternion(qb);
  const axis = new THREE.Vector3().crossVectors(vd, ve);
  const turn = new THREE.Quaternion().setFromAxisAngle(axis.normalize(), angle);
  for (const bone of axes.fingers) rotateWorld(bone, turn);
}

// ---------------------------------------------------------------------------
// Body poses

// Leans the torso forward by `lean` radians in total and levels the head
// again, then turns and nods it.
function poseTorso(c, { lean = 0, pelvis = 0, yaw = 0, pitch = 0 }) {
  const b = c.bones;
  turnX(b.Hips, pelvis);
  const spine = [b.Spine, b.Spine1, b.Spine2].filter(Boolean);
  for (const bone of spine) turnX(bone, (lean - pelvis) / spine.length);
  qa.setFromAxisAngle(X, lean * 0.45 + pitch * 0.4);
  qb.setFromAxisAngle(Y, yaw * 0.4).multiply(qa).multiply(c.restQuat.Neck);
  setWorldQuat(b.Neck, qb);
  qb.setFromAxisAngle(Y, yaw).multiply(qa.setFromAxisAngle(X, pitch + lean * 0.12)).multiply(c.restQuat.Head);
  setWorldQuat(b.Head, qb);
}

// Thighs forward along the cushion, shins down, feet flat.
function poseSeatedLegs(c, { spread = 0.16, slope = 0.07, shin = 0.04, splay = 0.02, toeOut = 0.12, stagger = 0 }) {
  for (const [side, sign] of SIDES) {
    const b = c.bones;
    aim(b[`${side}UpLeg`], b[`${side}Leg`], vf.set(sign * spread, -Math.sin(slope), Math.cos(slope)));
    aim(b[`${side}Leg`], b[`${side}Foot`], vf.set(sign * splay, -1, shin + sign * stagger));
    qb.setFromAxisAngle(Y, sign * toeOut).multiply(c.restQuat[`${side}Foot`]);
    setWorldQuat(b[`${side}Foot`], qb);
  }
}

// ---------------------------------------------------------------------------
// Skinning to plain positions

const boneMatrices = [];

// Writes the posed position of every vertex into `out`, and optionally the
// posed normals, in the rig's world frame.
function skin(c, out, outNormal = null) {
  const { mesh, source, count } = c;
  c.root.updateMatrixWorld(true);
  const { bones, boneInverses } = mesh.skeleton;
  ma.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
  for (let i = 0; i < bones.length; i++) {
    const m = boneMatrices[i] ?? (boneMatrices[i] = new THREE.Matrix4());
    m.multiplyMatrices(bones[i].matrixWorld, boneInverses[i]).premultiply(ma).multiply(mesh.bindMatrix);
  }
  const position = source.attributes.position.array;
  const normal = source.attributes.normal.array;
  const index = source.attributes.skinIndex;
  const weight = source.attributes.skinWeight;
  const e = mb.elements;
  for (let i = 0; i < count; i++) {
    let total = 0;
    for (let k = 0; k < 16; k++) e[k] = 0;
    for (let k = 0; k < 4; k++) {
      const w = weight.getComponent(i, k);
      if (w === 0) continue;
      const b = boneMatrices[index.getComponent(i, k)].elements;
      for (let n = 0; n < 16; n++) e[n] += b[n] * w;
      total += w;
    }
    const inv = 1 / (total || 1);
    const x = position[i * 3];
    const y = position[i * 3 + 1];
    const z = position[i * 3 + 2];
    out[i * 3] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * inv;
    out[i * 3 + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * inv;
    out[i * 3 + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * inv;
    if (outNormal) {
      const nx = normal[i * 3];
      const ny = normal[i * 3 + 1];
      const nz = normal[i * 3 + 2];
      const ax = e[0] * nx + e[4] * ny + e[8] * nz;
      const ay = e[1] * nx + e[5] * ny + e[9] * nz;
      const az = e[2] * nx + e[6] * ny + e[10] * nz;
      const length = Math.hypot(ax, ay, az) || 1;
      outNormal[i * 3] = ax / length;
      outNormal[i * 3 + 1] = ay / length;
      outNormal[i * 3 + 2] = az / length;
    }
  }
}

// Lowest or rearmost point of some body parts, from skinned positions.
function extreme(c, positions, axis, parts, accept = null) {
  let low = Infinity;
  for (let i = 0; i < c.count; i++) {
    if (!parts.includes(c.part[i])) continue;
    if (accept && !accept(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])) continue;
    low = Math.min(low, positions[i * 3 + axis]);
  }
  return low;
}

const jointY = (c, name) => (worldPos(c.bones[`Left${name}`], va).y + worldPos(c.bones[`Right${name}`], vb).y) / 2;

// Where the seated body touches the cushion, in rig space.
function seatContact(c, positions) {
  const hipZ = worldPos(c.bones.LeftUpLeg, va).z;
  const { core, thigh } = c.PART;
  return extreme(c, positions, 1, [core, thigh], (x, y, z) => z < hipZ + 0.12);
}

// Fits the character to the body contract with three numbers: an overall
// scale that puts the standing head at its height, a spine length that puts
// the seated head at its height, and a shin length that lets the feet reach
// the floor from the seat. Each depends a little on the others, so the fit
// is repeated a few times.
function calibrate(c) {
  const spineLength = worldPos(c.bones.Neck, va).y - worldPos(c.bones.Spine, vb).y;
  for (let pass = 0; pass < 4; pass++) {
    reset(c);
    skin(c, c.work);
    const feet = extreme(c, c.work, 1, [c.PART.foot]);
    c.scale = THREE.MathUtils.clamp(BODY.standing.headHeight / (headCentre(c, vd).y - feet), 0.9, 1.12);
    const s = c.scale;

    poseTorso(c, { lean: 0.06 });
    poseSeatedLegs(c, {});
    skin(c, c.work);
    const contact = seatContact(c, c.work);
    const headAbove = headCentre(c, vd).y - contact;
    c.spineStretch = THREE.MathUtils.clamp(
      c.spineStretch + ((BODY.seated.headAboveSeat + SEAT_SINK) / s - headAbove) / spineLength, 0.8, 1.1,
    );
    const lift = SEAT - SEAT_SINK - s * contact;
    const knee = s * jointY(c, 'Leg') + lift;
    const ankle = s * jointY(c, 'Foot') + lift;
    const sole = s * extreme(c, c.work, 1, [c.PART.foot]) + lift;
    c.shinStretch = THREE.MathUtils.clamp(
      c.shinStretch * (knee - FLOOR_COVER - (ankle - sole)) / (knee - ankle), 0.85, 1.45,
    );
  }
}

// ---------------------------------------------------------------------------
// Arm poses. Each gets `f`, which converts a point given in the finished
// figure's frame (the body contract's) to the rig's frame.

const point = (x, y, z) => new THREE.Vector3(x, y, z);

// Hand resting on the thigh, as far toward the knee as the arm reaches.
function handOnThigh(c, side, sign, { toward = 0.7, inward = 0.25, droop = 0, curl = 0.25 }) {
  const hip = worldPos(c.bones[`${side}UpLeg`], new THREE.Vector3());
  const knee = worldPos(c.bones[`${side}Leg`], new THREE.Vector3());
  const shoulder = worldPos(c.bones[`${side}Arm`], new THREE.Vector3());
  const limit = armLength(c, side) * 0.97;
  const finger = point(0, 0, 0).subVectors(knee, hip).normalize();
  finger.x -= sign * inward;
  finger.y -= droop;
  finger.normalize();
  const wrist = new THREE.Vector3();
  for (let t = toward; t >= 0.1; t -= 0.05) {
    wrist.lerpVectors(hip, knee, t);
    wrist.y += THIGH_RADIUS + 0.03;
    wrist.addScaledVector(finger, -0.06);
    if (wrist.distanceTo(shoulder) <= limit) break;
  }
  reach(c, side, wrist, point(sign * 0.35, -0.25, -1));
  orientHand(c, side, finger, DOWN);
  curlFingers(c, side, curl);
}

const ARMS = {
  thighs(c) {
    for (const [side, sign] of SIDES) handOnThigh(c, side, sign, { toward: sign > 0 ? 0.7 : 0.6 });
  },
  // Leaning in with the hands hanging over the knees.
  knees(c) {
    const hang = { toward: 0.95, inward: 0.55, droop: 0.45, curl: 0.4 };
    for (const [side, sign] of SIDES) handOnThigh(c, side, sign, hang);
  },
  // Hands together in the lap.
  lap(c) {
    const hipY = jointY(c, 'UpLeg');
    const hipZ = worldPos(c.bones.LeftUpLeg, va).z;
    const midX = (worldPos(c.bones.LeftUpLeg, va).x + worldPos(c.bones.RightUpLeg, vb).x) / 2;
    for (const [side, sign] of SIDES) {
      const finger = point(-sign * 0.8, -0.1, 0.55).normalize();
      const wrist = point(midX + sign * 0.075, hipY + THIGH_RADIUS + (sign > 0 ? 0.035 : 0.02), hipZ + 0.17);
      reach(c, side, wrist, point(sign * 0.6, -0.3, -0.8));
      orientHand(c, side, finger, DOWN);
      curlFingers(c, side, 0.3);
    }
  },
  // One hand raised to the chin, the other on the thigh.
  chin(c, f, { hand = 'Right' } = {}) {
    for (const [side, sign] of SIDES) {
      if (side !== hand) {
        handOnThigh(c, side, sign, { toward: 0.45, inward: 0.5 });
        continue;
      }
      // A loose fist under the chin, elbow tucked in front of the chest.
      worldQuat(c.bones.Head, qb);
      const chin = headCentre(c, new THREE.Vector3()).add(vd.set(sign * 0.01, -0.12, 0.07).applyQuaternion(qb));
      const finger = point(-sign * 0.3, 0.9, 0.1).normalize();
      const wrist = chin.clone().add(vd.set(sign * 0.03, -0.105, 0.035));
      reach(c, side, wrist, point(sign * 0.2, -1, 0.1));
      orientHand(c, side, finger, point(-sign * 0.2, 0.1, -1));
      curlFingers(c, side, 1.25);
    }
  },
  // Arms folded across the chest, right forearm outermost.
  folded(c) {
    const chest = worldPos(c.bones.Spine2 ?? c.bones.Spine, new THREE.Vector3());
    const shoulderY = jointY(c, 'Arm');
    // The way the chest faces now that the torso leans.
    worldQuat(c.bones.Spine2 ?? c.bones.Spine, qb).multiply(qa.copy(c.restQuat.Spine2 ?? c.restQuat.Spine).invert());
    const forward = point(0, 0, 1).applyQuaternion(qb);
    for (const [side, sign] of SIDES) {
      const outer = side === 'Right';
      const wrist = chest.clone().addScaledVector(forward, outer ? 0.175 : 0.14);
      wrist.x -= sign * (outer ? 0.07 : 0.1);
      wrist.y = shoulderY - (outer ? 0.165 : 0.19);
      reach(c, side, wrist, point(sign * 0.9, -1, 0.35));
      orientHand(c, side, point(-sign, 0.12, -0.25).normalize(), point(0, -0.2, -1));
      curlFingers(c, side, 0.6);
    }
  },
  // Both hands flat on a desk top in front.
  desk(c, f) {
    const d = BODY.seated;
    for (const [side, sign] of SIDES) {
      const finger = point(-sign * 0.28, 0, 1).normalize();
      const palm = point(sign * d.deskHandHalfSpread, d.deskHandHeight + 0.022, d.deskHandForward);
      reach(c, side, f(palm.addScaledVector(finger, -0.07)), point(sign * 0.7, -0.6, -0.4));
      orientHand(c, side, finger, DOWN);
      curlFingers(c, side, 0.12);
    }
  },
  // Standing with the arms hanging.
  down(c) {
    for (const [side, sign] of SIDES) {
      const b = c.bones;
      aim(b[`${side}Arm`], b[`${side}ForeArm`], vf.set(sign * 0.13, -1, -0.03));
      aim(b[`${side}ForeArm`], b[`${side}Hand`], vf.set(sign * 0.05, -1, 0.14));
      curlFingers(c, side, 0.3);
    }
  },
  // Standing with the hands clasped in front of the belt.
  clasped(c) {
    const hipY = jointY(c, 'UpLeg');
    const hipZ = worldPos(c.bones.LeftUpLeg, va).z;
    const midX = (worldPos(c.bones.LeftUpLeg, va).x + worldPos(c.bones.RightUpLeg, vb).x) / 2;
    for (const [side, sign] of SIDES) {
      const outer = side === 'Right';
      const wrist = point(midX + sign * 0.05, hipY + 0.03, hipZ + (outer ? 0.165 : 0.135));
      reach(c, side, wrist, point(sign, -0.1, -0.5));
      orientHand(c, side, point(-sign * 0.8, -0.6, 0.05).normalize(), point(0, 0.1, -1));
      curlFingers(c, side, 0.3);
    }
  },
  // Standing with both hands on a camera's two handles.
  grips(c, f) {
    const g = BODY.standing;
    for (const [side, sign] of SIDES) {
      const finger = point(-sign * 0.85, -0.1, 0.45).normalize();
      const palm = point(sign * g.gripHalfSpread, g.gripHeight + 0.03, g.gripForward);
      reach(c, side, f(palm.addScaledVector(finger, -0.085)), point(sign * 0.8, -0.7, -0.2));
      orientHand(c, side, finger, point(0, -1, 0.15));
      curlFingers(c, side, 0.95);
    }
  },
};

// Every pose a figure can be baked in. `exact` poses put the head centre
// exactly where the body contract says, for headsets and eyepieces.
export const POSES = {
  thighs: { seated: true, lean: 0.04, arms: 'thighs' },
  lap: { seated: true, lean: 0.1, arms: 'lap' },
  knees: { seated: true, lean: 0.5, pelvis: 0.12, back: -0.15, arms: 'knees', legs: { shin: -0.06 } },
  chin: { seated: true, lean: 0.16, arms: 'chin' },
  folded: { seated: true, lean: 0.03, arms: 'folded', legs: { shin: 0.14, spread: 0.2 } },
  desk: { seated: true, lean: 0.13, exact: true, arms: 'desk' },
  down: { seated: false, arms: 'down' },
  clasped: { seated: false, arms: 'clasped' },
  grips: { seated: false, exact: true, lean: 0.03, arms: 'grips' },
};

// Bakes one character in one pose. `yaw` and `pitch` turn and nod the head.
// Returns a plain indexed geometry with position, normal and uv, whose uv are
// moved into `cell` = [u0, v0, uScale, vScale] of a shared texture atlas.
export function bakeFigure(c, poseName, { yaw = 0, pitch = 0, cell = [0, 0, 1, 1], armOptions } = {}) {
  const pose = POSES[poseName];
  reset(c);
  poseTorso(c, { lean: pose.lean ?? 0, pelvis: pose.pelvis ?? 0, yaw, pitch });
  if (pose.seated) poseSeatedLegs(c, pose.legs ?? {});
  skin(c, c.work);

  // Fit to the seat or the floor.
  const s = c.scale;
  const head = headCentre(c, new THREE.Vector3());
  const shift = new THREE.Vector3();
  const { core, thigh, foot } = c.PART;
  if (pose.seated) {
    shift.y = SEAT - SEAT_SINK - s * seatContact(c, c.work);
    const top = (SEAT + 0.42 - shift.y) / s;
    const back = extreme(c, c.work, 2, [core, thigh], (x, y) => y < top);
    shift.z = (pose.back ?? BACK_PAD) - s * back;
    if (pose.exact) {
      shift.y = SEAT + BODY.seated.headAboveSeat - s * head.y;
      shift.z = Math.max(shift.z, BODY.seated.headForward - s * head.z);
    }
    shift.x = -s * (pose.exact ? head.x : (worldPos(c.bones.LeftUpLeg, va).x + worldPos(c.bones.RightUpLeg, vb).x) / 2);
    // Refit the shins for this pose: the knees are not always at the same height.
    const knee = s * jointY(c, 'Leg') + shift.y;
    const ankle = s * jointY(c, 'Foot') + shift.y;
    const sole = s * extreme(c, c.work, 1, [foot]) + shift.y;
    const fitted = c.shinStretch * (knee - FLOOR_COVER - (ankle - sole)) / (knee - ankle);
    for (const [side] of SIDES) c.bones[`${side}Leg`].scale.y = THREE.MathUtils.clamp(fitted, 0.85, 1.5);
  } else {
    shift.set(-s * head.x, STAND_SOLE - s * extreme(c, c.work, 1, [foot]), -s * head.z);
    if (pose.exact) shift.y = BODY.standing.headHeight - s * head.y;
  }
  const toRig = (v) => v.sub(shift).multiplyScalar(1 / s);
  ARMS[pose.arms](c, toRig, armOptions);

  const position = new Float32Array(c.count * 3);
  const normal = new Float32Array(c.count * 3);
  skin(c, position, normal);
  for (let i = 0; i < c.count; i++) {
    position[i * 3] = position[i * 3] * s + shift.x;
    position[i * 3 + 1] = position[i * 3 + 1] * s + shift.y;
    position[i * 3 + 2] = position[i * 3 + 2] * s + shift.z;
  }
  const sourceUv = c.source.attributes.uv.array;
  const uv = new Float32Array(c.count * 2);
  for (let i = 0; i < c.count; i++) {
    uv[i * 2] = cell[0] + sourceUv[i * 2] * cell[2];
    uv[i * 2 + 1] = cell[1] + sourceUv[i * 2 + 1] * cell[3];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(c.source.index.clone());
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  // Facts about the finished figure, for checks and for placing props.
  const h = headCentre(c, new THREE.Vector3()).multiplyScalar(s).add(shift);
  geometry.userData = {
    head: h.toArray(), scale: s, shin: c.bones.LeftLeg.scale.y, spine: c.spineStretch, seated: pose.seated,
  };
  return geometry;
}

// ---------------------------------------------------------------------------
// Texture atlas: every character's skin in one texture, so all the people
// share one material.

const ATLAS_COLUMNS = 8;
const CELL = 512;

export function createAtlas(characters) {
  const rows = Math.max(1, Math.ceil(characters.length / ATLAS_COLUMNS));
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLUMNS * CELL;
  canvas.height = rows * CELL;
  const g = canvas.getContext('2d');
  g.fillStyle = '#1a1a1a';
  g.fillRect(0, 0, canvas.width, canvas.height);
  const cells = new Map();
  characters.forEach((c, i) => {
    const column = i % ATLAS_COLUMNS;
    const row = Math.floor(i / ATLAS_COLUMNS);
    g.drawImage(c.image, column * CELL, row * CELL, CELL, CELL);
    // The canvas is flipped when uploaded, so row 0 is the top of the texture.
    cells.set(c.name, [column / ATLAS_COLUMNS, (rows - 1 - row) / rows, 1 / ATLAS_COLUMNS, 1 / rows]);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, cells };
}
