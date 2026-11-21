// Entry point: renderer, arena, lighting, cameras, the screens and the render loop.
//
// The page moves between five screens: menu, tour (the arena viewer), walkout,
// fight and result. src/shell/screen-flow.js holds the rules; this file builds
// the parts and connects them to the page.
//
// The menu screen is a landing area with four panels over the orbiting arena,
// one at a time: the home hub (the first thing a player sees), the offline
// fighter setup, the online hub and the private lobby. Online rooms go
// through the game service (src/services/), and src/shell/online-match.js
// runs an online match through the same screens.
//
// Fights have rounds: the offline setup and a private room's rules pick 1, 3
// or 5 rounds of ROUND_SECONDS, and the page hands the fight those rules.
// During a fight the broadcast scorebug has the names, records and the round
// clock (the HUD then leaves its own clock out), the break panel shows
// between rounds, and the referee works the cage. A finished fight counts
// once in this player's record (src/services/records.js), shown on the home
// hub and the result panel.
//
// Keys the page owns (every other key belongs to the fight):
//   Enter    skip the walkout (a tap does the same), rematch on the result screen
//   Escape   pause or resume a fight; close the top dialog; back out of the
//            fighter setup, the online hub, the lobby (asks first), the tour,
//            the walkout or the result. Online, a fight opens its menu
//            without pausing, and the walkout and result ask before leaving.
//   G glow, P frame counter
//   In the arena tour only: 1-6 viewpoint, L lighting, T walkout or fight mode
//
// Saved settings (src/ui/preferences.js) are read before anything is built,
// because the quality tier decides what the arena is made of. The URL still
// wins over them, so test links keep working.
//
// Choices in the URL:
//   ?screen=menu|tour|fight     where to start; fight begins at once with the setup menu's fighters
//                               (the defaults, in the body sliders saved for each corner)
//   ?view=upper&light=fight&mode=fight   viewer settings; any of these, or fov, tone or bloom, opens the tour
//   ?cam=x,y,z&target=x,y,z     a free viewpoint, for close-up checks (opens the tour)
//   ?quality=high|medium|lite   overrides the automatic choice for this machine
//   ?aa=on|off                  edge smoothing; the quality tier picks by default
//   ?fps=1                      starts with the frame counter showing
//   ?roundSeconds=15&breakSeconds=3   shorter rounds and breaks, for tests (offline and online)
//   ?room=CODE                  an invite: opens the online hub and joins once the page is ready

import * as THREE from 'three';
import { createArena } from './arena/arena.js';
import { createLighting } from './arena/lighting.js';
import { createCameraRig } from './arena/camera-views.js';
import { createReferee } from './arena/referee.js';
import { createPostFx } from './arena/post-fx.js';
import { TARGET_FPS, chooseTier, createGovernor, probeGraphicsName } from './quality.js';
import * as fightSource from './shell/fight-source.js';
import { checkControls, checkEvent, checkFight, checkRoster, checkState } from './shell/fight-contract.js';
import { createScreenFlow } from './shell/screen-flow.js';
import { createOnlineMatch } from './shell/online-match.js';
import { createGameService } from './services/index.js';
import { GAME_VERSION, parseRoomCode } from './services/contract.js';
import { BREAK_SECONDS, ROUND_SECONDS } from './services/config.js';
import { createRecordBook, formatRecord, outcomeFor } from './services/records.js';
import { createMenu } from './ui/menu.js';
import { loadShape, savedFighters } from './ui/fighter-store.js';
import { createHome, createNameDialog } from './ui/home.js';
import { createOnlineHub } from './ui/online.js';
import { HONESTY_LINE, createLobby } from './ui/lobby.js';
import { createHud } from './ui/hud.js';
import { confirmDialog, createDialog, topDialog } from './ui/overlay.js';
import { DEFAULT_PREFERENCES, clearPreferences, loadPreferences, savePreferences } from './ui/preferences.js';
import { createSettings } from './ui/settings.js';
import { createControlsPanel } from './ui/controls.js';
import { createPauseMenu } from './ui/pause.js';
import { createResultPanel } from './ui/result.js';
import { createScorebug } from './ui/scorebug.js';
import { createRoundBreak } from './ui/round-break.js';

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

// The referee is the page's, not the fight's: one figure kept across fights
// and rematches. He sits in the scene, outside the arena's group, so the
// fight backdrop (a picture of the arena alone) never has him painted in,
// and he only shows on the walkout, fight and result screens.
const referee = createReferee({ arena, tier });
referee.setVisible(false);
scene.add(referee.group);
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

