// The private rig helpers of the fight, copied so the gym can show a fighter that stands on its own (Plan B of
// docs/UI-GYM-HUB.md 6.3). The fight module keeps these to itself: it loads one fight at a time, and nothing outside it
// can build a fighter. Every block below is a verbatim copy of the block of the same name in the file named above it,
// and tools/tests/gym-rig-parity.test.mjs compares each with its original (whitespace aside) and builds a fighter both
// ways to compare the fitted clips, so a change gameplay makes to the original fails that test until it is copied here.
//
// When gameplay exports these from src/characters/rig-kit.js (Plan A, open question Q3), this file and its two tests
// go, and gym-fighter.js imports them from there.
//
// skinTexture (src/characters/base-character.js) is not copied: a skin or shorts preview rebuilds the body through
// loadBody, which repaints the skin canvas itself, instead of repainting the canvas in place (docs/UI-GYM-HUB.md 9.7).
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { leatherNormalMap } from '../../characters/leather.js';
import { curlFist, gloveGeometry, handFrame } from '../../characters/glove.js';
import { retarget } from '../../characters/base-character.js';

// ---- src/gameplay/fight.js: V, WEIGHTS, modelFolder, BULK ----
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
// bulk = how much of BULK's muscle is applied; kg is the weight at 180 cm (scales with height²).
const WEIGHTS = {
  Lightweight: { bulk: 0.3, kg: 68 },
  Middleweight: { bulk: 0.55, kg: 84 },
  Heavyweight: { bulk: 0.9, kg: 108 },
};
const modelFolder = m => (m.includes('Female') ? 'female' : m.includes('Killer') ? 'killer' : 'male');

// Extra thickness per bone at full bulk: pushes the mesh out radially from each bone. Kept lean on the
// traps, delts and neck (fighters, not bodybuilders); the weight classes still read apart.
const BULK = {
  Spine: 1.08, Spine1: 1.12, Spine2: 1.12, Neck: 1.1, LeftShoulder: 1.05, RightShoulder: 1.05,
  LeftArm: 1.25, RightArm: 1.25, LeftForeArm: 1.2, RightForeArm: 1.2,
  LeftUpLeg: 1.25, RightUpLeg: 1.25, LeftLeg: 1.2, RightLeg: 1.2,
};

// ---- src/gameplay/fight.js: the loader ----
// The same loader the fight uses, with the asset folder found from this file.
export const ASSETS = new URL('../../../assets/', import.meta.url).href;
// The FBX files embed texture paths from the artist's PC; point them at our texture folder instead.
const manager = new THREE.LoadingManager();
// The kit's own maps (T_*) are replaced in code, so skip downloading them.
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
manager.setURLModifier(url => {
  if (!/\.(png|jpe?g|tga)$/i.test(url)) return url;
  const file = decodeURIComponent(url).split(/[\/]/).pop();
  return file.startsWith('T_') ? BLANK : `${ASSETS}textures/characters/${file}`;
});
const loader = new FBXLoader(manager);
export { loader };

// ---- src/gameplay/fight.js: boneKey, bulkUp, fitClip ----
const boneKey = b => b.name.replace(/^mixamorig:?/, '');

// Thicken the mesh in bind pose: each vertex moves away from the bones it is skinned to.
function bulkUp(mesh, amount, key = boneKey) {
  const { bones, boneInverses } = mesh.skeleton;
  const bindPos = boneInverses.map(m => V().setFromMatrixPosition(m.clone().invert()));
  const segs = bones.map((b, i) => {
    const f = BULK[key(b)];
    if (!f) return null;
    const ci = bones.findIndex(c => c.parent === b);
    return { line: new THREE.Line3(bindPos[i], ci >= 0 ? bindPos[ci] : bindPos[i]), f: (f - 1) * amount };
  });
  const pos = mesh.geometry.attributes.position, si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
  const v = V(), q = V(), disp = V();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix);
    disp.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const w = sw.getComponent(i, j), s = segs[si.getComponent(i, j)];
      if (!w || !s) continue;
      s.line.closestPointToPoint(v, true, q);
      disp.addScaledVector(q.subVectors(v, q), s.f * w);
    }
    v.add(disp).applyMatrix4(mesh.bindMatrixInverse);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  mesh.geometry.computeBoundingBox(); mesh.geometry.computeBoundingSphere();
}

