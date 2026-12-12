import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { FootPlanter, lookAt, rotateWorld, rotateWorldDeferred, setWorldQuaternion, twoBoneIK } from '../characters/ik.js';
import { skinDepth } from '../characters/skin-contact.js';
import {
  HURTBOXES, STRIKERS, TRAILS, closestSegments, createDebug, hurtboxEnds, hurtboxRadius, strikerPosition, sweepStrike, trailPoints, updateDebug,
} from './hitboxes.js';
import { Ragdoll } from '../characters/ragdoll.js';
import { leatherNormalMap } from '../characters/leather.js';
import { curlFist, gloveGeometry, handFrame } from '../characters/glove.js';
import { loadClipPack } from '../characters/clip-pack.js';
import { buildShorts, hidePaintedShorts } from '../characters/fight-shorts.js';
import {
  BODIES, HAIRSTYLES, HAIR_COLORS, KIT_TO_MIXAMO, OUTFITS, SKIN_TONES, bindRetarget, loadBody, retarget,
} from '../characters/base-character.js';
import { boneGain, shapeBody } from '../characters/body-shape.js';
import * as audio from '../audio/audio.js';
import { createContactShadow } from '../effects/contact-shadow.js';
import { SNAP_HZ, INTERP_DELAY, NET_KEYS, applyFighter, createSnapBuffer, encodeFighter } from './net-sync.js';
import { keepInCage, keepInside, nearestNormal } from '../arena/cage-bounds.js';
import { createRoundClock } from '../shell/round-clock.js';
import { planRecovery, stepRecovery } from './round-recovery.js';
import { STAT_KINDS, decide, scoreFight } from './scoring.js';
import { CLINCH, FIGHT_GAP, KNEE_GAP, MIN_GAP, PUSH, clinchPress, pushApart, walkStop } from './spacing.js';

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
  tdAtt2: 'grapple/Double_Leg_Takedown_-_Attacker_2', tdVic2: 'grapple/Double_Leg_Takedown_-_Victim_2',
  getUp: 'getup/Getting_Up', standUp: 'getup/Stand_Up',
  // Extra clips (docs/animation-library.md): footwork, hit reactions, break and victory. Strike variants add theirs below (VARIANTS).
  circleLeft: 'footwork/Walk_Strafe_Left', circleRight: 'footwork/Walk_Strafe_Right', // circling footwork
  hitDizzy: 'hit/Dizzy_Idle', hitKidney: 'hit/Kidney_Hit', hitUppercut: 'hit/Receive_Uppercut_To_The_Face', // hit variety
  sweat: 'stance/Wiping_Sweat', win2: 'stance/Victory_2', fistPump: 'stance/Fist_Pump_2', // breaks and finish
};
// Footwork clips move the fighter by the distance their own steps travel (root motion), so feet never slide.
const LOCO = ['stepFwd', 'stepBack', 'stepLeft', 'stepRight', 'runFwd', 'runBack', 'runLeft', 'runRight'];
const RUN_OF = { stepFwd: 'runFwd', stepBack: 'runBack', stepLeft: 'runLeft', stepRight: 'runRight' };
LOCO.push('circleLeft', 'circleRight'); // circling footwork: same root-motion handling, picked at random per side-step burst (footwork.circle)
const LOOPING = new Set(['idle', 'block', 'win', ...LOCO]);
const ROOT_MOTION = new Set(['tdAtt', 'tdVic', 'tdAtt2', 'tdVic2']); // paired clips keep their travel so attacker and victim line up
// The takedown clip pairs. The clips carry no start separation (each starts at its own origin), so it is measured:
// gap is the hips' distance at the start of the clip as a fit a * (attacker's drive) + b over 12 body pairs
// (tools/strike-harness/takedown-probe.mjs align: the separation with the attacker's hands closest to the
// victim's thighs, within 5 cm of the best for any height or sex). standing: the attacker's clip ends standing
// (it plays out); otherwise it ends on the mat and is cut to a stand-up at the drive's end.
// double (the default) is the one that reaches the ground game: the attacker ends on top, so beginGround holds the pose.
// Its drive is long (2.4 m), so its gap is 0.19 m above the raw-clip fit (b -0.335): the shot then starts later in the clip,
// the pair travels less toward the centre (the attacker pinned at the fence ends 0.35 m in, not 0.70, after the stand-up)
// and the hands, which the IK closes on the thighs, still arrive.
const TD_PAIRS = {
  double2: { att: 'tdAtt2', vic: 'tdVic2', gap: [0.78, 0], standing: true },
  double: { att: 'tdAtt', vic: 'tdVic', gap: [0.707, -0.15], standing: false },
};
const TD_DEFAULT = 'double';

// Strikes: hit = seconds until it lands, dur = when control returns. The clip plays at STRIKE_SPEED
// and starts part-way in, so the measured moment of full extension of `limb` lands at `hit`.
const STRIKE_SPEED = 1.5;
const TARGET_DEPTH = 0.2;  // spacing estimate: target sits this far past the opponent's centre line
// The fighters' roots are kept apart by the soft barrier in spacing.js (pushApart). On top of that the head, neck,
// chest, belly and shoulder hurtboxes of one fighter are kept off the other's (separateBodies), so a strike clip
// leaning in can't sink a head into a chest. Gloves, arms and legs may still touch. BODY_SKIN: overlap allowed
// before they are pushed apart.
const BODY_BOXES = HURTBOXES.filter(b => b.zone === 'head' || b.zone === 'body');
const BODY_SKIN = 0.01;
// A strike can land from ACTIVE_BEFORE before its peak until ACTIVE_AFTER after; the striker sphere is
// swept along its real path each frame of that window against the opponent's hurtboxes.
const ACTIVE_BEFORE = 0.05, ACTIVE_AFTER = 0.07;
// A strike that is within this many seconds of its hit window opening (or past it) is not knocked out of the swing by a hit: it
// lands, and the reaction to the hit it took plays once it has. So two strikes in flight at the same time both land (a trade).
// Earlier in the wind-up a hit still stops it. (Measured from where a strike can first touch, not its nominal hit time: kicks land up
// to 0.1 s before it. tools/strike-harness/trade-probe.mjs.)
const TRADE_WINDOW = 0.1;
const tradeFrom = mv => mv.hit - (mv.activeBefore ?? ACTIVE_BEFORE) - TRADE_WINDOW;
const AIM_COMMIT = 0.15;   // seconds before impact the aim locks onto the target's position
// Guard: while blocking, IK brings both gloves in front of the face, toward the attacker.
const GUARD = { forward: 0.17, apart: 0.065, drop: 0.02 };
// stepIn: the most a strike steps in behind itself, in metres (startMove). A knee or an elbow reaches 0.2 to 0.4 m less than a
// punch does, so it brings the fighter forward by the distance it falls short of the target, as a real one is thrown with a step.
const STEP_IN = 0.3;
// A punch steps the same way, by the distance its fist would fall short of where it is aimed (wherever the target stands, however
// tall, and backing away at its own pace), up to STEP_PUNCH. A kick carries a smaller step, and only when the target is out of reach.
// (STEP_PUNCH stays under STEP_IN: a step of STEP_IN or more is clinch work and lowers the spacing barrier, see closeWork.)
const STEP_PUNCH = 0.28, STEP_KICK = 0.25;
// A knee steps further, into the clinch (spacing.js KNEE_GAP): from the fighting distance a 0.3 m step left the rear knee the player
// sees 4.7 cm short of the belly, a 0.4 m one lands it (tools/clip-harness, strike:knee).
const STEP_KNEE = 0.4;
const STEP_DEAD = 0.1;  // metres past a kick's reach before it steps at all
const LUNGE_MARGIN = 0.03; // a lunging fist or elbow is taken this far past where the arm is estimated to give out (the estimate is the clip's pose; the real arm sits a little back)
const LEAD_SAFETY = 1.25;  // a lunge leads a backing-off target by a quarter more than its average pace: a stride is not even
const VEL_AVG = 0.25;      // seconds the opponent's pace is averaged over (backingAway)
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
  uppercut:   { anim: 'uppercut',  limb: 'LeftHand',     hit: 0.28, dur: 0.65, dmg: 13, target: 'head', heavy: true, stepIn: STEP_IN },
  overhand:   { anim: 'overhand',  limb: 'RightHand',    hit: 0.34, dur: 0.75, dmg: 14, target: 'head', heavy: true },
  // elbows and knees: short range, hard
  leadElbow:  { anim: 'leadElbow', limb: 'LeftForeArm',  hit: 0.2,  dur: 0.5,  dmg: 10, target: 'head', heavy: true, stepIn: STEP_IN },
  rearElbow:  { anim: 'rearElbow', limb: 'RightForeArm', hit: 0.25, dur: 0.55, dmg: 12, target: 'head', heavy: true, stepIn: STEP_IN },
  knee:       { anim: 'knee',      limb: 'RightLeg',     hit: 0.3,  dur: 0.65, dmg: 13, target: 'body', stepIn: STEP_KNEE },
  leadKnee:   { anim: 'leadKnee',  limb: 'LeftLeg',      hit: 0.28, dur: 0.6,  dmg: 11, target: 'body', stepIn: STEP_KNEE },
  // kicks
  bodyKick:   { anim: 'bodyKick',  limb: 'LeftFoot',     hit: 0.38, dur: 0.8,  dmg: 12, target: 'body' },
  headKick:   { anim: 'headKick',  limb: 'RightFoot',    hit: 0.42, dur: 0.85, dmg: 16, target: 'head', heavy: true },
  thighKick:  { anim: 'lowKick',   limb: 'RightFoot',    hit: 0.34, dur: 0.7,  dmg: 8,  target: 'leg', aim: 'thigh' },
  calfKick:   { anim: 'lowKick',   limb: 'RightFoot',    hit: 0.32, dur: 0.65, dmg: 7,  target: 'leg', aim: 'calf' },
  frontKick:  { anim: 'frontKick', limb: 'RightFoot',    hit: 0.3,  dur: 0.65, dmg: 8,  target: 'body', push: 0.5 },
  spinKick:   { anim: 'spinKick',  limb: 'RightFoot',    hit: 0.42, dur: 0.85, dmg: 17, target: 'body', heavy: true, travels: true }, // travels: the standing foot steps through the spin (applyPosture)
};
// A fighter can keep the guard up through the flinch of a blocked shot (HITS.guard), so a combination can't walk
// through it on the second punch; any other move drops the guard.
const guarding = f => !f.move || f.move === HITS.guard;
const isLegStrike = mv => !!mv?.limb && /Foot|Leg$/.test(mv.limb);
for (const mv of Object.values(MOVES)) if (mv.limb && mv.stepIn === undefined) mv.stepIn = isLegStrike(mv) ? STEP_KICK : STEP_PUNCH;
// A hook swings in an arc and can brush a backing-away target up to 0.1 s before its peak, so its hit window opens earlier.
for (const name of ['hook', 'rearHook', 'bodyHook', 'overhand']) MOVES[name].activeBefore = 0.1;
// The same for a high or swinging kick: with the step it brings the foot to a head or body about 0.1 s early.
for (const name of ['headKick', 'bodyKick', 'spinKick', 'frontKick']) MOVES[name].activeBefore = 0.12;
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
// Graze: the glove only skims the target. Happens when the punch lands at the edge of the glove (distance) or
// off the line it was thrown on (angle).
const KICK_SOAK = 0.4;      // share of a head kick's damage that gets through a high guard
const GRAZE_EDGE = 0.5;     // share of the glove radius left touching: past this, only the edge connects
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
// TD_RANGE: how far apart (root to root) a takedown can start; the shot closes the rest. The CPU still shoots only
// from CPU_TD_RANGE, as before.
const TD_SPEED = 1.5, TD_RANGE = 1.35, CPU_TD_RANGE = 1.15, TD_DAMAGE = 11;
// A takedown costs COST.takedown (about a third of the bar; more than that must be left, so the shot never empties it) and cannot be
// tried again for COOLDOWN.takedown. A stuffed shot costs the attacker TD_STUFFED more on top, taken when the defender shoves him off.
const TD_STUFFED = 15;
const TD_SLAM_COST = 16; // the old takedown cost; slam damage still reads stamina after this much, so the cost rise does not change it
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
  takedown: 8, bodyKick: 1.4, headKick: 1.8, thighKick: 1, calfKick: 1, frontKick: 1.2, spinKick: 2.5,
  knee: 1.3, leadKnee: 1.3, leadElbow: 0.8, rearElbow: 0.8, overhand: 1, parry: 0.6, check: 0.8,
};
const ready = (f, name) => !(simTime < (f.cooldowns?.[name] ?? 0));
const useCooldown = (f, name) => { if (COOLDOWN[name]) (f.cooldowns ??= {})[name] = simTime + COOLDOWN[name]; };
const COST = {
  jab: 4, bodyJab: 4, cross: 7, bodyCross: 7, hook: 9, rearHook: 9, bodyHook: 8, uppercut: 9, overhand: 10,
  leadElbow: 7, rearElbow: 8, knee: 10, leadKnee: 9,
  bodyKick: 12, headKick: 13, thighKick: 9, calfKick: 8, frontKick: 9, spinKick: 16,
  takedown: 30, dodge: 6, check: 4, parry: 3,
};
// Strike variants: a strike key sometimes throws another clip of the same kind instead, chosen at random among the clips that fit
// the distance at that moment. The pressed move still pays the cost and cooldown and decides the key; the variant only replaces
// what is played, with timings measured from its own clip (reach, peak and height come from probes: docs/animation-library.md).
// from: the nearest root-to-root distance (m) it is thrown at (a kick needs room, a head kick more); it is also left out when the
// target is further than its own measured reach. The pressed move itself is always in the pool, so there is always an answer.
const KICK_ROOM = 0.7, HEAD_KICK_ROOM = 0.85;
const VARIANTS = {
  jab: [
    { key: 'jabB', clip: 'punch/Lead_Jab_3' }, { key: 'jabC', clip: 'punch/Lead_Jab_4' },
    { key: 'jabLow', clip: 'punch/Lead_Jab_5', over: { target: 'body' } }, { key: 'jabLow2', clip: 'punch/Lead_Jab_6', over: { target: 'body' } },
  ],
  cross: [{ key: 'crossB', clip: 'punch/Punching_2' }],
  hook: [{ key: 'hookB', clip: 'punch/Hook_2' }, { key: 'hookC', clip: 'punch/Hook_6' }],
  uppercut: [{ key: 'uppercutB', clip: 'punch/Surprise_Uppercut', over: { limb: 'LeftHand', hit: 0.23, dur: 0.6 } }],
  bodyKick: [
    { key: 'kickB', clip: 'kick/Mma_Kick_6', from: KICK_ROOM, over: { limb: 'RightFoot' } },
    { key: 'kickC', clip: 'kick/Standing_Melee_Kick', from: KICK_ROOM, over: { limb: 'RightFoot' } },
    { key: 'kickD', clip: 'kick/Kicking_6', from: KICK_ROOM, over: { limb: 'RightFoot' } },
    { key: 'sideKick', clip: 'kick/Side_Kick', from: KICK_ROOM, over: { limb: 'RightFoot', push: 0.6 } },
    { key: 'kickHighB', clip: 'kick/Mma_Kick_4', from: HEAD_KICK_ROOM, over: { limb: 'RightFoot', target: 'head', heavy: true } },
    { key: 'kickHighC', clip: 'kick/Kicking_7', from: HEAD_KICK_ROOM, over: { limb: 'RightFoot', target: 'head', heavy: true } },
  ],
  headKick: [
    { key: 'headKickB', clip: 'kick/Mma_Kick_4', from: HEAD_KICK_ROOM, over: { limb: 'RightFoot' } },
    { key: 'headKickC', clip: 'kick/Kicking_7', from: HEAD_KICK_ROOM, over: { limb: 'RightFoot' } },
  ],
};
const VARIANT_OF = {}; // pressed move -> its variants, for pickVariant
for (const [base, list] of Object.entries(VARIANTS)) {
  VARIANT_OF[base] = list.map(v => v.key);
  for (const v of list) {
    CLIPS[v.key] = v.clip;
    MOVES[v.key] = { ...MOVES[base], ...v.over, anim: v.key, base, from: v.from ?? 0 };
    COST[v.key] = COST[base];
    if (COOLDOWN[base]) COOLDOWN[v.key] = COOLDOWN[base];
  }
}
// Punches (variants included) are thrown PUNCH_SPEED times as fast as the timings above: they land and recover that much sooner,
// and setMove plays the clip that much faster to match. Elbows, knees and kicks keep theirs.
const PUNCH_SPEED = 1.15;
for (const mv of Object.values(MOVES)) if (/Hand$/.test(mv.limb ?? '')) { mv.hit /= PUNCH_SPEED; mv.dur /= PUNCH_SPEED; mv.clipSpeed = STRIKE_SPEED * PUNCH_SPEED; }
// Every clip file the fight plays, for tools/pack-clips.mjs (the pack loadClips reads them from).
export const FIGHT_CLIPS = [...new Set(Object.values(CLIPS))];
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
// press and pull set how hard the contest is: a person mashing 5 times a second wins about 97 percent of holds as the top
// fighter and 86 percent as the bottom one, 4 a second about 80 and 46, 3 a second 32 and 6, and not mashing never wins
// (modelled with these numbers and the CPU's rates below). cpu: the CPU's mash rate per second, [base, spread].
const GROUND = { start: 0.6, rest: 0.6, pull: 0.15, press: 0.1, settle: 0.5, max: 9, burst: 5, afterBurst: 0.5, drain: [2.5, 3], cpuTop: [2.5, 1.5], cpuBottom: [2.2, 1.8] };
// How much the held pose moves (radians): breathe at rest, heave at `rate` rad/s scaled by the work each side is doing.
const GROUND_WORK = { top: 0.35, bottom: 0.7, breathe: 0.07, heave: 0.16, rate: 8 };
// A ground-and-pound burst is punches thrown by IK on top of the held pose (there is no ground-punch clip):
// the fist cocks over the shoulder and drives into the head, hands alternating, each landing at `land`.
const GNP = { punches: 3, every: 0.28, land: 0.55, cock: 0.5, cockOut: 0.3, end: 0.14, ease: 0.2, lead: 0.8, pull: 1.55, out: 0.45, bend: 0.1, settle: 14 };
const KNOCK_DECAY = 9; // 1/s: knockback velocity falls off this fast (travel = speed / decay)
const KO_HOLD = 3; // seconds the knockout plays before the phase turns 'over'
// A standing knockout is a hybrid: a knockout clip plays for `handoff` seconds (the knees give out, the hips
// drop, the head snaps away from the shot), then the body goes to the ragdoll, which carries on from the clip's
// pose and motion and goes from stiff to limp as it falls. Head shots fall back (the `knockdown` clip), turned
// with the blow so the fall follows the shot; body shots fold forward (`koFront`).
// speed: clip playback; push: metres the shot carries the body; snap: radians the head and neck are rocked.
// fling: m/s the shot gives the whole body at the moment of impact; it drags on (the body keeps going the way it was
// hit) and fades at `carry` per second, and whatever is left when the ragdoll takes over goes on with it, because the
// ragdoll starts from the bones' own speed (averaged over the last `smooth` seconds: 3 frames at 30 fps), clip travel included.
// tumble: share of the body's spin (bone speed relative to its centre) the ragdoll starts with, so a folded body slumps
// instead of cartwheeling. shove: m/s at most that the standing winner gives way to the falling body (yieldToBody).
// twist: share of the angle between straight back and the shot's line the body
// turns through (in the first `twistTime` s). spin: share of the clip's own turn while falling that is kept.
const KO_FALL = { handoff: 0.5, speed: 1.25, push: 0.3, snap: 0.75, fling: 1.3, carry: 2.5, smooth: 0.1, tumble: 0.6, shove: 2.5, twist: 0.7, twistTime: 0.3, spin: 0.5 };
// Every landed strike rocks the target on top of its hit clip: the head and neck snap along the shot, body shots
// fold the torso, leg kicks buckle the leg. A quick out and a ~0.25 s spring back with a little overshoot.
// head, body: radians at full size (a clean heavy shot); leg: metres the hips drop (the pelvis tips 2.5 rad per
// metre). Clean light head shots, grazes and guarded shots scale it down.
const ROCK = { head: 0.42, body: 0.3, leg: 0.05, light: 0.55, graze: 0.25, guard: 0.12, period: 0.3, decay: 11 };
// Hit-stop: the whole fight freezes for an instant on contact (seconds), longest on clean heavy shots.
const HIT_STOP = { heavy: 0.065, clean: 0.045, light: 0.025, guard: 0.03, ko: 0.09 };
const SWING_LEAD = 0.12; // seconds before a strike lands that its whoosh plays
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
const loadClips = () => clipsPromise ??= loadClipPack(`${ASSETS}animations/fight-clips.bin`).then(pack => Promise.all(Object.entries(CLIPS).map(async ([key, path]) => {
  if (pack.has(path)) return [key, pack.get(path)()];
  const fbx = await loader.loadAsync(`${ASSETS}animations/${path}.fbx`);
  if (!fbx.animations[0]) throw new Error(`${path}: no animation in file`);
  return [key, fbx.animations[0]];
}))).then(Object.fromEntries);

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
// 4 oz MMA gloves, grown from each fighter's own hand (characters/glove.js): a knuckle pad, thin finger loops
// and palm strip, open fingers and thumb, and a wrist wrap with a strap in a contrasting colour. One skinned
// mesh for both hands, on the body's own skeleton, so the gloves are the size of the hands and move with them.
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
// Fists: every frame the fingers and thumb go to the fixed fist glove.js makes the gloves for (curlFist),
// whatever the clip holds.
function makeFists(f) {
  if (f.ragdoll) return;
  f.hands ??= { Left: handOf(f.bones, 'Left'), Right: handOf(f.bones, 'Right') };
  curlFist(f.hands.Left); curlFist(f.hands.Right);
}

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
  // Fight shorts (no outfit picked): cloth on the body's own skeleton, in the fighter's colour. The kit's painted
  // shorts under them go back to skin, or they would show through the side slits.
  let shorts = null;
  if (!OUTFITS[cfg.outfit]) {
    hidePaintedShorts(look.mesh.material, look.mesh, cfg.shorts ?? '#1a1a1a');
    shorts = buildShorts({ bones: look.bones, body: look.mesh, color: cfg.shorts ?? '#1a1a1a' });
    look.obj.add(shorts.group);
    shorts.hold(true); // the build below samples clips for bone positions only: the cloth solves once, when first drawn
  }

  // Bind pose faces +Z: remember which local axis is "forward" for the look-at bones.
  const forwardLocal = {};
  for (const k of ['Neck', 'Head']) forwardLocal[k] = V(0, 0, 1).applyQuaternion(bones[k].getWorldQuaternion(new THREE.Quaternion()).invert());

  root.updateMatrixWorld(true);
  const { mesh: gloveMesh, fists: gloves } = buildGloves(look, bones, cfg.gloves);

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
    root, obj, bones, mixer, actions, cfg, current: null, forwardLocal, lookWeight: 0, gloves, gloveMesh, retargeter, shorts,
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
  shorts?.hold(false);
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
    // The arm that throws it at that peak: where its root joint is, and how far the striking point (the knuckles, not the
    // wrist) can get from there at full stretch. The lunge in startMove works from these.
    const chain = HAND_CHAINS[mv.limb] ?? ELBOW_CHAINS[mv.limb];
    if (chain) {
      const a = actions[mv.anim];
      mixer.stopAllAction(); a.reset().play(); a.time = best.t; mixer.update(0); root.updateMatrixWorld(true);
      const pts = chain.map(n => bones[n].getWorldPosition(V()));
      if (HAND_CHAINS[mv.limb]) pts.push(strikerPosition(f, mv.limb, V()));
      best.pivot = pts[0];
      best.arm = pts.slice(1).reduce((len, pt, i) => len + pt.distanceTo(pts[i]), 0);
    }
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
  f.tds = {}; f.tdz = {};
  for (const [pairKey, pair] of Object.entries(TD_PAIRS)) {
    const att = hipsTrack(pair.att), vic = hipsTrack(pair.vic);
    const n = att.times.length;
    // The drive ends where the attacker's travel stops: its final position if it holds it to the end of the clip,
    // else its furthest reach (a clip that ends with the attacker standing back up).
    let peakZ = 0;
    for (let i = 0; i < n; i++) peakZ = Math.max(peakZ, att.values[i * 3 + 2]);
    const endZ = att.values[(n - 1) * 3 + 2], holdZ = endZ >= 0.95 * peakZ ? endZ : peakZ;
    let settle = n - 1;
    for (let i = 0; i < n; i++) if (att.values[i * 3 + 2] >= holdZ * 0.97) { settle = i; break; }
    const vy0 = vic.values[1];
    let impact = vic.times[vic.times.length - 1];
    for (let i = 0; i < vic.times.length; i++) if (vic.values[i * 3 + 1] < vy0 * 0.45) { impact = vic.times[i]; break; }
    f.tdz[pairKey] = { att: { times: att.times, z: Array.from(att.times, (_, i) => att.values[i * 3 + 2] * toWorld) }, vic: { times: vic.times, z: Array.from(vic.times, (_, i) => vic.values[i * 3 + 2] * toWorld) } };
    f.tds[pairKey] = {
      settle: att.times[settle],
      impact,
      forward: att.values[settle * 3 + 2] * toWorld,                     // how far the attacker drives in
      back: -vic.values[Math.min(settle, vic.times.length - 1) * 3 + 2] * toWorld, // how far the victim is driven back
    };
  }
  f.td = f.tds[TD_DEFAULT];
}

