// The logic of the Customize tab with no DOM in it, so it runs and is tested in plain Node (spec 4.5, 5.4):
//
//   categoriesFor(...)     which categories exist: Body, Skin, Shorts, Gloves (a category with nothing in it is not listed)
//   cardsFor(...)          the item cards of one category with their states: equipped, owned, locked
//   cardAction(...)        what a click or tap on a card does: preview it, equip it, open the buy confirm, or nothing
//   createPreviewGate(...) when a hover or focus becomes a preview and when a leave restores the committed look
//
// Hair is not a category (spec D7, Q2): the fight takes hair from its default fighter, so a hair card would change
// nothing in the fight. Priced items are listed only when the service has a wallet (spec D21), so there is never a Locked
// card without a way to unlock it. Locked cards say what they cost and, when the balance is known and short, how much
// more is needed (spec 7.5).

import { SLOTS } from '../services/catalog.js';
import { bodyOptions } from './look.js';
import { formatCash } from './kit.js';

/** The categories in the order the list shows them, with what the screen calls them. */
export const CATEGORIES = Object.freeze([
  { id: 'body', label: 'Body' },
  { id: 'skin', label: 'Skin' },
  { id: 'shorts', label: 'Shorts' },
  { id: 'gloves', label: 'Gloves' },
]);

/** The camera pose each category uses (src/arena/gym/gym-camera.js POSES). */
export const POSE_OF = Object.freeze({ body: 'body', skin: 'skin', shorts: 'shorts', gloves: 'gloves' });

// What a Previewing line calls the thing it shows: 'Previewing: Olive skin'.
const NOUN = { skin: 'skin', shorts: 'shorts', gloves: 'gloves' };

/**
 * The categories that exist for this roster and service, in order. Body is there when the roster offers a body pick or a
 * body slider (it needs no inventory); a cosmetic category is there when the service has an inventory and the catalog has
 * an item for the slot.
 * @param {object} parts
 * @param {object} parts.roster
 * @param {{ id: string, slot: string, price: number }[]} [parts.items]  the catalog the service answered, or empty
 * @param {boolean} [parts.hasInventory]  the service has an inventory
 * @param {boolean} [parts.wallet]  the service has a wallet, so priced items count
 * @param {boolean} [parts.loaded]  the catalog has been answered. Until it has (or when it failed), the three cosmetic
 *   categories are listed anyway, so the grid with its skeleton cards or its message and Try again can be reached
 * @returns {{ id: string, label: string }[]}
 */
export function categoriesFor({
  roster, items = [], hasInventory = false, wallet = false, loaded = true,
}) {
  const hasBody = Object.keys(bodyOptions(roster)).length > 0 || (Array.isArray(roster?.shape) && roster.shape.length > 0);
  return CATEGORIES.filter((category) => {
    if (category.id === 'body') return hasBody;
    if (!hasInventory) return false;
    if (!loaded) return true;
    return items.some((item) => item.slot === category.id && (item.price === 0 || wallet));
  });
}

/**
 * The cards of one slot, in catalog order. State by item:
 *   equipped  the slot's equipped item (also an equip in flight: the card already says Equipped)
 *   owned     the player has it and it is not worn
 *   locked    the player does not have it (only listed when the service has a wallet); its text names the price and, when
 *             the balance is known and short, how much more is needed (spec 7.5)
 * @param {object} parts
 * @param {string} parts.slot
 * @param {{ id: string, slot: string, label: string, price: number, value: string }[]} parts.items
 * @param {{ owned: string[], equipped: Record<string, string> }} parts.inventory
 * @param {{ slot: string, itemId: string }|null} [parts.pending]  an equip that has been asked for and not answered
 * @param {string|null} [parts.previewId]  the item shown on the fighter by a hover or focus
 * @param {number|null} [parts.balance]  Cage Cash now, or null when it is not known (no wallet, or one that has not answered)
 * @param {boolean} [parts.wallet]  the service has a wallet, so priced items are listed as Locked. Defaults to whether the
 *   balance is known; a wallet that has not answered yet lists them without saying how much more is needed
 * @returns {{ id: string, slot: string, label: string, value: string, price: number, state: 'equipped'|'owned'|'locked',
 *   previewing: boolean, busy: boolean, text: string }[]}
 */
