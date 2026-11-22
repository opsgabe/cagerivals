// A fighter that stands on its own in the gym scene. The fight cannot be borrowed for this: createFight (in
// src/gameplay/fight.js) holds one fight in module state and throws if a second starts, and the code that builds a
// fighter is private to it. So this module builds one the same way, from the pieces the fight shares with it
// (src/characters/*) and the copies in rig-kit.js, and plays a short idle plan and the four taunts on it.
//
//   const fighter = createGymFighter({ scene, roster, reduced: () => reducedMotion(), startAt: 0 });
//   fighter.setLook(choice);                 // the committed look, a FighterChoice; the last call wins
//   fighter.preview({ shorts: '#d4a017' });  // lay a patch over it for a hover; preview(null) takes it off again
//   await fighter.ready;                     // the first look is built; rejects if it could not be
//   fighter.update(dt);                      // once per drawn frame
//   fighter.play('taunt');                   // a click on the fighter
//   fighter.dispose();                       // frees everything it made, safe twice
//
// A second fighter (a party's partner) is made the same way; `startAt` puts its idle plan that many seconds in, so two
// fighters never move in step.
//
// What it keeps for the page's lifetime: the parsed animation clips (small keyframe sets, slow to load again). What
// it frees on dispose: every geometry, material and canvas texture it made. The textures the kit loads from files
// (hair, eyes) are shared with the fight and are left alone.

import * as THREE from 'three';
import {
  OUTFITS, KIT_TO_MIXAMO, bindRetarget, loadBody, retarget,
} from '../../characters/base-character.js';
import { shapeBody } from '../../characters/body-shape.js';
import { buildShorts, hidePaintedShorts } from '../../characters/fight-shorts.js';
import {
  ASSETS, V, WEIGHTS, boneKey, buildGloves, bulkUp, closeFists, disposeGloveMaterials, fitClip, gloveMaterials, loadClip, loader,
  modelFolder, quietly, solveHipScale,
} from './rig-kit.js';
import {
  CLIPS, CROSSFADE, TAUNTS, createIdlePlan, stepAt, tauntFor,
} from './idle-plan.js';

// The fighter the page's fight uses for the red corner, as far as looks go (spec 6.3, Hair): the fight takes hair,
// beard and outfit from DEFAULT_FIGHTERS in src/gameplay/fight.js, not from the choice. gym-hair-parity.test.mjs
// compares these with that table so the two cannot drift apart.
export const GYM_LOOK = Object.freeze({
  name: 'You', hair: 'Buzzed', hairColor: '#2a2522', beard: false, outfit: 'Fight shorts',
});
const FEMALE_LOOK = Object.freeze({ hair: 'Long', beard: false });
// The driver rig that every clip is made for, and that carries the hidden Mixamo skeleton.
const DRIVER = 'Character_Male_34';
// What the idle stance needs, loaded before the first picture; every other clip comes after it.
const FIRST_CLIPS = [CLIPS.fightIdle, CLIPS.bounce];
const LATER_CLIPS = [CLIPS.warmUp, CLIPS.bag, ...TAUNTS];
// The click target: a capsule round the body's axis, not the skinned triangles.
const CAPSULE = { radius: 0.36, bottom: 0.08, topGap: 0.12 };

const EMOTE_CLIPS = { taunt: CLIPS.taunt, pump: CLIPS.fistPump, thump: CLIPS.chest, battlecry: CLIPS.battlecry };

/**
 * The fight's fighter config for a menu choice, the same way src/gameplay/fight-shell.js toConfig makes it for the
 * red corner: the defaults' hair and outfit, the choice's body, skin, build, shorts and gloves.
 * @param {import('../../shell/fight-contract.js').FighterChoice} choice
 * @param {{ skins?: Record<string, string> }} [roster]
 */
export function toGymConfig(choice, roster = {}) {
  const skins = roster.skins ?? {};
  const skinTone = Object.keys(skins).find((label) => skins[label] === choice.skin) ?? 'Tan';
  return {
    ...GYM_LOOK,
    body: choice.model,
    skinTone,
    height: choice.height,
    weight: choice.weight,
    shorts: choice.shorts,
    gloves: choice.gloves,
    shape: choice.shape,
    ...(choice.model === 'Female' ? FEMALE_LOOK : {}),
  };
}

