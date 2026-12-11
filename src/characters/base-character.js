// Fighter bodies from the Quaternius Universal Base Characters kit (CC0), with its hair and outfit parts.
// The kit uses an Unreal-style skeleton, while every animation, IK chain and hitbox in the game is built
// for Mixamo bone names. So each fighter keeps a hidden Mixamo rig that does all the moving, and the
// visible body copies that rig's pose every frame (retarget()).
import * as THREE from 'three';
import { skinMaterial } from './skin.js';

const ASSETS = new URL('../../assets/', import.meta.url).href;
const PARTS = `${ASSETS}models/characters/`;
const TEX = `${ASSETS}textures/characters/base/`;

// Customisation choices, shown by the menu. Values are what createFight's fighter configs take.
export const BODIES = ['Male', 'Female'];
// tex: which base texture (the two only differ in the shade of their shorts), skin: the average skin colour
// the texture is repainted to (skinTexture). The kit paints every tone the same saturated orange.
export const SKIN_TONES = {
  Light: { tex: 'Light', skin: '#bb8f76' }, Tan: { tex: 'Light', skin: '#ac7a5e' },
  Olive: { tex: 'Dark', skin: '#967050' }, Brown: { tex: 'Dark', skin: '#76503a' }, Dark: { tex: 'Dark', skin: '#4e3428' },
};
export const HAIRSTYLES = { None: null, Buzzed: 'Buzzed', 'Buzzed (fine)': 'BuzzedFemale', Parted: 'SimpleParted', Long: 'Long', Buns: 'Buns' };
export const HAIR_COLORS = { Black: '#2a2522', Brown: '#6b4a33', Blond: '#d9b46a', Red: '#a8452a', Grey: '#a8a8a8' };
export const OUTFITS = {
  'Fight shorts': null,
  'Peasant pants': { set: 'Peasant', parts: ['Legs', 'Feet'], tex: 'Peasant' },
  'Peasant (full)': { set: 'Peasant', parts: ['Body', 'Legs', 'Feet'], tex: 'Peasant_2' },
  'Ranger pants': { set: 'Ranger', parts: ['Legs', 'Feet'], tex: 'Ranger' },
  'Ranger (full)': { set: 'Ranger', parts: ['Body', 'Legs', 'Feet'], tex: 'Ranger_3' },
};
const FEET = { Male_Peasant: 'Feet', Male_Ranger: 'Feet_Boots', Female_Peasant: 'Feet', Female_Ranger: 'Feet' };

// Mixamo bone → kit bone, the whole skeleton: spine, neck, head, arms, every finger joint, legs and toes.
// Listed parents first. The *4 / leaf bones are finger and toe tips: they only set lengths.
const MAP = {
  Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03', Neck: 'neck_01', Head: 'Head',
};
const FINGERS = [['Thumb', 'thumb'], ['Index', 'index'], ['Middle', 'middle'], ['Ring', 'ring'], ['Pinky', 'pinky']];
for (const [side, s] of [['Left', 'l'], ['Right', 'r']]) {
  Object.assign(MAP, {
    [`${side}Shoulder`]: `clavicle_${s}`, [`${side}Arm`]: `upperarm_${s}`, [`${side}ForeArm`]: `lowerarm_${s}`, [`${side}Hand`]: `hand_${s}`,
  });
  for (const [m, k] of FINGERS) for (let i = 1; i <= 4; i++) MAP[`${side}Hand${m}${i}`] = i < 4 ? `${k}_0${i}_${s}` : `${k}_04_leaf_${s}`;
  Object.assign(MAP, {
    [`${side}UpLeg`]: `thigh_${s}`, [`${side}Leg`]: `calf_${s}`, [`${side}Foot`]: `foot_${s}`,
    [`${side}ToeBase`]: `ball_${s}`, [`${side}Toe_End`]: `ball_leaf_${s}`,
  });
}
export const KIT_TO_MIXAMO = Object.fromEntries(Object.entries(MAP).map(([a, b]) => [b, a]));
// The child each bone points at, used to line the two rigs' rest poses up (T-pose vs A-pose).
const CHILD = {
  Hips: 'Spine', Spine: 'Spine1', Spine1: 'Spine2', Spine2: 'Neck', Neck: 'Head',
  ...Object.fromEntries(['Left', 'Right'].flatMap(s => [
    [`${s}Shoulder`, `${s}Arm`], [`${s}Arm`, `${s}ForeArm`], [`${s}ForeArm`, `${s}Hand`], [`${s}Hand`, `${s}HandMiddle1`],
    ...FINGERS.flatMap(([m]) => [1, 2, 3].map(i => [`${s}Hand${m}${i}`, `${s}Hand${m}${i + 1}`])),
    [`${s}UpLeg`, `${s}Leg`], [`${s}Leg`, `${s}Foot`], [`${s}Foot`, `${s}ToeBase`], [`${s}ToeBase`, `${s}Toe_End`],
  ])),
};

