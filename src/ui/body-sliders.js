// The Body section of a fighter: one range slider per body slider the fight
// module applies (roster.shape), four presets and Reset, folded away under a
// summary that names the current shape. The setup menu and the lobby both
// build it from here, so the two never drift apart.
//
//   const body = createBodySection({
//     idPrefix: 'cr-menu-1-red-body', cornerLabel: 'Red', keys: roster.shape,
//     initial: { arms: 3 }, onChange: (shape) => save(shape),
//   });
//   panel.append(body.element);
//   body.get();               // a clean shape, or null for the stock body
//
// Looks only: the values change how the fighter's body looks, never a fight
// number. The checks and the clean form live in fight-contract.js.
//
// 'input' (while dragging) only updates the text on screen. onChange runs on
// 'change': when a slider is let go or moved with a key, and after a preset or
// Reset, which also send a bubbling 'change' from the section so listeners on
// the page around it hear about it the same way as a picker change.
// onChange(shape, { slider }) says which: slider is true for a slider's own
// 'change' (a key step can come many times a second) and false for a preset
// or Reset.

import {
  SHAPE_KEYS, SHAPE_MAX, SHAPE_MIN, SHAPE_SLIDERS, cleanShape,
} from '../shell/fight-contract.js';

// In the order the buttons are shown. Applied only to the sliders a roster
// has, so a preset never sets a value the module would ignore. Each has its
// own outline at the game camera (every pair differs by 4 px or more in two of
// the shoulder, waist and thigh widths): Lean is narrow everywhere; Athletic a
// V (the broadest shoulders and chest over the narrowest waist, build and
// legs left stock); Stocky short and thick (the most neck and traps, thick
// forearms and legs, the thickest waist, narrow shoulders and upper arms, no
// build); Heavy the biggest build, chest, arms, shoulders and legs, with a
// trim waist and neck, so the waist and traps stay Stocky's.
export const SHAPE_PRESETS = [
  { id: 'lean', label: 'Lean', shape: { build: -8, shoulders: -4, chest: -4, arms: -4, forearms: -2, waist: -8, legs: -5, neck: -4 } },
  { id: 'athletic', label: 'Athletic', shape: { build: 0, shoulders: 10, chest: 10, arms: 5, forearms: 2, waist: -10, legs: 0, neck: 2 } },
  { id: 'stocky', label: 'Stocky', shape: { build: 0, shoulders: -10, chest: 8, arms: -3, forearms: 10, waist: 10, legs: 10, neck: 10 } },
  { id: 'heavy', label: 'Heavy', shape: { build: 10, shoulders: 10, chest: 10, arms: 10, forearms: 6, waist: -4, legs: 10, neck: 0 } },
];

const SLIDERS = new Map(SHAPE_SLIDERS.map((slider) => [slider.key, slider]));

// A roster's slider list as the section uses it: known keys only, in
// SHAPE_KEYS order. Anything that is not a list gives no sliders.
export function shapeKeysFor(keys) {
  return Array.isArray(keys) ? SHAPE_KEYS.filter((key) => keys.includes(key)) : [];
}