function play(f, name, restart = false, timeScale = 1, fade = 0.12) {
  const next = f.actions[name];
  next.timeScale = timeScale;
  if (f.current === name && !restart) return;
  startInertia(f, name);
  const prev = f.actions[f.current];
  if (prev && prev !== next && fade === 0) prev.stop();
  next.reset().setEffectiveWeight(1).play();
  if (prev && prev !== next && fade > 0) next.crossFadeFrom(prev, fade, false);
  f.current = name;
}

// ---------- Game state ----------
const keys = new Set();
let practice = null, lastOutcome = null, inputOn = true, slowMo = 0, hitStop = 0;
// Animation variety, all on top of the same controls (set to 0 / false to get the old fight back): circle is the chance that a
// burst of A/D steps uses the strafe clips; on plays the extra hit, break and victory clips; strikes lets a strike key throw a
// range-fitting variant of itself (VARIANTS).
const footwork = { circle: 0.5 }, variety = { on: true, strikes: true, victory: false }; // victory: the winner's other clips; off, because the win pose and the referee's raised hand are fitted to Victory (tools/tests/win-pose)
// Combat feel, on top of the same controls (false gives the old fight back). cancel: the player cuts a connected punch's recovery
// short (CANCEL); flinch: a jab or a graze rocks a fighter who is not in the middle of anything without stopping him in a hit clip
// (FLINCH_DMG); stride: a punch thrown with a direction held keeps the fighter moving (STRIDE). cancel and stride are the players'
// only, never the CPU's. guard: the hand not punching stays up at the guard (applyLimbs); shadow: a contact shadow under each
// fighter (src/effects/contact-shadow.js).
const feel = { cancel: true, flinch: true, stride: true, guard: true, shadow: true };
const CANCEL = { after: 0.08 }; // seconds after the hit time before the rest of the recovery can be cut
const FLINCH_DMG = 5; // strikes of at most this damage (the jabs) are a flinch
const STRIDE = { speed: 0.5, ease: 10 }; // m/s while punching (walking is 0.6-1.1), and 1/s it eases in and out at
let fighters = [], over = false, overAt = 0, started = false, shellMode = false, shake = 0, showHitboxes = false, simTime = 0;
let clinchUntil = 0, pressIn = 0; // clinch: bodies may close to MIN_GAP until then (spacing.js); pressIn: seconds the player has pushed against the barrier
const _rootWas = [V(), V()]; // the roots before the spacing pushes of the frame
let floorNow = MIN_GAP; // the barrier's hard floor: KNEE_GAP while a knee is thrown, back up to MIN_GAP at the barrier's firm pace after it
// The page shows messages; the fight only reports them. text '' clears the current message.
const listeners = new Set();
let lastMessage = '';
// Typed events for the page (fight-contract.js); the dev page only reads 'message'.
// Online play (host-authoritative, see net-sync.js). net is the transport while a fight is online: the host runs the fight and
// the guest only draws it. netFx collects what the host did this tick (sounds, sparks, messages, events) so the guest plays it
// too. remoteKeys are the guest's held keys, driving fighters[1] on the host.
let net = null, netFx = null, netKeys = null, netBuffer = null, netState = null, netSeq = 0;
const remoteKeys = new Set();
const guestRole = () => net?.role === 'guest';
const NO_ECHO = new Set(['unlock', 'toggleMute']);
const sfx = {};
for (const [name, fn] of Object.entries(audio)) sfx[name] = typeof fn === 'function' && !NO_ECHO.has(name) ? (...a) => { netFx?.push(['s', name, a]); return fn(...a); } : fn;
const emit = (type, fields = {}) => { netFx?.push(['e', type, fields]); for (const cb of listeners) cb({ type, ...fields }); };
// callout: a short result word for the strike just thrown or refused (MISS, GRAZE, COOLDOWN ...), which the page's HUD shows
// as a small line; every other message is the dev page's own text (the page has events for those).
const say = (text, sub = '', callout = false) => { if (text + sub === lastMessage) return; lastMessage = text + sub; netFx?.push(['m', text, sub, callout]); for (const cb of listeners) cb(callout ? { type: 'message', text, sub, callout } : { type: 'message', text, sub }); };
const sparks = [];
// Hit-registration trace for tools/strike-harness.mjs: the fight reports each press and what became of it to one
// callback, set through window.cageRivals.setTrace. It is null in the game, so it costs nothing there.
let tracer = null, pressSeq = 0;
const trace = (type, fields) => { if (tracer) tracer({ type, t: simTime, ...fields }); };
const slot = f => fighters.indexOf(f);

// ---------- Rounds ----------
// rules { rounds, roundSeconds, breakSeconds } from createFight drive the round clock (src/shell/round-clock.js);
// without them it is one endless round with timeLeft null, as before. The clock runs in game time (slow-mo
// included) from the first update, held while the walk-in plays, through knockdown counts, and stops on a finish.
// The bell beats the count: a fighter down at 0:00 is saved and gets up. In the break fight keys and the CPU are
// off, both back off toward their corners, and each gets 10 health back (to 100, never under 50), a full stamina tank (a cap
// lost to exhaustion stays lost) and half the leg damage healed. The next round snaps them to their spawn spots.
// After the last round the judges (scoring.js) score the rounds' stats and the fight is over on the cards.
// The next round's bell waits a frame after the last one ended (so a 0 s break still shows 'break' and roundEnd
// listeners see the round that ended), and waits for anyone still getting up (up to BREAK.hold s); the clock
// is held meanwhile, so the round still gets its full time.
// The health floor and stamina refill live in round-recovery.js (shared with the stand-in).
const BREAK = { legs: 0.5, hold: 3 };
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
function flash(text, callout = false) {
  if (over) return;
  say(text, '', callout); clearTimeout(flashTimer);
  flashTimer = setTimeout(() => !over && say(''), 800);
}

// Whatever a fighter is in the middle of: cleared for a new fight and for every new round.
const midAction = () => ({ poseBlend: null, counter: null, counterStrike: false, countered: null, knock: V(), restWeight: 1, move: null, t: 0, hitDone: false, blocking: false, think: 1, pair: null, vel: V(), velAvg: V(), squareWeight: 1, hipSquare: 1, locomotion: null,
  sprinting: false, down: null, ground: null, dodge: null, lastHit: null, blockUntil: 0, defense: null, readMove: null, comboFrom: null, check: null, parryUntil: 0, guard: 'high', rock: null, drift: null, offGuard: null, lastRelaxed: 0 });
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
    Object.assign(f, midAction(), { intro: null, hp: 100, ko: false, won: false, stamina: 100, staminaCap: 100, exhausted: false, ragdoll: null, koFall: null, cooldowns: {}, legDamage: 0, fenceSide: 0, recover: null });
    toSpawn(f, i);
  });
  over = false; lastOutcome = null; slowMo = 0; hitStop = 0; clearQueued(); clinchUntil = 0; pressIn = 0; floorNow = MIN_GAP; flash('FIGHT!');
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
      f.recover = planRecovery(f.hp, f.stamina, f.staminaCap, clock.breakSeconds);
      f.exhausted = false;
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
  fighters.forEach((f, i) => {
    if (f.recover) { f.hp = f.recover.health; f.stamina = f.recover.stamina; f.recover = null; }
    Object.assign(f, midAction(), { whiff: 0, intent: 'stay' }); toSpawn(f, i);
  });
  snapCamera(); flash('FIGHT!'); sfx.bell(1);
  emit('roundStart', { round });
}
// During the break health and stamina climb toward the recovery targets set at the bell.
function climbRecovery(dt) {
  for (const f of fighters) {
    const r = f.recover;
    if (!r) continue;
    ({ health: f.hp, stamina: f.stamina } = stepRecovery(r, f.hp, f.stamina, dt));
  }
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
  if (tracer && f.move?.limb && !f.hitDone && f.move !== move) trace('replaced', { fighter: slot(f), moveId: f.moveId, by: move.anim, at: f.t });
  f.pendingHit = null;
  f.move = move; f.moveId = (f.moveId ?? 0) + 1; f.t = 0; f.whiff = 0; f.counterStrike = false; f.hitDone = false; f.swung = false; f.contact = null; f.lunging = false; f.strikePrev = null; f.strikeT = null; f.trailPrev = null; f.aimPoint = null;
  const action = f.actions[move.anim], peak = f.peaks[move.anim];
  if (peak && move.limb) {
    const speed = move.clipSpeed ?? STRIKE_SPEED;
    play(f, move.anim, true, speed, fade);
    action.time = Math.max(0, peak.t - move.hit * speed);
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
    // Both fighters' postures (a lifted check included) are settled before any limb reaches (applyPosture), so the
    // kick aims at the shin where it really is.
    return mv.aim === 'thigh'
      ? B.LeftUpLeg.getWorldPosition(V()).lerp(B.LeftLeg.getWorldPosition(V()), 0.6)
      : B.LeftLeg.getWorldPosition(V()).lerp(B.LeftFoot.getWorldPosition(V()), 0.45);
  }
  return B.Spine1.getWorldPosition(V());
}
// How fast the opponent has been moving straight away from f lately (m/s, 0 when it is not backing off). Steps speed it up and
// slow it down within a stride, so the average over the last quarter second is what a strike leads it by.
function backingAway(f, opp) {
  const line = V().subVectors(opp.root.position, f.root.position).setY(0).normalize();
  return Math.max(0, opp.velAvg.dot(line));
}
// Recovery cancel (feel.cancel): once a player's punch or elbow has connected (landed, grazed or met the guard; a whiff keeps its
// full recovery, WHIFF_RECOVERY) and CANCEL.after has passed, the next strike, a slip, a check, a takedown or the guard can start.
const armStrike = mv => !!(HAND_CHAINS[mv?.limb] || ELBOW_CHAINS[mv?.limb]);
const cancellable = f => feel.cancel && !isCpu(f) && armStrike(f.move) && f.hitDone && !f.whiff && !f.pendingHit && f.t >= f.move.hit + CANCEL.after;
const busy = f => f.ko || (f.move && !cancellable(f)) || f.dodge || f.check || over;
// Variety: the break and the finish play other clips under the keys the fight already uses. While the fighters rest in
// their corners 'idle' is wiping sweat, and the winner's 'win' is a random victory or fist pump. The clip under the key is
// swapped and faded by hand (play() sees an unchanged key and leaves it alone), then swapped back when the state ends.
const WIN_VARIANTS = ['win2', 'fistPump'];
function restVariety(f) {
  const want = f.ko || f.move || !variety.on ? null : over && f.won ? (variety.victory ? 'win' : null) : resting() && !f.locomotion && !over ? 'idle' : null;
  const have = f.restAlias?.key ?? null;
  if (want === have) return;
  const fade = 0.4, swap = (key, action) => {
    const prev = f.actions[key]; f.actions[key] = action;
    if (f.current === key) { action.reset().setEffectiveWeight(1).play(); action.crossFadeFrom(prev, fade, false); }
  };
  if (have) { const { key, orig } = f.restAlias; f.restAlias.alt.setLoop(THREE.LoopOnce); swap(key, orig); f.restAlias = null; if (key === 'win') f.winVariant = null; }
  if (want) {
    const altKey = want === 'win' ? (f.winVariant ??= WIN_VARIANTS[Math.floor(Math.random() * WIN_VARIANTS.length)]) : 'sweat', alt = f.actions[altKey];
    alt.setLoop(THREE.LoopRepeat, Infinity); alt.clampWhenFinished = false;
    f.restAlias = { key: want, orig: f.actions[want], alt };
    swap(want, alt);
  }
}
const massFactor = (att, def) => (att.mass / def.mass) ** 0.35;
// The move a strike key plays: the pressed move or, at random, one of its variants (VARIANTS) that fits the distance now.
function pickVariant(f, name) {
  if (!variety.strikes || !VARIANT_OF[name]) return null;
  const dist = f.root.position.distanceTo(opponentOf(f).root.position);
  const pool = [name, ...VARIANT_OF[name].filter(k => dist >= MOVES[k].from && dist <= reachOf(f, MOVES[k]) + 0.1)];
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return pick === name ? null : MOVES[pick];
}
function startMove(f, name) {
  if (busy(f) || opponentOf(f).down || !ready(f, name) || !spend(f, COST[name])) return false;
  useCooldown(f, name);
  setMove(f, MOVES[name]);
  const alt = pickVariant(f, name);
  if (alt) { f.move = null; setMove(f, alt); } // f.move = null: swapping the clip is not a 'replaced' strike in the trace
  const mv = MOVES[name];
  if (mv.stepIn) { // short of the target: step in behind the strike (a lunge that dies away, like the counter's)
    const opp = opponentOf(f), toward = V().subVectors(opp.root.position, f.root.position).setY(0), dist = toward.length();
    toward.normalize();
    if (HAND_CHAINS[mv.limb] || ELBOW_CHAINS[mv.limb]) {
      // A fist or an elbow goes to the point it is aimed at (applyLimbs) as far as the arm lets it. The step is how far that
      // point, as it will be when the strike lands, lies past the arm's reach at the peak of the clip (the shoulder, and how
      // far the arm stretches from it at that height and side), whatever the target's size. It is delivered by the hit (the
      // lunge dies away at KNOCK_DECAY) and capped. A target backing away keeps going meanwhile: it is led by its average pace.
      const { pivot, arm } = f.peaks[mv.anim];
      const at = strikePoint(mv, opp).addScaledVector(V().subVectors(f.root.position, opp.root.position).setY(0).normalize(), AIM.punch)
        .sub(f.root.position).applyAxisAngle(UP, -f.root.rotation.y); // in the fighter's own frame, +z ahead
      const ahead = pivot.z + Math.sqrt(Math.max(0, arm * arm - (at.x - pivot.x) ** 2 - (at.y - pivot.y) ** 2));
      const reach = at.z + backingAway(f, opp) * mv.hit * LEAD_SAFETY - ahead + LUNGE_MARGIN;
      f.lunging = reach > 0; // the spacing barrier gives way for the strike (closeWork): a short fighter's jab at a tall one has to close in past it
      if (reach > 0) (f.knock ??= V()).addScaledVector(toward, (Math.min(reach, mv.stepIn) / (1 - Math.exp(-KNOCK_DECAY * mv.hit))) * KNOCK_DECAY);
      return true;
    }
    // A target backing away keeps going while a kick is on its way: lead it by how far it will get by the hit.
    const lead = mv.stepIn < STEP_IN ? Math.max(0, opp.vel.dot(toward)) * mv.hit : 0;
    const short = dist + lead - (reachOf(f, mv) - 0.08);
    // The small step of a kick has a dead zone: a target already in reach is not stepped into (that overshoots
    // and grazes); one clearly out of reach is.
    const need = mv.stepIn < STEP_IN ? short - STEP_DEAD : short;
    if (need > 0) (f.knock ??= V()).addScaledVector(V().subVectors(opp.root.position, f.root.position).setY(0).normalize(), Math.min(need + 0.04, mv.stepIn) * KNOCK_DECAY);
  }
  return true;
}
// A strike knocked out of its wind-up by a hit never landed: its stamina and cooldown come back.
// (Counter shots paid for the dodge, not the strike, so they get nothing back.)
function refundStrike(f) {
  const name = f.move && !f.hitDone && !f.counterStrike && (f.move.base ?? Object.keys(MOVES).find(k => MOVES[k] === f.move));
  if (!name) return;
  f.stamina = Math.min(f.staminaCap, f.stamina + COST[name]);
  if (f.cooldowns) delete f.cooldowns[name];
}
// dir: left / right (slip), back (pull back), down (duck).
function startDodge(f, dir) {
  if (busy(f) || f.down) return;
  if (!spend(f, COST.dodge)) return denied(f, 'dodge');
  f.move = null; // a strike still here is a recovery being cancelled (busy let it through)
  f.dodge = { dir, t: 0 };
  sfx.whiff();
}
// Kick check: lift the lead shin so a low kick lands on bone instead of the thigh.
function startCheck(f) {
  if (busy(f) || f.down) return;
  if (!ready(f, 'check') || !spend(f, COST.check)) return denied(f, 'check');
  useCooldown(f, 'check');
  f.move = null; // as in startDodge
  f.check = { t: 0 };
}
// Parry: a quick tap of Space that deflects a punch arriving in the next fraction of a second.
function startParry(f) {
  if (f.ko || f.down || !ready(f, 'parry') || !spend(f, COST.parry)) return;
  useCooldown(f, 'parry');
  f.parryUntil = simTime + PARRY_WINDOW;
}