const loaded = new Map();
const texLoader = new THREE.TextureLoader();
function texture(name) {
  if (!loaded.has(name)) {
    const t = texLoader.load(`${TEX}${name}.jpg`);
    t.colorSpace = THREE.SRGBColorSpace; t.flipY = true;
    loaded.set(name, t);
  }
  return loaded.get(name);
}
const images = new Map();
const image = name => images.get(name) ?? images.set(name, new Promise((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = `${TEX}${name}.jpg`;
})).get(name);

// The kit paints its fight shorts grey (dark grey or light grey, depending on the skin texture) and skin is
// never grey: repaint the grey pixels in the chosen colour, keeping the cloth's shading. The hem fades from
// grey into skin, so the mask is soft (full below saturation 0.08, none above 0.22) and grown by a pixel,
// or the half-grey fringe keeps its pale colour and the hem looks torn.
// The skin is repainted too: each channel is scaled so the average skin colour becomes the tone's, which keeps
// the painted muscle shading but drops the kit's orange. Returns the texture and the shorts mask (0..1 per pixel).
const SHORTS_MASK = [0.08, 0.22];
async function skinTexture(name, shortsHex, skinHex) {
  const img = await image(name);
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data, col = new THREE.Color(shortsHex);
  const [r0, g0, b0] = [col.r, col.g, col.b].map(v => v * 255);
  const tone = new THREE.Color(skinHex), avg = [0, 0, 0];
  let skinN = 0; // skin is never grey: average the clearly coloured pixels
  const sat = i => { const max = Math.max(p[i], p[i + 1], p[i + 2]); return max > 0 ? (max - Math.min(p[i], p[i + 1], p[i + 2])) / max : 1; };
  let ref = 0, n = 0; // the cloth's typical brightness, so light and dark textures shade the same way
  for (let i = 0; i < p.length; i += 64) {
    if (sat(i) < 0.12) { ref += Math.max(p[i], p[i + 1], p[i + 2]); n++; } else if (sat(i) > 0.25) { for (let k = 0; k < 3; k++) avg[k] += p[i + k]; skinN++; }
  }
  ref = ref / Math.max(1, n) || 1;
  const want = tone.getRGB({}, THREE.SRGBColorSpace); // the canvas holds sRGB bytes
  const gain = [want.r, want.g, want.b].map((v, k) => (v * 255 * Math.max(1, skinN)) / Math.max(1, avg[k]));
  const w = c.width, h = c.height, soft = new Float32Array(w * h), mask = new Float32Array(w * h);
  for (let j = 0; j < w * h; j++) soft[j] = 1 - THREE.MathUtils.smoothstep(sat(j * 4), SHORTS_MASK[0], SHORTS_MASK[1]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { // grow by one pixel
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) m = Math.max(m, soft[yy * w + xx]);
    }
    mask[y * w + x] = m;
  }
  for (let j = 0; j < w * h; j++) {
    const m = mask[j], i = j * 4;
    const k = Math.max(p[i], p[i + 1], p[i + 2]) / ref;
    const sr = Math.min(255, p[i] * gain[0]), sg = Math.min(255, p[i + 1] * gain[1]), sb = Math.min(255, p[i + 2] * gain[2]);
    p[i] = sr + (Math.min(255, r0 * k) - sr) * m; p[i + 1] = sg + (Math.min(255, g0 * k) - sg) * m; p[i + 2] = sb + (Math.min(255, b0 * k) - sb) * m;
  }
  g.putImageData(d, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return { map: tex, shorts: mask, w, h };
}

const boneName = b => b.name.replace(/^.*:/, '');
// Clothes are modelled tight to the skin; push them out along their normals so the body can't poke through
// when limbs bend or get bulked up. metres: world distance at the file's own scale.
function inflate(mesh, metres) {
  mesh.updateWorldMatrix(true, false);
  const d = metres / mesh.getWorldScale(new THREE.Vector3()).x;
  const pos = mesh.geometry.attributes.position, nrm = mesh.geometry.attributes.normal;
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) + nrm.getX(i) * d, pos.getY(i) + nrm.getY(i) * d, pos.getZ(i) + nrm.getZ(i) * d);
  pos.needsUpdate = true;
}
const material = (map, tint = '#ffffff', extra = {}) => new THREE.MeshStandardMaterial({ map, color: tint, roughness: 0.8, ...extra });

