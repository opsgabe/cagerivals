import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { FootPlanter, lookAt, rotateWorld, setWorldQuaternion, twoBoneIK } from '../characters/ik.js';
import { STRIKERS, createDebug, strikerPosition, sweepStrike, updateDebug } from './hitboxes.js';
import { Ragdoll } from '../characters/ragdoll.js';
import { leatherNormalMap } from '../characters/leather.js';
import {
  BODIES, HAIRSTYLES, HAIR_COLORS, KIT_TO_MIXAMO, OUTFITS, SKIN_TONES, bindRetarget, loadBody, retarget,
} from '../characters/base-character.js';
import { shapeBody } from '../characters/body-shape.js';
import * as audio from '../audio/audio.js';
import { SNAP_HZ, INTERP_DELAY, NET_KEYS, applyFighter, createSnapBuffer, encodeFighter } from './net-sync.js';
import { createRoundClock } from '../shell/round-clock.js';
import { STAT_KINDS, decide, scoreFight } from './scoring.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const smoothstep = THREE.MathUtils.smoothstep;

// ---------- Roster & customization ----------
const COLORS = { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3' };
const HEIGHTS = { 'Short (172 cm)': '1.72', 'Average (180 cm)': '1.80', 'Tall (190 cm)': '1.90' };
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
  koFront: 'ko/Falling_Forward_Death', // knocked out by a body shot: folds and falls forward (KO_FALL)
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
// A fighter can keep the guard up through the flinch of a blocked shot (HITS.guard), so a combination can't walk
// through it on the second punch; any other move drops the guard.
const guarding = f => !f.move || f.move === HITS.guard;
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
  guard:     { anim: 'blockHit', dur: 0.3 },
};
// Graze: the glove only skims the target. Happens when the punch lands at the edge of the glove (distance),
// off the line it was thrown on (angle), or before full extension / after it starts coming back (timing).
const KICK_SOAK = 0.4;      // share of a head kick's damage that gets through a high guard
const GRAZE_EDGE = 0.5;     // share of the glove radius left touching: past this, only the edge connects
const GRAZE_EARLY = 0.05;   // seconds before the measured peak that still counts as full extension
const GRAZED = { anim: 'hitHeadLight', dur: 0.25 };
// A missed strike overextends: control comes back this much later, and the opponent can counter in the gap.
const WHIFF_RECOVERY = 0.25;
// Practice mode (P cycles): what the CPU does. null = normal fight.
const PRACTICE = [null, 'still', 'block', 'slip', 'back'];
const PARRIED = { anim: 'blockHit', dur: 0.6 }; // knocked off balance: a window to counter
// Taking a shot: these moves are reactions, not your own work, so stamina still comes back during them.
const REACTIONS = new Set([...Object.values(HITS), GRAZED, PARRIED]);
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
// recover: share of the (trimmed) max you need back before you can fight again, so the bar looks the same
// when it comes back at any max (a fixed 30 was 75% of a 40 bar).
const STAMINA = { sprintDrain: 24, regenRest: 16, regenWalk: 8, regenBlock: 3, exhaustCut: 10, minCap: 40, recover: 0.2 };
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
// The ground game: a finished takedown holds the final pose while both fighters mash Space. control runs 0..1:
// the top fighter's presses push it up, the bottom fighter's pull it down, and it drifts back toward `rest` (the
// top has the edge). Full = a ground-and-pound burst (damage, and a stoppage if it finishes them); empty = the
// bottom fighter scrambles free. If neither wins in `max` seconds the ref stands them up.
const GROUND = { start: 0.6, rest: 0.6, pull: 0.2, press: 0.085, settle: 0.5, max: 9, burst: 5, afterBurst: 0.5, drain: [2.5, 3] };
// A ground-and-pound burst is punches thrown by IK on top of the held pose (there is no ground-punch clip):
// the fist cocks over the shoulder and drives into the head, hands alternating, each landing at `land`.
const GNP = { punches: 3, every: 0.28, land: 0.55, cock: 0.62, end: 0.14 };
const KNOCK_DECAY = 9; // 1/s: knockback velocity falls off this fast (travel = speed / decay)
const KO_HOLD = 3; // seconds the knockout plays before the phase turns 'over'
// A standing knockout is a hybrid: a knockout clip plays for `handoff` seconds (the knees give out, the hips
// drop, the head snaps away from the shot), then the body goes to the ragdoll, which carries on from the clip's
// pose and motion and goes from stiff to limp as it falls. Head shots fall back (the `knockdown` clip), turned
// with the blow so the fall follows the shot; body shots fold forward (`koFront`).
// speed: clip playback; push: metres the shot carries the body; snap: radians the head and neck are rocked.
// fling: m/s the shot still carries at head height when the ragdoll takes over (less toward the feet), so the body
// keeps going the way it was hit. twist: share of the angle between straight back and the shot's line the body
// turns through (in the first `twistTime` s). spin: share of the clip's own turn while falling that is kept.
const KO_FALL = { handoff: 0.5, speed: 1.25, push: 0.3, snap: 0.75, fling: 1.3, twist: 0.7, twistTime: 0.3, spin: 0.5 };
// Every landed strike rocks the target on top of its hit clip: the head and neck snap along the shot, body shots
// fold the torso, leg kicks buckle the leg. A quick out and a ~0.25 s spring back with a little overshoot.
// head, body: radians at full size (a clean heavy shot); leg: metres the hips drop (the pelvis tips 2.5 rad per
// metre). Clean light head shots, grazes and guarded shots scale it down.
const ROCK = { head: 0.42, body: 0.3, leg: 0.05, light: 0.55, graze: 0.25, guard: 0.12, period: 0.3, decay: 11 };
// Hit-stop: the whole fight freezes for an instant on contact (seconds), longest on clean heavy shots.
const HIT_STOP = { heavy: 0.065, clean: 0.045, light: 0.025, ko: 0.09 };
const KNOCKED_DOWN = { anim: 'knockdown', speed: 1.3, dur: Infinity, locked: true, immune: true };
const FENCE_ZONE = 1.2, ANGLE_OUT = 0.6; // cornered footwork: how near the fence it kicks in, how hard it angles out
const TURN_RATE = 4;         // max rad/s when turning to face the opponent
const SQUARE_HIPS = 0.6;     // share of the bladed stance the whole body turns back toward the opponent
const LOCOMOTION_FADE = 0.25;
const STUFFED = { anim: 'hitBody', dur: 0.7, locked: true };
// Get-ups end as soon as the body is standing (upright: hips back at stance height) and turn to face the
// opponent on the way up, instead of playing out the clips' long upright tails facing the wrong way.
const GET_UP = { anim: 'getUp', speed: 1.4, locked: true, immune: true, turn: true, upright: true };
const STAND_UP = { anim: 'standUp', speed: 2.2, locked: true, immune: true, turn: true, upright: true };
const UPRIGHT = 0.86; // share of the highest stance hip height that counts as standing (the clips plateau ~0.88)

// ---------- Scene and cage (set by createFight from the arena) ----------
// FENCE: distance from the centre to the flat fence panels. LIMIT: how far a fighter's root may go
// (room for arms and legs). FLOOR: height of the cage floor.
let scene, camera, FENCE = 6.47, LIMIT = 6.0, FLOOR = 0, SPAWNS = null;

// ---------- Loading ----------
// Asset URLs are relative to this file, so any page (the game, a dev page in tools/) can load the fight.
const ASSETS = new URL('../../assets/', import.meta.url).href;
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
let clipsPromise;
const loadClips = () => clipsPromise ??= Promise.all(Object.entries(CLIPS).map(async ([key, path]) => {
  const fbx = await loader.loadAsync(`${ASSETS}animations/${path}.fbx`);
  if (!fbx.animations[0]) throw new Error(`${path}: no animation in file`);
  return [key, fbx.animations[0]];
})).then(Object.fromEntries);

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

// ---------- Gloves ----------
// 4 oz MMA gloves, modelled to each fighter's hand: one padded shell round the closed fist (back of the hand,
// knuckles and the curled fingers), a thicker knuckle pad on top of it, a thumb sleeve lying across the front
// of the fingers, and a wrist cuff with a contrasting strap and its tab.
// Built in the bind pose from where the wrist, knuckles and fingers really are, then attached to the hand.
function roundedBox(w, h, d, r, seg = 8) {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg), p = g.attributes.position, v = V(), inner = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    inner.set(THREE.MathUtils.clamp(v.x, -w / 2 + r, w / 2 - r), THREE.MathUtils.clamp(v.y, -h / 2 + r, h / 2 - r), THREE.MathUtils.clamp(v.z, -d / 2 + r, d / 2 - r));
    v.sub(inner).setLength(r).add(inner);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
// The hand frame from where the wrist, middle knuckle and the index and little-finger knuckles are right now.
function handFrame(bones, side, out = {}) {
  const at = n => bones[`${side}Hand${n}`]?.getWorldPosition(V());
  const wrist = bones[`${side}Hand`].getWorldPosition(V()), mid = at('Middle1'), index = at('Index1'), pinky = at('Pinky1') ?? at('Ring1');
  const fwd = mid.clone().sub(wrist).normalize(), across = index.clone().sub(pinky);
  const back = V().crossVectors(across, fwd).normalize();
  if (side === 'Right') back.negate();                                  // mirror hand: keep "back" on the back of the hand
  across.crossVectors(fwd, back).normalize();
  return Object.assign(out, { wrist, fwd, back, across, len: mid.distanceTo(wrist) });
}
function buildGlove(bones, side, color, parent) {
  const s = handFrame(bones, side).len / 0.1; // sized to this hand (knuckles ~10 cm from the wrist)
  const { leather, strapMat } = gloveMaterials(color);
  const g = new THREE.Group();
  const box = (w, h, d, r, x, y, z, mat = leather) => {
    const m = new THREE.Mesh(roundedBox(w * s, h * s, d * s, r * s), mat);
    m.position.set(x * s, y * s, z * s);
    g.add(m);
    return m;
  };
  const px = (side === 'Left' ? -1 : 1) * 0.006; // the hand runs wider on the little-finger side of the middle knuckle
  box(0.1, 0.084, 0.114, 0.03, px, -0.008, 0.067);              // shell: back of the hand to the palm side of the curled fingers
  box(0.106, 0.042, 0.083, 0.02, px, 0.016, 0.0865);           // knuckle pad, rolled over the front of the fist
  box(0.052, 0.056, 0.076, 0.02, (side === 'Left' ? 1 : -1) * 0.028, -0.029, 0.039); // over the ball of the thumb
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.046 * s, 0.042 * s, 0.075 * s, 32, 1), leather);
  cuff.rotation.x = Math.PI / 2; cuff.scale.set(1.12, 1, 0.8); cuff.position.set(0, 0, -0.006 * s);
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.049 * s, 0.049 * s, 0.036 * s, 32, 1), strapMat);
  strap.rotation.x = Math.PI / 2; strap.scale.set(1.12, 1, 0.8); strap.position.set(0, 0, -0.01 * s);
  g.add(cuff, strap);
  box(0.034, 0.008, 0.04, 0.0035, 0, 0.04, -0.01, strapMat);     // the strap's tab on the back of the wrist
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  const fist = new THREE.Object3D(); fist.position.set(0, 0.008 * s, 0.075 * s); g.add(fist); // centre of the striking surface
  // Thumb sleeve: follows the thumb bones (placeGloves), since the thumb moves against the hand.
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.019 * s, 0.04 * s, 6, 16), leather);
  thumb.castShadow = true; thumb.matrixAutoUpdate = false;
  parent.add(g, thumb);
  return { group: g, fist, side, thumb, thumbLen: (0.04 + 2 * 0.019) * s, thumbR: 0.019 * s };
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
// Fists: each finger joint is set to a fixed bend (degrees toward the palm at the knuckle, middle and tip
// joints), whatever the clip holds, so the fist is the same every frame. The thumb folds across the fingers:
// THUMB holds where its middle joint, last joint and tip go, in hand lengths from the wrist
// (toward the index finger, toward the back of the hand, along the hand).
const FIST = { bend: [90, 95, 45] };
const THUMB = [[0.35, -0.42, 0.61], [0.11, -0.5, 0.81], [-0.12, -0.53, 0.9]];
const _d0 = V(), _d1 = V();
function makeFists(f) {
  if (f.ragdoll) return;
  for (const side of ['Left', 'Right']) {
    const h = handFrame(f.bones, side, _hf);
    for (const n of ['Index', 'Middle', 'Ring', 'Pinky']) {
      const k1 = f.bones[`${side}Hand${n}1`];
      if (!k1) continue;
      // Each finger hinges across its own line from the wrist (the outer fingers fan out), or it curls out of the glove.
      const line = k1.getWorldPosition(V()).sub(h.wrist), axis = line.addScaledVector(h.back, -line.dot(h.back)).cross(h.back).normalize();
      for (const k of [1, 2, 3]) {
        const b = f.bones[`${side}Hand${n}${k}`], next = f.bones[`${side}Hand${n}${k + 1}`];
        if (!b || !next) continue;
        const from = k === 1 ? f.bones[`${side}Hand`] : b.parent;
        _d0.copy(b.getWorldPosition(_d1)).sub(from.getWorldPosition(V())).normalize();
        _d1.copy(next.getWorldPosition(V())).sub(b.getWorldPosition(V())).normalize();
        // Set the whole direction, not just the bend about the axis: a joint the clip twists sideways would
        // otherwise keep following the clip (and the last joint can end up folded back).
        _d0.addScaledVector(axis, -_d0.dot(axis)).normalize().applyAxisAngle(axis, -THREE.MathUtils.degToRad(FIST.bend[k - 1]));
        rotateWorld(b, qTmp.setFromUnitVectors(_d1, _d0));
      }
    }
    // Thumb: the first bone runs forward along the index side of the palm, the rest lie across the front of
    // the curled fingers (THUMB), each bone aimed at its point, so the sleeve along it stays on the glove.
    const index = side === 'Left' ? 1 : -1;
    for (let k = 1; k <= 3; k++) {
      const b = f.bones[`${side}HandThumb${k}`], next = f.bones[`${side}HandThumb${k + 1}`];
      if (!b || !next) break;
      const [x, y, z] = THUMB[k - 1];
      _d0.copy(h.wrist).addScaledVector(h.across, index * x * h.len).addScaledVector(h.back, y * h.len).addScaledVector(h.fwd, z * h.len)
        .sub(b.getWorldPosition(_d1)).normalize();
      _d1.copy(next.getWorldPosition(V())).sub(b.getWorldPosition(V())).normalize();
      rotateWorld(b, qTmp.setFromUnitVectors(_d1, _d0));
    }
  }
}
// Gloves ride the hands: placed from the live hand frame each frame (after posing), so they always sit square.
const _hf = {}, _gm = new THREE.Matrix4();
function placeGloves(f) {
  for (const gl of Object.values(f.gloveRigs)) {
    const h = handFrame(f.bones, gl.side, _hf);
    _gm.makeBasis(h.across, h.back, h.fwd).setPosition(h.wrist);
    gl.group.matrixAutoUpdate = false;
    gl.group.matrix.copy(gl.group.parent.matrixWorld).invert().multiply(_gm);
    gl.group.updateMatrixWorld(true);
    // The sleeve covers the two outer thumb bones (the first one is inside the shell), ending just past the tip.
    const a = f.bones[`${gl.side}HandThumb2`], b = f.bones[`${gl.side}HandThumb4`] ?? f.bones[`${gl.side}HandThumb3`];
    gl.thumb.visible = !!(a && b);
    if (!gl.thumb.visible) continue;
    const p0 = a.getWorldPosition(V()), p1 = b.getWorldPosition(V()), dir = p1.clone().sub(p0).normalize();
    p0.addScaledVector(dir, -gl.thumbR); p1.addScaledVector(dir, 0.5 * gl.thumbR); // back over its knuckle
    const len = p0.distanceTo(p1);                                       // end to end, rounded ends included
    _gq.setFromUnitVectors(UP, dir);
    _gm.compose(p0.lerp(p1, 0.5), _gq, _gs.set(1, len / gl.thumbLen, 1));
    gl.thumb.matrix.copy(gl.thumb.parent.matrixWorld).invert().multiply(_gm);
    gl.thumb.matrixWorldNeedsUpdate = true;
  }
}
const _gq = new THREE.Quaternion(), _gs = V();

