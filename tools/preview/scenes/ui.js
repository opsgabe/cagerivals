// Shows the fighter menu or the fight HUD on their own, over a plain dark
// background and with made-up fight data, so they can be checked and
// photographed without loading the arena.
//
//   /tools/preview/?scene=ui&show=menu          the menu (default)
//   &show=menu-busy | menu-error                menu while loading, menu with an error line
//   &show=setup  &body=open                     the fighter setup view; body=open opens every
//                                               Body section, like a player who is tuning sliders
//   &show=setup-error                           setup with the error line under FIGHT
//   &show=controls                              the controls dialog, open, with sample bindings
//   &show=hud                                   mid-fight bars
//   &show=knockdown  &who=0|1                   knockdown count (0 = you are down, 1 = CPU)
//   &show=ground  &top=0|1  &control=0..1       the ground game's tug of war (top: who is on top; control: the top fighter's share)
//   &show=ko | over  &winner=0|1                knockout playing, and the result screen
//   &show=notice                                walkout: only the "Loading fighters..." line
//   &show=demo                                  a short fight that plays in a loop
//   &show=result                                the offline result panel (&winner=0|1)
//   &show=over-online  &rematch=none|you|them|starting|unavailable  &wait=1  &forfeit=1
//                                               the online result as the guest (blue):
//                                               rematch states, waiting for the host's
//                                               result, or a win by forfeit
//   &show=hud-swapped                           online HUD as the guest: you in blue on the right
//   &show=hud-connection  &level=warn|bad       online HUD with the connection chip
//   &show=pause | pause-online                  the pause menu, offline and online
//   &clock=on                                   show the round clock
//   &event=parry | parried | check | takedown | sprawl | pushed | gassed | camera | mute | start
//          | miss | graze | clean | guard | counter | cooldown     the strike callouts (small lines)
//                                               keeps flashing that message
//   &roster=shell                               use the roster from src/shell/fight-source.js
//   &backdrop=off                               show the preview's 3D floor behind the UI
//
// For checks in the browser console: window.cageRivalsUiPreview = { menu, hud, state, result, pause }.

import { createMenu } from '../../../src/ui/menu.js';
import { createHud } from '../../../src/ui/hud.js';
import { createResultPanel } from '../../../src/ui/result.js';
import { createPauseMenu } from '../../../src/ui/pause.js';
import { createControlsPanel } from '../../../src/ui/controls.js';
import { SHAPE_KEYS } from '../../../src/shell/fight-contract.js';

