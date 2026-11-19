// Entry point: renderer, arena, lighting, cameras, the screens and the render loop.
//
// The page moves between five screens: menu, tour (the arena viewer), walkout,
// fight and result. src/shell/screen-flow.js holds the rules; this file builds
// the parts and connects them to the page.
//
// Keys the page owns (every other key belongs to the fight):
//   Enter    skip the walkout (a tap does the same), rematch on the result screen
//   Escape   pause or resume a fight; close the top dialog; back out of the
//            fighter setup, the tour, the walkout or the result
//   G glow, P frame counter
//   In the arena tour only: 1-6 viewpoint, L lighting, T walkout or fight mode
//
// Saved settings (src/ui/preferences.js) are read before anything is built,
// because the quality tier decides what the arena is made of. The URL still
// wins over them, so test links keep working.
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
import * as fightSource from './shell/fight-source.js';
import { checkControls, checkEvent, checkFight, checkRoster, checkState } from './shell/fight-contract.js';
import { createScreenFlow } from './shell/screen-flow.js';
import { createMenu } from './ui/menu.js';
import { createHud } from './ui/hud.js';
import { confirmDialog, topDialog } from './ui/overlay.js';
import { DEFAULT_PREFERENCES, clearPreferences, loadPreferences, savePreferences } from './ui/preferences.js';
import { createSettings } from './ui/settings.js';
import { createControlsPanel } from './ui/controls.js';
import { createPauseMenu } from './ui/pause.js';
import { createResultPanel } from './ui/result.js';

const { createFight, roster } = fightSource;
// Only the bindings that actually do something in this fight module, if it says.
const fightControls = Array.isArray(fightSource.controls) ? fightSource.controls : [];

const container = document.getElementById('stage');
const hint = document.getElementById('hint');
const controls = document.getElementById('controls');
const ui = document.getElementById('ui');

const params = new URLSearchParams(window.location.search);
const TONES = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping };

const saved = loadPreferences();
for (const problem of saved.problems) console.warn(`[settings] ${problem}`);
let preferences = saved.preferences;
applyMotionPreference(preferences);

// The tier comes first because it decides whether the renderer smooths edges.
// Only a quality the tiers know counts from the URL; anything else falls back to the saved choice.
const urlQuality = ['high', 'medium', 'lite', 'low'].includes(params.get('quality')) ? params.get('quality') : null;
const askedQuality = urlQuality ?? (preferences.quality === 'auto' ? null : preferences.quality);
const tier = chooseTier(probeGraphicsName(), askedQuality);
const smooth = params.has('aa') ? params.get('aa') !== 'off' : tier.antialias;
const renderer = new THREE.WebGLRenderer({ antialias: smooth, powerPreference: 'high-performance' });
// The picture's resolution before the governor scales it: the screen's own,
// capped by the tier or by the Resolution setting.
const pixelCap = (prefs) => (prefs.resolution === 'auto' ? tier.maxPixelRatio : Number(prefs.resolution));
let basePixelRatio = Math.min(window.devicePixelRatio, pixelCap(preferences));
renderer.setPixelRatio(basePixelRatio);
renderer.toneMapping = TONES[params.get('tone')] ?? THREE.ACESFilmicToneMapping;
const choose = (setting, automatic) => (setting === 'auto' ? automatic : setting === 'on');
renderer.shadowMap.enabled = choose(preferences.shadows, tier.shadows);
renderer.shadowMap.type = THREE.PCFShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// The page's own camera: orbit in the tour, scripted in the menu and walkout.
// During a fight the page draws through the fight's camera instead.
const camera = new THREE.PerspectiveCamera(45, 1, 0.2, 400);

const arena = createArena({ renderer, tier });
scene.add(arena.group);

