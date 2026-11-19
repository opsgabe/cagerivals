// The page's screens and the moves between them.
//
//   menu     the arena behind the fighter pickers; the camera circles the cage
//   tour     the arena viewer: orbit camera, view buttons, status line
//   walkout  the camera walks from the tunnel to the cage while the fight loads
//   fight    the fight module runs and draws through its own camera
//   result   the fight is over; Enter for a rematch, Escape for the menu
//
// Everything this file needs is handed to createScreenFlow, so it never looks
// anything up in the page. src/main.js does the wiring.
//
// Keys the page owns (all others belong to the fight module):
//   Enter    skip the walkout once the fight has loaded; rematch on the result screen
//   Escape   back to the menu from the tour, walkout, fight or result
//   G        glow on or off            P   frame counter
//   Tour only: 1 to 6 camera views, L lighting, T walkout or fight mode
// Letters and digits are matched by where the key sits on the keyboard, the
// same way the fight reads its keys, so the two never overlap on any layout.
// A tap or click does what Enter does, for touch screens.

import { placeMenuOrbit, placeWalkout, walkoutProgress } from './walkout-camera.js';

export const SCREENS = ['menu', 'tour', 'walkout', 'fight', 'result'];

// The longest step the fight is ever asked to take, in seconds.
const MAX_FIGHT_STEP = 0.05;
const LOADING_TEXT = 'Loading fighters...';
const SKIP_TEXT = 'Enter or tap to skip';
// A second press of the click that started the fight must not skip the walk,
// and a tap meant for the fight must not start a rematch.
const SKIP_AFTER_MS = 400;
const REMATCH_AFTER_MS = 700;

// The key as a lower-case letter or a digit when it is one, by its place on
// the keyboard; otherwise its name, such as 'Enter'.
function keyName(event) {
  const code = typeof event.code === 'string' ? event.code : '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return event.key.length === 1 ? event.key.toLowerCase() : event.key;
}

// True when the key press is aimed at a form control, such as a menu picker.
function isTyping(event) {
  const target = event.target;
  if (!target || !target.tagName) return false;
  return target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
}