// ---------- Counters ----------
// The defender reads the incoming strike while it winds up (hold X and press a punch key during the
// opponent's wind-up; the CPU does it on its own sometimes). The game knows the strike and when it will land, so it
// times a matching defence to be at its deepest at that exact moment, and then fires the return shot
// from the slipped position while the attacker is still extended. The attacker's strike misses.
// step (m): a body shot is stepped away from, not only slipped (below).
const COUNTER = { dmg: 1.6, cpuChance: 0.16, latest: 0.06, after: 0.03, slowMo: 0.35, slowFor: 0.32, step: 0.3, keys: ['KeyQ', 'KeyE', 'KeyR'], modifier: 'KeyX' };
function counterFor(mv) {
  mv = MOVES[mv?.base] ?? mv; // a variant is read and countered as the strike it stands in for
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
  f.counter = { ...plan, opp, mv, moveId: opp.moveId, dodgeAt: simTime + Math.max(0, left - deepest), strikeAt: simTime + left + (plan.after ?? COUNTER.after) };
  f.blocking = false;
  opp.countered = opp.moveId; // this throw (not every throw of the same strike) will miss, while the dodge is on
  trace('counter', { fighter: slot(f), against: slot(opp), moveId: opp.moveId, left, dodge: plan.dodge, strike: plan.strike });
  return true;
}
function updateCounter(f) {
  const c = f.counter;
  if (!c) return;
  // Abandoned: the counterer was hit, knocked down or started something else, or what it read is gone. The strike it
  // was going to dodge is no longer voided (a strike is only ever missed for a dodge that is really happening).
  if (f.ko || f.down || f.move || c.opp.move !== c.mv) {
    trace('counter-abandoned', { fighter: slot(f), against: slot(c.opp), moveId: c.opp.moveId });
    if (c.opp.moveId === c.moveId) c.opp.countered = null;
    f.counter = null; return;
  }
  if (!c.dodged && simTime >= c.dodgeAt) {
    f.dodge = { dir: c.dodge, t: 0 }; c.dodged = true; sfx.whiff();
    // A slip or a lean moves the head: a kick to the body still sank 8 to 10 cm into the torso while it counted as a miss (clip
    // harness, live opponent). Body shots are stepped away from, sideways or back as the dodge goes; the planted feet step along.
    if (c.mv.target === 'body') {
      const toward = V().subVectors(c.opp.root.position, f.root.position).setY(0).normalize();
      const away = c.dodge === 'back' ? toward.negate() : V(toward.z, 0, -toward.x).multiplyScalar(c.dodge === 'left' ? 1 : -1);
      (f.knock ??= V()).addScaledVector(away, COUNTER.step * KNOCK_DECAY);
    }
  }
  if (c.dodged && simTime >= c.strikeAt) {
    const mv = MOVES[c.strike];
    setMove(f, mv, 0.08);
    trace('counter-strike', { fighter: slot(f), against: slot(c.opp), moveId: c.opp.moveId, strike: c.strike });
    f.counterStrike = true; f.counter = null;
    // Step in behind the return shot if the defence took us out of range (a lunge that dies away).
    const gap = f.root.position.distanceTo(c.opp.root.position) - (reachOf(f, mv) - 0.08);
    if (gap > 0) (f.knock ??= V()).addScaledVector(V().subVectors(c.opp.root.position, f.root.position).setY(0).normalize(), Math.min(gap, 0.45) * KNOCK_DECAY);
  }
}

// ---------- Hit sparks ----------
// Where a shot connects: a quick soft flash and a burst of short streaks flying off it, additive and gone within
// SPARK.life of real time (hit-stop and slow motion don't stretch it). power 0..1 (a blocked tap .. a clean heavy
// shot) scales the flash, the number of streaks and how bright they are. Unlit materials shared by every burst
// (the flash's is cloned, same shader), so a hit adds two draw calls for a tenth of a second and no light.
// The shaders are compiled before the first hit (warmSparks) and kept for the whole fight: a disposed material takes
// its shader with it, so the flash materials go back to a pool instead of being disposed with each burst.
const SPARK = {
  life: 0.11, flashLife: 0.07, flashSize: 0.3, flashToCamera: 0.08,
  streaks: [4, 12], speed: [2.2, 5.5], drag: 10, trail: 0.014, width: 0.011, back: 0.6, up: 0.25,
};
const SPARK_COLORS = { hit: new THREE.Color(0xffc870), blocked: new THREE.Color(0x8cc4ff), core: new THREE.Color(0xfff4dc) };
let sparkFlash = null, sparkStreak = null;
const sparkFlashes = []; // flash materials not in use
// Sparks draw their own random numbers, so a cosmetic burst never shifts the fight's Math.random sequence.
let sparkSeed = 1;
const sparkRandom = () => (sparkSeed = (sparkSeed * 16807) % 2147483647) / 2147483647;
function sparkMaterials() {
  if (sparkFlash) return;
  // A soft glow that is mostly gone well inside its square, so the flash never reads as a disc.
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, a] of [[0, 1], [0.12, 0.75], [0.35, 0.22], [0.7, 0.04], [1, 0]]) grad.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false };
  sparkFlash = new THREE.SpriteMaterial({ map, ...additive });
  sparkStreak = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...additive });
}
// pos: contact point; dir: the shot's direction (optional), the streaks spray back off it and out to the sides.
function spark(pos, blocked, power = blocked ? 0.4 : 0.7, dir = null) {
  netFx?.push(['k', [pos.x, pos.y, pos.z], !!blocked, power, dir ? [dir.x, dir.y, dir.z] : null]);
  sparkMaterials();
  const p = THREE.MathUtils.clamp(power, 0, 1), lerp = THREE.MathUtils.lerp;
  const color = blocked ? SPARK_COLORS.blocked : SPARK_COLORS.hit;
  const flash = new THREE.Sprite(sparkFlashes.pop() ?? sparkFlash.clone());
  flash.frustumCulled = false; // so a burst out of view still draws once (warmSparks)
  flash.material.color.copy(color).lerp(SPARK_COLORS.core, 0.5);
  flash.position.copy(pos).addScaledVector(V().subVectors(camera.position, pos).normalize(), SPARK.flashToCamera);
  const n = Math.round(lerp(SPARK.streaks[0], SPARK.streaks[1], p));
  const back = dir?.lengthSq() > 1e-8 ? dir.clone().normalize().negate() : V(0, 1, 0);
  const streaks = Array.from({ length: n }, () => {
    const v = V(sparkRandom() * 2 - 1, sparkRandom() * 2 - 1, sparkRandom() * 2 - 1).normalize()
      .addScaledVector(back, SPARK.back).add(V(0, SPARK.up, 0)).normalize();
    return { at: pos.clone(), v: v.multiplyScalar(lerp(SPARK.speed[0], SPARK.speed[1], sparkRandom()) * (0.6 + 0.4 * p)) };
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 12), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 12), 3));
  geo.setIndex(Array.from({ length: n }, (_, i) => [0, 1, 2, 2, 1, 3].map(k => i * 4 + k)).flat());
  const mesh = new THREE.Mesh(geo, sparkStreak);
  mesh.frustumCulled = false; // its vertices move every frame
  scene.add(flash, mesh);
  const s = { flash, mesh, streaks, color, power: p, t: 0 };
  sparks.push(s);
  drawSpark(s, 0);
}
const _toCam = V(), _side = V(), _tail = V();
const hot = (c, b) => Math.min(1, c * 0.6 + 0.4) * b; // a streak's head runs hotter (whiter) than its colour
function drawSpark(s, dt) {
  const k = s.t / SPARK.flashLife, fade = 1 - s.t / SPARK.life;
  s.flash.visible = k < 1;
  s.flash.material.opacity = (0.45 + 0.45 * s.power) * (1 - k) ** 2;
  s.flash.scale.setScalar(SPARK.flashSize * (0.55 + 0.45 * s.power) * (0.7 + 0.6 * Math.min(k, 1)));
  const pos = s.mesh.geometry.attributes.position, col = s.mesh.geometry.attributes.color;
  const drag = Math.exp(-SPARK.drag * dt);
  s.streaks.forEach((st, i) => {
    st.at.addScaledVector(st.v, dt); st.v.multiplyScalar(drag);
    // A camera-facing quad from the head back along the motion: fast streaks are long, slowing ones shrink.
    _tail.copy(st.at).addScaledVector(st.v, -SPARK.trail);
    _side.subVectors(_tail, st.at).cross(_toCam.subVectors(camera.position, st.at)).normalize().multiplyScalar(SPARK.width * (0.5 + 0.5 * fade));
    [[st.at, 1], [st.at, -1], [_tail, 1], [_tail, -1]].forEach(([q, side], j) => {
      pos.setXYZ(i * 4 + j, q.x + _side.x * side, q.y + _side.y * side, q.z + _side.z * side);
      // Additive: black adds nothing, so the tail fades out and the whole streak dims as it dies.
      const b = j < 2 ? fade * (0.6 + 0.4 * s.power) : 0;
      col.setXYZ(i * 4 + j, hot(s.color.r, b), hot(s.color.g, b), hot(s.color.b, b));
    });
  });
  pos.needsUpdate = true; col.needsUpdate = true;
}
// Contact shadows (feel.shadow), placed once the frame's pose is final: under the hips, the feet and the head. Not during the
// walk-in: the walkway and the steps are below the cage floor the shadow lies on.
function placeShadows() {
  for (const f of fighters) (f.blob ??= createContactShadow(scene, FLOOR)).place([f.bones.Hips, f.bones.LeftFoot, f.bones.RightFoot, f.bones.Head], feel.shadow && !f.intro);
}
function updateSparks(dt) {
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]; s.t += dt;
    if (s.t >= SPARK.life) { removeSpark(s); sparks.splice(i, 1); } else drawSpark(s, dt);
  }
}
function removeSpark(s) {
  scene?.remove(s.flash, s.mesh); sparkFlashes.push(s.flash.material); s.mesh.geometry.dispose();
}
// One burst under the floor on the first update: the page draws it that frame, which compiles both shaders and
// uploads the flash texture, so the first real hit does not stall the frame.
function warmSparks() { spark(V(0, FLOOR - 3, 0), false, 0); }
function disposeSparkMaterials() {
  for (const m of sparkFlashes) m.dispose();
  sparkFlashes.length = 0;
  sparkFlash?.map?.dispose(); sparkFlash?.dispose(); sparkStreak?.dispose();
  sparkFlash = sparkStreak = null;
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
      track: [], yaw: lineYaw(def.bones.LeftUpLeg, def.bones.RightUpLeg), twist,
      carry: shot.clone().multiplyScalar(front ? 0 : KO_FALL.fling * hard), // a body shot folds them where they stand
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
  const k = f.koFall, from = k.track[0], to = k.track[k.track.length - 1];
  const span = from && to ? to.t - from.t : 0;
  f.root.updateMatrixWorld(true);
  f.ragdoll = new Ragdoll(f.bones, {
    velocity: n => (span > 1e-6 && from.pos[n] && to.pos[n] ? to.pos[n].clone().sub(from.pos[n]).divideScalar(span) : V()),
    fence: FENCE, floor: FLOOR, tumble: KO_FALL.tumble,
    onImpact: (part, speed) => { if (part === 'Hips' || part === 'Head' || part === 'Spine2') sfx.fall(speed); },
  });
  f.rock = null;
}
// Remember where each joint was over the last KO_FALL.smooth seconds, for the ragdoll's starting speeds (one frame's
// difference is noisy, and depends on the frame rate).
function trackFall(f, dt) {
  const k = f.koFall;
  k.t = (k.t ?? 0) + dt;
  k.track.push({ t: k.t, pos: Object.fromEntries(Object.entries(f.bones).map(([n, b]) => [n, b.getWorldPosition(V())])) });
  while (k.track.length > 2 && k.track[1].t <= k.t - KO_FALL.smooth + 1e-6) k.track.shift();
}

// Sweep the active strike's sphere (and the limb behind it) along this frame's path; the first hurtbox it touches
// takes the hit. The active window runs from ACTIVE_BEFORE to ACTIVE_AFTER around the moment of impact; the frame that
// crosses its end is swept too, up to the point where the window ends, so a slow frame cannot step over the contact.
function checkStrike(att, def) {
  const mv = att.move;
  if (mv?.limb && att.hitDone && att.pendingHit) return setMove(att, att.pendingHit); // the strike has landed: now the hit it took shows
  if (!mv?.limb || att.hitDone) return;
  const now = strikerPosition(att, mv.limb);
  const from = att.strikePrev ?? now;
  const tPrev = att.strikeT ?? att.t;
  const trailNow = trailPoints(att, mv.limb).map(p => p.clone()), trailFrom = att.trailPrev ?? trailNow;
  att.strikePrev = now; att.strikeT = att.t; att.trailPrev = trailNow;
  if (tracer) trace('swing', { att, def, mv, from, now, tPrev });
  const voided = def.ko || def.move?.immune || def.down || (att.countered === att.moveId && def.dodge); // a read strike sails past the dodge that is under way
  if (att.t < mv.hit - (mv.activeBefore ?? ACTIVE_BEFORE)) {
    // A punch or an elbow thrown from close range gets to the other fighter's guard well before the window opens, and
    // would be through it by then: the guard is an obstacle for the whole swing, the first thing it touches stops it.
    if (!isLegStrike(mv) && def.blocking && !voided && !att.contact) {
      const guard = sweepStrike(from, now, STRIKERS[mv.limb].r, def, mv.target, null, 'arm');
      if (guard && touches(att, def, guard)) { guard.early = true; guard.t = att.t; guard.dir = now.clone().sub(from); att.contact = guard; }
    }
    return;
  }
  const end = mv.hit + ACTIVE_AFTER, late = att.t > end;
  if (!voided && !(late && tPrev > end)) {
    let to = now, trailTo = trailNow;
    if (late && att.t > tPrev) { // the frame that crosses the end of the window: only the part of the path inside it
      const k = (end - tPrev) / (att.t - tPrev);
      to = from.clone().lerp(now, k); trailTo = trailFrom.map((p, i) => p.clone().lerp(trailNow[i], k));
    }
    let contact = sweepStrike(from, to, STRIKERS[mv.limb].r, def, mv.target, { r: TRAILS[mv.limb].r, from: trailFrom, to: trailTo });
    if (contact && !touches(att, def, contact)) contact = null;
    if (!contact) { if (att.contact && (!att.contact.early || att.t >= mv.hit)) return resolveContact(att, def); }
    // A rising body or head kick chambers over the legs and belly on the way up: lower parts brushed before the
    // moment of impact don't count, the kick lands where the foot arrives.
    else if (!(isLegStrike(mv) && contact.zone !== mv.target && contact.zone !== 'arm' && att.t < mv.hit)) {
      // Keep sweeping until full extension and judge the deepest contact: a glove that only skims the
      // target (too far, off-line, or the target moving away) is a graze, one that drives through is clean.
      if (!att.contact || (!att.contact.early && contact.depth < att.contact.depth)) { contact.t = att.t; contact.dir = now.clone().sub(from); att.contact = contact; }
      if (isLegStrike(mv) || att.t >= mv.hit) return resolveContact(att, def);
    }
  }
  if (!late) return;
  if (att.contact) return resolveContact(att, def);
  att.hitDone = true; att.whiff = WHIFF_RECOVERY; report(att, 'MISS'); // whiffed: stuck overextended, open to a counter
}
// A strike counts only once the skin the player sees touches: the hit capsules stand up to 8 cm off the visible belly, and a
// knee whose thigh capsule brushed it landed with 6.4 cm of air (clip harness, fight:bot0). TOUCH is the air still allowed (m)
// between the nearest sampled skin points; a limb the radial test has inside the skin may show up to twice that between samples
// (skinDepth thins both skins: a knee 2.8 cm into the shoulders read 1.2 cm, at 20 frames a second).
const TOUCH = 0.01, _touchA = V(), _touchB = V();
function touches(att, def, contact) {
  hurtboxEnds(def, contact.box, _touchA, _touchB);
  const skin = skinDepth(att, att.move.limb, def, contact.box.name, _touchA, _touchB);
  return !skin || skin.gap <= TOUCH || (skin.depth > 0 && skin.gap <= 2 * TOUCH);
}
function resolveContact(att, def) {
  const mv = att.move, contact = att.contact;
  att.hitDone = true; att.contact = null;
  att.pin = { def, box: contact.box, move: mv, n: 0 }; // stopLimb
  contact.graze = !isLegStrike(mv) && contact.depth > -STRIKERS[mv.limb].r * GRAZE_EDGE;
  resolveHit(att, def, contact);
}
// Outcome callout, only for strikes the player throws (and the practice log).
function report(att, text) {
  trace('outcome', { fighter: slot(att), moveId: att.moveId, text });
  if (att !== fighters[0]) return;
  lastOutcome = text; flash(text, true);
}

