// The referee's body: the fighters' own character kit (Quaternius Universal
// Base Characters, CC0) dressed in a black short-sleeved shirt, dark trousers
// and black boots, moved like the fighters by a hidden Mixamo rig that the
// visible body copies every frame (bindRetarget / retarget in src/characters/).
//
// The rig plays a relaxed standing idle. Everything else is laid over that
// every frame as bone overrides:
// - Walking: each foot stays planted on the floor while he moves over it and
//   swings in an arc to its next spot when its turn in the stride comes, in
//   whatever direction he is going (leg IK does the rest), so the feet never
//   slide. Stride length and rhythm follow his speed, the hips bob and the
//   arms swing against the legs. The game's walk clips are all fighters'
//   guard-up walks, which is why the steps are made here.
// - Standing: a slow weight shift from foot to foot and breathing in the chest.
// - Signals (REFEREE_POSES in referee-poses.js): the torso leans, the knees
//   bend (feet held where they are), the head stays level and the arms point
//   where the pose says, blending from one pose to the next.
//
//   const body = await loadRefereeBody({ height, shadows })   // throws on failure
//   group.add(body.object)       a group placed and turned to face +Z ahead
//   body.setPose('observe', 0.18)
//   body.update(dt, { vx, vz })  after placing the group: his velocity on the floor, m/s
//   body.triangles, body.drawCalls
//   body.dispose()
//
// Every override starts from a snapshot of the clip's pose taken this frame,
// never from last frame's result: the animation mixer skips writing a track
// whose value did not change, so a bone the clip holds still would otherwise
// keep (and pile up) every earlier override.

import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { HAIR_COLORS, bindRetarget, loadBody, retarget } from '../characters/base-character.js';
import { twoBoneIK } from '../characters/ik.js';
import { REFEREE_POSES } from './referee-poses.js';

const ASSETS = new URL('../../assets/', import.meta.url).href;
const DRIVER = 'male/Character_Male_34'; // the fighters' animation rig
// The settled end of this clip is a relaxed standing idle; it is cut out and
// played back and forth.
const IDLE = { path: 'stance/Fight_Idle_To_Standing_Idle', from: 0.9 };
const LOOK = {
  body: 'Male', skinTone: 'Tan', hair: 'Parted', hairColor: HAIR_COLORS.Black,
  outfit: 'Peasant (full)', shorts: '#1b1c20',
};
// sRGB colours of his clothes, and how much of the cloth's own shading is kept.
const CLOTH = {
  shirt: { color: '#15161a', roughness: 0.6, contrast: 0.55 },
  trousers: { color: '#23252a', roughness: 0.78, contrast: 0.5 },
  shoes: { color: '#0d0d0f', roughness: 0.45, contrast: 0.4 },
};
const SLEEVE_END = 0.55; // the sleeve ends this far down the upper arm (0 shoulder, 1 elbow)
// Steps. A stride (two steps) is `step(speed)` metres long; a foot spends
// `swing` of it in the air, lifted `lift` at most, and lands `ahead` (seconds
// of travel, at most `reach` metres) in front of the spot under its hip.
// Standing, a foot further than `settle` from that spot steps back under him.
// The legs are nearly straight in the idle, so a foot reaches little further
// than `reach` from under the hip; the hips dip `bob` (per metre of stride)
// when both feet are down, as in a real walk, which is what lets them reach.
const GAIT = {
  step: (v) => THREE.MathUtils.clamp(0.3 + 0.42 * v, 0.3, 0.95),
  swing: 0.4, lift: 0.07, reach: 0.27, settle: 0.09, settleTime: 0.32,
  moving: 0.12, // m/s; slower than this he is standing
  drop: 0.012, // the hips this much lower at a full walk
  bob: 0.034,
};
const SIDES = [['Left', 1], ['Right', -1]];
const X = new THREE.Vector3(1, 0, 0);

const smooth = (t) => t * t * (3 - 2 * t);

let loader = null;
function getLoader() {
  if (loader) return loader;
  // The FBX files embed texture paths from the artist's machine: the kit's own
  // maps are replaced in code, the rest are in the characters' texture folder.
  const manager = new THREE.LoadingManager();
  const blank = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  manager.setURLModifier((url) => {
    if (!/\.(png|jpe?g|tga)$/i.test(url)) return url;
    const file = decodeURIComponent(url).split(/[\\/]/).pop();
    return file.startsWith('T_') ? blank : `${ASSETS}textures/characters/${file}`;
  });
  loader = new FBXLoader(manager);
  return loader;
}

