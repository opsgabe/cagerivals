// The fighter select menu: the title, one panel per corner with six pickers
// each, the FIGHT button and the arena tour button. It builds its own DOM
// inside the parent it is given and knows nothing about the 3D scene.
//
//   const menu = createMenu(document.getElementById('ui'), roster);
//   menu.onFight((choices) => startFight(choices));   // choices = [red, blue]
//   menu.onTour(() => showTour());

const CORNERS = [
  { key: 'red', title: 'You (red corner)' },
  { key: 'blue', title: 'CPU (blue corner)' },
];

// One entry per picker, in the order they are shown. `options(roster)` returns
// [text, value] pairs. `swatch` pickers hold a colour and show it as a dot.
const PICKERS = [
  { key: 'model', label: 'Fighter', options: (r) => (r.models ?? []).map((m) => (typeof m === 'string' ? [m, m] : [m.label ?? m.id, m.id])) },
  { key: 'height', label: 'Height', options: (r) => Object.entries(r.heights ?? {}) },
  { key: 'weight', label: 'Weight class', options: (r) => Object.keys(r.weights ?? {}).map((name) => [name, name]) },
  { key: 'skin', label: 'Skin tone', options: (r) => Object.entries(r.skins ?? {}), swatch: true },
  { key: 'shorts', label: 'Shorts / outfit', options: (r) => Object.entries(r.colors ?? {}), swatch: true },
  { key: 'gloves', label: 'Gloves', options: (r) => Object.entries(r.colors ?? {}), swatch: true },
];

const FIGHT_LABEL = 'FIGHT';
const TOUR_LABEL = 'Look around the arena';
const COLOUR = /^#[0-9a-f]{3,8}$/i;

// Each menu on the page gets its own number so label and select ids never clash.
let menuCount = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createMenu(parent, roster) {
  const uid = `cr-menu-${++menuCount}`;
  const fightListeners = new Set();
  const tourListeners = new Set();
  const selects = [];   // [corner index][picker key] -> <select>
  const allSelects = [];

  const element = el('div', 'cr-menu');
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-labelledby', `${uid}-title`);

  const inner = el('div', 'cr-menu-inner');
  const kicker = el('p', 'cr-menu-kicker');
  kicker.append(el('span', '', 'FIGHT NIGHT'), el('span', 'cr-menu-kicker-mark'), el('span', '', 'MAIN EVENT'));
  const title = el('h1', 'cr-menu-title', 'CAGE RIVALS');
  title.id = `${uid}-title`;

  const corners = el('div', 'cr-menu-corners');
  CORNERS.forEach((corner, index) => {
    const defaults = roster.defaults?.[index] ?? {};
    const panel = el('section', `cr-corner cr-corner-${corner.key}`);
    const heading = el('h2', 'cr-corner-title', corner.title);
    heading.id = `${uid}-${corner.key}`;
    panel.setAttribute('aria-labelledby', heading.id);
    const fields = el('div', 'cr-corner-fields');
    const cornerSelects = {};

    for (const picker of PICKERS) {
      const id = `${uid}-${corner.key}-${picker.key}`;
      const field = el('div', 'cr-field');
      const label = el('label', 'cr-field-label', picker.label);
      label.htmlFor = id;
      const select = el('select', 'cr-field-select');
      select.id = id;
      select.name = `${corner.key}-${picker.key}`;

      const options = picker.options(roster);
      const wanted = defaults[picker.key];
      // A default normally names the option's value; accept its text too.
      const chosen = options.find(([, value]) => String(value) === String(wanted))
        ?? options.find(([text]) => text === wanted);
      for (const [text, value] of options) {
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

      field.append(label, select);
      fields.append(field);
      cornerSelects[picker.key] = select;
      allSelects.push(select);
    }

    selects.push(cornerSelects);
    panel.append(heading, fields);
    corners.append(panel);
    if (index === 0) {
      const versus = el('div', 'cr-menu-versus', 'VS');
      versus.setAttribute('aria-hidden', 'true');
      corners.append(versus);
    }
  });

  const actions = el('div', 'cr-menu-actions');
  const fightButton = el('button', 'cr-btn cr-btn-fight', FIGHT_LABEL);
  fightButton.type = 'button';
  const tourButton = el('button', 'cr-btn cr-btn-tour', TOUR_LABEL);
  tourButton.type = 'button';
  actions.append(fightButton, tourButton);

  const error = el('p', 'cr-menu-error');
  error.setAttribute('role', 'alert');
  error.hidden = true;

  inner.append(kicker, title, corners, actions, error);
  element.append(inner);
  parent.append(element);

  function getChoices() {
    return selects.map((corner) => {
      const choice = {};
      for (const picker of PICKERS) choice[picker.key] = corner[picker.key].value;
      return choice;
    });
  }

  let busy = false;
  fightButton.addEventListener('click', () => {
    if (busy) return;
    const choices = getChoices();
    for (const listener of fightListeners) listener(choices);
  });
  tourButton.addEventListener('click', () => {
    if (busy) return;
    for (const listener of tourListeners) listener();
  });

  // Typing a letter in a picker jumps to the option that starts with it. Keep
  // those key presses inside the menu so the page does not also treat them as
  // its own shortcut keys. Escape, Enter, Tab and the arrows pass through.
  element.addEventListener('keydown', (event) => {
    const typing = typeof event.key === 'string' && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (typing && event.target instanceof HTMLSelectElement) event.stopPropagation();
  });

  return {
    element,

    show() {
      if (!element.hidden) return;
      element.hidden = false;
      // Start on the FIGHT button so Enter or Space starts a fight right away.
      if (!busy) fightButton.focus({ preventScroll: true });
      // A load error sits under the buttons; bring it into view on a small screen.
      if (!error.hidden) error.scrollIntoView({ block: 'nearest' });
    },

    hide() {
      if (element.hidden) return;
      if (element.contains(document.activeElement)) document.activeElement.blur();
      element.hidden = true;
    },

    // Returns [red, blue], each { model, height, weight, skin, shorts, gloves }.
    getChoices,

    // While busy the buttons and pickers are locked and the FIGHT button shows
    // `text` (for example 'LOADING...').
    setBusy(isBusy, text) {
      busy = Boolean(isBusy);
      fightButton.disabled = busy;
      tourButton.disabled = busy;
      for (const select of allSelects) select.disabled = busy;
      fightButton.textContent = busy && text ? text : FIGHT_LABEL;
      if (busy) element.setAttribute('aria-busy', 'true');
      else element.removeAttribute('aria-busy');
    },

    // Shows a line under the buttons. An empty text clears it.
    setError(text) {
      const message = text ? String(text) : '';
      error.textContent = message;
      error.hidden = message === '';
    },

    // Both return a function that removes the listener again.
    onFight(cb) {
      fightListeners.add(cb);
      return () => fightListeners.delete(cb);
    },

    onTour(cb) {
      tourListeners.add(cb);
      return () => tourListeners.delete(cb);
    },
  };
}
