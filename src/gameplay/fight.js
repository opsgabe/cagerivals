import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { loadClipPack } from '../characters/clip-pack.js';
import { fetchBuffer, loadImage } from '../characters/asset-cache.js';
import { FootPlanter, lookAt, rotateWorld, twoBoneIK } from '../characters/ik.js';
import { STRIKERS, createDebug, strikerPosition, sweepStrike, updateDebug } from './hitboxes.js';
import { Ragdoll } from '../characters/ragdoll.js';
import * as sfx from '../audio/audio.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const smoothstep = THREE.MathUtils.smoothstep;

// ---------- Roster & customization ----------
const MODELS = [
  ...[33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45].map(n => `Character_Male_${n}`),
  'Character_Sheriff_N', 'Character_Sheriff_N_01',
  'Character_Killer_08', 'Character_Killer_09', 'Character_Killer_10',
  ...[34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46].map(n => `Character_${n}_Female`),
];
const SKINS = { Light: '#f1c9a5', Tan: '#d6a173', Olive: '#b98a5e', Brown: '#8d5a3b', Dark: '#5a3825' };
const COLORS = { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3' };
const HEIGHTS = { 'Short (172 cm)': '1.72', 'Average (180 cm)': '1.80', 'Tall (190 cm)': '1.90' };
// bulk = how much of BULK's muscle is applied; kg is the weight at 180 cm (scales with height²).
const WEIGHTS = {
  Lightweight: { bulk: 0.3, kg: 68 },
  Middleweight: { bulk: 0.55, kg: 84 },
  Heavyweight: { bulk: 0.9, kg: 108 },
};
const label = m => m.replace('Character_', '').replace(/_/g, ' ');
const modelFolder = m => (m.includes('Female') ? 'female' : m.includes('Killer') ? 'killer' : 'male');

// Extra thickness per bone at full bulk: pushes the mesh out radially from each bone.
const BULK = {
  Spine: 1.15, Spine1: 1.3, Spine2: 1.38, Neck: 1.5, LeftShoulder: 1.3, RightShoulder: 1.3,
  LeftArm: 1.5, RightArm: 1.5, LeftForeArm: 1.35, RightForeArm: 1.35,
  LeftUpLeg: 1.25, RightUpLeg: 1.25, LeftLeg: 1.2, RightLeg: 1.2,
};

// ---------- Animation clips (assets/animations/<folder>/<file>.fbx) ----------
const CLIPS = {
  idle: 'stance/Fighting_Idle', block: 'block/Standing_Block_Idle',
  stepFwd: 'footwork/Walking_14', stepBack: 'footwork/Step_Backward_3',
  stepLeft: 'footwork/Medium_Left_Side_Step', stepRight: 'footwork/Medium_Right_Side_Step',
  runFwd: 'footwork/Standing_Sprint_Forward', runBack: 'footwork/Unarmed_Run_Back',
  runLeft: 'footwork/Standing_Run_Left', runRight: 'footwork/Standing_Run_Right_2',
  jab: 'punch/Lead_Jab', cross: 'punch/Cross_Punch', hook: 'punch/Hook', uppercut: 'punch/Uppercut',
  rearHook: 'punch/Right_Hook', overhand: 'punch/Hook_Punch',
  leadElbow: 'punch/Jab_To_Elbow_Punch', rearElbow: 'punch/Illegal_Elbow_Punch', // lead: only the elbow part plays
  knee: 'kick/Illegal_Knee', leadKnee: 'kick/Knee_Kick_Lead',
  bodyKick: 'kick/Roundhouse_Kick', headKick: 'kick/Mma_Kick_2', lowKick: 'kick/Mma_Kick_5',
  frontKick: 'kick/Pontera', spinKick: 'kick/Mma_Kick',
  hitHead: 'hit/Head_Hit', hitHeadLight: 'hit/Light_Hit_To_Head', hitHeadHeavy: 'hit/Big_Hit_To_Head',
  hitBody: 'hit/Hit_To_Body', hitStomach: 'hit/Stomach_Hit', blockHit: 'block/Standing_Block_React_Large',
  ko: 'ko/Knocked_Out', win: 'stance/Victory',
  knockdown: 'ko/Falling_Back_Death', // ends on the back, which is the pose getUp starts from
  tdAtt: 'grapple/Double_Leg_Takedown_-_Attacker', tdVic: 'grapple/Double_Leg_Takedown_-_Victim',
  getUp: 'getup/Getting_Up', standUp: 'getup/Stand_Up',
};
// Footwork clips move the fighter by the distance their own steps travel (root motion), so feet never slide.
const LOCO = ['stepFwd', 'stepBack', 'stepLeft', 'stepRight', 'runFwd', 'runBack', 'runLeft', 'runRight'];
const RUN_OF = { stepFwd: 'runFwd', stepBack: 'runBack', stepLeft: 'runLeft', stepRight: 'runRight' };
const LOOPING = new Set(['idle', 'block', 'win', ...LOCO]);
const ROOT_MOTION = new Set(['tdAtt', 'tdVic']); // paired clips keep their travel so attacker and victim line up

// Strikes: hit = seconds until it lands, dur = when control returns. The clip plays at STRIKE_SPEED
// and starts part-way in, so the measured moment of full extension of `limb` lands at `hit`.
const STRIKE_SPEED = 1.5;
const TARGET_DEPTH = 0.2;  // spacing estimate: target sits this far past the opponent's centre line
const MIN_GAP = 0.6;       // bodies can't get closer than this
// A strike can land from ACTIVE_BEFORE before its peak until ACTIVE_AFTER after; the striker sphere is
// swept along its real path each frame of that window against the opponent's hurtboxes.
const ACTIVE_BEFORE = 0.05, ACTIVE_AFTER = 0.07;
const AIM_COMMIT = 0.15;   // seconds before impact the aim locks onto the target's position
const AIM_STEER_RATE = 8;  // 1/s: how fast the strike IK may fade in or out (full in 0.125 s)
// Guard: while blocking, IK brings both gloves in front of the face, toward the attacker.
const GUARD = { forward: 0.17, apart: 0.065, drop: 0.02 };
// limb: the striker sphere that lands (hand, elbow = ForeArm joint, knee = Leg joint, foot).
// target: the hurtbox zone it's thrown at; aim: a finer IK target on the legs (thigh/calf).
// heavy: snaps the head harder on a clean head hit.
const MOVES = {
  // punches
  jab:        { anim: 'jab',       limb: 'LeftHand',     hit: 0.15, dur: 0.4,  dmg: 5,  target: 'head', straight: true },
  bodyJab:    { anim: 'jab',       limb: 'LeftHand',     hit: 0.15, dur: 0.42, dmg: 5,  target: 'body', straight: true },
  cross:      { anim: 'cross',     limb: 'RightHand',    hit: 0.25, dur: 0.55, dmg: 9,  target: 'head', heavy: true, straight: true },
  bodyCross:  { anim: 'cross',     limb: 'RightHand',    hit: 0.25, dur: 0.57, dmg: 8,  target: 'body', straight: true },
  hook:       { anim: 'hook',      limb: 'LeftHand',     hit: 0.3,  dur: 0.65, dmg: 12, target: 'head', heavy: true },
  rearHook:   { anim: 'rearHook',  limb: 'RightHand',    hit: 0.28, dur: 0.65, dmg: 12, target: 'head', heavy: true },
  bodyHook:   { anim: 'rearHook',  limb: 'RightHand',    hit: 0.25, dur: 0.6,  dmg: 10, target: 'body' },
  uppercut:   { anim: 'uppercut',  limb: 'LeftHand',     hit: 0.28, dur: 0.65, dmg: 13, target: 'head', heavy: true },
  overhand:   { anim: 'overhand',  limb: 'RightHand',    hit: 0.34, dur: 0.75, dmg: 14, target: 'head', heavy: true },
  // elbows and knees: short range, hard
  leadElbow:  { anim: 'leadElbow', limb: 'LeftForeArm',  hit: 0.2,  dur: 0.5,  dmg: 10, target: 'head', heavy: true },
  rearElbow:  { anim: 'rearElbow', limb: 'RightForeArm', hit: 0.25, dur: 0.55, dmg: 12, target: 'head', heavy: true },
  knee:       { anim: 'knee',      limb: 'RightLeg',     hit: 0.3,  dur: 0.65, dmg: 13, target: 'body' },
  leadKnee:   { anim: 'leadKnee',  limb: 'LeftLeg',      hit: 0.28, dur: 0.6,  dmg: 11, target: 'body' },
  // kicks
  bodyKick:   { anim: 'bodyKick',  limb: 'LeftFoot',     hit: 0.38, dur: 0.8,  dmg: 12, target: 'body' },
  headKick:   { anim: 'headKick',  limb: 'RightFoot',    hit: 0.42, dur: 0.85, dmg: 16, target: 'head', heavy: true },
  thighKick:  { anim: 'lowKick',   limb: 'RightFoot',    hit: 0.34, dur: 0.7,  dmg: 8,  target: 'leg', aim: 'thigh' },
  calfKick:   { anim: 'lowKick',   limb: 'RightFoot',    hit: 0.32, dur: 0.65, dmg: 7,  target: 'leg', aim: 'calf' },
  frontKick:  { anim: 'frontKick', limb: 'RightFoot',    hit: 0.3,  dur: 0.65, dmg: 8,  target: 'body', push: 0.5 },
  spinKick:   { anim: 'spinKick',  limb: 'RightFoot',    hit: 0.42, dur: 0.85, dmg: 17, target: 'body', heavy: true },
};
const isLegStrike = mv => !!mv?.limb && /Foot|Leg$/.test(mv.limb);
// Where a strike lands decides damage and reaction. Body shots also drain stamina; arm hits are mostly absorbed.
const ZONE = {
  head: { dmg: 1.0, stamina: 0.3 },
  body: { dmg: 0.8, stamina: 1.2 },
  leg:  { dmg: 0.6, stamina: 0.6 },
  arm:  { dmg: 0.25, stamina: 0.2 },
};
const HITS = {
  headLight: { anim: 'hitHeadLight', dur: 0.45 },
  headHeavy: { anim: 'hitHeadHeavy', dur: 0.75 },
  body:      { anim: 'hitStomach', dur: 0.7 },
  leg:       { anim: 'hitBody', dur: 0.5 },
  guard:     { anim: 'blockHit', dur: 0.4 },
};
const PARRIED = { anim: 'blockHit', dur: 0.6 }; // knocked off balance: a window to counter
// Space + A/D/S: slip left/right or pull back. Procedural, so the head hurtbox really moves off the line.
// Real slips move the head only as far as needed (coaching: "a few inches"); a glove plus a head is
// ~0.19 m wide, so the head travels `head` metres: quick out (`peak` share of dur), slower recovery.
const DODGE = { dur: 0.4, peak: 0.35, head: 0.2, lean: 0.4, twist: 0.25, drop: 0.05 };
const TD_SPEED = 1.5, TD_RANGE = 1.15, TD_DAMAGE = 11;
// Footwork playback speed (root motion scales with it, so feet stay planted at any speed).
const WALK_PACE = 1.6, EXHAUSTED_PACE = 0.8;
// Run clips are real full-speed mocap (forward is 5.4 m/s); slowed to about 2.5-3 m/s to suit the cage.
const RUN_PACE = { runFwd: 0.55, runBack: 1.2, runLeft: 0.85, runRight: 0.75 };
// Stamina per second / per action. Hitting 0 exhausts you and permanently trims your max stamina.
const STAMINA = { sprintDrain: 24, regenRest: 16, regenWalk: 8, regenBlock: 3, exhaustCut: 10, minCap: 40, recoverAt: 30 };
// Seconds before the same move can be thrown again, so big committed moves can't be spammed.
const COOLDOWN = {
  takedown: 4, bodyKick: 1.4, headKick: 1.8, thighKick: 1, calfKick: 1, frontKick: 1.2, spinKick: 2.5,
  knee: 1.3, leadKnee: 1.3, leadElbow: 0.8, rearElbow: 0.8, overhand: 1, parry: 0.6, check: 0.8,
};
const ready = (f, name) => !(simTime < (f.cooldowns?.[name] ?? 0));
const useCooldown = (f, name) => { if (COOLDOWN[name]) (f.cooldowns ??= {})[name] = simTime + COOLDOWN[name]; };
const COST = {
  jab: 4, bodyJab: 4, cross: 7, bodyCross: 7, hook: 9, rearHook: 9, bodyHook: 8, uppercut: 9, overhand: 10,
  leadElbow: 7, rearElbow: 8, knee: 10, leadKnee: 9,
  bodyKick: 12, headKick: 13, thighKick: 9, calfKick: 8, frontKick: 9, spinKick: 16,
  takedown: 16, dodge: 6, check: 4, parry: 3,
};
// Seconds after tapping Space that a straight punch (jab/cross) gets deflected. Hooks and uppercuts come
// around or under the parrying hand, so they can't be parried, only blocked, slipped or ducked.
const PARRY_WINDOW = 0.15;
const CHECK = { dur: 0.5, lift: 0.32 };   // kick check: the lead shin comes up to meet a low kick
// Space+W: knees bend and the head drops under hooks; it stays down longer than a slip (dur, held from in to out).
const DUCK = { drop: 0.28, lean: 0.35, dur: 0.65, in: 0.25, out: 0.7 };
const dodgeDuration = d => (d.dir === 'down' ? DUCK.dur : DODGE.dur);
// Getting hit while gassed out knocks you down: mash Space to fill the meter before the count runs out.
const KNOCKDOWN = { count: 5, presses: 10, decay: 0.08, backOff: 2.5, staminaAfter: 40 };
const KNOCKED_DOWN = { anim: 'knockdown', speed: 1.3, dur: Infinity, locked: true, immune: true };
const FENCE_ZONE = 1.2, ANGLE_OUT = 0.6; // cornered footwork: how near the fence it kicks in, how hard it angles out
const TURN_RATE = 4;         // max rad/s when turning to face the opponent
const SQUARE_HIPS = 0.6;     // share of the bladed stance the whole body turns back toward the opponent
const LOCOMOTION_FADE = 0.25;
const STUFFED = { anim: 'hitBody', dur: 0.7, locked: true };
const GET_UP = { anim: 'getUp', speed: 1.4, locked: true, immune: true };
const STAND_UP = { anim: 'standUp', speed: 2.2, locked: true, immune: true };

// ---------- Scene and cage (set by createFight from the arena) ----------
// FENCE: distance from the centre to the flat fence panels. LIMIT: how far a fighter's root may go
// (room for arms and legs). FLOOR: height of the cage floor.
let scene, camera, FENCE = 6.47, LIMIT = 6.0, FLOOR = 0, SPAWNS = null;

// ---------- Loading ----------
// Asset URLs are relative to this file, so any page (the game, a dev page in tools/) can load the fight.
const ASSETS = new URL('../../assets/', import.meta.url).href;
// The FBX files embed texture paths from the artist's PC. The fighter's material is replaced by a recoloured
// copy of its skin (loadImg + recolor), so those textures are never used: hand the loader a blank pixel instead
// of downloading them.
const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const manager = new THREE.LoadingManager();
manager.setURLModifier(url => (/\.(png|jpe?g|tga)$/i.test(url) ? BLANK_IMAGE : url));
const loader = new FBXLoader(manager);
const loadImg = name => loadImage(`${ASSETS}textures/characters/${name}.png`);
// Models come through the shared cache: the crowd may be loading the same character.
const loadModel = async name => {
  const dir = `${ASSETS}models/characters/${modelFolder(name)}/`;
  return loader.parse(await fetchBuffer(`${dir}${name}.fbx`), dir);
};
// Clips come from the packed file (one small download, see src/characters/clip-pack.js and tools/bake-clips.html).
// A clip missing from the pack, or whose file changed name, falls back to its own FBX file.
let clipsPromise;
const loadFbxClip = async path => {
  const fbx = await loader.loadAsync(`${ASSETS}animations/${path}.fbx`);
  if (!fbx.animations[0]) throw new Error(`${path}: no animation in file`);
  return fbx.animations[0];
};
const loadClips = () => clipsPromise ??= loadClipPack(`${ASSETS}animations/Fight_Clips`).then(pack =>
  Promise.all(Object.entries(CLIPS).map(async ([key, path]) =>
    [key, pack?.[key]?.source === path ? pack[key].clip : await loadFbxClip(path)]))).then(Object.fromEntries);
// For tools/bake-clips.html: every clip straight from its FBX file.
export const loadSourceClips = () => Promise.all(Object.entries(CLIPS).map(async ([key, path]) =>
  [key, { source: path, clip: await loadFbxClip(path) }])).then(Object.fromEntries);

const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const boneKey = b => b.name.replace(/^mixamorig:?/, '');

// shortcut: skin vs clothing is guessed from pixel hue, so brown hair/leather may read as skin; paint per-model masks if that bothers you.
function recolor(img, skinHex, clothHex) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  const skin = hexRgb(skinHex), cloth = hexRgb(clothHex);
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], gr = p[i + 1], b = p[i + 2], max = Math.max(r, gr, b), min = Math.min(r, gr, b);
    if (max < 15) continue;
    const sat = (max - min) / max, v = max / 255, lum = (0.3 * r + 0.59 * gr + 0.11 * b) / 255;
    let hue = 0;
    if (max !== min) {
      if (max === r) hue = (60 * (gr - b) / (max - min) + 360) % 360;
      else if (max === gr) hue = 60 * (b - r) / (max - min) + 120;
      else hue = 60 * (r - gr) / (max - min) + 240;
    }
    const isSkin = (hue <= 45 || hue >= 345) && sat > 0.12 && sat < 0.75 && v > 0.3;
    const [tr, tg, tb] = isSkin ? skin : cloth, k = isSkin ? lum / 0.55 : 0.35 + lum * 1.3;
    p[i] = Math.min(255, tr * k); p[i + 1] = Math.min(255, tg * k); p[i + 2] = Math.min(255, tb * k);
  }
  g.putImageData(d, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Thicken the mesh in bind pose: each vertex moves away from the bones it is skinned to.
function bulkUp(mesh, amount) {
  const { bones, boneInverses } = mesh.skeleton;
  const bindPos = boneInverses.map(m => V().setFromMatrixPosition(m.clone().invert()));
  const segs = bones.map((b, i) => {
    const f = BULK[boneKey(b)];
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

async function buildFighter(cfg) {
  const [obj, img, clips] = await Promise.all([
    loadModel(cfg.model), loadImg(cfg.model), loadClips(),
  ]);
  const height = Number(cfg.height), weightClass = WEIGHTS[cfg.weight];
  const tex = recolor(img, cfg.skin, cfg.shorts);
  const bones = {};
  obj.traverse(o => {
    if (o.isBone) bones[boneKey(o)] = o;
    if (o.isSkinnedMesh) {
      o.material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 });
      o.castShadow = true; o.frustumCulled = false;
      bulkUp(o, weightClass.bulk);
    }
  });
  for (const k of ['Hips', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'Spine', 'Spine1', 'Spine2']) {
    if (!bones[k]) throw new Error(`${cfg.model}: missing bone ${k}`);
  }
  const box = new THREE.Box3().setFromObject(obj), h = box.max.y - box.min.y;
  obj.scale.setScalar(height / h);
  obj.position.y = -box.min.y * (height / h);
  obj.animations = [];

  const root = new THREE.Group(); root.add(obj);
  scene.add(root);
  root.updateMatrixWorld(true);

  // Bind pose faces +Z: remember which local axis is "forward" for the look-at bones.
  const forwardLocal = {};
  for (const k of ['Neck', 'Head']) forwardLocal[k] = V(0, 0, 1).applyQuaternion(bones[k].getWorldQuaternion(new THREE.Quaternion()).invert());

  const gloveMat = new THREE.MeshStandardMaterial({ color: cfg.gloves, roughness: 0.5 });
  const gloves = {};
  for (const side of ['Left', 'Right']) {
    const hand = bones[`${side}Hand`], tip = bones[`${side}HandMiddle1`];
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), gloveMat);
    glove.scale.set(1, 1.15, 1).divideScalar(hand.getWorldScale(V()).x);
    if (tip) glove.position.copy(tip.position).multiplyScalar(0.7);
    hand.add(glove);
    gloves[side] = glove;
  }

  const hipsName = bones.Hips.name;
  const idleHips = clips.idle.tracks.find(t => t.name === `${hipsName}.position`);
  const hipScale = idleHips ? bones.Hips.position.y / idleHips.values[1] : 1;
  const mixer = new THREE.AnimationMixer(obj);
  const actions = {};
  for (const [key, clip] of Object.entries(clips)) {
    const a = mixer.clipAction(fitClip(clip, hipsName, hipScale, ROOT_MOTION.has(key)));
    if (!LOOPING.has(key)) { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; }
    actions[key] = a;
  }
  const f = {
    root, obj, bones, mixer, actions, cfg, current: null, forwardLocal, lookWeight: 0, gloves,
    height, mass: weightClass.kg * (height / 1.8) ** 2, bulk: weightClass.bulk,
  };
  measure(f, hipsName);
  f.debug = createDebug(f, scene);
  f.debug.group.visible = showHitboxes;
  // How far each footwork clip has carried the hips at each keyframe, in world metres (fighter space).
  const toWorld = bones.Hips.parent.getWorldScale(V()).x;
  f.travel = Object.fromEntries(LOCO.map(key => {
    const t = clips[key].tracks.find(tr => tr.name === `${hipsName}.position`), v = t.values;
    return [key, {
      times: t.times, dur: clips[key].duration,
      x: Array.from(t.times, (_, i) => (v[i * 3] - v[0]) * hipScale * toWorld),
      z: Array.from(t.times, (_, i) => (v[i * 3 + 2] - v[2]) * hipScale * toWorld),
    }];
  }));
  f.feet = {
    left: new FootPlanter(bones.LeftUpLeg, bones.LeftLeg, bones.LeftFoot, f.footGround + FLOOR),
    right: new FootPlanter(bones.RightUpLeg, bones.RightLeg, bones.RightFoot, f.footGround + FLOOR),
  };
  return f;
}