// HUD size: the scorebug has its own scale; the HUD's bars and key line
// follow a page-wide value the HUD styles read. The size name goes on the
// page too, so hud.css can cut the key line sooner when it is drawn large.
const HUD_SCALES = { small: 0.85, normal: 1, large: 1.15 };
function applyHudSize(prefs) {
  const size = Object.hasOwn(HUD_SCALES, prefs.hudSize) ? prefs.hudSize : 'normal';
  const scale = HUD_SCALES[size];
  document.documentElement.style.setProperty('--cr-hud-scale', String(scale));
  document.documentElement.dataset.hudSize = size;
  scorebug.setScale(scale);
}

// Applies only what changed from `before`, so a URL override (?bloom=, ?fps=)
// holds until the player changes that same setting.
function applyPreferences(prefs, before) {
  const changed = (key) => !before || before[key] !== prefs[key];
  if (changed('reduceMotion')) applyMotionPreference(prefs);
  if (changed('hudSize')) applyHudSize(prefs);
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
// A mouse press would still focus it (a press dragged off before release
// focuses without clicking), and then every fight key would stop at #ui.
exitButton.addEventListener('mousedown', (event) => event.preventDefault());
exitButton.addEventListener('click', () => {
  exitButton.blur();
  if (flow.screen === 'fight') flow.pause();
  else if (onlineMatch.active) onlineMatch.askLeave();
  else flow.toMenu();
});
ui.append(exitButton);

for (const problem of checkRoster(roster)) console.warn(`[shell] roster contract: ${problem}`);
for (const problem of checkControls(fightSource.controls)) console.warn(`[shell] controls contract: ${problem}`);
const menu = createMenu(ui, roster);
const hud = createHud(ui);
const scorebug = createScorebug(ui);
applyHudSize(preferences);
// One clock on screen: the scorebug's. The HUD keeps its bars and messages,
// and the result panel says the round and time once the fight is over.
hud.setClock(false);
const roundBreak = createRoundBreak(ui);

// ---- Game service ----------------------------------------------------------
// One service for the page. Today it is the local fake: rooms reach other tabs
// of this browser only. It is not disposed on pagehide on purpose: disposing
// leaves the room, and a reload must be able to step back into it. The fake
// itself tells the room the tab is going away when the page hides.
const service = createGameService({ roster });
// Fight records, kept in this browser by player id: offline fights and
// private matches each count once.
const records = createRecordBook();
const myRecord = () => records.get(service.identity.get().id);
const SERVICE_STATUS = service.kind === 'local'
  ? { kind: 'local', text: 'Local test mode: online rooms work between tabs on this device' }
  : { kind: 'online', text: '' };

// ---- Landing panels ----------------------------------------------------------
const home = createHome(ui, { gameVersion: GAME_VERSION });
const onlineHub = createOnlineHub(ui);
const lobby = createLobby(ui, { roster });
const nameDialog = createNameDialog(ui, {
  async onSave(name) {
    const result = await service.identity.setDisplayName(name);
    refreshIdentity();
    return result;
  },
});
home.setStatus(SERVICE_STATUS);
onlineHub.setStatus(SERVICE_STATUS);

// Which landing panel the menu screen shows: 'home', 'setup', 'online' or 'lobby'.
let landing = 'home';
let landingError = ''; // the failed offline load the home or setup panel is showing
// Buttons focus goes back to when the player comes back from where they led.
const returnTo = { choose: null, online: null };

function refreshIdentity() {
  const { displayName } = service.identity.get();
  home.setIdentity({ displayName });
  home.setRecord(formatRecord(myRecord().overall));
  onlineHub.setIdentity({ displayName });
}

// Shows one landing panel and hides the others. A lobby with no room to show
// falls back to the online hub.
function showLanding(name, target) {
  const next = name === 'lobby' && !service.rooms.current() ? 'online' : name;
  landing = next;
  if (next !== 'home') home.hide();
  if (next !== 'setup') menu.hide();
  if (next !== 'online') onlineHub.hide();
  if (next !== 'lobby') lobby.hide();
  if (next === 'home') home.show(target);
  else if (next === 'setup') menu.showSetup();
  else if (next === 'online') onlineHub.show(target);
  else lobby.show();
}

// What the screen flow calls 'the menu': the landing panels as one. Busy and
// error states of an offline load show on both home and setup, so the player
// sees them wherever they started the fight.
const landingPanels = {
  show() {
    // Like the old menu: back on setup only after a fight from there failed.
    if (landing === 'setup' && !landingError) landing = 'home';
    showLanding(landing);
  },
  hide() {
    home.hide();
    menu.hide();
    onlineHub.hide();
    lobby.hide();
  },
  setBusy(isBusy, text) {
    home.setBusy(isBusy, text);
    menu.setBusy(isBusy, text);
  },
  setError(text, options) {
    landingError = text ? String(text) : '';
    home.setError(text, options);
    menu.setError(text, options);
  },
};

// The names the menu shows for each fighter model.
const modelLabels = new Map((roster.models ?? []).map((m) => (typeof m === 'string' ? [m, m] : [m.id, m.label ?? m.id])));
const labelOf = (choice) => modelLabels.get(choice?.model) ?? choice?.model ?? '';

// Every binding the page and the fight module have, for the Controls dialog.
// Online the player on this screen is always fight index 0, the fighter the
// module calls red, but a guest stands in the blue corner. So the module's
// corner words in its key list become "your fighter", and a guest is never
// told to move the red fighter. Offline the words stay as the module wrote
// them, since the player there is red.
const CORNER_WORDS = /\b(?:red|blue) (fighter|corner)\b/gi;
const asYours = (rows) => rows.map((row) => ({
  ...row,
  action: typeof row.action === 'string' ? row.action.replace(CORNER_WORDS, 'your $1') : row.action,
}));
const onlineFightControls = asYours(fightControls);

const controlsPanel = createControlsPanel(ui);
function controlsBindings(online) {
  return [
    { title: 'Fight', rows: online ? onlineFightControls : fightControls },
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
  ];
}
controlsPanel.setBindings(controlsBindings(false));
// The Controls dialog in the words for the fight that is on: during an
// online match the key list names "your fighter", not a corner.
function openControls(button) {
  controlsPanel.setBindings(controlsBindings(Boolean(flow?.online)));
  controlsPanel.open(button);
}
// The fight screen's own reminder line: pause, then the module's single-key
// attacks and guard in a word or two each ("Jab", not the whole list of
// modifiers, which the Controls dialog has), then striking out of the guard
// as one short "Space Q/E/R Strike" entry. Keys the module does not list are
// left out. Narrow screens cut the line from the end (hud.css), so the extra
// entry only shows where there is room for it on one row.
const PROMPT_KEYS = ['Q', 'E', 'R', 'F', 'C', 'Space'];
function shortAction(text) {
  const words = String(text ?? '').split(/[(;,]/)[0].trim().replace(/^hold to /i, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const sameKeys = (row, keys) => Array.isArray(row.keys) && row.keys.length === keys.length && keys.every((key, i) => row.keys[i] === key);
function promptLine(first, rows) {
  const line = [first];
  for (const key of PROMPT_KEYS) {
    const row = rows.find((r) => sameKeys(r, [key]));
    if (row) line.push({ keys: [key], action: shortAction(row.action) });
  }
  const guardStrike = rows.find((r) => sameKeys(r, ['Space', 'Q']));
  if (guardStrike) line.push({ keys: ['Space', 'Q/E/R'], action: 'Strike' });
  return line;
}
const prompts = promptLine({ keys: ['Esc'], action: 'Pause' }, fightControls);
const onlinePrompts = promptLine({ keys: ['Esc'], action: 'Menu' }, onlineFightControls);

// Pause and its dialogs. The pause menu closes on its own only through
// Resume, Restart or Leave; Settings and Controls open on top of it.
const pauseMenu = createPauseMenu(ui, {
  onResume: () => flow.resume(),
  onRestart: () => flow.rematch(),
  onSettings: (button) => settings.open(button),
  onControls: (button) => openControls(button),
  // The pause menu has already asked; online, leaving is a forfeit.
  onLeave: () => (onlineMatch.active ? onlineMatch.leaveMatch('online') : flow.toMenu()),
});

const resultPanel = createResultPanel(ui, {
  onRematch() {
    if (onlineMatch.active) {
      onlineMatch.rematch();
      return;
    }
    resultPanel.setBusy(true);
    if (!flow.rematch()) resultPanel.setBusy(false);
  },
  onSetup() {
    flow.toMenu();
    showLanding('setup');
  },
  onMenu() {
    if (onlineMatch.active) onlineMatch.askLeave();
    else flow.toMenu();
  },
  onLobby: () => onlineMatch.backToLobby(),
});

// Closes every open dialog, newest first.
function closeDialogs() {
  for (let top = topDialog(), guard = 0; top && guard < 10; top = topDialog(), guard++) top.close();
}

// ---- Rounds: rules, scorebug, break panel, records ----------------------------
// The rules an offline fight gets, from the setup's Rounds picker. Online the
// room's frozen rules go to the fight instead (src/shell/online-match.js).
const offlineRules = () => ({ rounds: menu.getRounds(), roundSeconds: ROUND_SECONDS, breakSeconds: BREAK_SECONDS });

// Who is in the fight on screen, set at each walkout: the corner of fight
// index 0 and 1, and the names shown on the scorebug and the break panel.
const fightCast = { corners: ['red', 'blue'], names: ['You', 'CPU'] };
let offlineMatchId = null; // a fresh id at every 'start' of an offline fight
let offlineCount = 0;
let roundJustStarted = false; // from the fight's events, for the referee's next frame
let roundJustEnded = false;

// 'LIGHTWEIGHT BOUT' when both fighters weigh in the same, an open weight
// bout when they do not, nothing when the roster has no weight classes.
function boutName(choices) {
  const weights = (choices ?? []).map((choice) => choice?.weight).filter(Boolean);
  if (weights.length < 2) return '';
  return weights[0] === weights[1] ? `${weights[0]} bout` : 'Open weight bout';
}

// Names, records, corners and the bout for the fight about to start.
// Offline the player is red against the CPU; online both display names, in
// the corners the room gave them, with each player's private record.
function presentFight() {
  const me = service.identity.get();
  const match = flow.online ? onlineMatch.presentation : null;
  let shownRecords = ['', ''];
  if (match) {
    fightCast.corners = match.myCorner === 'blue' ? ['blue', 'red'] : ['red', 'blue'];
    fightCast.names = [match.myName, match.oppName];
    shownRecords = [formatRecord(records.get(match.myId).private), match.oppId ? formatRecord(records.get(match.oppId).private) : ''];
    scorebug.setBout(boutName(match.loadout));
  } else {
    // The same words as the HUD and the fight: the player against the CPU.
    fightCast.corners = ['red', 'blue'];
    fightCast.names = ['You', 'CPU'];
    shownRecords = [formatRecord(records.get(me.id).offline), ''];
    scorebug.setBout(boutName(flow.lastChoices));
  }
  scorebug.setCorners(fightCast.corners);
  scorebug.setFighters(fightCast.names.map((name, i) => ({ name, record: shownRecords[i] })));
}

// The break panel at the bell, for every round but the last (the last goes
// to the judges and the result panel).
function showBreak(event) {
  const state = flow.fight?.getState();
  if (!state || state.phase !== 'break') return;
  roundBreak.show({
    round: event.round,
    rounds: state.rounds,
    fighters: state.fighters.map((f, i) => ({
      name: fightCast.names[i], health: f.health, stamina: f.stamina, maxStamina: f.maxStamina,
    })),
    stats: event.stats,
    corners: fightCast.corners,
  });
  roundBreak.render(state);
}

function onFightEvent(event) {
  if (event?.type === 'start') {
    roundBreak.hide();
    referee.reset();
    // A rematch skips the walkout, so refresh names and records here.
    if (!flow.online || onlineMatch.presentation) presentFight();
    if (!flow.online) offlineMatchId = `offline-${Date.now().toString(36)}-${++offlineCount}`;
  } else if (event?.type === 'roundStart') {
    roundBreak.hide();
    roundJustStarted = true;
  } else if (event?.type === 'roundEnd') {
    roundJustEnded = true;
    showBreak(event);
  }
}

function onFightFrame(state) {
  if (flow.screen !== 'fight') return;
  scorebug.render(state);
  roundBreak.render(state);
}

// The finished offline fight counts once in the player's record, and the
// result panel gets the names the scorebug showed and the record after it.
// A result the fight contract finds fault with is shown but not counted.
function decorateResult(summary, state) {
  const result = state.result && typeof state.result === 'object' ? state.result : { winner: state.winner };
  const faults = checkState(state, flow.lastRules ?? undefined).filter((line) => line.includes('result'));
  const me = service.identity.get();
  if (faults.length === 0 && offlineMatchId) {
    const told = records.recordMatch({ matchId: offlineMatchId, playerId: me.id, mode: 'offline', outcome: outcomeFor(result, 0) });
    if (!told.ok) console.warn(`[records] ${told.reason}`);
  }
  return {
    ...summary,
    record: formatRecord(records.get(me.id).offline),
    fighters: summary.fighters.map((fighter, i) => ({ ...fighter, name: fightCast.names[i] ?? fighter.name })),
  };
}

// The referee's picture of the fight, from the state the fight reports.
function refereeView(state, walking) {
  const camera = flow.activeCamera;
  if (!state || walking) return { phase: 'loading', fighters: null, knockdown: null, winner: null, camera };
  const placed = Array.isArray(state.fighters) && state.fighters.length === 2
    && state.fighters.every((f) => Number.isFinite(f?.x) && Number.isFinite(f?.z));
  const view = {
    phase: state.phase,
    fighters: placed ? state.fighters.map((f) => ({ x: f.x, z: f.z, down: Boolean(f.down), wrists: f.wrists ?? null })) : null,
    knockdown: state.knockdown ?? null,
    winner: state.winner ?? null,
    roundJustStarted,
    roundJustEnded,
    camera,
  };
  roundJustStarted = false;
  roundJustEnded = false;
  return view;
}

const REFEREE_SCREENS = ['walkout', 'fight', 'result'];
let refereeShown = false;
function stepReferee(dt) {
  const want = REFEREE_SCREENS.includes(flow.screen) && Boolean(flow.fight);
  if (want !== refereeShown) {
    refereeShown = want;
    referee.setVisible(want);
  }
  if (!want || flow.paused) return;
  let state = null;
  try {
    state = flow.fight.getState();
  } catch {
    state = null;
  }
  referee.update(dt, refereeView(state, flow.screen === 'walkout'));
}

// The fight preset's moving lights ride with the camera and the fighters on
// the fight and result screens, and the light levels follow the screen: the
// fight's own there, the walkout's everywhere else. A frame where the
// fighters cannot be placed keeps the lights where they were.
const lightFocus = { x: 0, z: 0, spread: 0 };
function stepLights(dt) {
  const fighting = flow.screen === 'fight' || flow.screen === 'result';
  lighting.setStage(fighting ? 'fight' : 'walkout');
  let focus = null;
  if (fighting && flow.fight) {
    try {
      const fighters = flow.fight.getState()?.fighters;
      if (fighters?.length === 2 && fighters.every((f) => Number.isFinite(f?.x) && Number.isFinite(f?.z))) {
        lightFocus.x = (fighters[0].x + fighters[1].x) / 2;
        lightFocus.z = (fighters[0].z + fighters[1].z) / 2;
        lightFocus.spread = Math.hypot(fighters[0].x - fighters[1].x, fighters[0].z - fighters[1].z);
        focus = lightFocus;
      }
    } catch {
      focus = null;
    }
  }
  lighting.track(fighting ? flow.activeCamera : null, focus);
  lighting.step(dt);
}

flow = createScreenFlow({
  scene, arena, lighting, cameraRig, camera, postFx,
  setMode, setLights, fitCamera,
  menu: landingPanels, hud, createFight, roster, checkFight, checkState, checkEvent,
  resultPanel, labelOf,
  onFightEvent, onFightFrame, decorateResult,
  showViewerChrome(visible) { controls.hidden = !visible; },
  toggleFrameCounter() { changeSetting('frameCounter', !showFps); },
  toggleGlow() { changeSetting('glow', postFx.enabled ? 'off' : 'on'); },
  // The fighters' materials are compiled while the walkout plays, so the
  // first frames of the fight do not stall.
  onFightLoaded() { prepareShaders(); },
  onPause(isPaused) {
    // An online fight runs on under its menu, so it keeps its frame rate.
    setPausedRate(isPaused && !flow.online);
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
    const online = Boolean(flow?.online);
    exitButton.hidden = !['walkout', 'fight'].includes(screen);
    exitButton.textContent = screen === 'fight' ? (online ? 'Menu' : 'Pause') : online ? 'Leave' : 'Cancel';
    exitButton.setAttribute('aria-label', screen === 'fight'
      ? (online ? 'Open the match menu' : 'Pause the fight')
      : online ? 'Leave the match' : 'Cancel and go back to the menu');
    if (screen === 'walkout') {
      hud.setFighterLabels((flow?.lastChoices ?? []).map(labelOf));
      presentFight();
      roundBreak.hide();
      referee.reset();
    }
    // The scorebug has the round and clock during a fight (see hud.setClock
    // below). The break panel only belongs over a fight.
    if (screen === 'fight') {
      scorebug.show();
    } else {
      scorebug.hide();
      roundBreak.hide();
    }
    hud.setPrompts(screen === 'fight' ? (online ? onlinePrompts : prompts) : []);
    // A fight that begins while the player is away (alt-tabbed during the
    // walkout) starts paused. An online fight cannot wait for them.
    if (screen === 'fight' && !online && (document.hidden || !document.hasFocus())) flow.pause();
    if (screen === 'menu') refreshIdentity();
    refreshUi();
  },
});
// A fight on this device always gets the offline HUD and pause menu back.
function startOfflineFight(choices) {
  onlineMatch.resetPresentation();
  flow.startFight(choices, { rules: offlineRules() });
}
menu.onFight((choices) => startOfflineFight(choices ?? menu.getChoices()));
menu.onTour(() => flow.toTour());
menu.onSettings((button) => settings.open(button));
menu.onControls((button) => openControls(button));
menu.onRetry(() => {
  onlineMatch.resetPresentation();
  flow.retry();
});
menu.onBack(() => showLanding('home', returnTo.choose));

// The home hub's matchup line follows the setup's pickers.
function refreshMatchup() {
  const [red, blue] = menu.getChoices();
  home.setMatchup({ red: labelOf(red), blue: labelOf(blue) });
}
menu.element.addEventListener('change', refreshMatchup);
refreshMatchup();
refreshIdentity();

home.onQuickFight(() => {
  landing = 'home';
  startOfflineFight(menu.getChoices());
});
home.onChooseFighters((button) => {
  returnTo.choose = button;
  showLanding('setup');
});
home.onOnline((button) => {
  returnTo.online = button;
  showLanding('online');
});
home.onTour(() => flow.toTour());
home.onSettings((button) => settings.open(button));
home.onControls((button) => openControls(button));
home.onRetry(() => {
  onlineMatch.resetPresentation();
  flow.retry();
});
home.onEditName((button) => nameDialog.open(service.identity.get().displayName, button));
home.onReturnToRoom(() => showLanding('lobby'));

// "Coming later" sections get a short note, not a question.
const laterDialog = createDialog(ui, { title: 'Coming later' });
const laterText = document.createElement('p');
laterText.className = 'cr-dialog-message';
laterDialog.body.append(laterText);
const laterOk = document.createElement('button');
laterOk.type = 'button';
laterOk.className = 'cr-btn cr-btn-primary';
laterOk.textContent = 'OK';
// The dialog has no control in its body, so Enter would otherwise land on the panel.
laterOk.dataset.autofocus = '';
laterOk.addEventListener('click', () => laterDialog.close());
laterDialog.actions.append(laterOk);
home.onUnavailable((section, button) => {
  laterDialog.setTitle(section);
  laterText.textContent = `${section} is coming in a later update.`;
  laterDialog.open(button);
});

// ---- Online hub and lobby ----------------------------------------------------
let roomRequest = false; // a create or join is on its way; it opens the lobby itself
let leavingRoom = false; // this tab is leaving on purpose, so no 'you were removed' message

async function leaveRoom() {
  leavingRoom = true;
  try {
    await service.rooms.leave();
  } finally {
    leavingRoom = false;
  }
}

// A create or join came back with a room. The lobby opens only if the player
// is still on the online hub; one who went somewhere else meanwhile (a fight,
// or home) did not ask for this room any more, so it is left again rather
// than kept as a room nobody is looking at.
function openRequestedRoom() {
  if (flow.screen === 'menu' && landing === 'online') showLanding('lobby');
  else leaveRoom();
}

async function createRoom() {
  onlineHub.setBusy('create', 'Creating room...');
  roomRequest = true;
  const result = await service.rooms.create();
  roomRequest = false;
  onlineHub.setBusy(null);
  if (!result.ok) {
    onlineHub.setError(result.error.message);
    return;
  }
  openRequestedRoom();
}

async function joinRoom(code) {
  onlineHub.setBusy('join', 'Joining...');
  roomRequest = true;
  let result = await service.rooms.join(code);
  // One more try when the host's tab was slow to answer (a busy machine
  // loading shaders can hold a tab up for seconds).
  if (!result.ok && result.error?.code === 'TIMEOUT') result = await service.rooms.join(code);
  roomRequest = false;
  onlineHub.setBusy(null);
  if (!result.ok) {
    onlineHub.setError(result.error.message);
    return;
  }
  openRequestedRoom();
}

onlineHub.onCreate(createRoom);
onlineHub.onJoin(joinRoom);
onlineHub.onBack(() => showLanding('home', returnTo.online));

// Every lobby command: busy while it runs, the service's words when it fails.
async function lobbyCommand(busy, run) {
  lobby.setBusy(busy);
  let result;
  try {
    result = await run();
  } catch (error) {
    console.error('[online] lobby command failed:', error);
    result = { ok: false, error: { message: 'Something went wrong. Try again.' } };
  }
  lobby.setBusy(null);
  if (!result.ok) lobby.setError(result.error.message);
  return result;
}

lobby.onFighterChange((choice) => lobbyCommand('fighter', () => service.rooms.setFighter(choice)));
lobby.onReadyChange((ready) => lobbyCommand('ready', () => service.rooms.setReady(ready)));
lobby.onRulesChange((patch) => lobbyCommand('rules', () => service.rooms.updateRules(patch)));
lobby.onStart(() => lobbyCommand('start', () => service.rooms.start()));
lobby.onPractice(() => lobbyCommand('practice', () => service.rooms.addPracticeGuest()));
let askingLeave = false;
lobby.onLeave(async () => {
  if (askingLeave) return;
  if (!service.rooms.current()) {
    showLanding('online');
    return;
  }
  askingLeave = true;
  let leave = false;
  try {
    leave = await confirmDialog(ui, {
      title: 'Leave this room?', message: 'Your seat goes to whoever joins next.', confirmLabel: 'Leave room',
    });
  } finally {
    askingLeave = false;
  }
  if (!leave) return;
  lobby.setBusy('leave');
  await leaveRoom();
  lobby.setBusy(null);
  if (flow.screen === 'menu') showLanding('online', null);
});

// A new seat starts with the roster's fighter for its corner, so Ready works
// without touching a picker, wearing the body sliders the player last used
// online when this fight module has sliders. Asked once per room and corner.
const fighterAsked = new Set();
function ensureFighter(room) {
  const me = room?.members?.find((m) => m.id === service.identity.get().id);
  if (!me || me.fighter || room.status !== 'lobby') return;
  const key = `${room.code}:${me.corner}`;
  if (fighterAsked.has(key)) return;
  fighterAsked.add(key);
  const base = roster.defaults?.[me.corner === 'blue' ? 1 : 0];
  if (!base) return;
  const shape = Array.isArray(roster.shape) ? loadShape('online') : null;
  const choice = shape ? { ...base, shape } : base;
  lobbyCommand('fighter', () => service.rooms.setFighter(choice));
}

const onlineMatch = createOnlineMatch({
  service, flow, hud, pauseMenu, resultPanel, labelOf,
  ui: {
    loadingText: `Loading fighters... ${HONESTY_LINE}`,
    confirm: (options) => confirmDialog(ui, options),
    leaveRoom,
    // The room's result counts once in this player's private record.
    recordResult({ matchId, myCorner, result }) {
      const playerId = service.identity.get().id;
      const told = records.recordMatch({ matchId, playerId, mode: 'private', outcome: outcomeFor(result, myCorner) });
      if (!told.ok) console.warn(`[records] ${told.reason}`);
      return formatRecord(records.get(playerId).private);
    },
    // Back from a match to a landing panel, with a line for the player.
    exit(name, message) {
      landing = name;
      if (flow.screen !== 'menu') flow.toMenu();
      else showLanding(name);
      if (!message) return;
      if (landing === 'lobby') lobby.setError(message);
      else if (landing === 'online') onlineHub.setError(message);
    },
  },
});

let lastRoom = null;
service.rooms.subscribe((room) => {
  const had = lastRoom;
  lastRoom = room;
  const selfId = service.identity.get().id;
  home.setRoomBadge(room);
  if (room) {
    lobby.render(room, {
      selfId,
      practiceAvailable: Boolean(service.capabilities?.practiceGuest) && room.hostId === selfId,
    });
    ensureFighter(room);
  }
  onlineMatch.handleRoom(room);
  if (flow.screen !== 'menu') return;
  if (!room && had && !leavingRoom && landing === 'lobby') {
    // Removed by the room (away too long, or the room closed).
    showLanding('online');
    onlineHub.setError('You are no longer in that room.');
  } else if (room && !had && !roomRequest && (landing === 'home' || landing === 'online')) {
    // Back in a room after a reload: straight to its lobby.
    showLanding('lobby');
  }
});

// An invite link (?room=CODE) opens the online hub with the code filled in and
// joins once the page is ready: when the crowd is in, or a while after the
// first picture if it never arrives. Joining while this tab is still
// compiling the arena could hold up the host's tab too on a slow machine.
// The code leaves the address straight away, so a reload or a shared
// screenshot does not carry it on.
const INVITE_FALLBACK_MS = 20000;
const invitedCode = params.has('room') ? parseRoomCode(params.get('room') ?? '') : null;
if (params.has('room')) {
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.replaceState(window.history.state, '', url);
}
let inviteHandled = false;
function joinInvite() {
  if (inviteHandled || !invitedCode) return;
  inviteHandled = true;
  if (flow.screen !== 'menu') return;
  if (service.rooms.current()?.code === invitedCode) {
    showLanding('lobby');
    return;
  }
  if (landing === 'online') joinRoom(invitedCode);
}

// ---- Input ownership -----------------------------------------------------
// One router sees every key first (capture phase on window):
// - With a dialog open, Escape closes it (the pause menu resumes the fight)
//   and every other key belongs to the dialog's own controls.
// - Escape on a landing panel goes back one step: setup and the online hub
//   to home (not while a create or join is on its way), the lobby asks
//   before leaving the room.
// - Online, Escape on the walkout or result asks before leaving the match.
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
  // The landing panels: Escape goes back one step (the lobby asks first).
  if (event.key === 'Escape' && flow.screen === 'menu') {
    event.preventDefault();
    if (event.repeat) return;
    if (landing === 'setup') showLanding('home', returnTo.choose);
    else if (landing === 'online') onlineHub.back();
    else if (landing === 'lobby') lobby.back();
    return;
  }
  // Online the walkout and the result ask before leaving the room, and Enter
  // on the result is a rematch vote through the room, never a local restart.
  if (onlineMatch.active && (flow.screen === 'walkout' || flow.screen === 'result')) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) onlineMatch.askLeave();
      return;
    }
    if (event.key === 'Enter' && flow.screen === 'result') {
      const target = event.target;
      // Enter on a focused button presses that button and nothing else.
      if (target instanceof Element && target.closest('button, a, input, select, textarea')) return;
      event.preventDefault();
      if (!event.repeat) onlineMatch.rematch();
      return;
    }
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
// An online fight cannot pause, so it only lets go of held keys instead.
function awayFromPage() {
  if (flow.online) flow.releaseHeldKeys();
  else flow.pause();
}
window.addEventListener('blur', (event) => { if (event.isTrusted) awayFromPage(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) awayFromPage(); });

// A text field with focus keeps the fight's keys off, so typing never moves a fighter.
const isTextField = (node) => node instanceof Element && node.matches('input, textarea, select, [contenteditable="true"]');
document.addEventListener('focusin', (event) => flow.setInputAllowed(!isTextField(event.target)));
document.addEventListener('focusout', () => flow.setInputAllowed(true));

// The referee owns geometry and textures; a page that is really going away
// frees them. One kept for the back button keeps him.
window.addEventListener('pagehide', (event) => { if (!event.persisted) referee.dispose(); });

// For tests and for trying things from the browser console.
window.cageRivalsShell = {
  get screen() { return flow.screen; },
  get fight() { return flow.fight; },
  get paused() { return flow.paused; },
  get menuOpen() { return flow.menuOpen; },
  startFight: (choices = menu.getChoices(), options) => flow.startFight(choices, { rules: offlineRules(), ...options }),
  toMenu: () => flow.toMenu(),
  toTour: () => flow.toTour(),
  skip: () => flow.skip(),
  pause: () => flow.pause(),
  resume: () => flow.resume(),
  rematch: () => flow.rematch(),
  // Online: read-only views of the service, for tests.
  get landing() { return landing; },
  get online() { return flow.online; },
  get onlineMatchId() { return onlineMatch.matchId; },
  // Rounds: the break panel, the player's record and the referee, for tests.
  get breakOpen() { return roundBreak.isOpen; },
  record: () => myRecord(),
  get referee() { return { visible: referee.group.visible, act: referee.act, pose: referee.pose, position: referee.position }; },
  screens: () => ({ screen: flow.screen, landing, online: flow.online }),
  // Lighting: the preset, the stage the levels follow and the exposure, for
  // tests; refreshLights() applies the preset again after a test changes it.
  get lights() { return { preset: lighting.preset, stage: lighting.stage, exposure: renderer.toneMappingExposure }; },
  refreshLights: () => lighting.refresh(),
  currentRoom: () => service.rooms.current(),
  service: Object.freeze({
    kind: service.kind,
    identity: () => service.identity.get(),
    room: () => service.rooms.current(),
  }),
};

// Where to start. Links made for the old viewer still open the viewer.
const VIEWER_PARAMS = ['view', 'cam', 'target', 'mode', 'light', 'fov', 'tone', 'bloom'];
const asked = params.get('screen');
const firstScreen = ['menu', 'tour', 'fight'].includes(asked)
  ? asked
  : VIEWER_PARAMS.some((name) => params.has(name)) ? 'tour' : 'menu';
if (firstScreen === 'tour') flow.toTour();
else if (firstScreen === 'fight') flow.startFight(savedFighters(roster), { skipWalk: true, rules: offlineRules() });
else {
  if (invitedCode) landing = 'online';
  flow.toMenu();
  if (invitedCode) onlineHub.prefillCode(invitedCode);
}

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
  const dt = timer.getDelta();
  flow.update(dt, now);
  stepReferee(dt);
  stepLights(dt);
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
    if (tag === 'full') joinInvite();
    else if (invitedCode) setTimeout(joinInvite, INVITE_FALLBACK_MS);
    if (tag === 'full') document.documentElement.dataset.people = 'ready';
  }
});
