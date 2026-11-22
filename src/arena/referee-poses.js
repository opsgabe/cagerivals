// The referee's poses, baked once to plain static geometry, and his clothes.
//
// The arena's figure baker (people-bake.js) knows the poses of the crowd and
// the ringside staff. The referee needs his own (arms out, arms over the
// head, one arm up), so this file starts from the baker's standing pose and
// turns the rig's bones further before skinning again. The result is in the
// same frame as every baked figure: origin on the floor between the feet,
// +Y up, +Z the way he faces, +X his left.
//
// Clothes: each vertex is sorted by the bone it mostly follows (and, for the
// torso, neck and upper arms, by where it sits along them) into the model's
// own texture (head), a black short-sleeved shirt, dark grey trousers, black
// shoes or bare skin. Each triangle then wears one of those whole (cloth wins
// over skin at a hem), so a hem never smears into a wedge when a pose
// stretches it. The texture is rebuilt as two cells side by side: the
// original, and a flat grey; the clothes and skin take their colour from
// vertex colours over the grey, so none of the original's print (a tie, a
// pocket) shows through.

import * as THREE from 'three';
import { bakeFigure } from './people-bake.js';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const SIDES = [['Left', 1], ['Right', -1]];
const STAND_SOLE = 0.002; // the baker's gap under the soles

const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();
const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const qc = new THREE.Quaternion();
const qd = new THREE.Quaternion();
const ma = new THREE.Matrix4();
const mb = new THREE.Matrix4();

// ---------------------------------------------------------------------------
// Rig helpers, in world space (the same small steps the baker uses).

const worldPos = (bone, out) => bone.getWorldPosition(out);
const worldQuat = (bone, out) => bone.getWorldQuaternion(out);

function rotateWorld(bone, q) {
  worldQuat(bone.parent, qc);
  qd.copy(qc).invert().multiply(q).multiply(qc);
  bone.quaternion.premultiply(qd);
  bone.updateMatrixWorld(true);
}

function setWorldQuat(bone, q) {
  worldQuat(bone.parent, qc);
  bone.quaternion.copy(qc.invert().multiply(q));
  bone.updateMatrixWorld(true);
}

// Swings a bone so that the line to its child points along `dir`.
function aim(bone, child, dir) {
  worldPos(bone, va);
  worldPos(child, vb).sub(va).normalize();
  rotateWorld(bone, qa.setFromUnitVectors(vb, vc.copy(dir).normalize()));
}

const dir = (x, y, z) => new THREE.Vector3(x, y, z).normalize();

// ---------------------------------------------------------------------------
// Poses. Arm directions are for his left arm (+X); the right arm mirrors x.
// `upper` is shoulder to elbow, `fore` elbow to wrist. An arm left out keeps
// the baker's hanging arm (or, on the character body, the idle's arm, which
// swings as he walks). `lean` tips the torso forward, `crouch` bends the
// knees (radians of thigh swing), `nod` tips the head down. The same poses
// are baked here for the cheap figure and laid over the character body in
// referee-body.js.

const HANG = null;
const OUT_FRONT = { upper: [0.62, 0.02, 0.78], fore: [0.42, 0.04, 0.9] };
// The opening signal: the arm straight, out to the side and forward, first
// level with the shoulder, then chopped down to about 45 degrees.
const SIGNAL_UP = { upper: [0.86, 0.14, 0.49], fore: [0.86, 0.16, 0.48] };
const SIGNAL_DOWN = { upper: [0.6, -0.7, 0.38], fore: [0.6, -0.72, 0.35] };
const SIDEWAYS = { upper: [1, 0.06, 0.05], fore: [1, 0.08, 0.05] };
const UP = { upper: [0.12, 1, 0.06], fore: [0.04, 1, 0.08] };

