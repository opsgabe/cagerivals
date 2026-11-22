// The main menu, in two views inside one element. HOME has the title, a
// one-line matchup, the FIGHT button and the way to everything else (choose
// fighters, arena tour, controls, settings). SETUP has one panel per corner:
// the red corner is the player's own fighter, which is set in the gym's
// Customize tab, so its panel points there; the blue corner (the CPU) has the
// pickers the fight module uses and, when the roster lists body sliders
// (roster.shape), a folded Body section under them. It builds its own
// DOM inside the parent it is given and knows nothing about the 3D scene.
//
//   const menu = createMenu(document.getElementById('ui'), roster);
//   menu.onFight((choices) => startFight(choices));   // choices = [red, blue]
//   menu.setYours(() => choice);                      // the player's own fighter, which is set in Customize (src/ui/look.js)
//   menu.onCustomize((button) => showTab('customize'));
//   menu.onTour(() => showTour());
//   menu.onSettings((button) => settings.open(button));
//   menu.show();                                       // opens on HOME
//   menu.getRounds();                                  // 1, 3 or 5, from SETUP's Rounds picker

import { ROUND_SECONDS, RULE_OPTIONS } from '../services/config.js';
import { cleanShape } from '../shell/fight-contract.js';
import { createBodySection, shapeKeysFor } from './body-sliders.js';
import { loadShape, saveShape } from './fighter-store.js';

const CORNERS = [
  { key: 'red', tag: 'Red', title: 'Red corner', who: 'You' },
  { key: 'blue', tag: 'Blue', title: 'Blue corner', who: 'CPU' },
];

// One entry per picker, in the order they are shown. `options(roster)` returns
// [text, value] pairs. `swatch` pickers hold a colour and show it as a dot.
export const PICKERS = [
  { key: 'model', label: 'Fighter', options: (r) => (r.models ?? []).map((m) => (typeof m === 'string' ? [m, m] : [m.label ?? m.id, m.id])) },
  { key: 'height', label: 'Height', options: (r) => Object.entries(r.heights ?? {}) },
  { key: 'weight', label: 'Weight class', options: (r) => Object.keys(r.weights ?? {}).map((name) => [name, name]) },
  { key: 'skin', label: 'Skin tone', options: (r) => Object.entries(r.skins ?? {}), swatch: true },
  { key: 'shorts', label: 'Shorts / outfit', options: (r) => Object.entries(r.colors ?? {}), swatch: true },
  { key: 'gloves', label: 'Gloves', options: (r) => Object.entries(r.colors ?? {}), swatch: true },
];

// The Rounds picker in SETUP, under the corners: the same choices and
// default as a private room's rules.
const ROUND_CHOICES = RULE_OPTIONS.rounds;

const FIGHT_LABEL = 'Fight';
const TOUR_LABEL = 'Arena tour';
const COLOUR = /^#[0-9a-f]{3,8}$/i;

// Each menu on the page gets its own number so label and select ids never clash.
let menuCount = 0;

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
    get size() {
      return listeners.size;
    },
    // A copy, so a listener that unsubscribes itself does not skip the next one.
    emit(...args) {
      for (const listener of [...listeners]) listener(...args);
    },
  };
}

// The pickers to build: the ones the roster lists in `pickers` (all six when
// it lists none), minus any whose option list is empty, since an empty select
// would only show a blank box.
export function pickersFor(roster) {
  const wanted = Array.isArray(roster.pickers) ? new Set(roster.pickers) : null;
  return PICKERS
    .filter((picker) => !wanted || wanted.has(picker.key))
    .map((picker) => ({ ...picker, list: picker.options(roster) }))
    .filter((picker) => picker.list.length > 0);
}

// The message under a FIGHT button, with an optional Try again. Each view has
// its own so the message always sits beside the button the player can see.
function errorBlock() {
  const box = el('div', 'cr-menu-error');
  box.hidden = true;
  const text = el('p', 'cr-menu-error-text');
  text.setAttribute('role', 'alert');
  const retry = button('cr-menu-retry', 'Try again');
  retry.hidden = true;
  box.append(text, retry);
  return { box, text, retry };
}