// Yaw of the line between two left/right bones (0 = square to +Z). Forward of that line is across × up.
function lineYaw(left, right) {
  const across = left.getWorldPosition(V()).sub(right.getWorldPosition(V()));
  return Math.atan2(-across.z, across.x);
}

// Measure, once per fighter: when each strike's limb is furthest forward and how far it reaches,
// ankle height when standing, and the timing/travel of the takedown clips (fighter faces +Z at origin).
function measure(f, hipsName) {
  const { root, bones, mixer, actions } = f, p = V();
  const sample = (key, steps, fn) => {
    const a = actions[key], d = a.getClip().duration;
    mixer.stopAllAction(); a.reset().setEffectiveWeight(1).play();
    for (let i = 0; i <= steps; i++) { a.time = (d * i) / steps; mixer.update(0); root.updateMatrixWorld(true); fn(a.time); }
  };
  f.peaks = {};
  for (const mv of Object.values(MOVES)) {
    let best = { t: 0, reach: 0 };
    sample(mv.anim, 60, t => {
      const reach = bones[mv.limb].getWorldPosition(p).z;
      if (reach > best.reach) best = { t, reach };
    });
    f.peaks[mv.anim] = best;
  }
  let ground = Infinity, hipYaw = 0;
  sample('idle', 20, () => {
    ground = Math.min(ground, bones.LeftFoot.getWorldPosition(p).y, bones.RightFoot.getWorldPosition(p).y);
    hipYaw += lineYaw(bones.LeftUpLeg, bones.RightUpLeg) / 21;
  });
  f.footGround = ground;
  f.stanceYaw = hipYaw; // the idle stance is bladed; negative = turned to the fighter's right
  mixer.stopAllAction();

  const hipsTrack = key => actions[key].getClip().tracks.find(t => t.name === `${hipsName}.position`);
  const toWorld = bones.Hips.parent.getWorldScale(V()).x;
  const att = hipsTrack('tdAtt'), vic = hipsTrack('tdVic');
  const n = att.times.length, endZ = att.values[(n - 1) * 3 + 2];
  let settle = n - 1;
  for (let i = 0; i < n; i++) if (att.values[i * 3 + 2] >= endZ * 0.97) { settle = i; break; }
  const vy0 = vic.values[1];
  let impact = vic.times[vic.times.length - 1];
  for (let i = 0; i < vic.times.length; i++) if (vic.values[i * 3 + 1] < vy0 * 0.45) { impact = vic.times[i]; break; }
  f.td = {
    settle: att.times[settle],
    impact,
    forward: att.values[settle * 3 + 2] * toWorld,                     // how far the attacker drives in
    back: -vic.values[Math.min(settle, vic.times.length - 1) * 3 + 2] * toWorld, // how far the victim is driven back
  };
}