const postFx = createPostFx(renderer, scene, camera);
postFx.enabled = params.has('bloom') ? params.get('bloom') !== 'off' : choose(preferences.glow, tier.bloom);
const lighting = createLighting(scene, renderer, arena, postFx);
lighting.setLightSet(tier.lightSet, renderer.shadowMap.enabled);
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
// A paused fight is not moving, so it is drawn only a few times a second
// (enough for the dimmed HUD and any dialog to stay responsive).
const PAUSED_FPS = 10;
let paused = false;
function setMode(mode) {
  if (arena.mode !== mode) arena.setMode(mode);
  governor.setTarget(paused ? PAUSED_FPS : TARGET_FPS[arena.mode]);
}
function setPausedRate(next) {
  paused = next;
  governor.setTarget(paused ? PAUSED_FPS : TARGET_FPS[arena.mode]);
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
let showFps = params.has('fps') ? params.get('fps') === '1' : preferences.frameCounter;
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
    : [];
  if (showFps) parts.push(`${governor.fps} fps (target ${governor.target})`, `resolution ${Math.round(governor.scale * 100)}%`);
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
    action(button);
    refreshUi();
  });
  controls.appendChild(button);
  buttons.push({ button, isOn });
}
for (const name of cameraRig.names) addButton(name, () => cameraRig.view === name, () => cameraRig.setView(name));
addButton('fight lights', () => lighting.preset === 'fight', () => setLights(lighting.preset === 'fight' ? 'house' : 'fight'));
addButton('fight mode', () => arena.mode === 'fight', () => setMode(arena.mode === 'fight' ? 'walkout' : 'fight'));
addButton('glow', () => postFx.enabled, () => changeSetting('glow', postFx.enabled ? 'off' : 'on'));
addButton('settings', null, (button) => settings.open(button));
addButton('menu', null, () => flow.toMenu());

function refreshUi() {
  describe();
  for (const { button, isOn } of buttons) if (isOn) button.setAttribute('aria-pressed', String(isOn()));
}

// ---- Settings ------------------------------------------------------------
// Each saved setting is applied to the running page at once, except quality,
// which decides what the arena is built from and so waits for a reload.
let storageWorks = saved.available;

function applyMotionPreference(prefs) {
  const root = document.documentElement;
  if (prefs.reduceMotion === 'system') delete root.dataset.reduceMotion;
  else root.dataset.reduceMotion = String(prefs.reduceMotion === 'on');
}

// Applies only what changed from `before`, so a URL override (?bloom=, ?fps=)
// holds until the player changes that same setting.
function applyPreferences(prefs, before) {
  const changed = (key) => !before || before[key] !== prefs[key];
  if (changed('reduceMotion')) applyMotionPreference(prefs);
  if (changed('glow')) postFx.enabled = choose(prefs.glow, tier.bloom);
  const shadows = choose(prefs.shadows, tier.shadows);
  if (changed('shadows') && renderer.shadowMap.enabled !== shadows) {
    renderer.shadowMap.enabled = shadows;
    lighting.setLightSet(tier.lightSet, shadows);
    // Shadows on or off changes every lit shader, so the materials rebuild;
    // they are compiled again ahead of use and the fight backdrop retaken.
    scene.traverse((object) => {
      if (object.material) for (const material of [].concat(object.material)) material.needsUpdate = true;
    });
    prepareShaders().then(() => {
      shadowsStale = true;
      arena.refreshBackdrop();
    });
  }
  const ratio = Math.min(window.devicePixelRatio, pixelCap(prefs));
  if (changed('resolution') && ratio !== basePixelRatio) {
    basePixelRatio = ratio;
    renderer.setPixelRatio(basePixelRatio * governor.scale);
    postFx.setPixelRatio(basePixelRatio * governor.scale);
    resize();
  }
  if (changed('frameCounter')) showFps = prefs.frameCounter;
}

// What is actually running, for the 'Automatic (...)' hints in Settings.
const effective = () => ({
  tier: tier.label, glow: postFx.enabled, shadows: renderer.shadowMap.enabled,
  pixelRatio: basePixelRatio, storage: storageWorks,
});

function setPreferences(next) {
  const before = preferences;
  preferences = { ...DEFAULT_PREFERENCES, ...next };
  applyPreferences(preferences, before);
  storageWorks = savePreferences(preferences);
  settings.setPreferences(preferences);
  settings.setEffective(effective());
  settings.setStatus(storageWorks ? 'Saved' : 'Applied for now. This browser does not allow saving settings.');
  refreshUi();
}
const changeSetting = (key, value) => setPreferences({ ...preferences, [key]: value });

