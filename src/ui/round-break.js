// The rest between rounds: a compact panel in the middle of the screen with
// the round that just ended, a countdown to the next one, each corner's
// health and stamina, and that round's stats side by side. It sits over the
// canvas without blurring it, never takes focus and lets clicks and taps
// through, because the fight keys stay with the game during a break.
//
//   const brk = createRoundBreak(document.getElementById('ui'));
//   brk.show({
//     round: 1, rounds: 3,
//     fighters: [                                   // by fight index
//       { name: 'You', health: 72, stamina: 58, maxStamina: 85 },
//       { name: 'CPU', health: 41, stamina: 12, maxStamina: 70 },
//     ],
//     stats: { strikes: [14, 9], knockdowns: [1, 0], controlSeconds: [22, 4] },
//     corners: ['red', 'blue'],                     // the corner of each fight index
//   });
//   brk.render(fight.getState());                   // once per drawn frame
//   brk.hide();
//
// - fighters, stats and corners are all in fight index order. corners says
//   which corner each index fights from; it defaults to ['red', 'blue'].
//   Red is always on the left and blue on the right, whatever the order.
// - Every stat is optional; a row only shows for a stat that was given.
// - render() only touches the countdown line, and only when the whole
//   second it shows changes, because it runs on every drawn frame.
// - "End of round 1" is said once per round through a polite live region.
//
// Styles live in round-break.css; it also needs dialogs.css for the shared
// .cr-corner-tag and .cr-visually-hidden classes, and base.css for the tokens.

const CORNERS = ['red', 'blue'];
const CORNER_TAGS = { red: 'RED', blue: 'BLUE' };
const CORNER_NAMES = { red: 'Red', blue: 'Blue' };
// The live region is emptied first and filled a moment later, so a screen
// reader still speaks a line that is the same as the last one.
const ANNOUNCE_DELAY_MS = 60;

// The stat rows, in the order they show, and how each value is written.
const STAT_ROWS = [
  { key: 'strikes', label: 'Strikes landed' },
  { key: 'significant', label: 'Significant' },
  { key: 'knockdowns', label: 'Knockdowns' },
  { key: 'takedowns', label: 'Takedowns' },
  { key: 'controlSeconds', label: 'Control', time: true },
];

// Each panel on the page gets its own number so the headline id never clashes.
let panelCount = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');
const wholeRound = (value) => (Number.isInteger(value) && value >= 1 ? value : null);

function percent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(Math.min(100, Math.max(0, number)));
}

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