export function createMenu(parent, roster) {
  const uid = `cr-menu-${++menuCount}`;
  const fightChannel = channel();
  const tourChannel = channel();
  const settingsChannel = channel();
  const controlsChannel = channel();
  const retryChannel = channel();
  const backChannel = channel();
  const customizeChannel = channel();
  let yours = null; // () => FighterChoice: the player's own fighter, from Customize
  let customizeButton = null;
  const pickers = pickersFor(roster);
  const shapeKeys = shapeKeysFor(roster.shape);
  const selects = [];   // [corner index][picker key] -> <select>, shown pickers only
  const bodies = [];    // [corner index] -> Body section, only when the roster has sliders
  const allSelects = [];
  const actionButtons = [];
  const fightButtons = [];
  const errors = {};

  // Model ids to the names the roster gives them, for the matchup line.
  const modelNames = new Map(PICKERS[0].options(roster).map(([text, value]) => [String(value), text]));

  const element = el('div', 'cr-menu');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-title`);

  // ---- HOME ----

  const home = el('div', 'cr-menu-view cr-menu-home');
  const kicker = el('p', 'cr-menu-kicker');
  kicker.append(el('span', '', 'Fight night'), el('span', 'cr-menu-kicker-mark'), el('span', '', 'Main event'));
  kicker.children[1].setAttribute('aria-hidden', 'true');
  const title = el('h1', 'cr-menu-title', 'CAGE RIVALS');
  title.id = `${uid}-title`;

  // 'RED Male 34 vs BLUE Male 45': the corner is named in text, not only by colour.
  const matchup = el('p', 'cr-menu-matchup');
  const matchupNames = CORNERS.map((corner, index) => {
    const name = el('span', 'cr-menu-matchup-name');
    if (index === 1) matchup.append(el('span', 'cr-menu-matchup-vs', 'vs'));
    matchup.append(el('span', `cr-corner-tag cr-${corner.key}`, corner.tag), name);
    return name;
  });

  const homePrimary = el('div', 'cr-menu-primary');
  const homeFight = button('cr-btn-primary cr-menu-fight', FIGHT_LABEL);
  errors.home = errorBlock();
  homePrimary.append(homeFight, errors.home.box);

  const links = el('div', 'cr-menu-links');
  const chooseButton = button('cr-menu-link', 'Choose fighters');
  const tourButton = button('cr-menu-link', TOUR_LABEL);
  const controlsButton = button('cr-menu-link', 'Controls');
  const settingsButton = button('cr-menu-link', 'Settings');
  // With no pickers at all there is nothing to choose, so SETUP is never offered.
  chooseButton.hidden = pickers.length === 0;
  links.append(chooseButton, tourButton, controlsButton, settingsButton);

  home.append(kicker, title, matchup, homePrimary, links);

  // ---- SETUP ----

  const setup = el('div', 'cr-menu-view cr-menu-setup');
  setup.hidden = true;
  const setupHead = el('div', 'cr-menu-setup-head');
  const setupTitle = el('h2', 'cr-menu-setup-title', 'Choose fighters');
  setupTitle.id = `${uid}-setup-title`;
  // Focus lands straight on the first picker, past this heading, so the view
  // carries the heading as its name and a screen reader still says where it is.
  setup.setAttribute('role', 'group');
  setup.setAttribute('aria-labelledby', setupTitle.id);
  setupHead.append(el('p', 'cr-menu-kicker', 'Cage Rivals'), setupTitle);

  const corners = el('div', 'cr-menu-corners');
  CORNERS.forEach((corner, index) => {
    const defaults = roster.defaults?.[index] ?? {};
    const panel = el('section', `cr-corner cr-corner-${corner.key}`);
    const heading = el('h3', 'cr-corner-title');
    heading.append(el('span', `cr-corner-tag cr-${corner.key}`, corner.title), el('span', 'cr-corner-who', ` · ${corner.who}`));
    heading.id = `${uid}-${corner.key}`;
    panel.setAttribute('aria-labelledby', heading.id);
    // The player's own fighter is not picked here: Customize holds the look, the body and the sliders, so there is one look
    // for the gym, an offline fight and a private room.
    if (index === 0) {
      const note = el('p', 'cr-corner-note', 'Your fighter is set in Customize.');
      const open = button('cr-corner-customize', 'Open Customize');
      customizeButton = open;
      actionButtons.push(open);
      panel.append(heading, note, open);
      selects.push({});
      corners.append(panel);
      const versus = el('div', 'cr-menu-versus', 'VS');
      versus.setAttribute('aria-hidden', 'true');
      corners.append(versus);
      return;
    }
    const fields = el('div', 'cr-corner-fields');
    const cornerSelects = {};

    for (const picker of pickers) {
      const id = `${uid}-${corner.key}-${picker.key}`;
      const field = el('div', 'cr-field');
      const label = el('label', 'cr-field-label', picker.label);
      label.htmlFor = id;
      const select = el('select', 'cr-field-select');
      select.id = id;
      select.name = `${corner.key}-${picker.key}`;

      const wanted = defaults[picker.key];
      // A default normally names the option's value; accept its text too.
      const chosen = picker.list.find(([, value]) => String(value) === String(wanted))
        ?? picker.list.find(([text]) => text === wanted);
      for (const [text, value] of picker.list) {
        select.add(new Option(text, String(value), false, chosen ? chosen[1] === value : false));
      }

      if (picker.swatch) {
        const swatch = el('span', 'cr-field-swatch');
        swatch.setAttribute('aria-hidden', 'true');
        const paint = () => { swatch.style.backgroundColor = COLOUR.test(select.value) ? select.value : 'transparent'; };
        select.addEventListener('change', paint);
        paint();
        label.append(swatch);
      }

      select.addEventListener('change', updateMatchup);
      field.append(label, select);
      fields.append(field);
      cornerSelects[picker.key] = select;
      allSelects.push(select);
    }

    selects.push(cornerSelects);
    panel.append(heading, fields);
    // The sliders last set for this corner, kept across reloads; without
    // any, the roster's default for the corner, which is normally stock.
    if (shapeKeys.length > 0) {
      const body = createBodySection({
        idPrefix: `${uid}-${corner.key}-body`,
        cornerLabel: corner.tag,
        keys: shapeKeys,
        initial: loadShape(corner.key) ?? defaults.shape ?? null,
        onChange: (shape) => saveShape(corner.key, shape),
      });
      bodies[index] = body;
      panel.append(body.element);
    }
    corners.append(panel);
  });

  // How long the fight is: the same for both corners, so it sits under them.
  const rules = el('div', 'cr-menu-rules');
  const roundsField = el('div', 'cr-field cr-menu-rounds');
  const roundsLabel = el('label', 'cr-field-label', 'Rounds');
  const roundsSelect = el('select', 'cr-field-select');
  roundsSelect.id = `${uid}-rounds`;
  roundsSelect.name = 'rounds';
  roundsLabel.htmlFor = roundsSelect.id;
  for (const n of [...ROUND_CHOICES].sort((a, b) => a - b)) {
    roundsSelect.add(new Option(`${n} round${n === 1 ? '' : 's'} of ${ROUND_SECONDS} s`, String(n), false, n === ROUND_CHOICES[0]));
  }
  roundsField.append(roundsLabel, roundsSelect);
  rules.append(roundsField, el('p', 'cr-menu-rules-note', 'No finish by the last bell: the judges decide.'));
  allSelects.push(roundsSelect);

  const setupActions = el('div', 'cr-menu-setup-actions');
  const setupFight = button('cr-btn-primary cr-menu-fight', FIGHT_LABEL);
  const backButton = button('cr-menu-back', 'Back');
  setupActions.append(setupFight, backButton);
  errors.setup = errorBlock();

  // FIGHT and Back stay pinned to the bottom of the screen while the corners
  // scroll, so an open Body section never pushes them out of sight. The error
  // sits in the same footer, beside FIGHT. DOM order is as before, so Tab goes
  // the same way.
  const setupFooter = el('div', 'cr-menu-setup-footer');
  setupFooter.append(setupActions, errors.setup.box);

  setup.append(setupHead, corners, rules, setupFooter);

  // The footer's height changes with the error line and the screen width, and
  // a focused slider must stay clear of it, so the stylesheet is told how tall
  // it is (its own estimate stands where ResizeObserver is missing).
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      const height = setupFooter.offsetHeight;
      if (height > 0) element.style.setProperty('--cr-setup-footer', `${height}px`);
    }).observe(setupFooter);
  }

  element.append(home, setup);
  parent.append(element);

  fightButtons.push(homeFight, setupFight);
  actionButtons.push(homeFight, setupFight, chooseButton, tourButton, controlsButton, settingsButton, backButton,
    errors.home.retry, errors.setup.retry);

  // Shown pickers come from their selects; the rest keep the roster's
  // defaults, so a fight module gets every key it always got. Keys with
  // no default are left out rather than set to undefined, because a module
  // that spreads the choice over its defaults would lose the default.
  function getChoices() {
    return CORNERS.map((corner, index) => {
      const defaults = roster.defaults?.[index] ?? {};
      if (index === 0) return (yours ? yours() : null) ?? { ...defaults };
      const choice = {};
      for (const picker of PICKERS) {
        const select = selects[index][picker.key];
        const value = select ? select.value : defaults[picker.key];
        if (value !== undefined) choice[picker.key] = value;
      }
      // Only a shape that is not the stock body, so a stock fighter's choice
      // is exactly what it was before sliders existed.
      const shape = bodies[index] ? bodies[index].get() : cleanShape(defaults.shape);
      if (shape) choice.shape = shape;
      return choice;
    });
  }

  function updateMatchup() {
    getChoices().forEach((choice, index) => {
      const id = choice.model;
      matchupNames[index].textContent = id === undefined ? CORNERS[index].who : (modelNames.get(String(id)) ?? String(id));
    });
  }
  updateMatchup();

  let busy = false;
  let view = 'home';
  let errorText = '';

  function setView(next) {
    view = next;
    home.hidden = next !== 'home';
    setup.hidden = next !== 'setup';
    element.dataset.view = next;
  }

  // Shows the menu on `next` and moves focus to `target` when the view is new
  // to the player; a call that changes nothing leaves focus where it is.
  function reveal(next, target) {
    const fresh = element.hidden || view !== next;
    setView(next);
    element.hidden = false;
    if (!fresh) return;
    element.scrollTop = 0;
    // Always move focus, even while busy, or it would stay on a button in the
    // view that was just hidden. Busy buttons only carry aria-disabled and can
    // still take focus; a picker is truly disabled then, so use FIGHT instead.
    const fallback = next === 'setup' ? setupFight : homeFight;
    const landing = target && !target.disabled ? target : fallback;
    landing.focus({ preventScroll: true });
    // An error sits under the FIGHT button; bring it into view on a small screen.
    if (errorText) errors[next].box.scrollIntoView({ block: 'nearest' });
  }

  function showHome() {
    // Coming back from SETUP lands on the button that opened it.
    const target = view === 'setup' && !chooseButton.hidden ? chooseButton : homeFight;
    reveal('home', target);
  }

  function showSetup() {
    reveal('setup', allSelects[0] ?? setupFight);
  }

  const guarded = (handler) => (event) => {
    if (busy) return;
    handler(event);
  };

  for (const fight of fightButtons) fight.addEventListener('click', guarded(() => fightChannel.emit(getChoices())));
  chooseButton.addEventListener('click', guarded(showSetup));
  customizeButton?.addEventListener('click', guarded(() => customizeChannel.emit(customizeButton)));
  // A page with its own landing screen (the gym) takes Back itself;
  // without a listener Back returns to this menu's own HOME view.
  backButton.addEventListener('click', guarded(() => {
    if (backChannel.size > 0) backChannel.emit(backButton);
    else showHome();
  }));
  tourButton.addEventListener('click', guarded(() => tourChannel.emit()));
  // The button goes along so the dialog can hand focus back to it; Safari does
  // not focus a button on click, so document.activeElement is not enough.
  controlsButton.addEventListener('click', guarded(() => controlsChannel.emit(controlsButton)));
  settingsButton.addEventListener('click', guarded(() => settingsChannel.emit(settingsButton)));
  for (const { retry } of Object.values(errors)) retry.addEventListener('click', guarded(() => retryChannel.emit()));

  // Typing a letter in a picker jumps to the option that starts with it. Keep
  // those key presses inside the menu so the page does not also treat them as
  // its own shortcut keys. Escape, Enter, Tab and the arrows pass through.
  element.addEventListener('keydown', (event) => {
    const typing = typeof event.key === 'string' && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (typing && event.target instanceof HTMLSelectElement) event.stopPropagation();
  });

  return {
    element,

    // Opens on HOME, except after a failed fight started from SETUP: then the
    // player lands back on SETUP, next to the error and their picks.
    show() {
      if (!element.hidden) return;
      const next = view === 'setup' && errorText ? 'setup' : 'home';
      reveal(next, next === 'setup' ? setupFight : homeFight);
    },

    hide() {
      if (element.hidden) return;
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
    },

    // Both also show the menu when it is hidden. Selections are kept.
    showHome,
    showSetup,

    // Whether the menu is on screen, and which view it is on (or was last on),
    // so the page's key router can send Escape from SETUP back to HOME.
    get isOpen() {
      return !element.hidden;
    },

    get view() {
      return view;
    },

    // Returns [red, blue], each { model, height, weight, skin, shorts, gloves },
    // plus `shape` when that fighter's body sliders are not all 0.
    getChoices,

    // The player's own fighter: `fn` returns the FighterChoice Customize has set (the red corner). Without it the red corner is
    // the roster's default. The setup panel points to Customize, and onCustomize hears that button.
    setYours(fn) {
      yours = typeof fn === 'function' ? fn : null;
      updateMatchup();
    },

    // The rounds picked in SETUP: 1, 3 or 5. Kept like the other pickers.
    getRounds() {
      const n = Number(roundsSelect.value);
      return ROUND_CHOICES.includes(n) ? n : ROUND_CHOICES[0];
    },

    // While busy every action button and picker is locked and both FIGHT
    // buttons show `text` (for example 'LOADING...') with a spinner. Buttons
    // use aria-disabled rather than disabled so a focused one keeps focus.
    setBusy(isBusy, text) {
      busy = Boolean(isBusy);
      for (const action of actionButtons) {
        if (busy) action.setAttribute('aria-disabled', 'true');
        else action.removeAttribute('aria-disabled');
      }
      for (const select of allSelects) select.disabled = busy;
      for (const body of bodies) if (body) body.setDisabled(busy);
      for (const fight of fightButtons) {
        fight.textContent = busy && text ? String(text) : FIGHT_LABEL;
        if (busy) fight.setAttribute('aria-busy', 'true');
        else fight.removeAttribute('aria-busy');
      }
    },

    // Shows a line under the FIGHT button of each view. An empty text clears
    // it. With retry, a Try again button fires the onRetry listeners.
    setError(text, { retry = false } = {}) {
      errorText = text ? String(text) : '';
      for (const block of Object.values(errors)) {
        block.text.textContent = errorText;
        block.box.hidden = errorText === '';
        block.retry.hidden = !(retry && errorText);
      }
    },

    // Each returns a function that removes the listener again.
    onFight: (cb) => fightChannel.add(cb),
    onTour: (cb) => tourChannel.add(cb),
    onSettings: (cb) => settingsChannel.add(cb),
    onControls: (cb) => controlsChannel.add(cb),
    onRetry: (cb) => retryChannel.add(cb),
    onCustomize: (cb) => customizeChannel.add(cb),
    // Back in SETUP. With a listener, Back no longer opens HOME by itself.
    onBack: (cb) => backChannel.add(cb),
  };
}