let alive = 0; // gym fighters that exist now

// Parsed clips by path, for the page's lifetime. A failed load is forgotten so a retry loads it again.
const clipCache = new Map();
function clipFor(path) {
  if (!clipCache.has(path)) {
    const loading = quietly(() => loadClip(path));
    clipCache.set(path, loading);
    loading.catch(() => { if (clipCache.get(path) === loading) clipCache.delete(path); });
  }
  return clipCache.get(path);
}

// Frees a body's GPU resources: geometry, skeleton bone texture, materials and the canvas or data textures made for
// this fighter. A texture that came from a file (hair, eyes) is shared with the fight and stays.
function disposeTree(root) {
  const textures = new Set();
  const materials = new Set();
  root.traverse((object) => {
    object.geometry?.dispose();
    object.skeleton?.dispose();
    if (object.material) for (const material of [].concat(object.material)) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value && value.isTexture && (value.isCanvasTexture || value.isDataTexture)) textures.add(value);
    }
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
}

// Builds one fighter's parts for a look, mirroring buildFighter in src/gameplay/fight.js. Returns the parts, which the
// caller adds to the scene and later disposes; nothing here touches the scene.
async function buildParts(cfg, firstClips) {
  const [obj, look, ...clips] = await Promise.all([
    loader.loadAsync(`${ASSETS}models/characters/${modelFolder(DRIVER)}/${DRIVER}.fbx`),
    loadBody(loader, cfg),
    ...firstClips.map(clipFor),
  ]);
  const raw = Object.fromEntries(firstClips.map((path, i) => [path, clips[i]]));
  const height = Number(cfg.height);
  const weightClass = WEIGHTS[cfg.weight];
  if (!weightClass) throw new Error(`unknown weight class ${cfg.weight}`);
  const bones = {};
  obj.traverse((o) => {
    if (o.isBone) bones[boneKey(o)] = o;
    if (o.isSkinnedMesh) o.visible = false;
  });
  look.obj.traverse((o) => o.isSkinnedMesh && bulkUp(o, weightClass.bulk / 2, (b) => KIT_TO_MIXAMO[boneKey(b)]));
  for (const k of ['Hips', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'Spine', 'Spine1', 'Spine2']) {
    if (!bones[k]) throw new Error(`${DRIVER}: missing bone ${k}`);
  }
  const box = new THREE.Box3().setFromObject(obj);
  const h = box.max.y - box.min.y;
  obj.scale.setScalar(height / h);
  obj.position.y = -box.min.y * (height / h);
  obj.animations = [];
  const lookBox = new THREE.Box3().setFromObject(look.obj);
  const lh = lookBox.max.y - lookBox.min.y;
  look.obj.scale.multiplyScalar(height / lh);
  look.obj.position.y -= lookBox.min.y * (height / lh);
  look.obj.traverse((o) => o.isSkinnedMesh && shapeBody(o, cfg.shape, (b) => KIT_TO_MIXAMO[boneKey(b)]));

  const root = new THREE.Group();
  root.add(obj, look.obj);
  root.updateMatrixWorld(true);
  // The soles: the lowest vertices of the body in its bind pose, and how far shoes reach below them.
  const vp = V();
  const vertexY = (i) => look.mesh.getVertexPosition(i, vp).applyMatrix4(look.mesh.matrixWorld).y;
  const ys = Array.from({ length: look.mesh.geometry.attributes.position.count }, (_, i) => vertexY(i));
  const lowest = Math.min(...ys);
  const sole = ys.flatMap((y, i) => (y < lowest + 0.03 ? [i] : []));
  let shoes = lowest;
  look.obj.traverse((o) => {
    if (!o.isSkinnedMesh || o === look.mesh) return;
    for (let i = 0; i < o.geometry.attributes.position.count; i++) shoes = Math.min(shoes, o.getVertexPosition(i, vp).applyMatrix4(o.matrixWorld).y);
  });
  const soleLift = lowest - shoes;
  const retargeter = bindRetarget(bones, look.bones);
  let shorts = null;
  if (!OUTFITS[cfg.outfit]) {
    hidePaintedShorts(look.mesh.material, look.mesh, cfg.shorts ?? '#1a1a1a');
    shorts = buildShorts({ bones: look.bones, body: look.mesh, color: cfg.shorts ?? '#1a1a1a' });
    look.obj.add(shorts.group);
  }
  root.updateMatrixWorld(true);
  const { mesh: gloveMesh } = buildGloves(look, bones, cfg.gloves);

  const hipScale = solveHipScale({
    obj, root, bones, clips: { idle: raw[CLIPS.fightIdle] }, sole, soleLift, retargeter, vertexY,
  });
  const hipsName = bones.Hips.name;
  const mixer = new THREE.AnimationMixer(obj);
  const actions = new Map();
  const addClip = (path, clip) => {
    if (actions.has(path)) return actions.get(path);
    const action = mixer.clipAction(fitClip(clip, hipsName, hipScale, false));
    if (TAUNTS.includes(path)) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    actions.set(path, action);
    return action;
  };
  addClip(CLIPS.bounce, raw[CLIPS.bounce]);
  const lengths = { [CLIPS.bounce]: raw[CLIPS.bounce].duration };

  // The fight lifts a fighter whose clip pushes a sole through the floor (poseBody); the gym does the same.
  const floorSole = sole.filter((_, i) => i % Math.ceil(sole.length / 24) === 0);
  root.updateMatrixWorld(true);
  return {
    root, obj, bones, mixer, actions, addClip, lengths, retargeter, shorts, gloveMesh, hipScale, height, floorSole, soleLift, body: look.mesh,
    current: null,
  };
}