export function cardsFor({
  slot, items, inventory, pending = null, previewId = null, balance = null, wallet = undefined,
}) {
  const known = Number.isInteger(balance) && balance >= 0;
  const listsPriced = wallet ?? known;
  const owned = new Set(inventory?.owned ?? []);
  const worn = pending && pending.slot === slot ? pending.itemId : inventory?.equipped?.[slot];
  return items
    .filter((item) => item.slot === slot && (owned.has(item.id) || listsPriced))
    .map((item) => {
      const state = item.id === worn ? 'equipped' : owned.has(item.id) ? 'owned' : 'locked';
      let text = state === 'equipped' ? 'Equipped' : state === 'owned' ? 'Owned' : `Costs ${formatCash(item.price)} Cage Cash.`;
      if (state === 'locked' && known && balance < item.price) text += ` You need ${formatCash(item.price - balance)} more.`;
      return {
        id: item.id,
        slot: item.slot,
        label: item.label,
        value: item.value,
        price: item.price,
        state,
        previewing: previewId === item.id && state !== 'equipped',
        busy: Boolean(pending) && pending.itemId === item.id,
        text,
      };
    });
}

/**
 * What a click, Enter or Space on a card does (spec 4.5, D24). On a screen with hover the card does its action at once;
 * on touch the first tap previews the card and shows its action, and the action is the second tap.
 * @param {{ state: string, id: string }} card
 * @param {{ touch?: boolean, previewId?: string|null }} [context]
 * @returns {'none'|'preview'|'equip'|'buy'}
 */
export function cardAction(card, { touch = false, previewId = null } = {}) {
  if (card.state === 'equipped') return 'none';
  if (touch && previewId !== card.id) return 'preview';
  return card.state === 'locked' ? 'buy' : 'equip';
}

/** The patch a preview of this item lays over the committed look: { skin: '#...' }. */
export const previewPatch = (item) => (item && SLOTS.includes(item.slot) ? { [item.slot]: item.value } : null);

/** What the line under the fighter says while an item is previewed: 'Previewing: Gold shorts'. */
export const previewingLine = (item) => (item ? `Previewing: ${item.label} ${NOUN[item.slot] ?? ''}`.trim() : '');

/**
 * Turns pointer and focus moves over the cards into previews without flicker (spec 5.4 step 2): a card the pointer has
 * rested on for `settleMs` is previewed, and leaving restores the committed look only after `leaveMs`, so moving from one
 * card to the next never shows the committed look in between. Timers are handed in, so a test steps time by hand.
 * @param {object} parts
 * @param {(item: object) => void} parts.onPreview
 * @param {() => void} parts.onRestore
 * @param {number} [parts.settleMs]
 * @param {number} [parts.leaveMs]
 * @param {(fn: () => void, ms: number) => unknown} [parts.setTimer]
 * @param {(id: unknown) => void} [parts.clearTimer]
 */
export function createPreviewGate({
  onPreview, onRestore, settleMs = 80, leaveMs = 150,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id),
}) {
  let settle = null;
  let leave = null;
  let shown = null; // the item id on the fighter now
  const stop = (id) => { if (id !== null) clearTimer(id); return null; };
  return {
    /** The pointer or focus is on a card. */
    enter(item) {
      leave = stop(leave);
      settle = stop(settle);
      if (item.id === shown) return;
      settle = setTimer(() => {
        settle = null;
        shown = item.id;
        onPreview(item);
      }, settleMs);
    },
    /** The pointer or focus left the cards. */
    leave() {
      settle = stop(settle);
      if (shown === null || leave !== null) return;
      leave = setTimer(() => {
        leave = null;
        shown = null;
        onRestore();
      }, leaveMs);
    },
    /** Shows `item` at once and keeps it (a touch tap); leaving still restores it after the delay. */
    show(item) {
      leave = stop(leave);
      settle = stop(settle);
      shown = item.id;
      onPreview(item);
    },
    /** Drops every pending change and forgets what was shown (the tab closed, or an item was equipped). */
    reset() {
      settle = stop(settle);
      leave = stop(leave);
      shown = null;
    },
    get shown() { return shown; },
  };
}