const settings = createSettings(ui, {
  preferences,
  effective: effective(),
  onChange: setPreferences,
  onReset() {
    clearPreferences();
    setPreferences(DEFAULT_PREFERENCES);
  },
  async onReload() {
    if (!savePreferences(preferences)) return;
    if (['walkout', 'fight', 'result'].includes(flow.screen)) {
      const leave = await confirmDialog(ui, {
        title: 'Reload and leave this fight?', message: 'The current fight will be lost.', confirmLabel: 'Reload',
      });
      if (!leave) return;
    }
    // A quality in the address would win over the saved one, so it goes.
    const url = new URL(window.location.href);
    url.searchParams.delete('quality');
    window.location.replace(url);
  },
});

// ---- Screens -------------------------------------------------------------
// The way out of a walkout or a fight for a touch screen, where there is no
// Escape key: Cancel while loading, Pause during the fight.
const exitButton = document.createElement('button');
exitButton.type = 'button';
exitButton.id = 'exit';
exitButton.hidden = true;
// Out of the Tab order: Escape does the same, and a focused button would
// swallow the fight's keys. A click or tap still works.
exitButton.tabIndex = -1;
exitButton.addEventListener('click', () => {
  if (flow.screen === 'fight') flow.pause();
  else flow.toMenu();
});
ui.append(exitButton);

for (const problem of checkRoster(roster)) console.warn(`[shell] roster contract: ${problem}`);
for (const problem of checkControls(fightSource.controls)) console.warn(`[shell] controls contract: ${problem}`);
const menu = createMenu(ui, roster);
const hud = createHud(ui);

// The names the menu shows for each fighter model.
const modelLabels = new Map((roster.models ?? []).map((m) => (typeof m === 'string' ? [m, m] : [m.id, m.label ?? m.id])));
const labelOf = (choice) => modelLabels.get(choice?.model) ?? choice?.model ?? '';

// Every binding the page and the fight module have, for the Controls dialog.
const controlsPanel = createControlsPanel(ui);
controlsPanel.setBindings([
  { title: 'Fight', rows: fightControls },
  {
    title: 'Game',
    rows: [
      { keys: ['Esc'], action: 'Pause or resume the fight; close a dialog; go back' },
      { keys: ['Enter'], action: 'Skip the walkout; rematch when the fight is over' },
      { keys: ['G'], action: 'Glow on or off' },
      { keys: ['P'], action: 'Frame counter' },
    ],
  },
  {
    title: 'Arena tour',
    rows: [
      { keys: ['1', '2', '3', '4', '5', '6'], action: 'Camera viewpoints' },
      { keys: ['L'], action: 'House or fight lights' },
      { keys: ['T'], action: 'Walkout or fight mode' },
      { keys: ['Drag'], action: 'Orbit the camera' },
    ],
  },
]);
// The fight screen's own reminder line: pause, plus the module's first few keys.
const prompts = [{ keys: ['Esc'], action: 'Pause' }, ...fightControls.slice(0, 3)];

// Pause and its dialogs. The pause menu closes on its own only through
// Resume, Restart or Leave; Settings and Controls open on top of it.
const pauseMenu = createPauseMenu(ui, {
  onResume: () => flow.resume(),
  onRestart: () => flow.rematch(),
  onSettings: (button) => settings.open(button),
  onControls: (button) => controlsPanel.open(button),
  onLeave: () => flow.toMenu(),
});

const resultPanel = createResultPanel(ui, {
  onRematch() {
    resultPanel.setBusy(true);
    if (!flow.rematch()) resultPanel.setBusy(false);
  },
  onSetup() {
    flow.toMenu();
    menu.showSetup();
  },
  onMenu: () => flow.toMenu(),
});

// Closes every open dialog, newest first.
function closeDialogs() {
  for (let top = topDialog(), guard = 0; top && guard < 10; top = topDialog(), guard++) top.close();
}

