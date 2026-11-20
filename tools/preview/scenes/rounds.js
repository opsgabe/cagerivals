// Shows the screens that come with rounds on their own, over a plain dark
// background and with made-up fight data: the panel between rounds and the
// judges' scorecards.
//
//   /tools/preview/?scene=rounds&show=break        end of round 1, red is fight index 0
//   &show=break-swapped                            the same fight with the player in blue
//   &show=cards-unanimous | cards-split | cards-majority
//   &show=cards-draw | cards-split-draw | cards-majority-draw
//   &left=9                                        seconds left in the break, counts down
//   &tick=off                                      hold the countdown still, for screenshots
//   &backdrop=off                                  show the preview's 3D floor behind the UI
//
// For checks in the browser console: window.cageRivalsRoundsPreview.

import { createRoundBreak } from '../../../src/ui/round-break.js';
import { renderScorecards, decisionHeadline, methodText } from '../../../src/ui/scorecards.js';
import { readCards } from '../../../src/shell/fight-contract.js';

const CARDS = {
  'cards-unanimous': [[30, 27], [29, 28], [30, 27]],
  'cards-split': [[29, 28], [28, 29], [29, 28]],
  'cards-majority': [[29, 28], [28, 28], [29, 28]],
  'cards-draw': [[28, 28], [28, 28], [28, 28]],
  'cards-split-draw': [[29, 28], [28, 29], [28, 28]],
  'cards-majority-draw': [[28, 28], [29, 28], [28, 28]],
};

const FIGHTERS = [
  { name: 'You', health: 72, stamina: 58, maxStamina: 85 },
  { name: 'CPU', health: 41, stamina: 12, maxStamina: 70 },
];

const STATS = {
  strikes: [24, 17],
  significant: [11, 9],
  knockdowns: [1, 0],
  takedowns: [0, 2],
  controlSeconds: [22, 71],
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

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const show = params.get('show') ?? 'break';

  await addStyles(['base.css', 'dialogs.css', 'hud.css', 'round-break.css', 'scorecards.css']);

  if (params.get('backdrop') !== 'off') {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 50% 60%, #2a2f3d, #0b0c11 75%)';
    document.body.append(backdrop);
  }
  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.append(ui);

  let update;
  if (show.startsWith('break')) {
    const swapped = show === 'break-swapped';
    const brk = createRoundBreak(ui);
    // With the player in blue, fight index 0 fights from the blue corner, so
    // the panel must put index 0's numbers in the right-hand column.
    brk.show({
      round: 1,
      rounds: 3,
      fighters: FIGHTERS,
      stats: STATS,
      corners: swapped ? ['blue', 'red'] : ['red', 'blue'],
    });
    const start = Number(params.get('left')) || 9.4;
    const state = { phase: 'break', round: 1, rounds: 3, breakLeft: start };
    const ticking = params.get('tick') !== 'off';
    update = (seconds) => {
      state.breakLeft = ticking ? Math.max(0, start - seconds) : start;
      brk.render(state);
    };
    window.cageRivalsRoundsPreview = { brk, state };
  } else {
    const cards = CARDS[show] ?? CARDS['cards-unanimous'];
    const read = readCards(cards);
    const decision = { ...read, cards };
    // A stand-in for the result panel's surface, so the block is seen where
    // it will live.
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);'
      + 'width:min(420px,calc(100vw - 24px));box-sizing:border-box;padding:var(--cr-space-4);'
      + 'border:1px solid var(--cr-line);border-radius:var(--cr-radius);background:var(--cr-surface);';
    ui.append(box);
    const method = document.createElement('p');
    method.style.cssText = 'margin:0 0 var(--cr-space-3);color:var(--cr-dim);font-family:var(--cr-font-display);'
      + 'font-stretch:condensed;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;';
    const result = { winner: read.winner, method: read.winner === null ? 'draw' : 'decision', decision };
    method.textContent = `methodText: ${methodText(result)}`;
    box.append(method);
    renderScorecards(box, { decision, corners: { red: 'You', blue: 'CPU' } });
    // A second call with the same data must change nothing.
    renderScorecards(box, { decision, corners: { red: 'You', blue: 'CPU' } });
    window.cageRivalsRoundsPreview = { box, decision, headline: decisionHeadline(decision), method: methodText(result) };
  }

  return { object: new THREE.Group(), update };
}