async function buildFighter(cfg) {
  // The Mixamo model is only the driver rig (animation, IK, hitboxes); the kit body is what you see.
  const driver = 'Character_Male_34'; // has every bone the hitboxes need; it's scaled to the fighter's height
  const [obj, look, clips] = await Promise.all([
    loader.loadAsync(`${ASSETS}models/characters/${modelFolder(driver)}/${driver}.fbx`), loadBody(loader, cfg), loadClips(),
  ]);
  const height = Number(cfg.height), weightClass = WEIGHTS[cfg.weight];
  const bones = {};
  obj.traverse(o => {
    if (o.isBone) bones[boneKey(o)] = o;
    if (o.isSkinnedMesh) o.visible = false;
  });
  // The kit body is already muscular, so it gets half the extra bulk the old models needed.
  look.obj.traverse(o => o.isSkinnedMesh && bulkUp(o, weightClass.bulk / 2, b => KIT_TO_MIXAMO[boneKey(b)]));
  for (const k of ['Hips', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'Spine', 'Spine1', 'Spine2']) {
    if (!bones[k]) throw new Error(`${driver}: missing bone ${k}`);
  }
  const box = new THREE.Box3().setFromObject(obj), h = box.max.y - box.min.y;
  obj.scale.setScalar(height / h);
  obj.position.y = -box.min.y * (height / h);
  obj.animations = [];
  const lookBox = new THREE.Box3().setFromObject(look.obj), lh = lookBox.max.y - lookBox.min.y;
  look.obj.scale.multiplyScalar(height / lh);
  look.obj.position.y -= lookBox.min.y * (height / lh);
  // Body sliders (cfg.shape) only reshape the visible mesh, after its height is set from the stock body: f.bulk,
  // f.mass, the height and the hitboxes keep the weight class.
  look.obj.traverse(o => o.isSkinnedMesh && shapeBody(o, cfg.shape, b => KIT_TO_MIXAMO[boneKey(b)]));

  const root = new THREE.Group(); root.add(obj, look.obj);
  scene.add(root);
  root.updateMatrixWorld(true);
  // The soles: the lowest vertices of the body in its bind pose (standing flat-footed).
  const vp = V(), vertexY = i => look.mesh.getVertexPosition(i, vp).applyMatrix4(look.mesh.matrixWorld).y;
  const ys = Array.from({ length: look.mesh.geometry.attributes.position.count }, (_, i) => vertexY(i));
  const lowest = Math.min(...ys), sole = ys.flatMap((y, i) => (y < lowest + 0.03 ? [i] : []));
  // Shoes reach below the bare sole: keep the body that much higher so they don't sink into the canvas.
  let shoes = lowest;
  look.obj.traverse(o => {
    if (!o.isSkinnedMesh || o === look.mesh) return;
    for (let i = 0; i < o.geometry.attributes.position.count; i++) shoes = Math.min(shoes, o.getVertexPosition(i, vp).applyMatrix4(o.matrixWorld).y);
  });
  const soleLift = lowest - shoes;
  const retargeter = bindRetarget(bones, look.bones);

  // Bind pose faces +Z: remember which local axis is "forward" for the look-at bones.
  const forwardLocal = {};
  for (const k of ['Neck', 'Head']) forwardLocal[k] = V(0, 0, 1).applyQuaternion(bones[k].getWorldQuaternion(new THREE.Quaternion()).invert());

  const gloves = {}, gloveRigs = {};
  root.updateMatrixWorld(true);
  for (const side of ['Left', 'Right']) { gloveRigs[side] = buildGlove(bones, side, cfg.gloves, root); gloves[side] = gloveRigs[side].fist; }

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
  const mixer = new THREE.AnimationMixer(obj);
  const actions = {};
  for (const [key, clip] of Object.entries(clips)) {
    const a = mixer.clipAction(fitClip(clip, hipsName, hipScale, ROOT_MOTION.has(key)));
    if (!LOOPING.has(key)) { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; }
    actions[key] = a;
  }
  const f = {
    root, obj, bones, mixer, actions, cfg, current: null, forwardLocal, lookWeight: 0, gloves, gloveRigs, retargeter,
    body: look.mesh, soleLift, sole: sole.filter((_, i) => i % Math.ceil(sole.length / 24) === 0),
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
    mixer.stopAllAction(); a.reset().play();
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

function play(f, name, restart = false, timeScale = 1, fade = 0.12) {
  const next = f.actions[name];
  next.timeScale = timeScale;
  if (f.current === name && !restart) return;
  const prev = f.actions[f.current];
  if (prev && prev !== next && fade === 0) prev.stop();
  next.reset().setEffectiveWeight(1).play();
  if (prev && prev !== next && fade > 0) next.crossFadeFrom(prev, fade, false);
  f.current = name;
}

// ---------- Game state ----------
const keys = new Set();
// Online play (host-authoritative, see net-sync.js). net is the transport while a fight is online: the host runs the
// fight and the guest only draws it. netFx collects what the host did this tick (sounds, sparks, messages) so the
// guest can play it too. remoteKeys are the guest's held keys, driving fighters[1] on the host.
let net = null, netFx = null, netKeys = null, netBuffer = null, netState = null, netLast = 0, netSeq = 0;
const remoteKeys = new Set();
const guestRole = () => net?.role === 'guest';
const NO_ECHO = new Set(['unlock', 'toggleMute']);
const sfx = {};
for (const [name, fn] of Object.entries(audio)) {
  sfx[name] = typeof fn === 'function' && !NO_ECHO.has(name) ? (...a) => { netFx?.push(['s', name, a]); return fn(...a); } : fn;
}
let practice = null, lastOutcome = null, inputOn = true, slowMo = 0, hitStop = 0;
let fighters = [], over = false, overAt = 0, started = false, shellMode = false, shake = 0, showHitboxes = false, simTime = 0;
// The page shows messages; the fight only reports them. text '' clears the current message.
const listeners = new Set();
let lastMessage = '';
// Typed events for the page (fight-contract.js); the dev page only reads 'message'.
const emit = (type, fields = {}) => { netFx?.push(['e', type, fields]); for (const cb of listeners) cb({ type, ...fields }); };
const say = (text, sub = '') => { if (text + sub === lastMessage) return; lastMessage = text + sub; netFx?.push(['m', text, sub]); for (const cb of listeners) cb({ type: 'message', text, sub }); };
const sparks = [];

// ---------- Rounds ----------
// rules { rounds, roundSeconds, breakSeconds } from createFight drive the round clock (src/shell/round-clock.js);
// without them it is one endless round with timeLeft null, as before. The clock runs in game time (slow-mo
// included) from the first update, held while the walk-in plays, through knockdown counts, and stops on a finish.
// The bell beats the count: a fighter down at 0:00 is saved and gets up. In the break fight keys and the CPU are
// off, both back off toward their corners, and each gets BREAK.hp health back (to 100), a full stamina tank (a cap
// lost to exhaustion stays lost) and half the leg damage healed. The next round snaps them to their spawn spots.
// After the last round the judges (scoring.js) score the rounds' stats and the fight is over on the cards.
// The next round's bell waits a frame after the last one ended (so a 0 s break still shows 'break' and roundEnd
// listeners see the round that ended), and waits for anyone still getting up (up to BREAK.hold s); the clock
// is held meanwhile, so the round still gets its full time.
const BREAK = { hp: 10, legs: 0.5, hold: 3 };
const JUDGE_SEED = 7; // every fight the same three judges, so the same work gets the same cards
let clock = createRoundClock(null), roundStats = null, history = [], result = null, decided = false;
let bells = [], heldFor = 0; // bells the clock rang that aren't played yet; how long the next round's bell has waited
const emptyStats = () => Object.fromEntries(STAT_KINDS.map(k => [k, [0, 0]]));
const held = () => bells[0]?.type === 'roundStart'; // the clock is on the next round, the fight is still in the break
const resting = () => clock.phase === 'break' || held();
const roundNow = () => (held() ? bells[0].round - 1 : clock.round);
// Work counts only while a round is on (not in the break, not once the fight is decided).
const tally = (kind, f, n = 1) => { if (roundStats && clock.phase === 'round' && !held() && !over) roundStats[kind][fighters.indexOf(f)] += n; };

let flashTimer;
function flash(text) {
  if (over) return;
  say(text); clearTimeout(flashTimer);
  flashTimer = setTimeout(() => !over && say(''), 800);
}

// Whatever a fighter is in the middle of: cleared for a new fight and for every new round.
const midAction = () => ({ poseBlend: null, counter: null, counterStrike: false, countered: null, knock: V(), restWeight: 1, move: null, t: 0, hitDone: false, blocking: false, think: 1, pair: null, vel: V(), squareWeight: 1, hipSquare: 1, locomotion: null,
  sprinting: false, down: null, ground: null, dodge: null, lastHit: null, blockUntil: 0, defense: null, readMove: null, comboFrom: null, check: null, parryUntil: 0, guard: 'high', rock: null });
const spawnOf = i => SPAWNS?.[i ? 'blue' : 'red'] ?? V(0, 0, i ? 2 : -2);
function toSpawn(f, i) {
  const spawn = spawnOf(i);
  f.root.position.set(spawn.x, FLOOR, spawn.z);
  f.root.rotation.y = Math.atan2(-spawn.x, -spawn.z); // face the centre
  for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; }
  play(f, 'idle', true, 1, 0);
}
function resetFight() {
  fighters.forEach((f, i) => {
    Object.assign(f, midAction(), { intro: null, hp: 100, ko: false, won: false, stamina: 100, staminaCap: 100, exhausted: false, ragdoll: null, koFall: null, cooldowns: {}, legDamage: 0, fenceSide: 0 });
    toSpawn(f, i);
  });
  over = false; lastOutcome = null; slowMo = 0; hitStop = 0; clearQueued(); flash('FIGHT!');
  clock.restart(); roundStats = emptyStats(); history = []; result = null; decided = false; bells = []; heldFor = 0;
  if (started) { emit('start'); if (clock.timed) emit('roundStart', { round: 1 }); }
  snapCamera();
  sfx.bell(1);
}

// The bell at 0:00. Settles the phase before telling anyone, so a listener reading getState() sees it.
function endRound({ round, last }) {
  const stats = Object.fromEntries(Object.entries(roundStats).map(([k, v]) => [k, v.map(n => Math.round(n * 10) / 10)]));
  history.push(stats); roundStats = emptyStats();
  keys.clear(); clearQueued();
  let saved = null;
  fighters.forEach((f, i) => {
    Object.assign(f, { counter: null, defense: null, dodge: null, check: null, blocking: false, sprinting: false, intent: 'stay', parryUntil: 0 });
    if (f.move?.slam) f.hitDone = true; // the bell beats a takedown's slam: no damage after it
    // A takedown still playing is cut at the bell: both start getting up now, not after the whole clip.
    if ((f.move?.slam || f.move?.control) && f.move.onEnd) { f.whiff = 0; f.move.onEnd(f); }
    if (f.down) { // saved by the bell: up and recovering, as if the meter had filled
      saved = i; f.down = null; f.exhausted = false;
      f.stamina = Math.min(f.staminaCap, KNOCKDOWN.staminaAfter);
      setMove(f, GET_UP, 0.3);
    }
  });
  let verdict = null;
  if (last) {
    verdict = decide(scoreFight(history, JUDGE_SEED));
    const w = verdict.winner;
    if (w !== null) fighters[w].won = true;
    over = true; overAt = simTime; decided = true;
    result = { winner: w, method: w === null ? 'draw' : 'decision', round, time: clock.roundSeconds, decision: verdict };
    clearTimeout(flashTimer);
    say(w === null ? 'DRAW' : w === 0 ? 'DECISION! YOU WIN' : 'DECISION! YOU LOSE', `${verdict.cards.map(c => c.join('-')).join('  ')}  Enter rematch`);
    sfx.crowdSwell(1.2, 2); sfx.bell(3);
  } else {
    for (const f of fighters) {
      f.hp = Math.min(100, f.hp + BREAK.hp);
      f.stamina = f.staminaCap; f.exhausted = false;
      f.legDamage *= BREAK.legs;
    }
    flash(`END OF ROUND ${round}`); sfx.bell(2);
  }
  emit('roundEnd', { round, stats });
  if (saved !== null) emit('getUp', { fighter: saved, saved: true });
  if (verdict) emit('decision', verdict);
}
// The bell after the break: back on their spawn spots, mid-action cleared, health and stamina kept.
function startRound(round) {
  keys.clear(); clearQueued();
  fighters.forEach((f, i) => { Object.assign(f, midAction(), { whiff: 0, intent: 'stay' }); toSpawn(f, i); });
  snapCamera(); flash('FIGHT!'); sfx.bell(1);
  emit('roundStart', { round });
}
function exhaust(f) {
  if (f.exhausted) return;
  f.exhausted = true; f.stamina = 0;
  f.staminaCap = Math.max(STAMINA.minCap, f.staminaCap - STAMINA.exhaustCut);
  emit('exhausted', { fighter: fighters.indexOf(f) });
  if (f === fighters[0]) { gassedAt = simTime; flash('GASSED OUT!'); }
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
    : f.move ? (REACTIONS.has(f.move) ? STAMINA.regenBlock : 0)
    : f.blocking ? STAMINA.regenBlock
    : f.locomotion ? STAMINA.regenWalk
    : STAMINA.regenRest;
  f.stamina = THREE.MathUtils.clamp(f.stamina + rate * dt, 0, f.staminaCap);
  if (f.stamina <= 0 && f.sprinting) exhaust(f);
  if (f.exhausted && f.stamina >= STAMINA.recover * f.staminaCap) f.exhausted = false;
}
const fatigue = f => 0.6 + 0.4 * Math.min(1, f.stamina / 100); // strikes and takedowns weaken when tired
function setMove(f, move, fade = 0.12) {
  f.move = move; f.moveId = (f.moveId ?? 0) + 1; f.t = 0; f.whiff = 0; f.counterStrike = false; f.hitDone = false; f.contact = null; f.strikePrev = null; f.aimPoint = null;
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
  if (busy(f) || opponentOf(f).down || !ready(f, name) || !spend(f, COST[name])) return false;
  useCooldown(f, name);
  setMove(f, MOVES[name]);
  const mv = MOVES[name];
  setTimeout(() => sfx.swing(isLegStrike(mv) ? 'kick' : 'punch'), Math.max(0, mv.hit - 0.12) * 1000);
  return true;
}
// A strike knocked out of its wind-up by a hit never landed: its stamina and cooldown come back.
// (Counter shots paid for the dodge, not the strike, so they get nothing back.)
function refundStrike(f) {
  const name = f.move && !f.hitDone && !f.counterStrike && Object.keys(MOVES).find(k => MOVES[k] === f.move);
  if (!name) return;
  f.stamina = Math.min(f.staminaCap, f.stamina + COST[name]);
  if (f.cooldowns) delete f.cooldowns[name];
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

// ---------- Counters ----------
// The defender reads the incoming strike while it winds up (press a punch key during the opponent's
// wind-up; the CPU does it on its own sometimes). The game knows the strike and when it will land, so it
// times a matching defence to be at its deepest at that exact moment, and then fires the return shot
// from the slipped position while the attacker is still extended. The attacker's strike misses.
const COUNTER = { dmg: 1.6, cpuChance: 0.16, latest: 0.06, after: 0.03, slowMo: 0.35, slowFor: 0.32, keys: ['KeyQ', 'KeyE', 'KeyR'] };
function counterFor(mv) {
  if (!mv?.dmg || mv.target === 'leg') return null; // leg kicks are checked, not countered
  if (mv.anim === 'jab') return { dodge: 'right', strike: 'cross' };            // slip outside the jab, cross
  if (mv.anim === 'cross') return { dodge: 'left', strike: 'hook' };            // slip outside the cross, lead hook
  if (/hook|overhand/i.test(mv.anim)) return { dodge: 'down', strike: 'uppercut' }; // duck under, come up with the uppercut
  if (mv.anim === 'uppercut') return { dodge: 'back', strike: 'cross' };
  if (mv.anim === 'frontKick') return { dodge: 'right', strike: 'cross', after: 0.18 }; // side-step the push kick, cross as the leg comes back
  if (isLegStrike(mv)) return { dodge: 'back', strike: 'cross', after: 0.12 };  // lean off the kick, cross as it comes back
  return { dodge: 'back', strike: 'hook' };                                     // elbows: pull back, hook
}
// Starts a counter against the opponent's strike in flight. Returns false if it's too late or not possible.
function startCounter(f, opp) {
  const mv = opp.move, plan = counterFor(mv);
  if (!plan || f.counter || f.ko || f.down || f.move || f.dodge || over || opp.countered === opp.moveId) return false;
  const left = mv.hit - opp.t;
  if (left < COUNTER.latest || !spend(f, COST.dodge)) return false;
  const deepest = plan.dodge === 'down' ? DUCK.dur * DUCK.in : DODGE.dur * DODGE.peak;
  f.counter = { ...plan, opp, mv, dodgeAt: simTime + Math.max(0, left - deepest), strikeAt: simTime + left + (plan.after ?? COUNTER.after) };
  f.blocking = false;
  opp.countered = opp.moveId; // this throw (not every throw of the same strike) will miss
  return true;
}
function updateCounter(f) {
  const c = f.counter;
  if (!c) return;
  if (f.ko || f.down || (f.move && f.move !== c.started)) { f.counter = null; return; }
  if (!c.dodged && simTime >= c.dodgeAt) { f.dodge = { dir: c.dodge, t: 0 }; c.dodged = true; sfx.whiff(); }
  if (c.dodged && simTime >= c.strikeAt) {
    const mv = MOVES[c.strike];
    setMove(f, mv, 0.08);
    f.counterStrike = true; f.counter = null;
    // Step in behind the return shot if the defence took us out of range (a lunge that dies away).
    const gap = f.root.position.distanceTo(c.opp.root.position) - (reachOf(f, mv) - 0.08);
    if (gap > 0) (f.knock ??= V()).addScaledVector(V().subVectors(c.opp.root.position, f.root.position).setY(0).normalize(), Math.min(gap, 0.45) * KNOCK_DECAY);
    setTimeout(() => sfx.swing('punch'), Math.max(0, mv.hit - 0.12) * 1000);
  }
}

function spark(pos, blocked) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8),
    new THREE.MeshBasicMaterial({ color: blocked ? 0x88ccff : 0xffdd55, transparent: true, blending: THREE.AdditiveBlending }));
  m.position.copy(pos); scene.add(m); sparks.push({ m, t: 0 });
  netFx?.push(['k', [pos.x, pos.y, pos.z], !!blocked]);
}