export const REFEREE_POSES = {
  stand: { arms: { Left: HANG, Right: HANG } },
  // Walking round the fight and watching it: arms hang loose (the idle's own, swinging as he walks on the
  // character body), the torso a little forward and the knees a little soft. Held-up forearms (the old READY)
  // read as stiff and as a boxer's guard on a man who is only walking.
  observe: { lean: 0.12, crouch: 0.14, nod: 0.05, arms: { Left: HANG, Right: HANG } },
  // Right arm straight and down between the fighters; 'chop' is the same arm
  // lifted level, so going back from 'chop' to 'start' reads as the chop.
  start: { lean: 0.1, crouch: 0.12, arms: { Left: HANG, Right: SIGNAL_DOWN } },
  chop: { lean: 0.04, crouch: 0.1, arms: { Left: HANG, Right: SIGNAL_UP } },
  // Bent over the downed fighter, hands hanging loose and low in front of the thighs (gravity: the upper arms
  // nearly straight down, the forearms a little forward), not reaching out.
  watch: { lean: 0.5, crouch: 0.42, nod: 0.25, arms: { Left: { upper: [0.14, -0.93, 0.34], fore: [0.06, -0.82, 0.57] }, Right: { upper: [0.12, -0.92, 0.38], fore: [0.04, -0.78, 0.63] } } },
  // Waving it off: the forearms cross in an X above the head, then swing wide
  // and high, and back.
  waveCross: { lean: 0.02, arms: { Left: { upper: [0.62, 0.76, 0.18], fore: [-0.8, 0.58, 0.14] }, Right: { upper: [0.62, 0.76, 0.22], fore: [-0.8, 0.52, 0.2] } } },
  waveOpen: { lean: 0.02, arms: { Left: { upper: [0.9, 0.42, 0.1], fore: [0.85, 0.52, 0.06] }, Right: { upper: [0.9, 0.42, 0.1], fore: [0.85, 0.52, 0.06] } } },
  // Both arms out in front to keep the fighters apart.
  separate: { lean: 0.08, crouch: 0.1, arms: { Left: OUT_FRONT, Right: OUT_FRONT } },
  // One arm up next to the winner.
  raiseLeft: { arms: { Left: UP, Right: HANG } },
  raiseRight: { arms: { Left: HANG, Right: UP } },
  // No winner: both arms out to the sides.
  draw: { arms: { Left: SIDEWAYS, Right: SIDEWAYS } },
};

// ---------------------------------------------------------------------------
// Skinning to plain positions (as in the baker, which keeps its own private).

const boneMatrices = [];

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

function lowestFoot(c, positions) {
  let low = Infinity;
  for (let i = 0; i < c.count; i++) if (c.part[i] === c.PART.foot) low = Math.min(low, positions[i * 3 + 1]);
  return low;
}

// ---------------------------------------------------------------------------
// Posing

function applyPose(c, pose) {
  const b = c.bones;
  // Knees: thighs swing forward, shins back, feet stay flat on the floor.
  const crouch = pose.crouch ?? 0;
  if (crouch) {
    const feet = SIDES.map(([side]) => worldQuat(b[`${side}Foot`], new THREE.Quaternion()));
    SIDES.forEach(([side, sign], i) => {
      aim(b[`${side}UpLeg`], b[`${side}Leg`], vc.set(sign * 0.12, -Math.cos(crouch), Math.sin(crouch)));
      aim(b[`${side}Leg`], b[`${side}Foot`], vc.set(sign * 0.06, -Math.cos(crouch * 0.9), -Math.sin(crouch * 0.9)));
      setWorldQuat(b[`${side}Foot`], feet[i]);
    });
  }
  // Torso forward, head kept fairly level.
  const lean = pose.lean ?? 0;
  const spine = [b.Spine, b.Spine1, b.Spine2].filter(Boolean);
  for (const bone of spine) rotateWorld(bone, qa.setFromAxisAngle(X, lean / spine.length));
  const nod = pose.nod ?? 0;
  setWorldQuat(b.Neck, qb.setFromAxisAngle(X, lean * 0.45 + nod * 0.4).multiply(c.restQuat.Neck));
  setWorldQuat(b.Head, qb.setFromAxisAngle(X, lean * 0.12 + nod).multiply(c.restQuat.Head));
  // Arms.
  for (const [side, sign] of SIDES) {
    const arm = pose.arms?.[side];
    if (!arm) continue;
    aim(b[`${side}Arm`], b[`${side}ForeArm`], dir(sign * arm.upper[0], arm.upper[1], arm.upper[2]));
    aim(b[`${side}ForeArm`], b[`${side}Hand`], dir(sign * arm.fore[0], arm.fore[1], arm.fore[2]));
  }
}

