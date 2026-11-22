// The local fake's inventory (spec 8.4, 8.7): what the player owns and wears, kept on this device in
// `cage-rivals.inventory.v1` (no player id in the key: the fake's id is per tab, so anything keyed by it would be lost
// when the tab closes, finding F1). It follows the contract in src/services/contract.js (InventoryApi): every call
// resolves to a Result and never rejects, `current()` is synchronous, `subscribe(cb)` calls back at once and then on each
// change, and a snapshot's `revision` only goes up.
//
//   const inventory = createInventory({ store, roster });
//   inventory.current();                      // { revision, owned: ['skin-tan', ...], equipped: { skin: 'skin-tan', ... } }
//   await inventory.equip('shorts', 'shorts-blue');
//   inventory.notices();                      // the lines to say once about stored items that went missing; empties itself
//
// The free items in src/services/catalog.js are owned from the start. What is stored is never trusted: an item id the
// catalog does not have, or one the roster cannot dress a fighter in, is dropped on load, and an equipped item the player
// no longer owns goes back to the free default for its slot, with one notice saying so. A file from another version is
// not touched: this session runs in memory and leaves it as it is. There is no wallet yet, so a priced item cannot be
// bought and `purchase` says so (the Shop brings the wallet).

import { fail, ok } from '../contract.js';
import {
  SLOTS, availableItems, defaultEquipped, isFree,
} from '../catalog.js';
import { KEYS } from './store.js';

const VERSION = 1;
const SLOT_WORDS = { skin: 'skin tone', shorts: 'shorts', gloves: 'gloves' };

const titleCase = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// 'shorts-gold' read as words when the catalog no longer has the item: 'Gold shorts'.
function wordsFor(id, slot) {
  const name = String(id).split('-').slice(1).join(' ');
  return name ? `${titleCase(name)} ${SLOT_WORDS[slot]}` : `That ${SLOT_WORDS[slot]}`;
}

/**
 * @param {object} options
 * @param {{ read(key: string): unknown, write(key: string, value: unknown): boolean }} options.store  the device store (src/services/fake/store.js)
 * @param {object} options.roster  the fight module's roster; only the items it can dress are offered
 * @returns {import('../contract.js').InventoryApi & { notices(): string[] }}
 */
export function createInventory({ store, roster }) {
  const items = availableItems(roster);
  const byId = new Map(items.map((item) => [item.id, item]));
  const defaults = defaultEquipped(roster);
  const free = items.filter(isFree).map((item) => item.id);

  const stored = store.read(KEYS.inventory);
  // A file written by another version of the game is left alone: nothing is saved over it this session.
  const foreign = stored !== null && typeof stored === 'object' && stored.version !== VERSION;
  const messages = [];

  function load() {
    const file = !foreign && stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    const owned = new Set(free);
    for (const id of Array.isArray(file.owned) ? file.owned : []) if (byId.has(id)) owned.add(id);
    const equipped = {};
    const asked = file.equipped && typeof file.equipped === 'object' ? file.equipped : {};
    for (const slot of SLOTS) {
      const id = asked[slot];
      if (typeof id === 'string' && owned.has(id) && byId.get(id).slot === slot) {
        equipped[slot] = id;
        continue;
      }
      if (typeof id === 'string') {
        const fallback = defaults[slot] ? byId.get(defaults[slot]) : null;
        if (fallback) messages.push(`Your ${wordsFor(id, slot)} ${slot === 'skin' ? 'is' : 'are'} not available. Using ${fallback.label} ${SLOT_WORDS[slot]}.`);
      }
      if (defaults[slot]) equipped[slot] = defaults[slot];
    }
    return { revision: Number.isInteger(file.revision) && file.revision >= 0 ? file.revision : 0, owned: [...owned], equipped };
  }

  let state = load();
  const subscribers = new Set();
  const snapshot = () => ({ revision: state.revision, owned: [...state.owned], equipped: { ...state.equipped } });

  function notify() {
    for (const cb of [...subscribers]) {
      try {
        cb(snapshot());
      } catch (error) {
        console.error('[services] inventory subscriber failed', error);
      }
    }
  }

  return {
    current: snapshot,

    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      subscribers.add(cb);
      try {
        cb(snapshot());
      } catch (error) {
        console.error('[services] inventory subscriber failed', error);
      }
      return () => subscribers.delete(cb);
    },

    async catalog() {
      return ok(items.map((item) => ({ ...item })));
    },

    async equip(slot, itemId) {
      const item = byId.get(itemId);
      if (!item) return fail('ITEM_NOT_FOUND');
      if (!SLOTS.includes(slot) || item.slot !== slot) return fail('WRONG_STATE');
      if (!state.owned.includes(itemId)) return fail('ITEM_NOT_OWNED');
      if (state.equipped[slot] === itemId) return ok();
      const next = { revision: state.revision + 1, owned: state.owned, equipped: { ...state.equipped, [slot]: itemId } };
      // One write holds the whole file, so there is never half of a change on disk. The player's choice is kept only when
      // the browser kept it; a refused write leaves everything as it was and says so.
      if (!foreign && !store.write(KEYS.inventory, { version: VERSION, ...next })) return fail('STORAGE_UNAVAILABLE');
      state = next;
      notify();
      return ok();
    },

    // Nothing here can be bought until the wallet exists (step 5): a free item is already owned, a priced one has no
    // way to be paid for, and anything else is not in the catalog.
    async purchase(request) {
      const item = byId.get(request?.itemId);
      if (!item) return fail('ITEM_NOT_FOUND');
      if (state.owned.includes(item.id)) return fail('ALREADY_OWNED');
      return fail('UNSUPPORTED');
    },

    notices() {
      return messages.splice(0, messages.length);
    },
  };
}