// Blending between clips. three.js's crossFadeFrom always fades the old clip out from full weight, so when a
// fade is interrupted (a step right after a strike) the half-faded clip jumps back to full for a frame. Here the
// clips being left fade out from wherever they are, and the current clip takes the rest, so the weights always
// add up to exactly 1 (below 1, three.js mixes in the model's T-pose).
function play(f, name, restart = false, timeScale = 1, fade = 0.12) {
  const next = f.actions[name];
  next.timeScale = timeScale;
  if (f.current === name && !restart) return;
  if (fade === 0) { for (const a of Object.values(f.actions)) if (a !== next) a.stop(); }
  // The same clip again from the start (two jabs in a row): ease out of the pose on screen to hide the cut.
  else if (restart && next.isScheduled() && next.getEffectiveWeight() > 0.05) holdPose(f, fade);
  const weight = fade === 0 ? 1 : next.isScheduled() ? next.weight : 0;
  next.reset().play();
  next.setEffectiveWeight(weight);
  f.fadeRate = fade > 0 ? 1 / fade : Infinity;
  f.current = name;
}
// Call every frame before the mixer: clips being left fade toward 0, the current clip gets what is left.
function updateWeights(f, dt) {
  const current = f.actions[f.current];
  let others = 0;
  for (const a of Object.values(f.actions)) {
    if (a === current || !a.isScheduled()) continue;
    const w = Math.max(0, a.weight - dt * f.fadeRate);
    if (w <= 0) { a.stop(); continue; }
    a.setEffectiveWeight(w);
    others += w;
  }
  if (current) current.setEffectiveWeight(Math.max(0, 1 - others));
}

// ---------- Game state ----------
const keys = new Set(); // keys held on this computer; online, the other player's are in their fighter's own set
let fighters = [], over = false, shake = 0, showHitboxes = false, simTime = 0;

// ---------- Online play ----------
// Two players, one on each computer. The host (red corner, fighters[0]) runs the referee: it alone decides hits,
// takedowns, knockdowns and knockouts, and sends each decision to the guest (blue corner, fighters[1]), who
// replays it exactly. Both computers run the full fight from both players' key presses, so each player's own
// moves start the instant they press, with no waiting for the network. The host also sends a small snapshot
// 30 times a second (health, stamina, positions, strikes in progress) that the guest eases toward.
let net = null;          // { role: 'host' | 'guest', send(msg), rtt() } while online
let localIndex = 0;      // which fighter this computer controls
let snapTimer = 0;
const SNAPSHOT_EVERY = 1 / 30;
const isLocal = f => f === fighters[localIndex];
const isHuman = f => !!net || f === fighters[0];
const authority = () => !net || net.role === 'host';
const indexOf = f => fighters.indexOf(f);
const netEvent = msg => { if (net?.role === 'host') net.send(msg); };
const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'KeyC', 'KeyV']);
const bindKeys = () => fighters.forEach((f, i) => { f.keys = i === localIndex ? keys : new Set(); });
// The page shows messages; the fight only reports them. text '' clears the current message.
const listeners = new Set();
let lastMessage = '';
const say = (text, sub = '') => { if (text + sub === lastMessage) return; lastMessage = text + sub; for (const cb of listeners) cb({ type: 'message', text, sub }); };
const sparks = [];

let flashTimer;
function flash(text) {
  if (over) return;
  say(text); clearTimeout(flashTimer);
  flashTimer = setTimeout(() => !over && say(''), 800);
}

function resetFight() {
  fighters.forEach((f, i) => {
    Object.assign(f, { hp: 100, move: null, t: 0, hitDone: false, blocking: false, ko: false, think: 1, won: false, pair: null, vel: V(), squareWeight: 1, hipSquare: 1, locomotion: null,
      stamina: 100, staminaCap: 100, exhausted: false, sprinting: false, down: null, dodge: null, lastHit: null, ragdoll: null,
      blockUntil: 0, defense: null, readMove: null, comboFrom: null, cooldowns: {}, knock: V(), poseBlend: null,
      check: null, parryUntil: 0, guard: 'high', legDamage: 0 });
    const spawn = SPAWNS?.[i ? 'blue' : 'red'] ?? V(0, 0, i ? 2 : -2);
    f.root.position.set(spawn.x, FLOOR, spawn.z);
    f.root.rotation.y = Math.atan2(-spawn.x, -spawn.z); // face the centre
    for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; }
    play(f, 'idle', true, 1, 0);
  });
  over = false; flash('FIGHT!');
  sfx.bell(1);
}
function exhaust(f) {
  if (f.exhausted) return;
  f.exhausted = true; f.stamina = 0;
  f.staminaCap = Math.max(STAMINA.minCap, f.staminaCap - STAMINA.exhaustCut);
  if (isLocal(f)) flash('GASSED OUT!');
}
// Spend stamina on an action; too tired (less than half the cost left) means it doesn't happen.
function spend(f, cost) {
  if (f.exhausted || f.stamina < cost * 0.5) return false;
  f.stamina -= cost;
  if (f.stamina <= 0) exhaust(f);
  return true;
}
function updateStamina(f, dt) {
  if (f.ko) return;
  const rate = f.sprinting ? -STAMINA.sprintDrain
    : f.move ? 0
    : f.blocking ? STAMINA.regenBlock
    : f.locomotion ? STAMINA.regenWalk
    : STAMINA.regenRest;
  f.stamina = THREE.MathUtils.clamp(f.stamina + rate * dt, 0, f.staminaCap);
  if (f.stamina <= 0 && f.sprinting) exhaust(f);
  if (f.exhausted && f.stamina >= STAMINA.recoverAt) f.exhausted = false;
}
const fatigue = f => 0.6 + 0.4 * Math.min(1, f.stamina / 100); // strikes and takedowns weaken when tired
function setMove(f, move, fade = 0.12) {
  // A strike cut short (countered mid-kick): its aiming IK stops at once, so ease out of the pose on screen.
  if (f.move?.limb && f.move !== move && fade > 0) holdPose(f, fade);
  f.move = move; f.t = 0; f.hitDone = false; f.strikePrev = null; f.aimPoint = null; f.aimSteer = 0;
  const action = f.actions[move.anim], peak = f.peaks[move.anim];
  if (peak && move.limb) {
    play(f, move.anim, true, STRIKE_SPEED, fade);
    action.time = Math.max(0, peak.t - move.hit * STRIKE_SPEED);
  } else if (move.speed) {
    play(f, move.anim, true, move.speed, fade);
  } else {
    play(f, move.anim, true, action.getClip().duration / move.dur, fade);
  }
}
const moveDuration = (f, mv) => mv.dur ?? f.actions[mv.anim].getClip().duration / mv.speed;
const reachOf = (f, mv) => f.peaks[mv.anim].reach + TARGET_DEPTH;
// Where the IK aims the striking limb. Leg kicks go to the opponent's lead (left) leg: the thigh, or the calf.
function strikePoint(mv, opp) {
  const B = opp.bones;
  if (mv.target === 'head') return B.Head.getWorldPosition(V());
  if (mv.target === 'leg') {
    // The opponent's IK runs after ours this frame, so a kick check isn't on their bones yet: aim at the
    // shin where the check is lifting it, or the kick passes under the raised leg instead of landing on it.
    const p = mv.aim === 'thigh'
      ? B.LeftUpLeg.getWorldPosition(V()).lerp(B.LeftLeg.getWorldPosition(V()), 0.6)
      : B.LeftLeg.getWorldPosition(V()).lerp(B.LeftFoot.getWorldPosition(V()), 0.45);
    if (opp.check) p.y += CHECK.lift * Math.sin(Math.PI * Math.min(1, opp.check.t / CHECK.dur)) * 0.6;
    return p;
  }
  return B.Spine1.getWorldPosition(V());
}
const busy = f => f.ko || f.move || f.dodge || f.check || over;
const massFactor = (att, def) => (att.mass / def.mass) ** 0.35;
function startMove(f, name) {
  if (busy(f) || opponentOf(f).down || !ready(f, name) || !spend(f, COST[name])) return;
  useCooldown(f, name);
  setMove(f, MOVES[name]);
  const mv = MOVES[name];
  setTimeout(() => sfx.swing(isLegStrike(mv) ? 'kick' : 'punch'), Math.max(0, mv.hit - 0.12) * 1000);
}
// dir: left / right (slip), back (pull back), down (duck).
function startDodge(f, dir) {
  if (busy(f) || f.down || !spend(f, COST.dodge)) return;
  f.dodge = { dir, t: 0 };
  sfx.whiff();
}
// Kick check: lift the lead shin so a low kick lands on bone instead of the thigh.
function startCheck(f) {
  if (busy(f) || f.down || !ready(f, 'check') || !spend(f, COST.check)) return;
  useCooldown(f, 'check');
  f.check = { t: 0 };
}
// Parry: a quick tap of Space that deflects a punch arriving in the next fraction of a second.
function startParry(f) {
  if (f.ko || f.down || !ready(f, 'parry') || !spend(f, COST.parry)) return;
  useCooldown(f, 'parry');
  f.parryUntil = simTime + PARRY_WINDOW;
}

const SPARK_SHAPE = new THREE.SphereGeometry(0.12, 12, 8); // shared by every spark; each has its own fading material
function spark(pos, blocked) {
  const m = new THREE.Mesh(SPARK_SHAPE,
    new THREE.MeshBasicMaterial({ color: blocked ? 0x88ccff : 0xffdd55, transparent: true, blending: THREE.AdditiveBlending }));
  m.position.copy(pos); scene.add(m); sparks.push({ m, t: 0 });
}

// A standing knockout goes limp: the body is handed to the ragdoll, thrown away from the punch.
function knockOut(att, def, alreadyDown, impact) {
  def.ko = true; att.won = true; over = true; def.down = null;
  if (!alreadyDown) {
    def.move = null; def.dodge = null;
    const away = V().subVectors(def.root.position, att.root.position).setY(0).normalize();
    const push = impact ?? 2.5;
    def.root.updateMatrixWorld(true);
    def.ragdoll = new Ragdoll(def.bones, away.multiplyScalar(push).setY(0.4), FENCE - 0.1, FLOOR,
      (part, speed) => { if (part === 'Hips' || part === 'Head' || part === 'Spine2') sfx.fall(speed); });
  }
  sfx.crowdSwell(1.4, 2.5);
  setTimeout(() => sfx.bell(3), 700);
  clearTimeout(flashTimer);
  say(isLocal(att) ? 'KO! YOU WIN' : 'KO! YOU LOSE', authority() ? 'Enter rematch' : 'The host starts the rematch');
}

// Sweep the active strike's sphere along this frame's path; the first hurtbox it touches takes the hit.
function checkStrike(att, def) {
  const mv = att.move;
  if (!authority() || !mv?.limb || att.hitDone) return; // online, only the host decides hits
  const now = strikerPosition(att, mv.limb);
  const from = att.strikePrev ?? now;
  att.strikePrev = now;
  if (att.t < mv.hit - ACTIVE_BEFORE) return;
  if (att.t > mv.hit + ACTIVE_AFTER) { att.hitDone = true; return; } // whiffed
  if (def.ko || def.move?.immune || def.down) return;
  const contact = sweepStrike(from, now, STRIKERS[mv.limb].r, def, mv.target);
  if (!contact) return;
  // A rising body or head kick chambers over the legs and belly on the way up: lower parts brushed before the
  // moment of impact don't count, the kick lands where the foot arrives.
  if (isLegStrike(mv) && contact.zone !== mv.target && contact.zone !== 'arm' && att.t < mv.hit) return;
  att.hitDone = true;
  resolveHit(att, def, contact);
}

