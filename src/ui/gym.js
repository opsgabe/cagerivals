// The Gym: the landing page. The player's fighter stands in a 3D gym (drawn on the page's canvas by
// src/shell/gym-stage.js); this module is the DOM laid over it: a top bar (src/ui/gym-topbar.js), a left rail with the
// mode selector and the big FIGHT button, and the fighter's name with a Taunt button under him. Like the other screens
// it builds its own DOM inside the parent it is given and knows nothing about the 3D scene or the game service: the page
// reads the service and hands the results to the set...() methods below.
//
//   const gym = createGym(document.getElementById('ui'));
//   gym.setIdentity({ displayName: 'Kai' });
//   gym.setRecord('4-1-0');                 // wins-losses-draws beside the name; '' hides it
//   gym.setStatus({ kind: 'local', text: 'Local test mode: online rooms work between tabs on this device' });
//   gym.setWallet({ status: 'ready', balance: 1250 });   // Cage Cash in the top bar; a click opens the Shop tab
//   gym.setTabs([{ id: 'gym', label: 'Gym' }]);   // the tabs that exist; the strip is drawn from two on
//   gym.onFight((mode, button) => ...);     // mode is 'practice', 'private' or (when the service has it) 'quick'
//   gym.setQuick({ status: 'searching', elapsed: '0:05', title, line, hint, honesty });  // Quick Match under way: the row of the card
//                                           // reads "Searching 0:05" with Cancel (onQuickCancel), a panel above the card says more; null ends it
//   gym.setSpotlight({ kind: 'item', kicker, title, line, swatch, target: 'shop' });  // the card at the top left; null takes it away
//   gym.onSpotlight((target, button) => ...);  // the card was pressed: target is the tab it leads to
//   gym.mount(panel.element, { active, insets });  // a tab's panel: shown while the tab is open (Customize, Social and the friends panel)
//   gym.mountParty(party.element);          // the party under the fighter (Gym and Social tabs)
//   gym.setCaption('Previewing: Gold shorts');    // what stands under the fighter instead of his name; '' puts the name back
//   gym.setNotice('...');                   // one status line for a few seconds (a body kept from an older build)
//   gym.show();                             // focus goes to FIGHT
//
// Lobby v2 laid this screen out again (D90 to D100): a mode card at the bottom left with FIGHT as the big block in it, the
// Spotlight card at the top left, the bar over the picture, the fighter's name on a small plate under him. Where the party
// stands is drawn by the stage, not here: the tags of the pedestals are positioned from what the stage projects
// (src/ui/gym-party.js, src/ui/gym-social.css).
//
// Everything that can change after the first paint sits in a box that is already its full size, so nothing moves when
// data arrives (spec 7.2). The root has pointer-events: none and only the bars and controls take them, so a click on
// the fighter reaches the canvas under it. Styles are in gym.css.

import { button, channel, el, setAttr, setHidden, setText } from './kit.js';
import { attachRoving } from './focus-nav.js';
import { createGymTopbar } from './gym-topbar.js';
import { QUICK_MATCH_FALLBACK_SECONDS } from '../services/config.js';

// The modes the card offers, in order. Quick Match is there only when the service has it (gymFeatures.quickMatch): absent beats
// a row that does nothing (D96). `desc` is the one line under each name on a screen with the room for it.
const MODES = [
  { id: 'quick', label: 'Quick Match', short: 'Quick', desc: 'Find an opponent now' },
  { id: 'practice', label: 'Practice vs CPU', short: 'Practice', desc: 'Spar against the CPU' },
  { id: 'private', label: 'Private Room', short: 'Private', desc: 'Fight a friend with a code' },
];
// What FIGHT will do, said for a screen reader and for the compact card that has no room for the lines under each mode.
const FIGHT_LINES = {
  quick: 'Quick Match: find an opponent',
  practice: 'Practice: you vs CPU',
  private: 'Private Room: make or join a room',
};
/**
 * What the service offers, as the screens read it (spec 8.6): a part counts only when its flag and its namespace are both
 * there, so a screen never checks one without the other. `social` is 'none', 'local' or 'online'.
 * @param {{ capabilities?: object, social?: object, party?: object, wallet?: object, inventory?: object }} service
 */
export function gymFeatures(service) {
  const caps = service?.capabilities ?? {};
  const level = caps.social === 'local' || caps.social === 'online' ? caps.social : 'none';
  return {
    social: level !== 'none' && service?.social ? level : 'none',
    party: caps.party === true && Boolean(service?.party) && level !== 'none' && Boolean(service?.social),
    wallet: caps.wallet === true && Boolean(service?.wallet),
    inventory: caps.inventory !== false && Boolean(service?.inventory),
    quickMatch: caps.quickMatch === true,
  };
}

