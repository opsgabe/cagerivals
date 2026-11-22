// The body sliders the player last set, kept per slot so they are still there after a reload: 'main' is the player's own
// fighter (the gym's Customize tab, a private room and the offline fight), 'blue' is the CPU corner of an offline
// fight. Two older slots are read but never written: 'red' (the offline corner before the gym) and 'online' (the private
// room's fighter). Only the sliders are kept; the model, height and weight picks live in look.js.
//
//   const shape = loadShape('main');      // a clean shape, or null for stock
//   saveShape('main', { arms: 3 });       // null or all zeros keeps a stock body (see below)
//   migrateFighters();                    // once at boot: gives 'main' the body an older build saved
//   savedFighters(roster, storage, mine); // the roster's defaults in their saved shapes
//
// The rules, numbered M1 to M10 in docs/UI-GYM-HUB.md 5.4:
//   M1  live slots are main and blue; red and online are legacy: read, never written, carried through every write.
//   M2  reading never trusts: a slot that fails checkShape is absent, a valid one is cleaned.
//   M3  the effective main shape is main, else online, else red, else stock.
//   M4  a stock main is stored as {} (a tombstone), so resetting to stock does not let a legacy shape come back.
//   M5  migrateFighters writes main once, from online or red, and never deletes anything.
//   M7  an older build ignores main; if it rewrites the file it drops main and the next boot migrates again.
//   M10 migrateFighters says when the online shape replaced a different offline one, so the gym can tell the player once.
//
// This is separate from preferences.js, which holds device settings and resets everything on a version change. Saved
// data is never trusted, and storage that is missing or throws only means nothing is kept. Nothing here throws.

import { checkShape, cleanShape } from '../shell/fight-contract.js';

export const FIGHTERS_KEY = 'cage-rivals.fighters.v1';
/** The slots this build writes. */
export const FIGHTER_SLOTS = ['main', 'blue'];
/** Slots an older build wrote. They are read, never written, and kept as they are. */
export const LEGACY_SLOTS = ['red', 'online'];
const ALL_SLOTS = ['main', 'blue', ...LEGACY_SLOTS];

function defaultStorage() {
  try {
    return typeof window === 'undefined' ? null : (window.localStorage ?? null);
  } catch {
    return null;
  }
}

// What the file holds: each slot that passes checkShape, as it is stored (not cleaned). Anything else is left out.
function readRaw(storage) {
  const out = {};
  if (!storage) return out;
  let raw;
  try {
    raw = JSON.parse(storage.getItem(FIGHTERS_KEY) ?? 'null');
  } catch {
    return out;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const slot of ALL_SLOTS) {
    const shape = raw[slot];
    if (shape === undefined || shape === null || typeof shape !== 'object' || Array.isArray(shape)) continue;
    if (checkShape(shape).length > 0) continue;
    out[slot] = shape;
  }
  return out;
}

// The shape a slot gives, clean, or null for stock. `present` says whether the slot exists at all: a stock main ({}) is
// present and means stock, which is what stops a legacy shape from coming back (M4).
const shapeOf = (all, slot) => (Object.hasOwn(all, slot) ? cleanShape(all[slot]) : null);

// M3: the effective shape of one slot.
function effective(all, slot) {
  if (slot !== 'main') return shapeOf(all, slot);
  for (const source of ['main', 'online', 'red']) if (Object.hasOwn(all, source)) return shapeOf(all, source);
  return null;
}

/**
 * The saved sliders for one slot, or null for the stock body. 'main' follows M3 (main, else online, else red).
 * @param {'main'|'blue'|'red'|'online'} slot
 * @param {Storage|null} [storage]
 * @returns {import('../shell/fight-contract.js').FighterShape|null}
 */
export function loadShape(slot, storage = defaultStorage()) {
  if (!ALL_SLOTS.includes(slot)) return null;
  return effective(readRaw(storage), slot);
}

