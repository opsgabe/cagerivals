// Entry point: renderer, arena, lighting, camera and the render loop.
//
// The page opens in play mode: you fight the CPU in the cage (keys are listed in src/gameplay/fight.js).
// P switches between play mode and the free camera for looking around the arena.
// Keys: P play or free camera, L lighting; in free camera also 1-6 viewpoint.
// Glow, walkout or fight mode and the frame counter are buttons only, because B, M and F belong to the fight.
// The same choices can be set in the URL:
//   ?fight=0                    start in the free camera instead of play mode
//   ?view=upper&light=fight&mode=fight&fps=1
//   ?quality=high|medium|lite   overrides the automatic choice for this machine
//   ?aa=on|off                  edge smoothing; the quality tier picks by default
//   ?cam=x,y,z&target=x,y,z     a free viewpoint, for close-up checks

import * as THREE from 'three';
import { createArena } from './arena/arena.js';
import { createLighting } from './arena/lighting.js';
import { createCameraRig } from './arena/camera-views.js';
import { createPostFx } from './arena/post-fx.js';
import { TARGET_FPS, chooseTier, createGovernor, probeGraphicsName } from './quality.js';
import { createFight } from './gameplay/fight.js';
import { createHud } from './ui/hud.js';

const container = document.getElementById('stage');
const hint = document.getElementById('hint');
const controls = document.getElementById('controls');
const hud = createHud(document.getElementById('hud'));

const params = new URLSearchParams(window.location.search);
const TONES = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping };

// The tier comes first because it decides whether the renderer smooths edges.
const tier = chooseTier(probeGraphicsName(), params.get('quality'));
const smooth = params.has('aa') ? params.get('aa') !== 'off' : tier.antialias;
const renderer = new THREE.WebGLRenderer({ antialias: smooth, powerPreference: 'high-performance' });
const basePixelRatio = Math.min(window.devicePixelRatio, tier.maxPixelRatio);
renderer.setPixelRatio(basePixelRatio);
renderer.toneMapping = TONES[params.get('tone')] ?? THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = tier.shadows;
renderer.shadowMap.type = THREE.PCFShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.2, 400);

const arena = createArena({ renderer, tier });
scene.add(arena.group);

const postFx = createPostFx(renderer, scene, camera);
postFx.enabled = tier.bloom && params.get('bloom') !== 'off';
const lighting = createLighting(scene, renderer, arena, postFx);
lighting.setLightSet(tier.lightSet, tier.shadows);
const cameraRig = createCameraRig(camera, renderer.domElement);

lighting.setPreset(lighting.names.includes(params.get('light')) ? params.get('light') : 'house');

// The arena and its lights never move, so the shadow map is drawn again only
// when something asks for it: a lighting change, the people arriving, or
// anything that is not part of the arena (the fighters) being in the scene.
renderer.shadowMap.autoUpdate = false;
let shadowsStale = true;
const fixedParts = new Set(scene.children);
const hasMovingParts = () => scene.children.some((child) => child.visible && !fixedParts.has(child));
cameraRig.setView(cameraRig.names.includes(params.get('view')) ? params.get('view') : 'overview');
const triple = (name) => (params.get(name) ?? '').split(',').map(Number);
if (triple('cam').length === 3 && triple('target').length === 3 && ![...triple('cam'), ...triple('target')].some(Number.isNaN)) {
  cameraRig.setCustom(triple('cam'), triple('target'));
}
if (Number(params.get('fov')) > 0) camera.fov = Number(params.get('fov'));

// Play mode: the fight drives the camera and reads the keyboard. Free camera: orbit controls, fight paused.
const fight = createFight({ scene, arena, camera });
fight.onEvent((event) => hud.message(event));
let playing = false;
let savedPreset = lighting.preset;
let savedMode = arena.mode;
function setPlaying(on) {
  if (on === playing) return;
  playing = on;
  cameraRig.controls.enabled = !on;
  hud.setVisible(on);
  if (on) {
    savedPreset = lighting.preset;
    savedMode = arena.mode;
    setLighting(() => lighting.setPreset('fight')); // lights first, so the backdrop is baked once, already lit
    setMode('fight');
  } else {
    // Back to the mode and lights from before: the free camera can see the whole arena, which
    // fight mode only paints on as a flat backdrop.
    setMode(savedMode);
    setLighting(() => lighting.setPreset(savedPreset));
    cameraRig.setView(cameraRig.view);
  }
}

// Keeps the frame rate on target by lowering the drawing resolution when needed.
function resize() {
  const { clientWidth, clientHeight } = container;
  renderer.setSize(clientWidth, clientHeight);
  postFx.setSize(clientWidth, clientHeight);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
}
const governor = createGovernor({
  tier,
  applyScale(scale) {
    renderer.setPixelRatio(basePixelRatio * scale);
    postFx.setPixelRatio(basePixelRatio * scale);
    resize();
  },
});
window.addEventListener('resize', resize);
resize();