const MOVE_NAME = new Map(Object.entries(MOVES).map(([name, mv]) => [mv, name]));
// Decide what a landed strike does (offline, or the host online), apply it, and send the decision to the guest.
function resolveHit(att, def, contact) {
  const mv = att.move, zone = ZONE[contact.zone];
  const hit = { a: indexOf(att), d: indexOf(def), mv: MOVE_NAME.get(mv), zone: contact.zone, box: contact.box.name, point: contact.point.toArray() };
  // Parry: a hand strike met inside the parry window is slapped aside and the attacker is left open.
  if (mv.straight && simTime < (def.parryUntil ?? 0)) hit.kind = 'parry';
  // Checked: a leg kick that meets a lifted shin. The defender barely feels it, the kicker's shin pays.
  else if (def.check && contact.zone === 'leg' && mv.target === 'leg') hit.kind = 'checked';
  else {
    hit.kind = 'landed';
    // Landed on a raised guard. High guard: the gloves, or the forearms and elbows over the chest (a head shot
    // that drops onto a blocking fighter's chest is smothered). Body guard: elbows down over the ribs and stomach.
    hit.guarded = def.blocking && (contact.zone === 'arm'
      || (def.guard === 'body' ? mv.target === 'body' && contact.zone === 'body'
        : mv.target === 'head' && contact.box.name !== 'abdomen' && contact.zone === 'body'));
    hit.dmg = mv.dmg * massFactor(att, def) * fatigue(att) * (hit.guarded ? 0.15 : zone.dmg);
    const clean = !hit.guarded && contact.zone !== 'arm';
    const gassed = def.exhausted || def.stamina - mv.dmg * (hit.guarded ? 0.4 : zone.stamina) <= 0; // this hit can empty the tank
    hit.result = def.hp - hit.dmg <= 0 ? 'ko' : clean && gassed ? 'down' : '';
  }
  applyHit(hit);
  // The guest copies the outcome, including the exact health and stamina it leaves.
  netEvent({ t: 'hit', ...hit, hp: [att.hp, def.hp], st: [att.stamina, def.stamina] });
}

// Carry out a decided hit. Runs on the deciding computer and, online, again on the guest from the host's message.
function applyHit(hit) {
  const att = fighters[hit.a], def = fighters[hit.d], mv = MOVES[hit.mv], zone = ZONE[hit.zone];
  const point = V().fromArray(hit.point);
  const you = isLocal(att) || isLocal(def);
  if (hit.kind === 'parry') {
    def.parryUntil = 0;
    setMove(att, PARRIED);
    sfx.hit('arm', 0.2, true); spark(point, true);
    if (you) flash('PARRY!');
    return;
  }
  if (hit.kind === 'checked') {
    def.hp = Math.max(0, def.hp - mv.dmg * 0.1);
    att.legDamage += mv.dmg * 0.6;
    setMove(att, HITS.leg);
    sfx.hit('leg', 0.4, true); spark(point, true);
    att.lastHit = { zone: 'leg', box: hit.box, dmg: 0, clean: false };
    if (you) flash('CHECKED!');
    return;
  }
  const { guarded, dmg } = hit;
  const toAtt = V().subVectors(att.root.position, def.root.position).setY(0).normalize();
  def.hp = Math.max(0, def.hp - dmg);
  def.stamina = Math.max(0, def.stamina - mv.dmg * (guarded ? 0.4 : zone.stamina));
  if (def.stamina <= 0) exhaust(def);
  const clean = !guarded && hit.zone !== 'arm';
  if (clean && hit.zone === 'leg') def.legDamage += dmg; // chopped legs slow the footwork
  // Knocked back over about a tenth of a second (see KNOCK_RATE), not moved in one frame.
  def.knock.addScaledVector(toAtt, -((clean ? 0.18 : 0.08) + (mv.push ?? 0)) * Math.min(1.6, att.mass / def.mass));
  spark(point, !clean);
  sfx.hit(hit.zone, dmg / 12, !clean);
  shake = clean ? 0.05 : 0.02;
  if (clean && mv.heavy) camPunch = 0.9; // broadcast-style quick punch-in on big shots
  att.lastHit = { zone: hit.zone, box: hit.box, dmg, clean };
  if (hit.result === 'ko') return knockOut(att, def, false, 0.6 + mv.dmg * 0.07 * massFactor(att, def)); // ~1-1.6 m/s: the legs go, they don't fly
  if (hit.result === 'down') return knockDown(def, att);
  if (def.dodge) holdPose(def, 0.15); // caught mid-slip or mid-duck: ease out of it rather than pop upright
  def.dodge = null;
  if (guarded) setMove(def, HITS.guard);
  else if (hit.zone === 'head') setMove(def, mv.heavy ? HITS.headHeavy : HITS.headLight);
  else if (hit.zone === 'body') setMove(def, HITS.body);
  else if (hit.zone === 'leg') setMove(def, HITS.leg);
  // An unguarded arm hit is absorbed without a flinch.
}

// ---------- Knockdowns ----------
const opponentOf = f => (f === fighters[0] ? fighters[1] : fighters[0]);

function knockDown(f, by) {
  f.blocking = false; f.locomotion = null; f.sprinting = false;
  setMove(f, KNOCKED_DOWN);
  // The CPU mashes at a random human-ish rate, so it doesn't always make it up.
  f.down = { t: 0, progress: 0, by, cpuRate: 1.8 + Math.random() * 2.4 };
  shake = 0.16;
  sfx.crowdSwell(1.2, 1.5);
  setTimeout(() => sfx.fall(4), 550); // the clip's back hits the canvas about here
}

function getUpFromKnockdown(f) {
  f.down = null;
  f.exhausted = false;
  f.stamina = Math.min(f.staminaCap, KNOCKDOWN.staminaAfter);
  setMove(f, GET_UP, 0.3);
  if (!over) say('');
}

function mash(f) {
  if (!f.down || f.down.t < 0.6) return; // let the fall land first
  f.down.progress = Math.min(1, f.down.progress + 1 / KNOCKDOWN.presses);
}

function updateDown(f, dt) {
  const d = f.down;
  d.t += dt;
  if (!net && f !== fighters[0] && Math.random() < d.cpuRate * dt) mash(f);
  const left = Math.max(0, KNOCKDOWN.count - d.t);
  if (d.progress < 1) d.progress = Math.max(0, d.progress - KNOCKDOWN.decay * dt); // a full meter stays full
  // Online, the host decides when the count ends; the guest only shows it.
  if (authority() && d.progress >= 1) {
    getUpFromKnockdown(f);
    netEvent({ t: 'up', i: indexOf(f) });
  } else if (authority() && left <= 0) {
    f.down = null;
    knockOut(d.by, f, true);
    netEvent({ t: 'counted', i: indexOf(f) });
  } else if (!over) {
    const bar = '■'.repeat(Math.round(d.progress * 10)).padEnd(10, '□');
    const who = isLocal(f) ? 'MASH SPACE TO GET UP!' : net ? 'OPPONENT IS DOWN!' : 'CPU IS DOWN!';
    say(String(Math.ceil(left)), `${who} ${bar}`);
  }
}

// Takedowns finish mostly on tired opponents: a fresh fighter defends the shot and shoves the attacker off.
// Size and height help a little; the attacker's own fatigue hurts. A defender with Space held sprawls
// (hips thrown back, weight on the shooter), which cuts the odds hard even when tired.
const SPRAWL = 0.3;
function takedownChance(att, def) {
  const tired = 1 - def.stamina / def.staminaCap;
  const c = 0.08 + 0.8 * tired ** 1.3 + (def.exhausted ? 0.25 : 0)
    + 0.4 * (att.mass - def.mass) / def.mass + 0.6 * (att.height - def.height)
    - 0.2 * (1 - att.stamina / 100);
  return THREE.MathUtils.clamp(c, 0.05, 0.95) * (def.blocking ? SPRAWL : 1);
}

const fence = (p, margin) => { const r = Math.hypot(p.x, p.z), m = LIMIT - margin; if (r > m) { p.x *= m / r; p.z *= m / r; } return p; };

// decided: the host's decision, replayed on the guest ({ finishes, sprawled }); online, only the host decides.
function attemptTakedown(att, def, decided = null) {
  let finishes, sprawled;
  if (decided) {
    ({ finishes, sprawled } = decided);
    spend(att, COST.takedown);
  } else {
    if (!authority()) return; // the guest's C key reaches the host, which decides
    if (busy(att) || def.ko || def.move?.immune || def.down) return;
    if (att.root.position.distanceTo(def.root.position) > TD_RANGE) return;
    if (!ready(att, 'takedown')) return;
    finishes = Math.random() < takedownChance(att, def);
    if (!spend(att, COST.takedown)) return;
    sprawled = def.blocking;
    netEvent({ t: 'td', a: indexOf(att), d: indexOf(def), finishes, sprawled });
  }
  useCooldown(att, 'takedown');
  // Line the pair up so the attacker's drive ends on top of the victim's hips.
  const dir = V().subVectors(def.root.position, att.root.position).setY(0).normalize();
  const gap = THREE.MathUtils.clamp(att.td.forward - def.td.back - 0.12, 0.7, 2.2);
  const mid = att.root.position.clone().lerp(def.root.position, 0.5);
  const attTo = mid.clone().addScaledVector(dir, -gap / 2), defTo = mid.clone().addScaledVector(dir, gap / 2);
  // Keep the whole exchange inside the cage: the bodies travel past their roots, so check where they end up
  // and slide the pair toward the centre until everything clears the fence.
  for (let i = 0; i < 8; i++) {
    const points = [attTo, defTo, attTo.clone().addScaledVector(dir, att.td.forward), defTo.clone().addScaledVector(dir, def.td.back)];
    const worst = points.reduce((a, p) => (Math.hypot(p.x, p.z) > Math.hypot(a.x, a.z) ? p : a));
    const over = Math.hypot(worst.x, worst.z) - (LIMIT - 0.6); // limbs reach past the hips
    if (over <= 0) break;
    const inward = worst.clone().setY(0).normalize().multiplyScalar(-(over + 0.02));
    attTo.add(inward); defTo.add(inward);
  }
  const yaw = Math.atan2(dir.x, dir.z);
  att.pair = { from: att.root.position.clone(), to: attTo, yaw, t: 0 };
  def.pair = { from: def.root.position.clone(), to: defTo, yaw: yaw + Math.PI, t: 0 };
  if (def.dodge || def.check) holdPose(def, 0.15);
  def.blocking = false; def.dodge = null; def.check = null;
  const length = att.td.settle / TD_SPEED;
  if (finishes) {
    setMove(att, { anim: 'tdAtt', speed: TD_SPEED, dur: length + 0.15, locked: true, immune: true, grab: true, partner: def, onEnd: f => standFrom(f, STAND_UP, 0.85) });
    setMove(def, {
      anim: 'tdVic', speed: TD_SPEED, dur: length + 0.7, locked: true, immune: true, slam: def.td.impact / TD_SPEED,
      dmg: TD_DAMAGE * massFactor(att, def) * fatigue(att), attacker: att, onEnd: f => standFrom(f, GET_UP),
    });
    flash('TAKEDOWN!');
  } else {
    // The shot lands on the hips but the defender stays up: both start the takedown, then before the lift the
    // defender frames and shoves the attacker off. Costs the defender a little gas, the attacker a lot.
    const escapeAt = def.td.impact / TD_SPEED * 0.42;
    setMove(att, { anim: 'tdAtt', speed: TD_SPEED, dur: escapeAt, locked: true, immune: true, grab: true, partner: def, onEnd: f => shovedOff(f, def) });
    setMove(def, { anim: 'tdVic', speed: TD_SPEED, dur: escapeAt, locked: true, immune: true, onEnd: f => defends(f, sprawled) });
    def.stamina = Math.max(0, def.stamina - 8);
  }
}

// The defender breaks the grip and resets to stance where they stand.
function defends(f, sprawled) {
  standFrom(f, HITS.guard);
  if (f === fighters[0] || opponentOf(f) === fighters[0]) flash(sprawled ? 'SPRAWL!' : 'PUSHED OFF!');
  sfx.hit('body', 0.3, true);
}

