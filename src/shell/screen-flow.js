// The page's screens and the moves between them.
//
//   menu     the arena behind the fighter pickers; the camera circles the cage
//   tour     the arena viewer: orbit camera, view buttons, status line
//   walkout  the camera walks from the tunnel to the cage while the fight loads
//   fight    the fight module runs and draws through its own camera
//   result   the fight is over; the result panel offers a rematch, new fighters or the menu
//
// The fight screen can also be paused: the fight is not updated and its input
// is switched off until it resumes. Pause is a state of the fight screen, not
// a screen of its own, so nothing else changes while it lasts.
//
// An online fight (startFight(choices, { online })) runs the same screens with
// four differences, because the other player's screen cannot wait for this one:
// - The walkout holds at the cage gate, saying who it waits for, until
//   releaseOnlineStart() says both players are in and the start time came.
// - Pause only opens the menu and switches the keys off; the fight keeps running.
// - The end of the fight, a failed load and the loaded fight go to the
//   callbacks in `online` instead of the result panel and the menu's error.
// - endOnline() goes to the result screen at once and stops the fight, for a
//   match the room decided without it (the opponent forfeited).
// - showOnlineResult() opens the result screen with no fight at all, for a
//   page that reloaded during a match: its fight went with the old page, but
//   the room's match (and its result) did not.
// src/shell/online-match.js drives all of this from the game service.
//
// Everything this file needs is handed to createScreenFlow, so it never looks
// anything up in the page. src/main.js does the wiring.
//
// Keys the page owns (all others belong to the fight module):
//   Enter    skip the walkout once the fight has loaded; rematch on the result screen
//   Escape   pause or resume a fight; back to the menu from the tour, walkout or result
//   G        glow on or off            P   frame counter
//   Tour only: 1 to 6 camera views, L lighting, T walkout or fight mode
// Letters and digits are matched by where the key sits on the keyboard, the
// same way the fight reads its keys, so the two never overlap on any layout.
// A tap or click skips the walkout, for touch screens. The result screen has
// its own buttons, so a stray tap there does nothing.

import { placeMenuOrbit, placeWalkout, walkoutProgress } from './walkout-camera.js';

export const SCREENS = ['menu', 'tour', 'walkout', 'fight', 'result'];

// The longest step the fight is ever asked to take, in seconds.
const MAX_FIGHT_STEP = 0.05;
// The longest step the walkout camera takes in one frame, in seconds.
const MAX_WALK_STEP = 0.1;
const LOADING_TEXT = 'Loading fighters...';
const SKIP_TEXT = 'Enter or tap to skip';
// A second press of the click that started the fight must not skip the walk,
// and a tap meant for the fight must not start a rematch.
const SKIP_AFTER_MS = 400;
const REMATCH_AFTER_MS = 700;

// How the result screen names the way a fight ended, by the 'ko' event's method.
const METHODS = { ko: 'Knockout', countout: 'Count-out', tko: 'TKO', submission: 'Submission', decision: 'Decision' };

const clock = (seconds) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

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

