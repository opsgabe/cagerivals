// The Gym: the landing page. The player's fighter stands in a 3D gym (drawn on the page's canvas by
// src/shell/gym-stage.js); this module is the DOM laid over it: a top bar, a left rail with the mode selector and the
// big FIGHT button, and the fighter's name with a Taunt button under him. Like the other screens it builds its own DOM
// inside the parent it is given and knows nothing about the 3D scene or the game service: the page reads the service and
// hands the results to the set...() methods below.
//
//   const gym = createGym(document.getElementById('ui'), { gameVersion: GAME_VERSION });
//   gym.setIdentity({ displayName: 'Kai' });
//   gym.setRecord('4-1-0');                 // wins-losses-draws beside the name; '' hides it
//   gym.setStatus({ kind: 'local', text: 'Local test mode: online rooms work between tabs on this device' });
//   gym.onFight((mode, button) => ...);     // mode is 'practice' or 'private'
//   gym.show();                             // focus goes to FIGHT
//
// Everything that can change after the first paint sits in a box that is already its full size, so nothing moves when
// data arrives (spec 7.2). The root has pointer-events: none and only the bars and controls take them, so a click on
// the fighter reaches the canvas under it. Styles are in gym.css.

import { STATUS_WORDS, button, channel, el, setAttr, setHidden, setText } from './kit.js';

const MODES = [
  { id: 'practice', label: 'Practice vs CPU', short: 'Practice' },
  { id: 'private', label: 'Private Room', short: 'Private' },
];
// What the line above FIGHT says it will do.
const FIGHT_LINES = {
  practice: 'Practice: you vs CPU',
  private: 'Private Room: make or join a room',
};
const FIGHT_LABEL = 'FIGHT';
const BUSY_LABEL = 'Loading...'; // always this short, so FIGHT keeps its size while a fight loads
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