const loadImage = (url) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error(`${url} did not load`));
  image.src = url;
});

// The outfit's texture without its colour: grey, its shading kept but softened,
// averaging mid grey, so a material colour sets the cloth's colour.
function greyCloth(image, contrast) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const p = data.data;
  let sum = 0;
  for (let i = 0; i < p.length; i += 4) sum += 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2];
  const mean = sum / (p.length / 4) || 1;
  for (let i = 0; i < p.length; i += 4) {
    const l = (0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]) / mean;
    const v = Math.max(0, Math.min(255, 128 * (1 + (l - 1) * contrast)));
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  g.putImageData(data, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// The material colour that turns the mid-grey cloth into `hex`.
function clothColor(hex) {
  const grey = new THREE.Color().setRGB(0.5, 0.5, 0.5, THREE.SRGBColorSpace).r;
  const c = new THREE.Color(hex);
  return c.multiplyScalar(1 / grey);
}

// Which part of the body a mesh covers: by the outfit part's name when it
// has one, otherwise by the bones it mostly follows.
function partOf(mesh) {
  if (/_Feet/i.test(mesh.name)) return 'feet';
  if (/_Legs/i.test(mesh.name)) return 'legs';
  if (/_Body/i.test(mesh.name)) return 'body';
  const bones = mesh.skeleton.bones.map((b) => b.name.replace(/^.*:/, ''));
  const index = mesh.geometry.attributes.skinIndex;
  const weight = mesh.geometry.attributes.skinWeight;
  const tally = { head: 0, feet: 0, legs: 0, body: 0 };
  for (let i = 0; i < index.count; i++) {
    for (let k = 0; k < 4; k++) {
      const w = weight.getComponent(i, k);
      if (!w) continue;
      const name = bones[index.getComponent(i, k)] ?? '';
      const part = /head|neck/i.test(name) ? 'head' : /foot|ball/i.test(name) ? 'feet'
        : /thigh|calf/i.test(name) ? 'legs' : 'body';
      tally[part] += w;
    }
  }
  return Object.entries(tally).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

// The geometry's triangles as a list of vertex indices (FBX geometry has no index).
const cornersOf = (geometry) => (geometry.index
  ? geometry.index.array
  : Array.from({ length: geometry.attributes.position.count }, (_, i) => i));

// Keeps only the triangles `keep(a, b, c)` says yes to.
function keepTriangles(geometry, keep) {
  const source = cornersOf(geometry);
  const kept = [];
  for (let t = 0; t < source.length; t += 3) {
    if (keep(source[t], source[t + 1], source[t + 2])) kept.push(source[t], source[t + 1], source[t + 2]);
  }
  geometry.setIndex(kept);
  geometry.clearGroups();
}

// Short sleeves: drops the shirt's triangles below SLEEVE_END of the upper arm
// (anything on the forearms and hands, and the lower part of the upper arms).
function shortenSleeves(mesh) {
  const geometry = mesh.geometry;
  const { bones, boneInverses } = mesh.skeleton;
  const names = bones.map((b) => b.name.replace(/^.*:/, ''));
  const bind = boneInverses.map((m) => new THREE.Vector3().setFromMatrixPosition(m.clone().invert()));
  const at = (name) => bind[names.indexOf(name)];
  const position = geometry.attributes.position;
  const skinIndex = geometry.attributes.skinIndex;
  const skinWeight = geometry.attributes.skinWeight;
  const v = new THREE.Vector3();
  const bare = new Uint8Array(position.count);
  for (let i = 0; i < position.count; i++) {
    let lower = 0;
    let upper = 0;
    let side = null;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      const n = names[skinIndex.getComponent(i, k)] ?? '';
      if (/^(lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(n)) lower += w;
      else if (/^upperarm_[lr]$/.test(n)) {
        upper += w;
        side = n.slice(-1);
      }
    }
    if (lower > 0.3) { bare[i] = 1; continue; }
    if (upper > 0.5 && side) {
      const shoulder = at(`upperarm_${side}`);
      const elbow = at(`lowerarm_${side}`);
      if (!shoulder || !elbow) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
      const along = elbow.clone().sub(shoulder);
      const t = v.sub(shoulder).dot(along) / along.lengthSq();
      if (t > SLEEVE_END) bare[i] = 1;
    }
  }
  keepTriangles(geometry, (a, b, c) => bare[a] + bare[b] + bare[c] < 2);
}

// The bare body under the clothes is never seen, and where a bent joint
// pushes it through the cloth it shows as patches of skin: its triangles
// under the shirt (torso, shoulders, the sleeved part of the upper arms),
// the trousers and the shoes are dropped. Skin that follows the neck or head
// by more than a little stays, so the collar line never opens.
function hideCovered(mesh) {
  const geometry = mesh.geometry;
  const { bones, boneInverses } = mesh.skeleton;
  const names = bones.map((b) => b.name.replace(/^.*:/, ''));
  const bind = boneInverses.map((m) => new THREE.Vector3().setFromMatrixPosition(m.clone().invert()));
  const at = (name) => bind[names.indexOf(name)];
  const position = geometry.attributes.position;
  const skinIndex = geometry.attributes.skinIndex;
  const skinWeight = geometry.attributes.skinWeight;
  const v = new THREE.Vector3();
  const covered = new Uint8Array(position.count);
  for (let i = 0; i < position.count; i++) {
    let hidden = 0;
    let neck = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      const n = names[skinIndex.getComponent(i, k)] ?? '';
      if (/^(neck_01|Head)$/.test(n)) neck += w;
      else if (/^(pelvis|spine_0[123]|clavicle_[lr]|thigh_[lr]|calf_[lr]|foot_[lr]|ball_[lr])/.test(n)) hidden += w;
      else if (/^upperarm_[lr]$/.test(n)) {
        const shoulder = at(n);
        const elbow = at(`lowerarm_${n.slice(-1)}`);
        if (!shoulder || !elbow) continue;
        v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
        const along = elbow.clone().sub(shoulder);
        if (v.sub(shoulder).dot(along) / along.lengthSq() < SLEEVE_END - 0.12) hidden += w;
      }
    }
    covered[i] = neck < 0.3 && hidden + neck > 0.99 ? 1 : 0;
  }
  keepTriangles(geometry, (a, b, c) => !(covered[a] && covered[b] && covered[c]));
}

// The shirt's shoulders flare out in loose flaps (it is a costume piece).
// Pulled in: no part of the sleeve stands further from the upper arm's bone
// than the arm's own surface does, plus a little room for the cloth.
function tuckSleeves(shirt, body) {
  const radial = (mesh, side, each) => {
    const { bones, boneInverses } = mesh.skeleton;
    const names = bones.map((b) => b.name.replace(/^.*:/, ''));
    const bind = (name) => {
      const i = names.indexOf(name);
      return i < 0 ? null : new THREE.Vector3().setFromMatrixPosition(boneInverses[i].clone().invert());
    };
    const shoulder = bind(`upperarm_${side}`);
    const elbow = bind(`lowerarm_${side}`);
    if (!shoulder || !elbow) return;
    const axis = elbow.clone().sub(shoulder);
    const length = axis.length();
    axis.normalize();
    const arm = names.indexOf(`upperarm_${side}`);
    const position = mesh.geometry.attributes.position;
    const skinIndex = mesh.geometry.attributes.skinIndex;
    const skinWeight = mesh.geometry.attributes.skinWeight;
    const inverse = mesh.bindMatrixInverse;
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === arm) w += skinWeight.getComponent(i, k);
      if (w < 0.5) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).sub(shoulder);
      const along = v.dot(axis);
      const t = along / length;
      if (t < 0.05 || t > 1) continue;
      const out = v.clone().addScaledVector(axis, -along);
      each(i, t, out, (r) => {
        out.setLength(r);
        v.copy(shoulder).addScaledVector(axis, along).add(out).applyMatrix4(inverse);
        position.setXYZ(i, v.x, v.y, v.z);
      });
    }
    position.needsUpdate = true;
  };
  for (const side of ['l', 'r']) {
    // The arm's thickness, in ten slices from shoulder to elbow.
    const thick = new Array(10).fill(0);
    radial(body, side, (i, t, out) => {
      const slice = Math.min(9, Math.floor(t * 10));
      thick[slice] = Math.max(thick[slice], out.length());
    });
    const most = Math.max(...thick);
    if (!most) continue;
    radial(shirt, side, (i, t, out, set) => {
      const slice = Math.min(9, Math.floor(t * 10));
      const limit = (thick[slice] || most) * 1.18;
      if (out.length() > limit) set(limit);
    });
  }
}