// Bakes every referee pose for one loaded character (from loadCharacter) and
// dresses him. Returns { poses: { name: BufferGeometry }, texture, triangles }.
// Every pose has position and normal of its own and shares one uv and one
// index buffer with the others. `textureSize` is one texture cell's width.
export function bakeReferee(c, { textureSize = 512 } = {}) {
  // The baker's standing pose sets the fit (scale, shin and spine lengths)
  // and leaves the rig in that pose, which is the start for every other one.
  const base = bakeFigure(c, 'down');
  const s = base.userData.scale;
  skin(c, c.work);
  const basePos = base.attributes.position.array;
  // The baker's shift from the rig to the figure, read back from its result.
  const shift = new THREE.Vector3();
  for (let i = 0; i < c.count; i++) {
    shift.x += basePos[i * 3] - s * c.work[i * 3];
    shift.y += basePos[i * 3 + 1] - s * c.work[i * 3 + 1];
    shift.z += basePos[i * 3 + 2] - s * c.work[i * 3 + 2];
  }
  shift.multiplyScalar(1 / c.count);
  const saved = c.rest.map(({ bone }) => [bone.position.clone(), bone.quaternion.clone(), bone.scale.clone()]);
  const restore = () => {
    c.rest.forEach(({ bone }, i) => {
      bone.position.copy(saved[i][0]);
      bone.quaternion.copy(saved[i][1]);
      bone.scale.copy(saved[i][2]);
    });
    c.root.updateMatrixWorld(true);
  };

  const { regions, hands } = sortVertices(c);
  const { texture, colors } = paintTexture(c, hands, textureSize);
  const { index, extra, cellOf, regionOf } = dressTriangles(base.index.array, regions);
  const total = c.count + extra.length;
  // Copies per-vertex data and appends the copies made along the seams.
  const widen = (array, size) => {
    const out = new Float32Array(total * size);
    out.set(array.subarray(0, c.count * size));
    extra.forEach((from, k) => {
      for (let n = 0; n < size; n++) out[(c.count + k) * size + n] = array[from * size + n];
    });
    return out;
  };
  const uvArray = widen(base.attributes.uv.array, 2);
  const colorArray = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) {
    uvArray[i * 2] = (cellOf[i] + THREE.MathUtils.clamp(uvArray[i * 2], 0, 1)) / 2;
    uvArray[i * 2 + 1] = THREE.MathUtils.clamp(uvArray[i * 2 + 1], 0, 1);
    colorArray.set(colors[regionOf[i]], i * 3);
  }
  const uv = new THREE.BufferAttribute(uvArray, 2);
  const color = new THREE.BufferAttribute(colorArray, 3);
  const indexAttribute = new THREE.BufferAttribute(index, 1);
  base.dispose();

  const poses = {};
  for (const [name, pose] of Object.entries(REFEREE_POSES)) {
    restore();
    applyPose(c, pose);
    const position = new Float32Array(c.count * 3);
    const normal = new Float32Array(c.count * 3);
    skin(c, position, normal);
    // Feet back down onto the floor after any crouch.
    const lift = STAND_SOLE - (s * lowestFoot(c, position) + shift.y);
    for (let i = 0; i < c.count; i++) {
      position[i * 3] = position[i * 3] * s + shift.x;
      position[i * 3 + 1] = position[i * 3 + 1] * s + shift.y + lift;
      position[i * 3 + 2] = position[i * 3 + 2] * s + shift.z;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(widen(position, 3), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(widen(normal, 3), 3));
    geometry.setAttribute('uv', uv);
    geometry.setAttribute('color', color);
    geometry.setIndex(indexAttribute);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    poses[name] = geometry;
  }
  restore();
  return { poses, texture, triangles: index.length / 3 };
}

