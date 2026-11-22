// What a player can wear, as one fixed list (spec 8.5). Both the local fake service and, later, the Shop read it, so
// they agree on what exists. Nothing here is random, timed or rotating, and nothing costs real money.
//
//   itemsBySlot('shorts')        // the shorts, in the order the grid shows them
//   itemById('shorts-blue')      // one item, or null
//   defaultEquipped(roster)      // the free item matching each of the roster's defaults, { skin: 'skin-tan', ... }
//
// Step 3 holds the free set only: the five skin tones, and the four colours the fight offers for shorts and gloves that
// every player starts with. Priced items (and the Cage Cash that buys them) arrive with the Shop, so a card that says
// Locked is never shown without a way to unlock it (spec D21). There is no Hair slot yet: the fight takes hair from its
// default fighter, not from the choice, so a hair category would change nothing in the fight (spec D7, Q2).
//
// `value` is exactly what the roster takes for the slot: a '#rrggbb' from roster.skins for skin, from roster.colors for
// shorts and gloves. A Node test builds the real roster and checks every value is on it, so checkFighter accepts every
// equipped item. All functions are pure.

/** The slots a catalog item can fill. Hair is not here yet (Q2). */
export const SLOTS = Object.freeze(['skin', 'shorts', 'gloves']);

// The roster's own names for each value, so a label here is what the setup menu already called it.
const SKINS = [['Light', '#f1d2bb'], ['Tan', '#d6a173'], ['Olive', '#b08355'], ['Brown', '#7d5236'], ['Dark', '#4a2f22']];
const COLORS = [['Red', '#c0182b'], ['Blue', '#1d4fd6'], ['Black', '#1a1a1a'], ['White', '#e8e8e8']];

const kebab = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const make = (slot, label, value) => Object.freeze({ id: `${slot}-${kebab(label)}`, slot, label, price: 0, value });

/** Every item, frozen, in the order the grids show them. */
export const CATALOG = Object.freeze([
  ...SKINS.map(([label, value]) => make('skin', label, value)),
  ...COLORS.map(([label, value]) => make('shorts', label, value)),
  ...COLORS.map(([label, value]) => make('gloves', label, value)),
]);

const BY_ID = new Map(CATALOG.map((item) => [item.id, item]));

/** One item by id, or null. */
export const itemById = (id) => BY_ID.get(id) ?? null;

/** The items of one slot, in grid order. An unknown slot gives an empty list. */
export const itemsBySlot = (slot) => CATALOG.filter((item) => item.slot === slot);

/** True when the item costs nothing: it is owned from the start. */
export const isFree = (item) => Boolean(item) && item.price === 0;

const TABLES = { skin: 'skins', shorts: 'colors', gloves: 'colors' };

/**
 * The items this roster can really dress a fighter in: those whose value is in the roster's table for the slot. A fight
 * module with other colours simply shows fewer items, and checkFighter accepts every one that is shown.
 * @param {{ skins?: Record<string, string>, colors?: Record<string, string> }} roster
 */
export function availableItems(roster) {
  return CATALOG.filter((item) => Object.values(roster?.[TABLES[item.slot]] ?? {}).includes(item.value));
}

/**
 * The free item that matches each default of the roster's first fighter (the player's own), by slot. A slot whose default
 * is not in the catalog is left out, so the caller falls back to the roster's value itself.
 * @param {{ defaults?: { skin?: string, shorts?: string, gloves?: string }[] }} roster
 * @returns {Partial<Record<'skin'|'shorts'|'gloves', string>>}
 */
export function defaultEquipped(roster) {
  const base = roster?.defaults?.[0] ?? {};
  const out = {};
  for (const slot of SLOTS) {
    const match = CATALOG.find((item) => item.slot === slot && isFree(item) && item.value === base[slot]);
    if (match) out[slot] = match.id;
  }
  return out;
}