// A standing knockout: the knockout clip plays for KO_FALL.handoff, then the ragdoll takes the body (handToRagdoll).
// method: 'ko' (a clean shot), 'tko' (worn down: a graze, a blocked shot or a slam finished it), 'countout'.
function knockOut(att, def, alreadyDown, impact, method = 'ko') {
  def.ko = true; att.won = true; over = true; overAt = simTime; def.down = null;
  const winner = fighters.indexOf(att), round = roundNow(), time = Math.round((held() ? clock.roundSeconds : clock.elapsed) * 1000) / 1000;
  result = { winner, method, round, time };
  emit('ko', { winner, method, round, time });
  if (!alreadyDown) {
    def.dodge = null; def.blocking = false; def.locomotion = null; def.check = null;
    const away = V().subVectors(def.root.position, att.root.position).setY(0).normalize();
    const shot = (def.rock?.dir ?? away).clone().setY(0);
    if (shot.lengthSq() < 1e-6) shot.copy(away);
    shot.normalize();
    const front = att.lastHit?.zone === 'body';
    setMove(def, { anim: front ? 'koFront' : 'knockdown', speed: KO_FALL.speed, dur: Infinity, locked: true, immune: true }, 0.06);
    const back = V(0, 0, -1).applyQuaternion(def.root.quaternion);
    const twist = front ? 0 : KO_FALL.twist * Math.atan2(back.z * shot.x - back.x * shot.z, back.dot(shot));
    // The shot carries the body a little way (harder shots and heavier hitters further): the legs go, it doesn't fly.
    const hard = THREE.MathUtils.clamp((impact ?? 1.4) / 1.4, 0.7, 1.3), push = KO_FALL.push * hard;
    def.koFall = {
      prev: null, last: null, dt: 1 / 60, yaw: lineYaw(def.bones.LeftUpLeg, def.bones.RightUpLeg), twist,
      fling: shot.clone().multiplyScalar(front ? 0 : KO_FALL.fling * hard), // a body shot folds them where they stand
    };
    (def.knock ??= V()).addScaledVector(shot.clone().lerp(away, 0.5).normalize(), push * KNOCK_DECAY);
    if (def.rock) Object.assign(def.rock, { ko: true, amp: KO_FALL.snap * (def.rock.zone === 'head' ? 1 : 0.6) });
    hitStop = Math.max(hitStop, HIT_STOP.ko);
  }
  sfx.crowdSwell(1.4, 2.5);
  setTimeout(() => sfx.bell(3), 700);
  const you = att === fighters[0];
  clearTimeout(flashTimer);
  say(you ? 'KO! YOU WIN' : 'KO! YOU LOSE', 'Enter rematch');
}
// The clip's part of the knockout is over: the ragdoll starts from the pose the body is in, moving as it was moving.
function handToRagdoll(f) {
  const k = f.koFall;
  f.root.updateMatrixWorld(true);
  const headY = f.bones.Head.getWorldPosition(V()).y - FLOOR;
  f.ragdoll = new Ragdoll(f.bones, {
    velocity: (n, p) => (k.prev?.[n] && k.last?.[n] ? k.last[n].clone().sub(k.prev[n]).divideScalar(k.dt) : V())
      .addScaledVector(k.fling, THREE.MathUtils.clamp((p.y - FLOOR) / headY, 0, 1) ** 2),
    fence: FENCE - 0.05, floor: FLOOR,
    onImpact: (part, speed) => { if (part === 'Hips' || part === 'Head' || part === 'Spine2') sfx.fall(speed); },
  });
  f.rock = null;
}
// Remember where each joint was this frame and the last, for the ragdoll's starting speeds.
function trackFall(f, dt) {
  const k = f.koFall;
  k.prev = k.last; k.dt = Math.max(dt, 1e-3);
  k.last = Object.fromEntries(Object.entries(f.bones).map(([n, b]) => [n, b.getWorldPosition(V())]));
}

// Sweep the active strike's sphere along this frame's path; the first hurtbox it touches takes the hit.
function checkStrike(att, def) {
  const mv = att.move;
  if (!mv?.limb || att.hitDone) return;
  const now = strikerPosition(att, mv.limb);
  const from = att.strikePrev ?? now;
  att.strikePrev = now;
  if (att.t < mv.hit - ACTIVE_BEFORE) return;
  if (att.t > mv.hit + ACTIVE_AFTER && att.contact) return resolveContact(att, def);
  if (att.t > mv.hit + ACTIVE_AFTER) { // whiffed: stuck overextended, open to a counter
    att.hitDone = true; att.whiff = WHIFF_RECOVERY; report(att, 'MISS');
    return;
  }
  if (def.ko || def.move?.immune || def.down || att.countered === att.moveId) return; // a read strike sails past
  const contact = sweepStrike(from, now, STRIKERS[mv.limb].r, def, mv.target);
  if (!contact) { if (att.contact) resolveContact(att, def); return; }
  // A rising body or head kick chambers over the legs and belly on the way up: lower parts brushed before the
  // moment of impact don't count, the kick lands where the foot arrives.
  if (isLegStrike(mv) && contact.zone !== mv.target && contact.zone !== 'arm' && att.t < mv.hit) return;
  // Keep sweeping until full extension and judge the deepest contact: a glove that only skims the
  // target (too far, off-line, or the target moving away) is a graze, one that drives through is clean.
  if (!att.contact || contact.depth < att.contact.depth) { contact.t = att.t; contact.dir = now.clone().sub(from); att.contact = contact; }
  if (!isLegStrike(mv) && att.t < mv.hit) return;
  resolveContact(att, def);
}
function resolveContact(att, def) {
  const mv = att.move, contact = att.contact;
  att.hitDone = true; att.contact = null;
  contact.graze = !isLegStrike(mv) && (contact.depth > -STRIKERS[mv.limb].r * GRAZE_EDGE || contact.t < mv.hit - GRAZE_EARLY);
  resolveHit(att, def, contact);
}
// Outcome callout, only for strikes the player throws (and the practice log).
function report(att, text) {
  if (att !== fighters[0]) return;
  lastOutcome = text; flash(text);
}

function resolveHit(att, def, contact) {
  const mv = att.move, zone = ZONE[contact.zone];
  const you = att === fighters[0] || def === fighters[0];
  // Parry: a hand strike met inside the parry window is slapped aside and the attacker is left open.
  if (mv.straight && simTime < (def.parryUntil ?? 0)) {
    def.parryUntil = 0;
    setMove(att, PARRIED);
    sfx.hit('arm', 0.2, true); spark(contact.point, true);
    emit('parry');
    if (you) flash('PARRY!');
    return;
  }
  // Checked: a leg kick that meets a lifted shin. The defender barely feels it, the kicker's shin pays.
  if (def.check && contact.zone === 'leg' && mv.target === 'leg') {
    def.hp = Math.max(0, def.hp - mv.dmg * 0.1); // chip only: a checked kick is not landed, it scores nothing
    att.legDamage += mv.dmg * 0.6;
    setMove(att, HITS.leg);
    sfx.hit('leg', 0.4, true); spark(contact.point, true);
    att.lastHit = { zone: 'leg', box: contact.box.name, dmg: 0, clean: false };
    emit('check');
    if (you) flash('CHECKED!');
    return;
  }
  // Landed on a raised guard. High guard: the gloves, or the forearms and elbows over the chest (a head shot
  // that drops onto a blocking fighter's chest is smothered). Body guard: elbows down over the ribs and stomach.
  // A head kick on a high guard lands on the gloves and forearms: soaked up, but it hurts more than a punch (KICK_SOAK).
  const soaked = def.blocking && def.guard !== 'body' && isLegStrike(mv) && mv.target === 'head' && contact.zone === 'head';
  const guarded = def.blocking && (soaked || contact.zone === 'arm'
    || (def.guard === 'body' ? mv.target === 'body' && contact.zone === 'body'
      : mv.target === 'head' && contact.box.name !== 'abdomen' && contact.zone === 'body'));
  const countered = !!att.counterStrike;
  const graze = !guarded && contact.graze && !countered;
  const clean = !guarded && !graze && contact.zone !== 'arm';
  report(att, guarded || contact.zone === 'arm' ? 'GUARD' : graze ? 'GRAZE' : countered ? 'COUNTER!' : 'CLEAN');
  if (countered && !guarded) { slowMo = COUNTER.slowFor; camPunch = 1; if (def === fighters[0]) flash('COUNTERED!'); }
  const toAtt = V().subVectors(att.root.position, def.root.position).setY(0).normalize();
  const dmg = mv.dmg * massFactor(att, def) * fatigue(att) * (guarded ? (soaked ? KICK_SOAK : 0.15) : zone.dmg) * (graze ? 0.3 : 1) * (countered && !guarded ? COUNTER.dmg : 1);
  const hp0 = def.hp;
  def.hp = Math.max(0, def.hp - dmg);
  // Round stats: landed = past the guard (grazes too), significant = clean. Shots on the guard or arms land nothing,
  // and their chip damage doesn't score either.
  if (!guarded && contact.zone !== 'arm') { tally('strikes', att); tally('damage', att, hp0 - def.hp); if (clean) { tally('significant', att); if (contact.zone === 'head') tally('head', att); } }
  def.stamina = Math.max(0, def.stamina - mv.dmg * (guarded ? 0.4 : zone.stamina));
  if (def.stamina <= 0) exhaust(def);
  if (clean && contact.zone === 'leg') def.legDamage += dmg; // chopped legs slow the footwork
  // Knockback is a short push that dies away (~0.15 s), not a jump: total travel is the same distance.
  (def.knock ??= V()).addScaledVector(toAtt, -((clean ? 0.18 : 0.08) + (mv.push ?? 0)) * Math.min(1.6, att.mass / def.mass) * KNOCK_DECAY);
  spark(contact.point, !clean);
  sfx.hit(contact.zone, dmg / 12, !clean);
  shake = clean ? 0.05 : 0.02;
  if (clean && mv.heavy) camPunch = 0.9; // broadcast-style quick punch-in on big shots
  att.lastHit = { zone: contact.zone, box: contact.box.name, dmg, clean };
  // Every shot that gets through (and, much less, one on the guard) visibly rocks the target.
  if (guarded || contact.zone !== 'arm') rock(def, att, contact, guarded ? ROCK.guard : graze ? ROCK.graze : mv.heavy || countered ? 1 : ROCK.light);
  if (!guarded && contact.zone !== 'arm') hitStop = Math.max(hitStop, !clean ? HIT_STOP.light : mv.heavy || countered ? HIT_STOP.heavy : HIT_STOP.clean);
  if (def.hp <= 0) return knockOut(att, def, false, 0.6 + mv.dmg * 0.07 * massFactor(att, def), clean ? 'ko' : 'tko'); // ~1-1.6 m/s: the legs go, they don't fly
  if (clean && def.exhausted) return knockDown(def, att);
  if (guarded || graze || contact.zone !== 'arm') refundStrike(def); // the reaction below replaces their strike
  def.dodge = null;
  if (guarded) setMove(def, HITS.guard);
  else if (graze) setMove(def, GRAZED);
  else if (contact.zone === 'head') setMove(def, mv.heavy || countered ? HITS.headHeavy : HITS.headLight);
  else if (contact.zone === 'body') setMove(def, HITS.body);
  else if (contact.zone === 'leg') setMove(def, HITS.leg);
  // An unguarded arm hit is absorbed without a flinch.
}

// Start the procedural reaction to a landed shot (played by rockMotion). scale: share of the full rock.
function rock(def, att, contact, scale) {
  const zone = contact.zone === 'arm' ? (att.move.target === 'head' ? 'head' : 'body') : contact.zone;
  const dir = contact.dir?.lengthSq() > 1e-8 ? contact.dir.clone().normalize() : V().subVectors(def.root.position, att.root.position).setY(0).normalize();
  const size = zone !== 'head' && scale === ROCK.light ? 1 : scale; // light vs heavy only matters for head shots
  const amp = ROCK[zone] * size * THREE.MathUtils.clamp(att.move.dmg / 12, 0.6, 1.3);
  def.rock = { zone, dir, point: contact.point.clone(), amp, t: 0, side: contact.box.name.endsWith('R') ? 'Right' : 'Left' };
}

// ---------- Knockdowns ----------
const isCpu = f => f !== fighters[0] && !f.remote; // the CPU thinks, mashes and gets up for them
const opponentOf = f => (f === fighters[0] ? fighters[1] : fighters[0]);

function knockDown(f, by) {
  f.blocking = false; f.locomotion = null; f.sprinting = false;
  setMove(f, KNOCKED_DOWN);
  tally('knockdowns', by);
  emit('knockdown');
  // The CPU mashes at a random human-ish rate, so it doesn't always make it up.
  f.down = { t: 0, progress: 0, by, cpuRate: 1.8 + Math.random() * 2.4 };
  shake = 0.16;
  sfx.crowdSwell(1.2, 1.5);
  setTimeout(() => sfx.fall(4), 550); // the clip's back hits the canvas about here
}

// ---------- Ground game ----------
// The takedown clips end with the attacker on top and the victim on their back. Instead of standing both up, hold
// that pose (the clips are frozen at their last frame) and let the two fight for it: see GROUND.
function beginGround(top, bottom) {
  if (top.ko || bottom.ko || over || resting()) return standFrom(top, STAND_UP, 1.3);
  const G = { top, bottom, c: GROUND.start, t: 0, bursts: 0, rate: { top: 3.5 + Math.random() * 2, bottom: 3 + Math.random() * 2.4 } };
  top.ground = bottom.ground = G;
  for (const f of [top, bottom]) { f.move.dur = Infinity; f.whiff = 0; f.actions[f.move.anim].timeScale = 0; }
  // A bell (or anything else that ends the move) stands each one up on their own.
  top.move.onEnd = f => standFrom(f, STAND_UP, 1.3);
  bottom.move.onEnd = f => standFrom(f, GET_UP);
  emit('groundStart', { top: fighters.indexOf(top) });
  if (!over) say('GROUND', groundHint(G));
}
const groundHint = G => {
  const mine = fighters[0].ground === G ? (fighters[0] === G.top ? G.c : 1 - G.c) : null;
  if (mine === null) return G.bursts ? 'GROUND AND POUND!' : 'ON THE GROUND';
  const bar = '■'.repeat(Math.round(mine * 10)).padEnd(10, '□');
  return `${fighters[0] === G.top ? 'MASH SPACE TO KEEP HIM DOWN' : 'MASH SPACE TO ESCAPE'} ${bar}`;
};

function groundMash(f) {
  const G = f.ground;
  if (!G || G.t < GROUND.settle) return;
  const other = opponentOf(f), power = GROUND.press * massFactor(f, other) * (0.7 + 0.3 * f.stamina / f.staminaCap);
  G.c = THREE.MathUtils.clamp(G.c + (f === G.top ? power : -power), 0, 1);
  G.shake = Math.min(1, (G.shake ?? 0) + 0.3); // the pose heaves harder the more they mash
}

function endGround(G) { G.top.ground = G.bottom.ground = null; if (!over) say(''); }

function leaveGround(G, text) {
  const { top, bottom } = G;
  endGround(G);
  standFrom(bottom, GET_UP);
  standFrom(top, STAND_UP, 1.3);
  if (text && (top === fighters[0] || bottom === fighters[0])) flash(text);
  sfx.hit('body', 0.3, true);
}

// Starts a burst of punches; each one does its share of the damage when its fist lands (landPunch).
function groundAndPound(G) {
  G.bursts++; G.c = GROUND.afterBurst;
  G.burst = { t: 0, landed: 0 };
  if (G.top === fighters[0] || G.bottom === fighters[0]) flash('GROUND AND POUND!');
}

function landPunch(G) {
  const { top, bottom } = G;
  const hp0 = bottom.hp;
  bottom.hp = Math.max(0, bottom.hp - GROUND.burst / GNP.punches * massFactor(top, bottom) * fatigue(top));
  tally('damage', top, hp0 - bottom.hp);
  spark(bottom.bones.Head.getWorldPosition(V()), false); sfx.hit('head', 0.8, false); shake = 0.1;
  if (bottom.hp <= 0) { knockOut(top, bottom, true, undefined, 'tko'); endGround(G); standFrom(top, STAND_UP, 1.3); standFrom(bottom, GET_UP); }
}