function resolveHit(att, def, contact) {
  const mv = att.move, zone = ZONE[contact.zone];
  const you = att === fighters[0] || def === fighters[0];
  // Parry: a hand strike met inside the parry window is slapped aside and the attacker is left open.
  if (mv.straight && simTime < (def.parryUntil ?? 0)) {
    def.parryUntil = 0;
    trace('outcome', { fighter: slot(att), moveId: att.moveId, text: 'PARRIED' });
    setMove(att, PARRIED);
    sfx.hit('arm', 0.2, true); spark(contact.point, true, 0.45, contact.dir);
    emit('parry', { by: slot(def) });
    if (you) flash(def === fighters[0] ? 'PARRY!' : 'PARRIED!');
    return;
  }
  // Checked: a leg kick that meets a lifted shin. The defender barely feels it, the kicker's shin pays.
  if (def.check && contact.zone === 'leg' && mv.target === 'leg') {
    def.hp = Math.max(0, def.hp - mv.dmg * 0.1); // chip only: a checked kick is not landed, it scores nothing
    att.legDamage += mv.dmg * 0.6;
    trace('outcome', { fighter: slot(att), moveId: att.moveId, text: 'CHECKED' });
    setMove(att, HITS.leg);
    sfx.hit('leg', 0.4, true); spark(contact.point, true, 0.45, contact.dir);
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
  // A strike this close to landing (or past its hit time) has reached its target: being hit now trades with it instead of cancelling it.
  const finishing = !!(def.move?.limb && def.move.dmg && !def.hitDone && def.t >= tradeFrom(def.move));
  const graze = !guarded && contact.graze && !countered;
  const clean = !guarded && !graze && contact.zone !== 'arm';
  report(att, guarded || contact.zone === 'arm' ? 'GUARD' : graze ? 'GRAZE' : countered ? 'COUNTER!' : 'CLEAN');
  if (countered && !guarded) { slowMo = COUNTER.slowFor; camPunch = 1; if (def === fighters[0]) flash('COUNTERED!', true); }
  const toAtt = V().subVectors(att.root.position, def.root.position).setY(0).normalize();
  const dmg = mv.dmg * massFactor(att, def) * fatigue(att) * (guarded ? (soaked ? KICK_SOAK : 0.15) : zone.dmg) * (graze ? 0.3 : 1) * (countered && !guarded ? COUNTER.dmg : 1);
  const hp0 = def.hp;
  def.hp = Math.max(0, def.hp - dmg);
  trace('hit', { fighter: slot(att), moveId: att.moveId, zone: contact.zone, box: contact.box.name, depth: contact.depth, graze, guarded, clean, countered, dmg, hp: def.hp });
  // Round stats: landed = past the guard (grazes too), significant = clean. Shots on the guard or arms land nothing,
  // and their chip damage doesn't score either.
  if (!guarded && contact.zone !== 'arm') { tally('strikes', att); tally('damage', att, hp0 - def.hp); if (clean) { tally('significant', att); if (contact.zone === 'head') tally('head', att); } }
  def.stamina = Math.max(0, def.stamina - mv.dmg * (guarded ? 0.4 : zone.stamina));
  if (def.stamina <= 0) exhaust(def);
  if (clean && contact.zone === 'leg') def.legDamage += dmg; // chopped legs slow the footwork
  // Knockback is a short push that dies away (~0.15 s), not a jump: total travel is the same distance.
  if (!finishing) (def.knock ??= V()).addScaledVector(toAtt, -((clean ? 0.18 : 0.08) + (mv.push ?? 0)) * Math.min(1.6, att.mass / def.mass) * KNOCK_DECAY);
  spark(contact.point, !clean, clean ? (mv.heavy || countered ? 1 : 0.7) : graze ? 0.35 : 0.25, contact.dir);
  sfx.hit(contact.zone, dmg / 12, !clean);
  shake = clean ? 0.05 : 0.02;
  if (clean && mv.heavy) camPunch = 0.9; // broadcast-style quick punch-in on big shots
  att.lastHit = { zone: contact.zone, box: contact.box.name, dmg, clean };
  // Every shot that gets through (and, much less, one on the guard) visibly rocks the target.
  if (guarded || contact.zone !== 'arm') rock(def, att, contact, guarded ? ROCK.guard : graze ? ROCK.graze : mv.heavy || countered ? 1 : ROCK.light);
  hitStop = Math.max(hitStop, guarded || contact.zone === 'arm' ? HIT_STOP.guard : !clean ? HIT_STOP.light : mv.heavy || countered ? HIT_STOP.heavy : HIT_STOP.clean);
  if (def.hp <= 0) return knockOut(att, def, false, 0.6 + mv.dmg * 0.07 * massFactor(att, def), clean ? 'ko' : 'tko'); // ~1-1.6 m/s: the legs go, they don't fly
  if (clean && def.exhausted) return knockDown(def, att);
  // The reaction: none for an unguarded arm hit, which is absorbed without a flinch.
  const reaction = guarded ? HITS.guard : graze ? GRAZED
    : contact.zone === 'head' ? (mv.heavy || countered ? HITS.headHeavy : HITS.headLight)
    : contact.zone === 'body' ? HITS.body : contact.zone === 'leg' ? HITS.leg : null;
  if (finishing) { // it takes the hit and finishes its own strike first; the reaction plays when that has landed (checkStrike)
    trace('trade', { fighter: slot(def), moveId: def.moveId, by: slot(att) });
    def.pendingHit = reaction;
    return;
  }
  if (guarded || graze || contact.zone !== 'arm') refundStrike(def); // the reaction below replaces their strike
  def.dodge = null;
  // feel.flinch: a jab (head or body) or a graze on a fighter who is not in the middle of anything is only the rock above, the
  // head or body snapped along the punch, so he keeps his footwork and guard instead of stopping in a hit clip.
  const light = reaction === GRAZED || (mv.dmg <= FLINCH_DMG && (reaction === HITS.headLight || reaction === HITS.body));
  if (feel.flinch && !def.move && light) return;
  if (reaction) setMove(def, reaction);
  const alt = hitVariety(def, mv, contact, guarded || graze || !clean); if (alt) setMove(def, alt); // variety: another reaction clip for the same hit
}

// Hit variety: a clean hit on a new situation plays another reaction clip, never one of HITS. A reaction keeps the
// duration of the HITS entry it replaces, except rocked, a longer stun for a heavy head hit on a fighter already hurt.
const ROCKED_AT = 25; // hp at or under which a clean heavy head hit rocks
const HIT_VARIETY = {
  uppercut: { anim: 'hitUppercut', dur: 0.75 }, surpriseUppercut: { anim: 'hitUppercut', dur: 0.75 },
  bodyHook: { anim: 'hitKidney', dur: 0.7 },
  rocked: { anim: 'hitDizzy', dur: 1.2, speed: 1 },
};
function hitVariety(def, mv, contact, soft) {
  if (!variety.on || soft) return null;
  if (contact.zone === 'head' && mv.heavy && def.hp <= ROCKED_AT) return HIT_VARIETY.rocked;
  return HIT_VARIETY[Object.keys(MOVES).find(k => MOVES[k] === mv)] ?? null;
}

// Start the procedural reaction to a landed shot (played by rockMotion). scale: share of the full rock.
function rock(def, att, contact, scale) {
  const zone = contact.zone === 'arm' ? (att.move.target === 'head' ? 'head' : 'body') : contact.zone;
  const dir = contact.dir?.lengthSq() > 1e-8 ? contact.dir.clone().normalize() : V().subVectors(def.root.position, att.root.position).setY(0).normalize();
  const size = zone !== 'head' && scale === ROCK.light ? 1 : scale; // light vs heavy only matters for head shots
  const amp = ROCK[zone] * size * THREE.MathUtils.clamp(att.move.dmg / 12, 0.6, 1.3);
  def.rock = { zone, dir, point: contact.point.clone(), amp, t: 0, side: contact.box.name.endsWith('R') ? 'Right' : 'Left' };
  if (ALIVE.hitFollow) headKick(def, dir, amp);
}

// ---------- Knockdowns ----------
const opponentOf = f => (f === fighters[0] ? fighters[1] : fighters[0]);
const isCpu = f => f !== fighters[0] && !f.remote; // the CPU thinks, mashes and gets up for them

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
  const G = { top, bottom, c: GROUND.start, t: 0, bursts: 0, rate: { top: GROUND.cpuTop[0] + Math.random() * GROUND.cpuTop[1], bottom: GROUND.cpuBottom[0] + Math.random() * GROUND.cpuBottom[1] } };
  top.ground = bottom.ground = G;
  for (const f of [top, bottom]) { f.move.dur = Infinity; f.whiff = 0; f.actions[f.move.anim].timeScale = 0; }
  // A bell (or anything else that ends the move) stands each one up on their own.
  top.move.onEnd = f => standFrom(f, STAND_UP, 1.3);
  bottom.move.onEnd = f => standFrom(f, GET_UP);
  emit('groundStart', { top: fighters.indexOf(top) });
  if (!over) say('GROUND', groundHint(G));
}
const groundHint = G => {
  const mine = fighters[0].ground === G ? (fighters[0] === G.top ? 'top' : 'bottom') : null;
  if (mine === null) return G.bursts ? 'GROUND AND POUND!' : 'ON THE GROUND';
  return mine === 'top' ? 'MASH SPACE TO KEEP HIM DOWN' : 'MASH SPACE TO ESCAPE'; // the bar itself is drawn from getState().ground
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

// How far the cage lets a body go (all from the octagon helper, src/arena/cage-bounds.js; d(p) is the distance to the fence).
// A root keeps ROOT_MARGIN off the fence, a foot FOOT_MARGIN, hips HIP_MARGIN; the head and upper body may lean
// HEAD_LEAN past it. Bodies slide along a flat, they are never pushed toward the centre.
const ROOT_MARGIN = 0.47, FOOT_MARGIN = 0.22, GRAPPLE_FOOT_MARGIN = 0.1, HIP_MARGIN = 0.2, HEAD_LEAN = 0.25;
const fence = (p, margin) => { keepInside(p, FENCE, ROOT_MARGIN + margin); return p; };

// Along-the-line travel of a clip's hips at clip time t (metres), and the hips' separation of the pair then, given the
// separation gap0 at the start of the clips (see TD_PAIRS).
const trackAt = (tr, t) => {
  const { times, z } = tr;
  if (t <= times[0]) return z[0];
  for (let i = 1; i < times.length; i++) if (t <= times[i]) return z[i - 1] + (z[i] - z[i - 1]) * (t - times[i - 1]) / (times[i] - times[i - 1]);
  return z[z.length - 1];
};
const hipsApart = (att, def, pairKey, gap0, t) => gap0 - trackAt(att.tdz[pairKey].att, t) - trackAt(def.tdz[pairKey].vic, t);
// Seconds into the clip pair at which the hips are `range` apart: the shot starts from where the fighters really
// stand instead of dragging them to the clips' start separation.
function takedownStart(att, def, pairKey, gap0, range) {
  const last = att.tds[pairKey].settle * 0.5;
  for (let t = 0; t < last; t += 1 / 60) if (hipsApart(att, def, pairKey, gap0, t) <= range) return t;
  return last;
}

function attemptTakedown(att, def, pairKey = TD_DEFAULT) {
  if (busy(att) || def.ko || def.move?.immune || def.down) return;
  const range = Math.hypot(def.root.position.x - att.root.position.x, def.root.position.z - att.root.position.z);
  if (range > TD_RANGE) { if (att === fighters[0]) flash('TOO FAR'); return; }
  if (!ready(att, 'takedown') || att.exhausted || att.stamina <= COST.takedown) return denied(att, 'takedown'); // COOLDOWN or LOW STAMINA on screen
  const finishes = Math.random() < takedownChance(att, def);
  const slamDmg = TD_DAMAGE * massFactor(att, def) * (0.6 + 0.4 * Math.min(1, Math.max(0, att.stamina - TD_SLAM_COST) / 100)); // tiredness as it was read when the shot cost 16, so the slam hits exactly as hard as before the cost rise
  if (!spend(att, COST.takedown)) return denied(att, 'takedown');
  useCooldown(att, 'takedown');
  // The shot starts where the clip's hips separation matches the real range, so the pair only closes what is left.
  const pair = TD_PAIRS[pairKey], ta = att.tds[pairKey], tv = def.tds[pairKey];
  const gap0 = pair.gap[0] * ta.forward + pair.gap[1];
  const t0 = takedownStart(att, def, pairKey, gap0, range);
  // At t0 the clips' hips are already ahead of their roots (each clip starts its travel from its own root), so the
  // roots go that far behind the hips: the hips stay where the fighters stand and only close what the range leaves.
  const apart = hipsApart(att, def, pairKey, gap0, t0);
  const dir = V().subVectors(def.root.position, att.root.position).setY(0).normalize();
  const mid = att.root.position.clone().lerp(def.root.position, 0.5);
  const attTo = mid.clone().addScaledVector(dir, -apart / 2 - trackAt(att.tdz[pairKey].att, t0));
  const defTo = mid.clone().addScaledVector(dir, apart / 2 + trackAt(def.tdz[pairKey].vic, t0));
  const yaw = Math.atan2(dir.x, dir.z);
  att.pair = { from: att.root.position.clone(), to: attTo, yaw, t: 0, dur: 0.12 };
  def.pair = { from: def.root.position.clone(), to: defTo, yaw: yaw + Math.PI, t: 0, dur: 0.12 };
  const sprawled = def.blocking;
  def.blocking = false; def.dodge = null; def.check = null;
  const start = t0 / TD_SPEED, impact = tv.impact / TD_SPEED;
  const grabAt = Math.max(0.45 * impact, start + 0.05); // the hands arrive on the thighs (the IK weight is at its peak by 0.45)
  if (finishes) {
    const length = ta.settle / TD_SPEED;
    setMove(att, {
      anim: pair.att, speed: TD_SPEED, dur: pair.standing ? att.actions[pair.att].getClip().duration / TD_SPEED : length + 0.15,
      locked: true, immune: true, grab: true, partner: def, tdPair: pairKey, paired: true, control: true, grabAt,
      onEnd: f => (pair.standing ? standFrom(f, null, 0) : beginGround(f, def)),
    });
    setMove(def, {
      anim: pair.vic, speed: TD_SPEED, dur: length + 0.7, locked: true, immune: true, slam: impact, paired: true,
      dmg: slamDmg, attacker: att, onEnd: f => standFrom(f, GET_UP),
    });
    tally('takedowns', att);
  } else {
    // The shot lands on the hips but the defender stays up: both start the takedown, then before the lift the
    // defender frames and shoves the attacker off. Costs the defender a little gas, the attacker a lot.
    const escapeAt = Math.max(impact * 0.42, start + 0.3);
    setMove(att, { anim: pair.att, speed: TD_SPEED, dur: escapeAt, locked: true, immune: true, grab: true, partner: def, tdPair: pairKey, paired: true, grabAt, onEnd: f => shovedOff(f, def) });
    setMove(def, { anim: pair.vic, speed: TD_SPEED, dur: escapeAt, locked: true, immune: true, paired: true, onEnd: f => defends(f, sprawled) });
    def.stamina = Math.max(0, def.stamina - 8);
  }
  for (const f of [att, def]) { f.t = start; f.actions[f.move.anim].time = t0; }
  att.shotAt = def.shotAt = simTime;
}

// The hands close on the thighs: a dull slap and a small shake, so the shot visibly connects.
function grabContact() {
  sfx.hit('body', 0.5, true); shake = Math.max(shake, 0.03);
}

// The defender breaks the grip and resets to stance where they stand. A stuffed shot lands with weight too: a
// thump, a stop and a shake, and the attacker is shoved off (shovedOff), so it reads as stopped, not missed.
function defends(f, sprawled) {
  if (ALIVE.defence) return startSprawl(f, opponentOf(f), sprawled ? 'sprawl' : 'whizzer');
  standFrom(f, HITS.guard);
  emit('takedownDefended', { sprawled: !!sprawled });
  if (f === fighters[0] || opponentOf(f) === fighters[0]) flash(sprawled ? 'SPRAWL!' : 'PUSHED OFF!');
  sfx.hit('body', 0.8); shake = Math.max(shake, 0.07); hitStop = Math.max(hitStop, HIT_STOP.light);
}

// The attacker is shoved back out of the clinch, stumbling a step.
function shovedOff(f, by) {
  if (ALIVE.defence) return startStuffed(f, by);
  const from = snapshotPose(f);
  f.pair = null;
  const hips = f.bones.Hips.getWorldPosition(V());
  f.root.position.set(hips.x, FLOOR, hips.z);
  const away = V().subVectors(f.root.position, by.root.position).setY(0).normalize();
  f.pair = { from: f.root.position.clone(), to: fence(f.root.position.clone().addScaledVector(away, 0.45), 0.1), yaw: f.root.rotation.y, t: 0, dur: 0.35, release: true };
  setMove(f, STUFFED, 0);
  f.poseBlend = { from, t: 0, dur: POSE_BLEND * 0.6 };
  f.stamina = Math.max(0, f.stamina - TD_STUFFED);
}

// After a root-motion clip, move the fighter's root to where the body ended up, then cut to the next clip.
// backOff: the top fighter ends on the opponent's hips, so ease back that far while standing up.
// next null: the clip already ended standing, so the fighter goes back to the stance.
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
  if (next) setMove(f, next, 0); else { f.move = null; play(f, 'idle', true, 1, 0); }
  f.poseBlend = { from, t: 0, dur: POSE_BLEND };
}
// Clip changes with root motion can't crossfade (the two clips put the hips in different places), so the
// last pose is frozen and the new clip eases out of it: every bone turns from where it was, and the hips
// travel from where the body really was. No pops when a takedown hands over to the get-up.
const POSE_BLEND = 0.4;
// Contact realism: each pass has a switch (default on) so the old behaviour can be compared (window.cageRivals.contact).
const CONTACT = { stop: true, limbs: true, cage: true, self: true, pops: true, inertia: true };
// The fighters' own life, each on its own switch (default on; window.cageRivals.alive): defence is the takedown exchange (a sprawl,
// a whizzer, a stuffed shot) instead of a clip cut mid-way; reactive, afterThrow, hitFollow and bob are the head's spring layer
// (slip as a strike winds up, off the line after a combo, along the force of a hit, a weave in stance); turn angles the lead shoulder
// when circling. All of it is drawn on the visible body only, so none of it changes where a hit lands. autoDefend, off by default,
// puts the head movement on the hitbox rig too, so strikes really miss.
const ALIVE = { defence: true, reactive: true, afterThrow: true, hitFollow: true, bob: true, turn: true, autoDefend: false };
// Contact stops limbs: a strike aims past the skin (AIM) so that it registers, and the clip then drives the glove, foot or elbow on
// through the body it hit. Once the hit has been decided (resolveContact leaves att.pin), the striking limb is brought back out to
// the target's surface for as long as the clip holds it inside, over STOP.ramp frames so it never snaps. Knees are left to the clip.
// The surface is the visible skin (skinDepth): the glove, shin or elbow the player sees stops on the face or body the player sees,
// STOP.touch into it (a glove presses in, it does not hover). It is only pushed out, never drawn in past where the clip has it.
// The hit capsules only say when to look: within STOP.near of them (the visible skin stands up to 8 cm off them). STOP.passes:
// more looks catch other parts of the limb still inside after a push: a body kick's foot wraps through the belly, inside on both
// sides of it, and took five pushes to clear 8.4 cm (more passes only run while it is still inside). Every push keeps to the side
// the strike landed on (pin.out): taking whichever side was deepest, the foot came out the front on one frame and the side on the
// next, a 61 degree shin pop (body kick into a guard); kept to that side, the shin turns at most 12 degrees a frame.
const STOP = { ramp: 1, slack: 0.004, touch: 0.003, near: 0.08, passes: 6 };
// How far the visible skin stands out past each hurtbox (metres): the 90th percentile of the skin's distance from the capsule
// axis minus the hurtbox radius, from `node tools/clip-harness.mjs --calibrate` (docs/clip-harness.md). A limb stops on the skin.
const SKIN = { head: 0.007, neck: 0.028, chest: 0.015, abdomen: 0.01, shoulders: 0.027, upperArmL: 0.022, upperArmR: 0.022, forearmL: 0.01, forearmR: 0.01, gloveL: 0, gloveR: 0, thighL: 0.015, thighR: 0.015, shinL: 0.019, shinR: 0.019 };
const _stopC1 = V(), _stopC2 = V(), _stopA = V(), _stopB = V(), _stopS = V();
// Limbs vs the other body: whatever the state (a clip holding a hand in the chest it grips, a kick's shin through the belly, a
// glove sunk into the face on the ground), a hand or foot that ends inside the other fighter's head or torso is brought back out to
// the skin by the same IK chains, each frame, from the clip's own pose (so nothing builds up). An aimed strike keeps its limb until
// the hit is decided (it has to land first); after that stopLimb has it. Runs after the strikes are checked, so it never changes
// what landed, only where the limb is drawn.
const PUSH_LIMBS = ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot'];
function pushLimbs(f, o) {
  if (!CONTACT.limbs || f.ragdoll || o.ragdoll || f.ground || o.ground) return; // the ground game has its own contact (arena)
  let moved = false;
  f.obj.updateMatrixWorld(true);
  for (const limb of PUSH_LIMBS) {
    if (f.move?.limb === limb && (!f.hitDone || f.pin?.move === f.move)) continue;
    const S = strikerPosition(f, limb, _stopS);
    let best = STOP.slack, out = null;
    for (const box of BODY_BOXES) {
      hurtboxEnds(o, box, _stopA, _stopB);
      const radius = hurtboxRadius(o, box, false) + (SKIN[box.name] ?? 0) + STRIKERS[limb].r;
      const { dist } = closestSegments(S, S, _stopA, _stopB, _stopC1, _stopC2);
      if (radius - dist > best) { best = radius - dist; out = _stopC1.clone().sub(_stopC2); }
    }
    if (!out || out.lengthSq() < 1e-10) continue;
    out.normalize().multiplyScalar(best);
    const bones = (HAND_CHAINS[limb] ?? FOOT_CHAINS[limb]).map(n => f.bones[n]);
    if (HAND_CHAINS[limb]) fistIK(f, limb, bones, S.clone().add(out), 1);
    else twoBoneIK(bones[0], bones[1], bones[2], bones[2].getWorldPosition(V()).add(out), 1, DOWN);
    f.obj.updateMatrixWorld(true);
    moved = true;
  }
  if (moved) retarget(f.retargeter);
}
// Cage: a hand or foot the clip carries past the fence (a takedown dragging a foot out over the mat's edge, a punch thrown at the
// fence) is bent back inside with the same IK chains, instead of the whole fighter being slid. Roots are not touched.
const _fence = { x: 0, z: 0 }, _fenceP = V();
function pushFence(f) {
  if (!CONTACT.cage || f.ragdoll || f.ground) return;
  let moved = false;
  for (const limb of PUSH_LIMBS) {
    if (f.move?.limb === limb && (!f.hitDone || f.pin?.move === f.move)) continue;
    const S = strikerPosition(f, limb, _stopS);
    _fenceP.copy(S);
    keepInside(_fenceP, FENCE, LIMB_FENCE, _fence);
    if (_fence.x * _fence.x + _fence.z * _fence.z < 1e-6) continue;
    const bones = (HAND_CHAINS[limb] ?? FOOT_CHAINS[limb]).map(n => f.bones[n]);
    const goal = S.clone(); goal.x += _fence.x; goal.z += _fence.z;
    if (HAND_CHAINS[limb]) fistIK(f, limb, bones, goal, 1);
    else twoBoneIK(bones[0], bones[1], bones[2], bones[2].getWorldPosition(V()).add(V(_fence.x, 0, _fence.z)), 1, DOWN);
    f.obj.updateMatrixWorld(true);
    moved = true;
  }
  if (moved) retarget(f.retargeter);
}
// Pose pops: a joint that turns far more in one frame than it did the frame before is held to a turn that grows from a floor by
// POP.grow each frame, so it catches up in a few frames instead of snapping. The floor is POP.hard: an IK arm swinging round to a
// target behind it or a bad clip switch, which no real motion does (a punch turns at most about 46 degrees a frame). With POP.tight
// on, the first POP.frames frames after a clip switch that is not a strike use POP.deg instead. Smooth fast motion (each frame close
// to the last) is never held. Fingers and toes are left alone. Strike results move a little with it (docs/clip-harness.md).
const POP = { deg: (25 * Math.PI) / 180, hard: (32 * Math.PI) / 180, grow: 1.2, frames: 3, tight: false };
const POP_SKIP = /Hand(Thumb|Index|Middle|Ring|Pinky)|Toe|Eye|Jaw/, _popTo = new THREE.Quaternion();
// Inertialization: when a clip changes (play), the new clip plays from its first frame as always, and the difference between the
// pose the fighter was in and the new clip's first pose (a rotation per body bone and the hips' position) is added back and
// decays to zero along a critically damped curve, starting with the old pose's own velocity, so a switch has no snap and no
// stop. INERTIA.time is the time to 95 percent gone: 0.2 s, 0.12 s for a strike starting (its hit comes later), 0.3 s for a hit, a
// knockdown, a get-up or a grapple. Root-motion clips (the takedown pair), on either side of the switch, keep their hips, and a pose
// blend (poseBlend) already carries its own transitions, so inertia stands aside for it. Fingers and toes are skipped. A switch
// during a decay starts from the pose being shown, which is what the last frame recorded. Strike timing is the clip's own.
const INERTIA = { time: 0.2, strike: 0.12, hit: 0.3 };
// A leg the foot planter holds is re-solved from its lock every frame, so inertia carries that leg as the clip had it (legAnim,
// taken just before the feet are planted), not as the planter bent it: carrying the bent leg made the planter's input foot jump
// to the lock on a switch, and the step's lead (FootPlanter vel) threw the foot up to a metre (tools/strike-harness/leg-probe.mjs).
const LEG_BONES = { left: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], right: ['RightUpLeg', 'RightLeg', 'RightFoot'] };
const _rv = V(), _rq = new THREE.Quaternion(), _rq2 = new THREE.Quaternion();
function rotVec(q, out) { // the rotation as axis * angle (shortest way round)
  let { x, y, z, w } = q;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const sin = Math.sqrt(x * x + y * y + z * z), k = sin > 1e-9 ? (2 * Math.atan2(sin, w)) / sin : 2;
  return out.set(x * k, y * k, z * k);
}
function fromRotVec(v, out) {
  const a = v.length();
  if (a < 1e-9) return out.set(0, 0, 0, 1);
  const s = Math.sin(a / 2) / a;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(a / 2));
}
const inertNames = f => (f.inertNames ??= Object.keys(f.bones).filter(n => !POP_SKIP.test(n)));
// Every frame, the pose the fighter ended in (after the IK passes): the "old pose" of the next switch and its velocity.
function recordInertia(f, dt) {
  if (!CONTACT.inertia || f.ragdoll || f.intro) { f.inertLast = f.inertLast2 = f.inertia = null; return; }
  const rec = f.inertLast2 ?? { q: {}, hips: V() };
  for (const n of inertNames(f)) (rec.q[n] ??= new THREE.Quaternion()).copy(f.bones[n].quaternion);
  for (const side of ['left', 'right']) if (f.feet[side].weight > 0 && f.legAnim) LEG_BONES[side].forEach(n => rec.q[n].copy(f.legAnim[n]));
  rec.hips.copy(f.bones.Hips.position);
  f.inertLast2 = f.inertLast; f.inertLast = rec; f.inertDt = dt;
}
function startInertia(f, name) {
  if (!CONTACT.inertia || !f.inertLast || f.ragdoll || f.intro || over) return; // once the fight is decided the winner's pose is fitted to the fallen body (knockdown test)
  const from = { q: {}, hips: f.inertLast.hips.clone(), vq: {}, vh: V() };
  const dt = f.inertDt || 1 / 60, prev = f.inertLast2;
  for (const n of inertNames(f)) {
    from.q[n] = f.inertLast.q[n].clone();
    from.vq[n] = prev ? rotVec(_rq.copy(f.inertLast.q[n]).multiply(_rq2.copy(prev.q[n]).invert()), V()).divideScalar(dt) : V();
  }
  if (prev) from.vh.subVectors(f.inertLast.hips, prev.hips).divideScalar(dt);
  const time = f.move?.limb ? INERTIA.strike : f.move ? INERTIA.hit : INERTIA.time;
  f.inertia = { from, time, w: 4.74 / time, stage: 0, rootMotion: ROOT_MOTION.has(name) || ROOT_MOTION.has(f.current), x: {}, v: {}, clip: {}, hx: V(), hv: V(), clipHips: V() };
}
// After the mixer, before the IK passes: add the offset back and let it decay.
function applyInertia(f, dt) {
  const I = f.inertia;
  if (!I) return;
  if (!CONTACT.inertia || f.ragdoll || f.intro || f.poseBlend) { f.inertia = null; return; } // a pose blend (get-ups, the end of a takedown) is already carrying the pose
  const names = inertNames(f), hips = f.bones.Hips;
  if (I.stage === 0) { // the new clip's first frame: how far the old pose is from it
    for (const n of names) {
      const q = f.bones[n].quaternion;
      I.x[n] = rotVec(_rq.copy(I.from.q[n]).multiply(_rq2.copy(q).invert()), V());
      I.v[n] = V(); I.clip[n] = q.clone();
    }
    I.hx.subVectors(I.from.hips, hips.position); I.clipHips.copy(hips.position);
    if (I.rootMotion) I.hx.set(0, 0, 0);
    I.stage = 1;
  } else {
    if (I.stage === 1) { // the second frame gives the new clip's own rate: the offset changes by the old rate minus the new one
      for (const n of names) I.v[n].copy(I.from.vq[n]).sub(rotVec(_rq.copy(f.bones[n].quaternion).multiply(_rq2.copy(I.clip[n]).invert()), _rv).divideScalar(dt));
      if (!I.rootMotion) I.hv.copy(I.from.vh).sub(_rv.subVectors(hips.position, I.clipHips).divideScalar(dt));
      I.stage = 2;
    }
    const e = Math.exp(-I.w * dt);
    const step = (x, v) => { // one critically damped step of an offset x with rate v
      const t = _rv.copy(v).addScaledVector(x, I.w).multiplyScalar(dt);
      x.add(t).multiplyScalar(e);
      v.addScaledVector(t, -I.w).multiplyScalar(e);
    };
    I.age = (I.age ?? 0) + dt;
    let live = 0;
    for (const n of names) { step(I.x[n], I.v[n]); live = Math.max(live, I.x[n].lengthSq()); }
    step(I.hx, I.hv);
    if (I.age > I.time * 1.5 && live < 1e-6 && I.hx.lengthSq() < 1e-8) { f.inertia = null; return; }
  }
  for (const n of names) { const b = f.bones[n]; b.quaternion.premultiply(fromRotVec(I.x[n], _rq)); }
  if (!I.rootMotion) hips.position.add(I.hx);
  f.bones.Hips.updateMatrixWorld(true);
}
function limitPops(f) {
  if (!CONTACT.pops || f.ragdoll || f.intro || f.ground || (f.ko && f.koFall) || f.move?.limb) { f.popPrev = null; return; } // a strike in flight keeps its arm: the reach tests (tools/tests/strike-reach) judge where it ends
  const prev = f.popPrev, key = `${f.current}|${f.moveId}`;
  f.popAge = prev && f.popKey === key ? f.popAge + 1 : 0; f.popKey = key;
  const floor = POP.tight && f.popAge < POP.frames && !f.move?.limb ? POP.deg : POP.hard;
  const next = new Map();
  for (const [name, bone] of Object.entries(f.bones)) {
    if (POP_SKIP.test(name)) continue;
    const q = bone.quaternion, was = prev?.get(name);
    if (was) {
      const angle = was.q.angleTo(q), allowed = Math.max(floor, was.step * POP.grow);
      if (angle > allowed) { _popTo.copy(q); q.copy(was.q).slerp(_popTo, allowed / angle); bone.updateMatrix(); }
    }
    next.set(name, { q: q.clone(), step: was ? was.q.angleTo(q) : 0 });
  }
  f.popPrev = next;
  f.bones.Hips.updateMatrixWorld(true);
}
// Self-collision: a glove the clip or the guard leaves inside the fighter's own chest, belly, head or neck (a lead hook's forearm
// across the chest, an uppercut's hand through the ribs) is brought out to the skin by the hand's IK chain, with the radii scaled
// by bulk like the hurtboxes (a heavy chest is thicker). A strike in flight keeps its arm: its timing was tuned to its clip.
function pushSelf(f) {
  if (!CONTACT.self || f.ragdoll || f.down || f.ground || opponentOf(f).ground) return;
  let moved = false;
  for (const limb of ['LeftHand', 'RightHand']) {
    if (f.move?.limb && (!f.hitDone || f.pin?.move === f.move)) continue;
    const S = strikerPosition(f, limb, _stopS);
    let best = STOP.slack, out = null;
    for (const box of BODY_BOXES) {
      hurtboxEnds(f, box, _stopA, _stopB);
      const radius = hurtboxRadius(f, box, false) + (SKIN[box.name] ?? 0) + STRIKERS[limb].r;
      const { dist } = closestSegments(S, S, _stopA, _stopB, _stopC1, _stopC2);
      if (radius - dist > best) { best = radius - dist; out = _stopC1.clone().sub(_stopC2); }
    }
    if (!out || out.lengthSq() < 1e-10) continue;
    out.normalize().multiplyScalar(best);
    fistIK(f, limb, HAND_CHAINS[limb].map(n => f.bones[n]), S.clone().add(out), 1);
    f.obj.updateMatrixWorld(true);
    moved = true;
  }
  if (moved) retarget(f.retargeter);
}
const LIMB_FENCE = 0.02; // a hand or foot stays this far inside the fence line
function stopLimb(att) {
  const pin = att.pin, mv = att.move;
  if (!pin) return;
  if (!CONTACT.stop || mv !== pin.move || !mv.limb || att.ko || att.ragdoll) { att.pin = null; return; }
  const def = pin.def, limb = mv.limb;
  const chain = HAND_CHAINS[limb] ?? FOOT_CHAINS[limb] ?? ELBOW_CHAINS[limb];
  if (!chain) return;
  att.obj.updateMatrixWorld(true);
  const S = strikerPosition(att, limb, _stopS);
  hurtboxEnds(def, pin.box, _stopA, _stopB);
  const radius = hurtboxRadius(def, pin.box, def.blocking) + (SKIN[pin.box.name] ?? 0) + STRIKERS[limb].r;
  const { dist } = closestSegments(S, S, _stopA, _stopB, _stopC1, _stopC2);
  if (radius - dist <= -STOP.near) { pin.n = 0; return; }
  const bones = chain.map(n => att.bones[n]);
  for (let pass = 0; pass < STOP.passes; pass++) {
    const skin = skinDepth(att, limb, def, pin.box.name, _stopA, _stopB);
    if (!skin || skin.depth <= STOP.touch) { if (!pass) pin.n = 0; return; }
    if (!pin.out) pin.out = skin.out.clone();
    else skin.out.copy(pin.out);
    const out = skin.out.multiplyScalar(skin.depth - STOP.touch);
    const weight = pass ? 1 : Math.min(1, (pin.n = (pin.n ?? 0) + 1) / STOP.ramp);
    if (HAND_CHAINS[limb]) fistIK(att, limb, bones, strikerPosition(att, limb, _stopS).add(out), weight);
    else twoBoneIK(bones[0], bones[1], bones[2], bones[2].getWorldPosition(V()).add(out), weight, DOWN);
    att.obj.updateMatrixWorld(true);
    retarget(att.retargeter);
  }
}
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

