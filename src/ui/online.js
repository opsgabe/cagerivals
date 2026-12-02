// The online hub: where a player makes a private room or joins one with a
// code. Like the gym it builds its own DOM inside the parent it is given and knows nothing about
// the game service: the page calls the service when a callback fires and
// hands the outcome back through setBusy, setError and prefillCode.
//
//   const online = createOnlineHub(document.getElementById('ui'));
//   online.onCreate(async () => {
//     online.setBusy('create', 'Creating room...');
//     const result = await service.rooms.create();
//     online.setBusy(null);
//     if (!result.ok) online.setError(result.error.message);
//   });
//   online.onJoin(async (code) => { ... service.rooms.join(code) ... });
//   online.onBack(() => gym.show());
//   online.setIdentity({ displayName: 'Kai' });
//   online.show();
//
// The join field takes a bare code or a whole invite link and checks it with
// parseRoomCode before onJoin fires, so a typo never reaches the service.
// Callbacks may also be passed in the options: createOnlineHub(parent, { onCreate }).
// Styles live in lobby.css, shared with the private lobby.

import {
  STATUS_WORDS, button, channel, el,
} from './kit.js';
import { ERRORS, parseRoomCode } from '../services/contract.js';

const CREATE_LABEL = 'Create room';
const JOIN_LABEL = 'Join';

// Each hub on the page gets its own number so ids never clash.
let hubCount = 0;

// True when the text looks like the start of a link rather than a code, so
// the field leaves its letters as typed instead of turning them upper case.
const looksLikeLink = (text) => /[:/?.=]/.test(text);