function updateGround(G, dt) {
  const { top, bottom } = G;
  if (over || resting() || top.ko || bottom.ko) return leaveGround(G);
  G.t += dt;
  G.shake = Math.max(0, (G.shake ?? 0) - 2.5 * dt);
  if (G.burst) {
    G.burst.t += dt;
    while (G.burst && G.burst.landed < GNP.punches && G.burst.t >= GNP.every * (G.burst.landed + GNP.land)) {
      G.burst.landed++;
      landPunch(G);
      if (!top.ground) return; // that punch stopped the fight
    }
    if (G.burst && G.burst.t >= GNP.every * GNP.punches + GNP.end) G.burst = null;
  }
  // The CPU mashes at a random, human-ish rate.
  if (isCpu(top) && Math.random() < G.rate.top * dt) groundMash(top);
  if (isCpu(bottom) && Math.random() < G.rate.bottom * dt) groundMash(bottom);
  // A full or empty meter is judged before it drifts back, or a press that fills it would be undone first.
  if (G.c >= 1 && !G.burst) return groundAndPound(G);
  if (G.c <= 0) { emit('groundEscape', { fighter: fighters.indexOf(bottom) }); return leaveGround(G, 'ESCAPED!'); }
  if (G.t > GROUND.max) return leaveGround(G, 'STANDUP!');
  if (G.burst) G.c = Math.min(G.c, 0.99);
  G.c += (GROUND.rest - G.c) * GROUND.pull * dt;
  top.stamina = Math.max(0, top.stamina - GROUND.drain[0] * dt);
  bottom.stamina = Math.max(0, bottom.stamina - GROUND.drain[1] * dt);
  if (!over && G.t > GROUND.settle) say('GROUND', groundHint(G));
}

function mash(f) {
  if (!f.down || f.down.t < 0.6) return; // let the fall land first
  f.down.progress = Math.min(1, f.down.progress + 1 / KNOCKDOWN.presses);
}

function updateDown(f, dt) {
  const d = f.down;
  d.t += dt;
  if (isCpu(f) && Math.random() < d.cpuRate * dt) mash(f);
  const left = Math.max(0, KNOCKDOWN.count - d.t);
  if (d.progress < 1) d.progress = Math.max(0, d.progress - KNOCKDOWN.decay * dt); // a full meter stays full
  if (d.progress >= 1) {
    f.down = null;
    f.exhausted = false;
    f.stamina = Math.min(f.staminaCap, KNOCKDOWN.staminaAfter);
    setMove(f, GET_UP, 0.3);
    emit('getUp');
    if (!over) say('');
  } else if (left <= 0) {
    f.down = null;
    knockOut(d.by, f, true, undefined, 'countout');
  } else if (!over) {
    const bar = '■'.repeat(Math.round(d.progress * 10)).padEnd(10, '□');
    const who = f === fighters[0] ? 'MASH SPACE TO GET UP!' : 'CPU IS DOWN!';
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

function attemptTakedown(att, def) {
  if (busy(att) || def.ko || def.move?.immune || def.down) return;
  if (att.root.position.distanceTo(def.root.position) > TD_RANGE) return;
  if (!ready(att, 'takedown')) return;
  const finishes = Math.random() < takedownChance(att, def);
  if (!spend(att, COST.takedown)) return;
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
  const sprawled = def.blocking;
  def.blocking = false; def.dodge = null; def.check = null;
  const length = att.td.settle / TD_SPEED;
  if (finishes) {
    setMove(att, { anim: 'tdAtt', speed: TD_SPEED, dur: length + 0.15, locked: true, immune: true, grab: true, partner: def, control: true, onEnd: f => beginGround(f, def) });
    setMove(def, {
      anim: 'tdVic', speed: TD_SPEED, dur: length + 0.7, locked: true, immune: true, slam: def.td.impact / TD_SPEED,
      dmg: TD_DAMAGE * massFactor(att, def) * fatigue(att), attacker: att, onEnd: f => standFrom(f, GET_UP),
    });
    tally('takedowns', att);
    emit('takedown');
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
  emit('takedownDefended', { sprawled: !!sprawled });
  if (f === fighters[0] || opponentOf(f) === fighters[0]) flash(sprawled ? 'SPRAWL!' : 'PUSHED OFF!');
  sfx.hit('body', 0.3, true);
}

// The attacker is shoved back out of the clinch, stumbling a step.
function shovedOff(f, by) {
  const from = snapshotPose(f);
  f.pair = null;
  const hips = f.bones.Hips.getWorldPosition(V());
  f.root.position.set(hips.x, FLOOR, hips.z);
  const away = V().subVectors(f.root.position, by.root.position).setY(0).normalize();
  f.pair = { from: f.root.position.clone(), to: fence(f.root.position.clone().addScaledVector(away, 0.45), 0.1), yaw: f.root.rotation.y, t: 0, dur: 0.35, release: true };
  setMove(f, STUFFED, 0);
  f.poseBlend = { from, t: 0, dur: POSE_BLEND * 0.6 };
  f.stamina = Math.max(0, f.stamina - 6);
}

// After a root-motion clip, move the fighter's root to where the body ended up, then cut to the next clip.
// backOff: the top fighter ends on the opponent's hips, so ease back that far while standing up.
function standFrom(f, next, backOff = 0) {
  f.pair = null; f.ground = null;
  if (f.ko) { f.move = null; return; } // stays in the clip's final lying pose
  const from = snapshotPose(f);
  const hips = f.bones.Hips.getWorldPosition(V());
  f.root.position.set(hips.x, FLOOR, hips.z);
  fence(f.root.position, 0);
  if (backOff) {
    const back = V(0, 0, -backOff).applyQuaternion(f.root.quaternion);
    f.pair = { from: f.root.position.clone(), to: fence(f.root.position.clone().add(back), 0.1), yaw: f.root.rotation.y, t: 0, dur: 0.8, release: true, turn: true };
  }
  setMove(f, next, 0);
  f.poseBlend = { from, t: 0, dur: POSE_BLEND };
}
// Clip changes with root motion can't crossfade (the two clips put the hips in different places), so the
// last pose is frozen and the new clip eases out of it: every bone turns from where it was, and the hips
// travel from where the body really was. No pops when a takedown hands over to the get-up.
const POSE_BLEND = 0.4;
const _qBlend = new THREE.Quaternion();
function snapshotPose(f) {
  const q = {};
  for (const [k, b] of Object.entries(f.bones)) q[k] = b.quaternion.clone();
  return { q, hips: f.bones.Hips.getWorldPosition(V()) };
}
// The mixer only writes a bone when its clip value changes, so a constant track (or a clip clamped at its
// end) leaves last frame's IK and posture on the bone, and anything layered with rotateWorld piles up.
// Put back what the mixer last wrote before every update, so each frame starts from the clip.
function saveClipPose(f) {
  const s = f.clipPose ??= { bones: Object.values(f.bones), q: Object.values(f.bones).map(() => new THREE.Quaternion()), hips: V() };
  s.bones.forEach((b, i) => s.q[i].copy(b.quaternion));
  s.hips.copy(f.bones.Hips.position);
}
function restoreClipPose(f) {
  const s = f.clipPose;
  if (f.ragdoll) f.clipPose = null;
  if (!s || f.ragdoll) return;
  s.bones.forEach((b, i) => b.quaternion.copy(s.q[i]));
  f.bones.Hips.position.copy(s.hips);
}
function applyPoseBlend(f, dt) {
  const pb = f.poseBlend;
  if (!pb) return;
  pb.t += dt;
  const w = smoothstep(Math.min(1, pb.t / pb.dur), 0, 1);
  for (const [k, b] of Object.entries(f.bones)) if (pb.from.q[k]) { _qBlend.copy(b.quaternion); b.quaternion.copy(pb.from.q[k]).slerp(_qBlend, w); }
  f.root.updateMatrixWorld(true);
  const hips = f.bones.Hips, now = hips.getWorldPosition(V());
  hips.position.copy(hips.parent.worldToLocal(pb.from.hips.clone().lerp(now, w)));
  f.root.updateMatrixWorld(true);
  if (pb.t >= pb.dur) f.poseBlend = null;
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
  // Counter: punish a missed strike while it's still overextended.
  // Counter: step into a missed strike while it's still overextended and punish it.
  if (practice !== 'still' && you.whiff && you.move && !cpu.move) {
    cpu.intent = 'in';
    if (d < reachOf(cpu, MOVES.cross) && Math.random() < 0.25) startMove(cpu, Math.random() < 0.6 ? 'cross' : 'jab');
    return;
  }
  if (practice) return practiceThink(cpu, you);
  if (you.move?.dmg && you.moveId !== cpu.readMove && d < 1.6) { // each throw is read once (by id: the same strike twice is two throws)
    cpu.readMove = you.moveId;
    if (!practice && Math.random() < COUNTER.cpuChance && startCounter(cpu, you)) return;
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
  cpu.blocking = simTime < (cpu.blockUntil ?? 0) && guarding(cpu) && !cpu.dodge;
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

// Practice dummy: holds its spot and does only the chosen defense, so spacing and timing decide the outcome.
function practiceThink(cpu, you) {
  cpu.intent = 'stay';
  cpu.blocking = practice === 'block' && !cpu.move;
  if (!you.move?.dmg || you.moveId === cpu.readMove) return;
  cpu.readMove = you.moveId;
  if (practice === 'slip') startDodge(cpu, Math.random() < 0.5 ? 'left' : 'right');
  if (practice === 'back') startDodge(cpu, 'back');
}

function turnTowards(f, yaw, dt) {
  let diff = yaw - f.root.rotation.y;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  const step = diff * (1 - Math.exp(-dt * 7)); // ease in to the final angle instead of snapping
  f.root.rotation.y += THREE.MathUtils.clamp(step, -dt * TURN_RATE, dt * TURN_RATE);
}

function updateFighter(f, opp, dt, input) {
  if (f.koFall && !f.ragdoll && f.t >= KO_FALL.handoff) handToRagdoll(f);
  if (f.ragdoll) { f.ragdoll.step(dt); return; }
  if (!f.move && !f.down && !f.intro) f.standHips = Math.max(f.standHips ?? 0, f.bones.Hips.getWorldPosition(V()).y - f.root.position.y); // stance hip height
  const toOpp = V().subVectors(opp.root.position, f.root.position).setY(0);
  const dist = toOpp.length(); toOpp.normalize();
  const locked = f.move?.locked;

  if (f.pair) {
    f.pair.t = Math.min(1, f.pair.t + dt / (f.pair.dur ?? 0.2));
    f.root.position.lerpVectors(f.pair.from, f.pair.to, smoothstep(f.pair.t, 0, 1));
    if (f.pair.turn) turnTowards(f, Math.atan2(toOpp.x, toOpp.z), dt); else f.root.rotation.y = f.pair.yaw;
    if (f.pair.t >= 1 && f.pair.release) f.pair = null;
  } else if (!f.ko && (!locked || f.move?.turn)) {
    turnTowards(f, Math.atan2(toOpp.x, toOpp.z), dt);
  }

  let mx = 0, mz = 0;
  if (!f.ko && !over && !locked) {
    if (input) { const K = input === true ? keys : input; mz = (K.has('KeyW') ? 1 : 0) - (K.has('KeyS') ? 1 : 0); mx = (K.has('KeyA') ? 1 : 0) - (K.has('KeyD') ? 1 : 0); f.blocking = K.has('Space') && guarding(f); f.guard = K.has('ShiftLeft') || K.has('ShiftRight') ? 'body' : 'high'; }
    else { mz = f.intent === 'in' ? 1 : f.intent === 'out' ? -1 : 0; mx = f.intent === 'circle' ? (f.circleDir ?? 1) : 0; if (!guarding(f)) f.blocking = false; }
  }
  if (locked || f.dodge || f.check) f.blocking = false;
  if (f.dodge && (f.dodge.t += dt) >= dodgeDuration(f.dodge)) f.dodge = null;
  if (f.check && (f.check.t += dt) >= CHECK.dur) f.check = null;
  // Opponent knocked down: back away to a neutral distance and wait (no attacking a downed fighter).
  if (opp.down && !f.ko) { mz = dist < KNOCKDOWN.backOff ? -1 : 0; mx = 0; f.blocking = false; }
  // The break: both back off toward their corners (the next round snaps them onto their spots).
  if (resting()) { mz = !locked && dist < spawnOf(0).distanceTo(spawnOf(1)) - 0.4 ? -1 : 0; mx = 0; f.blocking = false; }
  const agility = (84 / f.mass) ** 0.25;
  if (mz > 0 && dist < MIN_GAP + 0.05) mz = 0;
  f.locomotion = !f.move && !f.dodge && !f.check && !f.blocking && !f.ko && !locked && (mz || mx)
    ? (Math.abs(mz) >= Math.abs(mx) ? (mz > 0 ? 'stepFwd' : 'stepBack') : (mx > 0 ? 'stepLeft' : 'stepRight'))
    : null;
  if (f.down) updateDown(f, dt);
  if (f.ground?.top === f) updateGround(f.ground, dt);
  const wantsSprint = !opp.down && (input ? (input === true ? keys : input).has('ShiftLeft') || (input === true ? keys : input).has('ShiftRight') : f.intent === 'in' && dist > 2.5);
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
      const hp0 = f.hp;
      f.hp = Math.max(0, f.hp - mv.dmg);
      tally('damage', mv.attacker, hp0 - f.hp);
      spark(f.bones.Hips.getWorldPosition(V()), false); sfx.fall(4); sfx.crowdSwell(0.9); shake = 0.14;
      if (f.hp <= 0) knockOut(mv.attacker, f, true, undefined, 'tko');
    }
    const hipsUp = f.bones.Hips.getWorldPosition(V()).y - f.root.position.y;
    if (mv.upright && f.t > 0.4 && f.standHips && hipsUp >= UPRIGHT * f.standHips && f.move === mv) {
      const from = snapshotPose(f); // standing: hand straight over to the fight stance
      f.move = null; play(f, 'idle', true, 1, 0);
      f.poseBlend = { from, t: 0, dur: POSE_BLEND };
    } else if (f.t >= moveDuration(f, mv) + (f.whiff ?? 0) && f.move === mv) {
      f.whiff = 0;
      if (mv.onEnd) mv.onEnd(f); else f.move = null;
    }
  }
  if (!f.ko && !f.move) {
    play(f, over && f.won ? 'win' : f.blocking ? 'block' : f.locomotion ?? 'idle', false, f.locomotion ? pace : 1, LOCOMOTION_FADE);
  }

  // Advance the animation, then move the root by exactly what the footwork clips travelled
  // (weighted, so crossfades in and out of a step stay smooth).
  const before = LOCO.map(k => f.actions[k].time);
  restoreClipPose(f);
  f.mixer.update(dt);
  saveClipPose(f);
  applyPoseBlend(f, dt);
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
      const near = Math.min(1, (r0 - (LIMIT - FENCE_ZONE)) / FENCE_ZONE); // 0 entering the zone, 1 at the fence
      const along = V(-radial.z, 0, radial.x);
      const side = moved.dot(along);
      if (Math.abs(side) > 0.3 * speed) f.fenceSide = Math.sign(side);   // remember which way we're sliding
      else if (!f.fenceSide) f.fenceSide = side < 0 ? -1 : 1;
      moved.copy(radial).multiplyScalar(into * (1 - near) - speed * ANGLE_OUT * near)
        .addScaledVector(along, side + f.fenceSide * into * near);
    }
  } else if (r0 <= LIMIT - FENCE_ZONE) { f.fenceSide = 0; }
  f.root.position.add(moved);
  if (f.knock) { f.root.position.addScaledVector(f.knock, dt); f.knock.multiplyScalar(Math.exp(-KNOCK_DECAY * dt)); }
  f.vel.copy(moved).divideScalar(Math.max(dt, 1e-4));
  const r = Math.hypot(f.root.position.x, f.root.position.z);
  if (r > LIMIT) { f.root.position.x *= LIMIT / r; f.root.position.z *= LIMIT / r; }
  // The feet reach past the root (a back step plants ~0.4 m behind): push the whole fighter in if one crosses.
  if (!f.move?.locked || f.koFall) {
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
  // A knockout eases out of the stance instead of popping (the knockout clip fades in over the same time).
  f.squareWeight = free ? fade(f.squareWeight, !mv?.limb) : f.koFall ? fade(f.squareWeight, false) : 0;
  // Footwork clips step along the clip's own forward, so the hips stay in the clip's stance while stepping.
  f.hipSquare = free ? fade(f.hipSquare, !mv?.limb && !f.locomotion) : 0;
  if (f.koFall) {
    // The knockout clips start squarer than the fight stance and turn as they fall (a long way): start the clip
    // from the hips' facing at the knockout, keep only part of its turn, and turn with the blow.
    const k = f.koFall;
    f.obj.updateMatrixWorld(true);
    const raw = lineYaw(B.LeftUpLeg, B.RightUpLeg) - f.obj.rotation.y; // the clip's own facing
    if (k.raw0 === undefined && f.t >= 0.08) k.raw0 = raw; // once the clip has faded in
    const spin = k.raw0 === undefined ? 0 : KO_FALL.spin * wrapAngle(raw - k.raw0);
    f.obj.rotation.y += wrapAngle(k.yaw + spin + k.twist * smoothstep(f.t, 0, KO_FALL.twistTime) - raw - f.obj.rotation.y);
  } else f.obj.rotation.y = -f.stanceYaw * SQUARE_HIPS * f.hipSquare;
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
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hips.clone()));
    B.Hips.updateMatrixWorld(true);
    rotateWorld(B.Spine1, qTmp.setFromAxisAngle(UP, (stepping === f.feet.left ? 1 : -1) * 0.07 * s));
  }
}