// Chance per second that the CPU steps in on a whiffed strike (25% a frame at 60 fps, so the same at 60 fps, but the
// same at every frame rate: it is a rate, not a roll per frame).
const WHIFF_PUNISH_RATE = -60 * Math.log(0.75);
// A punch or kick lands from a little past its reach (measured: reach + 0.04 to 0.1 m), so the CPU swings from there.
// It stands off at FIGHT_GAP (or the move's reach if that is farther), and after two strikes in a row backs off half the time.
const CPU_LAND_SLACK = 0.06, CPU_RESET = { after: 2, chance: 0.5 };
// Elbows, knees and the short punches are clinch work: the CPU throws them only while a clinch lasts.
const CPU_CLINCH_MOVES = ['jab', 'cross', 'hook', 'rearHook', 'uppercut', 'bodyHook', 'leadElbow', 'rearElbow', 'knee', 'leadKnee'];
const CPU_OPEN_MOVES = ['jab', 'jab', 'jab', 'bodyJab', 'cross', 'cross', 'bodyCross', 'hook', 'rearHook', 'overhand',
  'thighKick', 'calfKick', 'calfKick', 'bodyKick', 'frontKick', 'headKick', 'spinKick'];

function cpuThink(cpu, you, dt) {
  cpu.think -= dt;
  const d = cpu.root.position.distanceTo(you.root.position);
  const clinching = simTime < clinchUntil;
  if (cpu.counter) return; // committed: a counter in progress is not interrupted by a new idea (that left the read strike voided for nothing)
  // Counter: step into a missed strike while it's still overextended and punish it.
  if (practice !== 'still' && practice !== 'retreat' && you.whiff && you.move && !cpu.move) {
    cpu.intent = 'in';
    if (d < reachOf(cpu, MOVES.cross) && Math.random() < 1 - Math.exp(-WHIFF_PUNISH_RATE * dt)) startMove(cpu, Math.random() < 0.6 ? 'cross' : 'jab');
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
  if (cpu.intent === 'in' && d <= (cpu.standAt ?? 0)) cpu.intent = 'stay'; // arrived: don't walk on to the next think
  if (cpu.think > 0) return;
  cpu.think = 0.3 + Math.random() * 0.45;
  if (!clinching && cpu.streak >= CPU_RESET.after && Math.random() < CPU_RESET.chance) { cpu.streak = 0; cpu.intent = 'out'; return; } // reset after a combo
  // Follow a landed shot with another, like a real combination.
  if (cpu.lastHit && cpu.lastHit !== cpu.comboFrom && !cpu.move && Math.random() < 0.5) {
    cpu.comboFrom = cpu.lastHit;
    const follow = ['cross', 'hook', 'rearHook', 'bodyHook', 'uppercut', 'thighKick'][Math.random() * 6 | 0];
    if (d < reachOf(cpu, MOVES[follow]) + CPU_LAND_SLACK) { startMove(cpu, follow); cpu.intent = 'stay'; cpu.streak = (cpu.streak ?? 0) + 1; return; }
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
  // (Only when it can pay and is off cooldown: otherwise it gets on with striking instead of wasting the think.)
  if (d < CPU_TD_RANGE && ready(cpu, 'takedown') && !cpu.exhausted && cpu.stamina > COST.takedown && Math.random() < 0.04 + 0.3 * (1 - you.stamina / you.staminaCap)) { attemptTakedown(cpu, you); return; }
  // Weighted like real MMA striking: mostly jabs and head punches, then leg kicks, body work, and the
  // occasional big kick. Elbows, knees and the short punches only during a clinch.
  const options = clinching ? CPU_CLINCH_MOVES : CPU_OPEN_MOVES;
  const pick = options[Math.random() * options.length | 0];
  const reach = reachOf(cpu, MOVES[pick]);
  cpu.standAt = Math.max(clinching ? MIN_GAP + 0.05 : FIGHT_GAP, reach - 0.05);
  cpu.intent = d > cpu.standAt ? 'in' : Math.random() < 0.15 ? 'out' : Math.random() < 0.2 ? 'circle' : 'stay';
  const swing = d < reach + CPU_LAND_SLACK && Math.random() < 0.8;
  if (swing) { startMove(cpu, pick); if (cpu.intent === 'in') cpu.intent = 'stay'; }
  cpu.streak = swing ? (cpu.streak ?? 0) + 1 : 0;
}

// Practice dummy: holds its spot and does only the chosen defense, so spacing and timing decide the outcome.
function practiceThink(cpu, you) {
  cpu.intent = practice === 'retreat' ? 'out' : 'stay'; // 'retreat' is for the strike harness (not on the P cycle): walks backward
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
  f.shorts?.tick(dt); // game time for the weighted hem (slow motion slows its swing, hit-stop holds it)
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
    if (input) { const K = input === true ? keys : input; if (K.has('Space') && cancellable(f)) f.move = null; /* the guard cuts the recovery */ mz = (K.has('KeyW') ? 1 : 0) - (K.has('KeyS') ? 1 : 0); mx = (K.has('KeyA') ? 1 : 0) - (K.has('KeyD') ? 1 : 0); f.blocking = K.has('Space') && guarding(f); f.guard = K.has('ShiftLeft') || K.has('ShiftRight') ? 'body' : 'high'; }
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
  if (mz > 0 && dist < walkStop(simTime < clinchUntil)) mz = 0;
  f.locomotion = !f.move && !f.dodge && !f.check && !f.blocking && !f.ko && !locked && (mz || mx)
    ? (Math.abs(mz) >= Math.abs(mx) ? (mz > 0 ? 'stepFwd' : 'stepBack') : (mx > 0 ? 'stepLeft' : 'stepRight'))
    : null;
  if (f.down) updateDown(f, dt);
  if (f.ground?.top === f) updateGround(f.ground, dt);
  const wantsSprint = !opp.down && (input ? (input === true ? keys : input).has('ShiftLeft') || (input === true ? keys : input).has('ShiftRight') : f.intent === 'in' && dist > 2.5);
  f.sprinting = !!f.locomotion && wantsSprint && !f.exhausted && f.stamina > 0;
  if (f.sprinting) f.locomotion = RUN_OF[f.locomotion];
  if (!f.sprinting && (f.locomotion === 'stepLeft' || f.locomotion === 'stepRight')) {
    f.sideStyle ??= Math.random() < footwork.circle; // one style for the whole burst, so a held A or D never swaps clips mid-step
    if (f.sideStyle) f.locomotion = f.locomotion === 'stepLeft' ? 'circleLeft' : 'circleRight';
  } else if (!f.sprinting) f.sideStyle = undefined;
  // Tired legs: steps get slower and heavier as stamina drains, not only once fully gassed.
  // Chopped legs: every clean leg kick taken slows the footwork for the rest of the fight (up to 40%).
  const legs = 1 - Math.min(0.4, f.legDamage / 50);
  const pace = legs * agility * (f.sprinting ? RUN_PACE[f.locomotion] : f.exhausted ? EXHAUSTED_PACE : WALK_PACE * (1 - 0.35 * tiredness(f)));
  updateStamina(f, dt);

  if (f.move) {
    const mv = f.move;
    f.t += dt;
    // The whoosh is part of the move: it plays SWING_LEAD before the strike lands, on the move's own clock (so it follows
    // hit-stop and slow motion), and not at all for a strike a hit knocked out of its wind-up.
    if (mv.limb && !f.swung && f.t >= mv.hit - SWING_LEAD) {
      f.swung = true;
      sfx.swing(isLegStrike(mv) ? 'kick' : 'punch');
      trace('sound', { fighter: slot(f), moveId: f.moveId, kind: 'swing', at: f.t });
    }
    if (mv.grabAt !== undefined && !mv.grabbed && f.t >= mv.grabAt) { mv.grabbed = true; grabContact(); }
    if (mv.slam && !f.hitDone && f.t >= mv.slam) {
      f.hitDone = true;
      const hp0 = f.hp;
      f.hp = Math.max(0, f.hp - mv.dmg);
      tally('damage', mv.attacker, hp0 - f.hp);
      // The slam: the body lands, the fight stops for a beat, the word goes up.
      spark(f.bones.Hips.getWorldPosition(V()), false, 1); sfx.fall(4); sfx.crowdSwell(0.9); shake = 0.14; hitStop = Math.max(hitStop, HIT_STOP.heavy);
      emit('takedown');
      flash('TAKEDOWN!');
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
  if (variety.on || f.restAlias) restVariety(f);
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
  applyInertia(f, dt);
  const moved = V(), objRotation = f.obj.getWorldQuaternion(new THREE.Quaternion());
  LOCO.forEach((k, i) => {
    const a = f.actions[k], w = a.getEffectiveWeight();
    if (!a.isRunning() || w <= 0) return;
    const [dx, dz] = travelBetween(f.travel[k], before[i], a.time);
    moved.add(V(dx, 0, dz).applyQuaternion(objRotation).multiplyScalar(w));
  });
  // feel.stride: a punch or an elbow thrown with W, A or D held keeps the player moving that way, eased in and out so it carries
  // momentum; the planted feet step to keep up (applyPosture). Not back: S is also the body-shot key, and drifting away would pull
  // the body shot out of reach. Kicks and knees stand still: they need the legs.
  const sz = Math.max(mz, 0), striding = feel.stride && input && armStrike(f.move) && (sz || mx);
  if (striding || f.drift) {
    const want = striding ? V(mx, 0, sz).normalize().applyQuaternion(f.root.quaternion).multiplyScalar(STRIDE.speed * legs * agility * (f.exhausted ? 0.5 : 1)) : V();
    f.drift = (f.drift ?? V()).lerp(want, 1 - Math.exp(-STRIDE.ease * dt));
    moved.addScaledVector(f.drift, dt);
    if (!striding && f.drift.lengthSq() < 1e-6) f.drift = null;
  }
  // Near the fence, steps that would push into it are turned along it and angled back toward the centre,
  // so circling (A/D) slides you off the cage and out of the corner instead of pinning you there.
  // "Into the fence" is the normal of the flat the fighter is nearest to.
  const nrm = nearestNormal(f.root.position.x, f.root.position.z);
  const radial = V(nrm[0], 0, nrm[1]);
  const r0 = f.root.position.x * nrm[0] + f.root.position.z * nrm[1]; // how far out along that flat
  if (r0 > LIMIT - FENCE_ZONE && moved.lengthSq() > 0 && f.locomotion && f.locomotion !== 'stepFwd' && f.locomotion !== 'runFwd') {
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
  const carry = f.koFall?.carry; // the knockout shot drags the body on; whatever speed is left goes to the ragdoll
  if (carry) { f.root.position.addScaledVector(carry, (1 - Math.exp(-KO_FALL.carry * dt)) / KO_FALL.carry); carry.multiplyScalar(Math.exp(-KO_FALL.carry * dt)); }
  f.vel.copy(moved).divideScalar(Math.max(dt, 1e-4));
  f.velAvg.lerp(f.vel, 1 - Math.exp(-dt / VEL_AVG));
  keepInside(f.root.position, FENCE, ROOT_MARGIN);
  // The feet reach past the root (a back step plants ~0.4 m behind) and the head leans: push the whole fighter
  // along the flat if a foot crosses, or the head goes more than HEAD_LEAN past the fence.
  if (!f.move?.locked || f.koFall) {
    f.root.updateMatrixWorld(true);
    const shift = bodyInside([[f, 'LeftFoot', FOOT_MARGIN], [f, 'RightFoot', FOOT_MARGIN], [f, 'Head', -HEAD_LEAN]]);
    f.root.position.x += shift.x; f.root.position.z += shift.z;
  }
}

// The shift (x, z) that brings each listed bone ([fighter, bone, margin]) to its margin from the fence (d(p) >= margin),
// one after another so a slide along one flat keeps what the last one fixed.
const _mv = { x: 0, z: 0 }, _pt = { x: 0, z: 0 };
function bodyInside(points) {
  let sx = 0, sz = 0;
  for (const [f, bone, margin] of points) {
    const p = f.bones[bone].getWorldPosition(V());
    _pt.x = p.x + sx; _pt.z = p.z + sz;
    keepInside(_pt, FENCE, margin, _mv);
    sx += _mv.x; sz += _mv.z;
  }
  return { x: sx, z: sz };
}

// A knocked down or knocked out fighter plays a lying clip whose body reaches a metre or more from the root (the head
// falls back past the fence at the cage). Whatever bone would go through the fence is taken back by moving the whole
// fighter along the flat (the fall slides along the fence instead of through it); nothing moves when there is room.
// Runs after the pose each frame, so it sees the bones as they are drawn. The ragdoll collides with the fence itself.
const LYING_BONES = ['Hips', 'Spine2', 'Head', 'HeadTop_End', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
const LYING_MARGIN = 0.08; // a bone keeps its own thickness off the fence line
function keepLyingInside(f) {
  if (f.ragdoll || f.pair || f.ground || f.poseBlend || !(f.koFall || f.ko || f.down)) return; // (a takedown, the ground game and a pose blend place the body themselves)
  f.root.updateMatrixWorld(true);
  let sx = 0, sz = 0;
  for (const name of LYING_BONES) {
    const bone = f.bones[name];
    if (!bone) continue;
    const p = bone.getWorldPosition(V());
    _pt.x = p.x + sx; _pt.z = p.z + sz;
    keepInCage(_pt, FENCE, LYING_MARGIN, _mv);
    sx += _mv.x; sz += _mv.z;
  }
  if (sx === 0 && sz === 0) return;
  f.root.position.x += sx; f.root.position.z += sz;
  f.root.updateMatrixWorld(true);
}

// The winner of a knockout gives way to the falling body instead of standing in it: whatever part of his (hips, chest,
// head, feet) the body overlaps pushes him away from it (slides, rate limited), never past the fence.
const YIELD_BONES = [['Hips', 0.26], ['Spine2', 0.22], ['Head', 0.14], ['LeftFoot', 0.13], ['RightFoot', 0.13]];
function yieldToBody(f, loser, dt) {
  if (!loser.ragdoll || f.ko || f.down || f.ragdoll) return;
  let mx = 0, mz = 0, deepest = 0;
  for (const [name, radius] of YIELD_BONES) {
    const at = f.bones[name].getWorldPosition(V());
    for (const q of Object.values(loser.ragdoll.p)) {
      if (q.pos.y > FLOOR + 1.9) continue;
      const dx = at.x - q.pos.x, dz = at.z - q.pos.z, d = Math.hypot(dx, dz), over = radius + q.r - d;
      if (over <= deepest || d <= 1e-6) continue;
      deepest = over;
      // A bone right on top of a point (a winner's foot in the win pose over the fallen body's foot) has no usable direction
      // from that point: push away from the fallen body's hips instead, or the pushes flip toward and away from the body.
      let ux = dx / d, uz = dz / d;
      const hips = loser.ragdoll.p.Hips;
      if (d < 0.05 && hips) { const hx = at.x - hips.pos.x, hz = at.z - hips.pos.z, hd = Math.hypot(hx, hz); if (hd > 1e-6) { ux = hx / hd; uz = hz / hd; } }
      mx = ux * over; mz = uz * over;
    }
  }
  if (deepest < 1e-6) return;
  const k = Math.min(1, KO_FALL.shove * dt / deepest);
  f.root.position.x += mx * k; f.root.position.z += mz * k;
  keepInside(f.root.position, FENCE, ROOT_MARGIN);
}

// During a takedown the hips travel with the clip (root motion), so the root clamp above cannot see them. Here the
// pair is kept inside as one body: whatever the hips, feet, head or hands of either fighter would take past the fence is
// taken off both roots (the same keepInCage clamp as a knockdown, flats and padded posts), so the travel stops at the
// flat, the victim ends lying against the fence, and the two stay lined up. The stand-up and the get-up that follow
// (a locked clip the root clamp skips) are kept inside the same way, each fighter on his own. It runs after the pose is
// final (the hand IK, the ground hold's heave and the ground and pound move bones after the clip); the victim lies head
// toward the fence. The hips and feet stay inside; the head and the hands may lean GRAPPLE_LEAN over the line.
// Nothing moves when there is room.
const GRAPPLE_LEAN = 0.05;
const GRAPPLE_BONES = [['Hips', HIP_MARGIN], ['LeftFoot', GRAPPLE_FOOT_MARGIN], ['RightFoot', GRAPPLE_FOOT_MARGIN], ['LeftToeBase', 0], ['RightToeBase', 0],
  ...['Head', 'HeadTop_End', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand'].map(name => [name, -GRAPPLE_LEAN])];
function slideInside(group) {
  let sx = 0, sz = 0;
  for (let pass = 0; pass < 2; pass++) { // (the second pass settles what the first one's later bones moved at a post)
    for (const f of group) {
      for (const [name, margin] of GRAPPLE_BONES) {
        const p = f.bones[name].getWorldPosition(V());
        _pt.x = p.x + sx; _pt.z = p.z + sz;
        keepInCage(_pt, FENCE, margin, _mv);
        sx += _mv.x; sz += _mv.z;
      }
    }
  }
  if (sx === 0 && sz === 0) return;
  for (const f of group) {
    f.root.position.x += sx; f.root.position.z += sz;
    for (const key of ['from', 'to']) if (f.pair) { f.pair[key].x += sx; f.pair[key].z += sz; }
    if (f.poseBlend) { f.poseBlend.from.hips.x += sx; f.poseBlend.from.hips.z += sz; } // the blend starts from where the hips were
    f.root.updateMatrixWorld(true);
  }
}
function pairFence(a, b) {
  if (a.move?.paired && b.move?.paired && a.pair && b.pair) return slideInside([a, b]);
  for (const f of [a, b]) if (f.move?.upright && !f.ko && !f.ragdoll) slideInside([f]);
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
// Where a strike is aimed, in metres toward the attacker from the target bone (strikePoint). A kick brings the ankle
// there (joint). A punch or an elbow (punch) goes in deeper, and the fist, not the wrist, is what is brought there, so a
// hand the clip holds pointing up or sideways (an uppercut, a hook, a cross at close range) still ends on the target
// instead of only its wrist. up: a head punch aims that much above the base of the skull, at the face.
const AIM = { joint: 0.08, punch: 0.05, up: 0.05 };
// Two-bone IK that puts the fist (the striker sphere), not the wrist, on `goal`. The hand's direction depends on the
// arm's own pose, so the wrist-to-fist offset is learned from a full-weight solve first, which is then undone.
const _qFirst = new THREE.Quaternion(), _qSecond = new THREE.Quaternion();
function fistIK(f, limb, [upper, lower, wrist], goal, weight) {
  if (weight <= 0.001) return;
  _qFirst.copy(upper.quaternion); _qSecond.copy(lower.quaternion);
  const offset = () => strikerPosition(f, limb, V()).sub(wrist.getWorldPosition(V()));
  twoBoneIK(upper, lower, wrist, goal.clone().sub(offset()), 1, DOWN);
  const learned = offset();
  upper.quaternion.copy(_qFirst); lower.quaternion.copy(_qSecond); upper.updateMatrixWorld(true);
  twoBoneIK(upper, lower, wrist, goal.clone().sub(learned), weight, DOWN);
}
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
  // The winner's celebration is the win clip as authored: the fight stance's squared chest, guard hands and elbow tuck
  // are for fighting, and over a victory pose they drive the gloves back into the face and the arms through the chest.
  const celebrating = over && f.won && !mv;
  f.squareWeight = free ? fade(f.squareWeight, !mv?.limb && !celebrating) : f.koFall ? fade(f.squareWeight, false) : 0;
  // Footwork clips step along the clip's own forward, so the hips stay in the clip's stance while stepping.
  f.hipSquare = free ? fade(f.hipSquare, !mv?.limb && !f.locomotion && !celebrating) : 0;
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
  // Each stepping foot adds its own share, which fades out as it lands: taken from the first stepping foot only, the other foot's
  // half-done step came in whole the frame the first one landed (a 3.9 cm hip snap as a front kick's feet stepped back in, clip harness).
  if (f.feet.left.step || f.feet.right.step) {
    const was = B.Hips.getWorldPosition(V()), hips = was.clone();
    let turn = 0;
    for (const [stepping, standing, sign] of [[f.feet.left, f.feet.right, 1], [f.feet.right, f.feet.left, -1]]) {
      if (!stepping.step) continue;
      const s = Math.sin(Math.PI * Math.min(1, stepping.step.t)) * w;
      const shift = standing.foot.getWorldPosition(V()).sub(was).setY(0), len = shift.length();
      if (len > 1e-3) hips.addScaledVector(shift, (Math.min(0.035, len) / len) * s);
      hips.y += 0.018 * s;
      turn += sign * 0.07 * s;
    }
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hips));
    B.Hips.updateMatrixWorld(true);
    rotateWorld(B.Spine1, qTmp.setFromAxisAngle(UP, turn));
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

// ---------- Takedown defence: an exchange, not a cut ----------
// A shot that is defended (the decision at the start, or the defender's Space during it: defendShot) hands both fighters over from
// the paired clips at the pose they are in (pose blend and inertia, never a cut) to a short procedural exchange on top of the stance:
// the defender sprawls (early) or turns into a whizzer (late): hips thrown back and down, feet kept where they were and spread, the
// back folding over the shooter, hands on his back; the shooter's drive carries on a moment, then he is stuffed: hips pushed back,
// head down, hands sliding off the thighs. Then both reset to distance.
const DEFENCE = { early: 0.28, drive: 0.06, sprawl: 1.0, whizzer: 0.9, stuffed: 1.0, blend: 0.5 };
const DEFENCE_SHAPE = { // back/down: metres the hips go; fold: the back's forward lean (rad); side: hips sideways; twist: spine turn (rad); spread: feet apart
  sprawl: { back: 0.3, down: 0.24, fold: 0.7, side: 0, twist: 0, spread: 0.12 },
  whizzer: { back: 0.14, down: 0.1, fold: 0.4, side: 0.14, twist: 0.5, spread: 0.08 },
  stuffed: { back: 0.2, down: 0.12, fold: 0.6, side: 0, twist: 0, spread: 0.05 },
};
let defenceSeq = 0;
function startDefence(f, other, kind, move, away, root) {
  const from = snapshotPose(f);
  f.pair = null;
  if (root) {
    const hips = f.bones.Hips.getWorldPosition(V());
    f.root.position.set(hips.x, FLOOR, hips.z);
    fence(f.root.position, 0);
  }
  f.pair = { from: f.root.position.clone(), to: fence(f.root.position.clone().addScaledVector(away, DEFENCE_SHAPE[kind].back), 0.1), yaw: f.root.rotation.y, t: 0, dur: 0.55, release: true, turn: true };
  const id = ++defenceSeq;
  setMove(f, { ...move, locked: true, immune: true, turn: true, defenceId: id }, 0);
  f.poseBlend = { from, t: 0, dur: DEFENCE.blend };
  const left = V(away.z, 0, -away.x);
  f.defence = { id, kind, t: 0, away: away.clone(), side: Math.sign(left.dot(V().subVectors(other.root.position, f.root.position))) || 1 };
}
const resetStance = f => { f.move = null; f.defence = null; const from = snapshotPose(f); play(f, 'idle', true, 1, 0); f.poseBlend = { from, t: 0, dur: POSE_BLEND * 0.6 }; };
function startSprawl(def, att, kind) {
  const away = V().subVectors(def.root.position, att.root.position).setY(0).normalize();
  startDefence(def, att, kind, { anim: 'idle', speed: 1, dur: kind === 'sprawl' ? DEFENCE.sprawl : DEFENCE.whizzer, onEnd: resetStance }, away, true);
  emit('takedownDefended', { sprawled: kind === 'sprawl' });
  if (def === fighters[0] || att === fighters[0]) flash(kind === 'sprawl' ? 'SPRAWL!' : 'PUSHED OFF!');
  sfx.hit('body', 0.8); shake = Math.max(shake, 0.07); // no hit-stop: the frozen frames would show the old clip's hips under the new root
}
function startStuffed(att, def) {
  const away = V().subVectors(att.root.position, def.root.position).setY(0).normalize();
  startDefence(att, def, 'stuffed', { anim: 'hitBody', dur: DEFENCE.stuffed, onEnd: resetStance }, away, true);
  att.stamina = Math.max(0, att.stamina - TD_STUFFED);
}
// Converts a shot in progress into the defended exchange now; false when there is no shot to defend. With the switch off it is the
// old cut (shovedOff and defends), kept so the two can be compared.
function defendShot(def, att) {
  if (!att.move?.tdPair || !def.move?.paired || def.hitDone || att.move.defended) return false;
  att.move.defended = true;
  if (!ALIVE.defence) { shovedOff(att, def); defends(def, false); return true; }
  const since = simTime - (att.shotAt ?? simTime);
  startSprawl(def, att, since < DEFENCE.early ? 'sprawl' : 'whizzer');
  att.move.dur = att.t + DEFENCE.drive; att.move.onEnd = f => startStuffed(f, def); // the drive carries on a moment
  def.stamina = Math.max(0, def.stamina - 8);
  return true;
}
// The defender's Space during a shot (before the lift) defends it, most of the time.
function tryDefendShot(def) {
  if (!ALIVE.defence || def.down || def.ko) return;
  if (def.stamina > 8 && Math.random() < 0.9) defendShot(def, opponentOf(def));
}
function defenceMotion(f, opp, dt, forward) {
  const d = f.defence;
  if (!d || !ALIVE.defence) return;
  if (f.move?.defenceId !== d.id) { f.defence = null; return; }
  d.t += dt;
  const dur = f.move.dur, shape = DEFENCE_SHAPE[d.kind];
  const k = smoothstep(d.t / 0.22, 0, 1) * (1 - smoothstep((d.t - (dur - 0.32)) / 0.32, 0, 1)); // in, hold, out
  if (k <= 0.001) return;
  const kHands = smoothstep(d.t / 0.5, 0, 1) * (1 - smoothstep((d.t - (dur - 0.4)) / 0.4, 0, 1)); // the hands arrive more slowly than the hips go
  const B = f.bones, left = V(forward.z, 0, -forward.x), pitch = V().crossVectors(UP, forward).normalize();
  const feet = [B.LeftFoot, B.RightFoot].map(b => b.getWorldPosition(V()));
  const hips = B.Hips.getWorldPosition(V());
  hips.addScaledVector(d.away, shape.back * k * 0.5).addScaledVector(left, shape.side * d.side * k); hips.y -= shape.down * k;
  B.Hips.position.copy(B.Hips.parent.worldToLocal(hips.clone())); B.Hips.updateMatrixWorld(true);
  // the feet stay where the stance had them, a little further back and apart: the legs reach out as the hips go
  [['LeftUpLeg', 'LeftLeg', 'LeftFoot', 1], ['RightUpLeg', 'RightLeg', 'RightFoot', -1]].forEach(([u, l, ft, sgn], i) => {
    const goal = feet[i].clone().addScaledVector(d.away, shape.back * 0.5 * k).addScaledVector(left, sgn * shape.spread * k);
    goal.y = Math.max(goal.y, FLOOR + f.footGround);
    twoBoneIK(B[u], B[l], B[ft], goal, 1, forward);
  });
  // the back folds over the shooter
  for (const [n, share] of [['Spine', 0.3], ['Spine1', 0.35], ['Spine2', 0.35]]) rotateWorld(B[n], qTmp.setFromAxisAngle(pitch, shape.fold * share * k));
  if (shape.twist) rotateWorld(B.Spine1, qTmp.setFromAxisAngle(UP, shape.twist * d.side * k));
  // the hands: on the shooter's back (sprawl, whizzer) or sliding down his thighs (stuffed)
  const them = opp.bones.Spine2.getWorldPosition(V());
  const oLeft = V(-d.away.z, 0, d.away.x);
  for (const [limb, sgn] of [['LeftHand', 1], ['RightHand', -1]]) {
    const goal = d.kind === 'stuffed'
      ? opp.bones.Hips.getWorldPosition(V()).addScaledVector(oLeft, sgn * 0.2).addScaledVector(d.away, -0.05).add(V(0, -0.25 * k - 0.05, 0))
      : them.clone().addScaledVector(oLeft, sgn * 0.12).add(V(0, 0.08, 0));
    const chain = HAND_CHAINS[limb].map(n => B[n]), shoulder = chain[0].getWorldPosition(V());
    const reach = chain[0].getWorldPosition(V()).distanceTo(chain[1].getWorldPosition(V())) + chain[1].getWorldPosition(V()).distanceTo(chain[2].getWorldPosition(V()));
    const away = V().subVectors(goal, shoulder), far = away.length();
    if (far > reach * 0.88) goal.copy(shoulder).addScaledVector(away, (reach * 0.88) / far); // never fully straight: a straight arm flips its elbow
    fistIK(f, limb, chain, goal, 0.6 * kHands);
  }
}

// ---------- Head movement: a spring layer on top of the clips ----------
// Spring-damper angles (yaw, pitch, roll of the head and upper back, shared over Spine1, Spine2, Neck and Head) chase a target made
// of: a slow weave in stance (faster when fresh, slower when tired), a slip away from a strike aimed at the head that is winding up
// (scaled by skill: stamina), a small roll off the centre line after a combo, and a push along the force of a hit (headKick, from
// rock). Drawn on the visible body after the retarget, so none of it changes where a hit lands (the hitboxes read the hitbox rig);
// ALIVE.autoDefend draws it on the hitbox rig too, before the IK, so strikes really miss. 'turn' angles the lead shoulder when circling.
const HEAD = { k: 110, zeta: 0.7, share: { Spine1: 0.22, Spine2: 0.3, Neck: 0.3, Head: 0.18 }, slip: 0.16, after: 0.12, afterTime: 0.5, bob: 0.035, hit: 0.9, lead: 0.2 };
const HEAD_TOP = Object.keys(HEAD.share)[0]; // the top of the chain HEAD.share turns
function stepHead(f, opp, dt) {
  const h = f.head ??= { a: V(), v: V(), t: 0, after: 0, afterDir: 1, strike: false };
  h.t += dt;
  const striking = !!f.move?.limb;
  if (h.strike && !striking && ALIVE.afterThrow) { h.after = HEAD.afterTime; h.afterDir = -h.afterDir; }
  h.strike = striking;
  const fresh = f.exhausted ? 0.2 : THREE.MathUtils.clamp(f.stamina / f.staminaCap, 0.25, 1);
  const target = V(); // x: yaw, y: pitch (forward positive), z: roll
  if (!f.ko && !f.down && !f.ground && !f.defence && !f.move?.locked) {
    if (ALIVE.bob && !f.move) {
      const w = 2 * Math.PI * (0.5 + 0.9 * fresh);
      target.z += HEAD.bob * (0.5 + fresh) * Math.sin(h.t * w);
      target.y += 0.5 * HEAD.bob * Math.sin(h.t * w * 2 + 1);
      target.x += 0.4 * HEAD.bob * Math.sin(h.t * w * 0.5);
    }
    if (ALIVE.reactive && opp.move?.limb && opp.move.target === 'head' && !opp.hitDone && opp.t < opp.move.hit) {
      const lead = THREE.MathUtils.clamp(1 - (opp.move.hit - opp.t) / 0.35, 0, 1) * (f.exhausted ? 0.2 : fresh);
      const side = opp.move.limb.startsWith('Left') ? 1 : -1;
      target.z += side * HEAD.slip * lead; target.x -= side * 0.6 * HEAD.slip * lead; target.y -= 0.4 * HEAD.slip * lead;
    }
    if (h.after > 0) { h.after -= dt; const u = 1 - Math.max(0, h.after) / HEAD.afterTime; target.z += h.afterDir * HEAD.after * Math.sin(Math.PI * u); target.x -= h.afterDir * 0.5 * HEAD.after * Math.sin(Math.PI * u); }
    if (ALIVE.turn) {
      const side = { stepLeft: 1, circleLeft: 1, runLeft: 1, stepRight: -1, circleRight: -1, runRight: -1 }[f.locomotion] ?? 0;
      target.x += side * HEAD.lead; // the lead shoulder comes round to the opponent as the fighter circles
    }
  } else h.after = 0;
  const c = 2 * HEAD.zeta * Math.sqrt(HEAD.k);
  for (const a of ['x', 'y', 'z']) { h.v[a] += (HEAD.k * (target[a] - h.a[a]) - c * h.v[a]) * dt; h.a[a] += h.v[a] * dt; }
}
// A hit pushes the head and upper back along its direction, with its power; the spring brings them back.
function headKick(def, dir, amp) {
  const h = def.head ??= { a: V(), v: V(), t: 0, after: 0, afterDir: 1, strike: false };
  const forward = V(0, 0, 1).applyQuaternion(def.root.quaternion), left = V(forward.z, 0, -forward.x);
  h.v.y += dir.dot(forward) * amp * HEAD.hit * 6; h.v.z += dir.dot(left) * amp * HEAD.hit * 6; h.v.x -= dir.dot(left) * amp * HEAD.hit * 4;
}
const _hq = new THREE.Quaternion();
function applyHead(f, kit) {
  const h = f.head;
  if (!h || f.ragdoll || f.ko || f.down || f.ground || f.defence || f.intro) return;
  let bones = f.bones;
  if (kit) bones = f.kitHead ??= Object.fromEntries(Object.keys(HEAD.share).map(n => [n, f.retargeter.pairs.find(p => p.src.name.replace(/^mixamorig:?/, '') === n).dst]));
  const forward = V(0, 0, 1).applyQuaternion(f.root.quaternion), pitch = V().crossVectors(UP, forward).normalize();
  // HEAD.share runs down one chain (spine to head), so the arms and fingers under it are brought up to date once, at the end.
  for (const [n, share] of Object.entries(HEAD.share)) {
    const b = bones[n];
    rotateWorldDeferred(b, _hq.setFromAxisAngle(UP, h.a.x * share));
    rotateWorldDeferred(b, _hq.setFromAxisAngle(pitch, h.a.y * share));
    rotateWorldDeferred(b, _hq.setFromAxisAngle(forward, h.a.z * share));
  }
  bones[HEAD_TOP].updateMatrixWorld(true);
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

// Two passes, each for the CPU first and then the player (simulate). The first settles everything that decides where a
// fighter's head and body are (posture, feet, the look at the opponent, the head's rock); the second reaches the limbs
// toward them, so a strike aims at the head the other fighter really has this frame, whichever of the two throws it.
function applyPosture(f, opp, dt) {
  if (f.ragdoll) return;
  if (tracer) trace('ik', { fighter: slot(f), pass: 'posture' });
  const B = f.bones, mv = f.move;
  f.obj.updateMatrixWorld(true);
  const forward = V(0, 0, 1).applyQuaternion(f.root.quaternion);
  bodyMotion(f, opp, dt, forward);
  stancePosture(f, forward);
  dodgeMotion(f, forward);
  tiredMotion(f, forward, dt);
  rockMotion(f, 'body', dt, forward);
  defenceMotion(f, opp, dt, forward);
  if (ALIVE.autoDefend) applyHead(f, false);

  // Feet: plant and step while standing; free during grappling, getting up and knockouts. A kick or a knee frees only the leg it
  // strikes with, where the clips skate the standing foot 44 to 122 cm across the canvas (support-foot probe): it stays planted and
  // turns on its ball, the pivot of a real kick. A kick's standing foot never leaves the canvas (FootPlanter hold; stepping, it hopped
  // 8.8 cm at a head kick's impact); a knee, stepping 0.4 m into the clinch, steps it in.
  const planted = !f.ko && !mv?.locked && !f.locomotion, kicking = isLegStrike(mv) ? (mv.limb.startsWith('Left') ? 'left' : 'right') : null;
  const hold = !!kicking && mv.limb.endsWith('Foot') && !mv.travels;
  f.legAnim ??= Object.fromEntries(Object.values(LEG_BONES).flat().map(n => [n, new THREE.Quaternion()]));
  for (const n in f.legAnim) f.legAnim[n].copy(B[n].quaternion); // the clip's legs, for inertia (recordInertia)
  f.feet.left.update(dt, planted && kicking !== 'left', f.feet.right, forward, hold && kicking === 'right');
  f.feet.right.update(dt, planted && kicking !== 'right', f.feet.left, forward, hold && kicking === 'left');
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
}

function applyLimbs(f, opp, dt) {
  if (f.ragdoll) return;
  if (tracer) trace('ik', { fighter: slot(f), pass: 'limbs' });
  const B = f.bones, mv = f.move;
  const forward = V(0, 0, 1).applyQuaternion(f.root.quaternion);

  // Strikes: pull the fist/foot onto the target around the moment of impact.
  if (mv?.limb && !opp.ko) {
    const w = Math.exp(-(((f.t - mv.hit) / (0.13 * STRIKE_SPEED / (mv.clipSpeed ?? STRIKE_SPEED))) ** 2)); // a faster punch (PUNCH_SPEED) pulls over a shorter window
    // The strike commits to where the target was AIM_COMMIT before impact, so a late slip makes it miss.
    let target = f.aimPoint;
    const fist = !!HAND_CHAINS[mv.limb], punch = fist || !!ELBOW_CHAINS[mv.limb];
    if (!target) {
      target = strikePoint(mv, opp);
      target.addScaledVector(V().subVectors(f.root.position, opp.root.position).setY(0).normalize(), punch ? AIM.punch : AIM.joint);
      if (punch && mv.target === 'head') target.y += AIM.up;
      // Leg kicks keep tracking: the target leg barely moves unless it's lifted to check, and then
      // the kick should land on that shin rather than whiff.
      if (f.t >= mv.hit - AIM_COMMIT && mv.target !== 'leg') { f.aimPoint = target; f.aimRoot = opp.root.position.clone(); }
    } else if (punch && f.aimRoot) {
      // The aim is where the head was when it committed, but a target that has walked backward since (its feet, not a slip or a
      // lean of the body) is followed: the punch goes to where the head has got to along the line, so a retreating step does not
      // make it miss. A slip, a duck or a pull back moves the bones, not the root, and still beats it.
      const line = V().subVectors(opp.root.position, f.root.position).setY(0).normalize();
      const back = V().subVectors(opp.root.position, f.aimRoot).setY(0).dot(line);
      if (back > 0) target = target.clone().addScaledVector(line, back);
    }
    const chain = HAND_CHAINS[mv.limb] ?? FOOT_CHAINS[mv.limb] ?? ELBOW_CHAINS[mv.limb]; // knees: the clip drives them
    if (fist) fistIK(f, mv.limb, chain.map(n => B[n]), target, w);
    else if (chain) twoBoneIK(...chain.map(n => B[n]), target, w, mv.limb.endsWith('Foot') ? forward : DOWN);
  }

  // Guard: high guard covers the face along the line to the attacker; body guard (Space+Shift) brings the
  // gloves down in front of the stomach with the elbows tucked over the ribs.
  f.guardWeight = THREE.MathUtils.clamp((f.guardWeight ?? 0) + (f.blocking && guarding(f) ? dt : -dt) * 10, 0, 1);
  // The resting guard and elbow tuck ease back in after a strike or hit reaction instead of snapping on.
  f.restWeight = THREE.MathUtils.clamp((f.restWeight ?? 1) + (mv ? -dt * 30 : dt * 5), 0, 1);
  const rest = smoothstep(f.restWeight, 0, 1);
  const relaxed = POSTURE.guard * f.squareWeight * (1 - f.guardWeight) * (1 - 0.6 * tiredness(f)) * rest; // tired hands sag (tiredMotion)
  const tiredGuard = POSTURE.guard * (1 - f.guardWeight) * (1 - 0.6 * tiredness(f));
  // feel.guard: the resting guard is off through any strike (the body turns into it), so through a punch or an elbow the other
  // hand is held up at the same spot by its own weight (f.offGuard). It takes over from the resting guard without a dip, and each
  // hand eases on its own, so after a jab-cross the jab hand comes back to the chin as the cross goes out.
  // The punching hand lets go at once (inertia carries it from the guard), or the guard would pull it back off the target.
  const punching = armStrike(mv) ? (mv.limb.startsWith('Left') ? 'Left' : 'Right') : null;
  const offHand = feel.guard && punching ? (punching === 'Left' ? 'Right' : 'Left') : null;
  const og = f.offGuard ??= { Left: 0, Right: 0 };
  for (const s of ['Left', 'Right']) og[s] = s === offHand ? Math.min(1, Math.max(og[s], f.lastRelaxed ?? 0) + dt * 10) : s === punching ? 0 : Math.max(0, og[s] - dt * 3);
  f.lastRelaxed = relaxed;
  if (relaxed > 0.001 || og.Left > 0.001 || og.Right > 0.001) {
    const head = B.Head.getWorldPosition(V());
    const toOpp = opp.bones.Head.getWorldPosition(V()).sub(head).setY(0).normalize();
    const side = V().crossVectors(UP, toOpp).normalize();
    for (const [s, k] of [['Left', 1], ['Right', -1]]) {
      const g = RELAXED_GUARD[s], at = head.clone().addScaledVector(toOpp, g.forward).addScaledVector(side, g.apart * k).setY(head.y - g.drop);
      if (relaxed > 0.001) twoBoneIK(B[`${s}Arm`], B[`${s}ForeArm`], B[`${s}Hand`], at, relaxed, DOWN);
      const w = tiredGuard * smoothstep(og[s], 0, 1);
      if (w > 0.001) twoBoneIK(B[`${s}Arm`], B[`${s}ForeArm`], B[`${s}Hand`], at, w, DOWN);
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

  // Double-leg: hands reach for and hold the opponent's thighs through the slam (they follow the legs down, then let go).
  if (mv?.grab) {
    const k = f.t / (mv.partner.tds[mv.tdPair].impact / TD_SPEED);
    const w = 0.9 * smoothstep(k, 0.1, 0.45) * (1 - smoothstep(k, 1.0, 1.3));
    const P = mv.partner.bones;
    twoBoneIK(B.LeftArm, B.LeftForeArm, B.LeftHand, midpoint(P.RightUpLeg, P.RightLeg), w, DOWN);
    twoBoneIK(B.RightArm, B.RightForeArm, B.RightHand, midpoint(P.LeftUpLeg, P.LeftLeg), w, DOWN);
  }

  // The held ground pose never goes dead: both breathe, and the pair always works against each other. The bottom
  // fighter bucks and tries to turn even when nobody mashes (GROUND_WORK), the top rides it, and the harder anyone
  // mashes Space (G.shake) the more the pair heaves. Rolls on top of the frozen clip.
  if (f.ground && f.move?.dur === Infinity) {
    const G = f.ground, top = G.top === f, k = Math.max(G.shake ?? 0, top ? GROUND_WORK.top : GROUND_WORK.bottom), ph = top ? 0 : 1.7;
    const fwd = V().subVectors(G.bottom.root.position, G.top.root.position).setY(0).normalize();
    const across = V().crossVectors(UP, fwd).normalize();
    const breathe = Math.sin(G.t * 2.6 + ph) * GROUND_WORK.breathe, heave = Math.sin(G.t * GROUND_WORK.rate + ph) * GROUND_WORK.heave * k;
    rotateWorld(B.Spine, qTmp.setFromAxisAngle(across, breathe + heave * 0.6));
    rotateWorld(B.Spine2, qTmp.setFromAxisAngle(across, breathe * 0.8 + heave * 0.6));
    rotateWorld(B.Hips, qTmp.setFromAxisAngle(fwd, heave * (top ? 0.5 : 1)));
    if (!top) { rotateWorld(B.Head, qTmp.setFromAxisAngle(across, -0.1 * k)); }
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
    // Each hand has its own weight and path, so no fist ever jumps: it eases in to the cocked fist before its first punch, stays
    // cocked between its punches while the other hand throws, and eases out after its last one. The fist rides a shell about the
    // shoulder (see sweepFist), never cutting through it, where the arm has no steady direction to fold along.
    const head = f.ground.bottom.bones.Head.getWorldPosition(V()), chest = V().addVectors(B.LeftArm.getWorldPosition(V()), B.RightArm.getWorldPosition(V())).multiplyScalar(0.5);
    const back = V().subVectors(chest, head).setY(0).normalize();
    for (const s of ['Right', 'Left']) {
      const mine = []; for (let n = s === 'Left' ? 1 : 0; n < GNP.punches; n += 2) mine.push(n);
      const first = mine[0], final = mine[mine.length - 1];
      const i = mine.find(n => burst.t < GNP.every * (n + GNP.pull)) ?? final, u = burst.t / GNP.every - i;
      // A hand eases in before its first punch (the first hand to go has no time, and starts from the held pose), and eases out from the landing of its last.
      const from = GNP.every * (first - GNP.lead), landed = GNP.every * (final + GNP.land);
      const wh = (from < 0 ? 1 : smoothstep(burst.t, from, from + GNP.ease)) * (1 - smoothstep(burst.t, landed, Math.min(landed + GNP.out, whole)));
      if (wh <= 0) continue;
      const p = THREE.MathUtils.clamp(u, 0, GNP.pull), shoulder = B[`${s}Arm`].getWorldPosition(V()), elbow = B[`${s}ForeArm`].getWorldPosition(V()), hand = B[`${s}Hand`].getWorldPosition(V());
      const out = V().subVectors(shoulder, chest).setY(0).normalize(), arm = shoulder.distanceTo(elbow) + elbow.distanceTo(hand);
      const cock = shoulder.clone().addScaledVector(UP, GNP.cock).addScaledVector(out, GNP.cockOut).addScaledVector(back, 0.1);
      const reach = p < GNP.land ? smoothstep(p, 0, GNP.land) : 1 - smoothstep(p, GNP.land, GNP.pull);
      // The fist's weight blends where it is held with where it is going, not the two arm poses, so the arm follows one smooth path.
      const aim = sweepFist(shoulder, hand, sweepFist(shoulder, from < 0 && i === first && p < GNP.land ? hand : cock, head, reach, arm), wh, arm);
      // The elbow keeps the way it points from one frame to the next (a fixed direction goes through a point where the arm
      // lines up with it and the elbow whips round), eases toward out and back while the fist is away and back to the held
      // pose's bend as it returns. The bend is the elbow's offset from the line shoulder to hand: a few centimetres in the held pose.
      const keep = (burst.elbow ??= {}), axis0 = V().subVectors(hand, shoulder).normalize(), held = V().subVectors(elbow, shoulder);
      held.addScaledVector(axis0, -held.dot(axis0));
      twoBoneIK(B[`${s}Arm`], B[`${s}ForeArm`], B[`${s}Hand`], aim, 1, UP, keep[s] ?? held, smoothstep(wh, 0, 0.3));
      const along = V().subVectors(B[`${s}Hand`].getWorldPosition(V()), shoulder).normalize(), bend = V().subVectors(B[`${s}ForeArm`].getWorldPosition(V()), shoulder);
      bend.addScaledVector(along, -bend.dot(along));
      if (bend.lengthSq() > 1e-8 && held.lengthSq() > 1e-8) {
        const want = out.addScaledVector(back, 0.5).normalize().lerp(held.applyQuaternion(qTmp.setFromUnitVectors(axis0, along)).normalize(), 1 - smoothstep(wh, 0, 1));
        want.addScaledVector(along, -want.dot(along));
        keep[s] = want.lengthSq() > 1e-8 ? bend.normalize().lerp(want.normalize(), 1 - Math.exp(-GNP.settle * dt)).normalize() : bend.normalize();
      }
    }
  }
}

// Where a fist is `k` of the way from the point `from` to the point `to`: the direction from the shoulder turns the short
// way between the two and the distance runs between theirs, held a little under the arm's length in the middle so the elbow
// bends a touch. A straight line between them passes close beside the shoulder, and a two-bone arm reaching a point that
// close has no steady elbow plane, so it twisted through half a turn in a frame (a hand jumping 0.8 m). The two must not be
// opposite sides of the shoulder either (the short way is then not defined): the cocked fist is up and out, never over the
// hip the held hand rests by.
function sweepFist(shoulder, from, to, k, arm) {
  const a = V().subVectors(from, shoulder), b = V().subVectors(to, shoulder);
  const r = THREE.MathUtils.lerp(a.length(), b.length(), k);
  a.normalize(); b.normalize();
  const dir = a.applyQuaternion(new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(a, b), k));
  return shoulder.clone().addScaledVector(dir, Math.min(r, arm * (1 - GNP.bend * Math.sin(Math.PI * k))));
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
  // A page with no size yet (a tab that is not showing) leaves the aspect 0 / 0 = NaN, and the lens is smoothed from this
  // frame on: one NaN would stay in it, and the picture black, for the whole fight.
  const aspect = camera.aspect > 0 && Number.isFinite(camera.aspect) ? camera.aspect : 16 / 9;
  const fitWidth = 2 * Math.atan(width / 2 / dist / aspect);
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
  f.shorts?.tick(dt);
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

// The clinch: a takedown shot starts one, and so does the player holding forward against the barrier for CLINCH.press
// seconds. While it lasts the barrier is MIN_GAP, so elbows, knees and the CPU's close work are in reach; when it
// ends the CPU backs off and the barrier eases the bodies apart.
// A knee, an elbow or an uppercut is close work (it steps in): while one is being thrown the barrier gives the clinch
// gap, so it does not push back against the step-in lunge.
const closeWork = f => (f.move?.stepIn ?? 0) >= STEP_IN || (!!f.move && f.lunging); // the long step of knees, elbows and uppercuts, or a punch that has to step in to reach
function updateClinch(you, cpu, dt) {
  const was = simTime < clinchUntil;
  const d = you.root.position.distanceTo(cpu.root.position);
  const pushing = keys.has('KeyW') && !you.move && !you.down && !cpu.down && !you.ko && !cpu.ko;
  pressIn = was ? 0 : clinchPress(pressIn, pushing, d, dt); // holding on through a clinch does not start the next one
  if (pressIn >= CLINCH.press) { clinchUntil = simTime + CLINCH.dur; pressIn = 0; }
  if (you.move?.grab || cpu.move?.grab) clinchUntil = Math.max(clinchUntil, simTime + CLINCH.dur);
  const now = simTime < clinchUntil;
  you.clinching = cpu.clinching = now;
  if (was && !now) { cpu.intent = 'out'; cpu.think = Math.min(cpu.think, 0.4); pressIn = -CLINCH.rest; }
}

// The shorts cloth solves on every matrix update of its fighter (fight-shorts.js): held through a step (the host's or the
// guest's), it solves once, in the render's update, for the pose the step ends with (the step's own updates only read bones).
function clothHeld(step, dt) {
  for (const f of fighters) f.shorts?.hold(true);
  try { step(dt); } finally { for (const f of fighters) f.shorts?.hold(false); }
}
function simulate(dt) { clothHeld(simulateStep, dt); }
function simulateStep(dt) {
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
    if (resting()) climbRecovery(dt);
    for (const f of fighters) if (f.move?.control) tally('controlSeconds', f, dt);
    if (!walking && !over && !resting()) updateClinch(you, cpu, dt);
    if (!over && !walking && !resting() && !cpu.move?.locked && !cpu.remote) cpuThink(cpu, you, dt);
    updateCounter(you); updateCounter(cpu);
    if (walking) walkIn(you, cpu, dt); else updateFighter(you, cpu, dt, true);
    updateFighter(cpu, you, dt, cpu.remote ? remoteKeys : false);
    for (const f of fighters) yieldToBody(f, opponentOf(f), dt);
    if (!walking) updateQueued(you); // after both moves have ended or advanced: a waiting press starts in the frame it can
    if (cpu.remote) updateQueued(cpu);
    stepHead(you, cpu, dt); stepHead(cpu, you, dt);
    applyPosture(cpu, you, dt);
    if (!walking) applyPosture(you, cpu, dt);
    applyLimbs(cpu, you, dt);
    if (!walking) applyLimbs(you, cpu, dt);
    makeFists(you); makeFists(cpu);
    limitPops(you); limitPops(cpu);
    recordInertia(you, dt); recordInertia(cpu, dt);
    poseBody(you);
    poseBody(cpu);
    for (const f of fighters) keepLyingInside(f);
    if (!walking) pairFence(you, cpu);
    if (!ALIVE.autoDefend) { applyHead(you, true); applyHead(cpu, true); }
    for (const f of fighters) if (f.koFall && !f.ragdoll) trackFall(f, dt);
    if (!resting() && !decided) { checkStrike(you, cpu); checkStrike(cpu, you); } // nothing lands after the bell
    stopLimb(you); stopLimb(cpu);
    pushLimbs(you, cpu); pushLimbs(cpu, you);
    pushFence(you); pushFence(cpu);
    pushSelf(you); pushSelf(cpu);
    updateDebug(you, you.move?.limb);
    updateDebug(cpu, cpu.move?.limb);
    const sep = V().subVectors(cpu.root.position, you.root.position);
    const d = sep.length(); sep.normalize();
    const grappling = you.move?.locked || cpu.move?.locked;
    _rootWas[0].copy(you.root.position); _rootWas[1].copy(cpu.root.position);
    floorNow = you.move?.limb?.endsWith('Leg') || cpu.move?.limb?.endsWith('Leg') ? KNEE_GAP : Math.min(MIN_GAP, floorNow + PUSH.firm * dt); // knees strike with LeftLeg / RightLeg
    pushApart(you.root.position, cpu.root.position, dt, { clinching: simTime < clinchUntil || closeWork(you) || closeWork(cpu), grappling, ko: you.ko || cpu.ko, loose: !!(you.down || cpu.down || you.pair || cpu.pair), floor: floorNow });
    // The barrier does not know where the fence is: a fighter it pushed past the cage is put back, and the other fighter
    // gives way by what the fence took back (otherwise the gap never opens against the fence and the held one jitters).
    for (const [f, other] of [[you, cpu], [cpu, you]]) {
      const p = f.root.position, x = p.x, z = p.z;
      keepInside(p, FENCE, ROOT_MARGIN);
      other.root.position.x += p.x - x; other.root.position.z += p.z - z;
    }
    if (d < 1.6 && !you.ko && !cpu.ko && !grappling) separateBodies(you, cpu, sep);
    // Those pushes move the roots after the feet were planted, and a planted foot went with its root for the frame: 1.5 to 2 cm
    // on the frame a push started or stopped (clip harness). Planted feet go back to where they stood this frame.
    fighters.forEach((f, i) => {
      if ((walking && f === you) || f.root.position.distanceToSquared(_rootWas[i]) < 1e-8) return;
      f.obj.updateMatrixWorld(true);
      const left = f.feet.left.replant(), right = f.feet.right.replant();
      if (left || right) retarget(f.retargeter);
    });
    if (walking && you.intro) walkInCamera(you, dt); else broadcastCamera(you, cpu, dt, grappling);
  }
}

// Push the two roots apart along the line between them (half each, all of it onto one held at the edge of the
// cage) until no head or torso hurtbox overlaps the other fighter's by more than BODY_SKIN. Runs after the strikes
// are checked, so it never changes what landed this frame; it only stops the bodies sinking into each other.
const _bodyA = BODY_BOXES.map(() => [V(), V()]), _bodyB = BODY_BOXES.map(() => [V(), V()]), _c1 = V(), _c2 = V();
function bodyPoints(f, out) {
  BODY_BOXES.forEach((box, i) => { f.bones[box.a].getWorldPosition(out[i][0]); f.bones[box.b].getWorldPosition(out[i][1]); });
}
// The hurtbox, grown by as much as the body sliders thicken the chest (they reshape the mesh, not the hitboxes).
function bodyRadius(f, box) {
  f.sliderGrow ??= Math.max(0, boneGain('Spine2', 0.5, f.cfg.shape, 1));
  return hurtboxRadius(f, box, false) * (box.zone === 'head' ? 1 : 1 + f.sliderGrow);
}
function separateBodies(a, b, dir) {
  for (let pass = 0; pass < 2; pass++) {
    bodyPoints(a, _bodyA); bodyPoints(b, _bodyB);
    let need = 0;
    BODY_BOXES.forEach((x, i) => BODY_BOXES.forEach((y, j) => {
      const { dist } = closestSegments(_bodyA[i][0], _bodyA[i][1], _bodyB[j][0], _bodyB[j][1], _c1, _c2);
      const over = bodyRadius(a, x) + bodyRadius(b, y) - BODY_SKIN - dist;
      if (over <= 0) return;
      // Moving b along dir opens the gap by the contact normal's share of dir (at least half: a head over a head).
      const along = dist > 1e-6 ? _c2.sub(_c1).dot(dir) / dist : 1;
      need = Math.max(need, over / Math.max(along, 0.5));
    }));
    if (need <= 1e-4) return;
    let pa = need / 2, pb = need / 2;
    const room = (f, push, s) => LIMIT - V().copy(f.root.position).addScaledVector(dir, s * push).setY(0).length();
    if (room(a, pa, -1) < 0) { pb += pa; pa = 0; } else if (room(b, pb, 1) < 0) { pa += pb; pb = 0; }
    a.root.position.addScaledVector(dir, -pa); b.root.position.addScaledVector(dir, pb);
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
//   Space: hold high guard (+Shift body guard), tap to parry; +A/D slip, +S pull back, +W duck, +F check kick;
//          Q/E/R still throw with Space held (the guard drops for the strike and comes back after)
//   X held + Q/E/R in the opponent's wind-up: read it and counter (without X the key throws the strike pressed)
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
// A strike key pressed while it cannot start waits and goes the moment it can, so a quick 1-2 throws both; the
// newest press wins. Busy (the last strike, a dodge, a check, a hit taken) or the opponent still getting up:
// the press waits for that to end (and starts in the same frame it does, see simulate). Its own busy time is
// capped at BUFFER.maxWait, which no strike, dodge or reaction reaches (a grapple or a get-up can, and a press from
// before one is stale); the opponent's get-up is not capped, it ends by itself.
// A cooldown or low stamina that is about to end: the press waits for it, at most BUFFER.refused after the first
// refusal (a cooldown longer than that is refused at once). Every other refusal is immediate. A refusal the
// player can act on says why on screen (REFUSAL_TEXT), each reason at most once every REFUSAL_GAP seconds.
const BUFFER = { maxWait: 1.5, refused: 0.4 };
const REFUSAL_GAP = 1, GASSED_NOTICE = 1.5;
const REFUSAL_TEXT = { cooldown: 'COOLDOWN', stamina: 'LOW STAMINA', exhausted: 'GASSED OUT!', opponent_down: 'OPPONENT DOWN', down: 'GET UP FIRST', busy: 'TOO LATE', opponent_getting_up: 'TOO LATE' };
const refusalShown = {};
let gassedAt = -Infinity; // each fighter's waiting press is f.queued: { name, at, id, cause, since } in sim time (id: the press, for the trace)
const clearQueued = () => { for (const f of fighters) f.queued = null; };
const gettingUp = f => f.move === GET_UP || f.move === STAND_UP;
// Why a strike cannot start for f right now, or null. Refusals are checked in the order the player would read them.
function refusalFor(f, name) {
  const opp = opponentOf(f);
  if (f.ko) return 'ko';
  if (f.down) return 'down';
  if (over) return 'over';
  if (opp.down) return 'opponent_down';
  if (f.exhausted) return 'exhausted';
  if (busy(f) || (f.move && !ready(f, name))) return 'busy'; // a strike still cooling down does not cut a recovery: it waits for the end as before
  if (gettingUp(opp)) return 'opponent_getting_up'; // he is immune until he is up: wait instead of swinging through him
  if (!ready(f, name)) return 'cooldown';
  if (f.stamina < COST[name] * 0.5) return 'stamina';
  return null;
}
// The refusal's on-screen message, for the player's own presses. Rate limited per reason.
function refusalNotice(f, reason, id = 0) {
  const text = REFUSAL_TEXT[reason];
  if (f !== fighters[0] || !text) return;
  const limited = simTime - (refusalShown[reason] ?? -Infinity) < (reason === 'exhausted' ? GASSED_NOTICE : REFUSAL_GAP)
    || (reason === 'exhausted' && simTime - gassedAt < GASSED_NOTICE);
  trace('notice', { id, reason, text, shown: !limited });
  if (limited) return;
  refusalShown[reason] = simTime;
  if (reason === 'exhausted') { gassedAt = simTime; emit('exhausted', { fighter: 0 }); }
  flash(text, true);
}
// A dodge, check or takedown the player could not pay for or start again yet says why (the CPU does not need telling).
function denied(f, name) {
  refusalNotice(f, f.exhausted ? 'exhausted' : f.cooldowns?.[name] > simTime ? 'cooldown' : 'stamina');
}
function pressStrike(f, name, id = 0) {
  const why = refusalFor(f, name);
  if (!why) {
    if (startMove(f, name)) { trace('start', { id, name, moveId: f.moveId, buffered: false }); return; }
  }
  const cooldownLeft = why === 'cooldown' ? (f.cooldowns?.[name] ?? 0) - simTime : 0;
  if (why === 'busy' || why === 'opponent_getting_up' || why === 'stamina' || (why === 'cooldown' && cooldownLeft <= BUFFER.refused)) {
    if (f.queued) trace('queue-drop', { id: f.queued.id, name: f.queued.name, reason: 'replaced', age: simTime - f.queued.at });
    f.queued = { name, at: simTime, id, cause: why, since: why === 'busy' || why === 'opponent_getting_up' ? null : simTime };
    trace('queued', { id, name, busy: f.move ? 'move' : f.dodge ? 'dodge' : f.check ? 'check' : why, cause: why });
    return;
  }
  trace('no-start', { id, name, reason: why ?? 'stamina', buffered: false });
  refusalNotice(f, why ?? 'stamina', id);
}
// Runs after both fighters have updated, so a press waiting for the end of a move starts in the frame it ends.
function updateQueued(you) {
  const q = you.queued;
  if (!q) return;
  const drop = (reason, cause) => {
    you.queued = null;
    trace('queue-drop', { id: q.id, name: q.name, reason, cause, age: simTime - q.at });
    if (reason === 'expired') refusalNotice(you, cause, q.id);
  };
  if (over || resting() || you.ko || you.down) return drop('cleared', q.cause);
  const why = refusalFor(you, q.name);
  if (!why) {
    you.queued = null;
    if (startMove(you, q.name)) trace('start', { id: q.id, name: q.name, moveId: you.moveId, buffered: true });
    else { trace('no-start', { id: q.id, name: q.name, reason: 'stamina', buffered: true }); refusalNotice(you, 'stamina', q.id); }
    return;
  }
  const waiting = why === 'busy' || why === 'opponent_getting_up';
  if (waiting) {
    q.cause = why; q.since = null;
    if (why === 'busy' && simTime - q.at > BUFFER.maxWait) drop('expired', why);
  } else if (why === 'cooldown' || why === 'stamina') {
    q.cause = why; q.since ??= simTime; // whatever it waited for has ended; now the cooldown or stamina gets BUFFER.refused
    if (simTime - q.since > BUFFER.refused) drop('expired', why);
  } else {
    you.queued = null; // gassed out, or the opponent went down while it waited
    trace('no-start', { id: q.id, name: q.name, reason: why, buffered: true });
    refusalNotice(you, why, q.id);
  }
}
const DODGE_KEYS = { KeyA: 'left', KeyD: 'right', KeyS: 'back', KeyW: 'down' };
// What one fight key does for `you` against `opp`, with K the keys held by that player. Local keys call this for fighters[0]; on the
// host the guest's keys call it for fighters[1].
function pressFor(you, opp, K, code) {
  if (code === 'Space' && !you.down) startParry(you); // every guard starts with a parry window
  if (code === 'Space' && you.move?.paired) tryDefendShot(you);
  // Space + a direction dodges and Space + F checks; Space + Q/E/R drops the guard to throw.
  if (K.has('Space') && DODGE_KEYS[code]) startDodge(you, DODGE_KEYS[code]);
  else if (K.has('Space') && code === 'KeyF') startCheck(you);
  else {
    const strike = strikeFor(code, K);
    const id = strike ? ++pressSeq : 0;
    if (strike) trace('press', { id, key: code, name: strike });
    // Holding the counter key (X) while a punch key is pressed in the opponent's wind-up reads it: defend and counter. Without it
    // the key throws the strike pressed, whatever the opponent is doing.
    const read = COUNTER.keys.includes(code) && K.has(COUNTER.modifier) && opp.move?.dmg && startCounter(you, opp);
    if (strike && !read) pressStrike(you, strike, id);
    else if (strike) trace('no-start', { id, name: strike, reason: 'became_counter' });
  }
  if (code === 'KeyC') attemptTakedown(you, opp);
}
// A key the guest pressed or released, as the host sees it.
function remoteKey(code, down) {
  if (fighters.length !== 2 || !NET_KEYS.has(code)) return;
  if (!down) { remoteKeys.delete(code); return; }
  if (over || resting()) return;
  const you = fighters[1];
  if (remoteKeys.has(code)) return;
  remoteKeys.add(code);
  if (you.intro) return;
  if (code === 'Space' && you.down) mash(you);
  if (code === 'Space' && you.ground) groundMash(you);
  pressFor(you, fighters[0], remoteKeys, code);
  netAcc = 1 / SNAP_HZ; // send the frame this press shows up in at once, not up to a snapshot interval later
}
function onKeyDown(e) {
  if (!inputOn) return; // the page has the fight paused or covered
  if (resting() && e.code !== 'KeyB' && e.code !== 'KeyM') return; // the break: fight keys do nothing
  keys.add(e.code);
  sfx.unlock();
  if (!started) return; // keys before the first update are ignored
  if (guestRole()) { // the guest sends its keys to the host, which runs the fight
    if (e.code === 'KeyM' && !e.repeat) { const muted = sfx.toggleMute(); flash(muted ? 'SOUND OFF' : 'SOUND ON'); }
    if (e.code === 'KeyB' && !e.repeat) { const styles = Object.keys(CAMERA_STYLES); cameraStyle = styles[(styles.indexOf(cameraStyle) + 1) % styles.length]; flash(`CAMERA: ${cameraStyle.toUpperCase()}`); }
    if (e.code === 'Space') e.preventDefault();
    if (!e.repeat && NET_KEYS.has(e.code)) net.send('evt', { t: 'k', d: 1, c: e.code, n: ++netSeq });
    return;
  }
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

// ---------- Online ----------
// Host: runs the real fight, fighters[1] is the guest's (remote), and every 1/SNAP_HZ s it sends both poses, the fight state and
// what happened (sounds, sparks, messages). Guest: runs nothing; draws the host's poses slightly in the past and plays what the
// host reports. Cosmetic layers computed from the pose (the head spring) are not sent: the guest draws the sent pose only.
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
      else if (e[0] === 'm') say(e[1], e[2], e[3]);
      else if (e[0] === 'k') spark(V(...e[1]), e[2], e[3], e[4] ? V(...e[4]) : null);
    }
  }
}
function guestFrame(dt) {
  simTime += dt;
  const [you, other] = fighters;
  const s = netBuffer.sample(performance.now() / 1000);
  if (s && netKeys) {
    fighters.forEach((f, i) => { applyFighter(f, netKeys[i], s.a.f[i], s.b.f[i], s.k); f.shorts?.tick(dt); });
    fighters.forEach(f => poseBody(f));
  }
  broadcastCamera(you, other, dt, !!s?.a.g);
}

// ---------- The fight contract ----------
// createFight({ scene, arena, fighters, camera?, rules? }) puts two fighters in the arena's cage and returns
//   update(dt)    advance the fight; call once per frame (dt in seconds)
//   getState()    { phase, round, rounds, timeLeft, breakLeft?, result, winner, knockdown,
//                   fighters: [{ name, label, health, stamina, maxStamina, exhausted, x, z, down }] }  (x, z: the hips, in the cage's plane)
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
  net = transport; netKeys = null; netState = null; netFx = null; netAcc = 0; netSeen = 0; snapsSent = 0; remoteKeys.clear();
  netBuffer = net?.role === 'guest' ? createSnapBuffer({ delay: INTERP_DELAY, adaptive: { hz: SNAP_HZ } }) : null;
  const dropNet = net ? [net.onMessage(onNetMessage), net.onClose(() => { emit('netClosed'); flash('OPPONENT DISCONNECTED'); })].filter(Boolean) : [];
  if (scene) throw new Error('createFight: dispose the current fight first');
  const roundClock = createRoundClock(rules); // throws on bad rules, before anything is set up
  scene = target;
  clock = roundClock;
  camera = cam ?? new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 400);
  const bounds = arena?.bounds;
  FENCE = bounds ? bounds.inradius + 0.2 : 6.47; // arena bounds already sit 0.2 m inside the fence
  LIMIT = FENCE - ROOT_MARGIN;
  FLOOR = bounds?.floorY ?? 0;
  // The camera keeps its sight line over the fence and rides on the apron. Older arenas do not
  // report these, so the fallbacks match the current cage (1.83 m fence plus its top pad).
  FENCE_TOP = bounds?.fenceTop ?? FLOOR + 2.0;
  APRON = bounds?.apronEdge ?? FENCE + 1.2;
  SPAWNS = arena?.spawnPoints ?? null;
  camTarget.set(0, FLOOR + 1.1, 0);
  over = true; lastMessage = ''; started = false; shellMode = shell; inputOn = true;
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', onBlur);
  let phase = 'loading', disposed = false;
  Promise.all(picks.map(buildFighter)).then(loaded => {
    if (disposed) { for (const f of loaded) { scene?.remove(f.root); f.shorts?.dispose(); } return; }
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
      updateSparks(dt); // real time: hit-stop and slow motion don't hold the sparks
      if (guestRole()) { // nothing is simulated here: draw what the host sent
        if (!started) { started = true; warmSparks(); emit('start'); }
        if (netKeys) clothHeld(guestFrame, Math.min(dt, 0.05));
        placeShadows();
        return;
      }
      if (!started) { started = true; warmSparks(); emit('start'); if (clock.timed) emit('roundStart', { round: 1 }); if (shellMode) startWalkIn(fighters[0]); }
      // Hit-stop: hold the frame for an instant on contact.
      if (hitStop > 0) { hitStop -= dt; return; }
      // A landed counter plays a beat in slow motion.
      const k = slowMo > 0 ? COUNTER.slowMo : 1;
      slowMo = Math.max(0, slowMo - dt);
      simulate(Math.min(dt, 0.05) * k);
      placeShadows();
      if (net?.role === 'host' && netKeys && net.open) {
        netAcc += dt;
        if (netAcc >= 1 / SNAP_HZ) { netAcc = Math.min(netAcc - 1 / SNAP_HZ, 1 / SNAP_HZ); sendSnapshot(fight); } // keep the remainder: a reset would lose a frame's time each snapshot
      }
    },
    getState() {
      if (guestRole() && netState) return netState;
      if (fighters.length === 2) {
        phase = decided ? 'over' : fighters.some(f => f.ko) ? (simTime - overAt > KO_HOLD ? 'over' : 'ko')
          : resting() ? 'break' : fighters.some(f => f.down) ? 'knockdown' : 'fight';
      }
      const downed = fighters.find(f => f.down);
      const grounded = fighters.find(f => f.ground)?.ground;
      const hipsXZ = f => { const h = f.bones.Hips.getWorldPosition(V()); return { x: h.x, z: h.z }; };
      const wristsOf = f => { const [l, r] = [f.bones.LeftHand, f.bones.RightHand].map(b => b.getWorldPosition(V())); return { left: { x: l.x, y: l.y, z: l.z }, right: { x: r.x, y: r.y, z: r.z } }; };
      const winner = fighters.find(f => f.won);
      return {
        walkIn: !!fighters[0]?.intro,
        phase, round: roundNow(), rounds: clock.rounds, timeLeft: held() ? 0 : clock.timeLeft, winner: winner ? fighters.indexOf(winner) : null,
        ...(phase === 'break' ? { breakLeft: held() ? 0 : clock.breakLeft } : {}),
        result: phase === 'over' || phase === 'ko' ? result : null,
        knockdown: downed ? { fighter: fighters.indexOf(downed), secondsLeft: Math.max(0, KNOCKDOWN.count - downed.down.t), progress: downed.down.progress } : null,
        // The ground game's tug of war: who is on top and how much of the contest they hold (1 = the top fighter wins it).
        ground: grounded ? { top: fighters.indexOf(grounded.top), control: grounded.c } : null,
        fighters: fighters.map((f, i) => ({
          name: picks[i].name ?? (i ? 'CPU' : 'You'), label: picks[i].body ?? 'Fighter', height: f.height, mass: f.mass,
          health: f.hp, stamina: f.stamina, maxStamina: f.staminaCap, exhausted: f.exhausted,
          ...hipsXZ(f), down: !!f.down || f.ko, // the hips' mat position (m: x, z) and on the canvas, for the referee
          ...(f.won && (phase === 'ko' || phase === 'over') ? { wrists: wristsOf(f) } : {}), // the winner's wrists, for the referee to hold
        })),
      };
    },
    onEvent(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    reset: () => fighters.length === 2 && !guestRole() && resetFight(),
    restart: () => fighters.length === 2 && !guestRole() && resetFight(),
    setInputEnabled(on) { inputOn = !!on; if (!inputOn) { keys.clear(); clearQueued(); } },
    dispose() {
      disposed = true;
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onBlur);
      for (const off of dropNet) off();
      net = null; netFx = null; netBuffer = null; netState = null; netKeys = null; remoteKeys.clear();
      for (const f of fighters) { f.mixer.stopAllAction(); scene.remove(f.root); scene.remove(f.debug.group); f.shorts?.dispose(); f.blob?.dispose(); }
      for (const sp of sparks) removeSpark(sp);
      disposeSparkMaterials();
      sparks.length = 0; fighters = []; listeners.clear(); keys.clear(); clearTimeout(flashTimer); tracer = null;
      scene = null;
      delete window.cageRivals;
    },
  };
  // Debug hook for automated checks in the browser console.
  // step(seconds) advances the game at 60 fps without waiting for real frames.
  window.cageRivals = {
    fight, aim: AIM, fighters: () => fighters, knockOut, knockDown, startMove, startCounter, setPractice: m => { practice = m; }, lastOutcome: () => lastOutcome, startDodge, startParry, startCheck, attemptTakedown, takedownChance, keys, mash, groundMash, setTrace: fn => { tracer = fn; },
    alive: ALIVE, defendShot, // the defence and head switches; defendShot(defender, attacker) turns a shot in progress into the exchange
    netInfo: () => ({ role: net?.role ?? null, buffered: netBuffer?.size ?? 0, sent: snapsSent, remote: !!fighters[1]?.remote }), remoteKey,
    contact: CONTACT, // the contact-realism switches (set a pass to false for the old behaviour)
    footwork, variety, feel, // the variety and combat-feel switches (set to 0 / false for the old fight), for checks in the console
    resetClock: () => { simTime = 0; gassedAt = -Infinity; clinchUntil = 0; pressIn = 0; floorNow = MIN_GAP; for (const k of Object.keys(refusalShown)) delete refusalShown[k]; }, // for the strike harness: every trial's clock starts at 0, so float rounding cannot depend on earlier trials
    step: seconds => { for (let t = 0; t < seconds; t += 1 / 60) { updateSparks(1 / 60); simulate(1 / 60); } placeShadows(); },
  };
  return fight;
}