export function createGym(parent, { gameVersion = '' } = {}) {
  const uid = `cr-gym-${++gymCount}`;
  const channels = {
    fight: channel(),
    matchOptions: channel(),
    returnToRoom: channel(),
    editName: channel(),
    tour: channel(),
    settings: channel(),
    controls: channel(),
    retry: channel(),
    taunt: channel(),
    fighterRetry: channel(),
    visibility: channel(),
  };
  // Controls that are locked while a fight loads.
  const actions = [];

  const element = el('div', 'cr-gym');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-title`);

  // ---- Top bar ----

  const bar = el('header', 'cr-gym-bar');
  const wordmark = el('h1', 'cr-gym-wordmark', 'CAGE RIVALS');
  wordmark.id = `${uid}-title`;

  const cluster = el('div', 'cr-gym-cluster');
  // The player's name and record: text, not a control (the chip becomes a menu with the tabs in step 2).
  const profile = el('p', 'cr-gym-profile');
  const profileName = el('span', 'cr-gym-profile-name');
  profileName.id = `${uid}-name`;
  // Hidden until there is a record, but its box stays reserved (CSS), so the bar does not move when it arrives.
  const profileRecord = el('span', 'cr-gym-profile-record');
  profileRecord.hidden = true;
  profile.append(profileName, profileRecord);

  // A temporary menu of the things the old home had: Edit name, Controls, Arena tour.
  const moreWrap = el('div', 'cr-gym-more');
  const moreButton = button('cr-gym-more-button', 'More');
  moreButton.id = `${uid}-more`;
  moreButton.setAttribute('aria-haspopup', 'menu');
  moreButton.setAttribute('aria-expanded', 'false');
  moreButton.setAttribute('aria-controls', `${uid}-menu`);
  const menu = el('div', 'cr-gym-menu');
  menu.id = `${uid}-menu`;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-labelledby', moreButton.id);
  menu.hidden = true;
  const editItem = button('cr-gym-menu-item', 'Edit name');
  const controlsItem = button('cr-gym-menu-item', 'Controls');
  const tourItem = button('cr-gym-menu-item', 'Arena tour');
  const items = [editItem, controlsItem, tourItem];
  for (const item of items) {
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
  }
  menu.append(...items);
  moreWrap.append(moreButton, menu);

  const settingsButton = button('cr-gym-settings', 'Settings');

  const status = el('p', 'cr-gym-status');
  status.setAttribute('role', 'status');
  const statusKind = el('span', 'cr-gym-status-kind');
  const statusText = el('span', 'cr-gym-status-text');
  status.append(statusKind, statusText);
  status.hidden = true; // until the page says how the game is connected
  const version = el('p', 'cr-gym-version', gameVersion ? `Version ${gameVersion}` : '');
  version.hidden = !gameVersion;

  cluster.append(profile, moreWrap, settingsButton, status);
  bar.append(wordmark, cluster, version);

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
  const modeButtons = MODES.map((mode) => {
    const node = button('cr-gym-mode', '');
    node.setAttribute('role', 'radio');
    node.dataset.mode = mode.id;
    node.setAttribute('aria-label', mode.label);
    const marker = el('span', 'cr-gym-mode-marker');
    marker.setAttribute('aria-hidden', 'true');
    const long = el('span', 'cr-gym-mode-long', mode.label);
    const short = el('span', 'cr-gym-mode-short', mode.short);
    long.setAttribute('aria-hidden', 'true');
    short.setAttribute('aria-hidden', 'true');
    node.append(marker, long, short);
    modes.append(node);
    return { mode, node };
  });

  // One row that is always there: the room chip while in a room, else Match options in Practice, else empty.
  const reserved = el('div', 'cr-gym-reserved');
  const roomChip = button('cr-gym-room', '');
  roomChip.hidden = true;
  const matchButton = button('cr-btn-quiet cr-gym-options', 'Match options');
  reserved.append(roomChip, matchButton);

  const fightLine = el('p', 'cr-gym-fightline');
  const fightButton = button('cr-btn-primary cr-gym-fight', FIGHT_LABEL);
  rail.append(modes, reserved, fightLine, fightButton);
  left.append(errorBox, rail);

  // The fighter's veil and the 3D view are drawn under all this by the stage.
  element.append(bar, caption, left);
  parent.append(element);

  actions.push(fightButton, retryButton, matchButton, roomChip, moreButton, settingsButton, ...items, ...modeButtons.map((m) => m.node));

  let busy = false;
  let mode = 'practice';
  let room = null;
  let displayName = '';
  let fighterState = 'loading';
  let menuOpen = false;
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
      node.tabIndex = on ? 0 : -1;
      node.classList.toggle('is-on', on);
    }
    const inRoom = Boolean(room);
    setText(fightLine, mode === 'private' && inRoom ? `In room ${room.code}` : FIGHT_LINES[mode]);
    // The reserved row: the room chip beats Match options, which only Practice has.
    setHidden(roomChip, !inRoom);
    setHidden(matchButton, inRoom || mode !== 'practice');
  }

  function chooseMode(id) {
    if (busy || !MODES.some((m) => m.id === id) || mode === id) return;
    mode = id;
    renderModes();
  }
  for (const { mode: m, node } of modeButtons) node.addEventListener('click', () => { chooseMode(m.id); });
  modes.addEventListener('keydown', (event) => {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    const nodes = modeButtons.map((m) => m.node);
    const at = nodes.indexOf(document.activeElement);
    if (at < 0) return;
    if (Object.hasOwn(keys, event.key)) {
      event.preventDefault();
      const next = nodes[(at + keys[event.key] + nodes.length) % nodes.length];
      next.tabIndex = 0;
      for (const n of nodes) if (n !== next && n.getAttribute('aria-checked') !== 'true') n.tabIndex = -1;
      next.focus();
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      chooseMode(modeButtons[at].mode.id);
    }
  });

  // ---- The More menu ----

  function openMenu() {
    if (busy || menuOpen) return;
    menuOpen = true;
    menu.hidden = false;
    moreButton.setAttribute('aria-expanded', 'true');
    items[0].focus({ preventScroll: true });
  }
  function closeMenu({ restoreFocus = true } = {}) {
    if (!menuOpen) return;
    menuOpen = false;
    menu.hidden = true;
    moreButton.setAttribute('aria-expanded', 'false');
    if (restoreFocus) moreButton.focus({ preventScroll: true });
  }
  moreButton.addEventListener('click', guarded(() => (menuOpen ? closeMenu() : openMenu())));
  moreButton.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && !menuOpen) {
      event.preventDefault();
      openMenu();
    }
  });
  menu.addEventListener('keydown', (event) => {
    const at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      items[event.key === 'Home' ? 0 : items.length - 1].focus();
    } else if (event.key === 'Tab') {
      closeMenu({ restoreFocus: false });
    }
  });
  // A press anywhere else closes it.
  document.addEventListener('pointerdown', (event) => {
    if (menuOpen && !moreWrap.contains(event.target)) closeMenu({ restoreFocus: false });
  });
  const fromMenu = (name) => guarded(() => {
    closeMenu({ restoreFocus: false });
    // The dialog or the tour that follows takes focus; Escape in a dialog gives it back to the More button.
    channels[name].emit(moreButton);
  });
  editItem.addEventListener('click', fromMenu('editName'));
  controlsItem.addEventListener('click', fromMenu('controls'));
  tourItem.addEventListener('click', fromMenu('tour'));

  // ---- Buttons ----

  fightButton.addEventListener('click', guarded(() => {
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
  settingsButton.addEventListener('click', guarded(() => channels.settings.emit(settingsButton)));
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

  function renderIdentity() {
    // The whole name is in the page; CSS cuts it with an ellipsis at 12 letters, so a screen reader still hears it all.
    setText(profileName, displayName || 'No name yet');
    profileName.classList.toggle('is-empty', !displayName);
    setText(captionName, displayName || 'You');
    setText(editItem, displayName ? 'Edit name' : 'Set name');
  }

  function renderFighter() {
    const ready = fighterState === 'ready';
    setText(note, NOTES[fighterState] ?? '');
    toggleHolding(noteRetry, fighterState !== 'failed');
    setAttr(tauntButton, 'aria-disabled', ready ? null : 'true');
    setAttr(tauntButton, 'aria-describedby', ready ? null : tauntWhy.id);
    setText(tauntWhy, ready ? '' : (NOTES[fighterState] ?? NOTES.slow));
    // Without the 3D view there is nothing to taunt with.
    toggleHolding(tauntButton, fighterState === 'failed');
  }

  function setBusy(isBusy) {
    busy = Boolean(isBusy);
    if (busy) closeMenu({ restoreFocus: false });
    element.classList.toggle('is-busy', busy);
    for (const action of actions) setAttr(action, 'aria-disabled', busy ? 'true' : null);
    setAttr(tauntButton, 'aria-disabled', busy || fighterState !== 'ready' ? 'true' : null);
    setText(fightButton, busy ? BUSY_LABEL : FIGHT_LABEL);
    setAttr(fightButton, 'aria-busy', busy ? 'true' : null);
  }

  renderModes();
  renderIdentity();
  renderFighter();

  return {
    element,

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
      closeMenu({ restoreFocus: false });
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
      channels.visibility.emit(false);
    },

    get isOpen() {
      return !element.hidden;
    },

    // The selected mode: 'practice' or 'private'. Practice again on every cold start (spec D22).
    get mode() {
      return mode;
    },
    setMode: chooseMode,

    // { displayName }. An empty name shows 'No name yet' and a Set name item in the More menu.
    setIdentity({ displayName: name } = {}) {
      displayName = typeof name === 'string' ? name.trim() : '';
      renderIdentity();
    },

    // '4-1-0': the record shown beside the name. '' or anything else hides it.
    setRecord(value) {
      const record = typeof value === 'string' && /^\d+-\d+-\d+$/.test(value.trim()) ? value.trim() : '';
      setText(profileRecord, record);
      setHidden(profileRecord, record === '');
    },

    // { kind, text }: kind is one of local, online, connecting, offline, error. The word and the dot always show; the
    // longer text shows beside them where there is room.
    setStatus({ kind = 'local', text = '' } = {}) {
      const known = Object.hasOwn(STATUS_WORDS, kind) ? kind : 'offline';
      status.dataset.kind = known;
      setText(statusKind, STATUS_WORDS[known]);
      setText(statusText, text ? String(text) : '');
      setHidden(statusText, !text);
      setHidden(status, false);
    },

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

    // The room the stage may use for the fighter, in pixels from the top and from the bottom of the window: under the
    // top bar and above the caption. Measured, so it follows the real layout at any size.
    insets() {
      const top = bar.getBoundingClientRect().bottom;
      const below = caption.getBoundingClientRect().top;
      return { top: Math.max(0, top), bottom: Math.max(0, window.innerHeight - below) };
    },

    // Each returns a function that removes the listener again. Every callback gets the clicked button, for focus to
    // return to; onFight also gets the mode first.
    onFight: (cb) => channels.fight.add(cb),
    onMatchOptions: (cb) => channels.matchOptions.add(cb),
    onReturnToRoom: (cb) => channels.returnToRoom.add(cb),
    onEditName: (cb) => channels.editName.add(cb),
    onTour: (cb) => channels.tour.add(cb),
    onSettings: (cb) => channels.settings.add(cb),
    onControls: (cb) => channels.controls.add(cb),
    onRetry: (cb) => channels.retry.add(cb),
    onTaunt: (cb) => channels.taunt.add(cb),
    onFighterRetry: (cb) => channels.fighterRetry.add(cb),
    // cb(true) when the gym is shown and cb(false) when it is hidden: the 3D scene lives exactly that long.
    onVisibility: (cb) => channels.visibility.add(cb),
  };
}