// Where skin meets cloth, a triangle would blend one into the other, and a
// pose that stretches it (a leaning neck, a lifted arm) turns that blend into
// a pale wedge. So cloth wins: a triangle with any cloth corner wears cloth at
// its skin corners too, and skin only covers triangles that are bare at every
// corner. Two clothes still blend across their hem (shirt into trousers). A
// triangle of skin and the head's texture takes the one most of its corners
// have, so it does not smear across the texture's two cells. A corner that
// changes is copied, wearing its new region.
const CLOTHES = new Set([1, 2, 4]); // shirt, trousers, shoes (REGION below)

function dressTriangles(source, regions) {
  const index = new Uint32Array(source.length);
  const copies = new Map();
  const extra = [];
  const regionOf = Array.from(regions);
  const count = regions.length;
  for (let t = 0; t < source.length; t += 3) {
    const corners = [source[t], source[t + 1], source[t + 2]];
    const kinds = corners.map((v) => regions[v]);
    const cloth = kinds.filter((r) => CLOTHES.has(r));
    const pool = cloth.length ? cloth : kinds;
    const region = pool.find((r) => pool.filter((q) => q === r).length > 1) ?? pool[0];
    for (let k = 0; k < 3; k++) {
      const v = corners[k];
      if (regions[v] === region || CLOTHES.has(regions[v])) {
        index[t + k] = v;
        continue;
      }
      const key = v * 8 + region;
      if (!copies.has(key)) {
        copies.set(key, count + extra.length);
        extra.push(v);
        regionOf.push(region);
      }
      index[t + k] = copies.get(key);
    }
  }
  const cellOf = regionOf.map((region) => (region === REGION.own ? 0 : 1));
  return { index, extra, cellOf, regionOf };
}

// ---------------------------------------------------------------------------
// Clothes

// What each vertex wears. 'own' is the model's own texture (head and neck).
const REGION = { own: 0, shirt: 1, trousers: 2, skin: 3, shoes: 4 };
// Colours, sRGB.
const CLOTH = { shirt: [26, 26, 28], trousers: [64, 65, 69], shoes: [16, 16, 17] };
const SHADE_MID = 128; // the flat cell's grey
const WAIST = 0.045; // the shirt's hem above the hip joint, as a share of the body's height
const SLEEVE = 0.5; // the sleeve ends this far down the upper arm
const COLLAR = -0.005; // the collar line against the neck joint, as a share of the body's height (the hem rule below lifts the shirt a row above it)