// A clip fitted to the rig: rotations kept, hip height scaled to this body,
// the hips held over the spot (the referee moves himself), only the part from
// `from` (a share of its length) on.
function fitClip(clip, hipsName, hipScale, from = 0) {
  const tracks = [];
  for (const source of clip.tracks) {
    if (source.name.endsWith('.scale')) continue;
    let track = source.clone();
    if (from > 0) {
      track = track.trim(clip.duration * from, clip.duration);
      track.shift(-clip.duration * from);
    }
    if (track.name.endsWith('.position')) {
      if (!track.name.startsWith(`${hipsName}.`)) continue;
      const v = track.values;
      for (let i = 0; i < v.length; i += 3) {
        v[i] = 0;
        v[i + 1] *= hipScale;
        v[i + 2] = 0;
      }
    }
    tracks.push(track);
  }
  return new THREE.AnimationClip(clip.name, clip.duration * (1 - from), tracks);
}

// The pose as numbers, so two can be blended.
function poseState(name) {
  const pose = REFEREE_POSES[name] ?? REFEREE_POSES.stand;
  const arms = {};
  for (const [side, sign] of SIDES) {
    const arm = pose.arms?.[side];
    arms[side] = arm
      ? {
        w: 1,
        upper: new THREE.Vector3(sign * arm.upper[0], arm.upper[1], arm.upper[2]).normalize(),
        fore: new THREE.Vector3(sign * arm.fore[0], arm.fore[1], arm.fore[2]).normalize(),
      }
      : { w: 0, upper: null, fore: null };
  }
  return { lean: pose.lean ?? 0, crouch: pose.crouch ?? 0, nod: pose.nod ?? 0, arms };
}