// A stand-in roster in the shape the fight contract describes.
const SAMPLE_ROSTER = {
  shape: SHAPE_KEYS,
  models: [
    { id: 'Character_Male_34', label: 'Male 34' },
    { id: 'Character_Male_45', label: 'Male 45' },
    { id: 'Character_Female_12', label: 'Female 12' },
    { id: 'Character_Killer_02', label: 'Killer 02' },
  ],
  skins: { Light: '#f1c9a5', Tan: '#d6a173', Olive: '#b98a5e', Brown: '#8d5a3b', Dark: '#5a3825' },
  colors: { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3' },
  heights: { 'Short (172 cm)': '1.72', 'Average (180 cm)': '1.80', 'Tall (190 cm)': '1.90' },
  weights: { Lightweight: { kg: 68 }, Middleweight: { kg: 84 }, Heavyweight: { kg: 108 } },
  defaults: [
    { model: 'Character_Male_34', height: '1.80', weight: 'Middleweight', skin: '#d6a173', shorts: '#c0182b', gloves: '#1a1a1a' },
    { model: 'Character_Male_45', height: '1.80', weight: 'Middleweight', skin: '#8d5a3b', shorts: '#1d4fd6', gloves: '#e8e8e8' },
  ],
};

// Bindings in the shape the fight module reports, enough to make the dialog scroll.
const SAMPLE_BINDINGS = [
  {
    title: 'Fight',
    rows: [
      { keys: ['W', 'A', 'S', 'D'], action: 'Move' },
      { keys: ['Q'], action: 'Left punch' },
      { keys: ['E'], action: 'Right punch' },
      { keys: ['Z'], action: 'Left kick' },
      { keys: ['C'], action: 'Right kick' },
      { keys: ['Shift'], action: 'Guard' },
      { keys: ['Space'], action: 'Takedown' },
      { keys: ['F'], action: 'Counter' },
      { keys: ['R'], action: 'Clinch' },
      { keys: ['X'], action: 'Knee' },
      { keys: ['V'], action: 'Elbow' },
    ],
  },
  {
    title: 'Camera',
    rows: [
      { keys: ['1', '2', '3'], action: 'Camera style' },
      { keys: ['Tab'], action: 'Swap side' },
      { keys: ['M'], action: 'Mute' },
    ],
  },
  {
    title: 'Page',
    rows: [
      { keys: ['Esc'], action: 'Pause' },
      { keys: ['Enter'], action: 'Confirm' },
      { keys: ['F11'], action: 'Full screen' },
    ],
  },
];

const EVENTS = {
  start: { type: 'start' },
  gassed: { type: 'exhausted', fighter: 0 },
  parry: { type: 'parry', attacker: 1, defender: 0, by: 0 },
  parried: { type: 'parry', attacker: 0, defender: 1, by: 1 },
  miss: { type: 'message', text: 'MISS', sub: '', callout: true },
  graze: { type: 'message', text: 'GRAZE', sub: '', callout: true },
  clean: { type: 'message', text: 'CLEAN', sub: '', callout: true },
  guard: { type: 'message', text: 'GUARD', sub: '', callout: true },
  counter: { type: 'message', text: 'COUNTER!', sub: '', callout: true },
  cooldown: { type: 'message', text: 'COOLDOWN', sub: '', callout: true },
  check: { type: 'check', attacker: 1, defender: 0 },
  takedown: { type: 'takedown', attacker: 0, defender: 1 },
  sprawl: { type: 'takedownDefended', attacker: 1, defender: 0, sprawled: true },
  pushed: { type: 'takedownDefended', attacker: 1, defender: 0, sprawled: false },
  camera: { type: 'cameraStyle', style: 'broadcast' },
  mute: { type: 'mute', muted: true },
};

function addStyles(files) {
  return Promise.all(files.map((file) => new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(`../../../src/ui/${file}`, import.meta.url).href;
    link.onload = resolve;
    link.onerror = resolve;
    document.head.append(link);
  })));
}