/**
 * Keeps one slot's sliders ('main' or 'blue'). A stock shape (null, {} or all zeros) is kept as {} for main (M4) and
 * removes the slot for blue. Legacy slots are carried through untouched. Returns false when the slot is not one this
 * build writes, the shape is not valid, or storage refused it.
 * @param {'main'|'blue'} slot
 * @param {unknown} shape
 * @param {Storage|null} [storage]
 * @returns {boolean}
 */
export function saveShape(slot, shape, storage = defaultStorage()) {
  if (!FIGHTER_SLOTS.includes(slot) || !storage || checkShape(shape).length > 0) return false;
  const all = readRaw(storage);
  const clean = cleanShape(shape);
  if (slot === 'main') all.main = clean ?? {};
  else if (clean) all.blue = clean;
  else delete all.blue;
  return write(storage, all);
}

function write(storage, all) {
  const ordered = {};
  for (const slot of ALL_SLOTS) if (Object.hasOwn(all, slot)) ordered[slot] = all[slot];
  try {
    if (Object.keys(ordered).length === 0) storage.removeItem(FIGHTERS_KEY);
    else storage.setItem(FIGHTERS_KEY, JSON.stringify(ordered));
    return true;
  } catch {
    return false;
  }
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Run once at boot, before the first gym render (M5). When there is no main slot and an older one exists, main is
 * written from online, else red, as a clean shape (a stock source gives the tombstone {}). Nothing is ever deleted, and
 * a second run finds main and does nothing. `hadRed` is true when online won over a different, non-stock red (M10):
 * the one case where the offline fighter changes body, which the gym says once.
 * @param {Storage|null} [storage]
 * @returns {{ from: 'online'|'red'|null, hadRed: boolean }}
 */
export function migrateFighters(storage = defaultStorage()) {
  const none = { from: null, hadRed: false };
  if (!storage) return none;
  const all = readRaw(storage);
  if (Object.hasOwn(all, 'main')) return none;
  const from = Object.hasOwn(all, 'online') ? 'online' : Object.hasOwn(all, 'red') ? 'red' : null;
  if (!from) return none;
  const hadRed = from === 'online' && Object.hasOwn(all, 'red') && cleanShape(all.red) !== null
    && !same(cleanShape(all.red), cleanShape(all.online));
  all.main = cleanShape(all[from]) ?? {};
  // A write that fails leaves M3 to give the same answer in memory, and the next boot tries again.
  return write(storage, all) ? { from, hadRed } : none;
}

/**
 * The fighters a fight starts with when no menu comes first (?screen=fight): the roster's default for each corner,
 * wearing the sliders last saved for it ('main' for the player, 'blue' for the CPU), exactly as the setup menu shows
 * them when it opens. Only the sliders the module applies (roster.shape) count. A module without sliders, or a corner
 * with nothing saved, keeps its default as it is. `mine` is the player's whole look (the gym's Customize choice) when
 * the caller has one: it takes the place of the first default.
 * @param {{ defaults?: object[], shape?: string[] }} roster
 * @param {Storage|null} [storage]
 * @param {object|null} [mine]
 * @returns {object[]|undefined} the roster's defaults when it has none to change
 */
export function savedFighters(roster, storage = defaultStorage(), mine = null) {
  const defaults = roster?.defaults;
  const keys = Array.isArray(roster?.shape) ? roster.shape : [];
  if (!Array.isArray(defaults)) return defaults;
  if (keys.length === 0 && !mine) return defaults;
  return defaults.map((base, index) => {
    if (index === 0 && mine) return mine;
    const saved = keys.length > 0 && FIGHTER_SLOTS[index] ? loadShape(FIGHTER_SLOTS[index], storage) : null;
    if (!saved || !base || typeof base !== 'object') return base;
    const shape = cleanShape(Object.fromEntries(keys.map((key) => [key, saved[key]])));
    const choice = { ...base };
    delete choice.shape;
    if (shape) choice.shape = shape;
    return choice;
  });
}