// Load the visible body for one fighter config. Returns the body object (kit skeleton) and its bones by name.
export async function loadBody(loader, cfg) {
  const body = cfg.body === 'Female' ? 'Female' : 'Male';
  const tone = SKIN_TONES[cfg.skinTone] ?? SKIN_TONES.Tan;
  const hair = HAIRSTYLES[cfg.hair] ?? null, outfit = OUTFITS[cfg.outfit] ?? null;
  const files = [`base/Superhero_${body}_FullBody`];
  if (hair) files.push(`hair/Hair_${hair}`);
  if (cfg.beard && body === 'Male') files.push('hair/Hair_Beard');
  if (outfit) for (const p of outfit.parts) files.push(`outfits/${body}_${outfit.set}_${p === 'Feet' ? FEET[`${body}_${outfit.set}`] : p}`);
  const [main, ...extras] = await Promise.all(files.map(f => loader.loadAsync(`${PARTS}${f}.fbx`)));
  const skinName = `${body}_${tone.tex}`, skin = await skinTexture(skinName, cfg.shorts ?? '#1a1a1a', tone.skin);

  // The kit's FBX can hold more than one copy of the skeleton: take the bones the body mesh really uses,
  // and attach every other piece (eyes, brows, hair, clothes) to those same bones by name.
  const meshes = [];
  for (const part of [main, ...extras]) part.traverse(o => o.isSkinnedMesh && meshes.push(o));
  const size = m => m.geometry.attributes.position.count;
  const bodyMesh = meshes.filter(m => m.parent && main.getObjectById(m.id)).reduce((a, m) => (size(m) > size(a) ? m : a));
  const bones = Object.fromEntries(bodyMesh.skeleton.bones.map(b => [boneName(b), b]));
  const hairMat = material(texture('Hair_1'), cfg.hairColor ?? HAIR_COLORS.Brown, { side: THREE.DoubleSide });
  const skinMat = skinMaterial({ ...skin, img: await image(skinName), mesh: bodyMesh, bones });
  skinMat.userData.shortsMask = { mask: skin.shorts, w: skin.w, h: skin.h }; // where the kit paints its shorts, for hidePaintedShorts
  const dress = (mesh, isMain) => {
    mesh.castShadow = true; mesh.frustumCulled = false;
    const name = [mesh.material].flat()[0]?.name ?? '';
    // The brows share the eyes' material in the kit, whose texture draws them pink: give them the hair colour.
    if (/Hair|Brow|Beard/i.test(name) || /Brow/i.test(mesh.name)) mesh.material = hairMat;
    else if (/Eye/i.test(name)) mesh.material = material(texture('Eyes'));
    else if (isMain) { mesh.material = mesh === bodyMesh ? skinMat : material(skin.map); mesh.receiveShadow = mesh === bodyMesh; }
    else { mesh.material = material(texture(outfit.tex)); inflate(mesh, 0.015); }
  };
  const mainMeshes = new Set();
  main.traverse(o => o.isSkinnedMesh && mainMeshes.add(o));
  for (const o of meshes) {
    if (o !== bodyMesh) o.bind(new THREE.Skeleton(o.skeleton.bones.map(b => bones[boneName(b)] ?? b), o.skeleton.boneInverses), o.bindMatrix);
    dress(o, mainMeshes.has(o));
    if (!mainMeshes.has(o)) main.add(o);
  }
  for (const k of Object.values(MAP)) if (!bones[k]) throw new Error(`${files[0]}: missing bone ${k}`);
  return { obj: main, bones, mesh: bodyMesh };
}

