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
// After an online match (see issue #11) the same panel takes a few more
// fields, all optional, and a fourth callback, onLobby:
//
//   result.show({
//     winner: 1, headline: 'YOU WIN', method: 'forfeit', time: '0:41',
//     note: 'Your opponent left. You win by forfeit.',
//     fighters: [
//       { corner: 'red', name: 'Rook', model: 'Male 45', health: 80, knockdowns: 0 },
//       { corner: 'blue', name: 'Kai', model: 'Male 34', health: 64, knockdowns: 0 },
//     ],
//     online: { rematch: 'none', canRematch: false, reason: 'Your opponent left.', opponent: 'Rook' },
//   });
//   result.setOnline({ rematch: 'them', canRematch: true, opponent: 'Rook' });   // no new announcement
//
// - `winner` is an index into `fighters`; each fighter's `corner` says where
//   it stood, and the cards are always laid out red then blue, so a guest
//   (blue) reads the same way round as in the lobby.
// - `method` may be a word ('Knockout') or a method id from the service
//   ('ko', 'tko', 'forfeit', 'no-contest', ...), which is put into words.
// - `note` is one plain line under the method, e.g. "Host's result. No
//   netcode yet."
// - `online` switches the buttons to Rematch, Back to lobby and Main menu:
//     rematch      'none'        nobody asked yet: "Rematch"
//                  'you'         you asked: "Waiting for {opponent}...", busy
//                  'them'        they asked: "Accept rematch", highlighted
//                  'starting'    both agreed: "Starting rematch...", busy
//                  'unavailable' the button stays but does nothing; `reason`
//                                says why (e.g. 'Your opponent left.')
//     canRematch       false acts like 'unavailable'
//     waitingForResult the official result has not arrived: the headline
//                      says so and the stats wait; call show() again with it
//     isHost           this player's result is the room's, so the wait reads
//                      "Saving your result..." instead of waiting for the host
//     opponent         the opponent's display name, for the button words
//     reason           why a rematch is not possible, shown beside the buttons
//     casual           a Quick Match room (it has no lobby): the buttons are Rematch, Find another opponent
//                      (onFindAnother) and Back to Gym (onMenu), with no Back to lobby
//   Without `online` the panel is the offline one, word for word.
// - The panel never acts on Enter itself: the page's key router owns it.
//
// Fights with rounds add three optional fields:
//
//   result.show({
//     winner: 0, headline: 'YOU WIN', time: '1:00',
//     result: { method: 'decision', round: 3, decision: { winner: 0, kind: 'split', cards } },
//     record: '4-1-0',
//     fighters: [...],
//   });
//
// - `result` is getState().result from the fight contract, or the same shape
//   built from the room's result. Its method is put into words by
//   methodText() ('Decision (split)', 'KO (count out)') and wins over
//   `method`; a decision or a draw also shows the judges' scorecards, with
//   the fighters' names over the RED and BLUE columns. decision.winner and
//   the cards are by corner: 0 or the first number is red.
//   result.round adds 'Round 3' to the method line.
// - `record` is this player's record after the fight, as wins-losses-draws.
//
// Styles live in result.css, plus scorecards.css for the cards.

import { methodText as contractMethodText, renderScorecards } from './scorecards.js';

const CORNERS = ['red', 'blue'];
// Methods a fight module reports in getState().result; any other method
// (forfeit, no-contest) comes from the room and uses METHODS below.
const CONTRACT_METHODS = new Set(['ko', 'tko', 'countout', 'submission', 'decision', 'draw']);
const JUDGED = new Set(['decision', 'draw']);
const CORNER_NAMES = { red: 'Red', blue: 'Blue' };

// Method ids from the fight module or the game service, in words. A method
// given in words already ('Knockout', 'Fight over') is shown as it is.
const METHODS = {
  ko: 'Knockout',
  countout: 'Count-out',
  tko: 'TKO',
  submission: 'Submission',
  decision: 'Decision',
  forfeit: 'Forfeit',
  'no-contest': 'No contest',
};