function makeState(clock) {
  return {
    phase: 'fight',
    round: 1,
    timeLeft: clock ? 187 : null,
    winner: null,
    knockdown: null,
    fighters: [
      { name: 'You', health: 72, stamina: 58, maxStamina: 85, exhausted: false, height: 1.8, mass: 84 },
      { name: 'CPU', health: 41, stamina: 12, maxStamina: 70, exhausted: true, height: 1.9, mass: 108 },
    ],
  };
}

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const show = params.get('show') ?? 'menu';
  const who = params.get('who') === '1' ? 1 : 0;
  const winner = params.get('winner') === '1' ? 1 : 0;
  const event = EVENTS[params.get('event')];

  await addStyles(['base.css', 'dialogs.css', 'settings.css', 'menu.css', 'hud.css', 'result.css']);

  if (params.get('backdrop') !== 'off') {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 50% 60%, #2a2f3d, #0b0c11 75%)';
    document.body.append(backdrop);
  }
  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.append(ui);

  let roster = SAMPLE_ROSTER;
  if (params.get('roster') === 'shell') roster = (await import('../../../src/shell/fight-source.js')).roster;

  const menu = createMenu(ui, roster);
  const hud = createHud(ui);
  const log = (what) => () => console.info(`[preview] ${what}`);
  const result = createResultPanel(ui, {
    onRematch: log('rematch'), onSetup: log('setup'), onLobby: log('lobby'), onMenu: log('menu'),
  });
  const pause = createPauseMenu(ui, {
    onResume: log('resume'), onRestart: log('restart'), onSettings: log('settings'),
    onControls: log('controls'), onLeave: log('leave'),
  });
  const state = makeState(params.get('clock') === 'on');
  menu.onFight((choices) => console.info(`[preview] fight ${JSON.stringify(choices)}`));
  menu.onTour(() => console.info('[preview] tour'));
  const controls = createControlsPanel(ui);
  controls.setBindings(SAMPLE_BINDINGS);
  window.cageRivalsUiPreview = { menu, hud, state, result, pause, controls };

  // The online cases are seen as the guest: blue in the lobby, but fight
  // index 0 on this screen, like every local player.
  const online = show.endsWith('-online') || show === 'hud-swapped' || show === 'hud-connection';
  if (online) {
    hud.setCorners(['blue', 'red']);
    hud.setFighterNames(['Kai', 'Rook']);
    hud.setFighterLabels(['Male 34', 'Male 45']);
  }
  if (show === 'hud-connection') {
    hud.setConnection(params.get('level') === 'bad'
      ? { level: 'bad', text: 'Opponent lost: forfeit in 3 s', spoken: 'Opponent connection lost' }
      : { level: 'warn', text: 'Opponent reconnecting: 14 s', spoken: 'Opponent reconnecting' });
  }

  let update;
  if (show === 'result' || show === 'over-online') {
    state.phase = 'over';
    hud.show();
    hud.render(state);
    if (show === 'result') result.show(offlineResult(winner));
    else result.show(onlineResult(params));
  } else if (show === 'pause' || show === 'pause-online') {
    hud.show();
    hud.render(state);
    hud.setPaused(true);
    if (show === 'pause-online') pause.setMode('online');
    pause.open(null);
  } else if (show === 'controls') {
    hud.show();
    hud.render(state);
    controls.open(null);
  } else if (show.startsWith('setup')) {
    menu.showSetup();
    if (params.get('body') === 'open') {
      for (const body of ui.querySelectorAll('.cr-body')) body.open = true;
    }
    if (show === 'setup-error') menu.setError('Could not load fighters: Character_Male_45.fbx was not found (404).');
  } else if (show.startsWith('menu')) {
    menu.show();
    if (show === 'menu-busy') menu.setBusy(true, 'LOADING...');
    if (show === 'menu-error') menu.setError('Could not load fighters: Character_Male_45.fbx was not found (404).');
  } else if (show === 'notice') {
    hud.setNotice('Loading fighters...');
  } else {
    hud.show();
    if (show === 'knockdown') state.knockdown = { fighter: who, secondsLeft: 6.3, progress: 0.62 };
    if (show === 'ground') {
      state.ground = { top: Number(params.get('top') ?? 0) === 1 ? 1 : 0, control: Math.min(1, Math.max(0, Number(params.get('control') ?? 0.6))) };
      hud.handleEvent({ type: 'message', text: 'GROUND', sub: state.ground.top === 0 ? 'MASH SPACE TO KEEP HIM DOWN' : 'MASH SPACE TO ESCAPE' });
    }
    if (show === 'ko' || show === 'over') {
      state.phase = show;
      state.winner = winner;
      state.fighters[1 - winner].health = 0;
    }
    if (show === 'demo') update = playDemo(hud, state);
    else {
      let nextFlash = 0;
      update = (seconds) => {
        if (event && seconds >= nextFlash) {
          hud.handleEvent(event);
          nextFlash = seconds + (event.type === 'message' ? 0.4 : 0.7); // a callout lasts 0.6 s
        }
        hud.render(state);
      };
    }
    update(0);
  }

  return { object: new THREE.Group(), update };
}