// Link the driver (Mixamo) rig to the body (kit) rig. Both must be in their bind pose and placed in the world
// (same root) when this runs, and it must run before anything measures the driver (clips, reach, foot height).
export function bindRetarget(src, dst) {
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  const mapped = Object.entries(MAP).filter(([s, d]) => src[s] && dst[d]);
  src.Hips.position.copy(src.Hips.parent.worldToLocal(dst.pelvis.getWorldPosition(a)));
  src.Hips.updateMatrixWorld(true);
  // Rotation offsets: dstWorld = srcWorld * K, with K = srcRest⁻¹ · align · dstRest, where align turns each kit
  // bone to point the way the driver's does in its rest pose (T-pose vs the kit's A-pose).
  const pairs = mapped.map(([s, d]) => {
    const srcRest = src[s].getWorldQuaternion(new THREE.Quaternion()), dstRest = dst[d].getWorldQuaternion(new THREE.Quaternion());
    const align = new THREE.Quaternion(), child = CHILD[s];
    if (child && src[child] && dst[MAP[child]]) {
      const kitDir = dst[MAP[child]].getWorldPosition(new THREE.Vector3()).sub(dst[d].getWorldPosition(b)).normalize();
      const rigDir = src[child].getWorldPosition(new THREE.Vector3()).sub(src[s].getWorldPosition(b)).normalize();
      align.setFromUnitVectors(kitDir, rigDir);
    }
    return { src: src[s], dst: dst[d], K: srcRest.clone().invert().multiply(align).multiply(dstRest) };
  });
  const r = { pairs, hipsSrc: src.Hips, hipsDst: dst.pelvis, done: new Set() };
  // retarget's quick path needs every driver bone under the driver's hips, each body bone once, and parents before their
  // children; any other rig keeps the walking path.
  const under = o => { while (o && o !== r.hipsSrc) o = o.parent; return !!o; };
  const order = new Map(pairs.map((p, i) => [p.dst, i]));
  r.quick = order.size === pairs.length && pairs.every((p, i) => {
    if (!under(p.src)) return false;
    for (let o = p.dst.parent; o; o = o.parent) if ((order.get(o) ?? -1) > i) return false;
    return true;
  });
  // Pose the body like the driver's rest pose, then give the driver the body's proportions, measured in that
  // shared pose: each bone along a limb gets the body's length (keeping its direction, so the clips, which only
  // rotate bones, pose it the same), and each limb's attachment point (shoulder, thigh, finger base) moves to
  // exactly where the body has it. After this, copying rotations alone lines every joint up.
  retarget(r);
  const parentOf = new Map(mapped.map(([s]) => [src[s], s]));
  for (const [s, d] of mapped) {
    const p = parentOf.get(src[s].parent);
    if (!p) continue;
    if (CHILD[p] === s) {
      const want = dst[d].getWorldPosition(a).distanceTo(dst[MAP[p]].getWorldPosition(b));
      const have = src[s].getWorldPosition(a).distanceTo(src[p].getWorldPosition(b));
      if (have > 1e-6) src[s].position.multiplyScalar(want / have);
    } else {
      src[s].position.copy(src[s].parent.worldToLocal(dst[d].getWorldPosition(a)));
    }
    src[s].updateMatrixWorld(true);
  }
  return r;
}

const _w = new THREE.Quaternion(), _p = new THREE.Quaternion(), _v = new THREE.Vector3(), _t = new THREE.Vector3(), _s = new THREE.Vector3();
// Brings `o` and its parents up to date, stopping at `stop` or at the first one already done this pass.
function fresh(o, done, stop) {
  if (!o || o === stop || done.has(o)) return;
  fresh(o.parent, done, stop);
  o.updateWorldMatrix(false, false);
  done.add(o);
}
// Copy the driver's current pose onto the visible body (parents first, so each bone sees its parent's new pose).
// The same matrices getWorldQuaternion would make, made once: the driver is only read here, so one pass brings all of it
// up to date, and on the body each parent is brought up to date only back to the first bone already done this pass,
// instead of walking to the root for every bone.
export function retarget(r) {
  if (!r.quick) return retargetWalking(r);
  const done = r.done, stop = r.hipsDst.parent;
  stop.updateWorldMatrix(true, false);
  r.hipsSrc.updateWorldMatrix(true, true);
  r.hipsDst.position.copy(stop.worldToLocal(_v.setFromMatrixPosition(r.hipsSrc.matrixWorld)));
  done.clear();
  for (const { src, dst, K } of r.pairs) {
    src.matrixWorld.decompose(_t, _w, _s); _w.multiply(K);
    fresh(dst.parent, done, stop);
    dst.parent.matrixWorld.decompose(_t, _p, _s);
    dst.quaternion.copy(_p.invert().multiply(_w));
    dst.updateWorldMatrix(false, false);
    done.add(dst);
  }
  finish(r.hipsDst, done);
}
// Then the bones no pair moved (twist and end bones), and everything under them; the ones done above are already current.
function finish(o, done) {
  if (!done.has(o)) return o.updateWorldMatrix(false, true, true);
  for (const c of o.children) finish(c, done);
}
// retarget as it was, for a rig the quick path cannot take (see bindRetarget): each read walks up every parent.
function retargetWalking(r) {
  r.hipsDst.parent.updateWorldMatrix(true, false);
  r.hipsDst.position.copy(r.hipsDst.parent.worldToLocal(r.hipsSrc.getWorldPosition(_v)));
  for (const { src, dst, K } of r.pairs) {
    src.getWorldQuaternion(_w).multiply(K);
    dst.parent.getWorldQuaternion(_p);
    dst.quaternion.copy(_p.invert().multiply(_w));
    dst.updateWorldMatrix(false, false);
  }
  r.hipsDst.updateWorldMatrix(false, true);
}