// Fit a shared clip to one character: keep bone rotations, scale hip height to this character's legs,
// and pin the hips in place (the game moves fighters itself) unless the clip needs its root motion.
function fitClip(clip, hipsName, hipScale, keepTravel) {
  const tracks = [];
  for (const t of clip.tracks) {
    if (t.name.endsWith('.scale')) continue;
    if (t.name.endsWith('.position')) {
      if (!t.name.startsWith(`${hipsName}.`)) continue;
      const tr = t.clone(), v = tr.values, x0 = v[0], z0 = v[2];
      for (let i = 0; i < v.length; i += 3) {
        v[i] = (keepTravel ? v[i] - x0 : 0) * hipScale;
        v[i + 1] *= hipScale;
        v[i + 2] = (keepTravel ? v[i + 2] - z0 : 0) * hipScale;
      }
      tracks.push(tr);
    } else tracks.push(t);
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

// ---- src/gameplay/fight.js: the gloves ----
// A hand of the driver rig as glove.js reads it: the wrist and the finger and thumb bones.
const CAP = { index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Pinky' };
function handOf(bones, side) {
  return { left: side === 'Left', wrist: bones[`${side}Hand`], finger: (n, k) => bones[`${side}Hand${CAP[n]}${k}`], thumb: k => bones[`${side}HandThumb${k}`] };
}
// Where the striking point sits, in hand lengths from the wrist along the hand: on the knuckles. It was 0.75 with a
// 7 cm sphere; the sphere is now 5.5 cm (hitboxes.js), so it moves forward by the 1.5 cm it lost to keep the same reach.
const FIST_POINT = 0.91;
function buildGloves(look, bones, color) {
  const { leather, strapMat } = gloveMaterials(color);
  const body = look.mesh, mesh = new THREE.SkinnedMesh(gloveGeometry(body), [leather, strapMat]);
  mesh.position.copy(body.position); mesh.quaternion.copy(body.quaternion); mesh.scale.copy(body.scale);
  body.parent.add(mesh);
  mesh.bind(body.skeleton, body.bindMatrix);
  mesh.castShadow = true; mesh.frustumCulled = false;
  // The striker point (hitboxes: centre of the striking surface) rides the driver rig's hand.
  const fists = {};
  for (const side of ['Left', 'Right']) {
    const h = handFrame(handOf(bones, side)), hand = bones[`${side}Hand`];
    fists[side] = new THREE.Object3D();
    fists[side].position.copy(hand.worldToLocal(h.wrist.clone().addScaledVector(h.back, 0.08 * h.len).addScaledVector(h.fwd, FIST_POINT * h.len)));
    hand.add(fists[side]);
  }
  return { mesh, fists };
}
// Leather: semi-gloss with a pebbled grain and a soft sheen on the edges; the strap is a matte contrast colour.
// Shared by every glove of the same colour.
const gloveMats = new Map();
function gloveMaterials(color) {
  if (gloveMats.has(color)) return gloveMats.get(color);
  const grain = leatherNormalMap().clone(); grain.repeat.set(3, 3); grain.needsUpdate = true;
  const c = new THREE.Color(color), light = c.getHSL({}).l > 0.5;
  const leather = new THREE.MeshPhysicalMaterial({
    color, roughness: light ? 0.5 : 0.46, normalMap: grain, normalScale: new THREE.Vector2(0.35, 0.35),
    sheen: 0.3, sheenRoughness: 0.45, sheenColor: c.clone().lerp(new THREE.Color(0xffffff), 0.35), clearcoat: 0.12, clearcoatRoughness: 0.35,
  });
  const strapMat = new THREE.MeshStandardMaterial({ color: light ? 0x161616 : 0xf0f0f0, roughness: 0.75, normalMap: grain, normalScale: new THREE.Vector2(0.2, 0.2) });
  const mats = { leather, strapMat };
  gloveMats.set(color, mats);
  return mats;
}

// ---- src/gameplay/fight.js: the hip-scale solve inside buildFighter ----
// The clips were recorded on another body: this scales their hip height until the lowest sole rests on the floor while
// the fight's own idle stance plays. The gym solves with that same clip (clips.idle is Fighting_Idle), so its fighter's
// feet are at the same height as in the fight. The lines between the braces are the fight's, unchanged.
export function solveHipScale({ obj, root, bones, clips, sole, soleLift, retargeter, vertexY }) {
  const hipsName = bones.Hips.name;
  const idleHips = clips.idle.tracks.find(t => t.name === `${hipsName}.position`);
  let hipScale = idleHips ? bones.Hips.position.y / idleHips.values[1] : 1;
  // The clips were recorded on another body, so that hip height leaves this body's feet in the air:
  // play the idle stance and scale the hip height until the lowest sole rests on the canvas.
  {
    const m = new THREE.AnimationMixer(obj), a = m.clipAction(fitClip(clips.idle, hipsName, hipScale, false)).play();
    const base = obj.getWorldPosition(V()).y;
    let low = Infinity, hipY = 0;
    for (let i = 0; i <= 10; i++) {
      a.time = (clips.idle.duration * i) / 10; m.update(0); root.updateMatrixWorld(true); retarget(retargeter);
      const y = sole.reduce((lo, v) => Math.min(lo, vertexY(v)), Infinity);
      if (y < low) { low = y; hipY = bones.Hips.getWorldPosition(V()).y - base; }
    }
    m.stopAllAction(); m.uncacheRoot(obj);
    hipScale *= (hipY - (low - soleLift)) / hipY;
  }
  return hipScale;
}

// ---- Not copied: what the gym adds around the copies ----

/** Frees the glove leather and strap materials (and the grain map each one holds); the next fighter makes them again. */
export function disposeGloveMaterials() {
  for (const { leather, strapMat } of gloveMats.values()) {
    leather.normalMap?.dispose();
    leather.dispose();
    strapMat.dispose();
  }
  gloveMats.clear();
}

// The shipped FBX files make three.js say three harmless things about every file it reads (an extra skinning weight, a
// Z-up scene, a shininess map it skips), and the skin and shorts code reads a canvas back twice, which Chrome answers
// with a note about willReadFrequently. The fight shows the same notes when it loads. The gym loads in the background
// of a page whose console is meant to stay clean, so while a gym load is in flight those few messages are dropped and
// new 2d canvases are made read-friendly. Nothing else is touched, and both are put back when the last load ends.
const NOISE = /^THREE\.FBXLoader: (Vertex has more than 4 skinning weights|You are loading an asset with a Z-UP|%s map is not supported)/;
let quiet = 0;
let realWarn = null;
let realContext = null;
export async function quietly(task) {
  if (quiet++ === 0) {
    realWarn = console.warn;
    console.warn = (...args) => { if (!NOISE.test(String(args[0]))) realWarn.apply(console, args); };
    if (typeof HTMLCanvasElement !== 'undefined' && HTMLCanvasElement.prototype.getContext) {
      realContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function getContext(type, options) {
        return realContext.call(this, type, type === '2d' && options === undefined ? { willReadFrequently: true } : options);
      };
    }
  }
  try {
    return await task();
  } finally {
    if (--quiet === 0) {
      console.warn = realWarn;
      if (realContext) HTMLCanvasElement.prototype.getContext = realContext;
      realContext = null;
    }
  }
}

/** The first animation of an FBX clip file under assets/animations/, e.g. 'stance/Warming_Up'. */
export async function loadClip(path) {
  const fbx = await loader.loadAsync(`${ASSETS}animations/${path}.fbx`);
  if (!fbx.animations[0]) throw new Error(`${path}: no animation in file`);
  return fbx.animations[0];
}

/** Both hands of the driver rig closed into the fist the gloves are built for, as the fight does every frame. */
export function closeFists(bones) {
  curlFist(handOf(bones, 'Left'));
  curlFist(handOf(bones, 'Right'));
}

export {
  V, WEIGHTS, modelFolder, boneKey, bulkUp, fitClip, buildGloves, gloveMaterials,
};
