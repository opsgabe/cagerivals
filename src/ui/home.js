// The home hub: the landing page over the orbiting arena. A left column has
// the title, the player's name, the offline matchup with QUICK FIGHT, the way
// into online private rooms and the rest of the game; a strip along the bottom
// says how the game is connected. Like the menu it builds its own DOM inside
// the parent it is given and knows nothing about the 3D scene or the game
// service: the page reads the service and hands the results to the set...()
// methods below.
//
//   const home = createHome(document.getElementById('ui'), { gameVersion: GAME_VERSION });
//   home.setIdentity({ displayName: 'Kai' });
//   home.setRecord('4-1-0');            // wins-losses-draws beside the name; '' hides it
//   home.setMatchup({ red: 'Male 34', blue: 'Male 45' });
//   home.setStatus({ kind: 'local', text: 'Local test mode: online rooms work between tabs on this device' });
//   home.onQuickFight(() => startFight(menu.getChoices()));
//   home.onOnline((button) => openOnline(button));
//   home.show();
//
// Sections that are not built yet (Customize, Gym, Career, Profile, Rewards)
// are shown as "Coming later": they stay focusable so screen reader users
// learn about them, and a click goes to onUnavailable instead of anywhere.
//
// createNameDialog, further down, is the dialog behind the Edit name button.
// Styles for both live in home.css.

import { createDialog } from './overlay.js';
import { ERRORS, checkDisplayName } from '../services/contract.js';
import { NAME_MAX, NAME_MIN } from '../services/config.js';

const FIGHT_LABEL = 'Quick fight';

// Every tile in the "More" grid, in the order shown. `later` marks a section
// that is not built yet. `channel` names the listener a ready tile fires.
const TILES = [
  { key: 'customize', label: 'Customize', later: true },
  { key: 'gym', label: 'Gym', later: true },
  { key: 'career', label: 'Career', later: true },
  { key: 'profile', label: 'Profile', later: true },
  { key: 'rewards', label: 'Rewards', later: true },
  { key: 'tour', label: 'Arena tour', channel: 'tour' },
  { key: 'controls', label: 'Controls', channel: 'controls' },
  { key: 'settings', label: 'Settings', channel: 'settings' },
];

// What the connection strip calls each kind of service state. The word is
// always shown next to the dot, so the state never rests on colour alone.
const STATUS_WORDS = {
  local: 'No server',
  online: 'Online',
  connecting: 'Connecting',
  offline: 'Offline',
  error: 'Not connected',
};

// Each home on the page gets its own number so ids never clash.
let homeCount = 0;
let nameDialogCount = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text) {
  const node = el('button', `cr-btn ${className}`, text);
  node.type = 'button';
  return node;
}