// Fighting posture on top of the stance clip, which stands in a swayback (pelvis tipped forward, rear out)
// with the upper back folded forward. Tuck the pelvis (the thighs keep their direction), then set each
// spine segment's lean from vertical, parents first, so the back is straight, the torso leans from the hips
// and the head sits over the shoulders. Knees soften a little, the shoulders drop.
// Fades out with squareWeight, so strikes, grappling and knockouts keep their clips.
// pelvis: forward tilt of the pelvis (degrees); spine: lean of Spine, Spine1, Spine2 and Neck from vertical;
// guardLean: extra lean from the hips behind a high guard; head: share of the neck's lean the head turns back
// (more tips the chin up); sink: metres the hips drop.
const POSTURE = { pelvis: 4, spine: [8, 11, 14, 22], guardLean: 3, head: 0.3, sink: 0.025, shoulders: 0.14, chin: 0.16, elbows: 0.85, guard: 0.9 };
// Relaxed (not blocking) guard: the rear glove at the chin, the lead hand out in front between chin and
// shoulder height. forward: from the head toward the opponent; apart: to that hand's side; drop: below the head.
const RELAXED_GUARD = { Left: { forward: 0.3, apart: 0.1, drop: 0.1 }, Right: { forward: 0.12, apart: 0.075, drop: 0.08 } };
const SPINE = [['Spine', 'Spine1'], ['Spine1', 'Spine2'], ['Spine2', 'Neck'], ['Neck', 'Head']];
function stancePosture(f, forward) {
  const B = f.bones, w = f.squareWeight;
  if (w <= 0.001) return;
  const pitch = V().crossVectors(UP, forward).normalize(); // turning about this axis tips the chest forward
  const lean = (a, b) => { const d = b.getWorldPosition(V()).sub(a.getWorldPosition(V())); return Math.atan2(d.dot(forward), d.y); };
  const deg = THREE.MathUtils.degToRad;
  const thighs = [B.LeftUpLeg, B.RightUpLeg].map(b => [b, b.getWorldQuaternion(new THREE.Quaternion())]);
  const pelvis = B.Spine.getWorldPosition(V()).sub(B.LeftUpLeg.getWorldPosition(V()).lerp(B.RightUpLeg.getWorldPosition(V()), 0.5));
  rotateWorld(B.Hips, qTmp.setFromAxisAngle(pitch, (deg(POSTURE.pelvis) - Math.atan2(pelvis.dot(forward), pelvis.y)) * w));
  for (const [b, q] of thighs) setWorldQuaternion(b, q.slerp(b.getWorldQuaternion(new THREE.Quaternion()), 1 - w));
  const extra = POSTURE.guardLean * (f.guardWeight ?? 0);
  SPINE.forEach(([a, b], i) => rotateWorld(B[a], qTmp.setFromAxisAngle(pitch, (deg(POSTURE.spine[i] + extra) - lean(B[a], B[b])) * w)));
  rotateWorld(B.Head, qTmp.setFromAxisAngle(pitch, -deg(POSTURE.spine[3]) * POSTURE.head * w));
  if (!f.locomotion && !isLegStrike(f.move) && !f.check) { // only while the foot IK keeps the feet planted
    const hips = B.Hips.getWorldPosition(V());
    hips.y -= POSTURE.sink * w;
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hips));
    B.Hips.updateMatrixWorld(true);
  }
  for (const s of ['Left', 'Right']) { // swing each collarbone's outer end down
    const out = B[`${s}Arm`].getWorldPosition(V()).sub(B[`${s}Shoulder`].getWorldPosition(V())).normalize();
    const axis = V().crossVectors(out, DOWN);
    if (axis.lengthSq() > 1e-6) rotateWorld(B[`${s}Shoulder`], qTmp.setFromAxisAngle(axis.normalize(), POSTURE.shoulders * w));
  }
}
// Turn the arm about the shoulder-to-hand line so the elbow points down: the hand stays exactly where it is.
function tuckElbow(arm, fore, hand, weight) {
  if (weight <= 0.001) return;
  const S = arm.getWorldPosition(V()), axis = hand.getWorldPosition(V()).sub(S).normalize();
  const elbow = fore.getWorldPosition(V()).sub(S);
  const now = elbow.addScaledVector(axis, -elbow.dot(axis)), want = DOWN.clone().addScaledVector(axis, -DOWN.dot(axis));
  if (now.lengthSq() < 1e-6 || want.lengthSq() < 1e-6) return;
  now.normalize(); want.normalize();
  const angle = Math.atan2(V().crossVectors(now, want).dot(axis), now.dot(want));
  rotateWorld(arm, qTmp.setFromAxisAngle(axis, angle * weight));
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
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hips.clone()));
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
  B.Hips.position.copy(B.Hips.parent.worldToLocal(hips.clone()));
  B.Hips.updateMatrixWorld(true);
}

// Rocked by a shot (see rock): the head and neck snap along the punch, body shots fold the torso toward the
// attacker and twist it, leg kicks buckle the leg. Layered on this frame's pose (the clip, restored every frame),
// so nothing piles up. 'body' runs before the foot IK (planted feet turn a hip drop into bent knees), 'head'
// after the look-at, so the look-at doesn't cancel the snap.
// Share of the head snap each bone takes, from the upper back up: big shots move the spine too.
const ROCK_HEAD = [['Spine1', 0.1], ['Spine2', 0.15], ['Neck', 0.35], ['Head', 0.5]];
// Out quickly (peak ~0.05 s), back by ROCK.period / 2 with a small overshoot. A knockout snaps and stays rocked.
const rockCurve = r => (r.ko ? (1 - Math.exp(-r.t / 0.04)) * (0.55 + 0.45 * Math.exp(-r.t / 0.3))
  : Math.exp(-ROCK.decay * r.t) * Math.sin((2 * Math.PI * r.t) / ROCK.period) / 0.5);
function rockMotion(f, part, dt, forward) {
  const r = f.rock;
  if (!r) return;
  const B = f.bones, s = r.amp * rockCurve(r);
  if (part === 'head') {
    if (r.zone === 'head') {
      // Turn about the axis the blow's torque gives: lever from the neck to the contact, along the punch.
      const axis = V().crossVectors(r.point.clone().sub(B.Neck.getWorldPosition(V())), r.dir);
      if (axis.lengthSq() < 1e-8) axis.crossVectors(UP, r.dir);
      axis.normalize();
      for (const [b, share] of ROCK_HEAD) rotateWorld(B[b], qTmp.setFromAxisAngle(axis, s * share));
    }
    r.t += dt;
    if (!r.ko && r.t > ROCK.period * 1.4) f.rock = null;
    return;
  }
  if (r.zone === 'body') {
    // Fold over the shot (chest toward the attacker) and twist with it.
    const flat = r.dir.clone().setY(0);
    if (flat.lengthSq() < 1e-8) flat.copy(forward).negate();
    flat.normalize();
    const fold = V().crossVectors(UP, flat).negate().normalize();
    const lever = r.point.clone().sub(B.Hips.getWorldPosition(V())).setY(0);
    const twist = lever.lengthSq() > 1e-8 ? V().crossVectors(lever.normalize(), flat).y : 0;
    for (const [b, share] of [['Spine', 0.3], ['Spine1', 0.35], ['Spine2', 0.35]]) {
      rotateWorld(B[b], qTmp.setFromAxisAngle(fold, s * share));
      if (b !== 'Spine') rotateWorld(B[b], qTmp.setFromAxisAngle(UP, s * twist * 0.4));
    }
  } else if (r.zone === 'leg' && !r.ko) {
    // The kicked leg gives: the hips drop toward that side and the planted foot bends the knee.
    const hips = B.Hips.getWorldPosition(V());
    hips.y -= s;
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hips));
    B.Hips.updateMatrixWorld(true);
    rotateWorld(B.Hips, qTmp.setFromAxisAngle(forward, (r.side === 'Left' ? -1 : 1) * s * 2.5));
  }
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
  rotateWorld(B.Spine1, qTmp.setFromAxisAngle(left, (0.055 + 0.025 * breathe) * k)); // hunch, heaving (stays under 8 degrees)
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

// Copy the driver's pose onto the visible body. Clips recorded on other bodies can push a standing foot
// into the canvas (kicks, big hits): lift the whole fighter until the lowest sole is on the floor.
const _sole = V();
function poseBody(f) {
  retarget(f.retargeter);
  if (f.ragdoll || f.down) return;
  f.body.updateWorldMatrix(true, false);
  let low = Infinity;
  for (const i of f.sole) low = Math.min(low, f.body.getVertexPosition(i, _sole).applyMatrix4(f.body.matrixWorld).y);
  const floor = f.root.position.y + f.soleLift; // the mat, or the arena floor during the walk-in
  if (low >= floor) return;
  const hips = f.bones.Hips;
  hips.position.y += (floor - low) / hips.parent.getWorldScale(_sole).y;
  hips.updateMatrixWorld(true);
  retarget(f.retargeter);
}

function applyIK(f, opp, dt) {
  if (f.ragdoll) return;
  const B = f.bones, mv = f.move;
  f.obj.updateMatrixWorld(true);
  const forward = V(0, 0, 1).applyQuaternion(f.root.quaternion);
  bodyMotion(f, opp, dt, forward);
  stancePosture(f, forward);
  dodgeMotion(f, forward);
  tiredMotion(f, forward, dt);
  rockMotion(f, 'body', dt, forward);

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
  f.lookWeight = THREE.MathUtils.clamp(f.lookWeight + (f.ko || mv?.locked || f.rock?.zone === 'head' ? -dt : dt) * 4, 0, 1);
  const oppHead = opp.bones.Head.getWorldPosition(V());
  lookAt(B.Neck, oppHead, f.forwardLocal.Neck, 0.6, 0.4 * f.lookWeight);
  lookAt(B.Head, oppHead, f.forwardLocal.Head, 0.8, 0.6 * f.lookWeight);
  rotateWorld(B.Head, qTmp.setFromAxisAngle(V().crossVectors(UP, forward), POSTURE.chin * f.squareWeight)); // chin down
  rockMotion(f, 'head', dt, forward);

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
    if (chain) twoBoneIK(...chain.map(n => B[n]), target, w, mv.limb.endsWith('Foot') ? forward : DOWN);
  }

  // Guard: high guard covers the face along the line to the attacker; body guard (Space+Shift) brings the
  // gloves down in front of the stomach with the elbows tucked over the ribs.
  f.guardWeight = THREE.MathUtils.clamp((f.guardWeight ?? 0) + (f.blocking && guarding(f) ? dt : -dt) * 10, 0, 1);
  // The resting guard and elbow tuck ease back in after a strike or hit reaction instead of snapping on.
  f.restWeight = THREE.MathUtils.clamp((f.restWeight ?? 1) + (mv ? -dt * 30 : dt * 5), 0, 1);
  const rest = smoothstep(f.restWeight, 0, 1);
  const relaxed = POSTURE.guard * f.squareWeight * (1 - f.guardWeight) * (1 - 0.6 * tiredness(f)) * rest;
  if (relaxed > 0.001) { // tired fighters let the hands sag (tiredMotion), so the relaxed guard eases off
    const head = B.Head.getWorldPosition(V());
    const toOpp = opp.bones.Head.getWorldPosition(V()).sub(head).setY(0).normalize();
    const side = V().crossVectors(UP, toOpp).normalize();
    for (const [s, k] of [['Left', 1], ['Right', -1]]) {
      const g = RELAXED_GUARD[s], at = head.clone().addScaledVector(toOpp, g.forward).addScaledVector(side, g.apart * k).setY(head.y - g.drop);
      twoBoneIK(B[`${s}Arm`], B[`${s}ForeArm`], B[`${s}Hand`], at, relaxed, DOWN);
    }
  }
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

  if (rest > 0.001) for (const s of ['Left', 'Right']) tuckElbow(B[`${s}Arm`], B[`${s}ForeArm`], B[`${s}Hand`], POSTURE.elbows * f.squareWeight * rest);

  // Double-leg: hands reach for and hold the opponent's thighs until the slam.
  if (mv?.grab) {
    const k = f.t / (mv.partner.td.impact / TD_SPEED);
    const w = 0.9 * smoothstep(k, 0.1, 0.45) * (1 - smoothstep(k, 0.85, 1.05));
    const P = mv.partner.bones;
    twoBoneIK(B.LeftArm, B.LeftForeArm, B.LeftHand, midpoint(P.RightUpLeg, P.RightLeg), w, DOWN);
    twoBoneIK(B.RightArm, B.RightForeArm, B.RightHand, midpoint(P.LeftUpLeg, P.LeftLeg), w, DOWN);
  }

  // The held ground pose never goes dead: both breathe, and the harder anyone mashes Space the more the pair
  // heaves and bucks (the bottom fighter bridges, the top rides it). Small rolls on top of the frozen clip.
  if (f.ground && f.move?.dur === Infinity) {
    const G = f.ground, top = G.top === f, k = G.shake ?? 0, ph = G.t * (top ? 2.1 : 1.8) + (top ? 0 : 1.3);
    const fwd = V().subVectors(G.bottom.root.position, G.top.root.position).setY(0).normalize();
    const across = V().crossVectors(UP, fwd).normalize();
    const breathe = Math.sin(ph) * 0.04, heave = Math.sin(G.t * 21 + (top ? 0 : 2)) * 0.07 * k;
    rotateWorld(B.Spine, qTmp.setFromAxisAngle(across, breathe + heave * 0.6));
    rotateWorld(B.Spine2, qTmp.setFromAxisAngle(across, breathe * 0.8 + heave * 0.6));
    rotateWorld(B.Hips, qTmp.setFromAxisAngle(fwd, heave * (top ? 0.5 : 1)));
    if (!top) { rotateWorld(B.Head, qTmp.setFromAxisAngle(across, -0.06 * k)); }
  }

  // Ground and pound: the top fighter's fists hammer down onto the head, hands taking turns.
  const burst = f.ground?.top === f ? f.ground.burst : null;
  if (burst) {
    const whole = GNP.every * GNP.punches + GNP.end;
    const w = smoothstep(burst.t, 0, 0.08) * (1 - smoothstep(burst.t, whole - 0.1, whole));
    // Sit up out of the takedown's hunch so the fists have room to wind up: the spine rolls back about the axis
    // across the body, a little in each segment, and the head stays on the victim.
    const side = V().crossVectors(UP, V().subVectors(f.ground.bottom.bones.Hips.getWorldPosition(V()), B.Hips.getWorldPosition(new THREE.Vector3())).setY(0).normalize()).normalize();
    for (const [n, a] of [['Spine', 0.16], ['Spine1', 0.2], ['Spine2', 0.2]]) rotateWorld(B[n], qTmp.setFromAxisAngle(side, a * w));
    const i = Math.min(GNP.punches - 1, Math.floor(burst.t / GNP.every)), p = (burst.t - i * GNP.every) / GNP.every;
    const s = i % 2 ? 'Left' : 'Right';
    const head = f.ground.bottom.bones.Head.getWorldPosition(V()), shoulder = B[`${s}Arm`].getWorldPosition(V());
    const cock = shoulder.clone().addScaledVector(UP, GNP.cock).addScaledVector(V().subVectors(shoulder, head).setY(0).normalize(), 0.1);
    const reach = p < GNP.land ? smoothstep(p, 0, GNP.land) : 1 - smoothstep(p, GNP.land, 1);
    twoBoneIK(B[`${s}Arm`], B[`${s}ForeArm`], B[`${s}Hand`], cock.lerp(head, reach), w, UP);
  }
}

// ---------- Broadcast camera ----------
// Filmed like a cageside TV camera: it rides a rail outside the fence, an operator walks it around at a
// limited speed to stay side-on to the action, and framing is done with the lens (field of view), which
// gives the flat, compressed telephoto look of a real broadcast. Styles mirror UFC 6's Tight/Medium/Wide.
const CAMERA_STYLES = { Tight: 1.4, Medium: 2.4, Wide: 3.8 }; // metres of space framed around the fighters
// The rail sits on the apron, just outside the fence. height is the lowest the camera rides; it rises
// whenever that is needed for the line of sight to the fighters' feet to clear the top of the fence.
// The angle is driven by a damped spring (spring, damp, maxTurn in rad/s), and the camera only crosses
// to the other side of the fighters when it has fallen far behind (flipAt) or the action is pinned on
// its own fence (pinned: share of LIMIT).
const CAM = {
  outside: 1.0, height: 3.6, maxHeight: 5.5, zoomRate: 3, aimRate: 6, riseRate: 4,
  spring: 4, damp: 3, maxTurn: 1.4, flipAt: Math.PI * 0.65, pinned: 0.45,
};
const FOV_WIDEN = 1.35; // show more of the cage around the fighters
let cameraStyle = 'Medium', camAngle = 0, camPunch = 1;
let camSide = 0, camVel = 0, camFov = 40, camHeight = CAM.height, camSnap = true;
let FENCE_TOP = 2.0, APRON = 7.67; // set in createFight from the arena's bounds
const camTarget = V(0, 1.1, 0);