// The attacker is shoved back out of the clinch, stumbling a step.
function shovedOff(f, by) {
  f.pair = null;
  const hips = f.bones.Hips.getWorldPosition(V());
  holdPose(f, POSE_BLEND);
  f.root.position.set(hips.x, FLOOR, hips.z);
  const away = V().subVectors(f.root.position, by.root.position).setY(0).normalize();
  f.pair = { from: f.root.position.clone(), to: fence(f.root.position.clone().addScaledVector(away, 0.45), 0.1), yaw: f.root.rotation.y, t: 0, dur: 0.35, release: true };
  setMove(f, STUFFED, 0.15);
  f.stamina = Math.max(0, f.stamina - 6);
}

// ---------- Pose blend ----------
// Some changes cut straight to a new clip (after a takedown the root jumps to where the body ended up).
// holdPose remembers the pose as it is now, in world space for the hips; for `dur` seconds afterwards
// blendFromPose eases every bone from that remembered pose into the new animation, so the cut never shows.
const KNOCK_RATE = 22;   // 1/s: knockback is ~90% done after 0.1 s
const POSE_BLEND = 0.22; // seconds
function holdPose(f, dur) {
  const bones = f.blendBones ??= Object.values(f.bones);
  f.poseBlend = {
    t: 0, dur,
    quats: bones.map(b => b.quaternion.clone()),
    hips: f.bones.Hips.getWorldPosition(V()),
  };
}
function blendFromPose(f, dt) {
  const pb = f.poseBlend;
  if (!pb) return;
  pb.t += dt;
  const k = smoothstep(pb.t / pb.dur, 0, 1);
  if (k >= 1) { f.poseBlend = null; return; }
  const animated = new THREE.Quaternion();
  f.blendBones.forEach((b, i) => { animated.copy(b.quaternion); b.quaternion.copy(pb.quats[i]).slerp(animated, k); });
  // The hips are held where they were in the world (the root may have jumped), then eased to the clip.
  const H = f.bones.Hips;
  f.root.updateMatrixWorld(true);
  const held = H.parent.worldToLocal(pb.hips.clone());
  H.position.lerpVectors(held, H.position.clone(), k);
}

// After a root-motion clip, move the fighter's root to where the body ended up, then cut to the next clip.
// backOff: the top fighter ends on the opponent's hips, so ease back that far while standing up.
function standFrom(f, next, backOff = 0) {
  f.pair = null;
  if (f.ko) { f.move = null; return; } // stays in the clip's final lying pose
  const hips = f.bones.Hips.getWorldPosition(V());
  holdPose(f, POSE_BLEND); // the cut below is hidden by easing out of the current pose
  f.root.position.set(hips.x, FLOOR, hips.z);
  fence(f.root.position, 0);
  if (backOff) {
    const back = V(0, 0, -backOff).applyQuaternion(f.root.quaternion);
    f.pair = { from: f.root.position.clone(), to: fence(f.root.position.clone().add(back), 0.1), yaw: f.root.rotation.y, t: 0, dur: 1.2, release: true };
  }
  setMove(f, next, 0);
}

// CPU defense reads each incoming strike once, then reacts after a human reaction time (~0.15-0.25 s),
// so fast jabs usually land, slower power shots get blocked or slipped, and some get through anyway.
// Chances for each answer, by what's coming. The rest of the time the strike gets through.
const CPU_DEFENSE = {
  react: [0.15, 0.25],
  head: [['block', 0.35], ['slip', 0.12], ['duck', 0.08], ['parry', 0.1]],
  body: [['bodyGuard', 0.45], ['back', 0.1]],
  leg:  [['check', 0.45]],
};

function pickDefense(mv) {
  let r = Math.random();
  for (const [kind, p] of CPU_DEFENSE[mv.target] ?? []) { if ((r -= p) < 0) return kind; }
  return null;
}

function cpuThink(cpu, you, dt) {
  cpu.think -= dt;
  const d = cpu.root.position.distanceTo(you.root.position);
  if (you.move?.dmg && you.move !== cpu.readMove && d < 1.6) {
    cpu.readMove = you.move;
    let kind = pickDefense(you.move);
    if (kind === 'parry' && !you.move.straight) kind = 'block'; // only straight punches can be parried
    // A parry has to be timed to the punch, so the CPU starts it just before impact instead of on reaction.
    const delay = kind === 'parry' ? Math.max(0, you.move.hit - you.t - 0.1) : THREE.MathUtils.lerp(...CPU_DEFENSE.react, Math.random());
    if (kind) cpu.defense = { kind, at: simTime + delay };
  }
  if (cpu.defense && simTime >= cpu.defense.at) {
    const kind = cpu.defense.kind;
    if (kind === 'slip') startDodge(cpu, Math.random() < 0.5 ? 'left' : 'right');
    else if (kind === 'duck') startDodge(cpu, 'down');
    else if (kind === 'back') startDodge(cpu, 'back');
    else if (kind === 'check') startCheck(cpu);
    else if (kind === 'parry') startParry(cpu);
    else { cpu.guard = kind === 'bodyGuard' ? 'body' : 'high'; cpu.blockUntil = simTime + 0.55; } // hold it through the strike
    cpu.defense = null;
  }
  cpu.blocking = simTime < (cpu.blockUntil ?? 0) && !cpu.move && !cpu.dodge;
  if (cpu.think > 0) return;
  cpu.think = 0.3 + Math.random() * 0.45;
  // Follow a landed shot with another, like a real combination.
  if (cpu.lastHit && cpu.lastHit !== cpu.comboFrom && !cpu.move && Math.random() < 0.5) {
    cpu.comboFrom = cpu.lastHit;
    const follow = ['cross', 'hook', 'rearHook', 'bodyHook', 'uppercut', 'thighKick'][Math.random() * 6 | 0];
    if (d < reachOf(cpu, MOVES[follow])) { startMove(cpu, follow); return; }
  }
  // A tired CPU doesn't back straight onto the fence: it circles toward open space at a safe distance.
  if (cpu.exhausted || cpu.stamina < 20) {
    const toCentre = cpu.root.position.clone().setY(0).negate();
    const toYou = V().subVectors(you.root.position, cpu.root.position).setY(0).normalize();
    const left = V(toYou.z, 0, -toYou.x);
    cpu.circleDir = toCentre.dot(left) >= 0 ? 1 : -1;
    cpu.intent = d < 1.6 ? 'out' : d < 3 ? 'circle' : 'stay';
    return;
  }
  // Shoots mostly when you're tired, like a real wrestler waiting for the gas tank to empty.
  if (d < TD_RANGE && Math.random() < 0.04 + 0.3 * (1 - you.stamina / you.staminaCap)) { attemptTakedown(cpu, you); return; }
  // Weighted like real MMA striking: mostly jabs and head punches, then leg kicks, body work, and the
  // occasional big kick. Elbows and knees only when already close.
  const options = d < 0.8
    ? ['jab', 'cross', 'hook', 'rearHook', 'uppercut', 'bodyHook', 'leadElbow', 'rearElbow', 'knee', 'leadKnee']
    : ['jab', 'jab', 'jab', 'bodyJab', 'cross', 'cross', 'bodyCross', 'hook', 'rearHook', 'overhand', 'uppercut',
       'thighKick', 'calfKick', 'calfKick', 'bodyKick', 'frontKick', 'headKick', 'spinKick'];
  const pick = options[Math.random() * options.length | 0];
  const reach = reachOf(cpu, MOVES[pick]);
  cpu.intent = d > reach - 0.05 ? 'in' : Math.random() < 0.15 ? 'out' : Math.random() < 0.2 ? 'circle' : 'stay';
  if (d < reach && Math.random() < 0.8) startMove(cpu, pick);
}

function turnTowards(f, yaw, dt) {
  let diff = yaw - f.root.rotation.y;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  const step = diff * (1 - Math.exp(-dt * 7)); // ease in to the final angle instead of snapping
  f.root.rotation.y += THREE.MathUtils.clamp(step, -dt * TURN_RATE, dt * TURN_RATE);
}

function updateFighter(f, opp, dt) {
  const K = isHuman(f) ? f.keys : null; // a player's held keys; null for the CPU
  if (f.ragdoll) { f.ragdoll.step(dt); return; }
  const toOpp = V().subVectors(opp.root.position, f.root.position).setY(0);
  const dist = toOpp.length(); toOpp.normalize();
  const locked = f.move?.locked;

  if (f.pair) {
    f.pair.t = Math.min(1, f.pair.t + dt / (f.pair.dur ?? 0.2));
    f.root.position.lerpVectors(f.pair.from, f.pair.to, smoothstep(f.pair.t, 0, 1));
    f.root.rotation.y = f.pair.yaw;
    if (f.pair.t >= 1 && f.pair.release) f.pair = null;
  } else if (!f.ko && !locked) {
    turnTowards(f, Math.atan2(toOpp.x, toOpp.z), dt);
  }

  let mx = 0, mz = 0;
  if (!f.ko && !over && !locked) {
    if (K) { mz = (K.has('KeyW') ? 1 : 0) - (K.has('KeyS') ? 1 : 0); mx = (K.has('KeyA') ? 1 : 0) - (K.has('KeyD') ? 1 : 0); f.blocking = K.has('Space') && !f.move; f.guard = K.has('ShiftLeft') || K.has('ShiftRight') ? 'body' : 'high'; }
    else { mz = f.intent === 'in' ? 1 : f.intent === 'out' ? -1 : 0; mx = f.intent === 'circle' ? (f.circleDir ?? 1) : 0; if (f.move) f.blocking = false; }
  }
  if (locked || f.dodge || f.check) f.blocking = false;
  if (f.dodge && (f.dodge.t += dt) >= dodgeDuration(f.dodge)) f.dodge = null;
  if (f.check && (f.check.t += dt) >= CHECK.dur) f.check = null;
  // Opponent knocked down: back away to a neutral distance and wait (no attacking a downed fighter).
  if (opp.down && !f.ko) { mz = dist < KNOCKDOWN.backOff ? -1 : 0; mx = 0; f.blocking = false; }
  const agility = (84 / f.mass) ** 0.25;
  if (mz > 0 && dist < MIN_GAP + 0.05) mz = 0;
  f.locomotion = !f.move && !f.dodge && !f.check && !f.blocking && !f.ko && !locked && (mz || mx)
    ? (Math.abs(mz) >= Math.abs(mx) ? (mz > 0 ? 'stepFwd' : 'stepBack') : (mx > 0 ? 'stepLeft' : 'stepRight'))
    : null;
  if (f.down) updateDown(f, dt);
  const wantsSprint = !opp.down && (K ? K.has('ShiftLeft') || K.has('ShiftRight') : f.intent === 'in' && dist > 2.5);
  f.sprinting = !!f.locomotion && wantsSprint && !f.exhausted && f.stamina > 0;
  if (f.sprinting) f.locomotion = RUN_OF[f.locomotion];
  // Tired legs: steps get slower and heavier as stamina drains, not only once fully gassed.
  // Chopped legs: every clean leg kick taken slows the footwork for the rest of the fight (up to 40%).
  const legs = 1 - Math.min(0.4, f.legDamage / 50);
  const pace = legs * agility * (f.sprinting ? RUN_PACE[f.locomotion] : f.exhausted ? EXHAUSTED_PACE : WALK_PACE * (1 - 0.35 * tiredness(f)));
  updateStamina(f, dt);

  if (f.move) {
    const mv = f.move;
    f.t += dt;
    if (mv.slam && !f.hitDone && f.t >= mv.slam) {
      f.hitDone = true;
      f.hp = Math.max(0, f.hp - mv.dmg);
      spark(f.bones.Hips.getWorldPosition(V()), false); sfx.fall(4); sfx.crowdSwell(0.9); shake = 0.14;
      if (f.hp <= 0) knockOut(mv.attacker, f, true);
    }
    if (f.t >= moveDuration(f, mv) && f.move === mv) {
      if (mv.onEnd) mv.onEnd(f); else f.move = null;
    }
  }
  if (!f.ko && !f.move) {
    play(f, over && f.won ? 'win' : f.blocking ? 'block' : f.locomotion ?? 'idle', false, f.locomotion ? pace : 1, LOCOMOTION_FADE);
  }

  // Advance the animation, then move the root by exactly what the footwork clips travelled
  // (weighted, so crossfades in and out of a step stay smooth).
  const before = LOCO.map(k => f.actions[k].time);
  updateWeights(f, dt);
  f.mixer.update(dt);
  blendFromPose(f, dt);
  const moved = V(), objRotation = f.obj.getWorldQuaternion(new THREE.Quaternion());
  LOCO.forEach((k, i) => {
    const a = f.actions[k], w = a.getEffectiveWeight();
    if (!a.isRunning() || w <= 0) return;
    const [dx, dz] = travelBetween(f.travel[k], before[i], a.time);
    moved.add(V(dx, 0, dz).applyQuaternion(objRotation).multiplyScalar(w));
  });
  // Near the fence, steps that would push into it are turned along it and angled back toward the centre,
  // so circling (A/D) slides you off the cage and out of the corner instead of pinning you there.
  const radial = f.root.position.clone().setY(0);
  const r0 = radial.length();
  if (r0 > LIMIT - FENCE_ZONE && moved.lengthSq() > 0 && f.locomotion && f.locomotion !== 'stepFwd' && f.locomotion !== 'runFwd') {
    radial.divideScalar(r0);
    const into = moved.dot(radial);
    if (into > 0) {
      const speed = moved.length();
      moved.addScaledVector(radial, -into);                         // drop the push into the fence
      if (moved.lengthSq() < 1e-10) moved.copy(V(-radial.z, 0, radial.x)); // straight back: pick a side
      const near = (r0 - (LIMIT - FENCE_ZONE)) / FENCE_ZONE;        // 0 entering the zone, 1 at the fence
      moved.setLength(speed).addScaledVector(radial, -speed * ANGLE_OUT * near);
    }
  }
  // Knockback from a landed strike: most of it in the first few frames, eased out (no teleport).
  if (f.knock.lengthSq() > 1e-8) {
    const take = f.knock.clone().multiplyScalar(1 - Math.exp(-dt * KNOCK_RATE));
    moved.add(take); f.knock.sub(take);
  }
  f.root.position.add(moved);
  f.vel.copy(moved).divideScalar(Math.max(dt, 1e-4));
  const r = Math.hypot(f.root.position.x, f.root.position.z);
  if (r > LIMIT) { f.root.position.x *= LIMIT / r; f.root.position.z *= LIMIT / r; }
  // The feet reach past the root (a back step plants ~0.4 m behind): push the whole fighter in if one crosses.
  if (!f.move?.locked) {
    f.root.updateMatrixWorld(true);
    let over = 0;
    for (const b of ['LeftFoot', 'RightFoot', 'Head']) {
      const p = f.bones[b].getWorldPosition(V());
      over = Math.max(over, Math.hypot(p.x, p.z) - (FENCE - 0.22));
    }
    if (over > 0) f.root.position.addScaledVector(f.root.position.clone().setY(0).normalize(), -over);
  }
}