const FIGHT_LABEL = 'FIGHT';
const BUSY_LABEL = 'Loading...'; // always this short, so FIGHT keeps its size while a fight loads
// The quiet line on the card's reserved row when a mode has nothing else to put there (D116): what FIGHT will do, true and short; `said` is the sentence a screen reader hears, once. Practice has
// Match options there and a room has its chip, so only the two modes that start something with another person say it.
const IDLE_ROW = {
  quick: {
    long: 'If nobody answers',
    desc: `CPU steps in after ${QUICK_MATCH_FALLBACK_SECONDS} s`,
    short: `CPU steps in after ${QUICK_MATCH_FALLBACK_SECONDS} s`,
    said: `If nobody answers, the CPU steps in after ${QUICK_MATCH_FALLBACK_SECONDS} seconds.`,
  },
  private: {
    long: 'A room of your own',
    desc: 'Make one or join with a code',
    short: 'Make or join a room',
    said: 'A room of your own: make one or join with a code.',
  },
};
// While a Quick Match search or pairing is under way FIGHT says so. The block keeps its size, the words do not always fit it: at Larger text on a
// phone held sideways SEARCHING is wider than the block, so gym.css sets that label a size smaller there (D115).
const QUICK_LABELS = { searching: 'Searching', found: 'Starting', sparring: 'Loading...' };
// The words on the card's reserved row while Quick Match is under way; the elapsed time follows 'Searching'.
const QUICK_ROW = { searching: 'Searching', found: 'Match found', sparring: 'Sparring partner (CPU)' };
// What the fighter's note line says while he is not ready.
const NOTES = {
  loading: 'Getting your fighter ready.',
  slow: 'Your fighter is still loading.',
  failed: 'Your fighter could not be shown. You can still fight.',
  lost: 'Graphics paused. Waiting to restore.',
};

let gymCount = 0;

// A room code shown big for the eye, and read one character at a time to a screen reader, which would otherwise try
// to say 'ABC234' as a word.
function roomCode(code) {
  const wrap = el('span', 'cr-gym-code');
  const shown = el('span', '', code);
  shown.setAttribute('aria-hidden', 'true');
  wrap.append(shown, el('span', 'cr-visually-hidden', code.split('').join(' ')));
  return wrap;
}

function roomStage(room) {
  if (room.status === 'lobby') return 'lobby';
  if (room.match?.status === 'active') return 'fight on';
  if (room.match?.status === 'completed') return 'fight over';
  return 'match';
}

// Pixels between a party of two on a narrow screen and the rail on one side, the friends card on the other.
const PAIR_GAP = 8;
// How far the hero's platform is kept from what lies under it: 12 px from the name and party stack (it was 24 until the headroom below
// took its share of the room, and the hero may not shrink under 72 percent of the view, D101), 8 px from the window's own edge (a
// phone held sideways has the stack in a column beside him, nothing under him), 24 px over a sheet. These are heights only: how far the platform keeps from
// a panel at its sides is FOOTING in src/arena/gym/gym-camera.js (24 and 12 px), which they no longer repeat.
const FOOT_AIR = { panel: 12, edge: 8, sheet: 24 };
// How much sky is kept between the top bar and the top of his hair, as a share of the window's height: 3.2 percent (35 px at 1080, 25 at
// 768, 12 at 390; the reference lobby has air over the hero, and 3 percent is the least that reads as standing in a scene, D101). A
// phone held upright, where the hero is limited by the room between the bar and the sheet and is 48 percent of the view, gives up less
// of him for it: 2.2 percent (19 px at 844).
const HEAD_AIR = { share: 0.032, sheet: 0.022 };

/**
 * @param {HTMLElement} parent
 * @param {{ quickMatch?: boolean }} [options]  quickMatch: the service can find an opponent (gymFeatures(service).quickMatch), so the card offers it
 */