// 83 -> '1:23', 9 -> '0:09'.
function clockText(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// Which fight index fights from which corner: { red: 0, blue: 1 } unless the
// page says the player is in blue.
function cornerIndexes(corners) {
  const swapped = Array.isArray(corners) && corners[0] === 'blue' && corners[1] === 'red';
  return swapped ? { red: 1, blue: 0 } : { red: 0, blue: 1 };
}

function buildCorner(corner) {
  const root = el('div', `cr-break-corner cr-break-corner-${corner}`);
  const head = el('div', 'cr-break-corner-head');
  const tag = el('span', `cr-corner-tag cr-${corner}`, CORNER_TAGS[corner]);
  const name = el('span', 'cr-break-name');
  head.append(tag, name);

  const health = el('div', 'cr-break-meter');
  const healthLabel = el('span', 'cr-break-meter-label', 'Health');
  const healthNumber = el('span', 'cr-break-meter-number');
  // The bar repeats the number, so screen readers only hear the number.
  const healthBar = el('span', 'cr-break-bar');
  healthBar.setAttribute('aria-hidden', 'true');
  const healthFill = el('span', 'cr-break-bar-fill');
  healthBar.append(healthFill);
  health.append(healthLabel, healthNumber, healthBar);

  const stamina = el('div', 'cr-break-meter cr-break-meter-stamina');
  const staminaLabel = el('span', 'cr-break-meter-label', 'Stamina');
  const staminaNumber = el('span', 'cr-break-meter-number');
  const staminaBar = el('span', 'cr-break-bar');
  staminaBar.setAttribute('aria-hidden', 'true');
  const staminaFill = el('span', 'cr-break-bar-fill');
  // The part of the bar lost for the rest of the fight, as in the HUD.
  const staminaLost = el('span', 'cr-break-bar-lost');
  staminaBar.append(staminaFill, staminaLost);
  stamina.append(staminaLabel, staminaNumber, staminaBar);

  root.append(head, health, stamina);
  return { root, name, healthNumber, healthFill, stamina, staminaNumber, staminaFill, staminaLost };
}

function fillCorner(parts, fighter, corner) {
  parts.name.textContent = cleanText(fighter?.name) || `${CORNER_NAMES[corner]} corner`;
  const health = percent(fighter?.health);
  parts.healthNumber.textContent = `${health}%`;
  parts.healthFill.style.transform = `scaleX(${health / 100})`;

  const hasStamina = Number.isFinite(Number(fighter?.stamina));
  parts.stamina.hidden = !hasStamina;
  if (hasStamina) {
    const energy = percent(fighter.stamina);
    const most = Number.isFinite(Number(fighter.maxStamina)) ? percent(fighter.maxStamina) : 100;
    parts.staminaNumber.textContent = `${energy}%`;
    parts.staminaFill.style.transform = `scaleX(${energy / 100})`;
    parts.staminaLost.style.width = `${100 - most}%`;
  }
}

export function createRoundBreak(parent) {
  const uid = `cr-break-${++panelCount}`;

  const element = el('section', 'cr-break');
  element.hidden = true;
  element.setAttribute('aria-labelledby', `${uid}-headline`);

  // The game's own mark, never anyone else's. The short form takes over on
  // narrow screens; screen readers skip both, the headline says enough.
  const mark = el('div', 'cr-break-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(el('span', 'cr-break-mark-long', 'CAGE RIVALS'), el('span', 'cr-break-mark-short', 'CR'));

  const headline = el('h2', 'cr-break-headline');
  headline.id = `${uid}-headline`;
  // Changes every second, so it is not a live region: a screen reader can
  // still read it on request.
  const next = el('p', 'cr-break-next');

  const corners = el('div', 'cr-break-corners');
  const parts = { red: buildCorner('red'), blue: buildCorner('blue') };
  corners.append(parts.red.root, parts.blue.root);

  // Red value, label, blue value: the label sits in the middle like a
  // broadcast stat line, and each column is headed by its corner in words.
  const table = el('table', 'cr-break-stats');
  const caption = el('caption', 'cr-visually-hidden');
  const head = el('thead');
  const headRow = el('tr');
  const redHead = el('th', 'cr-break-stats-corner');
  redHead.scope = 'col';
  redHead.append(el('span', 'cr-corner-tag cr-red', CORNER_TAGS.red));
  const labelHead = el('th', 'cr-break-stats-what');
  labelHead.scope = 'col';
  labelHead.append(el('span', 'cr-visually-hidden', 'Stat'));
  const blueHead = el('th', 'cr-break-stats-corner');
  blueHead.scope = 'col';
  blueHead.append(el('span', 'cr-corner-tag cr-blue', CORNER_TAGS.blue));
  headRow.append(redHead, labelHead, blueHead);
  head.append(headRow);
  const body = el('tbody');
  table.append(caption, head, body);

  element.append(mark, headline, next, corners, table);

  const live = el('p', 'cr-visually-hidden');
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('aria-atomic', 'true');
  parent.append(element, live);

  let visible = false;
  let nextRound = null;
  let lastRound = null;
  let saidRound = null;     // the round "End of round n" was last said for
  let shownSeconds = null;  // what the countdown line shows now
  let announceTimer = 0;

  function announce(text) {
    if (announceTimer) clearTimeout(announceTimer);
    live.textContent = '';
    announceTimer = setTimeout(() => {
      announceTimer = 0;
      live.textContent = text;
    }, ANNOUNCE_DELAY_MS);
  }

  function clearAnnouncement() {
    if (announceTimer) clearTimeout(announceTimer);
    announceTimer = 0;
    live.textContent = '';
  }

  function fillStats(stats, index) {
    const rows = [];
    for (const { key, label, time } of STAT_ROWS) {
      const pair = stats?.[key];
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const red = count(pair[index.red]);
      const blue = count(pair[index.blue]);
      const write = time ? clockText : (n) => String(Math.round(n));
      const row = el('tr');
      // The bigger number is brighter; the numbers themselves say who led.
      const redCell = el('td', 'cr-break-stats-value', write(red));
      const blueCell = el('td', 'cr-break-stats-value', write(blue));
      if (red > blue) redCell.classList.add('is-ahead');
      if (blue > red) blueCell.classList.add('is-ahead');
      const name = el('th', 'cr-break-stats-label', time ? `${label} m:ss` : label);
      name.scope = 'row';
      row.append(redCell, name, blueCell);
      rows.push(row);
    }
    body.replaceChildren(...rows);
    table.hidden = rows.length === 0;
  }

  function show({ round, rounds, fighters, stats, corners: cornerList } = {}) {
    const ended = wholeRound(round) ?? 1;
    const total = wholeRound(rounds);
    lastRound = ended;
    nextRound = total === null || ended < total ? ended + 1 : null;
    const index = cornerIndexes(cornerList);
    const list = Array.isArray(fighters) ? fighters : [];

    headline.textContent = `END OF ROUND ${ended}`;
    caption.textContent = `Round ${ended} stats, red corner then blue corner`;
    for (const corner of CORNERS) fillCorner(parts[corner], list[index[corner]], corner);
    fillStats(stats, index);

    // The countdown waits for render(); until then it names the next round.
    shownSeconds = null;
    next.textContent = nextRound === null ? '' : `ROUND ${nextRound} NEXT`;
    next.hidden = nextRound === null;

    if (!visible) {
      visible = true;
      element.hidden = false;
    }
    if (saidRound !== ended) {
      saidRound = ended;
      announce(`End of round ${ended}`);
    }
  }

  function render(state) {
    if (!visible || nextRound === null || !state) return;
    const left = state.breakLeft;
    if (typeof left !== 'number' || !Number.isFinite(left)) return;
    const seconds = Math.max(0, Math.ceil(left));
    if (shownSeconds === seconds) return;
    shownSeconds = seconds;
    next.textContent = `ROUND ${nextRound} IN ${clockText(seconds)}`;
  }

  function hide() {
    if (!visible) return;
    visible = false;
    element.hidden = true;
    shownSeconds = null;
    // The next break is a new round; a rematch's round 1 is said again too.
    saidRound = null;
    clearAnnouncement();
  }

  return {
    element,
    show,
    render,
    hide,
    get isOpen() {
      return visible;
    },
    // The round the panel shows the end of, or null before the first show().
    get round() {
      return lastRound;
    },
  };
}