export function createScreenFlow({
  scene,
  arena,
  lighting,
  cameraRig,
  camera, // the orbit camera: used by the menu, the tour and the walkout
  postFx,
  setMode, // (mode) arena mode plus the frame governor's target
  setLights, // (name) lighting preset plus the fight backdrop
  fitCamera, // (camera) gives a fight camera the page's near, far and aspect
  menu,
  hud,
  createFight,
  roster,
  checkFight = null, // optional contract checks, see fight-contract.js
  checkState = null,
  checkEvent = null,
  showViewerChrome, // (visible) the tour's buttons and status line
  toggleFrameCounter,
  onChange = () => {}, // (screen) called after every change of screen
}) {
  // main.js sets the viewer up before calling this, so that is the tour's
  // starting state. It is kept while other screens borrow the camera and lights.
  let screen = 'tour';
  const tour = {
    lights: lighting.preset,
    mode: arena.mode,
    position: camera.position.clone(),
    target: cameraRig.controls.target.clone(),
  };

  let fight = null;
  let removeFightListener = null;
  let loadId = 0; // changes whenever a load is started or abandoned
  let loading = Promise.resolve(); // settles when no createFight is in flight
  let nowMs = 0; // the page clock at the latest update()
  let resultAt = null; // page time when the result screen came up
  const reported = new Set(); // contract problems already logged for this fight
  let walkStart = null; // page time in milliseconds when the walk began
  let walkDone = false;
  let menuStart = null;

  function go(next) {
    screen = next;
    resultAt = next === 'result' ? nowMs : null;
    cameraRig.controls.enabled = next === 'tour';
    showViewerChrome(next === 'tour');
    onChange(next);
  }

  function rememberTour() {
    if (screen !== 'tour') return;
    tour.lights = lighting.preset;
    tour.mode = arena.mode;
    tour.position.copy(camera.position);
    tour.target.copy(cameraRig.controls.target);
  }

  // Ends the current fight, or abandons one that is still loading.
  function dropFight() {
    loadId++;
    try {
      if (removeFightListener) removeFightListener();
    } catch (error) {
      console.error('[shell] the fight did not stop sending events:', error);
    }
    removeFightListener = null;
    const old = fight;
    fight = null;
    if (!old) return;
    try {
      old.dispose();
    } catch (error) {
      console.error('[shell] the fight did not clean up:', error);
    }
  }

  function toMenu(errorText = '') {
    rememberTour();
    dropFight();
    hud.hide(); // also clears the notice line
    setMode('walkout');
    setLights('fight');
    menu.setBusy(false, '');
    menu.setError(errorText);
    menu.show();
    menuStart = null;
    go('menu');
  }

  function toTour() {
    if (screen === 'tour') {
      go('tour');
      return;
    }
    dropFight();
    hud.hide(); // also clears the notice line
    menu.hide();
    setLights(tour.lights);
    setMode(tour.mode);
    camera.position.copy(tour.position);
    cameraRig.controls.target.copy(tour.target);
    cameraRig.controls.update();
    go('tour');
  }

  function fail(error) {
    console.error('[shell] the fight failed:', error);
    toMenu(error && error.message ? error.message : String(error));
  }

  // Starts loading the fight and plays the walkout meanwhile. `choices` is
  // [red, blue] in the roster's shape. With skipWalk the camera waits at the
  // cage gate and the fight begins as soon as it has loaded.
  function startFight(choices = roster.defaults, { skipWalk = false } = {}) {
    if (screen === 'walkout' || screen === 'fight' || screen === 'result') return;
    rememberTour();
    dropFight();
    const id = loadId;
    menu.setError('');
    menu.setBusy(true, LOADING_TEXT);
    menu.hide();
    setMode('walkout');
    setLights('fight');
    // The bars stay hidden for now; the notice line shows on its own.
    hud.hide();
    hud.setNotice(LOADING_TEXT);
    walkStart = null;
    walkDone = skipWalk;
    go('walkout');

    // One fight at a time: a load the player walked away from is finished
    // and cleaned up before the next one starts. Going through a promise also
    // turns a mistake thrown straight from createFight into a failed load.
    loading = loading
      .then(() => (id === loadId ? createFight({ scene, arena, fighters: choices }) : null))
      .then((made) => {
        if (id === loadId) adopt(made);
        // Otherwise the player left while it was loading.
        else if (made && typeof made.dispose === 'function') made.dispose();
      })
      .catch((error) => {
        if (id === loadId) fail(error);
        else console.error('[shell] a fight nobody is waiting for failed:', error);
      });
  }

  // Logs each contract problem once per fight, so a per-frame check stays quiet.
  function report(problems) {
    for (const problem of problems) {
      if (reported.has(problem) || reported.size >= 40) continue;
      reported.add(problem);
      console.warn(`[shell] fight contract: ${problem}`);
    }
  }

  function adopt(made) {
    reported.clear();
    report(checkFight ? checkFight(made) : []);
    let usable = made && made.camera && made.camera.isCamera
      && typeof made.update === 'function' && typeof made.getState === 'function';
    if (usable) {
      // The HUD draws two bars from this on every frame.
      let sample = null;
      try {
        sample = made.getState();
      } catch (error) {
        console.error('[shell] getState failed:', error);
      }
      usable = Boolean(sample) && Array.isArray(sample.fighters) && sample.fighters.length === 2;
    }
    if (!usable) {
      if (made && typeof made.dispose === 'function') made.dispose();
      fail(new Error('The fight module did not return a usable fight.'));
      return;
    }
    fight = made;
    fitCamera(fight.camera);
    if (typeof fight.onEvent === 'function') {
      const remove = fight.onEvent((event) => {
        if (checkEvent) report(checkEvent(event));
        hud.handleEvent(event);
      });
      removeFightListener = typeof remove === 'function' ? remove : null;
    }
    menu.setBusy(false, '');
    hud.setNotice(walkDone ? '' : SKIP_TEXT);
  }

  let fightMode = false; // the arena keeps the crowd drawn while the fighter walks in (getState().walkIn)
  function enterFight() {
    fightMode = false;
    hud.setNotice('');
    hud.show();
    go('fight');
  }

  // Ends the walkout early. Only works once the fight has loaded.
  function skip() {
    if (screen !== 'walkout' || !fight) return false;
    if (walkStart === null || nowMs - walkStart < SKIP_AFTER_MS) return false;
    walkDone = true;
    return true;
  }

  // A tap or click anywhere: the same as Enter. Returns true when it did something.
  function tap() {
    if (screen === 'walkout') return skip();
    if (screen !== 'result' || resultAt === null || nowMs - resultAt < REMATCH_AFTER_MS) return false;
    rematch();
    return true;
  }

  function rematch() {
    // Cleared first, so the message the restart sends is not wiped again.
    hud.reset();
    try {
      fight.restart();
    } catch (error) {
      fail(error);
      return;
    }
    go('fight');
  }

  function stepWalk() {
    if (walkStart === null) walkStart = nowMs;
    const progress = walkDone ? 1 : walkoutProgress((nowMs - walkStart) / 1000);
    placeWalkout(camera, progress);
    if (progress >= 1 && !walkDone) {
      walkDone = true;
      // Nothing left to skip; if the fight is still loading its line stays up.
      if (fight) hud.setNotice('');
    }
    if (walkDone && fight) enterFight();
  }

  function stepFight(dtSeconds) {
    try {
      fight.update(Math.min(Math.max(dtSeconds, 0), MAX_FIGHT_STEP));
      const state = fight.getState();
      if (!fightMode && !state.walkIn) { fightMode = true; setMode('fight'); }
      if (checkState) report(checkState(state));
      hud.render(state);
      if (state.phase === 'over' && screen === 'fight') go('result');
      else if (state.phase !== 'over' && screen === 'result') go('fight');
    } catch (error) {
      fail(error);
    }
  }

  // Call once per drawn frame, before drawing. `dtSeconds` is the time since
  // the last drawn frame; `nowMs` is the page clock, which keeps the camera
  // moves the same length whatever the frame rate.
  function update(dtSeconds, pageMs) {
    nowMs = pageMs;
    if (screen === 'menu') {
      if (menuStart === null) menuStart = nowMs;
      placeMenuOrbit(camera, (nowMs - menuStart) / 1000);
    } else if (screen === 'tour') {
      cameraRig.update();
    }
    if (screen === 'walkout') stepWalk();
    // Not an else: the frame that ends the walkout is also the fight's first.
    if (screen === 'fight' || screen === 'result') stepFight(dtSeconds);
  }

  // Returns true when the page used the key.
  function handleKey(event) {
    if (typeof event.key !== 'string' || event.ctrlKey || event.metaKey || event.altKey) return false;
    const key = keyName(event);

    if (key === 'Enter') {
      if (screen === 'walkout') {
        if (!event.repeat) skip();
        return true;
      }
      if (screen === 'result') {
        if (!event.repeat) rematch();
        return true;
      }
      return false;
    }
    if (key === 'Escape') {
      if (screen === 'menu') return false;
      toMenu();
      return true;
    }

    if (isTyping(event)) return false;
    if (key === 'g') {
      if (!event.repeat) postFx.enabled = !postFx.enabled;
      return true;
    }
    if (key === 'p') {
      if (!event.repeat) toggleFrameCounter();
      return true;
    }

    // The remaining keys would clash with the fight's, so only the tour has them.
    if (screen !== 'tour') return false;
    const index = Number(key) - 1;
    if (Number.isInteger(index) && index >= 0 && index < cameraRig.names.length) cameraRig.setView(cameraRig.names[index]);
    else if (key === 'l') setLights(lighting.preset === 'fight' ? 'house' : 'fight');
    else if (key === 't') setMode(arena.mode === 'fight' ? 'walkout' : 'fight');
    else return false;
    return true;
  }

  return {
    get screen() { return screen; },
    // The running fight, or null while there is none or it is still loading.
    get fight() { return fight; },
    // The camera to draw the next frame with.
    get activeCamera() { return fight && (screen === 'fight' || screen === 'result') ? fight.camera : camera; },
    startFight,
    toMenu,
    toTour,
    update,
    handleKey,
    skip,
    tap,
  };
}