export function createGym(parent, { quickMatch = false } = {}) {
  const uid = `cr-gym-${++gymCount}`;
  const channels = {
    fight: channel(),
    matchOptions: channel(),
    returnToRoom: channel(),
    retry: channel(),
    taunt: channel(),
    fighterRetry: channel(),
    visibility: channel(),
    tabChange: channel(),
    busy: channel(),
    spotlight: channel(),
    record: channel(),
    quickCancel: channel(),
  };
  const offered = MODES.filter((m) => m.id !== 'quick' || quickMatch === true);
  // Controls that are locked while a fight loads.
  const actions = [];

  const element = el('div', 'cr-gym');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-title`);
  element.dataset.tab = 'gym'; // the selected tab, for styles that change with it (the caption under the fighter)

  // ---- Top bar ----

  const topbar = createGymTopbar({ uid, locked: () => busy || element.hidden });
  const bar = topbar.element;

  // ---- Under the fighter: his name, Taunt and a line about him ----

  const caption = el('div', 'cr-gym-caption');
  const note = el('p', 'cr-gym-note');
  note.setAttribute('role', 'status');
  const noteRetry = button('cr-gym-note-retry', 'Retry');
  noteRetry.hidden = true;
  const captionRow = el('div', 'cr-gym-caption-row');
  const captionName = el('span', 'cr-gym-caption-name');
  const tauntButton = button('cr-gym-taunt', 'Taunt');
  const tauntWhy = el('span', 'cr-visually-hidden', NOTES.slow);
  tauntWhy.id = `${uid}-taunt-why`;
  captionRow.append(captionName, tauntButton, tauntWhy);
  const noteRow = el('div', 'cr-gym-note-row');
  noteRow.append(note, noteRetry);
  caption.append(noteRow, captionRow);

  // ---- Left rail: mode selector, a reserved row, what FIGHT does, FIGHT ----

  // The rail and the error box above it share one column that runs from under the top bar to the bottom edge, so a long
  // message can never grow past the bar: the box shrinks and scrolls inside the space that is left (CSS).
  const left = el('div', 'cr-gym-left');
  const rail = el('div', 'cr-gym-rail');

  // A failed offline fight: its message sits right above the stack so FIGHT itself never moves.
  const errorBox = el('div', 'cr-gym-error');
  errorBox.hidden = true;
  const errorText = el('p', 'cr-gym-error-text');
  errorText.setAttribute('role', 'alert');
  const retryButton = button('cr-gym-retry', 'Try again');
  retryButton.hidden = true;
  errorBox.append(errorText, retryButton);

  const modes = el('div', 'cr-gym-modes');
  modes.setAttribute('role', 'radiogroup');
  modes.setAttribute('aria-label', 'Mode');
  const modeButtons = offered.map((mode) => {
    const node = button('cr-gym-mode', '');
    node.setAttribute('role', 'radio');
    node.dataset.mode = mode.id;
    // The name of the mode and its line are the button's name, so a screen reader hears what a sighted player reads.
    node.setAttribute('aria-label', `${mode.label}. ${mode.desc}`);
    const marker = el('span', 'cr-gym-mode-marker');
    marker.setAttribute('aria-hidden', 'true');
    // Each row is its name and one line under it; a compact card (a phone) draws the short name only (gym.css).
    const words = el('span', 'cr-gym-mode-words');
    const long = el('span', 'cr-gym-mode-long', mode.label);
    const short = el('span', 'cr-gym-mode-short', mode.short);
    const desc = el('span', 'cr-gym-mode-desc', mode.desc);
    for (const part of [long, short, desc]) part.setAttribute('aria-hidden', 'true');
    words.append(long, short, desc);
    node.append(marker, words);
    modes.append(node);
    return { mode, node };
  });

  // One row that is always there: the room chip while in a room, else Match options in Practice, else what Quick Match will do (a Private
  // Room with no room made is the one mode that leaves it empty).
  const reserved = el('div', 'cr-gym-reserved');
  const roomChip = button('cr-gym-room', '');
  roomChip.hidden = true;
  const matchButton = button('cr-btn-quiet cr-gym-options', 'Match options');
  // While Quick Match is under way the same row says so, with the one control that is never locked: Cancel.
  const searchRow = el('div', 'cr-gym-search');
  searchRow.hidden = true;
  const searchWords = el('span', 'cr-gym-search-words');
  const searchLabel = el('span', 'cr-gym-search-label');
  const searchTime = el('span', 'cr-gym-search-time');
  searchTime.setAttribute('aria-hidden', 'true'); // a clock that ticks every second is not read out
  searchWords.append(searchLabel, searchTime);
  const cancelButton = button('cr-btn cr-gym-cancel', 'Cancel');
  cancelButton.setAttribute('aria-label', 'Cancel search');
  searchRow.append(searchWords, cancelButton);
  // In Quick Match, idle, the row says in a quiet line what the search will do, so the card has no blank band above FIGHT (D116). The words
  // are the one fact that is always true of it: nobody answering means the CPU. Three lengths, like a mode's name: the full words, the
  // words for a compact card, and what a screen reader hears (the drawn ones are not read, so the sentence is said once).
  const idleRow = el('div', 'cr-gym-idle');
  const idleDot = el('span', 'cr-gym-idle-dot');
  idleDot.setAttribute('aria-hidden', 'true');
  const idleWords = el('span', 'cr-gym-idle-words');
  const idleLong = el('span', 'cr-gym-idle-long');
  const idleDesc = el('span', 'cr-gym-idle-desc');
  const idleShort = el('span', 'cr-gym-idle-short');
  const idleSaid = el('span', 'cr-visually-hidden');
  for (const part of [idleLong, idleDesc, idleShort]) part.setAttribute('aria-hidden', 'true');
  idleWords.append(idleLong, idleDesc, idleShort, idleSaid);
  idleRow.append(idleDot, idleWords);
  idleRow.hidden = true;
  reserved.append(roomChip, matchButton, searchRow, idleRow);

  const fightLine = el('p', 'cr-gym-fightline');
  fightLine.id = `${uid}-fightline`;
  const fightButton = button('cr-btn-primary cr-gym-fight', FIGHT_LABEL);
  fightButton.setAttribute('aria-describedby', fightLine.id);
  rail.append(modes, reserved, fightLine, fightButton);

  // What a Quick Match says above the card: where it stands, one line on what happens next, and the honesty line (spec 8.9). It
  // stands in the free middle of the column like the failed-fight message, so nothing that is already there moves for it.
  // Each line is a slot with two layers on one grid cell: the words now, and an invisible copy of the longest words the slot has held in
  // this search, so the panel is as tall in Searching, Match found and the CPU fallback as in the tallest, and does not move.
  const quick = el('div', 'cr-gym-quick');
  quick.hidden = true;
  const quickSlots = ['title', 'line', 'hint', 'honesty'].map((key) => {
    const node = el('p', `cr-gym-quick-${key}`);
    const ghost = el('span', 'cr-gym-quick-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    const words = el('span', 'cr-gym-quick-words');
    node.append(ghost, words);
    if (key === 'title') node.setAttribute('role', 'status');
    return { key, node, ghost, words };
  });
  quick.append(...quickSlots.map((slot) => slot.node));
  left.append(errorBox, quick, rail);

  // ---- Spotlight: one static card at the top left, a real thing from the catalog or the player's record ----
  // It is a button when it leads somewhere (the Shop, Career) and plain text when it does not, and it is not drawn at all while
  // there is nothing true to show. It never counts down, rotates or sells (D94).
  const spot = el('div', 'cr-gym-spot');
  spot.hidden = true;
  let spotCard = null;
  let spotLink = null;

  function spotBody(card) {
    const swatch = el('span', 'cr-gym-spot-swatch');
    swatch.setAttribute('aria-hidden', 'true');
    // A colour from the catalog, checked as a plain #rrggbb before it is put in a style.
    if (typeof card.swatch === 'string' && /^#[0-9a-f]{6}$/i.test(card.swatch)) {
      if (typeof swatch.style.setProperty === 'function') swatch.style.setProperty('--cr-swatch', card.swatch);
      else swatch.style['--cr-swatch'] = card.swatch;
    }
    const words = el('span', 'cr-gym-spot-words');
    words.append(el('span', 'cr-gym-spot-kicker', card.kicker), el('span', 'cr-gym-spot-title', card.title), el('span', 'cr-gym-spot-line', card.line));
    return [swatch, words];
  }

  // The fighter's veil and the 3D view are drawn under all this by the stage.
  left.prepend(spot); // Spotlight stands at the top of the left column, the card at the bottom
  element.append(bar, caption, left);
  parent.append(element);

  actions.push(fightButton, retryButton, matchButton, roomChip, ...modeButtons.map((m) => m.node));

  let busy = false;
  let quickStatus = 'idle'; // idle | searching | found | sparring: Quick Match under way locks the card but for Cancel
  let mode = offered[0].id === 'quick' ? 'quick' : 'practice'; // Quick Match leads when the service has it, else Practice (D96)
  let room = null;
  let displayName = '';
  let record = '';
  let fighterState = 'loading';
  let captionText = '';
  let noticeText = '';
  let noticeTimer = 0;
  const panels = []; // { insets() } of each panel mounted over the scene
  const dismissers = []; // Escape's small steps, tried in order: each returns true when it closed something
  const drawerDismissers = [];
  let errorMessage = '';
  // The button that took the player to another panel (Match options, the room chip, FIGHT in Private Room), so focus
  // goes back to it when the gym is shown again.
  let opener = null;

  const guarded = (handler) => (event) => {
    if (busy || element.hidden) return;
    handler(event);
  };

  // ---- Mode selector ----

  function renderModes() {
    for (const { mode: m, node } of modeButtons) {
      const on = m.id === mode;
      node.setAttribute('aria-checked', String(on));
      node.classList.toggle('is-on', on);
    }
    modesNav.refresh();
    const inRoom = Boolean(room);
    setText(fightLine, mode === 'private' && inRoom ? `In room ${room.code}` : FIGHT_LINES[mode]);
    // The reserved row: Quick Match under way beats the room chip, which beats Match options, which only Practice has.
    const searching = quickStatus !== 'idle';
    setHidden(roomChip, !inRoom || searching);
    setHidden(matchButton, inRoom || mode !== 'practice' || searching);
    setHidden(searchRow, !searching);
    const idle = IDLE_ROW[mode];
    setHidden(idleRow, inRoom || !idle || searching);
    if (idle && !inRoom) {
      setText(idleLong, idle.long);
      setText(idleDesc, idle.desc);
      setText(idleShort, idle.short);
      setText(idleSaid, idle.said);
    }
  }

  function chooseMode(id) {
    if (busy || quickStatus !== 'idle' || !offered.some((m) => m.id === id) || mode === id) return;
    mode = id;
    renderModes();
  }
  for (const { mode: m, node } of modeButtons) node.addEventListener('click', () => { chooseMode(m.id); });
  // One Tab stop (the chosen row), arrows move the focus, Space or Enter chooses.
  const modesNav = attachRoving(modes, {
    items: () => modeButtons.map((m) => m.node),
    orientation: 'both',
    selected: (node) => node.getAttribute('aria-checked') === 'true',
    onActivate: (node) => chooseMode(node.dataset.mode),
  });

  // ---- Buttons ----

  fightButton.addEventListener('click', guarded(() => {
    if (quickStatus !== 'idle') return; // a search is under way: Cancel is the way out
    opener = mode === 'practice' ? null : fightButton;
    channels.fight.emit(mode, fightButton);
  }));
  retryButton.addEventListener('click', guarded(() => channels.retry.emit(retryButton)));
  matchButton.addEventListener('click', guarded(() => {
    opener = matchButton;
    channels.matchOptions.emit(matchButton);
  }));
  roomChip.addEventListener('click', guarded(() => {
    opener = roomChip;
    channels.returnToRoom.emit(roomChip);
  }));
  cancelButton.addEventListener('click', () => {
    if (element.hidden || quickStatus === 'idle' || quickStatus === 'sparring') return;
    channels.quickCancel.emit(cancelButton);
  });
  noteRetry.addEventListener('click', () => channels.fighterRetry.emit(noteRetry));
  tauntButton.addEventListener('click', () => {
    if (fighterState !== 'ready' || busy || element.hidden) return;
    channels.taunt.emit(tauntButton);
  });

  // A button about to be hidden would leave keyboard players nowhere; move focus to a neighbour that stays.
  function hideHolding(node, fallback) {
    const hadFocus = node.contains(document.activeElement);
    node.hidden = true;
    if (hadFocus && !element.hidden) fallback.focus({ preventScroll: true });
  }

  // Shows or hides a control, handing focus to FIGHT first when it is the one about to go (Retry and Taunt, whose state
  // changes the moment they are used or the 3D view fails).
  function toggleHolding(node, hide) {
    if (hide) hideHolding(node, fightButton);
    else setHidden(node, false);
  }

  // How the name and the party stand now: 'below' (default), 'side' or 'sheet', from the custom property the styles set.
  function stripMode() {
    try {
      const word = globalThis.getComputedStyle?.(element).getPropertyValue('--cr-gym-strip').trim();
      return word === 'side' || word === 'sheet' ? word : 'below';
    } catch {
      return 'below';
    }
  }

  // How the party's tags stand: 'float' (on a screen of a tablet's size and up, where the stage projects them beside the hero's
  // pedestals and the name plate follows him) or 'dock' (a phone: the slots sit in a row by the plate), from `--cr-gym-tags`.
  function tagMode() {
    try {
      const word = globalThis.getComputedStyle?.(element).getPropertyValue('--cr-gym-tags').trim();
      return word === 'float' ? 'float' : 'dock';
    } catch {
      return 'dock';
    }
  }

  function renderIdentity() {
    setText(captionName, captionText || displayName || 'You');
  }

  function renderFighter() {
    const ready = fighterState === 'ready';
    setText(note, NOTES[fighterState] || noticeText);
    toggleHolding(noteRetry, fighterState !== 'failed');
    setAttr(tauntButton, 'aria-disabled', ready ? null : 'true');
    setAttr(tauntButton, 'aria-describedby', ready ? null : tauntWhy.id);
    setText(tauntWhy, ready ? '' : (NOTES[fighterState] ?? NOTES.slow));
    // Without the 3D view there is nothing to taunt with.
    toggleHolding(tauntButton, fighterState === 'failed');
  }

  // FIGHT and the mode rows while a fight loads or a Quick Match is under way: both lock them, and both keep FIGHT's size.
  function renderLocks() {
    const quickOn = quickStatus !== 'idle';
    for (const action of actions) setAttr(action, 'aria-disabled', busy || quickOn ? 'true' : null); // Cancel is not in `actions`: a search never locks it
    setText(fightButton, busy ? BUSY_LABEL : quickOn ? QUICK_LABELS[quickStatus] : FIGHT_LABEL);
    // A search has no spinner: the label changes width between Searching and Starting, and a spinner after it would move with it. The
    // clock on the card's row is what shows it is alive.
    setAttr(fightButton, 'aria-busy', busy ? 'true' : null);
    element.classList.toggle('is-searching', quickOn);
  }

  function setBusy(isBusy) {
    busy = Boolean(isBusy);
    topbar.setBusy(busy);
    element.classList.toggle('is-busy', busy);
    setAttr(tauntButton, 'aria-disabled', busy || fighterState !== 'ready' ? 'true' : null);
    channels.busy.emit(busy);
    renderLocks();
  }

  // Quick Match under way (see setQuick below): the row, the panel above the card, and what is locked.
  function setQuick(next) {
    const status = next && Object.hasOwn(QUICK_LABELS, next.status) ? next.status : 'idle';
    const before = quickStatus;
    quickStatus = status;
    const on = status !== 'idle';
    quick.hidden = !on;
    if (!on) {
      for (const slot of quickSlots) {
        setText(slot.words, '');
        setText(slot.ghost, '');
      }
      setText(searchLabel, '');
      setText(searchTime, '');
    } else {
      // The row: "Searching" and its clock, or the plain words. The clock is its own node, so it can tick without rewriting the words.
      setText(searchLabel, QUICK_ROW[status]);
      setText(searchTime, status === 'searching' && next.elapsed ? ` ${next.elapsed}` : '');
      for (const slot of quickSlots) {
        const words = typeof next[slot.key] === 'string' ? next[slot.key] : '';
        setText(slot.words, words);
        // The ghost only ever grows, within one search: a longer line at one moment keeps its room at the next.
        if (words.length > slot.ghost.textContent.length) setText(slot.ghost, words);
      }
    }
    setHidden(cancelButton, status === 'sparring');
    renderModes();
    renderLocks();
    // Keyboard players: Cancel takes focus when the search starts (FIGHT is locked now), FIGHT takes it back when it ends.
    if (before === 'idle' && on && !element.hidden && element.contains(document.activeElement) && status !== 'sparring') {
      cancelButton.focus({ preventScroll: true });
    } else if (before !== 'idle' && !on && !element.hidden && (element.contains(document.activeElement) ? cancelButton.contains(document.activeElement) : false)) {
      fightButton.focus({ preventScroll: true });
    }
  }

  renderModes();
  renderIdentity();
  renderFighter();

  return {
    element,

    // Quick Match under way: { status: 'searching'|'found'|'sparring', elapsed: '0:05', title, line, hint, honesty } or null. The row of
    // the card reads "Searching 0:05" with Cancel, FIGHT and the mode rows are locked, and a panel above the card has the title and the
    // lines (a line with nothing to say stays empty but keeps its room, so the panel does not change height). 'sparring' is the fight
    // against the CPU that follows a search nobody answered.
    setQuick,
    get quickStatus() {
      return quickStatus;
    },
    onQuickCancel: (cb) => channels.quickCancel.add(cb),

    // Shows the gym and puts focus on FIGHT, or on `target` when given, or on the button that took the player to the
    // panel they are coming back from. A call while already shown leaves focus where it is.
    show(target) {
      if (!element.hidden) return;
      element.hidden = false;
      // A fight that failed to load comes back with Try again, which is where focus belongs.
      const wanted = target ?? opener ?? (retryButton.hidden ? null : retryButton);
      opener = null;
      const landing = wanted instanceof HTMLElement && element.contains(wanted) && !wanted.hidden && wanted.getAttribute('aria-disabled') !== 'true'
        ? wanted : fightButton;
      landing.focus({ preventScroll: true });
      channels.visibility.emit(true);
    },

    hide() {
      if (element.hidden) return;
      topbar.closeMenu({ restoreFocus: false });
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
      channels.visibility.emit(false);
    },

    get isOpen() {
      return !element.hidden;
    },

    // The selected mode: 'practice' or 'private' ('quick' too, where the service has it). The first again on every cold start (spec D22).
    get mode() {
      return mode;
    },
    setMode: chooseMode,

    // { displayName }. An empty name shows 'Set name' on the profile chip and in its menu.
    setIdentity({ displayName: name } = {}) {
      displayName = typeof name === 'string' ? name.trim() : '';
      topbar.setIdentity({ displayName });
      renderIdentity();
    },

    // '4-1-0': the record shown beside the name. '' or anything else hides it. The page's Spotlight card reads it too (onRecord).
    setRecord(value) {
      topbar.setRecord(value);
      record = typeof value === 'string' && /^\d+-\d+-\d+$/.test(value.trim()) ? value.trim() : '';
      channels.record.emit(record);
    },
    get record() {
      return record;
    },
    onRecord: (cb) => channels.record.add(cb),

    // { status: 'ready'|'loading'|'error', balance }: the Cage Cash in the top bar, a button to the Shop tab while there
    // is one. null leaves it out (a service with no wallet).
    setWallet: topbar.setWallet,

    // { kind, text }: kind is one of local, online, connecting, offline, error. The word and the dot always show; the
    // longer text shows beside them where there is room.
    setStatus: topbar.setStatus,

    // [{ id, label }]: the tabs that exist, Gym first. The strip is drawn only from two tabs on. setTab marks one
    // selected (the page's landing says which); a tab the player picks arrives through onTab.
    setTabs(list) {
      topbar.setTabs(list);
      element.classList.toggle('has-tabs', topbar.tabsShown); // a phone held upright gives the strip a row of its own
    },
    setTab(id) {
      const before = topbar.tab;
      topbar.setTab(id);
      element.dataset.tab = topbar.tab;
      if (topbar.tab !== before) channels.tabChange.emit(topbar.tab);
    },
    get tab() {
      return topbar.tab;
    },
    get tabsShown() {
      return topbar.tabsShown;
    },
    focusTab: topbar.focusTab,

    // Escape, the second step (spec 3.4): closes whatever small menu is open and says whether it did.
    dismiss: () => topbar.dismiss() || dismissers.some((fn) => fn()),
    // Escape, the third step: the friends drawer, when it is one (narrower than 1100 px).
    dismissDrawer: () => drawerDismissers.some((fn) => fn()),

    // The private room the player is still in, or null. A closed room shows nothing, since there is nothing to return to.
    setRoomBadge(next) {
      if (!next || !next.code || next.status === 'closed') {
        room = null;
        renderModes();
        return;
      }
      room = next;
      // One inline run of text, so it wraps as a sentence and not as three flex items. The stage (lobby, fight on...) is
      // for a screen reader; the chip itself says what it does.
      const text = el('span', 'cr-gym-room-text');
      text.append('Room ', roomCode(String(next.code)), ' (return)', el('span', 'cr-visually-hidden', `, ${roomStage(next)}`));
      roomChip.replaceChildren(text);
      renderModes();
    },

    // While busy every action is locked and FIGHT reads "Loading..." with a spinner, whatever longer words the page
    // passes (the HUD has those), so the button never changes size. Controls use aria-disabled rather than disabled
    // so a focused one keeps focus.
    setBusy,

    // A line above FIGHT about a failed offline fight. An empty text clears it. With retry, a Try again button fires the
    // onRetry listeners and takes focus.
    setError(text, { retry = false } = {}) {
      errorMessage = text ? String(text) : '';
      errorText.textContent = errorMessage;
      errorBox.hidden = errorMessage === '';
      if (retry && errorMessage) {
        retryButton.hidden = false;
        if (!element.hidden) retryButton.focus({ preventScroll: true });
      } else {
        hideHolding(retryButton, fightButton);
      }
    },

    // The 3D fighter's state: 'loading', 'slow', 'ready', 'failed' or 'lost'. Taunt works only when ready.
    setFighterState(state) {
      fighterState = Object.hasOwn(NOTES, state) || state === 'ready' ? state : 'loading';
      renderFighter();
      setAttr(tauntButton, 'aria-disabled', busy || fighterState !== 'ready' ? 'true' : null);
    },

    // A panel over the scene (Customize, the friends panel, the Social tab): its element goes in after the bar, and
    // `parts.insets()` says how much of the window it takes while it is open ({ right, bottom } in pixels, or null when
    // it is closed), so the stage can keep the fighter clear of it. Any number may be mounted; the first that is open
    // speaks.
    mount(node, parts = {}) {
      element.insertBefore(node, caption); // after the bar and before the rail, so Tab reaches it in that order
      panels.push(parts);
    },

    // The Spotlight card: { kind, kicker, title, line, swatch?, target? } or null. With a `target` (a tab that exists) it is a button
    // and a press tells onSpotlight; without one it is plain text. Null (or anything without a title) takes the card away.
    setSpotlight(card) {
      const next = card && typeof card.title === 'string' && card.title !== '' ? card : null;
      spotCard = next;
      const old = actions.indexOf(spotLink);
      if (old !== -1) actions.splice(old, 1);
      spotLink = null;
      if (!next) {
        spot.replaceChildren();
        spot.hidden = true;
        spot.removeAttribute('data-kind');
        return;
      }
      const body = spotBody(next);
      spot.dataset.kind = String(next.kind ?? '');
      if (next.target) {
        const link = button('cr-gym-spot-link', '');
        link.dataset.target = String(next.target);
        link.setAttribute('aria-label', `${next.kicker}. ${next.title}. ${next.line}`);
        link.append(...body);
        link.addEventListener('click', guarded(() => channels.spotlight.emit(String(next.target), link)));
        actions.push(link);
        spotLink = link;
        if (busy) setAttr(link, 'aria-disabled', 'true');
        spot.replaceChildren(link);
      } else {
        spot.replaceChildren(...body);
      }
      spot.hidden = false;
    },
    get spotlight() { return spotCard; },

    // The party under the fighter: after the panels and before the fighter's name, so Tab reaches it in that order.
    mountParty(node) {
      element.insertBefore(node, caption);
      element.classList.add('has-party');
    },

    // Escape's small steps (spec 3.4): `fn()` closes a menu or popup and says whether it did; the profile menu is first.
    onDismiss(fn) {
      dismissers.push(fn);
    },
    // The friends drawer, a layer later: closed only when no small menu was.
    onDismissDrawer(fn) {
      drawerDismissers.push(fn);
    },

    get busy() {
      return busy;
    },

    /** 'float' where the page projects the party's tags from the stage, 'dock' where they sit in a row by the name plate. */
    tagMode,
    /** True while the party's slots are drawn at all (a party is mounted, and the tab and the screen show it): the stage then keeps a pedestal for the free one. */
    get partyShown() {
      if (!element.classList.contains('has-party')) return false;
      const node = element.querySelector('.cr-party-gym');
      if (!node) return false;
      try {
        return globalThis.getComputedStyle?.(node).display !== 'none';
      } catch {
        return true;
      }
    },

    // The number on a tab (the friends requests and party invites on Social); 0 clears it.
    setBadge: (id, n) => topbar.setBadge(id, n),

    // What stands under the fighter in place of his name: 'Previewing: Gold shorts'. An empty text puts the name back.
    setCaption(text) {
      captionText = text ? String(text) : '';
      captionRow.classList.toggle('is-captioned', captionText !== '');
      renderIdentity();
    },

    // One status line, spoken politely, that goes by itself after `ms` (10 seconds). It shares the fighter's note row, so
    // a fighter that is loading, slow or failed has the row first.
    setNotice(text, ms = 10000) {
      clearTimeout(noticeTimer);
      noticeText = text ? String(text) : '';
      renderFighter();
      if (noticeText) noticeTimer = setTimeout(() => { noticeText = ''; renderFighter(); }, ms);
    },

    // The room the stage may use for the fighter, in pixels from the top and from the bottom of the window. `top`, `bottom`,
    // `left` and `right` are taken for certain (a panel's side, the sheet across a phone held upright); `bar` (the top bar)
    // and `stack` (the name and the party under the fighter) are taken only while he fits, because both lie over the
    // picture (Lobby v2, D63). Measured, so it follows the real layout at any size. Which of the three ways the name and
    // the party stand is told by `--cr-gym-strip` (gym-social.css): under him ("below"), beside him ("side", a phone held
    // sideways: no room under him) or in the sheet across the foot of a phone held upright ("sheet").
    insets() {
      const barBottom = Math.max(0, bar.getBoundingClientRect().bottom);
      // The stack is the name and the party: in one row on a wide screen, in two above each other elsewhere, so the top of the
      // higher of the two is where it starts. The party is not drawn on every tab (no size, then).
      // Floating tags stand in the name plate's own row and above the ghost pedestal, so they add nothing to the stack under him.
      const partyBox = tagMode() === 'float' ? null : element.querySelector('.cr-party-gym')?.getBoundingClientRect();
      const stackTop = Math.min(caption.getBoundingClientRect().top, partyBox && partyBox.height > 0 ? partyBox.top : Infinity);
      const below = Math.max(0, window.innerHeight - stackTop);
      const strip = stripMode();
      const out = strip === 'sheet' ? { top: barBottom, bottom: below } : { bar: barBottom, stack: strip === 'side' ? 0 : below };
      out.air = strip === 'side' ? FOOT_AIR.edge : strip === 'sheet' ? FOOT_AIR.sheet : FOOT_AIR.panel;
      // Sky over his head, between the bar and his hair.
      out.head = Math.round((strip === 'sheet' ? HEAD_AIR.sheet : HEAD_AIR.share) * window.innerHeight);
      // Under him, the rail is at the left and his platform must stay clear of it too, though he is centred on the screen (not in the
      // room right of the rail) below 1100 px wide.
      if (strip === 'below') out.reachLeft = Math.max(0, rail.getBoundingClientRect().right);
      // Beside him, the column of the name and the party is a panel at the right: he stands in the room between the rail and it.
      if (strip === 'side') {
        out.left = Math.max(0, rail.getBoundingClientRect().right);
        out.right = Math.max(0, window.innerWidth - Math.min(caption.getBoundingClientRect().left, partyBox && partyBox.width > 0 ? partyBox.left : Infinity));
      }
      const taken = panels.map((parts) => parts.insets?.()).find(Boolean);
      // Two fighters on a narrow screen (a phone held sideways) stand in the room between the rail and the friends card, not
      // behind either (Lobby v2 repair, D74).
      if (!taken && strip !== 'sheet' && window.innerWidth < 1100 && element.classList.contains('has-partner')) {
        out.left = Math.max(0, rail.getBoundingClientRect().right + PAIR_GAP);
        const handle = element.querySelector('.cr-soc-handle:not([hidden])');
        if (handle) out.right = Math.max(0, window.innerWidth - handle.getBoundingClientRect().left + PAIR_GAP);
      }
      if (!taken) return out;
      if (taken.right > 0) {
        out.right = taken.right;
        out.left = Math.max(0, rail.getBoundingClientRect().right);
      }
      // A sheet across the window (a phone held upright) is the floor of the fighter's room; the caption above it may overlap him.
      if (taken.bottom > 0) {
        out.top = barBottom;
        out.bottom = taken.bottom;
        out.air = FOOT_AIR.sheet;
        delete out.bar;
        delete out.stack;
        delete out.head;
        delete out.reachLeft;
      }
      return out;
    },

    // Each returns a function that removes the listener again. Every callback gets the clicked button, for focus to
    // return to; onFight also gets the mode first, and onTab the tab's id first.
    onFight: (cb) => channels.fight.add(cb),
    onSpotlight: (cb) => channels.spotlight.add(cb),
    onMatchOptions: (cb) => channels.matchOptions.add(cb),
    onReturnToRoom: (cb) => channels.returnToRoom.add(cb),
    onEditName: topbar.onEditName,
    onTour: topbar.onTour,
    onSettings: topbar.onSettings,
    onControls: topbar.onControls,
    onTab: topbar.onTab,
    onRetry: (cb) => channels.retry.add(cb),
    onTaunt: (cb) => channels.taunt.add(cb),
    onFighterRetry: (cb) => channels.fighterRetry.add(cb),
    // cb(true) when the gym is shown and cb(false) when it is hidden: the 3D scene lives exactly that long.
    onVisibility: (cb) => channels.visibility.add(cb),
    // cb(id) when the selected tab changes, and cb(busy) when a fight starts or stops loading.
    onTabChange: (cb) => channels.tabChange.add(cb),
    onBusy: (cb) => channels.busy.add(cb),
  };
}
