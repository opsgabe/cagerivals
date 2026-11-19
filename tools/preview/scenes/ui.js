// Shows the fighter menu or the fight HUD on their own, over a plain dark
// background and with made-up fight data, so they can be checked and
// photographed without loading the arena.
//
//   /tools/preview/?scene=ui&show=menu          the menu (default)
//   &show=menu-busy | menu-error                menu while loading, menu with an error line
//   &show=hud                                   mid-fight bars
//   &show=knockdown  &who=0|1                   knockdown count (0 = you are down, 1 = CPU)
//   &show=ko | over  &winner=0|1                knockout playing, and the result screen
//   &show=notice                                walkout: only the "Loading fighters..." line
//   &show=demo                                  a short fight that plays in a loop
//   &clock=on                                   show the round clock
//   &event=parry | check | takedown | sprawl | pushed | gassed | camera | mute | start
//                                               keeps flashing that message
//   &roster=shell                               use the roster from src/shell/fight-source.js
//   &backdrop=off                               show the preview's 3D floor behind the UI
//
// For checks in the browser console: window.cageRivalsUiPreview = { menu, hud, state }.

import { createMenu } from '../../../src/ui/menu.js';
import { createHud } from '../../../src/ui/hud.js';

// A stand-in roster in the shape the fight contract describes.
const SAMPLE_ROSTER = {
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

const EVENTS = {
  start: { type: 'start' },
  gassed: { type: 'exhausted', fighter: 0 },
  parry: { type: 'parry', attacker: 1, defender: 0 },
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

  await addStyles(['base.css', 'menu.css', 'hud.css']);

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
  const state = makeState(params.get('clock') === 'on');
  menu.onFight((choices) => console.info(`[preview] fight ${JSON.stringify(choices)}`));
  menu.onTour(() => console.info('[preview] tour'));
  window.cageRivalsUiPreview = { menu, hud, state };

  let update;
  if (show.startsWith('menu')) {
    menu.show();
    if (show === 'menu-busy') menu.setBusy(true, 'LOADING...');
    if (show === 'menu-error') menu.setError('Could not load fighters: Character_Male_45.fbx was not found (404).');
  } else if (show === 'notice') {
    hud.setNotice('Loading fighters...');
  } else {
    hud.show();
    if (show === 'knockdown') state.knockdown = { fighter: who, secondsLeft: 6.3, progress: 0.62 };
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
          nextFlash = seconds + 0.7;
        }
        hud.render(state);
      };
    }
    update(0);
  }

  return { object: new THREE.Group(), update };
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
