// The gym's 3D side: a second THREE.Scene drawn by the page's own renderer and composer (spec D1, 6.1). It owns the
// scene, the camera, the room and the fighter, the veil that hides the arena behind it while it loads, and the hooks
// the render loop calls. It knows nothing about the gym's DOM panel: src/shell/gym-shell.js connects the two.
//
//   const stage = createGymStage({ renderer, arenaScene, postFx, tier, roster, veilParent, getLook, layout, tags, slots, onTags, onFighter, onActive });
//   stage.enter();                     // the gym panel was shown: build the scene, load the fighter behind the veil
//   stage.frame(dt);                   // each drawn frame while stage.active
//   stage.leave();                     // the gym panel was hidden: dip, put the arena back, free the GPU resources
//   stage.pose('skin');                // move the camera to a pose (the tab or Customize category on show)
//   stage.setLook();                   // the committed look changed: ask getLook() again
//   stage.preview({ shorts: '#d4a017' }); // a hover's patch over the look; null takes it off
//   stage.setPartner(look);            // a party's partner stands beside the player on the Gym and Social poses; null sends him away
//   stage.playPartner('thump');        // the partner's emote
//
// Where the party stands is the stage's to say and the page's to draw (Lobby v2, D95): with `tags()` 'float' the stage shows an
// empty pedestal beside the hero while `slots()` says the party has a free slot and there is room for it, and after every frame it
// reports through `onTags` where, in pixels, the hero's pedestal, his partner's and the empty one are (see reportTags).
//
// `active` is true from the moment the scene is built, its shaders are compiled and the first fighter is in it, until the
// dip that ends it is over. Until then the page keeps drawing the arena, so no frame compiles a gym shader.

import * as THREE from 'three';
import { createGymRoom, GHOST, GYM_LIGHTING, PLATFORM } from '../arena/gym/gym-room.js';
import { createGymBackdrop, LAYERS } from '../arena/gym/gym-backdrop.js';
import { createGymFighter } from '../arena/gym/gym-fighter.js';
import {
  FOOTING, GYM_FOV, MOVE_SECONDS, REFERENCE_HEIGHT, applyLens, createPoseTrack, fitHero, freeRect, heroShift, placeGymCamera,
} from '../arena/gym/gym-camera.js';
import { easeInOut } from './walkout-camera.js';
import { CLIPS, PARTNER_DELAY } from '../arena/gym/idle-plan.js';
import { el, reducedMotion } from '../ui/kit.js';
import { validPartnerLook } from '../ui/social-model.js';

const DIP_MS = 160; // between the gym and the arena the picture dips through the backdrop colour for this long
const SLOW_MS = 6000; // a fighter not ready after this long gets the "still loading" line
// A party stands the two fighters 0.9 m either side of the middle, turned 15 degrees toward each other (spec 6.3).
const PARTY_POSES = ['gym', 'social'];
const PARTNER_X = 0.9;
const PARTNER_TURN = (15 * Math.PI) / 180;
const PLATFORM_MIN = 0.4; // the smallest platform under one fighter, in metres: smaller than his feet would look like a plate
const PLATFORM_MIN_PAIR = 0.35; // and under each of two
const SWAY_PX = 30; // how far the drift of the camera (six degrees of yaw) moves the empty pedestal across the picture, at most
const TAG_GAP = 10; // pixels between the foot of the invite tag and the top of the empty pedestal it stands over
const PARTY_WIDTH = 0.8; // metres a fighter takes across with his guard up, added to the space between the two

/**
 * @typedef {'loading'|'slow'|'ready'|'failed'|'lost'} FighterState
 */