function travelAt(tr, t) {
  const { times, x, z } = tr;
  if (t <= times[0]) return [x[0], z[0]];
  for (let i = 1; i < times.length; i++) {
    if (t <= times[i]) {
      const u = (t - times[i - 1]) / (times[i] - times[i - 1]);
      return [x[i - 1] + (x[i] - x[i - 1]) * u, z[i - 1] + (z[i] - z[i - 1]) * u];
    }
  }
  return [x[x.length - 1], z[z.length - 1]];
}
// Travel from t0 to t1 within a looping clip (t1 < t0 means it wrapped around).
function travelBetween(tr, t0, t1) {
  const [x0, z0] = travelAt(tr, t0), [x1, z1] = travelAt(tr, t1);
  if (t1 >= t0) return [x1 - x0, z1 - z0];
  const [xe, ze] = travelAt(tr, tr.dur);
  return [xe - x0 + x1, ze - z0 + z1];
}

// ---------- IK pass (runs after both fighters are animated) ----------
const HAND_CHAINS = { LeftHand: ['LeftArm', 'LeftForeArm', 'LeftHand'], RightHand: ['RightArm', 'RightForeArm', 'RightHand'] };
const FOOT_CHAINS = { LeftFoot: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], RightFoot: ['RightUpLeg', 'RightLeg', 'RightFoot'] };
// Elbow strikes aim the elbow joint itself: shoulder → upper arm → elbow.
const ELBOW_CHAINS = { LeftForeArm: ['LeftShoulder', 'LeftArm', 'LeftForeArm'], RightForeArm: ['RightShoulder', 'RightArm', 'RightForeArm'] };
const DOWN = V(0, -1, 0);
const midpoint = (a, b) => a.getWorldPosition(V()).lerp(b.getWorldPosition(V()), 0.5);

const UP = V(0, 1, 0), qTmp = new THREE.Quaternion();
const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

// Whole-body motion layered on the clip: face the opponent square, lean into movement,
// and move hips and shoulders with each procedural step so walking isn't legs-only.
function bodyMotion(f, opp, dt, forward) {
  const B = f.bones, mv = f.move;
  // Strikes and grappling keep the clip's own rotation (the body turns into the punch).
  const fade = (value, on) => THREE.MathUtils.clamp(value + (on ? dt : -dt) * 5, 0, 1);
  const free = !mv?.locked && !f.ko;
  // Both fade out (over 0.2 s) rather than switch off when a takedown or knockout begins.
  f.squareWeight = fade(f.squareWeight, free && !mv?.limb);
  // Footwork clips step along the clip's own forward, so the hips stay in the clip's stance while stepping.
  f.hipSquare = fade(f.hipSquare, free && !mv?.limb && !f.locomotion);
  f.obj.rotation.y = -f.stanceYaw * SQUARE_HIPS * f.hipSquare;
  f.obj.updateMatrixWorld(true);
  const w = f.squareWeight;
  if (w <= 0.001) return;

  // Twist the spine so the chest faces the opponent fully.
  const toOpp = opp.bones.Hips.getWorldPosition(V()).sub(B.Hips.getWorldPosition(V()));
  const err = THREE.MathUtils.clamp(wrapAngle(Math.atan2(toOpp.x, toOpp.z) - lineYaw(B.LeftArm, B.RightArm)), -1.1, 1.1) * w;
  rotateWorld(B.Spine, qTmp.setFromAxisAngle(UP, err * 0.3));
  rotateWorld(B.Spine1, qTmp.setFromAxisAngle(UP, err * 0.35));
  rotateWorld(B.Spine2, qTmp.setFromAxisAngle(UP, err * 0.35));

  // While a procedural (turning-in-place) foot is in the air: hips rise a little and shift over the standing foot, shoulders counter-rotate.
  const stepping = f.feet.left.step ? f.feet.left : f.feet.right.step ? f.feet.right : null;
  if (stepping) {
    const s = Math.sin(Math.PI * Math.min(1, stepping.step.t)) * w;
    const standing = (stepping === f.feet.left ? f.feet.right : f.feet.left).foot.getWorldPosition(V());
    const hips = B.Hips.getWorldPosition(V());
    const shift = standing.sub(hips).setY(0), len = shift.length();
    if (len > 1e-3) hips.addScaledVector(shift, (Math.min(0.035, len) / len) * s);
    hips.y += 0.018 * s;
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hips));
    B.Hips.updateMatrixWorld(true);
    rotateWorld(B.Spine1, qTmp.setFromAxisAngle(UP, (stepping === f.feet.left ? 1 : -1) * 0.07 * s));
  }
}

// Slip/pull: bend the spine off the centre line and sink the hips, rising in and out over DODGE.dur.
function dodgeMotion(f, forward) {
  if (!f.dodge) return;
  const B = f.bones, k = Math.min(1, f.dodge.t / DODGE.dur);
  const s = k < DODGE.peak ? smoothstep(k / DODGE.peak, 0, 1) : 1 - smoothstep((k - DODGE.peak) / (1 - DODGE.peak), 0, 1);
  const left = V(forward.z, 0, -forward.x);
  const headBefore = B.Head.getWorldPosition(V());
  let wanted;
  if (f.dodge.dir === 'down') {
    // Duck: bend the knees (the foot IK keeps the feet planted) and fold slightly forward at the waist,
    // so the head drops under a hook instead of moving sideways. Quick down, hold, then rise.
    const u = f.dodge.t / DUCK.dur;
    const d = u < DUCK.in ? smoothstep(u / DUCK.in, 0, 1) : u < DUCK.out ? 1 : 1 - smoothstep((u - DUCK.out) / (1 - DUCK.out), 0, 1);
    rotateWorld(B.Spine, qTmp.setFromAxisAngle(left, DUCK.lean * d));
    const hips = B.Hips.getWorldPosition(V());
    hips.y -= DUCK.drop * d;
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hips));
    B.Hips.updateMatrixWorld(true);
    return;
  }
  if (f.dodge.dir === 'back') {
    for (const b of [B.Spine, B.Spine1, B.Spine2]) rotateWorld(b, qTmp.setFromAxisAngle(left, (-DODGE.lean / 3) * s));
    wanted = forward.clone().multiplyScalar(-DODGE.head * s);
  } else {
    const side = f.dodge.dir === 'left' ? 1 : -1; // +left axis is the fighter's left
    for (const b of [B.Spine, B.Spine1, B.Spine2]) rotateWorld(b, qTmp.setFromAxisAngle(forward, (-DODGE.lean / 3) * side * s));
    rotateWorld(B.Spine1, qTmp.setFromAxisAngle(UP, DODGE.twist * side * s)); // shoulders turn into the slip
    wanted = left.clone().multiplyScalar(DODGE.head * side * s);
  }
  // Move the hips so the head ends exactly `wanted` off its line, whatever the lean produced in this stance.
  const moved = B.Head.getWorldPosition(V()).sub(headBefore).setY(0);
  const hips = B.Hips.getWorldPosition(V()).add(wanted.sub(moved).clampLength(0, 0.2));
  hips.y -= DODGE.drop * s;
  B.Hips.position.copy(B.Hips.parent.worldToLocal(hips));
  B.Hips.updateMatrixWorld(true);
}

// 0 when fresh, rising below 40% stamina, 1 when gassed out.
const TIRED_GUARD_DROP = 0.22; // metres the gloves sink when fully gassed
const tiredness = f => (f.exhausted ? 1 : THREE.MathUtils.clamp((40 - f.stamina) / 40, 0, 1));

// What a tired fighter looks like: shoulders slump and the guard sags, the torso hunches forward, the
// chest heaves with hard breathing, and every step rolls the body side to side with heavy, flat feet.
function tiredMotion(f, forward, dt) {
  const target = f.move?.locked || f.down ? 0 : tiredness(f);
  f.tiredWeight = THREE.MathUtils.lerp(f.tiredWeight ?? 0, target, 1 - Math.exp(-dt * 2)); // eases in and out
  const k = f.tiredWeight;
  if (k < 0.01) return;
  const B = f.bones, left = V(forward.z, 0, -forward.x);
  const breathe = Math.sin(simTime * (2.2 + 1.3 * k) * Math.PI); // faster breaths the more tired
  rotateWorld(B.Spine, qTmp.setFromAxisAngle(left, 0.1 * k));
  rotateWorld(B.Spine1, qTmp.setFromAxisAngle(left, (0.2 + 0.05 * breathe) * k));   // hunch, heaving
  rotateWorld(B.Neck, qTmp.setFromAxisAngle(left, -0.15 * k));                      // chin stays up a bit
  if (!f.move && !f.blocking) {
    // Guard sags: the gloves drop from the cheekbones to chest height and drift apart.
    for (const [s, side] of [['Left', 1], ['Right', -1]]) {
      const hand = B[`${s}Hand`].getWorldPosition(V());
      hand.y -= TIRED_GUARD_DROP * k;
      hand.addScaledVector(left, 0.05 * side * k);
      twoBoneIK(B[`${s}Arm`], B[`${s}ForeArm`], B[`${s}Hand`], hand, 1, DOWN);
    }
  }
  // Knees soften under the weight. Only while the foot IK keeps the feet on the canvas (not walking or
  // kicking): lowering the hips moves the whole leg, so otherwise the feet would sink into the floor.
  if (!f.locomotion && !isLegStrike(f.move) && !f.check) {
    const sink = B.Hips.getWorldPosition(V());
    sink.y -= 0.04 * k;
    B.Hips.position.copy(B.Hips.parent.worldToLocal(sink));
    B.Hips.updateMatrixWorld(true);
  }
  // Heavy steps: the upper body rolls toward the planted foot on each step.
  if (f.locomotion) {
    const a = f.actions[f.locomotion], phase = (a.time / a.getClip().duration) * Math.PI * 2;
    rotateWorld(B.Spine, qTmp.setFromAxisAngle(forward, Math.sin(phase) * 0.07 * k));
  }
}