// The clean form of `shape` limited to `keys` (all sliders when keys is
// missing), or null for the stock body.
function limit(shape, keys) {
  if (!shape || typeof shape !== 'object' || Array.isArray(shape)) return null;
  const wanted = keys ? shapeKeysFor(keys) : SHAPE_KEYS;
  return cleanShape(Object.fromEntries(wanted.map((key) => [key, shape[key]])));
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What to call a shape in a line of text: 'Stock', a preset's label when it
 * is exactly that preset, otherwise 'Custom'. Only the sliders in `keys`
 * count, since the others change nothing on screen.
 * @param {unknown} shape
 * @param {string[]} [keys]
 * @returns {string}
 */
export function shapeName(shape, keys) {
  const clean = limit(shape, keys);
  if (!clean) return 'Stock';
  const preset = SHAPE_PRESETS.find((p) => same(limit(p.shape, keys), clean));
  return preset ? preset.label : 'Custom';
}

// '0', '+3' or '-3', with a plain ASCII minus.
const valueText = (n) => (n > 0 ? `+${n}` : String(n));

// What a screen reader says for a value: 'stock', '4 broader', '2 slimmer'.
function spokenValue(key, n) {
  if (n === 0) return 'stock';
  const slider = SLIDERS.get(key);
  return `${Math.abs(n)} ${n > 0 ? slider.more : slider.less}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text) {
  const node = el('button', `cr-btn cr-btn-quiet ${className}`, text);
  node.type = 'button';
  return node;
}

/**
 * @param {object} options
 * @param {string} options.idPrefix     unique on the page; each slider's id starts with it
 * @param {string} options.cornerLabel  'Red', 'Blue' or 'Your', for the presets' group name
 * @param {string[]} options.keys       roster.shape
 * @param {unknown} [options.initial]   the shape to start from; missing is stock
 * @param {(shape: object|null, how: { slider: boolean }) => void} [options.onChange]
 */
export function createBodySection({ idPrefix, cornerLabel, keys, initial = null, onChange } = {}) {
  const shown = shapeKeysFor(keys);

  const element = el('details', 'cr-body');
  const summary = el('summary', 'cr-body-summary');
  const summaryText = el('span', 'cr-body-summary-text');
  summaryText.id = `${idPrefix}-summary`;
  const state = el('span', 'cr-body-state');
  // Read out like the corner headings ('Body · Lean'): the dot is the only
  // space between the two words, so it must not be hidden.
  summaryText.append(el('span', 'cr-body-title', 'Body'), el('span', 'cr-body-dot', ' · '), state);
  summary.append(summaryText);
  // The group a screen reader enters when the section is open.
  element.setAttribute('aria-labelledby', summaryText.id);

  const presets = el('div', 'cr-body-presets');
  presets.setAttribute('role', 'group');
  presets.setAttribute('aria-label', `${cornerLabel} corner body presets`);
  const presetButtons = SHAPE_PRESETS.map((preset) => {
    const node = button('cr-body-preset', preset.label);
    node.setAttribute('aria-pressed', 'false');
    node.addEventListener('click', () => apply(limit(preset.shape, shown)));
    presets.append(node);
    return { node, shape: limit(preset.shape, shown) };
  });
  const resetButton = button('cr-body-reset', 'Reset');
  resetButton.addEventListener('click', () => apply(null));
  presets.append(resetButton);

  const sliders = el('div', 'cr-body-sliders');
  const inputs = {};
  const outputs = {};
  for (const key of shown) {
    const slider = SLIDERS.get(key);
    const id = `${idPrefix}-${key}`;
    const field = el('div', 'cr-field cr-body-field');
    const label = el('label', 'cr-field-label cr-body-label');
    label.htmlFor = id;
    const output = el('output', 'cr-body-value');
    output.htmlFor = id;
    // The slider says its own value (aria-valuetext); the number beside it is
    // for the eye, and as an output it would also be read out on every step.
    output.setAttribute('aria-hidden', 'true');
    label.append(el('span', 'cr-body-name', slider.label), output);
    const input = el('input', 'cr-range');
    input.type = 'range';
    input.id = id;
    input.name = id;
    input.min = String(SHAPE_MIN);
    input.max = String(SHAPE_MAX);
    input.step = '1';
    input.value = '0';
    input.addEventListener('input', refresh);
    field.append(label, input);
    sliders.append(field);
    inputs[key] = input;
    outputs[key] = output;
  }

  element.append(summary, presets, sliders);

  // A key press or release on a slider already fires 'change' and bubbles
  // here; presets and Reset send their own.
  element.addEventListener('change', (event) => {
    if (onChange) onChange(get(), { slider: event.target !== element });
  });

  function get() {
    return cleanShape(Object.fromEntries(shown.map((key) => [key, Number(inputs[key].value)])));
  }

  function refresh() {
    for (const key of shown) {
      const n = Number(inputs[key].value);
      const text = valueText(n);
      if (outputs[key].textContent !== text) outputs[key].textContent = text;
      outputs[key].toggleAttribute('data-zero', n === 0);
      inputs[key].setAttribute('aria-valuetext', spokenValue(key, n));
    }
    const current = get();
    state.textContent = shapeName(current, shown);
    for (const { node, shape } of presetButtons) {
      node.setAttribute('aria-pressed', shape !== null && same(shape, current) ? 'true' : 'false');
    }
  }

  // Absolute values every time: a missing key is 0, never "leave as it was".
  function set(shape) {
    const clean = limit(shape, shown);
    for (const key of shown) inputs[key].value = String(clean?.[key] ?? 0);
    refresh();
  }

  function apply(shape) {
    set(shape);
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  set(initial);

  return {
    element,
    get,
    set,
    // Back to the stock body, without telling onChange (a preset or the Reset
    // button does tell it).
    reset: () => set(null),
    setDisabled(disabled) {
      const off = Boolean(disabled);
      for (const input of Object.values(inputs)) if (input.disabled !== off) input.disabled = off;
      for (const { node } of presetButtons) if (node.disabled !== off) node.disabled = off;
      if (resetButton.disabled !== off) resetButton.disabled = off;
    },
  };
}