// Angle of the rail point square-on to the line between two points.
const sideOnAngle = (a, b) => Math.atan2(-(b.z - a.z), b.x - a.x);

// Puts the camera square-on to the fighters at once, for the start of a fight.
function snapCamera() {
  if (fighters.length !== 2) return;
  camAngle = sideOnAngle(fighters[0].root.position, fighters[1].root.position);
  camSide = 0; camVel = 0; camPunch = 1; shake = 0; camSnap = true;
  camTarget.set(0, FLOOR + 1.05, 0);
}

function broadcastCamera(you, cpu, dt, grappling) {
  // Frame the bodies (hips), not the roots: during takedowns the bodies travel away from their roots.
  const a = you.bones.Hips.getWorldPosition(V()), b = cpu.bones.Hips.getWorldPosition(V());
  const mid = a.clone().lerp(b, 0.5).setY(0);
  const spread = Math.hypot(b.x - a.x, b.z - a.z);
  // In a clinch or on the ground the hips nearly meet and their line points anywhere; use the roots,
  // and when even those overlap, hold the current heading.
  const ra = you.root.position, rb = cpu.root.position;
  const rootSpread = Math.hypot(rb.x - ra.x, rb.z - ra.z);
  const steady = spread >= 0.35 || rootSpread >= 0.2;
  if (steady) {
    const base = spread >= 0.35 ? sideOnAngle(a, b) : sideOnAngle(ra, rb);
    let want = wrapAngle(base + camSide);
    // Cross over only when far behind, or when the action is pinned on this side's fence.
    const pinned = mid.x * Math.sin(want) + mid.z * Math.cos(want) > LIMIT * CAM.pinned;
    if (Math.abs(wrapAngle(want - camAngle)) > CAM.flipAt || pinned) {
      camSide = camSide ? 0 : Math.PI;
      want = wrapAngle(base + camSide);
    }
    // A damped spring: it eases in and out instead of starting and stopping at a fixed speed.
    const ease = THREE.MathUtils.smoothstep(Math.max(spread, rootSpread), 0.2, 0.6);
    camVel += (wrapAngle(want - camAngle) * CAM.spring * ease - camVel * CAM.damp) * dt;
    camVel = THREE.MathUtils.clamp(camVel, -CAM.maxTurn, CAM.maxTurn);
  } else {
    camVel *= Math.exp(-dt * CAM.damp);
  }
  camAngle = wrapAngle(camAngle + camVel * dt);

  const someoneDown = you.down || cpu.down || you.ko || cpu.ko;
  const low = grappling || someoneDown;
  const rail = Math.min(FENCE + CAM.outside, APRON - 0.2);
  // Height that keeps the sight line to the feet above the fence for action this far toward the camera.
  const toward = THREE.MathUtils.clamp(mid.x * Math.sin(camAngle) + mid.z * Math.cos(camAngle), 0, FENCE - 0.5);
  const clear = (FENCE_TOP - FLOOR + 0.1) * (rail - toward) / (FENCE - toward);
  const wantHeight = THREE.MathUtils.clamp(Math.max(CAM.height, clear), CAM.height, CAM.maxHeight);
  camHeight = camSnap ? wantHeight : THREE.MathUtils.lerp(camHeight, wantHeight, 1 - Math.exp(-dt * CAM.riseRate));
  camera.position.set(Math.sin(camAngle) * rail, FLOOR + camHeight, Math.cos(camAngle) * rail);

  // Aim at the action with a little operator lag and handheld sway.
  const now = performance.now() / 1000;
  const aim = mid.clone().setY(FLOOR + (low ? 0.55 : 1.05));
  if (camSnap) camTarget.copy(aim);
  else camTarget.lerp(aim, 1 - Math.exp(-dt * CAM.aimRate));
  const look = camTarget.clone().add(V(Math.sin(now * 1.3) * 0.02, Math.sin(now * 1.7) * 0.015, 0));
  // Hit shake: smooth, decays over time rather than per frame, and moves along the camera's own axes.
  if (shake > 0.0005) {
    const right = V(Math.cos(camAngle), 0, -Math.sin(camAngle));
    look.addScaledVector(right, Math.sin(simTime * 41) * shake * 0.5);
    look.y += Math.sin(simTime * 53 + 1.3) * shake * 0.5;
    shake *= Math.exp(-dt * 10);
  } else {
    shake = 0;
  }
  camera.lookAt(look);

  // Zoom with the lens to fit both fighters plus the style's margin (wider for knockdowns, never stuck there).
  const dist = camera.position.distanceTo(look);
  const width = spread + CAMERA_STYLES[cameraStyle] + (someoneDown ? 1.2 : 0);
  const fitWidth = 2 * Math.atan(width / 2 / dist / camera.aspect);
  const fitHeight = 2 * Math.atan(1.3 / dist);
  const fit = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(Math.max(fitWidth, fitHeight)) * FOV_WIDEN, 12, 75);
  camFov = camSnap ? fit : THREE.MathUtils.lerp(camFov, fit, 1 - Math.exp(-dt * CAM.zoomRate));
  // The punch-in on big shots goes on top of the smoothed framing, so it is not smoothed away.
  camPunch = THREE.MathUtils.lerp(camPunch, 1, 1 - Math.exp(-dt * 5));
  camera.fov = THREE.MathUtils.clamp(camFov * camPunch, 12, 75);
  camera.updateProjectionMatrix();
  camSnap = false;
}

// ---------- Simulation ----------
// ---------- Walk-in ----------
// Before the first bell your fighter walks from the aisle into the cage while the opponent waits inside.
// Choreography taken from a reference video: walk away from the camera, stop and throw both arms out wide
// for the crowd (about 2 s), drop them and look around, then walk on, up the steps and through the gate.
// Distances are metres from the cage centre along the gate diagonal (the arena's aisle runs out at 45 degrees).
const WALKIN = { start: 13.5, stop: 11, stepsFoot: 7.35, stepsTop: 6.2, armsUp: 2.2, lookAround: 1.8, speed: 0.75,
  arm: { lift: 0.55, fwd: 0.15 }, look: 0.7, cam: { back: 3.4, up: 1.1, ahead: 2, ease: 3 } };
const DIAG = Math.SQRT1_2;
// Real movement for the crowd moment (arms thrown out, shake out, look around), tracked from a reference video.
let mocap = null;
const mocapReady = fetch(`${ASSETS}animations/mocap/walkout-crowd.json`).then(r => r.json()).then(d => { mocap = d; }).catch(() => {});
const POSE_BONES = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
const snapshot = f => ({ q: POSE_BONES.map(n => f.bones[n].quaternion.clone()), hips: f.bones.Hips.position.clone() });
function blendPoses(f, a, b, w) {
  POSE_BONES.forEach((n, i) => f.bones[n].quaternion.copy(a.q[i]).slerp(b.q[i], w));
  f.bones.Hips.position.lerpVectors(a.hips, b.hips, w);
  f.root.updateMatrixWorld(true);
}
// Poses the rig from the tracked clip at time t: every limb points where the tracked person's did,
// turned into the fighter's facing, then the body is set down so the lower foot stands on the floor.
function mocapPose(f, t) {
  restPose(f);
  const B = f.bones, yaw = f.root.rotation.y, fr = mocap.frames;
  const fwd = V(Math.sin(yaw), 0, Math.cos(yaw)), left = V(fwd.z, 0, -fwd.x);
  const x = Math.min(fr.length - 1.001, t * mocap.fps), i = Math.floor(x), k = x - i;
  const dir = key => { const a = fr[i][key], b = fr[i + 1][key], m = j => a[j] + (b[j] - a[j]) * k;
    return V().addScaledVector(left, m(0)).addScaledVector(UP, m(1)).addScaledVector(fwd, m(2)).normalize(); };
  const flatTurn = (from, to) => _qa.setFromUnitVectors(from.setY(0).normalize(), to.setY(0).normalize());
  // Pelvis turn from the hip line, then the spine's lean, then the shoulders' twist on top.
  rotateWorld(B.Hips, flatTurn(B.LeftUpLeg.getWorldPosition(V()).sub(B.RightUpLeg.getWorldPosition(V())), dir('hips')));
  aim(B.Spine, B.Neck, dir('spine'));
  rotateWorld(B.Spine2, flatTurn(B.LeftArm.getWorldPosition(V()).sub(B.RightArm.getWorldPosition(V())), dir('shoulders')));
  // Head: turn so the face points where the tracked face did.
  const face = V().crossVectors(B.LeftArm.getWorldPosition(V()).sub(B.RightArm.getWorldPosition(V())), UP); // head faces where the chest does at rest
  rotateWorld(B.Head, flatTurn(face, dir('head')));
  for (const [s, c] of [['Left', 'L'], ['Right', 'R']]) {
    aim(B[`${s}Arm`], B[`${s}ForeArm`], dir(`arm${c}`));
    aim(B[`${s}ForeArm`], B[`${s}Hand`], dir(`fore${c}`));
    aim(B[`${s}UpLeg`], B[`${s}Leg`], dir(`thigh${c}`));
    aim(B[`${s}Leg`], B[`${s}Foot`], dir(`shin${c}`));
    aim(B[`${s}Foot`], B[`${s}ToeBase`], fwd.clone().addScaledVector(UP, -0.55).normalize());
  }
  const low = Math.min(B.LeftFoot.getWorldPosition(V()).y, B.RightFoot.getWorldPosition(V()).y);
  const hips = B.Hips.getWorldPosition(V()).add(V(0, f.root.position.y + f.footGround - 0.05 - low, 0));
  B.Hips.position.copy(B.Hips.parent.worldToLocal(hips.clone()));
  f.root.updateMatrixWorld(true);
}
function startWalkIn(f) {
  const at = (rad, y) => V(rad * DIAG, y, rad * DIAG);
  const spawn = f.root.position.clone();
  f.intro = { t: 0, i: 0, w: 0, plan: [
    { to: at(WALKIN.stop, 0) },
    mocap ? { hold: mocap.frames.length / mocap.fps, mocap: true } : { hold: WALKIN.armsUp, arms: true },
    ...(mocap ? [] : [{ hold: WALKIN.lookAround, look: true }]),
    { to: at(WALKIN.stepsFoot, 0) },
    { to: at(WALKIN.stepsTop, FLOOR), climb: true },
    { to: at(FENCE - 0.5, FLOOR) },
    { to: spawn },
  ] };
  f.root.position.copy(at(WALKIN.start, 0));
  f.root.rotation.y = Math.atan2(-DIAG, -DIAG); // facing down the aisle toward the cage
  camFresh = true;
}
function endWalkIn(f, opp) {
  const last = f.intro.plan.at(-1).to;
  f.intro = null;
  f.root.position.copy(last);
  const d = V().subVectors(opp.root.position, f.root.position);
  f.root.rotation.y = Math.atan2(d.x, d.z);
  play(f, 'idle', false, 1, 0.4);
  flash('FIGHT!'); sfx.bell?.(1);
}
// Bends an arm so the upper arm and forearm point along `dir` (world), blended by `w`.
function reachArm(f, side, dir, w) {
  for (const [a, b] of [[`${side}Arm`, `${side}ForeArm`], [`${side}ForeArm`, `${side}Hand`]]) {
    const A = f.bones[a].getWorldPosition(V()), B = f.bones[b].getWorldPosition(V());
    const q = new THREE.Quaternion().setFromUnitVectors(B.sub(A).normalize(), dir);
    rotateWorld(f.bones[a], new THREE.Quaternion().slerp(q, w));
  }
}
// ---- The walk-in walk: human gait data on the rig ----
// Joint angles follow normative clinical gait curves (sagittal hip, knee and ankle over one stride, heel
// strike at 0%), scaled to the stride measured in the reference footage. Around them: pelvic list and
// rotation, counter-rotating chest, arms swinging a beat behind the legs, a head that stays level, and a
// little per-step variation. The body isn't pushed along a line: each frame it moves by exactly what the
// standing foot gives it, so planted feet can't slide and the speed rises and falls through the stride.
const GAIT_CURVES = { // degrees at 0, 10, ... 100% of the stride; + is hip flexion, knee flexion, ankle dorsiflexion
  hip:   [30, 27, 20, 12, 4, -5, -6, 12, 24, 29, 30],
  knee:  [5, 18, 15, 8, 5, 10, 35, 60, 55, 25, 5],
  ankle: [0, -5, 2, 6, 9, 6, -14, -5, 2, 2, 0],
};
const STAND = { hip: 2, knee: 6, ankle: 1 };
const GAIT = { soft: 0.012, hipRate: 0.006, cycle: 1.2, scale: 0.9, toeSlope: 28, pelvisTurn: 4, pelvisList: 2, chest: 5, lean: 3,
  shoulder: 16, shoulderBack: 5, elbow: 22, elbowSwing: 14, armLag: 0.04, armOut: 7, vary: 0.06 };
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
const D2R = Math.PI / 180;
function restPose(f) {
  if (!f.restMesh) f.obj.traverse(o => { if (o.isSkinnedMesh && !f.restMesh) f.restMesh = o; });
  f.restMesh.skeleton.pose();
  f.root.updateMatrixWorld(true);
}
// Smooth periodic (Catmull-Rom) lookup of a gait curve at p in 0..1.
function curve(c, p) {
  const n = c.length - 1, x = (((p % 1) + 1) % 1) * n, i = Math.floor(x), t = x - i;
  const at = j => c[((j % n) + n) % n];
  const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}
function aim(bone, child, dir) {
  const a = bone.getWorldPosition(V()), b = child.getWorldPosition(V());
  rotateWorld(bone, _qa.setFromUnitVectors(b.sub(a).normalize(), dir));
}
// A direction swung `deg` forward from straight down, in the plane of `fwd`, tipped `outDeg` to the side.
const swingDir = (fwd, side, deg, outDeg = 0) => V().addScaledVector(UP, -Math.cos(deg * D2R)).addScaledVector(fwd, Math.sin(deg * D2R))
  .addScaledVector(side, Math.sin(outDeg * D2R)).normalize();