// Walkout mode shows everything at 30 frames a second; fight mode drops the
// far stands to a baked backdrop and aims for 60.
function setMode(mode) {
  arena.setMode(mode);
  governor.setTarget(TARGET_FPS[arena.mode]);
}
function setLighting(change) {
  change();
  shadowsStale = true;
  arena.refreshBackdrop();
}

let showFps = params.get('fps') === '1';
function describe() {
  const parts = [
    `${arena.seatCount.toLocaleString('en-US')} seats`,
    `${arena.peopleCount.toLocaleString('en-US')} people`,
    `view: ${cameraRig.view}`,
    `lights: ${lighting.preset}`,
    `mode: ${arena.mode}`,
    `quality: ${tier.label}`,
  ];
  if (showFps) parts.push(`${governor.fps} fps (target ${governor.target})`, `resolution ${Math.round(governor.scale * 100)}%`);
  hint.textContent = parts.join(' | ');
}

// On-screen buttons for the same actions as the keys, so it works on touch.
const buttons = [];
function addButton(label, isOn, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', () => {
    action();
    refreshUi();
  });
  controls.appendChild(button);
  buttons.push({ button, isOn });
}
addButton('play', () => playing, () => setPlaying(!playing));
for (const name of cameraRig.names) addButton(name, () => !playing && cameraRig.view === name, () => { setPlaying(false); cameraRig.setView(name); });
addButton('fight lights', () => lighting.preset === 'fight', () => setLighting(() => lighting.toggle()));
addButton('fight mode', () => arena.mode === 'fight', () => setMode(arena.mode === 'fight' ? 'walkout' : 'fight'));
addButton('frame counter', () => showFps, () => { showFps = !showFps; });
addButton('glow', () => postFx.enabled, () => { postFx.enabled = !postFx.enabled; });

function refreshUi() {
  describe();
  for (const { button, isOn } of buttons) button.setAttribute('aria-pressed', String(isOn()));
}

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  const index = Number(event.key) - 1;
  if (key === 'p') setPlaying(!playing);
  else if (key === 'l') setLighting(() => lighting.toggle());
  else if (!playing && index >= 0 && index < cameraRig.names.length) cameraRig.setView(cameraRig.names[index]);
  else return;
  refreshUi();
});

setMode(params.get('mode') === 'fight' ? 'fight' : 'walkout');
if (params.get('fight') !== '0') setPlaying(true);
refreshUi();

// Shaders are prepared ahead of use, for both lighting presets, so neither
// the first frame nor the first change of lights stalls the page while they
// compile. While a batch compiles nothing is drawn: the last picture stays up
// and the page keeps responding, instead of freezing inside a frame.
let compiling = 0;
function prepareShaders() {
  compiling++;
  // Both ways of drawing where the browser compiles in the background; only
  // the one in use where every compile is a pause.
  const outputs = renderer.extensions.has('KHR_parallel_shader_compile')
    ? [postFx.enabled, !postFx.enabled]
    : [postFx.enabled];
  return lighting.prepare(renderer, scene, camera, outputs).finally(() => { compiling--; });
}
prepareShaders();

// The people join the scene before this runs, and no frame is drawn in
// between, so their materials are compiled here and not in the next frame.
arena.peopleReady.then(async () => {
  await prepareShaders();
  lighting.refresh();
  shadowsStale = true;
  arena.refreshBackdrop();
  report = 'full';
  refreshUi();
});

// One line of scene statistics in the console: once when the building is
// drawn and again when the people have joined it.
let report = 'building';
let lastShownFps = -1;
const timer = new THREE.Timer();
renderer.setAnimationLoop((now) => {
  if (compiling > 0 || !governor.shouldDraw(now)) return;
  timer.update(now);
  if (playing) fight.update(timer.getDelta());
  else cameraRig.update();
  arena.update(timer.getElapsed(), camera);
  if (playing) hud.update(fight.getState());
  if (shadowsStale || hasMovingParts()) renderer.shadowMap.needsUpdate = true;
  shadowsStale = false;
  postFx.render();
  if (showFps && governor.fps !== lastShownFps) {
    lastShownFps = governor.fps;
    describe();
  }
  if (report) {
    const tag = report;
    report = null;
    renderer.info.autoReset = false;
    renderer.info.reset();
    postFx.render();
    const { calls, triangles } = renderer.info.render;
    const { textures } = renderer.info.memory;
    const programs = renderer.info.programs.length;
    renderer.info.autoReset = true;
    console.info(
      `[arena] ${tag} seats=${arena.seatCount} people=${arena.peopleCount} drawCalls=${calls} triangles=${triangles} ` +
      `textures=${textures} programs=${programs} mode=${arena.mode} quality=${tier.label}`,
    );
    document.documentElement.dataset.ready = 'true';
    if (tag === 'full') document.documentElement.dataset.people = 'ready';
  }
});
