// The result panel shown when a fight ends: who won, how and when, a short
// stat line per fighter, and the way back in (rematch, change fighters, main
// menu). It sits along the bottom of the screen rather than in a modal, so the
// cage and the fighter on the canvas stay in view above it.
//
//   const result = createResultPanel(document.getElementById('ui'), {
//     onRematch: () => rematch(),
//     onSetup: () => menu.showSetup(),
//     onMenu: () => menu.showHome(),
//   });
//   result.show({
//     winner: 0, headline: 'YOU WIN', method: 'Knockout', time: '1:23',
//     fighters: [
//       { corner: 'red', name: 'You', model: 'Male 34', health: 64, knockdowns: 0 },
//       { corner: 'blue', name: 'CPU', model: 'Male 45', health: 0, knockdowns: 2 },
//     ],
//   });
//
// Styles live in result.css.

const CORNERS = ['red', 'blue'];
const CORNER_NAMES = { red: 'Red', blue: 'Blue' };

// Methods that read as 'You win by knockout'. Anything else (for example
// 'Fight over') is read as its own sentence instead.
const NO_BY = new Set(['fight over']);

// Each panel on the page gets its own number so the headline id never clashes.
let panelCount = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text) {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

function cornerTag(corner, text) {
  return el('span', `cr-corner-tag cr-${corner}`, text);
}

function text(value, fallback = '') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function clampHealth(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(Math.min(100, Math.max(0, number)));
}

function count(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// '1:23' -> '1 minute 23 seconds', '0:45' -> '45 seconds'. A time in any
// other shape is read out as it is.
function spokenTime(time) {
  const match = /^(\d+):(\d{1,2})$/.exec(time);
  if (!match) return time;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const parts = [];
  if (minutes > 0) parts.push(plural(minutes, 'minute'));
  if (seconds > 0 || minutes === 0) parts.push(plural(seconds, 'second'));
  return parts.join(' ');
}

// 'YOU WIN' -> 'You win': screen readers spell out some all-caps words.
function sentenceCase(value) {
  const lower = value.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// 'You win by knockout in 1 minute 23 seconds', or for a fight with no real
// method, 'No contest. Fight over at 1 minute 23 seconds'.
function announcement(headline, method, time) {
  const said = sentenceCase(headline);
  const when = time ? spokenTime(time) : '';
  if (!method) return when ? `${said} in ${when}` : said;
  if (NO_BY.has(method.toLowerCase())) {
    return when ? `${said}. ${method} at ${when}` : `${said}. ${method}`;
  }
  return when ? `${said} by ${method.toLowerCase()} in ${when}` : `${said} by ${method.toLowerCase()}`;
}

function cornerOf(fighter, index) {
  return CORNERS.includes(fighter?.corner) ? fighter.corner : CORNERS[index];
}

function renderFighter(fighter, index, isWinner) {
  const corner = cornerOf(fighter, index);
  const card = el('section', `cr-result-fighter cr-result-fighter-${corner}`);
  if (isWinner) card.classList.add('is-winner');

  const head = el('div', 'cr-result-fighter-head');
  const name = el('h3', 'cr-result-name', text(fighter?.name, corner === 'red' ? 'Red corner' : 'Blue corner'));
  head.append(cornerTag(corner, CORNER_NAMES[corner]), name);
  const model = text(fighter?.model);
  if (model) head.append(el('span', 'cr-result-model', model));
  if (isWinner) head.append(el('span', 'cr-result-winner', 'Winner'));

  const health = clampHealth(fighter?.health);
  const knockdowns = count(fighter?.knockdowns);

  const stats = el('dl', 'cr-result-stats');

  const healthRow = el('div', 'cr-result-stat cr-result-stat-health');
  const healthValue = el('dd', 'cr-result-value');
  healthValue.append(el('span', 'cr-result-number', `${health}%`));
  // The bar repeats the number, so it is hidden from screen readers.
  const bar = el('span', 'cr-result-bar');
  bar.setAttribute('aria-hidden', 'true');
  const fill = el('span', 'cr-result-bar-fill');
  fill.style.transform = `scaleX(${health / 100})`;
  bar.append(fill);
  healthValue.append(bar);
  healthRow.append(el('dt', 'cr-result-label', 'Health left'), healthValue);

  const knockdownRow = el('div', 'cr-result-stat');
  const knockdownValue = el('dd', 'cr-result-value');
  knockdownValue.append(el('span', 'cr-result-number', String(knockdowns)));
  knockdownRow.append(el('dt', 'cr-result-label', 'Knockdowns'), knockdownValue);

  stats.append(healthRow, knockdownRow);
  card.append(head, stats);
  return card;
}

export function createResultPanel(parent, { onRematch, onSetup, onMenu } = {}) {
  const uid = `cr-result-${++panelCount}`;

  const element = el('section', 'cr-result');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-headline`);

  const inner = el('div', 'cr-result-inner');

  const head = el('div', 'cr-result-head');
  const winnerTag = el('span', 'cr-corner-tag cr-result-corner');
  const headline = el('h2', 'cr-result-headline');
  headline.id = `${uid}-headline`;
  const method = el('p', 'cr-result-method');
  head.append(winnerTag, headline, method);

  const fighters = el('div', 'cr-result-fighters');

  const actions = el('div', 'cr-result-actions');
  const rematchButton = button('cr-btn cr-btn-primary', 'Rematch');
  const setupButton = button('cr-btn', 'Change fighters');
  const menuButton = button('cr-btn', 'Main menu');
  const buttons = [rematchButton, setupButton, menuButton];
  actions.append(...buttons);

  // Said once per show(), straight away: the fight is over and the player
  // should know the outcome before anything else. It lives beside the panel,
  // not inside it: a live region inside a hidden panel only joins the
  // accessibility tree when the panel appears, and some screen readers miss
  // text set right after that.
  const live = el('p', 'cr-visually-hidden');
  live.setAttribute('aria-live', 'assertive');
  live.setAttribute('aria-atomic', 'true');

  inner.append(head, fighters, actions);
  element.append(inner);
  parent.append(element, live);

  let busy = false;
  let announceTimer = 0;

  // The page has a "tap anywhere" handler; a tap on the panel must not reach it.
  element.addEventListener('pointerdown', (event) => event.stopPropagation());

  // aria-disabled rather than disabled while busy, so the focused Rematch
  // button keeps focus instead of dropping it on the page; clicks are ignored
  // here instead.
  function wire(node, callback) {
    node.addEventListener('click', () => {
      if (busy || element.hidden) return;
      if (callback) callback();
    });
  }
  wire(rematchButton, onRematch);
  wire(setupButton, onSetup);
  wire(menuButton, onMenu);

  function setBusy(isBusy) {
    busy = Boolean(isBusy);
    for (const node of buttons) {
      if (busy) node.setAttribute('aria-disabled', 'true');
      else node.removeAttribute('aria-disabled');
    }
    if (busy) rematchButton.setAttribute('aria-busy', 'true');
    else rematchButton.removeAttribute('aria-busy');
  }

  function render(result) {
    const winner = result?.winner === 0 || result?.winner === 1 ? result.winner : null;
    const list = Array.isArray(result?.fighters) ? result.fighters.slice(0, 2) : [];
    const winnerCorner = winner === null ? null : cornerOf(list[winner], winner);

    const headlineText = text(result?.headline, winner === null ? 'NO CONTEST' : 'FIGHT OVER');
    const methodText = text(result?.method);
    const timeText = text(result?.time);

    element.classList.remove('cr-result-red', 'cr-result-blue', 'cr-result-none');
    element.classList.add(winnerCorner ? `cr-result-${winnerCorner}` : 'cr-result-none');

    // The winner's corner is spelled out beside the headline, so the colour
    // is never the only way to tell who won.
    if (winnerCorner) {
      winnerTag.className = `cr-corner-tag cr-${winnerCorner} cr-result-corner`;
      winnerTag.textContent = `${CORNER_NAMES[winnerCorner]} corner wins`;
      winnerTag.hidden = false;
    } else {
      winnerTag.className = 'cr-corner-tag cr-result-corner';
      winnerTag.textContent = '';
      winnerTag.hidden = true;
    }
    headline.textContent = headlineText;
    method.textContent = [methodText, timeText].filter(Boolean).join(' · ');
    method.hidden = method.textContent === '';

    fighters.replaceChildren(...list.map((fighter, index) => renderFighter(fighter, index, index === winner)));
    fighters.hidden = list.length === 0;

    return announcement(headlineText, methodText, timeText);
  }

  function announce(message) {
    clearTimeout(announceTimer);
    // Emptying the region first and filling it a moment later makes screen
    // readers speak it even when the text is the same as last time.
    live.textContent = '';
    announceTimer = setTimeout(() => {
      live.textContent = message;
    }, 60);
  }

  return {
    element,

    show(result) {
      const message = render(result);
      setBusy(false);
      element.hidden = false;
      // A panel scrolled down last time would open on the buttons, not the result.
      element.scrollTop = 0;
      announce(message);
      try {
        rematchButton.focus({ preventScroll: true });
      } catch {
        rematchButton.focus();
      }
    },

    hide() {
      if (element.hidden) return;
      clearTimeout(announceTimer);
      live.textContent = '';
      // Focus on a hidden button would leave keyboard players nowhere.
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
      setBusy(false);
    },

    get isOpen() {
      return !element.hidden;
    },

    setBusy,
  };
}
