// The private lobby: one room, two corners. It shows the room code with ways
// to share it, a card per corner (who sits there, their fighter, ready or not,
// their connection), the room rules, and the Ready, Start fight and Leave
// buttons. The local player edits their own fighter on their own card,
// body sliders included when the roster has them (roster.shape).
//
// It only renders the Room it is handed and reports what the player wants
// through callbacks; the page sends those to the game service and passes every
// new snapshot back to render(). It never edits a Room it was given.
//
//   const lobby = createLobby(document.getElementById('ui'), { roster });
//   lobby.onReadyChange(async (ready) => {
//     lobby.setBusy('ready');
//     const result = await service.rooms.setReady(ready);
//     lobby.setBusy(null);
//     if (!result.ok) lobby.setError(result.error.message);
//   });
//   service.rooms.subscribe((room) => lobby.render(room, { selfId, practiceAvailable }));
//   lobby.show();
//
// render() runs on every snapshot, so it never rebuilds anything: the DOM is
// made once and each render only writes the text, attributes and values that
// changed. A focused picker or button therefore keeps focus while the room
// updates around it.
//
// Corners come from each member's `corner`, never from the order of the
// members or from who is local: a guest is BLUE here even though the fight on
// their own screen puts them in fighter slot 0.
//
// Styles live in lobby.css, shared with the online hub.

import { RECONNECT_GRACE_SECONDS, ROUND_SECONDS, RULE_OPTIONS } from '../services/config.js';
import { checkFighter, inviteLink } from '../services/contract.js';
import { createBodySection, shapeKeysFor, shapeName } from './body-sliders.js';
import { saveShape } from './fighter-store.js';

// Said wherever a player might think the opponent on screen is a real person.
export const HONESTY_LINE = "Preview: no netcode yet. Your opponent is played by the CPU on your screen, and the host's result, judges' cards included, counts.";

const CORNERS = ['red', 'blue'];
const CORNER_NAMES = { red: 'Red', blue: 'Blue' };

// The same pickers as the main menu (menu.js), copied rather than imported so
// the menu can change its internals freely. `options(roster)` gives
// [text, value] pairs; `swatch` pickers hold a colour and show it as a dot.
const PICKERS = [
  { key: 'model', label: 'Fighter', options: (r) => (r.models ?? []).map((m) => (typeof m === 'string' ? [m, m] : [m.label ?? m.id, m.id])) },
  { key: 'height', label: 'Height', options: (r) => Object.entries(r.heights ?? {}) },
  { key: 'weight', label: 'Weight class', options: (r) => Object.keys(r.weights ?? {}).map((name) => [name, name]) },
  { key: 'skin', label: 'Skin tone', options: (r) => Object.entries(r.skins ?? {}), swatch: true },
  { key: 'shorts', label: 'Shorts / outfit', options: (r) => Object.entries(r.colors ?? {}), swatch: true },
  { key: 'gloves', label: 'Gloves', options: (r) => Object.entries(r.colors ?? {}), swatch: true },
];

// The rules a host can set, in the order shown.
const RULES = [
  { key: 'arena', label: 'Arena' },
  { key: 'ruleset', label: 'Ruleset' },
  { key: 'rounds', label: 'Rounds', sorted: true },
  { key: 'weightClass', label: 'Weight class' },
  { key: 'walkouts', label: 'Walkouts', toggle: true },
];

const COLOUR = /^#[0-9a-f]{3,8}$/i;
const COPIED_MS = 1600;
const TICK_MS = 250;
// How long the body sliders rest after a key step or a release before the
// shape is sent. Held arrow keys repeat faster than this.
const SHAPE_SEND_MS = 250;

// Each lobby on the page gets its own number so ids never clash.
let lobbyCount = 0;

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

// Writers that touch the DOM only when the value really changes, so a render
// with nothing new costs a few comparisons and no layout.
function setText(node, text) {
  const value = text ?? '';
  if (node.textContent !== value) node.textContent = value;
}

function setHidden(node, hidden) {
  if (node.hidden !== Boolean(hidden)) node.hidden = Boolean(hidden);
}

function setAttr(node, name, value) {
  if (value === null || value === undefined || value === false) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  } else if (node.getAttribute(name) !== String(value)) {
    node.setAttribute(name, String(value));
  }
}

function setData(node, name, value) {
  if (node.dataset[name] !== value) node.dataset[name] = value;
}

// The pickers to build: the ones the roster lists in `pickers` (all six when
// it lists none), minus any whose option list is empty.
function pickersFor(roster) {
  const wanted = Array.isArray(roster.pickers) ? new Set(roster.pickers) : null;
  return PICKERS
    .filter((picker) => !wanted || wanted.has(picker.key))
    .map((picker) => ({ ...picker, list: picker.options(roster) }))
    .filter((picker) => picker.list.length > 0);
}

// A rule option's id and the words for it. Rule lists hold { id, label }
// objects, except walkouts, which holds plain true and false, and rounds,
// which holds plain numbers.
const optionId = (option) => (typeof option === 'object' ? option.id : option);
function optionLabel(key, value, rulesOptions) {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (key === 'rounds' && Number.isInteger(value)) {
    return `${value} round${value === 1 ? '' : 's'} of ${ROUND_SECONDS} s`;
  }
  const found = (rulesOptions[key] ?? []).find((option) => optionId(option) === value);
  return found && typeof found === 'object' ? found.label : String(value ?? '');
}

function pingQuality(ms) {
  if (ms < 80) return 'Good';
  if (ms < 160) return 'Fair';
  return 'Poor';
}

const sameChoice = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Keys on a Mac say Cmd, everywhere else Ctrl.
function copyKeys() {
  const platform = globalThis.navigator?.userAgentData?.platform ?? globalThis.navigator?.platform ?? '';
  return /mac|iphone|ipad/i.test(platform) ? 'Cmd+C' : 'Ctrl+C';
}