function applyIK(f, opp, dt) {
  if (f.ragdoll) return;
  const B = f.bones, mv = f.move;
  f.obj.updateMatrixWorld(true);
  const forward = V(0, 0, 1).applyQuaternion(f.root.quaternion);
  bodyMotion(f, opp, dt, forward);
  dodgeMotion(f, forward);
  tiredMotion(f, forward, dt);

  // Feet: plant and step while standing; free during kicks and knees, grappling, getting up and knockouts.
  const planted = !f.ko && !mv?.locked && !isLegStrike(mv) && !f.locomotion;
  f.feet.left.update(dt, planted, f.feet.right, forward);
  f.feet.right.update(dt, planted, f.feet.left, forward);
  // Kick check: lift the lead (left) knee so the shin turns out to meet the kick, then set it back down.
  if (f.check) {
    const s = Math.sin(Math.PI * Math.min(1, f.check.t / CHECK.dur));
    const foot = B.LeftFoot.getWorldPosition(V());
    foot.y += CHECK.lift * s;
    foot.addScaledVector(forward, 0.1 * s);
    twoBoneIK(B.LeftUpLeg, B.LeftLeg, B.LeftFoot, foot, 1, forward);
  }
  // Footsteps: a soft scuff each time a foot comes back down onto the canvas.
  f.footUp ??= {};
  for (const s of ['Left', 'Right']) {
    const h = B[`${s}Foot`].getWorldPosition(V()).y - f.footGround;
    if (h > 0.05) f.footUp[s] = true;
    else if (f.footUp[s] && h < 0.02) { f.footUp[s] = false; sfx.step(f.sprinting ? 1 : 0.5); }
  }

  // Look at the opponent's head (neck takes some of the turn, head the rest).
  f.lookWeight = THREE.MathUtils.clamp(f.lookWeight + (f.ko || mv?.locked ? -dt : dt) * 4, 0, 1);
  const oppHead = opp.bones.Head.getWorldPosition(V());
  lookAt(B.Neck, oppHead, f.forwardLocal.Neck, 0.6, 0.4 * f.lookWeight);
  lookAt(B.Head, oppHead, f.forwardLocal.Head, 0.8, 0.6 * f.lookWeight);

  // Strikes: pull the fist/foot onto the target around the moment of impact.
  if (mv?.limb && !opp.ko) {
    const w = Math.exp(-(((f.t - mv.hit) / 0.13) ** 2));
    // The strike commits to where the target was AIM_COMMIT before impact, so a late slip makes it miss.
    let target = f.aimPoint;
    if (!target) {
      target = strikePoint(mv, opp);
      target.addScaledVector(V().subVectors(f.root.position, opp.root.position).setY(0).normalize(), 0.08);
      // Leg kicks keep tracking: the target leg barely moves unless it's lifted to check, and then
      // the kick should land on that shin rather than whiff.
      if (f.t >= mv.hit - AIM_COMMIT && mv.target !== 'leg') f.aimPoint = target;
    }
    const chain = HAND_CHAINS[mv.limb] ?? FOOT_CHAINS[mv.limb] ?? ELBOW_CHAINS[mv.limb]; // knees: the clip drives them
    if (chain) {
      // Steer only a limb that is already heading for the target. Early in a hook the fist is still out to the
      // side, and bending it round by nearly half a turn flips the arm from one side to the other between
      // frames. The steering fades in and out at a limited rate, so it never switches on or off in one frame.
      const [up, , end] = chain.map(n => B[n]);
      const base = up.getWorldPosition(V());
      const aligned = end.getWorldPosition(V()).sub(base).normalize().dot(target.clone().sub(base).normalize());
      const gate = mv.limb.endsWith('Foot') ? 1 : smoothstep(aligned, -0.5, 0.05); // kicks track fine as they are
      f.aimSteer = THREE.MathUtils.clamp(gate, f.aimSteer - dt * AIM_STEER_RATE, f.aimSteer + dt * AIM_STEER_RATE);
      twoBoneIK(...chain.map(n => B[n]), target, w * f.aimSteer, mv.limb.endsWith('Foot') ? forward : DOWN);
    }
  }

  // Guard: high guard covers the face along the line to the attacker; body guard (Space+Shift) brings the
  // gloves down in front of the stomach with the elbows tucked over the ribs.
  f.guardWeight = THREE.MathUtils.clamp((f.guardWeight ?? 0) + (f.blocking && !mv ? dt : -dt) * 10, 0, 1);
  if (f.guardWeight > 0.001) {
    const head = B.Head.getWorldPosition(V());
    const toOpp = opp.bones.Head.getWorldPosition(V()).sub(head).setY(0).normalize();
    const side = V().crossVectors(UP, toOpp).normalize(); // fighter's left when facing the opponent
    const low = f.guard === 'body';
    const centre = low ? B.Spine1.getWorldPosition(V()) : head;
    const guardAt = s => centre.clone().addScaledVector(toOpp, low ? 0.2 : GUARD.forward)
      .addScaledVector(side, (low ? 0.09 : GUARD.apart) * s).setY(centre.y - (low ? 0 : GUARD.drop));
    twoBoneIK(B.LeftArm, B.LeftForeArm, B.LeftHand, guardAt(1), f.guardWeight, DOWN);
    twoBoneIK(B.RightArm, B.RightForeArm, B.RightHand, guardAt(-1), f.guardWeight, DOWN);
  }

  // Double-leg: hands reach for and hold the opponent's thighs until the slam.
  if (mv?.grab) {
    const k = f.t / (mv.partner.td.impact / TD_SPEED);
    const w = 0.9 * smoothstep(k, 0.1, 0.45) * (1 - smoothstep(k, 0.85, 1.05));
    const P = mv.partner.bones;
    twoBoneIK(B.LeftArm, B.LeftForeArm, B.LeftHand, midpoint(P.RightUpLeg, P.RightLeg), w, DOWN);
    twoBoneIK(B.RightArm, B.RightForeArm, B.RightHand, midpoint(P.LeftUpLeg, P.LeftLeg), w, DOWN);
  }
}

// ---------- Broadcast camera ----------
// Filmed like a cageside TV camera: it rides a rail outside the fence, an operator walks it around at a
// limited speed to stay side-on to the action, and framing is done with the lens (field of view), which
// gives the flat, compressed telephoto look of a real broadcast. Styles mirror UFC 6's Tight/Medium/Wide.
const CAMERA_STYLES = { Tight: 1.4, Medium: 2.4, Wide: 3.8 }; // metres of space framed around the fighters
// height: high enough that the line of sight to the feet clears the fence top (2 m at the cage edge).
const CAM = { outside: 3.1, height: 3.3, walk: 0.9, accel: 1.8, zoomRate: 3, aimRate: 6 }; // outside: rail distance past the fence
const FOV_WIDEN = 1.35; // show more of the cage around the fighters
let cameraStyle = 'Medium', camAngle = 0, camSpeed = 0, camPunch = 1;
const camTarget = V(0, 1.1, 0);

function broadcastCamera(you, cpu, dt, grappling) {
  // Frame the bodies (hips), not the roots: during takedowns the bodies travel away from their roots.
  const a = you.bones.Hips.getWorldPosition(V()), b = cpu.bones.Hips.getWorldPosition(V());
  const mid = a.clone().lerp(b, 0.5).setY(0);
  const line = V().subVectors(b, a).setY(0);
  const spread = line.length();
  // Side-on: the rail point on the perpendicular to the fighters' line, on whichever side the camera already is.
  const perp = V(-line.z, 0, line.x).normalize();
  let want = Math.atan2(perp.x, perp.z);
  if (Math.abs(wrapAngle(want - camAngle)) > Math.PI / 2) want = wrapAngle(want + Math.PI);
  // The operator walks the rail: speeds up and slows down instead of turning around in one frame.
  const wantSpeed = THREE.MathUtils.clamp(wrapAngle(want - camAngle) * 2, -CAM.walk, CAM.walk);
  camSpeed += THREE.MathUtils.clamp(wantSpeed - camSpeed, -CAM.accel * dt, CAM.accel * dt);
  camAngle += camSpeed * dt;

  const someoneDown = you.down || cpu.down || you.ko || cpu.ko;
  const low = grappling || someoneDown;
  const rail = FENCE + CAM.outside;
  camera.position.set(Math.sin(camAngle) * rail, FLOOR + CAM.height, Math.cos(camAngle) * rail);

  // Aim at the action with a little operator lag and handheld sway.
  const now = performance.now() / 1000;
  const aim = mid.clone().setY(FLOOR + (low ? 0.55 : 1.05));
  camTarget.lerp(aim, 1 - Math.exp(-dt * CAM.aimRate));
  const look = camTarget.clone().add(V(Math.sin(now * 1.3) * 0.02, Math.sin(now * 1.7) * 0.015, 0));
  // Impact shake: a quick decaying wobble (about 18 Hz), not new random jitter every frame.
  if (shake > 0.001) { look.x += Math.sin(now * 113) * shake * 0.5; look.y += Math.sin(now * 97 + 1) * shake * 0.5; shake *= Math.exp(-dt * 10); }
  camera.lookAt(look);

  // Zoom with the lens to fit both fighters plus the style's margin (wider for knockdowns, never stuck there).
  const dist = camera.position.distanceTo(look);
  const width = spread + CAMERA_STYLES[cameraStyle] + (someoneDown ? 1.2 : 0);
  const fitWidth = 2 * Math.atan(width / 2 / dist / camera.aspect);
  const fitHeight = 2 * Math.atan(1.3 / dist);
  camPunch = THREE.MathUtils.lerp(camPunch, 1, 1 - Math.exp(-dt * 5));
  const fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.max(fitWidth, fitHeight)) * camPunch * FOV_WIDEN, 12, 75);
  camera.fov = THREE.MathUtils.lerp(camera.fov, fov, 1 - Math.exp(-dt * CAM.zoomRate));
  camera.updateProjectionMatrix();
}

// ---------- Simulation ----------
function simulate(dt) {
  simTime += dt;
  if (fighters.length === 2) {
    const [you, cpu] = fighters;
    if (!net && !over && !cpu.move?.locked) cpuThink(cpu, you, dt);
    updateFighter(you, cpu, dt);
    updateFighter(cpu, you, dt);
      applyIK(you, cpu, dt);
    applyIK(cpu, you, dt);
    checkStrike(you, cpu);
    checkStrike(cpu, you);
    updateDebug(you, you.move?.limb);
    updateDebug(cpu, cpu.move?.limb);
    const sep = V().subVectors(cpu.root.position, you.root.position);
    const d = sep.length(); sep.normalize();
    const grappling = you.move?.locked || cpu.move?.locked;
    if (d < MIN_GAP && !you.ko && !cpu.ko && !grappling) { you.root.position.addScaledVector(sep, -(MIN_GAP - d) / 2); cpu.root.position.addScaledVector(sep, (MIN_GAP - d) / 2); }
    broadcastCamera(you, cpu, dt, grappling);
    if (net?.role === 'host' && (snapTimer += dt) >= SNAPSHOT_EVERY) { snapTimer = 0; net.send(snapshot()); }
  }
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]; s.t += dt;
    s.m.scale.setScalar(1 + s.t * 12); s.m.material.opacity = 1 - s.t / 0.18;
    if (s.t > 0.18) { scene.remove(s.m); s.m.material.dispose(); sparks.splice(i, 1); }
  }
}

