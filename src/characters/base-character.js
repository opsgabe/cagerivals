// Fighter bodies from the Quaternius Universal Base Characters kit (CC0), with its hair and outfit parts.
// The kit uses an Unreal-style skeleton, while every animation, IK chain and hitbox in the game is built
// for Mixamo bone names. So each fighter keeps a hidden Mixamo rig that does all the moving, and the
// visible body copies that rig's pose every frame (retarget()).
import * as THREE from 'three';

const ASSETS = new URL('../../assets/', import.meta.url).href;
const PARTS = `${ASSETS}models/characters/`;
const TEX = `${ASSETS}textures/characters/base/`;

// Customisation choices, shown by the menu. Values are what createFight's fighter configs take.
export const BODIES = ['Male', 'Female'];
// skin: which base texture, tint: multiplied over it.
export const SKIN_TONES = {
  Light: { tex: 'Light', tint: '#ffffff' }, Tan: { tex: 'Light', tint: '#f6e0cc' },
  Olive: { tex: 'Dark', tint: '#fff1e2' }, Brown: { tex: 'Dark', tint: '#ffffff' }, Dark: { tex: 'Dark', tint: '#b8988a' },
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

// Mixamo bone → kit bone. (The kit's FBX hands have no finger bones; the gloves cover them.)
const MAP = {
  Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03', Neck: 'neck_01', Head: 'Head',
};
for (const [side, s] of [['Left', 'l'], ['Right', 'r']]) {
  Object.assign(MAP, {
    [`${side}Shoulder`]: `clavicle_${s}`, [`${side}Arm`]: `upperarm_${s}`, [`${side}ForeArm`]: `lowerarm_${s}`, [`${side}Hand`]: `hand_${s}`,
    [`${side}UpLeg`]: `thigh_${s}`, [`${side}Leg`]: `calf_${s}`, [`${side}Foot`]: `foot_${s}`, [`${side}ToeBase`]: `ball_${s}`,
  });
}
export const KIT_TO_MIXAMO = Object.fromEntries(Object.entries(MAP).map(([a, b]) => [b, a]));
// The child each bone points at, used to line the two rigs' rest poses up (T-pose vs A-pose).
const CHILD = {
  Hips: 'Spine', Spine: 'Spine1', Spine1: 'Spine2', Spine2: 'Neck', Neck: 'Head',
  ...Object.fromEntries(['Left', 'Right'].flatMap(s => [
    [`${s}Shoulder`, `${s}Arm`], [`${s}Arm`, `${s}ForeArm`], [`${s}ForeArm`, `${s}Hand`], [`${s}Hand`, `${s}HandMiddle1`],
    [`${s}UpLeg`, `${s}Leg`], [`${s}Leg`, `${s}Foot`], [`${s}Foot`, `${s}ToeBase`],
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
// never grey: repaint the grey pixels in the chosen colour, keeping the cloth's shading.
async function skinTexture(name, shortsHex) {
  const img = await image(name);
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data, col = new THREE.Color(shortsHex);
  const [r0, g0, b0] = [col.r, col.g, col.b].map(v => v * 255);
  let ref = 0, n = 0; // the cloth's typical brightness, so light and dark textures shade the same way
  const grey = i => { const max = Math.max(p[i], p[i + 1], p[i + 2]); return max > 0 && (max - Math.min(p[i], p[i + 1], p[i + 2])) / max < 0.12; };
  for (let i = 0; i < p.length; i += 64) if (grey(i)) { ref += Math.max(p[i], p[i + 1], p[i + 2]); n++; }
  ref = ref / Math.max(1, n) || 1;
  for (let i = 0; i < p.length; i += 4) {
    if (!grey(i)) continue;
    const k = Math.max(p[i], p[i + 1], p[i + 2]) / ref;
    p[i] = Math.min(255, r0 * k); p[i + 1] = Math.min(255, g0 * k); p[i + 2] = Math.min(255, b0 * k);
  }
  g.putImageData(d, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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
  const skinMap = await skinTexture(`${body}_${tone.tex}`, cfg.shorts ?? '#1a1a1a');

  // The kit's FBX can hold more than one copy of the skeleton: take the bones the body mesh really uses,
  // and attach every other piece (eyes, brows, hair, clothes) to those same bones by name.
  const meshes = [];
  for (const part of [main, ...extras]) part.traverse(o => o.isSkinnedMesh && meshes.push(o));
  const size = m => m.geometry.attributes.position.count;
  const bodyMesh = meshes.filter(m => m.parent && main.getObjectById(m.id)).reduce((a, m) => (size(m) > size(a) ? m : a));
  const bones = Object.fromEntries(bodyMesh.skeleton.bones.map(b => [boneName(b), b]));
  const hairMat = material(texture('Hair_1'), cfg.hairColor ?? HAIR_COLORS.Brown, { side: THREE.DoubleSide });
  const dress = (mesh, isMain) => {
    mesh.castShadow = true; mesh.frustumCulled = false;
    const name = [mesh.material].flat()[0]?.name ?? '';
    if (/Eye/i.test(name)) mesh.material = material(texture('Eyes'));
    else if (/Hair|Brow|Beard/i.test(name)) mesh.material = hairMat;
    else if (isMain) mesh.material = material(skinMap, tone.tint);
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
  // The kit's hands are open and have no finger bones: shrink them so the gloves cover them.
  for (const s of ['l', 'r']) bones[`hand_${s}`].scale.setScalar(0.45);
  return { obj: main, bones };
}

// Rest-pose offsets from the driver (Mixamo) rig to the body (kit) rig. Both must be in their bind pose and
// placed in the world (same root) when this runs.
export function bindRetarget(src, dst) {
  const pairs = [];
  const q = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (const [s, d] of Object.entries(MAP)) {
    if (!src[s] || !dst[d]) continue;
    const srcRest = src[s].getWorldQuaternion(new THREE.Quaternion()), dstRest = dst[d].getWorldQuaternion(new THREE.Quaternion());
    const align = new THREE.Quaternion();
    const child = CHILD[s];
    if (child && src[child] && dst[MAP[child]]) {
      a.subVectors(dst[MAP[child]].getWorldPosition(a), dst[d].getWorldPosition(b)).normalize();
      const sd = src[child].getWorldPosition(new THREE.Vector3()).sub(src[s].getWorldPosition(b)).normalize();
      align.setFromUnitVectors(a, sd);
    }
    // dstWorld = srcWorld * K, where K = srcRest⁻¹ · align · dstRest
    const K = srcRest.clone().invert().multiply(align).multiply(dstRest);
    pairs.push({ src: src[s], dst: dst[d], K });
  }
  return { pairs, hipsSrc: src.Hips, hipsDst: dst.pelvis, q };
}

const _w = new THREE.Quaternion(), _p = new THREE.Quaternion(), _v = new THREE.Vector3();
// Copy the driver's current pose onto the visible body (parents first, so each bone sees its parent's new pose).
export function retarget(r) {
  r.hipsDst.parent.updateWorldMatrix(true, false);
  r.hipsDst.position.copy(r.hipsDst.parent.worldToLocal(r.hipsSrc.getWorldPosition(_v)));
  for (const { src, dst, K } of r.pairs) {
    src.getWorldQuaternion(_w).multiply(K);
    dst.parent.getWorldQuaternion(_p);
    dst.quaternion.copy(_p.invert().multiply(_w));
    // Put each joint where the driver's is, stretching the kit's limbs to the driver's proportions,
    // so gloves, IK targets and hitboxes all line up with what you see.
    dst.position.copy(dst.parent.worldToLocal(src.getWorldPosition(_v)));
    dst.updateWorldMatrix(false, false);
  }
  r.hipsDst.updateWorldMatrix(false, true);
}