// A set of listeners behind one on...(cb) method, which hands back the
// function that removes the listener again.
function channel() {
  const listeners = new Set();
  return {
    add(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    // A copy, so a listener that unsubscribes itself does not skip the next one.
    emit(...args) {
      for (const listener of [...listeners]) listener(...args);
    },
  };
}

// A room code shown big for the eye, and read one character at a time to a
// screen reader, which would otherwise try to say 'ABC234' as a word.
function roomCode(code) {
  const wrap = el('span', 'cr-home-code');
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

export function createHome(parent, { gameVersion = '' } = {}) {
  const uid = `cr-home-${++homeCount}`;
  const channels = {
    quickFight: channel(),
    chooseFighters: channel(),
    online: channel(),
    tour: channel(),
    settings: channel(),
    controls: channel(),
    unavailable: channel(),
    editName: channel(),
    returnToRoom: channel(),
    retry: channel(),
  };
  // Buttons that are locked while an offline fight loads.
  const actionButtons = [];

  const element = el('div', 'cr-home');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-title`);

  const column = el('div', 'cr-home-column');

  // ---- Title and identity ----

  const kicker = el('p', 'cr-home-kicker');
  kicker.append(el('span', '', 'Fight night'), el('span', 'cr-home-kicker-mark'), el('span', '', 'Main event'));
  kicker.children[1].setAttribute('aria-hidden', 'true');
  const title = el('h1', 'cr-home-title', 'CAGE RIVALS');
  title.id = `${uid}-title`;

  const identity = el('div', 'cr-home-identity');
  const identityText = el('p', 'cr-home-identity-text');
  const identityLabel = el('span', 'cr-home-identity-label', 'Fighting as');
  const identityName = el('span', 'cr-home-identity-name');
  identityName.id = `${uid}-name`;
  // The player's record, wins-losses-draws, beside the name.
  const identityRecord = el('span', 'cr-home-identity-record');
  identityRecord.hidden = true;
  identityText.append(identityLabel, identityName, identityRecord);
  const editNameButton = button('cr-btn-quiet cr-home-edit', 'Edit name');
  // 'Edit name, Kai' tells a screen reader whose name it is about to change.
  editNameButton.setAttribute('aria-describedby', identityName.id);
  identity.append(identityText, editNameButton);

  // ---- Private room still open ----

  const roomBadge = el('div', 'cr-home-room');
  roomBadge.hidden = true;
  const roomText = el('p', 'cr-home-room-text');
  const returnButton = button('cr-home-room-return', 'Return to room');
  roomBadge.append(roomText, returnButton);

  // ---- Play offline ----

  const play = el('section', 'cr-home-play');
  play.setAttribute('aria-labelledby', `${uid}-play`);
  const playHead = el('div', 'cr-home-section-head');
  const playTitle = el('h2', 'cr-home-section-title', 'Play');
  playTitle.id = `${uid}-play`;
  playHead.append(playTitle, el('span', 'cr-home-section-note', 'Offline against the CPU'));

  // 'RED Male 34 vs BLUE Male 45': the corner is named in text, not only by colour.
  const matchup = el('p', 'cr-home-matchup');
  const matchupNames = ['red', 'blue'].map((corner, index) => {
    const name = el('span', 'cr-home-matchup-name');
    if (index === 1) matchup.append(el('span', 'cr-home-matchup-vs', 'vs'));
    matchup.append(el('span', `cr-corner-tag cr-${corner}`, corner === 'red' ? 'Red' : 'Blue'), name);
    return name;
  });

  const playActions = el('div', 'cr-home-play-actions');
  const fightButton = button('cr-btn-primary cr-home-fight', FIGHT_LABEL);
  const chooseButton = button('cr-home-choose', 'Choose fighters');
  playActions.append(fightButton, chooseButton);

  // The message about a failed offline fight sits right under its button.
  const errorBox = el('div', 'cr-home-error');
  errorBox.hidden = true;
  const errorText = el('p', 'cr-home-error-text');
  errorText.setAttribute('role', 'alert');
  const retryButton = button('cr-home-retry', 'Try again');
  retryButton.hidden = true;
  errorBox.append(errorText, retryButton);

  play.append(playHead, matchup, playActions, errorBox);

  // ---- Online ----

  const onlineButton = button('cr-home-online', '');
  const onlineHint = el('span', 'cr-home-online-hint', 'Private room with a code. Fight a friend.');
  onlineHint.id = `${uid}-online-hint`;
  onlineButton.append(el('span', 'cr-home-online-label', 'Online'), onlineHint);
  // The hint is inside the button, so it is already part of its name; an
  // aria-describedby on top would have it read twice.

  // ---- More ----

  const more = el('nav', 'cr-home-more');
  more.setAttribute('aria-labelledby', `${uid}-more`);
  const moreTitle = el('h2', 'cr-home-section-title', 'More');
  moreTitle.id = `${uid}-more`;
  const grid = el('div', 'cr-home-grid');
  const tileButtons = TILES.map((tile) => {
    const node = button(`cr-home-tile${tile.later ? ' is-later' : ''}`, '');
    node.dataset.section = tile.key;
    node.append(el('span', 'cr-home-tile-label', tile.label));
    if (tile.later) {
      node.append(el('span', 'cr-home-tile-later', 'Coming later'));
      // Still focusable: aria-disabled says it does nothing yet, and the
      // name says why, so it is not a dead control to a screen reader.
      node.setAttribute('aria-disabled', 'true');
      node.setAttribute('aria-label', `${tile.label}, coming later`);
    }
    grid.append(node);
    return { tile, node };
  });
  more.append(moreTitle, grid);

  column.append(kicker, title, identity, roomBadge, play, onlineButton, more);

  // ---- Connection strip ----

  const strip = el('div', 'cr-home-strip');
  const status = el('p', 'cr-home-status');
  status.setAttribute('role', 'status');
  const statusKind = el('span', 'cr-home-status-kind');
  const statusText = el('span', 'cr-home-status-text');
  status.append(statusKind, statusText);
  status.hidden = true;
  const version = el('p', 'cr-home-version', gameVersion ? `Version ${gameVersion}` : '');
  version.hidden = !gameVersion;
  strip.append(status, version);

  element.append(column, strip);
  parent.append(element);

  actionButtons.push(fightButton, chooseButton, retryButton, onlineButton, editNameButton, returnButton,
    ...tileButtons.map(({ node }) => node));

  let busy = false;
  let errorMessage = '';
  let displayName = '';

  const guarded = (handler) => () => {
    if (busy || element.hidden) return;
    handler();
  };

  // Each button goes along with its event so a dialog can hand focus back to
  // it; Safari does not focus a button on click, so document.activeElement is
  // not enough.
  fightButton.addEventListener('click', guarded(() => channels.quickFight.emit(fightButton)));
  chooseButton.addEventListener('click', guarded(() => channels.chooseFighters.emit(chooseButton)));
  retryButton.addEventListener('click', guarded(() => channels.retry.emit(retryButton)));
  onlineButton.addEventListener('click', guarded(() => channels.online.emit(onlineButton)));
  editNameButton.addEventListener('click', guarded(() => channels.editName.emit(editNameButton)));
  returnButton.addEventListener('click', guarded(() => channels.returnToRoom.emit(returnButton)));
  for (const { tile, node } of tileButtons) {
    node.addEventListener('click', guarded(() => {
      if (tile.later) channels.unavailable.emit(tile.label, node);
      else channels[tile.channel].emit(node);
    }));
  }

  // A button about to be hidden would leave keyboard players nowhere; move
  // focus to a neighbour that stays.
  function hideHolding(node, fallback) {
    const hadFocus = node.contains(document.activeElement);
    node.hidden = true;
    if (hadFocus && !element.hidden) fallback.focus({ preventScroll: true });
  }

  function setIdentity({ displayName: name } = {}) {
    displayName = typeof name === 'string' ? name.trim() : '';
    identityName.textContent = displayName || 'No name yet';
    identityName.classList.toggle('is-empty', !displayName);
    editNameButton.textContent = displayName ? 'Edit name' : 'Set name';
  }
  setIdentity({});

  function setRecord(value) {
    const record = typeof value === 'string' && /^\d+-\d+-\d+$/.test(value.trim()) ? value.trim() : '';
    identityRecord.textContent = record ? `Record ${record}` : '';
    identityRecord.hidden = record === '';
  }

  function setMatchup({ red = '', blue = '' } = {}) {
    matchupNames[0].textContent = String(red || 'You');
    matchupNames[1].textContent = String(blue || 'CPU');
  }
  setMatchup({});

  function setBusy(isBusy, text) {
    busy = Boolean(isBusy);
    element.classList.toggle('is-busy', busy);
    for (const action of actionButtons) {
      // The "Coming later" tiles say aria-disabled all the time.
      if (busy || action.classList.contains('is-later')) action.setAttribute('aria-disabled', 'true');
      else action.removeAttribute('aria-disabled');
    }
    fightButton.textContent = busy && text ? String(text) : FIGHT_LABEL;
    if (busy) fightButton.setAttribute('aria-busy', 'true');
    else fightButton.removeAttribute('aria-busy');
  }

  return {
    element,

    // Shows the hub and puts focus on QUICK FIGHT, or on `target` when given
    // (the button that opened whatever the player is coming back from). A
    // call while already shown leaves focus where it is.
    show(target) {
      if (!element.hidden) return;
      element.hidden = false;
      element.scrollTop = 0;
      const landing = target instanceof HTMLElement && element.contains(target) && !target.hidden ? target : fightButton;
      landing.focus({ preventScroll: true });
      if (errorMessage) errorBox.scrollIntoView({ block: 'nearest' });
    },

    hide() {
      if (element.hidden) return;
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
    },

    get isOpen() {
      return !element.hidden;
    },

    // { displayName }. An empty name shows 'No name yet' and a Set name button.
    setIdentity,

    // '4-1-0': the record shown beside the name. '' or anything else hides it.
    setRecord,

    // { red, blue }: the model names of the current offline matchup.
    setMatchup,

    // { kind, text }: kind is one of local, online, connecting, offline, error.
    // A null or empty text hides the status and leaves only the version.
    setStatus({ kind = 'local', text = '' } = {}) {
      const known = Object.hasOwn(STATUS_WORDS, kind) ? kind : 'offline';
      status.dataset.kind = known;
      statusKind.textContent = STATUS_WORDS[known];
      statusText.textContent = text ? String(text) : '';
      status.hidden = !text;
    },

    // The private room the player is still in, or null. A closed room shows
    // nothing, since there is nothing to return to.
    setRoomBadge(room) {
      if (!room || !room.code || room.status === 'closed') {
        hideHolding(roomBadge, onlineButton);
        return;
      }
      roomText.replaceChildren('In room ', roomCode(String(room.code)), ` (${roomStage(room)})`);
      roomBadge.hidden = false;
    },

    // Same as the menu: while busy every action is locked and QUICK FIGHT
    // shows `text` (for example 'LOADING...') with a spinner. Buttons use
    // aria-disabled rather than disabled so a focused one keeps focus.
    setBusy,

    // A line under QUICK FIGHT about a failed offline fight. An empty text
    // clears it. With retry, a Try again button fires the onRetry listeners.
    setError(text, { retry = false } = {}) {
      errorMessage = text ? String(text) : '';
      errorText.textContent = errorMessage;
      errorBox.hidden = errorMessage === '';
      if (retry && errorMessage) retryButton.hidden = false;
      else hideHolding(retryButton, fightButton);
      if (errorMessage && !element.hidden) errorBox.scrollIntoView({ block: 'nearest' });
    },

    // Each returns a function that removes the listener again. Every
    // callback gets the clicked button, for focus to return to.
    onQuickFight: (cb) => channels.quickFight.add(cb),
    onChooseFighters: (cb) => channels.chooseFighters.add(cb),
    onOnline: (cb) => channels.online.add(cb),
    onTour: (cb) => channels.tour.add(cb),
    onSettings: (cb) => channels.settings.add(cb),
    onControls: (cb) => channels.controls.add(cb),
    onEditName: (cb) => channels.editName.add(cb),
    onReturnToRoom: (cb) => channels.returnToRoom.add(cb),
    onRetry: (cb) => channels.retry.add(cb),
    // cb(sectionName, button) for a "Coming later" tile.
    onUnavailable: (cb) => channels.unavailable.add(cb),
  };
}

// ---- Name dialog ----------------------------------------------------------

// The dialog behind Edit name. `onSave(name)` is given a cleaned name and
// resolves to a service Result; the dialog shows saving, saved and failed
// states and closes itself once the name is saved.
//
//   const nameDialog = createNameDialog(ui, { onSave: (name) => service.identity.setDisplayName(name) });
//   home.onEditName((button) => nameDialog.open(service.identity.get().displayName, button));
const SAVED_CLOSE_MS = 700;
const SAVE_FAILED = 'The name could not be saved. Try again.';

export function createNameDialog(parent, { onSave } = {}) {
  const uid = `cr-name-${++nameDialogCount}`;
  const dialog = createDialog(parent, {
    title: 'Your fighter name',
    className: 'cr-name-dialog',
    onClose: () => {
      // Whatever was still on its way (a save, the close after Saved) no
      // longer belongs to an open dialog.
      attempt++;
      clearTimeout(closeTimer);
    },
  });

  const form = el('form', 'cr-name-form');
  form.id = `${uid}-form`;
  form.noValidate = true;
  const label = el('label', 'cr-name-label', 'Display name');
  label.htmlFor = `${uid}-input`;
  const input = el('input', 'cr-name-input');
  input.id = `${uid}-input`;
  input.type = 'text';
  input.name = 'displayName';
  input.autocomplete = 'nickname';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'words');
  input.setAttribute('enterkeyhint', 'done');
  // Room for a pasted name with extra spaces; checkDisplayName judges the rest.
  input.maxLength = NAME_MAX * 2;
  input.dataset.autofocus = '';
  const hint = el('p', 'cr-name-hint',
    `${NAME_MIN} to ${NAME_MAX} characters. Your opponent sees it in private rooms.`);
  hint.id = `${uid}-hint`;
  const problem = el('p', 'cr-name-problem');
  problem.id = `${uid}-problem`;
  problem.setAttribute('role', 'alert');
  const state = el('p', 'cr-name-state');
  state.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', `${hint.id} ${problem.id}`);
  form.append(label, input, hint, problem, state);
  dialog.body.append(form);

  const cancelButton = button('', 'Cancel');
  const saveButton = button('cr-btn-primary cr-name-save', 'Save');
  saveButton.type = 'submit';
  saveButton.setAttribute('form', form.id);
  dialog.actions.append(cancelButton, saveButton);

  let attempt = 0;
  let saving = false;
  let checked = false; // once a bad name was refused, the check runs as they type
  let currentName = '';
  let closeTimer = 0;

  function setProblem(text) {
    problem.textContent = text;
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function setSaving(next, text = 'Save') {
    saving = next;
    input.readOnly = next;
    saveButton.textContent = text;
    if (next) {
      saveButton.setAttribute('aria-disabled', 'true');
      saveButton.setAttribute('aria-busy', 'true');
    } else {
      saveButton.removeAttribute('aria-disabled');
      saveButton.removeAttribute('aria-busy');
    }
  }

  // Typed letters belong to the name, not to the page's shortcut keys (G, P,
  // the tour's 1-6). Escape still goes on, so the page can close the dialog.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') event.stopPropagation();
  });

  input.addEventListener('input', () => {
    state.textContent = '';
    if (checked) setProblem(checkDisplayName(input.value) ? '' : ERRORS.INVALID_NAME);
  });

  cancelButton.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const clean = checkDisplayName(input.value);
    if (!clean) {
      checked = true;
      setProblem(ERRORS.INVALID_NAME);
      input.focus();
      return;
    }
    setProblem('');
    if (clean === currentName) {
      dialog.close();
      return;
    }

    const mine = ++attempt;
    setSaving(true, 'Saving');
    state.textContent = 'Saving...';
    let result;
    try {
      result = await onSave?.(clean);
    } catch {
      result = null;
    }
    if (mine !== attempt) return; // closed, or opened again, while saving

    if (result?.ok) {
      currentName = clean;
      input.value = clean;
      setSaving(true, 'Saved');
      saveButton.removeAttribute('aria-busy');
      state.textContent = `Saved. You are now ${clean}.`;
      // A short moment to read it, then back to where the player was.
      closeTimer = setTimeout(() => {
        if (mine === attempt) dialog.close();
      }, SAVED_CLOSE_MS);
      return;
    }

    setSaving(false);
    state.textContent = '';
    const code = result?.error?.code;
    if (code === 'INVALID_NAME') {
      checked = true;
      setProblem(result.error.message || ERRORS.INVALID_NAME);
      input.focus();
    } else {
      problem.textContent = result?.error?.message || SAVE_FAILED;
    }
  });

  return {
    element: dialog.element,

    // Opens with `name` in the box, selected so typing replaces it. Focus
    // goes back to `returnFocusTo` (the Edit name button) when it closes.
    open(name = '', returnFocusTo = document.activeElement) {
      if (dialog.isOpen) return;
      attempt++;
      clearTimeout(closeTimer);
      currentName = typeof name === 'string' ? name : '';
      checked = false;
      input.value = currentName;
      setProblem('');
      state.textContent = '';
      setSaving(false);
      dialog.open(returnFocusTo);
      input.select();
    },

    close: () => dialog.close(),

    get isOpen() {
      return dialog.isOpen;
    },
  };
}