export function createGymStage({
  renderer, arenaScene, postFx, tier, roster, veilParent, getLook, layout = () => ({}), tags = () => 'dock', slots = () => false, onTags = () => {}, onFighter = () => {}, onActive = () => {},
}) {
  const canvas = renderer.domElement;
  const camera = new THREE.PerspectiveCamera(GYM_FOV, 1, 0.1, LAYERS.dome + 20); // the sky dome is the farthest thing
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const track = createPoseTrack('gym');

  // The veil: the colour of the gym's backdrop with a soft silhouette, over the canvas while the gym loads and for the
  // dip between scenes. It is made once and kept; CSS (gym.css) fades it.
  const veil = el('div', 'cr-gym-veil'); // off until the gym is entered, so a page that starts on the tour or a fight is never covered
  veil.setAttribute('aria-hidden', 'true');
  const silhouette = el('div', 'cr-gym-silhouette');
  for (const part of ['head', 'torso', 'legs']) silhouette.append(el('span', `cr-gym-silhouette-${part}`));
  veil.append(silhouette);
  veilParent.append(veil);

  let phase = 'off'; // off | loading | on | leaving
  let current = null; // { scene, room, backdrop, fighter, blob, platform, ghost, partner, partnerBlob, partnerPlatform }
  let seconds = 0;
  let leaveTimer = 0;
  let slowTimer = 0;
  let pendingDispose = null;
  let compiling = 0;
  let saved = null; // the arena's exposure and glow, put back on leave
  let hovering = false;
  let fighterState = 'loading';
  let lost = false;
  let canvasSize = [0, 0];
  let wantedPose = 'gym'; // the pose the page asked for; the camera moves there once the gym is drawing
  let framesDrawn = 0; // since the gym became active; the statistics line is written on the second
  let partnerLook = null; // the partner's look, already checked; null when there is no party or the look is not allowed
  let reportedPartner = false; // the line with two fighters in it has been written for this partner
  let platformR = PLATFORM.hero; // the radius of the platforms now, in metres: the biggest that keeps all of them clear of the panels (place)
  let floating = false; // the page lays the party's tags over the picture (tags() said 'float' at the last layout)
  let slotsOn = false; // and the party has a slot to show (slots())
  let apart = 0; // 0 when the player stands in the middle, 1 when the two stand side by side: a move that takes MOVE_SECONDS

  const setFighterState = (state) => {
    if (fighterState === state) return;
    fighterState = state;
    onFighter(state);
  };
  const setVeil = (on) => veil.classList.toggle('is-on', on);

  // ---- Compile ----
  // Every shader the gym draws with is built ahead of the first frame, for both ways of drawing (through the glow's
  // offscreen picture, and straight to the screen), the way lighting.prepare does for the arena. Where the browser
  // compiles in the background the page stays responsive; elsewhere each pass is a pause, so only the one in use runs.
  async function compile(scene) {
    compiling++;
    const offscreen = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const previous = renderer.getRenderTarget();
    const background = renderer.extensions.has('KHR_parallel_shader_compile');
    const outputs = background ? [postFx.enabled, !postFx.enabled] : [postFx.enabled];
    const pending = [];
    try {
      for (const glow of outputs) {
        renderer.setRenderTarget(glow ? offscreen : null);
        if (background) pending.push(renderer.compileAsync(scene, camera).catch(() => {}));
        else renderer.compile(scene, camera);
      }
    } finally {
      renderer.setRenderTarget(previous);
    }
    try {
      await Promise.all(pending);
    } finally {
      offscreen.dispose();
      compiling--;
    }
  }

  // ---- Build ----
  function buildScene() {
    const scene = new THREE.Scene();
    // The sky and the fog are set before any shader of this scene compiles: fog changes the programs (D67).
    const backdrop = createGymBackdrop({ tier });
    scene.background = backdrop.color;
    scene.fog = backdrop.fog;
    scene.add(backdrop.group);
    scene.environment = arenaScene.environment;
    scene.environmentIntensity = GYM_LIGHTING.environmentIntensity;
    const room = createGymRoom({ tier, shadows: renderer.shadowMap.enabled });
    scene.add(room.group);
    const blob = room.addBlob(0, 0);
    const platform = room.addPlatform(0, 0, PLATFORM.hero);
    current = {
      scene, room, backdrop, fighter: null, blob, platform, ghost: null, partner: null, partnerBlob: null, partnerPlatform: null,
    };
    const aspect = canvasSize[1] ? canvasSize[0] / canvasSize[1] : 16 / 9;
    backdrop.setView(aspect);
    room.setView(aspect);
    apart = 0;
    startFighter();
    syncPartner();
    return current;
  }

  // ---- The partner ----
  // A second fighter, made the same way and drawn on the same two poses as the player. It is only here while there is a
  // party with a partner whose look the roster allows; the player moves aside for him once he is built, and back when he goes.
  function startPartner() {
    const mine = current;
    const partner = createGymFighter({
      scene: mine.scene,
      roster,
      // The lite tier plays the bounce idle alone on the second fighter (spec 6.5).
      reduced: () => reducedMotion() || tier.label === 'lite',
      startAt: PARTNER_DELAY,
    });
    mine.partner = partner;
    mine.partnerBlob = mine.room.addBlob(PARTNER_X, 0);
    mine.partnerPlatform = mine.room.addPlatform(PARTNER_X, 0, PLATFORM.pair);
    mine.partnerPlatform.visible = false;
    partner.group.visible = false;
    partner.setLook(partnerLook);
    partner.ready.then(() => {
      if (current !== mine || mine.partner !== partner) return;
      compile(mine.scene).catch((error) => console.warn('[gym] shaders did not compile for the partner:', error));
    }, (error) => {
      if (mine.partner !== partner) return;
      console.warn('[gym] the partner could not be shown:', error?.message ?? error);
    });
  }

  function stopPartner() {
    const mine = current;
    if (!mine?.partner) return;
    mine.partner.dispose();
    if (mine.partnerBlob) mine.room.removeBlob(mine.partnerBlob);
    if (mine.partnerPlatform) mine.room.removePlatform(mine.partnerPlatform);
    mine.partner = null;
    mine.partnerBlob = null;
    mine.partnerPlatform = null;
  }

  // Brings the partner to what is wanted: made when there is a look, thrown away when there is none, rebuilt for a new look.
  function syncPartner() {
    if (!current) return;
    if (!partnerLook) {
      stopPartner();
      return;
    }
    if (!current.partner) startPartner();
    else current.partner.setLook(partnerLook);
  }

  // The two stand side by side only on the poses that show the whole of both, and only once the partner is built.
  const wantsApart = () => Boolean(current?.partner?.built) && PARTY_POSES.includes(wantedPose);

  function placeFighters() {
    if (!current) return;
    const k = easeInOut(Math.min(1, Math.max(0, apart)));
    const mine = current.fighter;
    const x = k === 0 ? 0 : -PARTNER_X * k; // not -0
    mine.group.position.x = x;
    mine.group.rotation.y = PARTNER_TURN * k;
    current.blob.position.x = x;
    // The hero's platform follows him; place() sized it, smaller as a pedestal when a partner stands beside him.
    current.platform.position.x = x;
    current.platform.scale.set(platformR, 1, platformR);
    const partner = current.partner;
    if (!partner) return;
    partner.group.visible = apart > 0;
    partner.group.position.x = PARTNER_X;
    partner.group.rotation.y = -PARTNER_TURN;
    current.partnerBlob.scale.setScalar(apart > 0 ? 1 : 0.0001);
    current.partnerPlatform.visible = apart > 0;
    current.partnerPlatform.position.x = PARTNER_X;
    current.partnerPlatform.scale.set(platformR, 1, platformR);
  }

  function startFighter() {
    const mine = current;
    mine.fighter?.dispose();
    mine.fighter = createGymFighter({ scene: mine.scene, roster, reduced: reducedMotion });
    setFighterState('loading');
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => { if (fighterState === 'loading') setFighterState('slow'); }, SLOW_MS);
    mine.fighter.setLook(getLook());
    mine.fighter.ready.then(async () => {
      if (current !== mine) return;
      relayout();
      await compile(mine.scene);
      if (current !== mine || phase === 'off') return;
      clearTimeout(slowTimer);
      setFighterState('ready');
      if (phase === 'loading') activate();
    }, (error) => {
      if (current !== mine) return;
      clearTimeout(slowTimer);
      console.error('[gym] the fighter could not be loaded:', error);
      setFighterState('failed');
    });
  }

  function activate() {
    phase = 'on';
    saved = {
      exposure: renderer.toneMappingExposure,
      strength: postFx.bloom.strength,
      radius: postFx.bloom.radius,
      threshold: postFx.bloom.threshold,
    };
    renderer.toneMappingExposure = GYM_LIGHTING.exposure;
    postFx.bloom.strength = GYM_LIGHTING.bloomStrength;
    postFx.bloom.radius = GYM_LIGHTING.bloomRadius;
    postFx.bloom.threshold = GYM_LIGHTING.bloomThreshold;
    seconds = 0;
    framesDrawn = 0;
    track.moveTo(wantedPose, 0, true);
    postFx.setScene(current.scene);
    postFx.setCamera(camera);
    place(0);
    setVeil(false);
    onActive(true);
  }

  function deactivate() {
    const wasActive = saved !== null;
    postFx.setScene(arenaScene);
    if (saved) {
      renderer.toneMappingExposure = saved.exposure;
      postFx.bloom.strength = saved.strength;
      postFx.bloom.radius = saved.radius;
      postFx.bloom.threshold = saved.threshold;
      saved = null;
    }
    phase = 'off';
    if (wasActive) onActive(false); // a gym left in the middle of its load was never on
  }

  // Frees what the gym made, one task later so nothing is freed in the middle of a draw.
  function disposeLater() {
    const doomed = current;
    current = null;
    if (!doomed) return;
    const run = () => {
      pendingDispose = null;
      doomed.fighter?.dispose();
      doomed.partner?.dispose();
      doomed.room.dispose();
      doomed.backdrop.dispose();
      doomed.scene.clear();
    };
    pendingDispose = { timer: setTimeout(run, 0), run };
  }

  // A gym entered again before the one task passed: the old one is freed now, so two never exist at once.
  function flushDispose() {
    if (pendingDispose === null) return;
    clearTimeout(pendingDispose.timer);
    pendingDispose.run();
  }

  // ---- Camera ----
  // The free rectangle (the view minus the bars and any panel) is moved to when the layout changes, and the picture
  // slides to it over the same time a pose move takes, so the fighter glides to the middle left by a panel.
  let rect = freeRect(1, 1);
  let rectFrom = rect;
  let rectStart = 0;
  function relayout(animate = false) {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    canvasSize = [width, height];
    current?.backdrop.setView(width / height);
    current?.room.setView(width / height);
    floating = tags() === 'float';
    slotsOn = floating && slots() === true;
    const inset = layout() ?? {};
    // With no panel at a side the hero stands a little right of the middle on a wide screen, so the rail does not crowd him (D65).
    const free = inset.left > 0 || inset.right > 0;
    const next = freeRect(width, height, free ? inset : { ...inset, left: 2 * heroShift(width) });
    if (animate && phase === 'on' && !reducedMotion()) {
      rectFrom = shownRect(seconds);
      rectStart = seconds;
    } else {
      rectFrom = next;
    }
    rect = next;
  }
  function shownRect(now) {
    const k = easeInOut(Math.min(1, Math.max(0, (now - rectStart) / MOVE_SECONDS)));
    const mix = (a, b) => a + (b - a) * k;
    return {
      left: mix(rectFrom.left, rect.left),
      right: mix(rectFrom.right, rect.right),
      top: mix(rectFrom.top, rect.top),
      bottom: mix(rectFrom.bottom, rect.bottom),
      bar: mix(rectFrom.bar, rect.bar),
      stack: mix(rectFrom.stack, rect.stack),
      head: mix(rectFrom.head ?? 0, rect.head ?? 0),
      air: mix(rectFrom.air, rect.air),
      reachLeft: mix(rectFrom.reachLeft, rect.reachLeft),
    };
  }

  function place(now) {
    if (!current) return;
    const [width, height] = canvasSize;
    const fighterHeight = current.fighter.bounds().top;
    const free = shownRect(now);
    // Two fighters side by side must both be in the free width: about 2.5 m across at the pose's own scale.
    const scale = fighterHeight / REFERENCE_HEIGHT;
    const k = easeInOut(Math.min(1, apart));
    const span = apart > 0 ? (2 * PARTNER_X * k + PARTY_WIDTH) / scale : 0;
    // His platform is part of what the fit keeps in the picture, clear of the panels (D85, fitHero).
    const max = PLATFORM.hero + (PLATFORM.pair - PLATFORM.hero) * k;
    // Two pedestals may be smaller than one platform can be: on a phone held upright both must fit in 390 px.
    const min = PLATFORM_MIN - (PLATFORM_MIN - PLATFORM_MIN_PAIR) * k;
    const fit = fitHero(track.at(now), width, height, free, {
      fighterHeight, span, maxRadius: max, minRadius: min, spread: PARTNER_X * k,
    });
    platformR = fit.radius;
    placeGymCamera(camera, fit.pose, now, { reduced: reducedMotion(), fighterHeight });
    applyLens(camera, width, height, fit.offset);
    camera.updateMatrixWorld(true);
  }

  // Where a platform really is on the screen: its rim and the foot of its skirt through the camera, in pixels. Read only.
  function platformBox(platform) {
    const [width, height] = canvasSize;
    if (!platform || !platform.visible || !height) return null;
    const r = platform.scale.x;
    const point = new THREE.Vector3();
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      for (const [y, wide] of [[0, 1], [-FOOTING.drop, FOOTING.skirt]]) {
        point.set(platform.position.x + Math.cos(a) * r * wide, y, platform.position.z + Math.sin(a) * r * wide).project(camera);
        const px = (point.x + 1) * 0.5 * width;
        const py = (1 - point.y) * 0.5 * height;
        left = Math.min(left, px);
        right = Math.max(right, px);
        top = Math.min(top, py);
        bottom = Math.max(bottom, py);
      }
    }
    const round = (v) => Math.round(v * 10) / 10;
    return { left: round(left), right: round(right), top: round(top), bottom: round(bottom) };
  }

  // Where the fighter really is on the screen right now: every vertex of his posed body through the camera. Read only, for
  // the hero fraction of the tests and the preview (D64); the page never calls it. `fraction` is what a viewer sees, the head
  // to the lowest toe (toes are nearer the lens than the head, so a little more than the share on his own axis, which is
  // what the camera module's fit rule speaks of: `axisFraction`).
  function heroBox() {
    const [width, height] = canvasSize;
    const box = height ? current?.fighter?.screenBox(camera, width, height) : null;
    if (!box) return null;
    const corner = new THREE.Vector3();
    const axis = (y) => (1 - corner.set(current.fighter.group.position.x, y, 0).project(camera).y) * 0.5 * height;
    const round = (v, k = 10) => Math.round(v * k) / k;
    return {
      top: round(box.top), bottom: round(box.bottom), left: round(box.left), right: round(box.right), width, height,
      fraction: round((box.bottom - box.top) / height, 1000),
      axisTop: round(axis(box.worldTop)), axisBottom: round(axis(box.worldBottom)),
      axisFraction: round((axis(box.worldBottom) - axis(box.worldTop)) / height, 1000),
      worldTop: round(box.worldTop, 1000), worldBottom: round(box.worldBottom, 1000),
      standing: current.fighter.bounds().top,
    };
  }

  // Where a fighter really is on the screen, every vertex of his posed body, in pixels: for the party tests and the preview, which
  // check that nothing the page lays over the picture covers a fighter (Lobby v2 repair, D74). Null until he is built and drawn.
  function boxOf(fighter) {
    const [width, height] = canvasSize;
    const box = height && fighter.built && fighter.group.visible ? fighter.screenBox(camera, width, height) : null;
    if (!box) return null;
    const round = (v) => Math.round(v * 10) / 10;
    return {
      top: round(box.top), bottom: round(box.bottom), left: round(box.left), right: round(box.right),
    };
  }

  // ---- Where the party's slots are, for the page ----
  // The empty pedestal is shown only where the page lays tags over the picture, the party has a slot to fill, no partner stands in
  // the picture, the pose shows the whole fighter and the pedestal fits: whole in the free width, clear of the hero's own. Made the
  // first time it is wanted. The report is the pixels, from the middle of the window, of each pedestal's middle (`hero`, `partner`),
  // and of the empty pedestal's tag (`ghost`: dx across and y down from the top, where the tag's foot stands, TAG_GAP over the pedestal's far rim), with the
  // free width (`free`, in pixels from the left edge) so the page can find a place for the tag when there is no pedestal to put it over.
  const spot = new THREE.Vector3();
  const projectX = (x, y, z) => {
    const [width, height] = canvasSize;
    spot.set(x, y, z).project(camera);
    return { x: (spot.x + 1) * 0.5 * width, y: (1 - spot.y) * 0.5 * height };
  };
  function reportTags(now) {
    if (!current) return;
    const [width, height] = canvasSize;
    if (!floating || !height) {
      if (current.ghost) current.ghost.visible = false;
      onTags({ float: false });
      return;
    }
    const free = shownRect(now);
    const hero = projectX(current.platform.position.x, 0, current.platform.position.z);
    const partner = current.partner && apart > 0 ? projectX(current.partnerPlatform.position.x, 0, 0) : null;
    let ghost = null;
    const wanted = slotsOn && PARTY_POSES.includes(wantedPose) && !current.partner?.built;
    if (wanted && !current.ghost) current.ghost = current.room.addPlatform(GHOST.x, GHOST.z, GHOST.radius, { dim: true });
    if (current.ghost) {
      current.ghost.visible = wanted;
      if (wanted) {
        const box = platformBox(current.ghost);
        // The camera sways six degrees either way, which moves the pedestal sideways by a hand's breadth: allowed for, so it is never in and out.
        const fits = box !== null && box.left - SWAY_PX >= free.left + 12 && box.right + SWAY_PX <= free.right - 12;
        current.ghost.visible = fits;
        if (fits) {
          // Centred over the pedestal, its foot a hand (TAG_GAP) over the pedestal's farthest rim, so the tag and the pedestal read as one slot.
          const at = projectX(GHOST.x, 0, GHOST.z);
          ghost = { dx: at.x - width / 2, y: box.top - TAG_GAP };
        }
      }
    }
    onTags({
      float: true, hero: hero.x - width / 2, partner: partner ? partner.x - width / 2 : null, ghost, wanted, free: { left: free.left, right: free.right }, width,
    });
  }

  // One line of scene statistics in the console, in the form the arena writes: what a frame of the gym costs (6.5). It
  // draws once more with the counters kept, because the glow's passes would otherwise reset them.
  function report(label = '') {
    const info = renderer.info;
    info.autoReset = false;
    info.reset();
    postFx.render();
    const { calls, triangles } = info.render;
    const { geometries, textures } = info.memory;
    info.autoReset = true;
    console.info(
      `[gym]${label} drawCalls=${calls} triangles=${triangles} geometries=${geometries} textures=${textures} programs=${info.programs.length} `
      + `lights=${current.room.lightCount} shadows=${current.room.shadows} quality=${tier.label}`,
    );
  }

  // ---- Pointer: a click on the fighter is a taunt ----
  function pick(event) {
    if (!current || phase !== 'on') return false;
    const box = canvas.getBoundingClientRect();
    ndc.set(((event.clientX - box.left) / box.width) * 2 - 1, -(((event.clientY - box.top) / box.height) * 2 - 1));
    raycaster.setFromCamera(ndc, camera);
    return current.fighter.hit(raycaster);
  }
  const onPointerDown = (event) => {
    if (event.button !== 0 || event.target !== canvas) return;
    if (pick(event)) current.fighter.play('taunt');
  };
  const onPointerMove = (event) => {
    if (event.target !== canvas) return;
    const over = pick(event);
    if (over !== hovering) {
      hovering = over;
      canvas.style.cursor = over ? 'pointer' : '';
    }
  };
  const onLost = () => { lost = true; setVeil(true); setFighterState('lost'); };
  const onRestored = () => {
    lost = false;
    if (phase === 'on') setVeil(false);
    setFighterState('ready');
  };

  const onResize = () => relayout();

  function listen(on) {
    const method = on ? 'addEventListener' : 'removeEventListener';
    canvas[method]('pointerdown', onPointerDown);
    canvas[method]('pointermove', onPointerMove);
    canvas[method]('webglcontextlost', onLost);
    canvas[method]('webglcontextrestored', onRestored);
    window[method]('resize', onResize);
  }

  return {
    /** The canvas the gym draws is the page's; this is true while the loop should draw the gym scene. */
    get active() { return phase === 'on' || phase === 'leaving'; },
    get phase() { return phase; },
    /** True while shaders compile; the loop draws nothing meanwhile, as for the arena's own compile. */
    get compiling() { return compiling > 0; },
    get scene() { return current?.scene ?? null; },
    camera,
    get fighterState() { return fighterState; },
    /** True when the frame needs the shadow map drawn again: only a real shadow of a moving fighter does. */
    get wantsShadow() { return Boolean(current) && renderer.shadowMap.enabled && current.room.shadows; },

    enter() {
      if (phase === 'leaving') {
        clearTimeout(leaveTimer);
        phase = 'on';
        setVeil(lost);
        return;
      }
      if (phase !== 'off') return;
      flushDispose();
      phase = 'loading';
      setVeil(true);
      relayout();
      listen(true);
      buildScene();
    },

    leave() {
      if (phase === 'off') return;
      const finish = () => {
        deactivate();
        listen(false);
        clearTimeout(slowTimer);
        canvas.style.cursor = '';
        hovering = false;
        setVeil(false);
        disposeLater();
      };
      if (phase === 'leaving') return;
      if (phase === 'loading' || reducedMotion()) {
        finish();
        return;
      }
      phase = 'leaving';
      setVeil(true);
      leaveTimer = setTimeout(finish, DIP_MS);
    },

    /** Once per drawn frame while active: the fighter, the room and the camera. */
    frame(dt) {
      if (!current || (phase !== 'on' && phase !== 'leaving')) return;
      const step = Math.min(Math.max(dt, 0), 0.1);
      seconds += step;
      const reduced = reducedMotion();
      current.fighter.update(step);
      const wanted = wantsApart() ? 1 : 0;
      apart = reduced ? wanted : apart + Math.sign(wanted - apart) * Math.min(Math.abs(wanted - apart), step / MOVE_SECONDS);
      if (apart > 0 || wanted > 0) current.partner?.update(step);
      placeFighters();
      current.room.update(step, { bagActive: current.fighter.clip === CLIPS.bag, reduced, seconds });
      current.backdrop.update(step, { reduced, seconds });
      postFx.setScene(current.scene);
      postFx.setCamera(camera);
      place(seconds);
      reportTags(seconds);
      if (canvasSize[0] !== (canvas.clientWidth || canvasSize[0]) || canvasSize[1] !== (canvas.clientHeight || canvasSize[1])) relayout();
      if (++framesDrawn === 2) report();
      // Once for each partner, the cost of a frame with two fighters in the picture (spec 6.5).
      if (apart >= 1 && !reportedPartner && current.partner?.built) {
        reportedPartner = true;
        report(' (two fighters)');
      }
      if (!current.partner) reportedPartner = false;
    },

    /** The Taunt button: true when a taunt started. */
    taunt() {
      return Boolean(current && phase === 'on' && current.fighter.play('taunt'));
    },

    /** Try again after a fighter that did not load. */
    retry() {
      if (!current || fighterState !== 'failed') return;
      startFighter();
    },

    /** The Shadows setting changed: the room's light and every gym material are rebuilt for it, then compiled again. */
    preferencesChanged() {
      if (!current) return;
      const mine = current;
      mine.room.setShadows(renderer.shadowMap.enabled);
      mine.scene.traverse((object) => {
        if (object.material) for (const material of [].concat(object.material)) material.needsUpdate = true;
      });
      compile(mine.scene).catch((error) => console.warn('[gym] shaders did not compile again:', error));
    },

    /** Re-measures the bars and panels; the shell calls it when they change (a tab opens, text size, orientation). The picture slides to the new free area. */
    relayout: () => relayout(true),

    /** Moves the camera to a pose ('gym', 'body', 'skin', 'shorts', 'gloves', ...); a cut with reduced motion or before the gym draws. */
    pose(name) {
      if (name === wantedPose) return;
      wantedPose = name;
      if (phase === 'on') track.moveTo(name, seconds, reducedMotion());
    },

    /** The committed look changed (a pick, a slider, an equipped item): the fighter rebuilds for it if it differs. */
    setLook() {
      const look = getLook();
      if (look) current?.fighter?.setLook(look);
    },

    /** A hover's patch over the committed look, or null to take it off. */
    preview(patch) {
      current?.fighter?.preview(patch);
    },

    /**
     * A party's partner: the look he sent. It is untrusted (another player's page made it), so it is checked against the
     * roster first; a look that is not allowed, or null, means no second fighter (the slot says "look not loaded").
     * Returns true when the partner will be drawn.
     */
    setPartner(look) {
      partnerLook = validPartnerLook(look, roster) ? structuredClone(look) : null;
      syncPartner();
      return partnerLook !== null;
    },

    /** The partner's emote ('taunt', 'pump', 'thump' or 'battlecry'); true when it started. */
    playPartner(name) {
      return Boolean(current?.partner?.built && apart > 0 && current.partner.play(name));
    },

    /** What the GPU holds, for the leak check: geometries and textures the renderer has made. */
    memory() {
      const { geometries, textures } = renderer.info.memory;
      return { geometries, textures };
    },

    /** The fighter's state of the camera for tests. */
    debug() {
      return {
        phase,
        fighter: fighterState,
        clip: current?.fighter.clip ?? null,
        taunting: current?.fighter.taunting ?? false,
        camera: camera.position.toArray().map((v) => Math.round(v * 1000) / 1000),
        lights: current?.room.lightCount ?? 0,
        backdrop: current ? { parts: current.backdrop.parts, motes: current.backdrop.moteCount, beams: current.backdrop.beams, platforms: current.room.platformCount, fog: Boolean(current.scene.fog) } : null,
        shadows: current?.room.shadows ?? false,
        hipScale: current?.fighter.hipScale ?? null,
        partner: current?.partner
          ? {
            built: current.partner.built, clip: current.partner.clip, look: current.partner.look, visible: current.partner.group.visible, x: current.partner.group.position.x, box: boxOf(current.partner),
          }
          : null,
        apart: Math.round(apart * 1000) / 1000,
        hero: heroBox(),
        platform: current ? { radius: Math.round(platformR * 1000) / 1000, box: platformBox(current.platform), partner: platformBox(current.partnerPlatform), ghost: platformBox(current.ghost) } : null,
        tags: { floating, slots: slotsOn },
        playerX: Math.round((current?.fighter.group.position.x ?? 0) * 1000) / 1000,
      };
    },

    /** The fighter, for the Taunt tests and the preview. */
    get fighter() { return current?.fighter ?? null; },
  };
}