flow = createScreenFlow({
  scene, arena, lighting, cameraRig, camera, postFx,
  setMode, setLights, fitCamera,
  menu, hud, createFight, roster, checkFight, checkState, checkEvent,
  resultPanel, labelOf,
  showViewerChrome(visible) { controls.hidden = !visible; },
  toggleFrameCounter() { changeSetting('frameCounter', !showFps); },
  toggleGlow() { changeSetting('glow', postFx.enabled ? 'off' : 'on'); },
  // The fighters' materials are compiled while the walkout plays, so the
  // first frames of the fight do not stall.
  onFightLoaded() { prepareShaders(); },
  onPause(isPaused) {
    setPausedRate(isPaused);
    if (isPaused) {
      // No focus to return to: on resume the keyboard goes back to the fight.
      pauseMenu.open(null);
    } else {
      closeDialogs();
    }
    refreshUi();
  },
  onChange(screen) {
    document.documentElement.dataset.screen = screen;
    // A dialog opened over one screen does not belong over the next.
    if (screen !== 'fight') closeDialogs();
    exitButton.hidden = !['walkout', 'fight'].includes(screen);
    exitButton.textContent = screen === 'fight' ? 'Pause' : 'Cancel';
    exitButton.setAttribute('aria-label', screen === 'fight' ? 'Pause the fight' : 'Cancel and go back to the menu');
    if (screen === 'walkout') hud.setFighterLabels((flow?.lastChoices ?? []).map(labelOf));
    hud.setPrompts(screen === 'fight' ? prompts : []);
    // A fight that begins while the player is away (alt-tabbed during the
    // walkout) starts paused.
    if (screen === 'fight' && (document.hidden || !document.hasFocus())) flow.pause();
    refreshUi();
  },
});
menu.onFight((choices) => flow.startFight(choices ?? menu.getChoices()));
menu.onTour(() => flow.toTour());
menu.onSettings((button) => settings.open(button));
menu.onControls((button) => controlsPanel.open(button));
menu.onRetry(() => flow.retry());

// ---- Input ownership -----------------------------------------------------
// One router sees every key first (capture phase on window):
// - With a dialog open, Escape closes it (the pause menu resumes the fight)
//   and every other key belongs to the dialog's own controls.
// - Escape in the fighter setup goes back to the menu's home view.
// - Otherwise the screen flow takes the page's own keys.
// Keys aimed at the page's controls (buttons, pickers, dialogs) also stop at
// the #ui layer, so a fight module listening on window never hears them.
window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const top = topDialog();
  if (top) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) {
        if (pauseMenu.isOpen && top.element === pauseMenu.element) flow.resume();
        else top.close();
      }
    }
    return;
  }
  if (event.key === 'Escape' && menu.isOpen && menu.view === 'setup') {
    event.preventDefault();
    menu.showHome();
    return;
  }
  if (!flow.handleKey(event)) return;
  if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
  refreshUi();
}, true);
// Only key presses stop here: a key let go while a control has focus must
// still reach the fight, or it would stay held.
ui.addEventListener('keydown', (event) => event.stopPropagation());

// A click or tap anywhere skips the walkout once the fight has loaded.
// Presses on a button, picker or dialog are theirs alone.
window.addEventListener('pointerdown', (event) => {
  if (event.target instanceof Element && event.target.closest('button, select, a, input, .cr-dialog-scrim, .cr-result')) return;
  if (flow.tap()) refreshUi();
});

// Leaving the page or the window pauses a fight, so nobody loses a round to
// an alt-tab. Only real focus changes count, not ones a script makes.
window.addEventListener('blur', (event) => { if (event.isTrusted) flow.pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) flow.pause(); });

// For tests and for trying things from the browser console.
window.cageRivalsShell = {
  get screen() { return flow.screen; },
  get fight() { return flow.fight; },
  get paused() { return flow.paused; },
  startFight: (choices = menu.getChoices(), options) => flow.startFight(choices, options),
  toMenu: () => flow.toMenu(),
  toTour: () => flow.toTour(),
  skip: () => flow.skip(),
  pause: () => flow.pause(),
  resume: () => flow.resume(),
  rematch: () => flow.rematch(),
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