function offlineResult(winner) {
  return {
    winner,
    headline: winner === 0 ? 'YOU WIN' : 'YOU LOSE',
    method: 'Knockout',
    time: '1:23',
    fighters: [
      { corner: 'red', name: 'You', model: 'Male 34', health: winner === 0 ? 64 : 0, knockdowns: winner === 0 ? 0 : 2 },
      { corner: 'blue', name: 'CPU', model: 'Male 45', health: winner === 0 ? 0 : 58, knockdowns: winner === 0 ? 2 : 0 },
    ],
  };
}

// The guest's view: Kai is blue, Rook (the host) is red. The fighters come in
// fight-index order, Kai first, and the panel still lays out red then blue.
function onlineResult(params) {
  const forfeit = params.get('forfeit') === '1';
  const rematch = params.get('rematch') ?? 'none';
  return {
    winner: 0,
    headline: 'YOU WIN',
    method: forfeit ? 'forfeit' : 'tko',
    time: forfeit ? '0:41' : '2:07',
    note: forfeit ? 'Your opponent left. You win by forfeit.' : "Host's result. No netcode yet.",
    fighters: [
      { corner: 'blue', name: 'Kai', model: 'Male 34', health: 52, knockdowns: 0 },
      { corner: 'red', name: 'Rook', model: 'Male 45', health: forfeit ? 71 : 0, knockdowns: forfeit ? 0 : 1 },
    ],
    online: {
      rematch: forfeit ? 'unavailable' : rematch,
      canRematch: !forfeit && rematch !== 'unavailable',
      waitingForResult: params.get('wait') === '1',
      opponent: 'Rook',
      reason: 'Your opponent left.',
    },
  };
}

// A 24 second loop: trading hits, the CPU gets tired, you are knocked down and
// get up, then the CPU is knocked out and the result shows.
function playDemo(hud, state) {
  const LOOP = 24;
  let lastLap = -1;
  let wasDown = false;
  let wasEnded = false;
  let nextFlash = 2.5;
  const flashes = ['parry', 'check', 'takedown', 'sprawl', 'camera', 'mute'];
  let flashIndex = 0;

  return (seconds) => {
    const lap = Math.floor(seconds / LOOP);
    const t = seconds % LOOP;
    if (lap !== lastLap) {
      lastLap = lap;
      nextFlash = 2.5;
      wasDown = false;
      wasEnded = false;
      hud.reset();
      hud.handleEvent(EVENTS.start);
    }
    const [you, cpu] = state.fighters;
    if (state.timeLeft !== null) state.timeLeft = 300 - t;

    you.health = Math.max(35, 100 - t * 6.5);
    cpu.health = t < 18 ? Math.max(8, 100 - t * 5.1) : 0;
    cpu.maxStamina = Math.max(60, 100 - t * 3);
    cpu.stamina = Math.max(0, cpu.maxStamina * (0.5 + 0.5 * Math.cos(t * 0.9)));
    cpu.exhausted = cpu.stamina < 15;
    you.maxStamina = Math.max(80, 100 - t * 1.2);
    you.stamina = you.maxStamina * (0.65 + 0.35 * Math.sin(t * 1.3));

    const down = t >= 10 && t < 14;
    state.knockdown = down ? { fighter: 0, secondsLeft: 10 - (t - 10) * 2.2, progress: (t - 10) / 4 } : null;
    if (down && !wasDown) hud.handleEvent({ type: 'knockdown', fighter: 0 });
    if (!down && wasDown) hud.handleEvent({ type: 'getUp', fighter: 0 });
    wasDown = down;

    const ended = t >= 18;
    state.phase = t >= 20 ? 'over' : ended ? 'ko' : down ? 'knockdown' : 'fight';
    state.winner = ended ? 0 : null;
    if (ended && !wasEnded) hud.handleEvent({ type: 'ko', winner: 0, loser: 1 });
    wasEnded = ended;

    if (t >= nextFlash) {
      nextFlash = t + 1.6;
      hud.handleEvent(EVENTS[flashes[flashIndex++ % flashes.length]]);
    }
    hud.render(state);
  };
}
