// The logic of the Shop tab, the buy dialog and the wallet in the top bar, with no DOM in it, so it runs and is tested in
// plain Node (spec 4.2, 4.5, 5.5):
//
//   shopFilters(items)    the filter buttons: All, then one per slot that has something for sale
//   shopCards(...)        the cards of the Shop: what costs Cage Cash, each Locked, Owned or Equipped
//   ownedNote(card)       what a click on an Owned or Equipped card says
//   boughtLine(item)      the line after a purchase, with the way to put it on
//   buyFacts(...)         the three rows of the buy dialog, and why Buy may not be pressed
//   walletFace(...)       what the wallet in the top bar says: the figure, and its words for a screen reader
//   newRequestId(...)     a request id for one open buy dialog
//
// The Shop sells what costs Cage Cash. The free items are owned from the start and live in Customize, so a Shop that listed
// them would be thirteen cards that all say Owned. When everything for sale is owned the Shop says so (spec 4.5).

import { SLOTS } from '../services/catalog.js';
import { cardsFor } from './customize-model.js';
import { formatCash } from './kit.js';

/** What each slot is called on a card, in the singular noun the sentence needs: 'Gold shorts'. */
export const SLOT_NOUN = Object.freeze({ skin: 'skin', shorts: 'shorts', gloves: 'gloves' });
const SLOT_FILTER_LABEL = Object.freeze({ skin: 'Skin', shorts: 'Shorts', gloves: 'Gloves' });

/** The words for an item as a sentence names it: 'Gold shorts'. */
export const itemName = (item) => `${item.label} ${SLOT_NOUN[item.slot] ?? ''}`.trim();

/**
 * The filter buttons, All first, then one for each slot that has an item for sale, in the order of SLOTS. A slot with
 * nothing for sale gets no button (absent beats an empty list).
 * @param {{ slot: string, price: number }[]} items  the catalog the service answered
 * @returns {{ id: string, label: string }[]}
 */
export function shopFilters(items) {
  const priced = (Array.isArray(items) ? items : []).filter((item) => item.price > 0);
  const slots = SLOTS.filter((slot) => priced.some((item) => item.slot === slot));
  if (slots.length === 0) return [];
  return [{ id: 'all', label: 'All' }, ...slots.map((slot) => ({ id: slot, label: SLOT_FILTER_LABEL[slot] }))];
}

/**
 * The cards of the Shop, grouped by slot in the order of SLOTS, items of a slot in catalog order. Each is a Customize card
 * (id, slot, label, value, price, state, previewing, busy, text) with `name` added: 'Gold shorts'. Only items that cost
 * something are listed. `balance` null means the wallet has not answered: the cards still say what they cost, and never
 * a shortfall.
 * @param {object} parts
 * @param {{ id: string, slot: string, label: string, price: number, value: string }[]} parts.items
 * @param {{ owned: string[], equipped: Record<string, string> }} parts.inventory
 * @param {number|null} [parts.balance]
 * @param {string} [parts.filter]  'all' or a slot
 * @param {string|null} [parts.previewId]
 * @param {{ slot: string, itemId: string }|null} [parts.pending]
 */
export function shopCards({
  items, inventory, balance = null, filter = 'all', previewId = null, pending = null,
}) {
  const priced = (Array.isArray(items) ? items : []).filter((item) => item.price > 0);
  const slots = SLOTS.filter((slot) => filter === 'all' || filter === slot);
  return slots.flatMap((slot) => cardsFor({
    slot, items: priced, inventory, balance, wallet: true, previewId, pending,
  })).map((card) => ({ ...card, name: itemName(card) }));
}

/** True when there is something for sale and the player owns all of it. */
export const ownsEverything = (items, inventory) => {
  const priced = (Array.isArray(items) ? items : []).filter((item) => item.price > 0);
  const owned = new Set(inventory?.owned ?? []);
  return priced.length > 0 && priced.every((item) => owned.has(item.id));
};

/** What a click on an Owned or Equipped card says (spec 4.5): the Shop does not equip, Customize does. */
export const ownedNote = () => 'You own this. Equip it in Customize.';

/**
 * The line after a purchase (spec 5.5 step 4). The item is not worn: the line offers to put it on.
 * @param {{ label: string, slot: string }} item
 */
export function boughtLine(item) {
  const them = item.slot === 'skin' ? 'it' : 'them';
  return `Bought ${itemName(item)}. Equip ${them} in Customize.`;
}

/** The line after the Equip button of boughtLine was pressed. */
export const equippedLine = (item) => `${itemName(item)} ${item.slot === 'skin' ? 'is' : 'are'} on your fighter.`;

/**
 * The rows of the buy dialog and whether Buy may be pressed (spec 4.5, 5.5). `after` is what the screen can work out from
 * the snapshot it has; the figure the player is told once it is bought is the service's own (`balanceAfter`).
 * @param {{ price: number }} item
 * @param {number|null} balance  Cage Cash now, or null when the wallet has not answered
 * @returns {{ price: number, balance: number|null, after: number|null, known: boolean, affordable: boolean, shortfall: number, reason: string }}
 */
export function buyFacts(item, balance) {
  const known = Number.isInteger(balance) && balance >= 0;
  const price = item.price;
  const affordable = known && balance >= price;
  const shortfall = known && !affordable ? price - balance : 0;
  let reason = '';
  if (!known) reason = 'Your Cage Cash could not be loaded. Close this and open the shop again.';
  else if (!affordable) reason = `Not enough Cage Cash. You need ${formatCash(shortfall)} more.`;
  return {
    price, balance: known ? balance : null, after: affordable ? balance - price : null, known, affordable, shortfall, reason,
  };
}

/**
 * What the wallet in the top bar and the Shop's header say (spec 4.2). `status` is 'ready', 'loading' or 'error'. The
 * figure keeps a box of its own size, so these never change the width of the bar: loading is '----' (never a made-up 0)
 * and an error is '?'. `link` says whether the wallet opens the Shop, which only exists with an inventory.
 * @param {{ status?: string, balance?: number|null, link?: boolean }} state
 * @returns {{ status: string, figure: string, label: string }}
 */
export function walletFace({ status = 'ready', balance = null, link = true } = {}) {
  const open = link ? ' Open the shop.' : '';
  if (status === 'loading') return { status, figure: '----', label: 'Cage Cash is loading.' };
  if (status === 'error' || !Number.isInteger(balance) || balance < 0) {
    return { status: 'error', figure: '?', label: `Cage Cash could not be loaded.${link ? ' Open the shop for details.' : ''}` };
  }
  return { status: 'ready', figure: formatCash(balance), label: `Cage Cash ${formatCash(balance)}.${open}` };
}

/**
 * A request id for one open buy dialog: made when it opens and kept until it closes, so a retry is the same purchase and
 * the service charges it once. `random` and `now` are handed in for tests.
 * @param {{ random?: () => number, now?: () => number, uuid?: () => string|undefined }} [parts]
 */
export function newRequestId({
  random = Math.random, now = Date.now, uuid = () => globalThis.crypto?.randomUUID?.(),
} = {}) {
  const unique = uuid();
  return `buy-${typeof unique === 'string' && unique ? unique : `${now().toString(36)}-${Math.floor(random() * 1e9).toString(36)}`}`;
}
