// Entry point: renderer, arena, lighting, cameras, the screens and the render loop.
//
// The page moves between five screens: menu, tour (the arena viewer), walkout,
// fight and result. src/shell/screen-flow.js holds the rules; this file builds
// the parts and connects them to the page.
//
// Keys the page owns (every other key belongs to the fight):
//   Enter    skip the walkout, rematch on the result screen (a tap does the same)
//   Escape   back to the menu
//   G glow, P frame counter
//   In the arena tour only: 1-6 viewpoint, L lighting, T walkout or fight mode
//
// Choices in the URL:
//   ?screen=menu|tour|fight     where to start; fight begins at once with the default fighters
//   ?view=upper&light=fight&mode=fight   viewer settings; any of these, or fov, tone or bloom, opens the tour
//   ?cam=x,y,z&target=x,y,z     a free viewpoint, for close-up checks (opens the tour)
//   ?quality=high|medium|lite   overrides the automatic choice for this machine
//   ?aa=on|off                  edge smoothing; the quality tier picks by default
//   ?fps=1                      starts with the frame counter showing

import * as THREE from 'three';
import { createArena } from './arena/arena.js';
import { createLighting } from './arena/lighting.js';
import { createCameraRig } from './arena/camera-views.js';
import { createPostFx } from './arena/post-fx.js';
import { TARGET_FPS, chooseTier, createGovernor, probeGraphicsName } from './quality.js';
import { createFight, roster } from './shell/fight-source.js';
import { checkEvent, checkFight, checkRoster, checkState } from './shell/fight-contract.js';
import { createScreenFlow } from './shell/screen-flow.js';
import { createMenu } from './ui/menu.js';
import { createHud } from './ui/hud.js';

const container = document.getElementById('stage');
const hint = document.getElementById('hint');
const controls = document.getElementById('controls');
const ui = document.getElementById('ui');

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
// The page's own camera: orbit in the tour, scripted in the menu and walkout.
// During a fight the page draws through the fight's camera instead.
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

let flow = null; // the screens; made further down, once its parts exist

// Keeps the picture's shape right on both cameras when the window changes.
function resize() {
  const { clientWidth, clientHeight } = container;
  renderer.setSize(clientWidth, clientHeight);
  postFx.setSize(clientWidth, clientHeight);
  for (const each of [camera, flow?.fight?.camera]) {
    if (!each) continue;
    each.aspect = clientWidth / clientHeight;
    each.updateProjectionMatrix();
  }
}
// A fight brings its own camera; the page gives it the arena's viewing range.
function fitCamera(fightCamera) {
  fightCamera.near = 0.2;
  fightCamera.far = 400;
  fightCamera.aspect = container.clientWidth / container.clientHeight;
  fightCamera.updateProjectionMatrix();
}
// Keeps the frame rate on target by lowering the drawing resolution when needed.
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
  if (arena.mode !== mode) arena.setMode(mode);
  governor.setTarget(TARGET_FPS[arena.mode]);
}
// The fight-mode backdrop is a picture of the stands, so it is taken again
// whenever the lights change.
function setLights(name) {
  if (lighting.preset === name) return;
  lighting.setPreset(name);
  shadowsStale = true;
  arena.refreshBackdrop();
}
setMode(params.get('mode') === 'fight' ? 'fight' : 'walkout');

// ---- Status line and tour buttons --------------------------------------
// Both belong to the tour. Outside it the line only appears for the frame counter.
let showFps = params.get('fps') === '1';
let lastShownFps = -1;
function describe() {
  const inTour = flow.screen === 'tour';
  const parts = inTour
    ? [
      `${arena.seatCount.toLocaleString('en-US')} seats`,
      `${arena.peopleCount.toLocaleString('en-US')} people`,
      `view: ${cameraRig.view}`,
      `lights: ${lighting.preset}`,
      `mode: ${arena.mode}`,
      `quality: ${tier.label}`,
    ]
    : [`screen: ${flow.screen}`, `quality: ${tier.label}`];
  if (showFps) parts.push(`${governor.fps} fps (target ${governor.target})`, `resolution ${Math.round(governor.scale * 100)}%`, `quality ${tier.label}`);
  hint.textContent = parts.join(' | ');
  hint.hidden = !inTour && !showFps;
  hint.classList.toggle('is-counter', !inTour);
}