// Methods that read as 'You win by knockout'. Anything else (for example
// 'Fight over') is read as its own sentence instead.
const NO_BY = new Set(['fight over', 'no contest']);

const REMATCH_STATES = ['none', 'you', 'them', 'starting', 'unavailable'];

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

function methodWords(value) {
  const given = text(value);
  return METHODS[given.toLowerCase()] ?? given;
}

// Only the fields the panel knows, with safe values, or null for offline.
function cleanOnline(online) {
  if (!online || typeof online !== 'object') return null;
  return {
    rematch: REMATCH_STATES.includes(online.rematch) ? online.rematch : 'none',
    canRematch: online.canRematch !== false,
    waitingForResult: Boolean(online.waitingForResult),
    isHost: Boolean(online.isHost),
    casual: Boolean(online.casual),
    opponent: text(online.opponent, 'your opponent'),
    reason: text(online.reason),
  };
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
function capitalise(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function sentenceCase(value) {
  const lower = value.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// 'You win by knockout in 1 minute 23 seconds', or for a fight with no real
// method, 'No contest. Fight over at 1 minute 23 seconds'. A method that only
// repeats the headline ('NO CONTEST', 'No contest') is said once.
function announcement(headline, method, time) {
  const said = sentenceCase(headline);
  const when = time ? spokenTime(time) : '';
  if (method && method.toLowerCase() === headline.toLowerCase()) method = '';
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
  healthRow.append(el('dt', 'cr-result-label', 'Health'), healthValue);

  const knockdownRow = el('div', 'cr-result-stat');
  const knockdownValue = el('dd', 'cr-result-value');
  knockdownValue.append(el('span', 'cr-result-number', String(knockdowns)));
  knockdownRow.append(el('dt', 'cr-result-label', 'Knockdowns'), knockdownValue);

  stats.append(healthRow, knockdownRow);
  card.append(head, stats);
  return card;
}

export function createResultPanel(parent, {
  onRematch, onSetup, onMenu, onLobby, onFindAnother,
} = {}) {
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
  const note = el('p', 'cr-result-note');
  note.hidden = true;
  const record = el('p', 'cr-result-record');
  record.hidden = true;
  head.append(winnerTag, headline, method, record, note);

  // The judges' cards, for a fight that went the distance. The method line
  // already says what kind of decision it was.
  const scorecards = el('div', 'cr-result-cards');
  scorecards.hidden = true;

  const fighters = el('div', 'cr-result-fighters');

  const actions = el('div', 'cr-result-actions');
  const rematchButton = button('cr-btn cr-btn-primary', 'Rematch');
  const findButton = button('cr-btn', 'Find another opponent');
  findButton.hidden = true;
  const setupButton = button('cr-btn', 'Change fighters');
  const lobbyButton = button('cr-btn', 'Back to lobby');
  lobbyButton.hidden = true;
  const menuButton = button('cr-btn', 'Main menu');
  const buttons = [rematchButton, findButton, setupButton, lobbyButton, menuButton];
  // Online only: where the rematch stands, in words, beside the buttons. A
  // status region, so 'Rook wants a rematch' is heard without moving focus.
  const status = el('p', 'cr-result-status');
  status.id = `${uid}-status`;
  status.setAttribute('role', 'status');
  status.hidden = true;
  actions.append(status, ...buttons);

  // Said once per show(), straight away: the fight is over and the player
  // should know the outcome before anything else. It lives beside the panel,
  // not inside it: a live region inside a hidden panel only joins the
  // accessibility tree when the panel appears, and some screen readers miss
  // text set right after that.
  const live = el('p', 'cr-visually-hidden');
  live.setAttribute('aria-live', 'assertive');
  live.setAttribute('aria-atomic', 'true');

  inner.append(head, fighters, scorecards, actions);
  element.append(inner);
  parent.append(element, live);

  let busy = false;
  let announceTimer = 0;
  let online = null;   // cleanOnline(result.online); null offline
  let headWaiting = false;   // the headline says the host's result is not in yet
  let headHost = false;      // ...and this player is the host, whose result it is

  // The page has a "tap anywhere" handler; a tap on the panel must not reach it.
  element.addEventListener('pointerdown', (event) => event.stopPropagation());

  // aria-disabled rather than disabled while busy, so the focused Rematch
  // button keeps focus instead of dropping it on the page; clicks are ignored
  // here instead.
  function wire(node, callback) {
    node.addEventListener('click', () => {
      if (busy || element.hidden) return;
      if (node === rematchButton && !rematchOpen()) return;
      if (callback) callback();
    });
  }
  wire(rematchButton, onRematch);
  wire(findButton, onFindAnother);
  wire(setupButton, onSetup);
  wire(lobbyButton, onLobby);
  wire(menuButton, onMenu);

  // Offline the Rematch button always works. Online it works while nobody
  // has asked yet or the opponent has, and the result is in.
  function rematchOpen() {
    if (!online) return true;
    if (online.waitingForResult || !online.canRematch) return false;
    return online.rematch === 'none' || online.rematch === 'them';
  }

  // The Rematch button's words and the status line, from the online state.
  function rematchWords() {
    if (!online) return { label: 'Rematch', line: '', waiting: false };
    const { rematch, opponent } = online;
    if (online.waitingForResult) {
      // A reason (the result could not be saved) wins over the wait.
      const line = online.reason || (online.isHost ? 'Rematch opens once your result is saved.' : "Rematch opens when the host's result is in.");
      return { label: 'Rematch', line, waiting: false };
    }
    if (rematch === 'starting') return { label: 'Starting rematch...', line: 'Rematch agreed. Starting...', waiting: true };
    if (rematch === 'unavailable' || !online.canRematch) {
      return { label: 'Rematch', line: online.reason || 'A rematch is not possible now.', waiting: false };
    }
    if (rematch === 'you') return { label: `Waiting for ${opponent}...`, line: `Rematch asked. Waiting for ${opponent} to accept.`, waiting: true };
    if (rematch === 'them') return { label: 'Accept rematch', line: `${capitalise(opponent)} wants a rematch.`, waiting: false };
    return { label: 'Rematch', line: '', waiting: false };
  }

  // Writes every button's state. aria-disabled rather than disabled, as in
  // setBusy, so focus stays where it is; aria-busy marks a rematch that is
  // waiting on the other player or on the panel's own request.
  function paintButtons() {
    const words = rematchWords();
    if (rematchButton.textContent !== words.label) rematchButton.textContent = words.label;
    rematchButton.classList.toggle('cr-result-offer', Boolean(online) && online.rematch === 'them' && rematchOpen());

    for (const node of buttons) {
      const off = busy || (node === rematchButton && !rematchOpen());
      if (off) node.setAttribute('aria-disabled', 'true');
      else node.removeAttribute('aria-disabled');
    }
    if (busy || words.waiting) rematchButton.setAttribute('aria-busy', 'true');
    else rematchButton.removeAttribute('aria-busy');

    if (status.textContent !== words.line) status.textContent = words.line;
    status.hidden = words.line === '';
    if (words.line) rematchButton.setAttribute('aria-describedby', status.id);
    else rematchButton.removeAttribute('aria-describedby');

    // Online, Back to lobby takes the place of Change fighters: the fighters are picked again in the room, not in the offline
    // setup. A Quick Match room has no lobby: Find another opponent takes its place, and the last button reads Back to Gym.
    const isOnline = Boolean(online);
    const casual = isOnline && online.casual;
    const wantLobby = isOnline && !casual;
    const hiding = [[setupButton, isOnline], [lobbyButton, !wantLobby], [findButton, !casual]];
    for (const [node, hide] of hiding) {
      if (node.hidden === hide) continue;
      if (hide && document.activeElement === node) focusRematch();
      node.hidden = hide;
    }
    const menuWords = casual ? 'Back to Gym' : 'Main menu';
    if (menuButton.textContent !== menuWords) menuButton.textContent = menuWords;
  }

  function setBusy(isBusy) {
    busy = Boolean(isBusy);
    paintButtons();
  }

  // `reveal` scrolls the panel just enough to show the button, for a short
  // window where the buttons sit below the panel's fold: a keyboard player
  // must see what Enter will press.
  function focusRematch({ reveal = false } = {}) {
    try {
      rematchButton.focus({ preventScroll: true });
    } catch {
      rematchButton.focus();
    }
    if (reveal && typeof rematchButton.scrollIntoView === 'function') rematchButton.scrollIntoView({ block: 'nearest' });
  }

  function render(result) {
    online = cleanOnline(result?.online);
    const waiting = Boolean(online?.waitingForResult);
    const winner = !waiting && (result?.winner === 0 || result?.winner === 1) ? result.winner : null;
    const list = Array.isArray(result?.fighters) ? result.fighters.slice(0, 2) : [];
    const winnerCorner = winner === null ? null : cornerOf(list[winner], winner);

    // Until the host's result arrives this device only knows its own copy of
    // the fight, which may not be the one that counts, so nothing from it is
    // shown as the outcome.
    const headlineText = waiting ? 'FIGHT OVER' : text(result?.headline, winner === null ? 'NO CONTEST' : 'FIGHT OVER');
    // The host's own result is the one that counts, so the host is not told
    // to wait for "the host".
    const waitingText = online?.isHost ? 'Saving your result...' : "Waiting for the host's result...";
    const told = result?.result && typeof result.result === 'object' ? result.result : null;
    const fromContract = told && CONTRACT_METHODS.has(told.method);
    let methodText = waiting ? waitingText : fromContract ? contractMethodText(told) : methodWords(result?.method);
    if (methodText.toLowerCase() === headlineText.toLowerCase()) methodText = '';
    const timeText = waiting ? '' : text(result?.time);
    const round = !waiting && fromContract && Number.isInteger(told?.round) && told.round >= 1 ? `Round ${told.round}` : '';
    // A note may still explain the wait (a page that reloaded mid-match).
    const noteText = text(result?.note);
    headWaiting = waiting;
    headHost = Boolean(online?.isHost);
    if (waiting) element.setAttribute('aria-busy', 'true');
    else element.removeAttribute('aria-busy');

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
    method.textContent = [methodText, round, timeText].filter(Boolean).join(' · ');
    method.hidden = method.textContent === '';
    note.textContent = noteText;
    note.hidden = noteText === '';
    const recordText = waiting ? '' : text(result?.record);
    record.textContent = recordText ? `Record ${recordText}` : '';
    record.hidden = recordText === '';

    // Red is always the left card, whichever fighter is this player, so the
    // corners read the same way round as in the lobby and the HUD.
    const cards = list.map((fighter, index) => ({ index, corner: cornerOf(fighter, index), fighter }));
    if (cards.length === 2 && cards[0].corner === 'blue' && cards[1].corner === 'red') cards.reverse();
    fighters.replaceChildren(...cards.map(({ fighter, index }) => renderFighter(fighter, index, index === winner)));
    fighters.hidden = list.length === 0 || waiting;

    // The scorecards, with each corner's name over its column.
    const judged = !waiting && fromContract && JUDGED.has(told.method) && told.decision;
    if (judged) {
      const names = {};
      list.forEach((fighter, index) => { names[cornerOf(fighter, index)] = text(fighter?.name); });
      renderScorecards(scorecards, { decision: told.decision, corners: names });
    }
    scorecards.hidden = !judged;
    element.classList.toggle('cr-result-judged', Boolean(judged));

    const said = announcement(headlineText, waiting ? '' : methodText, timeText);
    if (waiting) return [`${said}. ${waitingText.replace(/\.+$/, '')}`, noteText].filter(Boolean).join('. ');
    return noteText ? `${said}. ${noteText}` : said;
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
      focusRematch({ reveal: true });
    },

    // Online only: new rematch state without saying the result again. The
    // status line beside the buttons speaks the change. Passing null turns
    // the panel back into the offline one.
    setOnline(next) {
      online = cleanOnline(next);
      // The headline and stats belong to show(): while they wait for the
      // host, only show() with the official result ends the wait, so the
      // buttons never offer a rematch of a result nobody has seen.
      if (online) {
        online.waitingForResult = headWaiting;
        online.isHost = headHost;
      }
      paintButtons();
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