export function createLobby(parent, {
  roster = {},
  rulesOptions = RULE_OPTIONS,
  graceSeconds = RECONNECT_GRACE_SECONDS,
  now = () => Date.now(),
  onFighterChange, onReadyChange, onRulesChange, onStart, onLeave, onPractice,
} = {}) {
  const uid = `cr-lobby-${++lobbyCount}`;
  const channels = {
    fighterChange: channel(),
    readyChange: channel(),
    rulesChange: channel(),
    start: channel(),
    leave: channel(),
    practice: channel(),
  };
  for (const [name, cb] of Object.entries({
    fighterChange: onFighterChange,
    readyChange: onReadyChange,
    rulesChange: onRulesChange,
    start: onStart,
    leave: onLeave,
    practice: onPractice,
  })) if (cb) channels[name].add(cb);

  const pickers = pickersFor(roster);
  const shapeKeys = shapeKeysFor(roster.shape);
  const modelNames = new Map(PICKERS[0].options(roster).map(([text, value]) => [String(value), text]));
  const heightNames = new Map(Object.entries(roster.heights ?? {}).map(([text, value]) => [String(value), text]));
  const colourNames = new Map(Object.entries(roster.colors ?? {}).map(([text, value]) => [String(value).toLowerCase(), text]));

  const element = el('div', 'cr-lobby');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-title`);

  const panel = el('div', 'cr-lobby-panel');

  // ---- Header: the code and how to share it ----

  const head = el('header', 'cr-lobby-head');
  const headText = el('div', 'cr-lobby-head-text');
  const kicker = el('p', 'cr-lobby-kicker', 'Private match');
  const title = el('h2', 'cr-lobby-title');
  title.id = `${uid}-title`;
  // Focus can land here when the lobby opens on a small screen (see show()).
  title.tabIndex = -1;
  title.append(el('span', 'cr-lobby-title-label', 'Room code'));
  // Big and spaced for the eye; read one character at a time to a screen
  // reader, which would otherwise try to say 'ABC234' as a word.
  const codeShown = el('span', 'cr-lobby-code');
  codeShown.setAttribute('aria-hidden', 'true');
  const codeSpoken = el('span', 'cr-visually-hidden');
  title.append(codeShown, codeSpoken);
  const meta = el('p', 'cr-lobby-meta');
  const hostBadge = el('span', 'cr-lobby-badge cr-lobby-host-badge');
  const expiry = el('span', 'cr-lobby-expiry');
  meta.append(hostBadge, expiry);
  headText.append(kicker, title, meta);

  const share = el('div', 'cr-lobby-share');
  const copyCodeButton = button('cr-lobby-copy', 'Copy code');
  const copyLinkButton = button('cr-lobby-copy', 'Copy invite link');
  share.append(copyCodeButton, copyLinkButton);

  // Shown only when the browser will not let the page copy: the text sits
  // selected in a read-only field so the player can copy it themselves.
  const fallback = el('div', 'cr-lobby-copy-fallback');
  fallback.hidden = true;
  const fallbackLabel = el('label', 'cr-lobby-copy-label');
  fallbackLabel.htmlFor = `${uid}-copy`;
  const fallbackInput = el('input', 'cr-lobby-copy-input');
  fallbackInput.id = `${uid}-copy`;
  fallbackInput.type = 'text';
  fallbackInput.readOnly = true;
  fallback.append(fallbackLabel, fallbackInput);

  head.append(headText, share, fallback);

  // ---- Lines that come and go ----

  const banner = el('p', 'cr-lobby-banner');
  banner.hidden = true;
  // The latest room notice stays in view; the live region below speaks it.
  const notice = el('p', 'cr-lobby-notice');
  notice.hidden = true;

  // ---- Corner cards ----

  const cards = el('div', 'cr-lobby-cards');

  function buildCard(corner) {
    const card = el('section', `cr-lobby-card cr-lobby-card-${corner}`);
    const cardHead = el('div', 'cr-lobby-card-head');
    const heading = el('h3', 'cr-lobby-card-title');
    heading.id = `${uid}-${corner}`;
    card.setAttribute('aria-labelledby', heading.id);
    const name = el('span', 'cr-lobby-name');
    heading.append(el('span', `cr-corner-tag cr-${corner}`, `${CORNER_NAMES[corner]} corner`), name);
    const badges = el('span', 'cr-lobby-badges');
    const you = el('span', 'cr-lobby-badge', 'You');
    const host = el('span', 'cr-lobby-badge', 'Host');
    const practice = el('span', 'cr-lobby-badge', 'Practice');
    badges.append(you, host, practice);
    cardHead.append(heading, badges);

    // Filled seat.
    const body = el('div', 'cr-lobby-card-body');
    const states = el('ul', 'cr-lobby-states');
    const ready = el('li', 'cr-lobby-state cr-lobby-ready');
    const readyIcon = el('span', 'cr-lobby-icon');
    readyIcon.setAttribute('aria-hidden', 'true');
    const readyText = el('span', 'cr-lobby-state-text');
    ready.append(readyIcon, readyText);
    const link = el('li', 'cr-lobby-state cr-lobby-link');
    const linkIcon = el('span', 'cr-lobby-icon');
    linkIcon.setAttribute('aria-hidden', 'true');
    const linkText = el('span', 'cr-lobby-state-text');
    link.append(linkIcon, linkText);
    const ping = el('li', 'cr-lobby-state cr-lobby-ping');
    states.append(ready, link, ping);

    const summary = el('dl', 'cr-lobby-summary');
    const rows = {};
    for (const [key, label] of [['model', 'Fighter'], ['weight', 'Weight class'], ['height', 'Height'], ['body', 'Body'], ['shorts', 'Shorts']]) {
      const row = el('div', 'cr-lobby-summary-row');
      const value = el('dd', 'cr-lobby-summary-value');
      const swatch = key === 'shorts' ? el('span', 'cr-lobby-swatch') : null;
      const valueText = el('span');
      if (swatch) {
        swatch.setAttribute('aria-hidden', 'true');
        value.append(swatch);
      }
      value.append(valueText);
      row.append(el('dt', 'cr-lobby-summary-label', label), value);
      summary.append(row);
      rows[key] = { row, valueText, swatch };
    }
    const noFighter = el('p', 'cr-lobby-dim', 'No fighter chosen yet.');
    const slot = el('div', 'cr-lobby-editor-slot');
    body.append(states, summary, noFighter, slot);

    // Empty seat.
    const empty = el('div', 'cr-lobby-empty');
    const emptyTitle = el('p', 'cr-lobby-empty-title', 'Waiting for opponent');
    const emptyHint = el('p', 'cr-lobby-dim');
    const practiceSlot = el('div', 'cr-lobby-practice-slot');
    empty.append(emptyTitle, emptyHint, practiceSlot);

    card.append(cardHead, body, empty);
    return {
      card, name, you, host, practice, body, ready, readyText, readyIcon, link, linkText, linkIcon, ping,
      summary, rows, noFighter, slot, empty, emptyHint, practiceSlot,
    };
  }

  const cardRefs = {};
  for (const corner of CORNERS) {
    cardRefs[corner] = buildCard(corner);
    cards.append(cardRefs[corner].card);
    if (corner === 'red') {
      const versus = el('div', 'cr-lobby-versus', 'VS');
      versus.setAttribute('aria-hidden', 'true');
      cards.append(versus);
    }
  }

  const practiceButton = button('cr-lobby-practice', 'Add practice partner');
  const practiceHint = el('p', 'cr-lobby-dim cr-lobby-practice-hint',
    'Test mode only: a CPU stand-in takes the seat so you can try the room alone.');
  practiceHint.id = `${uid}-practice-hint`;
  practiceButton.setAttribute('aria-describedby', practiceHint.id);

  // ---- The local player's fighter pickers ----

  const editor = el('fieldset', 'cr-lobby-editor');
  const legend = el('legend', 'cr-lobby-editor-legend', 'Your fighter');
  const fields = el('div', 'cr-lobby-fields');
  const selects = {};
  for (const picker of pickers) {
    const id = `${uid}-pick-${picker.key}`;
    const field = el('div', 'cr-lobby-field');
    const label = el('label', 'cr-lobby-field-label', picker.label);
    label.htmlFor = id;
    const select = el('select', 'cr-select cr-lobby-select');
    select.id = id;
    select.name = picker.key;
    for (const [text, value] of picker.list) select.add(new Option(text, String(value)));
    if (picker.swatch) {
      const swatch = el('span', 'cr-lobby-swatch');
      swatch.setAttribute('aria-hidden', 'true');
      label.prepend(swatch);
      select.paint = () => { swatch.style.backgroundColor = COLOUR.test(select.value) ? select.value : 'transparent'; };
    }
    field.append(label, select);
    fields.append(field);
    selects[picker.key] = select;
  }
  // The body sliders, the same section as in the setup menu. Every send is a
  // whole fighter command and clears ready, so nothing is sent while a slider
  // moves: a release or a key step waits SHAPE_SEND_MS, and only the shape the
  // sliders rest on is sent. Presets and Reset send at once, and so does
  // leaving the section with a send still waiting.
  const body = shapeKeys.length > 0 ? createBodySection({
    idPrefix: `${uid}-body`,
    cornerLabel: 'Your',
    keys: shapeKeys,
    onChange: (shape, { slider } = {}) => (slider ? queueShape() : sendShape()),
  }) : null;
  // True between a drag's first 'input' and its 'change', so a snapshot that
  // arrives meanwhile does not pull the slider out from under the pointer.
  let bodyDragging = false;
  let shapeTimer = 0;  // a shape send waiting for the sliders to rest
  if (body) {
    body.element.addEventListener('input', () => { bodyDragging = true; });
    // A drag that ends where it started sends no 'change', so letting go or
    // leaving the slider also ends it.
    for (const type of ['change', 'pointerup', 'focusout']) {
      body.element.addEventListener(type, () => { bodyDragging = false; });
    }
    body.element.addEventListener('focusout', (event) => {
      if (!body.element.contains(event.relatedTarget)) flushShape();
    });
  }
  const hasEditor = pickers.length > 0 || Boolean(body);
  // What is wrong with the fighter under this room's rules, if anything.
  const problems = el('p', 'cr-lobby-problems');
  problems.id = `${uid}-problems`;
  problems.hidden = true;
  editor.append(legend, fields);
  if (body) editor.append(body.element);
  editor.append(problems);
  editor.hidden = !hasEditor;

  // ---- Rules ----

  const rulesSection = el('section', 'cr-lobby-rules');
  rulesSection.setAttribute('aria-labelledby', `${uid}-rules`);
  const rulesTitle = el('h3', 'cr-lobby-section-title', 'Rules');
  rulesTitle.id = `${uid}-rules`;
  const rulesList = el('div', 'cr-lobby-rule-list');
  const ruleRefs = {};
  for (const rule of RULES) {
    const row = el('div', 'cr-lobby-rule');
    const id = `${uid}-rule-${rule.key}`;
    const label = el('label', 'cr-lobby-rule-label', rule.label);
    label.htmlFor = id;
    label.id = `${id}-label`;
    // The host's control and the guest's read-only text; one is hidden.
    let control;
    if (rule.toggle) {
      control = el('button', 'cr-switch cr-lobby-switch');
      control.type = 'button';
      control.setAttribute('role', 'switch');
      control.setAttribute('aria-checked', 'false');
    } else {
      control = el('select', 'cr-select cr-lobby-select');
      // Rounds read 1, 3, 5 in the list, whichever is the default.
      const list = [...(rulesOptions[rule.key] ?? [])];
      if (rule.sorted) list.sort((a, b) => optionId(a) - optionId(b));
      for (const option of list) {
        control.add(new Option(optionLabel(rule.key, optionId(option), rulesOptions), String(optionId(option))));
      }
    }
    control.id = id;
    const text = el('span', 'cr-lobby-rule-value');
    row.append(label, control, text);
    rulesList.append(row);
    ruleRefs[rule.key] = { row, label, control, text };
  }
  const rulesNote = el('p', 'cr-lobby-dim', "Changing a rule clears both players' ready.");
  const rulesWho = el('p', 'cr-lobby-dim');
  rulesSection.append(rulesTitle, rulesList, rulesWho, rulesNote);

  // ---- Actions ----

  const actions = el('section', 'cr-lobby-actions');
  actions.setAttribute('aria-label', 'Match');
  const buttons = el('div', 'cr-lobby-buttons');
  const readyButton = button('cr-lobby-ready-button', 'Ready up');
  const startButton = button('cr-btn-primary cr-lobby-start', 'Start fight');
  buttons.append(readyButton, startButton);
  const readyReason = el('p', 'cr-lobby-reason');
  readyReason.id = `${uid}-ready-reason`;
  readyReason.hidden = true;
  const startReason = el('p', 'cr-lobby-reason');
  startReason.id = `${uid}-start-reason`;
  readyButton.setAttribute('aria-describedby', readyReason.id);
  startButton.setAttribute('aria-describedby', startReason.id);
  const errorText = el('p', 'cr-lobby-error');
  errorText.setAttribute('role', 'alert');
  errorText.hidden = true;
  const leaveButton = button('cr-btn-quiet cr-lobby-leave', 'Leave room');
  actions.append(buttons, readyReason, startReason, errorText, leaveButton);

  // Actions first, in the page and on screen, so the Tab order and the
  // visual order agree at every width (lobby.css puts them on the left).
  const bottom = el('div', 'cr-lobby-bottom');
  bottom.append(actions, rulesSection);

  const footer = el('p', 'cr-lobby-footer', HONESTY_LINE);

  // One polite live region for everything the lobby says on its own. It sits
  // beside the panel so it is in the accessibility tree before it speaks.
  const live = el('p', 'cr-visually-hidden');
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('aria-atomic', 'true');

  // The honesty line sits under the code, where it is seen without
  // scrolling on any screen, rather than at the bottom of the panel.
  panel.append(head, footer, banner, notice, cards, bottom);
  element.append(panel);
  parent.append(element, live);

  // ---- State ----

  let room = null;            // the last room rendered
  let view = { selfId: null, practiceAvailable: false };
  let busy = null;
  let pendingFighter = null;  // sent to the service, not yet seen in a snapshot
  let fighterRuns = 0;        // fighter commands that are not answered yet
  let pendingRules = {};
  let tickTimer = 0;
  let announceTimer = 0;
  const copiedTimers = new Map();

  const self = () => room?.members?.find((m) => m.id === view.selfId) ?? null;
  const opponentOf = (r) => r?.members?.find((m) => m.id !== view.selfId) ?? null;
  const locked = () => !room || room.status !== 'lobby';

  function emit(name, ...args) {
    setError('');
    channels[name].emit(...args);
  }

  // ---- Fighter and rules input ----

  function myFighter() {
    const me = self();
    if (!me) return null;
    const index = Math.max(0, CORNERS.indexOf(me.corner));
    return pendingFighter ?? me.fighter ?? roster.defaults?.[index] ?? null;
  }

  for (const [key, select] of Object.entries(selects)) {
    select.addEventListener('change', () => {
      if (select.paint) select.paint();
      if (locked() || !self()) return;
      const choice = { ...(myFighter() ?? {}) };
      for (const [k, s] of Object.entries(selects)) choice[k] = s.value;
      choice[key] = select.value;
      // A shape still waiting goes with this command rather than after it.
      if (shapeTimer) {
        cancelShape();
        const shape = body.get();
        saveShape('online', shape);
        choice.shape = shape ?? undefined;
      }
      pendingFighter = choice;
      emit('fighterChange', choice);
      update();
    });
  }

  function cancelShape() {
    clearTimeout(shapeTimer);
    shapeTimer = 0;
  }

  // Waits again while another slider is being dragged, so a half-dragged
  // value is never sent.
  function queueShape() {
    clearTimeout(shapeTimer);
    shapeTimer = setTimeout(() => (bodyDragging ? queueShape() : sendShape()), SHAPE_SEND_MS);
  }

  function flushShape() {
    if (shapeTimer) sendShape();
  }

  // The shape the sliders show now. `shape` is always in the choice,
  // undefined for the stock body, so the pending check in render() compares
  // it too.
  function sendShape() {
    cancelShape();
    if (!body || locked() || !self()) return;
    const shape = body.get();
    saveShape('online', shape);
    const choice = { ...(myFighter() ?? {}), shape: shape ?? undefined };
    pendingFighter = choice;
    emit('fighterChange', choice);
    update();
  }

  for (const rule of RULES) {
    const { control } = ruleRefs[rule.key];
    const send = (value) => {
      if (locked() || room.hostId !== view.selfId) return;
      pendingRules = { ...pendingRules, [rule.key]: value };
      emit('rulesChange', { [rule.key]: value });
      update();
    };
    if (rule.toggle) {
      control.addEventListener('click', () => send(control.getAttribute('aria-checked') !== 'true'));
    } else {
      // The option's own id, so a number stays a number.
      control.addEventListener('change', () => {
        const picked = (rulesOptions[rule.key] ?? []).find((option) => String(optionId(option)) === control.value);
        send(picked === undefined ? control.value : optionId(picked));
      });
    }
  }

  // ---- Buttons ----

  // aria-disabled rather than disabled, so a focused button keeps focus when
  // it locks; clicks on it are ignored here instead.
  const usable = (node) => !element.hidden && node.getAttribute('aria-disabled') !== 'true';

  readyButton.addEventListener('click', () => {
    const me = self();
    if (!usable(readyButton) || busy || !me) return;
    emit('readyChange', !me.ready);
  });
  startButton.addEventListener('click', () => {
    if (!usable(startButton) || busy) return;
    emit('start', startButton);
  });
  practiceButton.addEventListener('click', () => {
    if (!usable(practiceButton) || busy) return;
    emit('practice', practiceButton);
  });
  function back() {
    if (element.hidden || busy === 'leave') return;
    channels.leave.emit(leaveButton);
  }
  leaveButton.addEventListener('click', back);

  // ---- Copying ----

  function flashCopied(node, label) {
    clearTimeout(copiedTimers.get(node));
    node.textContent = 'Copied';
    copiedTimers.set(node, setTimeout(() => { node.textContent = label; }, COPIED_MS));
  }

  async function copy(node, label, what, text) {
    if (!text) return;
    let copied = false;
    try {
      if (globalThis.navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      // Blocked (no permission, not a secure page): fall back below.
    }
    if (copied) {
      fallback.hidden = true;
      flashCopied(node, label);
      announce(`${what} copied.`);
      return;
    }
    fallbackLabel.textContent = `Press ${copyKeys()} to copy the ${what.toLowerCase()}`;
    fallbackInput.value = text;
    fallback.hidden = false;
    fallbackInput.focus({ preventScroll: true });
    fallbackInput.select();
  }

  copyCodeButton.addEventListener('click', () => copy(copyCodeButton, 'Copy code', 'Room code', room?.code));
  copyLinkButton.addEventListener('click', () => copy(copyLinkButton, 'Copy invite link', 'Invite link', room?.code ? inviteLink(room.code) : ''));

  // Typing a letter in a picker jumps to the option that starts with it. Keep
  // those key presses inside the lobby so the page does not also treat them
  // as its own shortcut keys. Escape, Enter, Tab and the arrows pass through.
  element.addEventListener('keydown', (event) => {
    const typing = typeof event.key === 'string' && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (typing && (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement)) {
      event.stopPropagation();
    }
  });

  // The page has a "tap anywhere" handler; a tap on the lobby must not reach it.
  element.addEventListener('pointerdown', (event) => event.stopPropagation());

  // ---- Speaking ----

  function announce(message) {
    if (!message) return;
    clearTimeout(announceTimer);
    // Emptying the region first and filling it a moment later makes screen
    // readers speak it even when the text is the same as last time.
    live.textContent = '';
    announceTimer = setTimeout(() => { live.textContent = message; }, 60);
  }

  // A room notice is written for every member alike ('Kai joined the blue
  // corner.'). For the player it names, it reads in the second person.
  function inMyWords(text, r) {
    const me = r?.members?.find((m) => m.id === view.selfId);
    if (!me?.displayName || typeof text !== 'string') return text;
    const name = me.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const start = '(^|[.!?] )';
    return text
      .replace(new RegExp(`${start}${name} is now the host\\.`, 'g'), '$1You are now the host.')
      .replace(new RegExp(`${start}${name} is back\\.`, 'g'), '$1You are back.')
      .replace(new RegExp(`${start}${name} wins `, 'g'), '$1You win ')
      .replace(new RegExp(`${start}${name} (joined|left|lost|took|did) `, 'g'), '$1You $2 ')
      .replace(new RegExp(`on ${name}'s screen`, 'g'), 'on your screen');
  }

  // True when the node is inside the lobby's visible scroll area.
  function isOnScreen(node) {
    const box = node.getBoundingClientRect();
    const area = element.getBoundingClientRect();
    return box.height > 0 && box.top >= area.top && box.bottom <= Math.min(area.bottom, window.innerHeight);
  }

  // What changed between two snapshots of the same room that a player who
  // cannot see the screen needs to hear. Room notices come from the service
  // and already cover leaving, reconnecting and host changes, so those are
  // only worked out here when the room gave no notice.
  function changes(before, after) {
    if (!before || before.code !== after.code) return '';
    const lines = [];
    const hasNotice = Boolean(after.notice) && after.notice !== before.notice;
    if (hasNotice) lines.push(inMyWords(after.notice, after));

    const was = opponentOf(before);
    const is = opponentOf(after);
    const rulesChanged = JSON.stringify(before.rules) !== JSON.stringify(after.rules);

    // The room's own notice already says who joined or left.
    const joined = Boolean(is) && (!was || was.id !== is.id);
    if (joined && !hasNotice) {
      lines.push(`${is.displayName} joined the ${CORNER_NAMES[is.corner] ?? ''} corner.`);
    } else if (!joined && was && !is && !hasNotice) {
      lines.push(`${was.displayName} left.`);
    }
    if (rulesChanged && after.hostId !== view.selfId) {
      const changed = RULES.filter((rule) => before.rules?.[rule.key] !== after.rules?.[rule.key])
        .map((rule) => `${rule.label} is now ${optionLabel(rule.key, after.rules[rule.key], rulesOptions)}.`);
      lines.push(`The host changed the rules. ${changed.join(' ')} Ready was cleared.`);
    }
    if (was && is && was.id === is.id) {
      if (!was.ready && is.ready) lines.push(`${is.displayName} is ready.`);
      else if (was.ready && !is.ready && !rulesChanged) lines.push(`${is.displayName} is not ready.`);
      if (!hasNotice && was.connection !== is.connection) {
        if (is.connection === 'reconnecting') lines.push(`${is.displayName} lost connection.`);
        else if (is.connection === 'connected') lines.push(`${is.displayName} is back.`);
        else lines.push(`${is.displayName} disconnected.`);
      }
    }
    const meBefore = before.members?.find((m) => m.id === view.selfId);
    const meAfter = after.members?.find((m) => m.id === view.selfId);
    if (meBefore && meAfter && meBefore.ready && !meAfter.ready && rulesChanged && after.hostId === view.selfId) {
      lines.push('Ready was cleared for both players.');
    }
    if (!hasNotice && before.hostId !== view.selfId && after.hostId === view.selfId) lines.push('You are now the host.');
    if (before.match?.status !== 'loading' && after.match?.status === 'loading') lines.push('Loading fight.');
    return lines.join(' ');
  }

  // ---- Rendering ----

  function connectionLine(member) {
    if (member.connection === 'connected') return 'Connected';
    if (member.connection === 'reconnecting') {
      const left = Number.isFinite(member.graceEndsAt)
        ? Math.max(0, Math.ceil((member.graceEndsAt - now()) / 1000))
        : graceSeconds;
      const stake = room?.match?.status === 'loading' ? 'the match is cancelled'
        : room?.match?.status === 'active' ? 'the fight is forfeited'
          : 'removed';
      return `Reconnecting: back in ${left} s or ${stake}`;
    }
    return 'Disconnected';
  }

  function updateCard(corner) {
    const refs = cardRefs[corner];
    const member = room.members?.find((m) => m.corner === corner) ?? null;
    const isSelf = Boolean(member) && member.id === view.selfId;
    setData(refs.card, 'state', member ? 'filled' : 'empty');
    setHidden(refs.body, !member);
    setHidden(refs.empty, Boolean(member));

    if (!member) {
      setText(refs.name, 'Open seat');
      for (const badge of [refs.you, refs.host, refs.practice]) setHidden(badge, true);
      const minutes = Math.max(1, Math.round(((room.expiresAt ?? 0) - now()) / 60000));
      setText(refs.emptyHint, Number.isFinite(minutes) && room.expiresAt
        ? `Share the code ${room.code} or the invite link. The code works for about ${minutes} more minutes.`
        : `Share the code ${room.code} or the invite link.`);
      const showPractice = view.practiceAvailable && !locked();
      if (showPractice && practiceButton.parentNode !== refs.practiceSlot) {
        refs.practiceSlot.append(practiceButton, practiceHint);
      }
      setHidden(refs.practiceSlot, !showPractice);
      return;
    }

    setText(refs.name, member.displayName);
    setHidden(refs.you, !isSelf);
    setHidden(refs.host, member.id !== room.hostId);
    setHidden(refs.practice, !member.isPractice);

    setData(refs.ready, 'ready', member.ready ? 'true' : 'false');
    setText(refs.readyIcon, member.ready ? '✓' : '○');
    setText(refs.readyText, member.ready ? 'READY' : 'NOT READY');

    setData(refs.link, 'connection', member.connection ?? 'connected');
    setText(refs.linkIcon, member.connection === 'connected' ? '●' : member.connection === 'reconnecting' ? '↻' : '✕');
    setText(refs.linkText, connectionLine(member));

    const pingKnown = Number.isFinite(member.pingMs) && member.connection === 'connected' && !member.isPractice;
    setHidden(refs.ping, !pingKnown);
    if (pingKnown) {
      const ms = Math.round(member.pingMs);
      setText(refs.ping, `Ping ${ms} ms, ${pingQuality(ms)}`);
      setData(refs.ping, 'quality', pingQuality(ms).toLowerCase());
    }

    const fighter = isSelf ? myFighter() : member.fighter;
    // The local player's pickers already say all of this, so their card
    // shows the summary only when there are no pickers.
    const editing = isSelf && hasEditor;
    setHidden(refs.summary, !fighter || editing);
    setHidden(refs.noFighter, Boolean(fighter));
    if (fighter) {
      const values = {
        model: fighter.model === undefined ? '' : (modelNames.get(String(fighter.model)) ?? String(fighter.model)),
        weight: fighter.weight ?? '',
        height: fighter.height === undefined ? '' : (heightNames.get(String(fighter.height)) ?? `${fighter.height} m`),
        shorts: fighter.shorts === undefined ? '' : (colourNames.get(String(fighter.shorts).toLowerCase()) ?? String(fighter.shorts)),
        // Only when this module has body sliders; any shape is ignored otherwise.
        body: shapeKeys.length > 0 ? shapeName(fighter.shape, shapeKeys) : '',
      };
      for (const [key, { row, valueText, swatch }] of Object.entries(refs.rows)) {
        setHidden(row, !values[key]);
        setText(valueText, values[key]);
        if (swatch) {
          const paint = COLOUR.test(fighter.shorts ?? '') ? fighter.shorts : 'transparent';
          if (swatch.dataset.colour !== paint) {
            swatch.dataset.colour = paint;
            swatch.style.backgroundColor = paint;
          }
        }
      }
    }

    // The pickers live on the local player's card. They only move when the
    // player's corner changes, which is never during one room.
    if (isSelf && editor.parentNode !== refs.slot) {
      const hadFocus = editor.contains(document.activeElement) ? document.activeElement : null;
      refs.slot.append(editor);
      if (hadFocus) hadFocus.focus({ preventScroll: true });
    }
  }

  function updateEditor(me, fighterProblems) {
    if (!me) {
      setHidden(editor, true);
      return;
    }
    setHidden(editor, !hasEditor);
    const fighter = myFighter() ?? {};
    for (const [key, select] of Object.entries(selects)) {
      // While a change is on its way the player's own pick stands; the
      // snapshot catches up a moment later.
      const wanted = fighter[key] === undefined ? null : String(fighter[key]);
      if (pendingFighter === null && wanted !== null && select.value !== wanted
        && [...select.options].some((option) => option.value === wanted)) {
        select.value = wanted;
      }
      if (select.paint) select.paint();
      if (select.disabled !== locked()) select.disabled = locked();
    }
    if (body) {
      // Not while the player is moving a slider, a send waits, or a fighter
      // command is out: the room still holds an older shape then, and the
      // answer to an earlier command would pull the sliders back.
      const held = bodyDragging || shapeTimer !== 0 || busy === 'fighter';
      if (pendingFighter === null && !held) body.set(fighter.shape);
      body.setDisabled(locked());
    }
    setAttr(editor, 'aria-busy', busy === 'fighter' ? 'true' : null);
    const invalid = fighterProblems.length > 0;
    setHidden(problems, !invalid);
    setText(problems, invalid ? `Not allowed in this room: ${fighterProblems.join(' ')}` : '');
    setData(editor, 'invalid', invalid ? 'true' : 'false');
    for (const select of Object.values(selects)) setAttr(select, 'aria-describedby', invalid ? problems.id : null);
  }

  function updateRules(isHost) {
    const rules = { ...(room.rules ?? {}), ...pendingRules };
    for (const rule of RULES) {
      const { row, label, control, text } = ruleRefs[rule.key];
      const value = rules[rule.key];
      setHidden(control, !isHost);
      setHidden(text, isHost);
      // A guest sees text, not a control, so the label cannot point at the
      // hidden control; the row becomes a named group holding the value.
      if (isHost && label.htmlFor !== control.id) label.htmlFor = control.id;
      if (!isHost && label.hasAttribute('for')) label.removeAttribute('for');
      setAttr(row, 'role', isHost ? null : 'group');
      setAttr(row, 'aria-labelledby', isHost ? null : label.id);
      setText(text, optionLabel(rule.key, value, rulesOptions));
      if (rule.toggle) {
        setAttr(control, 'aria-checked', value ? 'true' : 'false');
      } else if (!(rule.key in pendingRules) && control.value !== String(value)) {
        control.value = String(value);
      }
      if (control.disabled !== locked()) control.disabled = locked();
    }
    setAttr(rulesSection, 'aria-busy', busy === 'rules' ? 'true' : null);
    setText(rulesWho, isHost ? 'You are the host: you set the rules.' : 'Only the host can change the rules.');
  }

  // True when the only thing wrong is that the two weight classes differ
  // under 'Same weight class'. Neither player is at fault for that, so it is
  // worded for both instead of as 'your fighter is not allowed'.
  function weightsDiffer(me, opponent, fighterProblems) {
    if (!opponent?.fighter?.weight || fighterProblems.length === 0) return false;
    return checkFighter(myFighter(), room.rules, roster, null).length === 0;
  }

  function startBlocker(me, opponent, fighterProblems) {
    if (room.status === 'closed') return 'This room is closed';
    if (locked()) return 'The fight is loading';
    if (!opponent) return 'Waiting for opponent';
    if (opponent.connection !== 'connected') return 'Opponent reconnecting';
    // A fighter the rules do not allow blocks the fight whoever is ready, so
    // it is named first rather than hidden behind 'Ready up first'.
    if (weightsDiffer(me, opponent, fighterProblems)) return 'Both fighters must be in the same weight class';
    if (fighterProblems.length > 0) return 'Your fighter is not allowed by the rules';
    if (checkFighter(opponent.fighter, room.rules, roster, me.fighter).length > 0) return "Opponent's fighter is not allowed by the rules";
    if (!me.ready && !opponent.ready) return 'Both fighters must be ready';
    if (!me.ready) return 'Ready up first';
    if (!opponent.ready) return 'Opponent not ready';
    return null;
  }

  function updateActions(me, opponent, isHost, fighterProblems) {
    setHidden(readyButton, !me);
    if (me) {
      const blockedByFighter = !me.ready && fighterProblems.length > 0;
      // Once the match is under way readiness cannot change, so the button
      // just says Ready instead of offering to cancel.
      setText(readyButton, locked() ? 'Ready' : me.ready ? 'Cancel ready' : 'Ready up');
      readyButton.classList.toggle('is-ready', me.ready);
      setAttr(readyButton, 'aria-disabled', locked() || blockedByFighter || (busy && busy !== 'ready') ? 'true' : null);
      setAttr(readyButton, 'aria-busy', busy === 'ready' ? 'true' : null);
      setHidden(readyReason, !blockedByFighter);
      let why = '';
      if (blockedByFighter) {
        why = weightsDiffer(me, opponent, fighterProblems)
          ? `Both fighters must pick the same weight class to ready up. ${opponent.displayName} is ${opponent.fighter.weight}.`
          : 'Change your fighter to ready up: it is not allowed in this room.';
      }
      setText(readyReason, why);
    }

    setHidden(startButton, !isHost || !me);
    let reasonText;
    if (isHost && me) {
      const blocker = startBlocker(me, opponent, fighterProblems);
      setAttr(startButton, 'aria-disabled', blocker || (busy && busy !== 'start') ? 'true' : null);
      setAttr(startButton, 'aria-busy', busy === 'start' ? 'true' : null);
      reasonText = blocker ?? 'Both fighters ready. Start when you are set.';
      setData(startReason, 'ok', blocker ? 'false' : 'true');
    } else if (me) {
      const bothReady = opponent && me.ready && opponent.ready;
      reasonText = locked() ? 'The fight is loading.'
        : bothReady ? 'Both ready. Waiting for the host to start the fight.'
          : 'The host starts the fight when both fighters are ready.';
      setData(startReason, 'ok', bothReady ? 'true' : 'false');
    } else {
      reasonText = 'You are not in this room any more.';
      setData(startReason, 'ok', 'false');
    }
    setText(startReason, reasonText);

    setAttr(practiceButton, 'aria-busy', busy === 'practice' ? 'true' : null);
    setAttr(practiceButton, 'aria-disabled', busy ? 'true' : null);
    setAttr(leaveButton, 'aria-busy', busy === 'leave' ? 'true' : null);
    setAttr(leaveButton, 'aria-disabled', busy === 'leave' ? 'true' : null);
    setText(leaveButton, room.status === 'closed' ? 'Back' : 'Leave room');
  }

  function updateBanner() {
    const match = room.match;
    let text = '';
    if (room.status === 'closed') {
      text = 'This room is closed.';
    } else if (room.status === 'match' && match?.status === 'loading') {
      const waiting = (room.members ?? []).filter((m) => !m.loaded)
        .map((m) => (m.id === view.selfId ? 'you' : m.displayName));
      text = waiting.length > 0 ? `Loading fight... (waiting for ${waiting.join(' and ')})` : 'Loading fight...';
    } else if (room.status === 'match' && match?.status === 'active') {
      text = 'The fight is on.';
    }
    setText(banner, text);
    setHidden(banner, !text);
    setData(element, 'stage', room.status === 'match' ? (match?.status ?? 'match') : room.status);
  }

  function updateCountdowns() {
    if (!room) return;
    for (const corner of CORNERS) {
      const member = room.members?.find((m) => m.corner === corner);
      if (member && member.connection === 'reconnecting') setText(cardRefs[corner].linkText, connectionLine(member));
    }
  }

  // The countdown only ticks while someone is reconnecting and the lobby is
  // on screen; every tick rewrites just those lines.
  function syncTicker() {
    const needed = !element.hidden && Boolean(room?.members?.some((m) => m.connection === 'reconnecting'));
    if (needed && !tickTimer) tickTimer = setInterval(updateCountdowns, TICK_MS);
    else if (!needed && tickTimer) {
      clearInterval(tickTimer);
      tickTimer = 0;
    }
  }

  function update() {
    if (!room) return;
    const focused = element.contains(document.activeElement) ? document.activeElement : null;

    const me = self();
    const opponent = opponentOf(room);
    const isHost = Boolean(me) && room.hostId === view.selfId;
    const host = room.members?.find((m) => m.id === room.hostId);

    // Header.
    setText(codeShown, room.code);
    setText(codeSpoken, String(room.code ?? '').split('').join(' '));
    setText(hostBadge, isHost ? 'You are the host' : host ? `Host: ${host.displayName}` : 'No host');
    if (Number.isFinite(room.expiresAt) && expiry.dataset.at !== String(room.expiresAt)) {
      expiry.dataset.at = String(room.expiresAt);
      const time = new Date(room.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      expiry.textContent = `Code works until ${time} if the room goes quiet`;
    }
    setHidden(expiry, !Number.isFinite(room.expiresAt));
    for (const node of [copyCodeButton, copyLinkButton]) setAttr(node, 'aria-disabled', room.status === 'closed' ? 'true' : null);

    updateBanner();
    if (room.notice) setText(notice, inMyWords(room.notice, room));
    setHidden(notice, !notice.textContent);

    const fighterProblems = me ? checkFighter(myFighter(), room.rules, roster, opponent?.fighter ?? null) : [];
    for (const corner of CORNERS) updateCard(corner);
    updateEditor(me, fighterProblems);
    updateRules(isHost);
    updateActions(me, opponent, isHost, fighterProblems);
    syncTicker();

    // A control that just got hidden or disabled would leave keyboard players
    // nowhere; hand focus to Ready, or to Leave when Ready is gone too.
    if (focused && !element.hidden && (!focused.isConnected || focused.disabled || focused.closest('[hidden]'))) {
      (readyButton.hidden ? leaveButton : readyButton).focus({ preventScroll: true });
    }
  }

  function render(next, { selfId = view.selfId, practiceAvailable = false } = {}) {
    if (!next || typeof next !== 'object') return;
    const sameRoom = room && room.code === next.code;
    // A snapshot older than the one shown is stale.
    if (sameRoom && Number(next.revision) < Number(room.revision)) return;
    if (sameRoom && next.revision === room.revision && selfId === view.selfId
      && Boolean(practiceAvailable) === view.practiceAvailable) return;

    const before = room;
    view = { selfId, practiceAvailable: Boolean(practiceAvailable) };
    if (!sameRoom) {
      cancelShape();
      pendingFighter = null;
      pendingRules = {};
      notice.textContent = '';
      fallback.hidden = true;
    }
    room = next;

    // A pending change is settled once the snapshot shows it.
    const me = self();
    if (pendingFighter && me && sameChoice(
      Object.fromEntries(Object.keys(pendingFighter).map((k) => [k, me.fighter?.[k]])), pendingFighter,
    )) pendingFighter = null;
    for (const key of Object.keys(pendingRules)) {
      if (room.rules?.[key] === pendingRules[key]) {
        const { [key]: _, ...rest } = pendingRules;
        pendingRules = rest;
      }
    }

    update();
    if (!element.hidden) announce(changes(before, room));
  }

  function setError(text) {
    const message = text ? String(text) : '';
    setText(errorText, message);
    setHidden(errorText, !message);
    // A failed command means the snapshot is the truth again.
    if (message) {
      pendingFighter = null;
      pendingRules = {};
      update();
    }
  }

  function setBusy(action) {
    const was = busy;
    // Fighter commands can overlap (a guest's go to the host and back while
    // the player keeps choosing), so the lobby stays busy with them until
    // the last one is answered, not the first.
    if (action === 'fighter') fighterRuns += 1;
    else if (!action && was === 'fighter') fighterRuns = Math.max(0, fighterRuns - 1);
    busy = action || (fighterRuns > 0 ? 'fighter' : null);
    element.classList.toggle('is-busy', busy !== null);
    // When a fighter or rules change is answered, show what the room holds.
    if (was === 'fighter' && busy !== 'fighter') pendingFighter = null;
    if (was === 'rules' && busy !== 'rules') pendingRules = {};
    update();
  }

  return {
    element,

    // Shows the lobby with focus on Ready (or Leave when there is no seat).
    // A call while already shown leaves focus where it is.
    show() {
      if (!element.hidden) return;
      element.hidden = false;
      element.scrollTop = 0;
      update();
      syncTicker();
      // Ready is the button the player came for, but on a phone it sits
      // below the code and the cards. There focus starts on the room code
      // heading instead, so it is on screen and a screen reader starts at
      // the top.
      const landing = !readyButton.hidden && room ? readyButton : leaveButton;
      if (isOnScreen(landing)) landing.focus({ preventScroll: true });
      else title.focus({ preventScroll: true });
    },

    hide() {
      if (element.hidden) return;
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
      fallback.hidden = true;
      cancelShape();
      clearTimeout(announceTimer);
      live.textContent = '';
      syncTicker();
    },

    get isOpen() {
      return !element.hidden;
    },

    // The room as last rendered, for the page's own checks.
    get room() {
      return room;
    },

    // render(room, { selfId, practiceAvailable }) on every snapshot.
    render,

    // ('ready' | 'start' | 'leave' | 'fighter' | 'rules' | 'practice') while
    // that command runs; (null) when it is answered.
    setBusy,

    // A failed command in plain words (error.message); an empty text clears it.
    setError,

    // What Escape does here: the same as Leave room (the page confirms).
    back,

    // Stops the countdown and copy timers and removes the lobby from the page.
    dispose() {
      clearInterval(tickTimer);
      tickTimer = 0;
      cancelShape();
      clearTimeout(announceTimer);
      for (const timer of copiedTimers.values()) clearTimeout(timer);
      element.remove();
      live.remove();
    },

    // Each returns a function that removes the listener again.
    onFighterChange: (cb) => channels.fighterChange.add(cb),
    onReadyChange: (cb) => channels.readyChange.add(cb),
    onRulesChange: (cb) => channels.rulesChange.add(cb),
    onStart: (cb) => channels.start.add(cb),
    onLeave: (cb) => channels.leave.add(cb),
    onBack: (cb) => channels.leave.add(cb),
    onPractice: (cb) => channels.practice.add(cb),
  };
}
