// Shows the broadcast scorebug on its own, with the fight HUD around it for
// placement, over a plain dark background and with made-up fight data.
//
//   /tools/preview/?scene=scorebug&show=r1      round 1 of 3 at 1:02 (default)
//   &show=urgent                                 0:07 left, the urgent clock
//   &show=break                                  between rounds 1 and 2, 12 s of rest left
//   &show=r3of3                                  round 3 of 3, two rounds fought
//   &show=norounds                               no clock: names and the mark only
//   &show=longnames                              names too long for the bar
//   &show=swapped                                the player in the blue corner
//   &show=unknown                                no records and no bout text
//   &show=demo                                   a 3 round fight with breaks, in a loop
//   &scale=0.85 | 1 | 1.15                       the HUD size setting
//   &hud=off                                     leave the fight HUD out
//   &backdrop=off                                show the preview's 3D floor behind it
//
// For checks in the browser console: window.cageRivalsScorebugPreview = { bug, hud, state }.

import { createScorebug } from '../../../src/ui/scorebug.js';
import { createHud } from '../../../src/ui/hud.js';

const FIGHTERS = [
  { name: 'Mercer', record: '7-2-0' },
  { name: 'Vance Jr.', record: '5-1-0' },
];

const LONG = [
  { name: 'Maximiliano Vandersloot-Okonkwo', record: '21-11-2' },
  { name: 'Aleksandr Konstantinopolous', record: '18-4-1' },
];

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

function makeState() {
  return {
    phase: 'fight',
    round: 1,
    rounds: 3,
    timeLeft: 62,
    winner: null,
    knockdown: null,
    fighters: [
      { name: 'You', health: 72, stamina: 58, maxStamina: 85, exhausted: false, height: 1.8, mass: 84 },
      { name: 'CPU', health: 41, stamina: 30, maxStamina: 70, exhausted: false, height: 1.9, mass: 84 },
    ],
  };
}

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const show = params.get('show') ?? 'r1';

  await addStyles(['base.css', 'dialogs.css', 'hud.css', 'scorebug.css']);

  if (params.get('backdrop') !== 'off') {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 50% 60%, #2a2f3d, #0b0c11 75%)';
    document.body.append(backdrop);
  }
  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.append(ui);

  const state = makeState();
  let hud = null;
  if (params.get('hud') !== 'off') {
    hud = createHud(ui);
    hud.setPrompts([
      { keys: ['Esc'], action: 'Pause' },
      { keys: ['J'], action: 'Jab' },
      { keys: ['K'], action: 'Cross' },
      { keys: ['L'], action: 'Kick' },
    ]);
    hud.show();
  }

  const bug = createScorebug(ui);
  bug.setScale(Number(params.get('scale')) || 1);
  bug.setFighters(FIGHTERS);
  bug.setBout('Lightweight bout');
  window.cageRivalsScorebugPreview = { bug, hud, state };

  switch (show) {
    case 'urgent':
      state.timeLeft = 7;
      break;
    case 'break':
      state.phase = 'break';
      state.timeLeft = 0;
      state.breakLeft = 12;
      break;
    case 'r3of3':
      state.round = 3;
      state.timeLeft = 148;
      break;
    case 'norounds':
      delete state.rounds;
      state.timeLeft = null;
      break;
    case 'longnames':
      bug.setFighters(LONG);
      bug.setBout('Catchweight bout at 170 pounds, main event of the evening');
      break;
    case 'swapped':
      // The player (fight index 0) is in the blue corner, so on the right.
      bug.setCorners(['blue', 'red']);
      state.round = 2;
      state.timeLeft = 95;
      break;
    case 'unknown':
      bug.setFighters([{ name: 'You' }, { name: 'CPU', record: 'n/a' }]);
      bug.setBout('');
      break;
    default:
      break;
  }

  bug.show();
  const update = show === 'demo' ? playDemo(bug, hud, state) : () => {
    if (hud) hud.render(state);
    bug.render(state);
  };
  update(0);
  return { object: new THREE.Group(), update };
}

// Three 20 second rounds with 6 seconds of rest, then a decision, in a loop.
function playDemo(bug, hud, state) {
  const ROUND = 20;
  const REST = 6;
  const LOOP = 3 * ROUND + 2 * REST + 4;
  return (seconds) => {
    const t = seconds % LOOP;
    let left = t;
    state.phase = 'fight';
    state.breakLeft = undefined;
    for (let round = 1; round <= 3; round++) {
      state.round = round;
      if (left < ROUND) {
        state.timeLeft = ROUND - left;
        break;
      }
      left -= ROUND;
      if (round === 3) {
        state.timeLeft = 0;
        state.phase = 'over';
        break;
      }
      if (left < REST) {
        state.timeLeft = 0;
        state.phase = 'break';
        state.breakLeft = REST - left;
        break;
      }
      left -= REST;
    }
    if (hud) hud.render(state);
    bug.render(state);
  };
}