/**
 * @typedef {object} GymFighter
 * @property {THREE.Group} group  already in the scene; move or turn this
 * @property {Promise<void>} ready  the first look is built; rejects if it could not be
 * @property {(look: object) => void} setLook  the committed look, a FighterChoice; the last call wins
 * @property {(patch: { skin?: string, shorts?: string, gloves?: string }|null) => void} preview  a hover's patch over it; null takes it off
 * @property {(name: 'loop'|'taunt'|'pump'|'thump'|'battlecry') => boolean} play
 * @property {(dt: number) => void} update
 * @property {(raycaster: THREE.Raycaster) => boolean} hit
 * @property {() => { top: number, hipsY: number, handsY: number }} bounds
 * @property {(camera: THREE.Camera, width: number, height: number) => object|null} screenBox
 * @property {() => void} dispose
 */

/**
 * @param {object} options
 * @param {THREE.Object3D} options.scene  where the fighter's group is added
 * @param {{ skins?: Record<string, string> }} options.roster  the fight's roster, for the skin label of a choice
 * @param {() => boolean} [options.reduced]  asked every frame: true plays the bounce idle alone, with no taunts on a timer
 * @param {number} [options.startAt]  seconds into the idle plan the fighter begins at (a partner starts later than the player)
 * @returns {GymFighter}
 */