// On-screen buttons for the same actions as the keys, so it works on touch.
// `isOn` is left out for a button that is not a switch.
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
for (const name of cameraRig.names) addButton(name, () => cameraRig.view === name, () => cameraRig.setView(name));
addButton('fight lights', () => lighting.preset === 'fight', () => setLights(lighting.preset === 'fight' ? 'house' : 'fight'));
addButton('fight mode', () => arena.mode === 'fight', () => setMode(arena.mode === 'fight' ? 'walkout' : 'fight'));
addButton('glow', () => postFx.enabled, () => { postFx.enabled = !postFx.enabled; });
addButton('menu', null, () => flow.toMenu());

function refreshUi() {
  describe();
  for (const { button, isOn } of buttons) if (isOn) button.setAttribute('aria-pressed', String(isOn()));
}

// ---- Screens -------------------------------------------------------------
// The way out of a fight for a touch screen, where there is no Escape key.
const exitButton = document.createElement('button');
exitButton.type = 'button';
exitButton.id = 'exit';
exitButton.textContent = 'Menu';
exitButton.hidden = true;
exitButton.addEventListener('click', () => flow.toMenu());
ui.append(exitButton);

for (const problem of checkRoster(roster)) console.warn(`[shell] roster contract: ${problem}`);
const menu = createMenu(ui, roster);
const hud = createHud(ui);

flow = createScreenFlow({
  scene, arena, lighting, cameraRig, camera, postFx,
  setMode, setLights, fitCamera,
  menu, hud, createFight, roster, checkFight, checkState, checkEvent,
  showViewerChrome(visible) { controls.hidden = !visible; },
  toggleFrameCounter() { showFps = !showFps; },
  onChange(screen) {
    document.documentElement.dataset.screen = screen;
    exitButton.hidden = !['walkout', 'fight', 'result'].includes(screen);
    refreshUi();
  },
});
menu.onFight((choices) => flow.startFight(choices ?? menu.getChoices()));
menu.onTour(() => flow.toTour());

window.addEventListener('keydown', (event) => {
  if (!flow.handleKey(event)) return;
  if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
  refreshUi();
});
// A click or tap anywhere skips the walkout once the fight has loaded, and
// starts a rematch on the result screen. Presses on a button are that button's.
window.addEventListener('pointerdown', (event) => {
  if (event.target instanceof Element && event.target.closest('button, select, a')) return;
  if (flow.tap()) refreshUi();
});

// For tests and for trying things from the browser console.
window.cageRivalsShell = {
  get screen() { return flow.screen; },
  get fight() { return flow.fight; },
  startFight: (choices = menu.getChoices(), options) => flow.startFight(choices, options),
  toMenu: () => flow.toMenu(),
  toTour: () => flow.toTour(),
  skip: () => flow.skip(),
};

// Where to start. Links made for the old viewer still open the viewer.
const VIEWER_PARAMS = ['view', 'cam', 'target', 'mode', 'light', 'fov', 'tone', 'bloom'];
const asked = params.get('screen');
const firstScreen = ['menu', 'tour', 'fight'].includes(asked)
  ? asked
  : VIEWER_PARAMS.some((name) => params.has(name)) ? 'tour' : 'menu';
if (firstScreen === 'tour') flow.toTour();
else if (firstScreen === 'fight') flow.startFight(roster.defaults, { skipWalk: true });
else flow.toMenu();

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
const timer = new THREE.Timer();
renderer.setAnimationLoop((now) => {
  if (compiling > 0 || !governor.shouldDraw(now)) return;
  timer.update(now);
  // The screen moves its camera or runs the fight; then the frame is drawn
  // through whichever camera that screen uses.
  flow.update(timer.getDelta(), now);
  arena.update(timer.getElapsed(), flow.activeCamera);
  postFx.setCamera(flow.activeCamera);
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