function sortVertices(c) {
  const { mesh, source, count } = c;
  const bones = mesh.skeleton.bones;
  const names = bones.map((bone) => bone.name.replace(/^mixamorig:?/, ''));
  const bind = bones.map((bone, i) => new THREE.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert()));
  const byName = (name) => names.indexOf(name);
  const position = source.attributes.position;
  const skinIndex = source.attributes.skinIndex;
  const skinWeight = source.attributes.skinWeight;
  // Bind-space positions, and the body's height in them.
  const p = new THREE.Vector3();
  const points = [];
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < count; i++) {
    const v = p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).clone();
    points.push(v);
    low = Math.min(low, v.y);
    high = Math.max(high, v.y);
  }
  const hips = bind[byName('Hips')];
  const waist = hips.y + WAIST * (high - low);
  const neck = bind[byName('Neck')];
  const collar = neck.y + COLLAR * (high - low);
  // How much a vertex follows the torso (spine and shoulders) rather than the
  // neck and head: the base of the neck and the top of the shoulders are shirt.
  const torso = names.map((name) => /Spine|Shoulder|Hips/.test(name));
  const bodyWeight = (i) => {
    let w = 0;
    let total = 0;
    for (let k = 0; k < 4; k++) {
      const x = skinWeight.getComponent(i, k);
      total += x;
      if (torso[skinIndex.getComponent(i, k)]) w += x;
    }
    return total ? w / total : 0;
  };
  const regions = new Array(count);
  const hands = [];
  for (let i = 0; i < count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
    const bone = skinIndex.getComponent(i, best);
    const n = names[bone];
    const v = points[i];
    let region;
    if (/Hand/.test(n)) region = REGION.skin; // some skins draw a cuff or a glove on the hand
    else if (/Neck/.test(n)) region = v.y < collar ? REGION.shirt : REGION.skin;
    else if (/Head/.test(n)) region = REGION.own;
    else if (/Foot|Toe/.test(n)) region = REGION.shoes;
    else if (/UpLeg|Leg/.test(n)) region = REGION.trousers;
    else if (/ForeArm/.test(n)) region = REGION.skin;
    else if (/Arm$/.test(n)) {
      const elbow = bind[byName(n.replace('Arm', 'ForeArm'))];
      const shoulder = bind[bone];
      const along = vb.subVectors(elbow, shoulder);
      const t = va.subVectors(v, shoulder).dot(along) / along.lengthSq();
      region = t < SLEEVE ? REGION.shirt : REGION.skin;
    } else if (v.y <= waist) region = REGION.trousers; // hips
    else region = v.y > collar && bodyWeight(i) < 0.6 ? REGION.skin : REGION.shirt; // spine, shoulders
    regions[i] = region;
    if (/Hand/.test(n)) hands.push(i);
  }
  return { regions, hands };
}

// Builds a two-cell texture: the model's own, then flat SHADE_MID grey.
// Clothes and skin take their colour from the vertex colours over the grey,
// so nothing printed on the original's clothes shows. Returns the texture and
// the linear vertex colour for each region.
function paintTexture(c, hands, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size * 2;
  canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(c.image, 0, 0, size, size);
  const px = g.getImageData(0, 0, size, size).data;
  // Skin colour: the middle value of the hands' texels, so a drawn cuff or
  // glove on some of them does not tint it.
  const source = c.source.attributes.uv;
  const channels = [[], [], []];
  for (const i of hands) {
    const u = THREE.MathUtils.clamp(source.getX(i), 0, 0.9999);
    const v = THREE.MathUtils.clamp(source.getY(i), 0, 0.9999);
    const at = (Math.floor((1 - v) * size) * size + Math.floor(u * size)) * 4;
    for (let k = 0; k < 3; k++) channels[k].push(px[at + k]);
  }
  const skinColor = channels.map((list, k) => {
    if (!list.length) return [196, 150, 120][k];
    list.sort((a, b) => a - b);
    return list[Math.floor(list.length / 2)];
  });
  g.fillStyle = `rgb(${SHADE_MID}, ${SHADE_MID}, ${SHADE_MID})`;
  g.fillRect(size, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Vertex colours are linear; dividing by the mid grey's linear value puts a
  // colour back to itself where the shade is at its middle.
  const grey = new THREE.Color().setRGB(SHADE_MID / 255, SHADE_MID / 255, SHADE_MID / 255, THREE.SRGBColorSpace).r;
  const linear = (rgb) => {
    const col = new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
    return [col.r / grey, col.g / grey, col.b / grey];
  };
  const colors = [];
  colors[REGION.own] = [1, 1, 1];
  colors[REGION.shirt] = linear(CLOTH.shirt);
  colors[REGION.trousers] = linear(CLOTH.trousers);
  colors[REGION.shoes] = linear(CLOTH.shoes);
  colors[REGION.skin] = linear(skinColor);
  return { texture, colors };
}
