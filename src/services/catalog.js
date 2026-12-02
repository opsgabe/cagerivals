// What a player can wear, as one fixed list (spec 8.5). Both the local fake service and, later, the Shop read it, so
// they agree on what exists. Nothing here is random, timed or rotating, and nothing costs real money.
//
//   itemsBySlot('shorts')        // the shorts, in the order the grid shows them
//   itemById('shorts-blue')      // one item, or null
//   defaultEquipped(roster)      // the free item matching each of the roster's defaults, { skin: 'skin-tan', ... }
//
// The free set is the five skin tones and the four colours of shorts and gloves every player starts with. Gold, Green and
// Purple shorts and gloves cost Cage Cash, earned by fighting (REWARDS), so a card that says Locked always has a way to
// unlock it (spec D21). The prices and the rewards are placeholders for a product decision (spec Q10). There is no Hair
// slot yet: the fight takes hair from its default fighter, not from the choice, so a hair category would change nothing
// in the fight (spec D7, Q2).
//
// `value` is exactly what the roster takes for the slot: a '#rrggbb' from roster.skins for skin, from roster.colors for
// shorts and gloves. A Node test builds the real roster and checks every value is on it, so checkFighter accepts every
// equipped item. All functions are pure.

/** The slots a catalog item can fill. Hair is not here yet (Q2). */
export const SLOTS = Object.freeze(['skin', 'shorts', 'gloves']);

// The roster's own names for each value, so a label here is what the setup menu already called it.
const SKINS = [['Light', '#f1d2bb'], ['Tan', '#d6a173'], ['Olive', '#b08355'], ['Brown', '#7d5236'], ['Dark', '#4a2f22']];
const COLORS = [['Red', '#c0182b'], ['Blue', '#1d4fd6'], ['Black', '#1a1a1a'], ['White', '#e8e8e8']];
const PRICED_COLORS = [['Gold', '#d4a017'], ['Green', '#1f8a3a'], ['Purple', '#6b2fb3']];

/** What the priced colours cost, in whole Cage Cash, by slot. Placeholders for a product decision (spec Q10). */
export const PRICES = Object.freeze({ shorts: 300, gloves: 250 });

/**
 * What a finished fight pays, in whole Cage Cash, by reason: the same in every mode (spec D10). The local fake pays these;
 * a real service owns its own table, so a screen shows what the service answered and never this list.
 */
export const REWARDS = Object.freeze({ 'fight-win': 100, 'fight-draw': 60, 'fight-loss': 40 });

const kebab = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const make = (slot, label, value, price = 0) => Object.freeze({ id: `${slot}-${kebab(label)}`, slot, label, price, value });

/** Every item, frozen, in the order the grids show them: free ones first in each slot, then the priced ones. */
export const CATALOG = Object.freeze([
  ...SKINS.map(([label, value]) => make('skin', label, value)),
  ...COLORS.map(([label, value]) => make('shorts', label, value)),
  ...PRICED_COLORS.map(([label, value]) => make('shorts', label, value, PRICES.shorts)),
  ...COLORS.map(([label, value]) => make('gloves', label, value)),
  ...PRICED_COLORS.map(([label, value]) => make('gloves', label, value, PRICES.gloves)),
]);

const BY_ID = new Map(CATALOG.map((item) => [item.id, item]));

/** One item by id, or null. */
export const itemById = (id) => BY_ID.get(id) ?? null;

/** The items of one slot, in grid order. An unknown slot gives an empty list. */
export const itemsBySlot = (slot) => CATALOG.filter((item) => item.slot === slot);

/** True when the item costs nothing: it is owned from the start. */
export const isFree = (item) => Boolean(item) && item.price === 0;

/** The items that cost Cage Cash: what the Shop sells. */
export const pricedItems = () => CATALOG.filter((item) => !isFree(item));

/** What a finished fight pays for this reason, or 0 for a reason the table does not know. */
export const rewardFor = (reason) => (typeof reason === 'string' && Object.hasOwn(REWARDS, reason) ? REWARDS[reason] : 0);

/** The reason a fight outcome is paid under ('win' gives 'fight-win'), or null when it pays nothing (a no-contest). */
export const rewardReason = (outcome) => (outcome === 'win' || outcome === 'loss' || outcome === 'draw' ? `fight-${outcome}` : null);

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