// Poses the whole body for stride phase `phase` (0..1, left heel strike at 0); `moving` blends from a relaxed
// stand (0) to the full walk (1); `vary` scales this stride a touch for life.
function walkPose(f, phase, moving, vary = 1, raw = false) {
  if (!raw && !f.pelvis) pelvisCurve(f); // bake first: it poses the rig itself
  restPose(f);
  const B = f.bones, yaw = f.root.rotation.y;
  const fwd = V(Math.sin(yaw), 0, Math.cos(yaw)), left = V(fwd.z, 0, -fwd.x);
  const hipLine = B.LeftUpLeg.getWorldPosition(V()).sub(B.RightUpLeg.getWorldPosition(V())).setY(0).normalize();
  rotateWorld(B.Hips, _qa.setFromUnitVectors(V().crossVectors(hipLine, UP).normalize(), fwd));
  const amt = moving * GAIT.scale * vary;
  // The knee keeps its full swing bend (that's what clears the foot); the rest scale to the measured stride.
  const joint = (k, p) => STAND[k] + (curve(GAIT_CURVES[k], p) - STAND[k]) * (k === 'knee' ? moving * vary : amt);
  const c = Math.cos(phase * Math.PI * 2);
  // Pelvis: turns forward with the swinging leg, drops on the swing side; chest turns the other way.
  rotateWorld(B.Hips, _qb.setFromAxisAngle(UP, -GAIT.pelvisTurn * D2R * amt * c));
  rotateWorld(B.Hips, _qb.setFromAxisAngle(fwd, GAIT.pelvisList * D2R * amt * Math.sin(phase * Math.PI * 2)));
  rotateWorld(B.Spine, _qb.setFromAxisAngle(fwd, -GAIT.pelvisList * D2R * amt * Math.sin(phase * Math.PI * 2)));
  rotateWorld(B.Spine1, _qb.setFromAxisAngle(left, -GAIT.lean * D2R * moving));
  rotateWorld(B.Spine1, _qb.setFromAxisAngle(UP, GAIT.chest * D2R * amt * c));
  // Legs: hip, knee and ankle angles straight from the curves (right leg half a stride later).
  for (const [side, sgn, off] of [['Left', 1, 0], ['Right', -1, 0.5]]) {
    const p = phase + off, hip = joint('hip', p), knee = joint('knee', p), ankle = joint('ankle', p);
    const out = left.clone().multiplyScalar(sgn);
    aim(B[`${side}UpLeg`], B[`${side}Leg`], swingDir(fwd, out, hip, 2));
    aim(B[`${side}Leg`], B[`${side}Foot`], swingDir(fwd, out, hip - knee, 2));
    aim(B[`${side}Foot`], B[`${side}ToeBase`], swingDir(fwd, out, hip - knee + 90 - GAIT.toeSlope + ankle));
  }
  // Arms: swing with the opposite leg, a beat late; elbows bend more on the way forward.
  for (const [side, sgn, off] of [['Left', 1, 0.5], ['Right', -1, 0]]) {
    const s = Math.sin((phase + off - GAIT.armLag) * Math.PI * 2 + Math.PI / 2);
    const sh = GAIT.shoulder * amt * s - GAIT.shoulderBack * moving;
    const out = left.clone().multiplyScalar(sgn);
    aim(B[`${side}Arm`], B[`${side}ForeArm`], swingDir(fwd, out, sh, GAIT.armOut));
    aim(B[`${side}ForeArm`], B[`${side}Hand`], swingDir(fwd, out, sh + GAIT.elbow + GAIT.elbowSwing * amt * Math.max(0, s), GAIT.armOut - 3));
  }
  // Breathing: the chest lifts and the shoulders rise a touch, about once every 3.5 s (faster when walking).
  const br = Math.sin((f.breath ?? 0) * Math.PI * 2);
  rotateWorld(B.Spine2, _qb.setFromAxisAngle(left, -0.012 * br));
  for (const s of ['LeftShoulder', 'RightShoulder']) rotateWorld(B[s], _qb.setFromAxisAngle(fwd, (s[0] === 'L' ? -1 : 1) * 0.015 * br));
  // Head stays level and looks where the body is going, whatever the chest does.
  const face = V().crossVectors(B.LeftArm.getWorldPosition(V()).sub(B.RightArm.getWorldPosition(V())), UP).setY(0).normalize();
  rotateWorld(B.Head, _qa.setFromUnitVectors(face, fwd));
  // Stand on the ground: whichever part of either foot (heel or toes) is lowest touches the floor.
  // The weight is on the leg in the first half of its stride; the other foot is placed by foot IK.
  const ph = ((phase % 1) + 1) % 1, stance = ph < 0.5 ? 'Left' : 'Right';
  plantOnGround(f, stance);
  if (raw) return;
  const free = stance === 'Left' ? 'Right' : 'Left', fp = stance === 'Left' ? ph + 0.5 : ph;
  // Body height from the pre-baked pelvis curve (see pelvisCurve), blended in from the stand.
  const hips = B.Hips.getWorldPosition(V());
  const baked = f.root.position.y + curve(pelvisCurve(f), ph);
  hips.y = THREE.MathUtils.lerp(hips.y, Math.min(hips.y, baked), moving);
  // Weight shifts never snap: the hips move at most a few millimetres a frame (feet re-solved below).
  const rel = hips.y - f.root.position.y;
  if (f.lastHip !== undefined) hips.y = f.root.position.y + f.lastHip + THREE.MathUtils.clamp(rel - f.lastHip, -GAIT.hipRate, GAIT.hipRate);
  f.lastHip = hips.y - f.root.position.y;
  B.Hips.position.copy(B.Hips.parent.worldToLocal(hips.clone())); f.root.updateMatrixWorld(true);
  placeFoot(f, stance, -lowestOf(f, stance), fwd);
  placeFreeFoot(f, free, fp, fwd, moving);
}
// The hip height through one stride, worked out once per fighter: at every moment the highest the hips can be
// with the standing foot on the floor and the other foot able to reach its mark (toes down until push-off, heel
// down to land), smoothed round the cycle, then lowered so it never asks for more than the legs can give.
// The result rises and falls smoothly twice per stride, lowest at heel strike, like a real walk.
function pelvisCurve(f) {
  if (f.pelvis) return f.pelvis;
  const N = 40, need = [];
  for (let k = 0; k < N; k++) {
    const ph = k / N;
    walkPose(f, ph, 1, 1, true); // FK pose standing on its weight-bearing foot
    const stance = ph < 0.5 ? 'Left' : 'Right', free = stance === 'Left' ? 'Right' : 'Left', fp = (stance === 'Left' ? ph + 0.5 : ph) % 1;
    let h = f.bones.Hips.getWorldPosition(V()).y - f.root.position.y;
    const want = fp < 0.62 ? 0 : fp >= 0.9 ? 0 : null;
    if (want !== null) h = Math.min(h, h - (lowestOf(f, free) - want)); // low enough for that foot to reach
    need.push(h);
  }
  // Smooth round the loop, then drop it so it stays at or under what's needed everywhere, minus soft knees.
  const W = 4, smooth = need.map((_, k) => { let t = 0; for (let j = -W; j <= W; j++) t += need[(k + j + N) % N]; return t / (2 * W + 1); });
  const excess = Math.max(...smooth.map((v, k) => v - need[k]));
  f.pelvis = [...smooth.map(v => v - excess - GAIT.soft), smooth[0] - excess - GAIT.soft];
  return f.pelvis;
}
// Raise a foot by `lift` metres with leg IK, keeping the foot's angle.
function placeFoot(f, side, lift, fwd) {
  const B = f.bones, foot = B[`${side}Foot`], toe = B[`${side}ToeBase`];
  const footDir = toe.getWorldPosition(V()).sub(foot.getWorldPosition(V())).normalize();
  legIK(f, side, foot.getWorldPosition(V()).add(V(0, lift, 0)), fwd);
  aim(foot, toe, footDir);
}
// Two-bone leg IK that always bends the knee forward (a general solver can't tell which way a straight
// knee should bend and may kick the foot sideways): solve the triangle, bend toward `fwd`.
function legIK(f, side, target, fwd) {
  const B = f.bones, up = B[`${side}UpLeg`], knee = B[`${side}Leg`], ankle = B[`${side}Foot`];
  const H = up.getWorldPosition(V()), K = knee.getWorldPosition(V()), A = ankle.getWorldPosition(V());
  const l1 = H.distanceTo(K), l2 = K.distanceTo(A);
  const D = V().subVectors(target, H), d = THREE.MathUtils.clamp(D.length(), Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  D.normalize();
  const a = Math.acos(THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const axis = V().crossVectors(D, fwd);
  if (axis.lengthSq() < 1e-8) axis.crossVectors(D, UP);
  axis.normalize();
  let thigh = D.clone().applyAxisAngle(axis, a);
  if (thigh.dot(fwd) < D.clone().applyAxisAngle(axis, -a).dot(fwd)) thigh = D.clone().applyAxisAngle(axis, -a);
  const kneeAt = H.clone().addScaledVector(thigh, l1);
  aim(up, knee, thigh);
  aim(knee, ankle, V().subVectors(H.clone().addScaledVector(D, d), kneeAt).normalize());
}
const lowestOf = (f, side) => {
  let low = Infinity;
  for (const c of f.contacts) if (c.bone.startsWith(side)) low = Math.min(low, f.bones[c.bone].localToWorld(c.local.clone()).y - f.root.position.y);
  return low;
};
// Foot IK for the leg that isn't carrying the weight (its stride phase p, 0.5..1): toes stay on the floor
// until push-off, the foot clears the floor through the swing, and the heel comes down onto the floor to land.
const CLEAR = 0.015;
function placeFreeFoot(f, side, p, fwd, moving) {
  p = ((p % 1) + 1) % 1;
  const low = lowestOf(f, side);
  let want;
  if (p < 0.62) want = 0;                                                   // pre-swing: toes still on the floor
  else if (p < 0.9) want = Math.max(low, CLEAR * smoothstep(p, 0.62, 0.7));  // swing: never scuff
  else want = THREE.MathUtils.lerp(Math.max(low, CLEAR), 0, smoothstep(p, 0.9, 1)); // reach down to land
  const lift = (want - low) * moving;
  if (Math.abs(lift) > 1e-4) placeFoot(f, side, lift, fwd);
  // How far it still falls short of where it should be (the leg was fully stretched).
  return Math.max(0, lowestOf(f, side) - want);
}
// Sets the body height so the lowest point of either sole (heel or toe tip) sits on the floor, and records
// which point carries the weight. The points ride on the foot and toe bones, so the foot rolls over them.
function plantOnGround(f, side = null) {
  const B = f.bones;
  if (!f.contacts) measureContacts(f);
  let low = Infinity, at = null;
  for (const c of f.contacts) {
    if (side && !c.bone.startsWith(side)) continue;
    const p = B[c.bone].localToWorld(c.local.clone());
    if (p.y < low - 1e-4) { low = p.y; at = c; }
  }
  const hips = B.Hips.getWorldPosition(V()); hips.y += f.root.position.y - low;
  B.Hips.position.copy(B.Hips.parent.worldToLocal(hips.clone()));
  f.root.updateMatrixWorld(true);
  f.stanceFoot = at; // { bone, local }: the heel or toe point carrying the weight
}
// Heel and toe-tip points of each sole, found once with the feet set flat on a floor at ankle height below.
function measureContacts(f) {
  restPose(f);
  const B = f.bones, fwd = V(Math.sin(f.root.rotation.y), 0, Math.cos(f.root.rotation.y));
  f.contacts = [];
  for (const s of ['Left', 'Right']) {
    aim(B[`${s}Foot`], B[`${s}ToeBase`], swingDir(fwd, V(), 90 - GAIT.toeSlope));
    const ankle = B[`${s}Foot`].getWorldPosition(V()), toe = B[`${s}ToeBase`].getWorldPosition(V());
    const floor = ankle.y - (f.footGround - 0.05);
    const heel = ankle.clone().setY(floor).addScaledVector(fwd, -0.05);
    const tip = toe.clone().setY(floor).addScaledVector(fwd, 0.06);
    f.contacts.push({ bone: `${s}Foot`, local: B[`${s}Foot`].worldToLocal(heel) }, { bone: `${s}ToeBase`, local: B[`${s}ToeBase`].worldToLocal(tip) });
  }
}
function walkIn(f, opp, dt) {
  const w = f.intro, step = w.plan[w.i];
  w.t += dt;
  f.breath = (f.breath ?? 0) + dt * (0.28 + 0.12 * (w.moving ?? 0));
  const fwd = V(Math.sin(f.root.rotation.y), 0, Math.cos(f.root.rotation.y));
  if (step.hold) {
    // Ease out of the stride into a stand, finishing the step that's under way.
    // Finish the step under way and settle into a stand.
    w.moving = Math.max(0, (w.moving ?? 0) - dt * 2);
    w.phase = (w.phase ?? 0) + dt / GAIT.cycle * w.moving;
    walkPose(f, w.phase, w.moving, w.vary);
    w.stancePos = null;
    if (step.mocap) {
      // Ease from the walk into the tracked motion and back out of it.
      const blend = Math.min(1, w.t / 0.8, (step.hold - w.t) / 0.8);
      const stand = snapshot(f);
      mocapPose(f, w.t);
      blendPoses(f, stand, snapshot(f), smoothstep(Math.max(0, blend), 0, 1));
      if (w.t >= step.hold) { w.i++; w.t = 0; }
      if (w.i >= w.plan.length) endWalkIn(f, opp);
      return;
    }
    // Pose weight: quick in, held, eased out over the last third.
    w.w = Math.min(1, w.t / 0.35) * Math.min(1, (step.hold - w.t) / (step.hold / 3));
    const left = V(fwd.z, 0, -fwd.x);
    if (step.arms) for (const [side, s] of [['Left', 1], ['Right', -1]]) {
      // Arms thrown out wide and up for the crowd, as in the reference.
      reachArm(f, side, left.clone().multiplyScalar(s).addScaledVector(UP, WALKIN.arm.lift).addScaledVector(fwd, WALKIN.arm.fwd).normalize(), w.w);
    }
    if (step.look) rotateWorld(f.bones.Neck, qTmp.setFromAxisAngle(UP, Math.sin(w.t / step.hold * Math.PI * 2) * WALKIN.look * Math.min(1, w.t / 0.3)));
    if (w.t >= step.hold) { w.i++; w.t = 0; }
  } else {
    const flat = V().subVectors(step.to, f.root.position).setY(0);
    turnTowards(f, Math.atan2(flat.x, flat.z), dt * 2);
    w.moving = Math.min(1, (w.moving ?? 0) + dt * 1.6);
    const before = w.phase ?? 0;
    w.phase = before + dt / GAIT.cycle;
    if (Math.floor(w.phase) !== Math.floor(before)) w.vary = 1 + (Math.random() - 0.5) * 2 * GAIT.vary; // each stride a little different
    if (step.climb) { // up the steps: height follows the share of the run covered
      const from = w.plan[w.i - 1].to, run = from.clone().setY(0).distanceTo(step.to.clone().setY(0));
      f.root.position.y = THREE.MathUtils.lerp(from.y, step.to.y, THREE.MathUtils.clamp(1 - flat.length() / run, 0, 1));
    }
    f.root.updateMatrixWorld(true);
    walkPose(f, w.phase, w.moving, w.vary);
    // Foot-driven travel: move the body so the standing foot stays exactly where it was last frame.
    const st = f.stanceFoot, foot = f.bones[st.bone].localToWorld(st.local.clone());
    if (w.stancePos && w.stanceSide === st) {
      // Along the walking line only (turning pivots the body; following the foot sideways would orbit the target).
      const d = Math.min(Math.max(0, w.stancePos.clone().sub(foot).dot(fwd)), flat.length());
      f.root.position.addScaledVector(fwd, d);
      f.root.updateMatrixWorld(true);
      foot.addScaledVector(fwd, d);
    }
    w.stancePos = foot; w.stanceSide = st;
    if (flat.length() < 0.06) { f.root.position.y = step.to.y; w.i++; w.t = 0; }
  }
  if (w.i >= w.plan.length) endWalkIn(f, opp);
}
// Follows the walking fighter from behind, a little above head height, looking past them toward the cage.
let camFresh = false;
function walkInCamera(f, dt) {
  const fwd = V(Math.sin(f.root.rotation.y), 0, Math.cos(f.root.rotation.y));
  const head = f.bones.Head.getWorldPosition(V());
  const want = head.clone().addScaledVector(fwd, -WALKIN.cam.back).add(V(0, WALKIN.cam.up, 0));
  const k = camFresh ? 1 : 1 - Math.exp(-dt * WALKIN.cam.ease);
  camFresh = false;
  camera.position.lerp(want, k);
  camTarget.lerp(head.addScaledVector(fwd, WALKIN.cam.ahead).add(V(0, -0.4, 0)), k);
  camera.lookAt(camTarget);
}

function simulate(dt) {
  simTime += dt;
  if (fighters.length === 2) {
    const [you, cpu] = fighters;
    const walking = !!you.intro;
    // The bell rings before anything else this frame, so a count still running at 0:00 is saved.
    if (started && !over && !walking) {
      if (!bells.length) bells = clock.step(dt); // held while a bell waits, so the next round starts with its full time
      let rang = false;
      while (bells.length && !over) {
        if (held() && (rang || (fighters.some(f => f.move?.locked) && heldFor < BREAK.hold))) { if (!rang) heldFor += dt; break; }
        const bell = bells.shift();
        if (bell.type === 'roundEnd') { rang = true; endRound(bell); } else { heldFor = 0; startRound(bell.round); }
      }
    }
    for (const f of fighters) if (f.move?.control) tally('controlSeconds', f, dt);
    if (!walking) updateQueued(you);
    if (cpu.remote) updateQueued(cpu);
    if (!over && !walking && !resting() && !cpu.move?.locked && !cpu.remote) cpuThink(cpu, you, dt);
    updateCounter(you); updateCounter(cpu);
    if (walking) walkIn(you, cpu, dt); else updateFighter(you, cpu, dt, true);
    updateFighter(cpu, you, dt, cpu.remote ? remoteKeys : false);
    if (!walking) applyIK(you, cpu, dt);
    applyIK(cpu, you, dt);
    makeFists(you); makeFists(cpu);
    poseBody(you);
    poseBody(cpu);
    for (const f of fighters) if (f.koFall && !f.ragdoll) trackFall(f, dt);
    placeGloves(you); placeGloves(cpu);
    if (!resting() && !decided) { checkStrike(you, cpu); checkStrike(cpu, you); } // nothing lands after the bell
    updateDebug(you, you.move?.limb);
    updateDebug(cpu, cpu.move?.limb);
    const sep = V().subVectors(cpu.root.position, you.root.position);
    const d = sep.length(); sep.normalize();
    const grappling = you.move?.locked || cpu.move?.locked;
    if (d < MIN_GAP && !you.ko && !cpu.ko && !grappling) { you.root.position.addScaledVector(sep, -(MIN_GAP - d) / 2); cpu.root.position.addScaledVector(sep, (MIN_GAP - d) / 2); }
    if (walking && you.intro) walkInCamera(you, dt); else broadcastCamera(you, cpu, dt, grappling);
  }
  updateSparks(dt);
}

function updateSparks(dt) {
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]; s.t += dt;
    s.m.scale.setScalar(1 + s.t * 12); s.m.material.opacity = 1 - s.t / 0.18;
    if (s.t > 0.18) { scene.remove(s.m); s.m.geometry.dispose(); s.m.material.dispose(); sparks.splice(i, 1); }
  }
}