// True when Enter would press a focused control, so the page must not act on it too.
function isPressing(event) {
  const target = event.target;
  return Boolean(target && target.tagName && (isTyping(event) || ['BUTTON', 'A'].includes(target.tagName)));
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
  toggleGlow = () => { postFx.enabled = !postFx.enabled; }, // so main.js can save the choice
  loadTimeoutMs = 90000, // a load that takes longer is given up, with Try again
  resultPanel = null, // see src/ui/result.js; shown when a fight ends
  labelOf = (choice) => choice?.model ?? '', // the name the menu shows for a fighter choice
  onPause = () => {}, // (paused) called when the fight is paused or resumed
  onFightLoaded = () => {}, // (fight) called once a loaded fight is adopted, e.g. to compile its shaders
  onChange = () => {}, // (screen) called after every change of screen
  onFightEvent = () => {}, // (event) every event the fight sends, after the HUD has seen it
  onFightFrame = () => {}, // (state, dtSeconds) after each fight update, while the fight runs
  // (summary, state) => summary: the page's last word on an offline result
  // before the panel shows it (its record, say). Called once per finished fight.
  decorateResult = (summary) => summary,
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
  let walkSeconds = 0; // how far the walk has got, in capped frame time
  let menuStart = null;
  let paused = false;
  let inputAllowed = true; // false while a page dialog is open over the fight
  let lastChoices = null; // what the latest startFight asked for, for Try again
  let lastRules = null; // the rules the latest startFight passed to createFight, or null
  // The online fight's settings and callbacks, or null for a fight on this device:
  // { opponentName, loadingText, onLoaded, onFailed, onOver, released, ended }.
  let online = null;
  let holding = false; // the walkout reached the gate and waits for the release
  // What the result screen reports, counted by the page from the fight's own
  // state and events: fight time (paused time left out), knockdowns per
  // fighter, and how and when it ended.
  let stats = null;
  const freshStats = () => ({ time: 0, knockdowns: [0, 0], down: false, method: null, endedAt: null });

  // The fight only hears the keyboard while it is on screen, running and not
  // covered by a page dialog. Modules without setInputEnabled keep their keys.
  function syncInput() {
    if (!fight || typeof fight.setInputEnabled !== 'function') return;
    try {
      fight.setInputEnabled(screen === 'fight' && !paused && inputAllowed);
    } catch (error) {
      console.error('[shell] setInputEnabled failed:', error);
    }
  }

  function setPaused(next) {
    if (paused === next) return;
    paused = next;
    // An online fight goes on under its menu, so the HUD stays lit.
    hud.setPaused?.(paused && !online);
    syncInput();
    onPause(paused);
  }

  function go(next) {
    if (next !== 'fight') setPaused(false);
    if (next !== 'result') resultPanel?.hide();
    screen = next;
    resultAt = next === 'result' ? nowMs : null;
    cameraRig.controls.enabled = next === 'tour';
    showViewerChrome(next === 'tour');
    syncInput();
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

  function toMenu(errorText = '', { retry = false } = {}) {
    rememberTour();
    // Unpaused first, so the pause dialogs are gone before the menu takes focus.
    setPaused(false);
    dropFight();
    online = null;
    hud.hide(); // also clears the notice line
    setMode('walkout');
    setLights('fight');
    menu.setBusy(false, '');
    menu.setError(errorText, { retry: retry && Boolean(lastChoices) });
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
    online = null;
    hud.hide(); // also clears the notice line
    menu.hide();
    setLights(tour.lights);
    setMode(tour.mode);
    camera.position.copy(tour.position);
    cameraRig.controls.target.copy(tour.target);
    cameraRig.controls.update();
    go('tour');
  }

  // `retry` offers Try again in the menu, for a fight that failed to load.
  function fail(error, { retry = false } = {}) {
    console.error('[shell] the fight failed:', error);
    const text = error && error.message ? error.message : String(error);
    if (online) {
      // Online the room decides what happens next, so the error goes to the
      // match controller and not to the offline menu's Try again.
      const told = online.onFailed;
      toMenu();
      try {
        told?.(error);
      } catch (problem) {
        console.error('[shell] the online failure handler failed:', problem);
      }
      return;
    }
    toMenu(retry ? `The fight could not be loaded. ${text}` : text, { retry });
  }

  // Starts the last fight again after a failed load.
  function retry() {
    if (!lastChoices) return false;
    startFight(lastChoices, { rules: lastRules });
    return true;
  }

  // Starts loading the fight and plays the walkout meanwhile. `choices` is
  // [red, blue] in the roster's shape. With skipWalk the camera waits at the
  // cage gate and the fight begins as soon as it has loaded.
  //
  // `rules` ({ rounds, roundSeconds, breakSeconds }, see fight-contract.js)
  // goes to createFight as it is; null leaves it out, for the old one-round fight.
  //
  // `online` makes it an online fight (see the top of this file). choices is
  // then [this player, opponent]: index 0 is always the one played here. An
  // online fight may start from any screen, since a rematch the room agreed
  // replaces the fight on the result screen; the old fight is disposed first.
  function startFight(choices = roster.defaults, { skipWalk = false, online: onlineOptions = null, rules = null, net = null } = {}) {
    if (!onlineOptions && (screen === 'walkout' || screen === 'fight' || screen === 'result')) return;
    rememberTour();
    // Unpaused first, so an open menu closes before its fight is replaced.
    setPaused(false);
    dropFight();
    online = onlineOptions ? { ...onlineOptions, released: false, ended: false } : null;
    holding = false;
    lastChoices = choices;
    lastRules = rules;
    const id = loadId;
    const loadingText = online?.loadingText || LOADING_TEXT;
    menu.setError('');
    menu.setBusy(true, LOADING_TEXT);
    menu.hide();
    setMode('walkout');
    setLights('fight');
    // The bars stay hidden for now; the notice line shows on its own.
    hud.hide();
    hud.setNotice(loadingText);
    walkStart = null;
    walkDone = skipWalk;
    go('walkout');

    // One fight at a time: a load the player walked away from is finished
    // and cleaned up before the next one starts. Going through a promise also
    // turns a mistake thrown straight from createFight into a failed load.
    // A load that never settles must not hold up every later fight: after
    // loadTimeoutMs the page stops waiting, offers Try again, and disposes the
    // fight if it does turn up later.
    const timeLimit = (made) => new Promise((resolve, reject) => {
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        reject(new Error('Loading took too long.'));
      }, loadTimeoutMs);
      Promise.resolve(made).then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
      // After a time-out nothing else will dispose the fight when it arrives.
      Promise.resolve(made).then((late) => {
        if (timedOut && late && typeof late.dispose === 'function') late.dispose();
      }, () => {});
    });
    loading = loading
      .then(() => (id === loadId ? timeLimit(createFight({ scene, arena, fighters: choices, ...(rules ? { rules } : {}), ...(net ? { net } : {}) })) : null))
      .then((made) => {
        if (id === loadId) adopt(made);
        // Otherwise the player left while it was loading.
        else if (made && typeof made.dispose === 'function') made.dispose();
      })
      .catch((error) => {
        if (id === loadId) fail(error, { retry: true });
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
    stats = freshStats();
    if (typeof fight.onEvent === 'function') {
      const remove = fight.onEvent((event) => {
        if (checkEvent) report(checkEvent(event));
        if (event?.type === 'start') stats = freshStats();
        else if (event?.type === 'ko' && stats.endedAt === null) {
          stats.method = typeof event.method === 'string' ? event.method : null;
          stats.endedAt = stats.time;
        }
        hud.handleEvent(event);
        try {
          onFightEvent(event);
        } catch (error) {
          console.error('[shell] the page event handler failed:', error);
        }
      });
      removeFightListener = typeof remove === 'function' ? remove : null;
    }
    menu.setBusy(false, '');
    // A match the room already ended keeps its result screen clear.
    if (!online?.ended) hud.setNotice(walkDone ? '' : SKIP_TEXT);
    syncInput();
    onFightLoaded(fight);
    if (online) {
      try {
        online.onLoaded?.(fight);
      } catch (error) {
        console.error('[shell] the online loaded handler failed:', error);
      }
    }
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
    return false;
  }

  // The same fighters again, from the result screen or the pause menu.
  // Returns false when there is no fight to restart.
  function rematch() {
    // Online both players have to agree, so a rematch goes through the room.
    if (online) return false;
    if (!fight || (screen !== 'result' && screen !== 'fight')) return false;
    if (screen === 'result' && resultAt !== null && nowMs - resultAt < REMATCH_AFTER_MS) return false;
    // Cleared first, so the message the restart sends is not wiped again.
    hud.reset();
    resultPanel?.hide();
    stats = freshStats();
    try {
      fight.restart();
    } catch (error) {
      fail(error);
      return false;
    }
    // A restart from the pause menu runs straight away; the menu closes.
    setPaused(false);
    go('fight');
    return true;
  }

  function pause() {
    if (screen !== 'fight' || !fight || paused) return false;
    setPaused(true);
    return true;
  }

  function resume() {
    if (!paused) return false;
    setPaused(false);
    return true;
  }

  // Online: both players are in and the start time has come. The fight
  // begins as soon as the walkout reaches the gate (at once if it is there).
  function releaseOnlineStart() {
    if (!online || online.released) return false;
    online.released = true;
    return true;
  }

  // Online: the room decided the match without this fight (the opponent
  // forfeited), so the result screen comes up now and the fight stops.
  function endOnline() {
    if (!online) return false;
    online.ended = true;
    hud.setNotice('');
    if (screen !== 'result') go('result');
    return true;
  }

  // Online: the result screen for a match this page has no fight for (it
  // reloaded mid-match). The panel waits for, or shows, the room's result;
  // the camera keeps circling the cage behind it.
  function showOnlineResult({ opponentName = '' } = {}) {
    rememberTour();
    setPaused(false);
    dropFight();
    online = { opponentName, released: true, ended: true };
    holding = false;
    hud.hide();
    menu.setBusy(false, '');
    menu.hide();
    setMode('walkout');
    setLights('fight');
    menuStart = null;
    go('result');
    return true;
  }

  // Lets go of every held key without pausing: switching input off and on
  // again makes the fight forget them. For an online fight when the window
  // loses focus, since it cannot pause.
  function releaseHeldKeys() {
    if (!fight || typeof fight.setInputEnabled !== 'function') return;
    try {
      fight.setInputEnabled(false);
    } catch (error) {
      console.error('[shell] setInputEnabled failed:', error);
    }
    syncInput();
  }

  // What the result panel shows, from the fight's last state and the page's counts.
  // A fight with rounds also hands over its own result (how, which round,
  // the judges' cards); the time is then the time into that round.
  function summarize(state) {
    const winner = state.winner === 0 || state.winner === 1 ? state.winner : null;
    const result = state.result && typeof state.result === 'object' ? state.result : null;
    const draw = winner === null && result?.method === 'draw';
    const method = winner === null ? (draw ? 'Draw' : 'Fight over') : METHODS[stats.method] ?? 'Knockout';
    const intoRound = result && Number.isFinite(result.time) ? result.time : null;
    return {
      winner,
      headline: winner === null ? (draw ? 'DRAW' : 'NO CONTEST') : winner === 0 ? 'YOU WIN' : 'YOU LOSE',
      method,
      result,
      time: clock(intoRound ?? stats.endedAt ?? stats.time),
      fighters: state.fighters.map((f, i) => ({
        corner: i === 0 ? 'red' : 'blue',
        name: f.name,
        model: f.label ?? labelOf(lastChoices?.[i]),
        health: Math.max(0, Math.min(100, Math.round(f.health))),
        knockdowns: stats.knockdowns[i],
      })),
    };
  }

  // Online: hands the finished fight to the match controller, which reports
  // it to the room and shows the result the room settles on.
  function tellOver(state) {
    const info = {
      state,
      summary: summarize(state),
      method: stats.method,
      timeSeconds: stats.endedAt ?? stats.time,
      knockdowns: [...stats.knockdowns],
    };
    try {
      online.onOver?.(info);
    } catch (error) {
      console.error('[shell] the online result handler failed:', error);
    }
  }

  // The walk is timed by frame time with each step capped, not by the wall
  // clock, so a long frame (shaders compiling as the fighters arrive) pauses
  // the walk instead of cutting it short.
  function stepWalk(dtSeconds) {
    if (walkStart === null) {
      walkStart = nowMs;
      walkSeconds = 0;
    } else {
      walkSeconds += Math.min(Math.max(dtSeconds, 0), MAX_WALK_STEP);
    }
    const progress = walkDone ? 1 : walkoutProgress(walkSeconds);
    placeWalkout(camera, progress);
    if (progress >= 1 && !walkDone) {
      walkDone = true;
      // Nothing left to skip; if the fight is still loading its line stays up.
      if (fight) hud.setNotice('');
    }
    if (!walkDone || !fight) return;
    if (online && !online.released) {
      // Online the camera waits at the gate until the other player is in too.
      if (!holding) {
        holding = true;
        hud.setNotice(`Waiting for ${online.opponentName || 'your opponent'}...`);
      }
      return;
    }
    holding = false;
    enterFight();
  }

  function stepFight(dtSeconds) {
    // Online the fight runs on under the menu, unless the room already ended it.
    if (online ? online.ended : paused) return;
    try {
      const step = Math.min(Math.max(dtSeconds, 0), MAX_FIGHT_STEP);
      fight.update(step);
      const state = fight.getState();
      if (!fightMode && !state.walkIn) { fightMode = true; setMode('fight'); }
      if (checkState) report(checkState(state, lastRules ?? undefined));
      if (!state.walkIn && (state.phase === 'fight' || state.phase === 'knockdown')) stats.time += step;
      const down = Boolean(state.knockdown);
      if (down && !stats.down) {
        const who = state.knockdown.fighter;
        if (who === 0 || who === 1) stats.knockdowns[who]++;
      }
      stats.down = down;
      hud.render(state);
      try {
        onFightFrame(state, step);
      } catch (error) {
        // The page's extras (scorebug, referee) never take the fight down.
        if (!reported.has('frame')) console.error('[shell] the page frame handler failed:', error);
        reported.add('frame');
      }
      if (state.phase === 'over' && screen === 'fight') {
        go('result');
        if (online) tellOver(state);
        else resultPanel?.show(decorateResult(summarize(state), state));
      } else if (state.phase !== 'over' && screen === 'result' && !online) go('fight');
    } catch (error) {
      fail(error);
    }
  }

  // Call once per drawn frame, before drawing. `dtSeconds` is the time since
  // the last drawn frame; `nowMs` is the page clock, which keeps the camera
  // moves the same length whatever the frame rate.
  function update(dtSeconds, pageMs) {
    nowMs = pageMs;
    if (screen === 'menu' || (screen === 'result' && !fight)) {
      if (menuStart === null) menuStart = nowMs;
      placeMenuOrbit(camera, (nowMs - menuStart) / 1000);
    } else if (screen === 'tour') {
      cameraRig.update();
    }
    if (screen === 'walkout') stepWalk(dtSeconds);
    // Not an else: the frame that ends the walkout is also the fight's first.
    if (screen === 'fight' || screen === 'result') stepFight(dtSeconds);
  }

  // Returns true when the page used the key.
  function handleKey(event) {
    if (typeof event.key !== 'string' || event.ctrlKey || event.metaKey || event.altKey) return false;
    const key = keyName(event);

    if (key === 'Enter') {
      // Enter on a focused button presses that button and nothing else.
      if (isPressing(event)) return false;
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
      if (event.repeat) return true;
      if (screen === 'menu') return false;
      if (screen === 'fight') {
        if (paused) resume();
        else pause();
        return true;
      }
      // The tour, a walkout that is still loading, or the result: back to the menu.
      toMenu();
      return true;
    }

    if (isTyping(event)) return false;
    if (key === 'g') {
      if (!event.repeat) toggleGlow();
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
    // True while the fight is stopped for the pause menu. An online fight
    // never stops (its menu opens over a running fight), so it reads false;
    // menuOpen says whether the pause menu is up either way.
    get paused() { return paused && !online; },
    get menuOpen() { return paused; },
    // [red, blue] as the latest fight was asked for, or null before the first.
    get lastChoices() { return lastChoices; },
    // The rules the latest fight was given, or null.
    get lastRules() { return lastRules; },
    // True while the current fight is an online one (until the menu or the tour).
    get online() { return Boolean(online); },
    // The camera to draw the next frame with.
    get activeCamera() { return fight && (screen === 'fight' || screen === 'result') ? fight.camera : camera; },
    startFight,
    toMenu,
    toTour,
    update,
    handleKey,
    skip,
    tap,
    pause,
    resume,
    rematch,
    retry,
    releaseOnlineStart,
    endOnline,
    showOnlineResult,
    releaseHeldKeys,
    // false while a page dialog covers the fight, so the fight ignores keys.
    setInputAllowed(allowed) {
      inputAllowed = Boolean(allowed);
      syncInput();
    },
  };
}