const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const qc = new THREE.Quaternion();
const qr = new THREE.Quaternion(); // the rotation handed to rotateWorldBy
const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();

function slerpDir(a, b, t, out) {
  qa.setFromUnitVectors(a, b);
  qb.identity().slerp(qa, t);
  return out.copy(a).applyQuaternion(qb);
}

export async function loadRefereeBody({ height = 1.78, shadows = true } = {}) {
  const fbx = getLoader();
  const [driver, look, idleFile, clothImage] = await Promise.all([
    fbx.loadAsync(`${ASSETS}models/characters/${DRIVER}.fbx`),
    loadBody(fbx, LOOK),
    fbx.loadAsync(`${ASSETS}animations/${IDLE.path}.fbx`),
    loadImage(`${ASSETS}textures/characters/base/Peasant_2.jpg`),
  ]);
  const idleClip = idleFile.animations[0];
  if (!idleClip) throw new Error(`${IDLE.path}: no animation`);

  const owned = new Set(); // what dispose() frees
  const bones = {};
  driver.traverse((o) => {
    if (o.isBone) bones[o.name.replace(/^mixamorig:?/, '')] = o;
    if (o.isSkinnedMesh) {
      o.visible = false;
      owned.add(o.geometry);
      for (const m of [o.material].flat()) owned.add(m);
    }
  });
  for (const k of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand',
    'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']) {
    if (!bones[k]) throw new Error(`${DRIVER}: missing bone ${k}`);
  }
  driver.animations = [];

  // ---- dress him ----
  const meshes = [];
  look.obj.traverse((o) => o.isSkinnedMesh && meshes.push(o));
  const textures = {};
  for (const mesh of meshes) {
    owned.add(mesh.geometry);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    const old = mesh.material;
    if (mesh === look.mesh) {
      owned.add(old);
      owned.add(old.map); // the skin texture is made for this body alone
      hideCovered(mesh);
      continue;
    }
    const part = partOf(mesh);
    if (part === 'head') {
      owned.add(old); // eyes, brows and hair keep their (shared, cached) textures
      continue;
    }
    const kind = part === 'feet' ? 'shoes' : part === 'legs' ? 'trousers' : 'shirt';
    const cloth = CLOTH[kind];
    textures[kind] ??= greyCloth(clothImage, cloth.contrast);
    owned.add(textures[kind]);
    old.dispose(); // its map is the kit's shared, cached outfit texture: left alone
    mesh.material = new THREE.MeshStandardMaterial({
      map: textures[kind], color: clothColor(cloth.color), roughness: cloth.roughness, metalness: 0,
    });
    mesh.material.name = `referee-${kind}`;
    owned.add(mesh.material);
    if (kind === 'shirt') {
      shortenSleeves(mesh);
      tuckSleeves(mesh, look.mesh);
    }
  }

  // ---- size and bind, as the fighters are ----
  const fit = (obj, scaleOnly) => {
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const h = box.max.y - box.min.y;
    if (scaleOnly) obj.scale.setScalar(height / h);
    else obj.scale.multiplyScalar(height / h);
    obj.position.y -= box.min.y * (height / h);
  };
  fit(driver, true);
  fit(look.obj, false);
  const object = new THREE.Group();
  object.name = 'referee-body';
  object.add(driver, look.obj);
  object.updateMatrixWorld(true);

  const vp = new THREE.Vector3();
  const body = look.mesh;
  const vertexY = (i) => body.getVertexPosition(i, vp).applyMatrix4(body.matrixWorld).y;
  const count = body.geometry.attributes.position.count;
  let lowest = Infinity;
  for (let i = 0; i < count; i++) lowest = Math.min(lowest, vertexY(i));
  const sole = [];
  for (let i = 0; i < count; i++) if (vertexY(i) < lowest + 0.03) sole.push(i);
  // Shoes reach below the bare sole.
  let shoes = lowest;
  for (const mesh of meshes) {
    if (mesh === body || partOf(mesh) !== 'feet') continue;
    const n = mesh.geometry.attributes.position.count;
    for (let i = 0; i < n; i++) shoes = Math.min(shoes, mesh.getVertexPosition(i, vp).applyMatrix4(mesh.matrixWorld).y);
  }
  const soleLift = lowest - shoes;
  const retargeter = bindRetarget(bones, look.bones);
  object.updateMatrixWorld(true);

  // Rest (T-pose) frames of the arm bones, in the body's own frame (+Z ahead, +X his left).
  const rest = {};
  for (const [side] of SIDES) {
    const arm = bones[`${side}Arm`];
    const fore = bones[`${side}ForeArm`];
    const hand = bones[`${side}Hand`];
    rest[side] = {
      upperDir: fore.getWorldPosition(new THREE.Vector3()).sub(arm.getWorldPosition(va)).normalize(),
      upperQuat: arm.getWorldQuaternion(new THREE.Quaternion()),
      foreLocal: fore.quaternion.clone(),
      // the bone's own axis toward its child, for aiming the forearm
      foreAxis: hand.position.clone().normalize(),
    };
  }

  // ---- the idle ----
  const hipsName = bones.Hips.name;
  const idleHips = idleClip.tracks.find((t) => t.name === `${hipsName}.position`);
  let hipScale = idleHips ? bones.Hips.position.y / idleHips.values[idleHips.values.length - 2] : 1;
  {
    // Scale the hip height until the lowest sole rests on the floor.
    const trial = fitClip(idleClip, hipsName, hipScale, IDLE.from);
    const mixer = new THREE.AnimationMixer(driver);
    const action = mixer.clipAction(trial).play();
    const base = driver.getWorldPosition(va).y;
    let low = Infinity;
    let hipY = 0;
    for (let i = 0; i <= 8; i++) {
      action.time = (trial.duration * i) / 8;
      mixer.update(0);
      object.updateMatrixWorld(true);
      retarget(retargeter);
      const y = sole.reduce((lo, v) => Math.min(lo, vertexY(v)), Infinity);
      if (y < low) {
        low = y;
        hipY = bones.Hips.getWorldPosition(vb).y - base;
      }
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(driver);
    hipScale *= (hipY - (low - soleLift)) / hipY;
  }
  const mixer = new THREE.AnimationMixer(driver);
  const idle = mixer.clipAction(fitClip(idleClip, hipsName, hipScale, IDLE.from));
  idle.setLoop(THREE.LoopPingPong, Infinity); // back and forth: no jump where the cut-out loops
  idle.play();

  // ---- what the overrides touch: snapshot of the clip's values each frame ----
  const touched = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
    'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm'].map((k) => bones[k]);
  const clipQuat = touched.map((b) => b.quaternion.clone());
  const clipHips = bones.Hips.position.clone();
  const restoreClip = () => {
    touched.forEach((b, i) => b.quaternion.copy(clipQuat[i]));
    bones.Hips.position.copy(clipHips);
  };
  const saveClip = () => {
    touched.forEach((b, i) => clipQuat[i].copy(b.quaternion));
    clipHips.copy(bones.Hips.position);
  };

  // ---- pose blending ----
  let from = poseState('stand');
  let to = from;
  let blend = 1;
  let blendTime = 0.18;
  let poseName = 'stand';
  const now = poseState('stand'); // the blended pose of this frame
  function mix(t) {
    const k = smooth(t);
    now.lean = from.lean + (to.lean - from.lean) * k;
    now.crouch = from.crouch + (to.crouch - from.crouch) * k;
    now.nod = from.nod + (to.nod - from.nod) * k;
    for (const [side] of SIDES) {
      const a = from.arms[side];
      const b = to.arms[side];
      const out = now.arms[side];
      out.w = a.w + (b.w - a.w) * k;
      const ua = a.upper ?? b.upper;
      const ub = b.upper ?? a.upper;
      const fa = a.fore ?? b.fore;
      const fb = b.fore ?? a.fore;
      if (!ua) { out.upper = null; out.fore = null; continue; }
      out.upper = slerpDir(ua, ub, k, out.upper ?? new THREE.Vector3());
      out.fore = slerpDir(fa, fb, k, out.fore ?? new THREE.Vector3());
    }
  }
  function setPose(name, seconds = 0.18) {
    if (name === poseName) return;
    poseName = name;
    mix(Math.min(blend, 1)); // `now` is where he is
    from = {
      lean: now.lean, crouch: now.crouch, nod: now.nod,
      arms: Object.fromEntries(SIDES.map(([side]) => {
        const a = now.arms[side];
        return [side, { w: a.w, upper: a.upper?.clone() ?? null, fore: a.fore?.clone() ?? null }];
      })),
    };
    to = poseState(name);
    blend = seconds > 0 ? 0 : 1;
    blendTime = Math.max(seconds, 1e-3);
    mix(blend);
  }

  // ---- steps ----
  // Each foot is planted (`lock`, held still in the world) or swinging to its
  // next spot. `home` is where the idle puts the foot this frame: under him.
  const gait = {
    phase: 0, // through one stride, 0 to 1; the left foot swings from 0, the right from 0.5
    pace: 0, // 0 standing to 1 walking, eased
    stride: 0.5,
    started: false,
    feet: SIDES.map(() => ({
      lock: new THREE.Vector3(), lockQuat: new THREE.Quaternion(),
      home: new THREE.Vector3(), homeQuat: new THREE.Quaternion(),
      at: new THREE.Vector3(), atQuat: new THREE.Quaternion(), // where it is this frame
      swing: null,
    })),
  };
  const vel = new THREE.Vector3();
  const lead = new THREE.Vector3();

  function startSwing(foot, seconds) {
    foot.swing = { from: foot.lock.clone(), fromQuat: foot.lockQuat.clone(), t: 0, dur: Math.max(seconds, 0.12) };
  }

  function stepFeet(dt) {
    const speed = Math.hypot(vel.x, vel.z);
    const moving = speed > GAIT.moving;
    gait.pace += ((moving ? Math.min(1, speed / 1.4) : 0) - gait.pace) * (1 - Math.exp(-8 * dt));
    const [left, right] = gait.feet;
    // Put down where the idle has them: at the start, or after a jump (reset()).
    const far = (f) => Math.hypot(f.lock.x - f.home.x, f.lock.z - f.home.z) > 1.2;
    if (!gait.started || far(left) || far(right)) {
      for (const f of gait.feet) {
        f.lock.copy(f.home);
        f.lockQuat.copy(f.homeQuat);
        f.swing = null;
      }
      gait.started = true;
    }
    if (moving) {
      gait.stride = GAIT.step(speed);
      const cycle = gait.stride / speed;
      const before = gait.phase;
      gait.phase = (gait.phase + dt / cycle) % 1;
      const crossed = (mark) => (before <= gait.phase ? before < mark && gait.phase >= mark : before < mark || gait.phase >= mark);
      gait.feet.forEach((f, i) => {
        if (!f.swing && crossed(i * 0.5)) startSwing(f, GAIT.swing * cycle);
      });
      // A sudden turn can leave a planted foot out of reach: it steps at once.
      for (const f of gait.feet) {
        const other = f === left ? right : left;
        if (!f.swing && !other.swing && f.lock.distanceTo(f.home) > GAIT.reach * 1.8) startSwing(f, GAIT.swing * cycle);
      }
      // The foot lands ahead of where its hip will be, so it passes under the
      // hip in the middle of its time on the floor.
      lead.copy(vel).multiplyScalar(((1 - GAIT.swing) * cycle) / 2);
      if (lead.length() > GAIT.reach) lead.setLength(GAIT.reach);
    } else {
      lead.set(0, 0, 0);
      // Standing: a foot left out of place (or turned) steps back under him, one at a time.
      if (!left.swing && !right.swing) {
        const off = (f) => Math.hypot(f.lock.x - f.home.x, f.lock.z - f.home.z) + f.lockQuat.angleTo(f.homeQuat) * 0.12;
        const worst = off(left) >= off(right) ? left : right;
        if (off(worst) > GAIT.settle) startSwing(worst, GAIT.settleTime);
      }
    }
    for (const f of gait.feet) {
      if (f.swing) {
        const sw = f.swing;
        sw.t += dt;
        const k = Math.min(1, sw.t / sw.dur);
        // Where it will land: ahead of the spot under the hip by then.
        vc.copy(f.home).addScaledVector(vel, Math.max(0, sw.dur - sw.t)).add(lead);
        const e = smooth(k);
        f.at.lerpVectors(sw.from, vc, e);
        f.at.y = sw.from.y + (f.home.y - sw.from.y) * e
          + Math.sin(Math.PI * k) * GAIT.lift * THREE.MathUtils.clamp(sw.from.distanceTo(vc) / 0.4, 0.35, 1);
        f.atQuat.slerpQuaternions(sw.fromQuat, f.homeQuat, e);
        if (k >= 1) {
          f.lock.copy(vc);
          f.lock.y = f.home.y;
          f.lockQuat.copy(f.homeQuat);
          f.swing = null;
        }
      } else {
        f.at.copy(f.lock);
        f.at.y = f.home.y;
        f.atQuat.copy(f.lockQuat);
      }
    }
  }

  // ---- per frame ----
  let time = 0;
  const bodyQuat = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3(); // his left
  const forward = new THREE.Vector3();
  const target = new THREE.Quaternion();
  const bent = new THREE.Quaternion();
  const clipFore = new THREE.Quaternion();

  function rotateWorldBy(bone, q) {
    bone.getWorldQuaternion(qc);
    bone.parent.getWorldQuaternion(qa);
    bone.quaternion.copy(qa.invert().multiply(qb.copy(q).multiply(qc)));
    bone.updateMatrixWorld(true);
  }

  function setWorld(bone, q, weight = 1) {
    bone.parent.getWorldQuaternion(qa);
    qb.copy(qa.invert()).multiply(q);
    if (weight >= 1) bone.quaternion.copy(qb);
    else bone.quaternion.slerp(qb, weight);
    bone.updateMatrixWorld(true);
  }

  function overlay(dt) {
    object.getWorldQuaternion(bodyQuat);
    side.copy(X).applyQuaternion(bodyQuat);
    forward.set(0, 0, 1).applyQuaternion(bodyQuat);

    // Where the idle has the feet, before the hips move, then the steps.
    SIDES.forEach(([name], i) => {
      bones[`${name}Foot`].getWorldPosition(gait.feet[i].home);
      bones[`${name}Foot`].getWorldQuaternion(gait.feet[i].homeQuat);
    });
    stepFeet(dt);

    // The hips: lower for bent knees and when walking (bobbing with the
    // steps, over the foot on the floor); standing, a slow weight shift.
    const p = gait.pace;
    const still = 1 - p;
    const phase = gait.phase;
    const bob = GAIT.bob * gait.stride * p * 0.5 * (1 - Math.cos(4 * Math.PI * (phase - 0.2)));
    const drop = height * 0.5 * (1 - Math.cos(now.crouch)) * 1.15 + now.lean * 0.012 + GAIT.drop * p + bob;
    const sway = Math.sin(time * 0.8) * 0.014 * still - Math.sin(2 * Math.PI * phase) * 0.018 * p;
    const settle = (0.5 + 0.5 * Math.sin(time * 1.6 + 1)) * 0.004 * still;
    const back = now.crouch * 0.06 + now.lean * 0.03;
    bones.Hips.getWorldPosition(va);
    va.addScaledVector(up, -(drop + settle));
    va.addScaledVector(side, sway);
    va.addScaledVector(forward, -back);
    bones.Hips.position.copy(bones.Hips.parent.worldToLocal(va));
    bones.Hips.updateMatrixWorld(true);
    SIDES.forEach(([name], i) => {
      const f = gait.feet[i];
      twoBoneIK(bones[`${name}UpLeg`], bones[`${name}Leg`], bones[`${name}Foot`], f.at, 1, forward);
      setWorld(bones[`${name}Foot`], f.atQuat);
    });

    // Torso forward, chest breathing; the head brought back up to look ahead.
    const breathe = Math.sin(time * 1.45) * 0.012 * (1 - p * 0.5);
    const lean = now.lean + 0.04 * p;
    rotateWorldBy(bones.Spine, qr.setFromAxisAngle(side, lean * 0.3));
    rotateWorldBy(bones.Spine1, qr.setFromAxisAngle(side, lean * 0.35));
    rotateWorldBy(bones.Spine2, qr.setFromAxisAngle(side, lean * 0.35 - breathe));
    rotateWorldBy(bones.Neck, qr.setFromAxisAngle(side, -lean * 0.5 + now.nod * 0.4 + breathe * 0.5));
    rotateWorldBy(bones.Head, qr.setFromAxisAngle(side, -lean * 0.38 + now.nod * 0.6 + breathe * 0.5));

    for (const [name, sign] of SIDES) {
      const arm = now.arms[name];
      const upper = bones[`${name}Arm`];
      const fore = bones[`${name}ForeArm`];
      // Hanging arms swing against the legs: the left arm is back while the
      // left foot swings forward.
      const free = 1 - (arm.upper ? arm.w : 0);
      if (free > 1e-3 && p > 1e-3) {
        const ahead = 0.3 * p * free * (sign > 0 ? -1 : 1) * Math.cos(2 * Math.PI * (phase - 0.2));
        rotateWorldBy(upper, qr.setFromAxisAngle(side, -ahead));
        rotateWorldBy(fore, qr.setFromAxisAngle(side, -(0.12 + Math.max(0, ahead) * 0.6) * p * free));
      }
      if (!arm.upper || arm.w <= 1e-3) continue;
      // The pose's arm: the upper arm turned from its rest direction to the
      // pose's, the forearm bent from straight to its own; over the idle's arm.
      const r = rest[name];
      vb.copy(arm.upper).applyQuaternion(bodyQuat);
      qc.setFromUnitVectors(va.copy(r.upperDir).applyQuaternion(bodyQuat), vb);
      target.copy(qc).multiply(qa.copy(bodyQuat).multiply(r.upperQuat));
      setWorld(upper, target, arm.w);
      clipFore.copy(fore.quaternion);
      fore.quaternion.copy(r.foreLocal);
      fore.updateMatrixWorld(true);
      fore.getWorldQuaternion(qc);
      va.copy(r.foreAxis).applyQuaternion(qc);
      vc.copy(arm.fore).applyQuaternion(bodyQuat);
      bent.setFromUnitVectors(va, vc).multiply(qc);
      fore.quaternion.copy(clipFore);
      setWorld(fore, bent, arm.w);
    }
  }

  // `motion.vx, motion.vz`: his velocity on the floor (m/s). Call after the
  // group he is in has been placed for this frame.
  function update(dt, motion = {}) {
    time += dt;
    if (blend < 1) {
      blend = Math.min(1, blend + dt / blendTime);
      mix(blend);
    }
    vel.set(motion.vx ?? 0, 0, motion.vz ?? 0);
    restoreClip();
    mixer.update(dt);
    object.updateMatrixWorld(true);
    saveClip();
    overlay(dt);
    retarget(retargeter);
  }

  update(0);
  let triangles = 0;
  let drawCalls = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    drawCalls += Array.isArray(mesh.material) ? Math.max(1, g.groups.length) : 1;
  }

  return {
    object,
    get pose() { return poseName; },
    triangles,
    drawCalls,
    setPose,
    update,
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(driver);
      object.removeFromParent();
      for (const item of owned) item?.dispose?.();
      owned.clear();
    },
  };
}