// ---------- Input ----------
// Five strike/grapple keys (Q E R F C) plus Space for defense; Shift, V and the WASD direction held at the
// time change what they throw. (No Ctrl: Ctrl+R/W would reload or close the browser tab.)
//   Q  jab        · Shift lead hook  · V lead elbow · S held: jab to the body
//   E  cross      · Shift rear hook  · V rear elbow · S held: cross to the body
//   R  uppercut   · Shift overhand   · V knee       · S held: liver hook
//   F  body kick  · W front kick · D head kick · A thigh kick · S calf kick · Shift spinning back kick · V lead knee
//   C  takedown
//   Space: hold high guard (+Shift body guard), tap to parry; +A/D slip, +S pull back, +W duck, +F check kick
function strikeFor(code, keys) {
  const shift = keys.has('ShiftLeft') || keys.has('ShiftRight'), v = keys.has('KeyV'), low = keys.has('KeyS');
  switch (code) {
    case 'KeyQ': return v ? 'leadElbow' : shift ? 'hook' : low ? 'bodyJab' : 'jab';
    case 'KeyE': return v ? 'rearElbow' : shift ? 'rearHook' : low ? 'bodyCross' : 'cross';
    case 'KeyR': return v ? 'knee' : shift ? 'overhand' : low ? 'bodyHook' : 'uppercut';
    case 'KeyF': return v ? 'leadKnee' : shift ? 'spinKick' : keys.has('KeyW') ? 'frontKick'
      : keys.has('KeyD') ? 'headKick' : keys.has('KeyA') ? 'thighKick' : low ? 'calfKick' : 'bodyKick';
  }
  return null;
}
const DODGE_KEYS = { KeyA: 'left', KeyD: 'right', KeyS: 'back', KeyW: 'down' };
// A gameplay key pressed by fighter f (this computer's player, or online the other player, from a message).
function pressKey(f, code) {
  if (code === 'Space' && f.down) mash(f);
  if (code === 'Space' && !f.down) startParry(f); // every guard starts with a parry window
  if (f.keys.has('Space')) {
    if (DODGE_KEYS[code]) startDodge(f, DODGE_KEYS[code]);
    if (code === 'KeyF') startCheck(f);
  } else {
    const strike = strikeFor(code, f.keys);
    if (strike) startMove(f, strike);
  }
  if (code === 'KeyC') attemptTakedown(f, opponentOf(f));
}
// Typing a room code must not throw punches.
const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '');
function onKeyDown(e) {
  if (typing(e)) return;
  keys.add(e.code);
  sfx.unlock();
  if (e.code === 'KeyM' && !e.repeat) flash(sfx.toggleMute() ? 'SOUND OFF' : 'SOUND ON');
  if (e.code === 'Space') e.preventDefault();
  if (fighters.length !== 2 || e.repeat) return;
  if (e.code === 'KeyH') { showHitboxes = !showHitboxes; for (const f of fighters) f.debug.group.visible = showHitboxes; }
  if (e.code === 'KeyB') {
    const styles = Object.keys(CAMERA_STYLES);
    cameraStyle = styles[(styles.indexOf(cameraStyle) + 1) % styles.length];
    flash(`CAMERA: ${cameraStyle.toUpperCase()}`);
  }
  if (e.code === 'Enter' && authority()) { resetFight(); netEvent({ t: 'reset' }); }
  if (!GAME_KEYS.has(e.code)) return;
  net?.send({ t: 'kd', c: e.code });
  pressKey(fighters[localIndex], e.code);
}
function onKeyUp(e) {
  if (!keys.delete(e.code)) return;
  if (GAME_KEYS.has(e.code)) net?.send({ t: 'ku', c: e.code });
}
function onBlur() {
  if ([...keys].some(code => GAME_KEYS.has(code))) net?.send({ t: 'clear' });
  keys.clear();
}

// ---------- Online messages ----------
// Host → guest, 30 times a second. Strikes in progress are included so a strike the guest missed (or started
// when the host did not) is put right.
function snapshot() {
  return {
    t: 'snap',
    f: fighters.map(f => ({
      x: f.root.position.x, z: f.root.position.z, r: f.root.rotation.y,
      hp: f.hp, st: f.stamina, cap: f.staminaCap, ex: f.exhausted, leg: f.legDamage,
      mv: f.move?.limb ? MOVE_NAME.get(f.move) : '', mt: f.t,
    })),
  };
}
const POSITION_SLACK = { moving: 0.3, still: 0.04, theirs: 0.03 }; // metres
function applySnapshot(snap) {
  const late = (net.rtt() || 100) / 1000;
  snap.f.forEach((s, i) => {
    const f = fighters[i];
    Object.assign(f, { hp: s.hp, stamina: s.st, staminaCap: s.cap, exhausted: s.ex, legDamage: s.leg });
    // Strikes: start one of the other player's that this computer missed (never this player's own: the host's
    // copy of those runs half a ping behind, so it would throw them twice); cancel one the host never threw.
    const mine = isLocal(f);
    const name = f.move?.limb ? MOVE_NAME.get(f.move) : '';
    if (!mine && s.mv && s.mv !== name && !f.move && !f.ko && !f.down && s.mt < MOVES[s.mv].hit) {
      setMove(f, MOVES[s.mv]);
      f.t = s.mt;
      f.actions[MOVES[s.mv].anim].time += s.mt * STRIKE_SPEED;
    } else if (!s.mv && name && f.t > (mine ? late + 0.15 : 0.15)) {
      holdPose(f, 0.12);
      f.move = null;
    }
    // Positions: ease toward the host's. The host applies this player's own keys half a ping late, so its copy
    // of them trails a little: only a real disagreement is corrected.
    if (f.ragdoll || f.ko || f.pair || f.move?.locked || f.down) return;
    const dx = s.x - f.root.position.x, dz = s.z - f.root.position.z, err = Math.hypot(dx, dz);
    // While this player is moving, the host's copy trails by half a ping; once they stand still it must agree.
    const slack = !mine ? POSITION_SLACK.theirs : f.locomotion || f.move || f.dodge ? POSITION_SLACK.moving : POSITION_SLACK.still;
    if (err > 1.5) { f.root.position.x = s.x; f.root.position.z = s.z; f.knock.set(0, 0, 0); } // far out: jump
    else if (err > slack) f.knock.add(V(dx, 0, dz).multiplyScalar((err - slack) / err * 0.5));
    if (!mine) f.root.rotation.y += wrapAngle(s.r - f.root.rotation.y) * 0.3;
  });
}
function receive(msg) {
  if (!net || fighters.length !== 2) return;
  const other = fighters[1 - localIndex];
  switch (msg.t) {
    case 'kd': other.keys.add(msg.c); pressKey(other, msg.c); break;
    case 'ku': other.keys.delete(msg.c); break;
    case 'clear': other.keys.clear(); break;
  }
  if (net.role !== 'guest') return;
  // Decisions from the host.
  switch (msg.t) {
    case 'hit': {
      applyHit(msg);
      msg.hp.forEach((hp, k) => { fighters[k === 0 ? msg.a : msg.d].hp = hp; });
      msg.st.forEach((st, k) => { fighters[k === 0 ? msg.a : msg.d].stamina = st; });
      break;
    }
    case 'td': attemptTakedown(fighters[msg.a], fighters[msg.d], msg); break;
    case 'up': if (fighters[msg.i].down) getUpFromKnockdown(fighters[msg.i]); break;
    case 'counted': { const f = fighters[msg.i]; const by = f.down?.by ?? opponentOf(f); f.down = null; knockOut(by, f, true); break; }
    case 'reset': resetFight(); break;
    case 'snap': applySnapshot(msg); break;
  }
}

// ---------- The fight contract ----------
// createFight({ scene, arena, fighters, camera? }) puts two fighters in the arena's cage and returns
//   update(dt)    advance the fight; call once per frame (dt in seconds)
//   getState()    { phase, round, timeLeft, fighters: [{ name, health, stamina, maxStamina }], winner }
//   onEvent(cb)   cb({ type: 'message', text, sub }) for on-screen messages; text '' clears; returns an unsubscribe
//   camera        the broadcast camera to render with during the fight (the page keeps its aspect up to date)
//   dispose()     remove the fighters and the keyboard listeners
//   goOnline({ role, send, rtt }) / goOffline() / receive(msg)   two-player play over a connection (src/net/)
// arena: { bounds: { inradius, floorY }, spawnPoints: { red, blue } } as createArena returns. Without one,
// the fight uses its old 6.47 m cage at floor height 0.
// fighters: two { name, model, height, weight, skin, shorts, gloves }; index 0 is the player, 1 the CPU.
// shortcut: fight state lives at module level, so only one fight can exist at a time; fine for one cage.
export const ROSTER = { MODELS, SKINS, COLORS, HEIGHTS, WEIGHTS, label };
export const DEFAULT_FIGHTERS = [
  { name: 'You', model: 'Character_Male_34', height: '1.80', weight: 'Middleweight', skin: SKINS.Tan, shorts: COLORS.Red, gloves: COLORS.Black },
  { name: 'CPU', model: 'Character_Male_45', height: '1.80', weight: 'Middleweight', skin: SKINS.Brown, shorts: COLORS.Blue, gloves: COLORS.White },
];

export function createFight({ scene: target, arena, fighters: picks = DEFAULT_FIGHTERS, camera: cam } = {}) {
  if (scene) throw new Error('createFight: dispose the current fight first');
  scene = target;
  camera = cam ?? new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 400);
  const bounds = arena?.bounds;
  FENCE = bounds ? bounds.inradius + 0.2 : 6.47; // arena bounds already sit 0.2 m inside the fence
  LIMIT = FENCE - 0.47;
  FLOOR = bounds?.floorY ?? 0;
  SPAWNS = arena?.spawnPoints ?? null;
  camTarget.set(0, FLOOR + 1.1, 0);
  over = true; lastMessage = '';
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', onBlur);
  let phase = 'loading', disposed = false;
  Promise.all(picks.map(buildFighter)).then(loaded => {
    if (disposed) { for (const f of loaded) { scene?.remove(f.root); } return; }
    fighters = loaded;
    bindKeys();
    resetFight();
    phase = 'fight';
  }).catch(err => { phase = 'error'; console.error(err); say('Could not load fighters', err.message); });

  const fight = {
    camera,
    update(dt) { if (fighters.length === 2) simulate(Math.min(dt, 0.05)); },
    getState() {
      if (fighters.length === 2) phase = fighters.some(f => f.ko) ? 'ko' : fighters.some(f => f.down) ? 'knockdown' : 'fight';
      const winner = fighters.find(f => f.won);
      return {
        phase, round: 1, timeLeft: null, winner: winner ? fighters.indexOf(winner) : null,
        fighters: fighters.map((f, i) => ({
          name: net ? (i === localIndex ? 'You' : 'Opponent') : picks[i].name ?? (i ? 'CPU' : 'You'), height: f.height, mass: f.mass,
          health: f.hp, stamina: f.stamina, maxStamina: f.staminaCap, exhausted: f.exhausted,
        })),
      };
    },
    onEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    reset: () => fighters.length === 2 && resetFight(),
    // role 'host' plays red (fighters[0]), 'guest' blue. send(msg) delivers a message to the other computer in
    // order; rtt() is the round trip in milliseconds. The host restarts the fight for both.
    goOnline({ role, send, rtt }) {
      net = { role, send, rtt };
      localIndex = role === 'guest' ? 1 : 0;
      keys.clear();
      bindKeys();
      if (fighters.length === 2) resetFight(); // both start from the corners; the host's reset message repeats it
      netEvent({ t: 'reset' });
    },
    goOffline() {
      net = null; localIndex = 0;
      keys.clear();
      bindKeys();
      if (fighters.length === 2) resetFight();
    },
    receive,
    get online() { return net ? net.role : null; },
    dispose() {
      disposed = true;
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onBlur);
      for (const f of fighters) { f.mixer.stopAllAction(); scene.remove(f.root); scene.remove(f.debug.group); }
      for (const sp of sparks) scene.remove(sp.m);
      sparks.length = 0; fighters = []; listeners.clear(); keys.clear(); clearTimeout(flashTimer);
      scene = null;
      delete window.cageRivals;
    },
  };
  // Debug hook for automated checks in the browser console.
  // step(seconds) advances the game at 60 fps without waiting for real frames.
  window.cageRivals = {
    fight, fighters: () => fighters, startMove, startDodge, startParry, startCheck, attemptTakedown, takedownChance, keys, mash,
    step: seconds => { for (let t = 0; t < seconds; t += 1 / 60) simulate(1 / 60); },
  };
  return fight;
}
