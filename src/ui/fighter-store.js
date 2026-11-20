// The body sliders the player last set, kept per slot so they are still there
// after a reload: 'red' and 'blue' for the two corners of a fight on this
// device, 'online' for the player's own fighter in a private room. Only the
// sliders are kept; the pickers start from the roster's defaults as before.
//
//   const shape = loadShape('red');      // a clean shape, or null for stock
//   saveShape('red', { arms: 3 });       // null or all zeros removes the slot
//   savedFighters(roster);               // the roster's defaults in their saved shapes
//
// This is separate from preferences.js, which holds device settings and
// resets everything on a version change. Saved data is never trusted: a slot
// that fails checkShape is dropped, and storage that is missing or throws only
// means nothing is kept. Nothing here throws.

import { checkShape, cleanShape } from '../shell/fight-contract.js';

export const FIGHTERS_KEY = 'cage-rivals.fighters.v1';
export const FIGHTER_SLOTS = ['red', 'blue', 'online'];

function defaultStorage() {
  try {
    return typeof window === 'undefined' ? null : (window.localStorage ?? null);
  } catch {
    return null;
  }
}

// Every slot that is still valid, in its clean form.
function readAll(storage) {
  const out = {};
  if (!storage) return out;
  let raw;
  try {
    raw = JSON.parse(storage.getItem(FIGHTERS_KEY) ?? 'null');
  } catch {
    return out;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const slot of FIGHTER_SLOTS) {
    const shape = raw[slot];
    if (checkShape(shape).length > 0) continue;
    const clean = cleanShape(shape);
    if (clean) out[slot] = clean;
  }
  return out;
}

/**
 * The saved sliders for one slot, or null for the stock body.
 * @param {'red'|'blue'|'online'} slot
 * @param {Storage|null} [storage]
 * @returns {import('../shell/fight-contract.js').FighterShape|null}
 */
export function loadShape(slot, storage = defaultStorage()) {
  return readAll(storage)[slot] ?? null;
}

/**
 * Keeps one slot's sliders. A stock shape (null, {} or all zeros) removes the
 * slot. Returns false when the shape is not valid or storage refused it.
 * @param {'red'|'blue'|'online'} slot
 * @param {unknown} shape
 * @param {Storage|null} [storage]
 * @returns {boolean}
 */
export function saveShape(slot, shape, storage = defaultStorage()) {
  if (!FIGHTER_SLOTS.includes(slot) || !storage || checkShape(shape).length > 0) return false;
  const all = readAll(storage);
  const clean = cleanShape(shape);
  if (clean) all[slot] = clean;
  else delete all[slot];
  try {
    if (Object.keys(all).length === 0) storage.removeItem(FIGHTERS_KEY);
    else storage.setItem(FIGHTERS_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

// The corner each fight index plays in, as the setup menu names its slots.
const CORNER_SLOTS = ['red', 'blue'];

/**
 * The fighters a fight starts with when no menu comes first (?screen=fight):
 * the roster's default for each corner, wearing the sliders last saved for
 * that corner, exactly as the setup menu shows them when it opens. Only the
 * sliders the module applies (roster.shape) count. A module without sliders,
 * or a corner with nothing saved, keeps its default as it is.
 * @param {{ defaults?: object[], shape?: string[] }} roster
 * @param {Storage|null} [storage]
 * @returns {object[]|undefined} the roster's defaults when it has none to change
 */
export function savedFighters(roster, storage = defaultStorage()) {
  const defaults = roster?.defaults;
  const keys = Array.isArray(roster?.shape) ? roster.shape : [];
  if (!Array.isArray(defaults) || keys.length === 0) return defaults;
  return defaults.map((base, index) => {
    const saved = CORNER_SLOTS[index] ? loadShape(CORNER_SLOTS[index], storage) : null;
    if (!saved || !base || typeof base !== 'object') return base;
    const shape = cleanShape(Object.fromEntries(keys.map((key) => [key, saved[key]])));
    const choice = { ...base };
    delete choice.shape;
    if (shape) choice.shape = shape;
    return choice;
  });
}