export function createGymFighter({
  scene, roster, reduced = () => false, startAt = 0,
}) {
  alive += 1;
  const group = new THREE.Group();
  group.name = 'gym-fighter';
  scene.add(group);

  let parts = null; // what is on show now
  let committed = null; // the look setLook last gave
  let patch = null; // what a hover lays over it
  let target = null; // committed with the patch on top: what should be on show
  let building = false; // one build at a time: a hover across five cards must not start five bodies at once
  let disposed = false;
  let time = startAt; // seconds since the plan began
  let clipPath = null; // the clip the plan wants
  let taunting = null; // { action, path } while a taunt plays
  let tauntCount = 0;
  let plan = createIdlePlan();
  let planReduced = false;
  let settle;
  let fail;
  let firstDone = false;
  const ready = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
  ready.catch(() => {}); // the caller decides what a failure means; an unobserved one must not be reported twice

  const point = V();
  const segmentA = V();
  const segmentB = V();

  function show(next) {
    const old = parts;
    parts = next;
    group.add(next.root);
    if (old) release(old);
    else time = startAt; // a body that replaces another keeps the idle where it was
    clipPath = null;
    taunting = null;
    planReduced = reduced();
    plan = createIdlePlan({ lengths: next.lengths, reduced: planReduced });
    // The other clips come after the fighter is on screen.
    for (const path of LATER_CLIPS) {
      clipFor(path).then((clip) => {
        if (parts === next && !disposed) {
          next.addClip(path, clip);
          next.lengths[path] = clip.duration;
          if (!planReduced) plan = createIdlePlan({ lengths: next.lengths, reduced: false });
        }
      }, (error) => console.warn(`[gym] a clip did not load: ${path}: ${error?.message ?? error}`));
    }
    update(0); // the first drawn frame is already in the idle, not in the bind pose
  }

  function release(old) {
    group.remove(old.root);
    old.mixer.stopAllAction();
    old.mixer.uncacheRoot(old.obj);
    old.shorts?.dispose();
    disposeTree(old.root);
  }

  // The parts of a look that need a new body. Gloves are a material swap and cost nothing, so a glove preview never
  // rebuilds; skin and shorts repaint the skin canvas and rebuild the cloth, and the model, build and sliders rebuild all.
  const sameLook = (a, b) => ['model', 'height', 'weight', 'skin', 'shorts', 'gloves'].every((key) => a[key] === b[key])
    && JSON.stringify(a.shape ?? null) === JSON.stringify(b.shape ?? null);
  const glovesOnly = (a, b) => sameLook({ ...a, gloves: null }, { ...b, gloves: null });

  // Brings what is on show to `target`: nothing, a glove swap, or a new body built behind the old one, which stays on
  // screen until the new one is ready. A build that ends for a look that is no longer wanted is thrown away.
  function sync() {
    if (disposed || !target || building) return;
    if (parts && sameLook(parts.look, target)) return;
    if (parts && glovesOnly(parts.look, target)) {
      parts.gloveMesh.material = Object.values(gloveMaterials(target.gloves));
      parts.look = target;
      return;
    }
    const asked = target;
    building = true;
    quietly(() => buildParts(toGymConfig(asked, roster), FIRST_CLIPS)).then((built) => {
      building = false;
      if (disposed || !sameLook(asked, target)) {
        built.mixer.stopAllAction();
        built.shorts?.dispose();
        disposeTree(built.root);
        sync();
        return;
      }
      built.look = asked;
      show(built);
      if (!firstDone) {
        firstDone = true;
        settle();
      }
      sync();
    }, (error) => {
      building = false;
      if (disposed) return;
      if (!firstDone) fail(error);
      else console.error('[gym] the fighter could not be rebuilt:', error);
    });
  }

  function setLook(look) {
    if (disposed) return;
    committed = look;
    target = { ...committed, ...patch };
    sync();
  }

  function preview(next) {
    if (disposed) return;
    patch = next && Object.keys(next).length > 0 ? { ...next } : null;
    if (!committed) return;
    target = { ...committed, ...patch };
    sync();
  }

  // Crossfades the mixer from whatever plays to `action`.
  function fadeTo(action) {
    const current = parts.current;
    if (current === action) return;
    action.enabled = true;
    action.setEffectiveTimeScale(1);
    action.setEffectiveWeight(1);
    action.reset();
    if (current) action.crossFadeFrom(current, CROSSFADE, false);
    action.play();
    parts.current = action;
  }

  function play(name) {
    if (disposed || !parts) return false;
    if (name === 'loop') {
      taunting = null;
      clipPath = null; // the next update picks the plan's clip again
      return true;
    }
    if (taunting) return false; // a second click during a taunt is ignored
    // 'taunt' is the click: the four taunts in rotation. The other names play their own clip.
    const chosen = name === 'taunt' ? tauntFor(tauntCount) : EMOTE_CLIPS[name];
    const action = chosen ? parts.actions.get(chosen) : null;
    if (!action) return false; // an unknown name, or its file has not arrived yet; the caller may press again
    if (name === 'taunt') tauntCount++;
    fadeTo(action);
    taunting = { action, path: chosen };
    return true;
  }

  function poseBody(p) {
    retarget(p.retargeter);
    p.body.updateWorldMatrix(true, false);
    let low = Infinity;
    for (const i of p.floorSole) low = Math.min(low, p.body.getVertexPosition(i, point).applyMatrix4(p.body.matrixWorld).y);
    const floor = group.position.y + p.soleLift;
    if (low >= floor) return;
    const hips = p.bones.Hips;
    hips.position.y += (floor - low) / hips.parent.getWorldScale(point).y;
    hips.updateMatrixWorld(true);
    retarget(p.retargeter);
  }

  function update(dt) {
    if (disposed || !parts) return;
    const p = parts;
    const step = Math.min(Math.max(dt, 0), 0.1);
    time += step;
    const isReduced = reduced();
    if (isReduced !== planReduced) {
      planReduced = isReduced;
      plan = createIdlePlan({ lengths: p.lengths, reduced: isReduced });
      if (isReduced) taunting = null;
    }
    if (taunting) {
      const left = taunting.action.getClip().duration - taunting.action.time;
      if (left <= CROSSFADE) taunting = null;
    }
    if (!taunting) {
      const wanted = stepAt(plan, time).clip;
      const action = p.actions.get(wanted) ?? p.actions.get(CLIPS.bounce);
      if (action && (wanted !== clipPath || p.current !== action)) {
        clipPath = wanted;
        fadeTo(action);
      }
    }
    p.mixer.update(step);
    closeFists(p.bones);
    p.root.updateMatrixWorld(true);
    poseBody(p);
    p.shorts?.tick(step);
  }

  function hit(raycaster) {
    if (disposed || !parts) return false;
    group.updateMatrixWorld(true);
    segmentA.set(0, CAPSULE.bottom, 0).applyMatrix4(group.matrixWorld);
    segmentB.set(0, parts.height - CAPSULE.topGap, 0).applyMatrix4(group.matrixWorld);
    const distanceSq = raycaster.ray.distanceSqToSegment(segmentA, segmentB);
    return distanceSq <= CAPSULE.radius * CAPSULE.radius;
  }

  return {
    group,
    ready,
    setLook,
    preview,
    play,
    update,
    hit,
    // The height of the head and where the hips and hands are, in metres, for framing the camera.
    // `top` is his standing height. How much lower his head is in the guard of the bounce idle (GUARD_FACTOR) is the camera
    // module's number, measured with `screenBox` below (docs/UI-GYM-HUB.md D64).
    bounds() {
      const height = parts?.height ?? 1.8;
      return { top: height, hipsY: height * 0.53, handsY: height * 0.7 };
    },
    /**
     * Where his body is on the screen as drawn this frame: the top, bottom, left and right of every vertex of the skinned
     * meshes through `camera`, in pixels of a `width` x `height` canvas, and the world-space top and bottom of the same
     * vertices. It walks every vertex, so it is for the hero measurement of tests and the preview (D64), never the page.
     */
    screenBox(camera, width, height) {
      if (!parts) return null;
      group.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const point = new THREE.Vector3();
      const box = {
        top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity, worldTop: -Infinity, worldBottom: Infinity,
      };
      parts.root.traverse((o) => {
        if (!o.isSkinnedMesh || !o.visible) return;
        for (let i = 0; i < o.geometry.attributes.position.count; i++) {
          o.getVertexPosition(i, point).applyMatrix4(o.matrixWorld);
          box.worldTop = Math.max(box.worldTop, point.y);
          box.worldBottom = Math.min(box.worldBottom, point.y);
          point.project(camera);
          const px = (point.x + 1) * 0.5 * width;
          const py = (1 - point.y) * 0.5 * height;
          box.top = Math.min(box.top, py);
          box.bottom = Math.max(box.bottom, py);
          box.left = Math.min(box.left, px);
          box.right = Math.max(box.right, px);
        }
      });
      return Number.isFinite(box.top) ? box : null;
    },
    /** Which clip is playing, by path; null before the fighter is built. */
    get clip() { return taunting?.path ?? (parts ? clipPath : null); },
    /** True while a taunt plays. */
    get taunting() { return taunting !== null; },
    /** True once a look is on show. */
    get built() { return parts !== null; },
    /** The look on show (committed plus any preview), or null before the first body; for tests and the preview. */
    get look() { return parts?.look ?? null; },
    /** True while a body is being built behind the one on show. */
    get building() { return building; },
    /** The scale that fits the clips to this body's legs, for tests. */
    get hipScale() { return parts?.hipScale ?? null; },
    /** The fitted action of a clip, for tests; null while its file is still loading. */
    actionFor(path) { return parts?.actions.get(path) ?? null; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (parts) release(parts);
      parts = null;
      scene.remove(group);
      // The glove materials are cached by colour and shared, so the last fighter to go frees them.
      alive -= 1;
      if (alive <= 0) {
        alive = 0;
        disposeGloveMaterials();
      }
    },
  };
}