// ---------- Online ----------
// Host: runs the real fight, fighters[1] is the guest's (remote), and every 1/SNAP_HZ s it sends both poses,
// the fight state and what happened (sounds, sparks, messages). Guest: runs nothing; draws the host's poses
// slightly in the past and plays what the host reports.
let netAcc = 0, netSeen = 0, snapsSent = 0;
function sendSnapshot(fight) {
  const grappling = fighters.some(f => f.move?.locked);
  net.send('snap', { ts: performance.now() / 1000, n: ++snapsSent, f: fighters.map((f, i) => encodeFighter(f, netKeys[i])), st: fight.getState(), g: grappling ? 1 : 0 });
  if (netFx.length) { net.send('evt', { t: 'fx', l: netFx }); netFx = []; }
}
function onNetMessage(kind, msg) {
  if (!net) return;
  if (net.role === 'host') {
    if (kind === 'evt' && msg.t === 'k' && msg.n > netSeen) { netSeen = msg.n; remoteKey(msg.c, !!msg.d); }
  } else if (kind === 'snap') {
    netBuffer?.push(msg, performance.now() / 1000); netState = msg.st;
  } else if (msg.t === 'hello') {
    netKeys = msg.keys;
  } else if (msg.t === 'fx') {
    for (const e of msg.l) {
      if (e[0] === 's') audio[e[1]]?.(...e[2]);
      else if (e[0] === 'e') emit(e[1], e[2]);
      else if (e[0] === 'm') say(e[1], e[2]);
      else if (e[0] === 'k') spark(V(...e[1]), e[2]);
    }
  }
}
function guestFrame(dt) {
  simTime += dt;
  const [you, other] = fighters;
  const s = netBuffer.sample(performance.now() / 1000);
  if (s && netKeys) fighters.forEach((f, i) => applyFighter(f, netKeys[i], s.a.f[i], s.b.f[i], s.k));
  placeGloves(you); placeGloves(other);
  updateSparks(dt);
  broadcastCamera(you, other, dt, !!s?.a.g);
}

// ---------- Input ----------
// Five strike/grapple keys (Q E R F C) plus Space for defense; Shift, V and the WASD direction held at the
// time change what they throw. (No Ctrl: Ctrl+R/W would reload or close the browser tab.)
//   Q  jab        · Shift lead hook  · V lead elbow · S held: jab to the body
//   E  cross      · Shift rear hook  · V rear elbow · S held: cross to the body
//   R  uppercut   · Shift overhand   · V knee       · S held: liver hook
//   F  body kick  · W front kick · D head kick · A thigh kick · S calf kick · Shift spinning back kick · V lead knee
//   C  takedown
//   Space: hold high guard (+Shift body guard), tap to parry; +A/D slip, +S pull back, +W duck, +F check kick;
//          Q/E/R still throw with Space held (the guard drops for the strike and comes back after)
//   P  practice mode: the CPU stands still, blocks, slips or backs up (cycles; off again after "back")
function strikeFor(code, K = keys) {
  const shift = K.has('ShiftLeft') || K.has('ShiftRight'), v = K.has('KeyV'), low = K.has('KeyS');
  switch (code) {
    case 'KeyQ': return v ? 'leadElbow' : shift ? 'hook' : low ? 'bodyJab' : 'jab';
    case 'KeyE': return v ? 'rearElbow' : shift ? 'rearHook' : low ? 'bodyCross' : 'cross';
    case 'KeyR': return v ? 'knee' : shift ? 'overhand' : low ? 'bodyHook' : 'uppercut';
    case 'KeyF': return v ? 'leadKnee' : shift ? 'spinKick' : K.has('KeyW') ? 'frontKick'
      : K.has('KeyD') ? 'headKick' : K.has('KeyA') ? 'thighKick' : low ? 'calfKick' : 'bodyKick';
  }
  return null;
}
// A strike key pressed while still busy (the last strike, a dodge, a check or a hit taken) waits up to
// BUFFER seconds and goes the moment the fighter is free, so a quick 1-2 throws both; the newest press wins.
// Gassed out, the press says so (at most every GASSED_NOTICE seconds) instead of doing nothing.
const BUFFER = 0.25, GASSED_NOTICE = 1.5;
let gassedAt = -Infinity; // each fighter's queued press is f.queued: { name, at } in sim time
const clearQueued = () => { for (const f of fighters) f.queued = null; };
function pressStrike(f, name) {
  if (startMove(f, name) || f.ko || f.down || over || opponentOf(f).down) return;
  if (f.exhausted) {
    if (simTime - gassedAt >= GASSED_NOTICE) { gassedAt = simTime; emit('exhausted', { fighter: fighters.indexOf(f) }); flash('GASSED OUT!'); }
  } else if (busy(f)) f.queued = { name, at: simTime };
}
function updateQueued(you) {
  if (!you.queued) return;
  if (simTime - you.queued.at > BUFFER || over || resting() || you.ko || you.down) { you.queued = null; return; }
  if (busy(you)) return;
  const { name } = you.queued;
  you.queued = null;
  pressStrike(you, name);
}
const DODGE_KEYS = { KeyA: 'left', KeyD: 'right', KeyS: 'back', KeyW: 'down' };
// What one fight key does for `you` against `opp`, with K the keys held by that player. Local keys call this
// for fighters[0]; on the host the guest's keys call it for fighters[1].
function pressFor(you, opp, K, code) {
  if (code === 'Space' && !you.down) startParry(you); // every guard starts with a parry window
  // Space + a direction dodges and Space + F checks; Space + Q/E/R drops the guard to throw.
  if (K.has('Space') && DODGE_KEYS[code]) startDodge(you, DODGE_KEYS[code]);
  else if (K.has('Space') && code === 'KeyF') startCheck(you);
  else {
    const strike = strikeFor(code, K);
    // A punch key during the opponent's wind-up reads it: defend and counter instead of throwing blind.
    const read = COUNTER.keys.includes(code) && opp.move?.dmg && startCounter(you, opp);
    if (strike && !read) pressStrike(you, strike);
  }
  if (code === 'KeyC') attemptTakedown(you, opp);
}
// A key the guest pressed or released, as the host sees it.
function remoteKey(code, down) {
  if (fighters.length !== 2 || !NET_KEYS.has(code)) return;
  if (!down) { remoteKeys.delete(code); return; }
  if (over || (resting())) return;
  const you = fighters[1];
  if (remoteKeys.has(code)) return;
  remoteKeys.add(code);
  if (you.intro) return;
  if (code === 'Space' && you.down) mash(you);
  if (code === 'Space' && you.ground) groundMash(you);
  pressFor(you, fighters[0], remoteKeys, code);
}
function onKeyDown(e) {
  if (!inputOn) return; // the page has the fight paused or covered
  if (resting() && e.code !== 'KeyB' && e.code !== 'KeyM') return; // the break: fight keys do nothing
  keys.add(e.code);
  sfx.unlock();
  if (guestRole()) { // the guest sends its keys to the host, which runs the fight
    if (e.code === 'KeyM' && !e.repeat) { const muted = sfx.toggleMute(); flash(muted ? 'SOUND OFF' : 'SOUND ON'); }
    if (e.code === 'KeyB' && !e.repeat) { const styles = Object.keys(CAMERA_STYLES); cameraStyle = styles[(styles.indexOf(cameraStyle) + 1) % styles.length]; flash(`CAMERA: ${cameraStyle.toUpperCase()}`); }
    if (e.code === 'Space') e.preventDefault();
    if (!e.repeat && NET_KEYS.has(e.code)) net.send('evt', { t: 'k', d: 1, c: e.code, n: ++netSeq });
    return;
  }
  if (!started) return; // keys before the first update are ignored
  if (fighters[0]?.intro) { if (e.code === 'Space' && !e.repeat) endWalkIn(fighters[0], fighters[1]); return; }
  if (e.code === 'KeyM' && !e.repeat) { const muted = sfx.toggleMute(); emit('mute', { muted }); flash(muted ? 'SOUND OFF' : 'SOUND ON'); }
  if (e.code === 'Space') e.preventDefault();
  if (e.code === 'Space' && !e.repeat && fighters[0]?.down) mash(fighters[0]);
  if (e.code === 'Space' && !e.repeat && fighters[0]?.ground) groundMash(fighters[0]);
  if (fighters.length !== 2 || e.repeat) return;
  if (e.code === 'KeyH') { showHitboxes = !showHitboxes; for (const f of fighters) f.debug.group.visible = showHitboxes; }
  if (e.code === 'KeyB') {
    const styles = Object.keys(CAMERA_STYLES);
    cameraStyle = styles[(styles.indexOf(cameraStyle) + 1) % styles.length];
    emit('cameraStyle', { style: cameraStyle });
    flash(`CAMERA: ${cameraStyle.toUpperCase()}`);
  }
  pressFor(fighters[0], fighters[1], keys, e.code);
  if (e.code === 'Enter' && !shellMode && !net) resetFight();
  if (e.code === (shellMode ? 'KeyO' : 'KeyP') && !net) {
    practice = PRACTICE[(PRACTICE.indexOf(practice) + 1) % PRACTICE.length];
    fighters[1].blocking = false; fighters[1].intent = 'stay';
    flash(practice ? `PRACTICE: ${practice.toUpperCase()}` : 'PRACTICE OFF');
  }
}
const onKeyUp = e => { keys.delete(e.code); if (guestRole() && NET_KEYS.has(e.code)) net.send('evt', { t: 'k', d: 0, c: e.code, n: ++netSeq }); };
const onBlur = () => { if (guestRole()) for (const c of keys) if (NET_KEYS.has(c)) net.send('evt', { t: 'k', d: 0, c, n: ++netSeq }); keys.clear(); };

// ---------- The fight contract ----------
// createFight({ scene, arena, fighters, camera?, rules? }) puts two fighters in the arena's cage and returns
//   update(dt)    advance the fight; call once per frame (dt in seconds)
//   getState()    { phase, round, rounds, timeLeft, breakLeft?, result, winner, knockdown,
//                   fighters: [{ name, label, health, stamina, maxStamina, exhausted, x, z, down }] }
//   rules         { rounds: 1|3|5, roundSeconds, breakSeconds } (see Rounds above); bad rules throw
//   onEvent(cb)   cb({ type: 'message', text, sub }) for on-screen messages; text '' clears; returns an unsubscribe
//   camera        the broadcast camera to render with during the fight (the page keeps its aspect up to date)
//   dispose()     remove the fighters and the keyboard listeners
// arena: { bounds: { inradius, floorY }, spawnPoints: { red, blue } } as createArena returns. Without one,
// the fight uses its old 6.47 m cage at floor height 0.
// fighters: two { name, body, skinTone, hair, hairColor, beard, outfit, height, weight, shorts, gloves, shape? } (see ROSTER;
// shape is the optional body sliders, looks only: src/characters/body-shape.js);
// index 0 is the player, 1 the CPU.
// shortcut: fight state lives at module level, so only one fight can exist at a time; fine for one cage.
// Everything a fighter-select screen can offer; each fighter config takes one value from each list.
export const ROSTER = { BODIES, SKIN_TONES, HAIRSTYLES, HAIR_COLORS, OUTFITS, COLORS, HEIGHTS, WEIGHTS };
export const DEFAULT_FIGHTERS = [
  { name: 'You', body: 'Male', skinTone: 'Tan', hair: 'Buzzed', hairColor: HAIR_COLORS.Black, beard: false, outfit: 'Fight shorts',
    height: '1.80', weight: 'Middleweight', shorts: COLORS.Red, gloves: COLORS.Black },
  { name: 'CPU', body: 'Male', skinTone: 'Brown', hair: 'Parted', hairColor: HAIR_COLORS.Brown, beard: true, outfit: 'Fight shorts',
    height: '1.80', weight: 'Middleweight', shorts: COLORS.Blue, gloves: COLORS.White },
];

// shell: true when the arena's page hosts the fight (it owns Enter and P; practice moves to O).
export function createFight({ scene: target, arena, fighters: picks = DEFAULT_FIGHTERS, camera: cam, shell = false, rules = null, net: transport = null } = {}) {
  if (scene) throw new Error('createFight: dispose the current fight first');
  const roundClock = createRoundClock(rules); // throws on bad rules, before anything is set up
  scene = target;
  clock = roundClock;
  camera = cam ?? new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 400);
  const bounds = arena?.bounds;
  FENCE = bounds ? bounds.inradius + 0.2 : 6.47; // arena bounds already sit 0.2 m inside the fence
  LIMIT = FENCE - 0.47;
  FLOOR = bounds?.floorY ?? 0;
  // The camera keeps its sight line over the fence and rides on the apron. Older arenas do not
  // report these, so the fallbacks match the current cage (1.83 m fence plus its top pad).
  FENCE_TOP = bounds?.fenceTop ?? FLOOR + 2.0;
  APRON = bounds?.apronEdge ?? FENCE + 1.2;
  SPAWNS = arena?.spawnPoints ?? null;
  camTarget.set(0, FLOOR + 1.1, 0);
  over = true; lastMessage = ''; started = false; shellMode = shell; inputOn = true;
  net = transport; netKeys = null; netState = null; netFx = null; netAcc = 0; netSeen = 0; snapsSent = 0; remoteKeys.clear();
  netBuffer = net?.role === 'guest' ? createSnapBuffer({ delay: INTERP_DELAY }) : null;
  const dropNet = net ? [net.onMessage(onNetMessage), net.onClose(() => { emit('netClosed'); flash('OPPONENT DISCONNECTED'); })].filter(Boolean) : [];
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', onBlur);
  let phase = 'loading', disposed = false;
  Promise.all(picks.map(buildFighter)).then(loaded => {
    if (disposed) { for (const f of loaded) { scene?.remove(f.root); } return; }
    fighters = loaded;
    if (net) {
      netKeys = loaded.map(f => Object.keys(f.bones));
      if (net.role === 'host') { loaded[1].remote = true; netFx = []; net.send('evt', { t: 'hello', keys: netKeys }); }
    }
    resetFight();
    phase = 'fight';
  }).catch(err => { phase = 'error'; console.error(err); say('Could not load fighters', err.message); });

  const fight = {
    camera,
    update(dt) {
      if (fighters.length !== 2) return;
      if (guestRole()) { // nothing is simulated here: draw what the host sent
        if (!started) { started = true; emit('start'); }
        if (netKeys) guestFrame(Math.min(dt, 0.05));
        return;
      }
      if (!started) { started = true; emit('start'); if (clock.timed) emit('roundStart', { round: 1 }); if (shellMode) startWalkIn(fighters[0]); }
      // Hit-stop: hold the frame for an instant on contact.
      if (hitStop > 0) { hitStop -= dt; return; }
      // A landed counter plays a beat in slow motion.
      const k = slowMo > 0 ? COUNTER.slowMo : 1;
      slowMo = Math.max(0, slowMo - dt);
      simulate(Math.min(dt, 0.05) * k);
      if (net?.role === 'host' && netKeys && net.open) {
        netAcc += dt;
        if (netAcc >= 1 / SNAP_HZ) { netAcc = 0; sendSnapshot(fight); }
      }
    },
    getState() {
      if (guestRole() && netState) return netState;
      if (fighters.length === 2) {
        phase = decided ? 'over' : fighters.some(f => f.ko) ? (simTime - overAt > KO_HOLD ? 'over' : 'ko')
          : resting() ? 'break' : fighters.some(f => f.down) ? 'knockdown' : 'fight';
      }
      const downed = fighters.find(f => f.down);
      const winner = fighters.find(f => f.won);
      return {
        walkIn: !!fighters[0]?.intro,
        phase, round: roundNow(), rounds: clock.rounds, timeLeft: held() ? 0 : clock.timeLeft, winner: winner ? fighters.indexOf(winner) : null,
        ...(phase === 'break' ? { breakLeft: held() ? 0 : clock.breakLeft } : {}),
        result: phase === 'over' || phase === 'ko' ? result : null,
        knockdown: downed ? { fighter: fighters.indexOf(downed), secondsLeft: Math.max(0, KNOCKDOWN.count - downed.down.t), progress: downed.down.progress } : null,
        fighters: fighters.map((f, i) => ({
          name: picks[i].name ?? (i ? 'CPU' : 'You'), label: picks[i].body ?? 'Fighter', height: f.height, mass: f.mass,
          health: f.hp, stamina: f.stamina, maxStamina: f.staminaCap, exhausted: f.exhausted,
          x: f.root.position.x, z: f.root.position.z, down: !!f.down || f.ko, // mat position (m) and on the canvas, for the referee
        })),
      };
    },
    onEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    reset: () => fighters.length === 2 && !guestRole() && resetFight(),
    restart: () => fighters.length === 2 && !guestRole() && resetFight(),
    setInputEnabled(on) { inputOn = !!on; if (!inputOn) { keys.clear(); clearQueued(); } },
    dispose() {
      disposed = true;
      for (const off of dropNet) off();
      net = null; netFx = null; netBuffer = null; netState = null; netKeys = null; remoteKeys.clear();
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
    fight, fighters: () => fighters, knockOut, startMove, startCounter, setPractice: m => { practice = m; }, lastOutcome: () => lastOutcome, startDodge, startParry, startCheck, attemptTakedown, takedownChance, keys, mash, groundMash,
    step: seconds => { for (let t = 0; t < seconds; t += 1 / 60) simulate(1 / 60); },
    netInfo: () => ({ role: net?.role ?? null, buffered: netBuffer?.size ?? 0, sent: snapsSent, keys: netKeys?.map(k => k.length) ?? null, remote: !!fighters[1]?.remote }),
    remoteKey,
  };
  return fight;
}
