// The player's own look, in one place (spec 5.4, M8). A fighter's look has three kinds of parts and they are kept in
// three places, so this module only puts them together:
//
//   - the body picks (model, height, weight) are kept here, in `cage-rivals.look.v1`, on this device;
//   - the body sliders are kept by fighter-store.js, slot 'main';
//   - skin, shorts and gloves are the equipped items of the service's inventory.
//
//   const body = loadLook(roster);                                   // { model, height, weight }, each on the roster
//   saveLook({ ...body, height: '1.90' });
//   const choice = lookToChoice({ roster, body, equipped, shape });  // the FighterChoice the fight and the room take
//
// The same choice is used for the gym's fighter, an offline fight and a private room, so there is one look, not three.
// Saved data is never trusted: a value that is not on the roster is replaced by the first default's value for that field,
// a file of another version or broken JSON gives the roster's defaults, and storage that is missing or throws only means
// nothing is kept. Nothing here throws.

import { cleanShape } from '../shell/fight-contract.js';
import { itemById } from '../services/catalog.js';
import { pickersFor } from './menu.js';

export const LOOK_KEY = 'cage-rivals.look.v1';
const VERSION = 1;
/** The body picks this store keeps. */
export const BODY_FIELDS = ['model', 'height', 'weight'];
// The picker that has to be on offer for an item of each slot to count.
const SLOT_PICKERS = { skin: 'skin', shorts: 'shorts', gloves: 'gloves' };

function defaultStorage() {
  try {
    return typeof window === 'undefined' ? null : (window.localStorage ?? null);
  } catch {
    return null;
  }
}

/**
 * The values the roster offers for each body pick, as [text, value] pairs: { model, height, weight }. A pick the roster
 * does not list (roster.pickers) or has no table for is missing.
 * @param {object} roster
 * @returns {Partial<Record<'model'|'height'|'weight', [string, string][]>>}
 */
export function bodyOptions(roster) {
  const out = {};
  for (const picker of pickersFor(roster ?? {})) {
    if (BODY_FIELDS.includes(picker.key)) out[picker.key] = picker.list.map(([text, value]) => [text, String(value)]);
  }
  return out;
}

// The roster's first default, which is the player's own fighter.
const base = (roster) => (roster?.defaults?.[0] && typeof roster.defaults[0] === 'object' ? roster.defaults[0] : {});

/**
 * The saved body picks, each checked against the roster; a value the roster does not offer gives the first default's
 * value for that field (M8). Only the picks the roster offers are returned.
 * @param {object} roster
 * @param {Storage|null} [storage]
 * @returns {{ model?: string, height?: string, weight?: string }}
 */
export function loadLook(roster, storage = defaultStorage()) {
  let saved = {};
  if (storage) {
    try {
      const raw = JSON.parse(storage.getItem(LOOK_KEY) ?? 'null');
      if (raw && typeof raw === 'object' && raw.version === VERSION && raw.main && typeof raw.main === 'object') saved = raw.main;
    } catch {
      saved = {};
    }
  }
  const options = bodyOptions(roster);
  const out = {};
  for (const field of BODY_FIELDS) {
    const list = options[field];
    if (!list) continue;
    const wanted = saved[field];
    const found = list.find(([, value]) => value === String(wanted));
    const fallback = base(roster)[field];
    out[field] = found ? found[1] : (fallback === undefined ? list[0][1] : String(fallback));
  }
  return out;
}

/**
 * Keeps the body picks. A pick the roster does not offer is not kept. Returns false when nothing could be kept.
 * @param {object} roster
 * @param {{ model?: string, height?: string, weight?: string }} look
 * @param {Storage|null} [storage]
 * @returns {boolean}
 */
export function saveLook(roster, look, storage = defaultStorage()) {
  if (!storage) return false;
  const checked = checkedPicks(roster, look);
  try {
    storage.setItem(LOOK_KEY, JSON.stringify({ version: VERSION, main: checked }));
    return true;
  } catch {
    return false;
  }
}

// The picks of `look` that are on the roster, as loadLook would give them.
function checkedPicks(roster, look) {
  const options = bodyOptions(roster);
  const out = {};
  for (const field of BODY_FIELDS) {
    const list = options[field];
    if (!list) continue;
    const found = list.find(([, value]) => value === String(look?.[field]));
    if (found) out[field] = found[1];
  }
  return out;
}

/**
 * The FighterChoice for the player's own fighter: the roster's first default, wearing the body picks, the equipped
 * items (an item the roster cannot dress, or whose picker the roster does not list, is left out) and the body sliders
 * (only those the roster applies). Nothing in `roster` is changed.
 * @param {object} parts
 * @param {object} parts.roster
 * @param {{ model?: string, height?: string, weight?: string }} [parts.body]
 * @param {Partial<Record<'skin'|'shorts'|'gloves', string>>} [parts.equipped]  item id per slot
 * @param {object|null} [parts.shape]  the body sliders
 * @returns {object|null} null when the roster has no default fighter
 */
export function lookToChoice({ roster, body = {}, equipped = {}, shape = null }) {
  const start = roster?.defaults?.[0];
  if (!start || typeof start !== 'object') return null;
  const choice = { ...start };
  delete choice.shape;
  const wanted = Array.isArray(roster.pickers) ? new Set(roster.pickers) : null;
  for (const field of BODY_FIELDS) if (body[field] !== undefined) choice[field] = body[field];
  for (const slot of Object.keys(SLOT_PICKERS)) {
    const item = itemById(equipped[slot]);
    if (!item || item.slot !== slot || (wanted && !wanted.has(SLOT_PICKERS[slot]))) continue;
    const table = slot === 'skin' ? roster.skins : roster.colors;
    if (Object.values(table ?? {}).includes(item.value)) choice[slot] = item.value;
  }
  const keys = Array.isArray(roster.shape) ? roster.shape : [];
  const clean = keys.length > 0 ? cleanShape(Object.fromEntries(keys.map((key) => [key, shape?.[key]]))) : null;
  if (clean) choice.shape = clean;
  return choice;
}

/** The choice with `patch` laid over it (a preview): { skin, shorts, gloves } values. A missing patch is the choice itself. */
export const withPatch = (choice, patch) => (patch ? { ...choice, ...patch } : choice);