export function createOnlineHub(parent, { onCreate, onJoin, onBack, onInternetHost, onInternetJoin } = {}) {
  const uid = `cr-online-${++hubCount}`;
  const channels = { create: channel(), join: channel(), back: channel(), netHost: channel(), netJoin: channel() };
  if (onCreate) channels.create.add(onCreate);
  if (onJoin) channels.join.add(onJoin);
  if (onBack) channels.back.add(onBack);
  if (onInternetHost) channels.netHost.add(onInternetHost);
  if (onInternetJoin) channels.netJoin.add(onInternetJoin);

  const element = el('div', 'cr-online');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-title`);

  const column = el('div', 'cr-online-column');

  // ---- Title and identity ----

  const head = el('div', 'cr-online-head');
  const kicker = el('p', 'cr-lobby-kicker', 'Cage Rivals');
  const title = el('h2', 'cr-online-title', 'Online');
  title.id = `${uid}-title`;
  const identity = el('p', 'cr-online-identity');
  const identityName = el('span', 'cr-online-identity-name');
  identity.append(el('span', 'cr-online-identity-label', 'Fighting as'), identityName);
  head.append(kicker, title, identity);

  // ---- Private match ----

  const privateSection = el('section', 'cr-online-section cr-online-private');
  privateSection.setAttribute('aria-labelledby', `${uid}-private`);
  const privateTitle = el('h3', 'cr-online-section-title', 'Private match');
  privateTitle.id = `${uid}-private`;
  const privateText = el('p', 'cr-online-section-text', 'Make a room and send the code to a friend, or join theirs.');

  const createButton = button('cr-btn-primary cr-online-create', CREATE_LABEL);

  const form = el('form', 'cr-online-join');
  form.noValidate = true;
  form.setAttribute('aria-labelledby', `${uid}-join-label`);
  const joinLabel = el('label', 'cr-online-join-label', 'Room code or invite link');
  joinLabel.id = `${uid}-join-label`;
  joinLabel.htmlFor = `${uid}-code`;
  const joinRow = el('div', 'cr-online-join-row');
  const input = el('input', 'cr-online-input');
  input.id = `${uid}-code`;
  input.type = 'text';
  input.name = 'room';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'characters');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('enterkeyhint', 'go');
  input.placeholder = 'ABC234';
  input.maxLength = 300; // room for a pasted link
  const joinButton = el('button', 'cr-btn cr-online-join-button', JOIN_LABEL);
  joinButton.type = 'submit';
  joinRow.append(input, joinButton);
  // The problem with what was typed, right under the field and tied to it.
  const joinError = el('p', 'cr-online-field-error');
  joinError.id = `${uid}-code-error`;
  joinError.hidden = true;
  input.setAttribute('aria-describedby', joinError.id);
  form.append(joinLabel, joinRow, joinError);

  privateSection.append(privateTitle, privateText, createButton, form);

  // ---- Play over the internet: a code, no rooms; two computers, straight to the fight ----

  const netSection = el('section', 'cr-online-section cr-online-internet');
  const netTitle = el('h3', 'cr-online-section-title', 'Play over the internet');
  const netText = el('p', 'cr-online-section-text', 'Host a match and send the code, or type the code a friend sent. Works between two computers.');
  const netHost = button('cr-btn-primary cr-online-net-host', 'Host a match');
  const netForm = el('form', 'cr-online-join');
  netForm.noValidate = true;
  const netRow = el('div', 'cr-online-join-row');
  const netInput = el('input', 'cr-online-input');
  netInput.type = 'text'; netInput.autocomplete = 'off'; netInput.spellcheck = false; netInput.placeholder = 'ABC346'; netInput.maxLength = 6;
  netInput.setAttribute('aria-label', 'Match code');
  const netJoin = el('button', 'cr-btn cr-online-join-button', 'Join match');
  netJoin.type = 'submit';
  netRow.append(netInput, netJoin);
  netForm.append(netRow);
  const netLine = el('p', 'cr-online-section-text');
  netLine.setAttribute('role', 'status');
  netLine.hidden = true;
  netSection.append(netTitle, netText, netHost, netForm, netLine);
  netInput.addEventListener('input', () => { netInput.value = netInput.value.toUpperCase(); });
  netHost.addEventListener('click', () => { if (!busy && !element.hidden) channels.netHost.emit(netHost); });
  netForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = parseRoomCode(netInput.value);
    if (!code) { netLine.textContent = ERRORS.BAD_CODE; netLine.hidden = false; return; }
    if (!busy && !element.hidden) channels.netJoin.emit(code);
  });

  // ---- Service errors, status and the way back ----

  // Errors from the service (no such room, expired, full...) sit under the
  // private match section, where the player just acted.
  const errorText = el('p', 'cr-online-error');
  errorText.setAttribute('role', 'alert');
  errorText.hidden = true;

  const footer = el('div', 'cr-online-footer');
  const backButton = button('cr-online-back', 'Back');
  const status = el('p', 'cr-online-status');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const statusKind = el('span', 'cr-online-status-kind');
  const statusText = el('span', 'cr-online-status-text');
  status.append(statusKind, statusText);
  footer.append(backButton, status);

  column.append(head, privateSection, netSection, errorText, footer);
  element.append(column);
  parent.append(element);

  let busy = null;

  // ---- Behaviour ----

  // Codes are shown in capitals as they are typed. A link is left alone,
  // since its letters matter to nobody and a capitalised link reads oddly.
  input.addEventListener('input', () => {
    const value = input.value;
    if (!looksLikeLink(value) && value !== value.toUpperCase()) {
      const { selectionStart, selectionEnd } = input;
      input.value = value.toUpperCase();
      try {
        input.setSelectionRange(selectionStart, selectionEnd);
      } catch {
        // Some input types refuse selection ranges; the text is still right.
      }
    }
    if (!joinError.hidden) setFieldError('');
  });

  function setFieldError(text) {
    joinError.textContent = text;
    joinError.hidden = !text;
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function setError(text) {
    const message = text ? String(text) : '';
    errorText.textContent = message;
    errorText.hidden = !message;
  }

  createButton.addEventListener('click', () => {
    if (busy || element.hidden) return;
    setError('');
    channels.create.emit(createButton);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || element.hidden) return;
    setError('');
    const code = parseRoomCode(input.value);
    if (!code) {
      setFieldError(input.value.trim() ? ERRORS.BAD_CODE : `Type a room code first. ${ERRORS.BAD_CODE}`);
      input.focus({ preventScroll: true });
      return;
    }
    setFieldError('');
    // Show the clean code, so a pasted link turns into what will be joined.
    input.value = code;
    channels.join.emit(code);
  });

  // Locked while a create or join is in flight, for Escape as for the
  // button: the request would otherwise land the player in a room after
  // they backed out of the hub.
  function back() {
    if (element.hidden || busy) return;
    channels.back.emit(backButton);
  }
  backButton.addEventListener('click', back);

  // Typing in the field must not reach the page's own shortcut keys.
  element.addEventListener('keydown', (event) => {
    const typing = typeof event.key === 'string' && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (typing && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) {
      event.stopPropagation();
    }
  });

  // The page has a "tap anywhere" handler; a tap on the hub must not reach it.
  element.addEventListener('pointerdown', (event) => event.stopPropagation());

  // While a create or join is in flight the form is locked: buttons carry
  // aria-disabled (so a focused one keeps focus) and repeat clicks are ignored.
  // The button for `action` shows `text` and a spinner.
  function setBusy(action, text) {
    busy = action === 'create' || action === 'join' ? action : null;
    element.classList.toggle('is-busy', busy !== null);
    for (const node of [createButton, joinButton, backButton]) {
      if (busy) node.setAttribute('aria-disabled', 'true');
      else node.removeAttribute('aria-disabled');
    }
    input.readOnly = busy !== null;
    createButton.textContent = busy === 'create' && text ? String(text) : CREATE_LABEL;
    joinButton.textContent = busy === 'join' && text ? String(text) : JOIN_LABEL;
    for (const [node, name] of [[createButton, 'create'], [joinButton, 'join']]) {
      if (busy === name) node.setAttribute('aria-busy', 'true');
      else node.removeAttribute('aria-busy');
    }
  }

  function setIdentity({ displayName } = {}) {
    const name = typeof displayName === 'string' ? displayName.trim() : '';
    identityName.textContent = name || 'No name yet';
    identityName.classList.toggle('is-empty', !name);
  }
  setIdentity({});

  function setStatus({ kind = '', text = '' } = {}) {
    const word = STATUS_WORDS[kind] ?? '';
    status.hidden = !word && !text;
    status.dataset.kind = kind;
    statusKind.textContent = word;
    statusKind.hidden = !word;
    statusText.textContent = text ? String(text) : '';
  }

  return {
    element,

    // Shows the hub with focus on Create room, or on `target` when given and
    // inside the hub. A call while already shown leaves focus where it is.
    show(target) {
      if (!element.hidden) return;
      element.hidden = false;
      element.scrollTop = 0;
      const landing = target instanceof HTMLElement && element.contains(target) ? target : createButton;
      landing.focus({ preventScroll: true });
    },

    hide() {
      if (element.hidden) return;
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
      setBusy(null);
    },

    get isOpen() {
      return !element.hidden;
    },

    // What Escape does on this screen: the same as the Back button, and
    // ignored the same way while a request is busy.
    back,

    // { displayName }
    setIdentity,

    // { kind: 'local'|'online'|'connecting'|'offline'|'error', text }
    setStatus,

    // ('create' | 'join', text) while a request runs; (null) when it is done.
    setBusy,

    // A service error in plain words (error.message); an empty text clears it.
    setError,

    // Puts a code from an invite link in the field and moves focus to Join,
    // so one press joins. The field still checks it on submit.
    prefillCode(code) {
      const clean = parseRoomCode(String(code ?? '')) ?? String(code ?? '').toUpperCase();
      input.value = clean;
      setFieldError('');
      setError('');
      if (!element.hidden && !busy) joinButton.focus({ preventScroll: true });
    },

    // A line under the internet section (the code to share, where the connection stands); empty text hides it.
    setInternetLine(text) { netLine.textContent = text ? String(text) : ''; netLine.hidden = !text; },
    onInternetHost: (cb) => channels.netHost.add(cb),
    onInternetJoin: (cb) => channels.netJoin.add(cb),

    // The button the action came from goes along, for focus return.
    onCreate: (cb) => channels.create.add(cb),
    onJoin: (cb) => channels.join.add(cb),
    onBack: (cb) => channels.back.add(cb),
  };
}
