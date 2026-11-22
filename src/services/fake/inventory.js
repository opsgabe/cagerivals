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
// not touched: this session runs in memory and leaves it as it is.
//
// A purchase (spec 5.5, 8.4) takes the price from the wallet and puts the item in `owned` as one step. The two live in two
// files, so the order is chosen so that no state loses the player's cash without the item: the item is written first, then
// the cash is taken, and when taking the cash fails the item is taken out again. Everything between the first write and
// the end runs in one task with no await, so two presses of Buy cannot both pass the balance check. A request id that was
// used before answers with the first balance and `repeated: true`, and charges nothing more, in this tab or another.

import { fail, ok } from '../contract.js';
import {
  SLOTS, availableItems, defaultEquipped, isFree,
} from '../catalog.js';
import { KEYS } from './store.js';

const VERSION = 1;
const SLOT_WORDS = { skin: 'skin tone', shorts: 'shorts', gloves: 'gloves' };
// What a purchase says when the browser will not keep it (spec 5.5): it names the next fact the player needs, that
// nothing was charged.
const PURCHASE_NOT_KEPT = 'This browser does not allow saving, so this purchase could not be kept. Nothing was charged.';

const titleCase = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// 'shorts-gold' read as words when the catalog no longer has the item: 'Gold shorts'.
function wordsFor(id, slot) {
  const name = String(id).split('-').slice(1).join(' ');
  return name ? `${titleCase(name)} ${SLOT_WORDS[slot]}` : `That ${SLOT_WORDS[slot]}`;
}

/**
 * @param {object} options
 * @param {{ read(key: string): unknown, write(key: string, value: unknown): boolean, writeOrKeep(key: string, value: unknown, previous: unknown): boolean }} options.store  the device store (src/services/fake/store.js)
 * @param {object} options.roster  the fight module's roster; only the items it can dress are offered
 * @param {ReturnType<import('./wallet.js').createWallet>|null} [options.wallet]  what a purchase is paid from; without one nothing priced can be bought
 * @returns {import('../contract.js').InventoryApi & { notices(): string[], sync(): void }}
 */
export function createInventory({ store, roster, wallet = null }) {
  const items = availableItems(roster);
  const byId = new Map(items.map((item) => [item.id, item]));
  const defaults = defaultEquipped(roster);
  const free = items.filter(isFree).map((item) => item.id);

  const stored = store.read(KEYS.inventory);
  // A file written by another version of the game is left alone: nothing is saved over it this session.
  const foreign = stored !== null && typeof stored === 'object' && stored.version !== VERSION;
  const messages = [];

  function load(from = stored) {
    const file = !foreign && from && typeof from === 'object' && !Array.isArray(from) ? from : {};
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
  const fileOf = (s) => ({ version: VERSION, ...s });

  // Another tab of this browser may have bought or equipped something since this one last looked. Only a newer file
  // counts, and one that was refused here (held in memory) is never read back as news.
  function sync() {
    if (foreign) return;
    const file = store.read(KEYS.inventory);
    if (!file || typeof file !== 'object' || file.version !== VERSION || !Number.isInteger(file.revision) || file.revision <= state.revision) return;
    state = load(file);
    notify();
  }

  // Puts a new state on disk and in this tab as one step. A refused write changes nothing. `tell` false holds back the
  // subscribers, for the first half of a purchase that is not yet paid for.
  function commit(next, tell = true) {
    if (!foreign && !store.writeOrKeep(KEYS.inventory, fileOf(next), fileOf(state))) return false;
    state = next;
    if (tell) notify();
    return true;
  }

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
      sync();
      const item = byId.get(itemId);
      if (!item) return fail('ITEM_NOT_FOUND');
      if (!SLOTS.includes(slot) || item.slot !== slot) return fail('WRONG_STATE');
      if (!state.owned.includes(itemId)) return fail('ITEM_NOT_OWNED');
      if (state.equipped[slot] === itemId) return ok();
      const next = { revision: state.revision + 1, owned: state.owned, equipped: { ...state.equipped, [slot]: itemId } };
      // One write holds the whole file, so there is never half of a change on disk. The player's choice is kept only when
      // the browser kept it; a refused write leaves everything as it was and says so.
      if (!commit(next)) return fail('STORAGE_UNAVAILABLE');
      return ok();
    },

    async purchase(request) {
      const requestId = request?.requestId;
      if (typeof requestId !== 'string' || requestId === '') return fail('WRONG_STATE');
      const item = byId.get(request?.itemId);
      if (!item) return fail('ITEM_NOT_FOUND');
      sync();
      wallet?.sync();
      // A request id that was used before is the same purchase again: the first answer, and nothing more charged.
      const first = wallet?.answerFor(requestId) ?? null;
      if (first) return ok({ item: { ...item }, balanceAfter: first.balanceAfter, repeated: true });
      if (state.owned.includes(item.id)) return fail('ALREADY_OWNED');
      // A free item is always owned, so a price of 0 never gets here; without a wallet a priced one cannot be paid for.
      if (!wallet || isFree(item)) return fail('UNSUPPORTED');
      if (wallet.current().balance < item.price) return fail('INSUFFICIENT_FUNDS');
      const before = state;
      const next = { revision: state.revision + 1, owned: [...state.owned, item.id], equipped: state.equipped };
      if (!commit(next, false)) return fail('STORAGE_UNAVAILABLE', PURCHASE_NOT_KEPT);
      const charged = wallet.charge({ requestId, amount: item.price, itemId: item.id });
      if (!charged.ok) {
        // The cash was not taken, so the item goes back: nothing is owned that was not paid for, and nobody was told.
        commit({ revision: state.revision + 1, owned: before.owned, equipped: before.equipped }, false);
        return charged.error.code === 'STORAGE_UNAVAILABLE' ? fail('STORAGE_UNAVAILABLE', PURCHASE_NOT_KEPT) : charged;
      }
      notify();
      return ok({ item: { ...item }, balanceAfter: charged.value.balance, repeated: false });
    },

    /** Reads what another tab of this browser wrote (the page calls it on a storage event). */
    sync,

    notices() {
      return messages.splice(0, messages.length);
    },
  };
}
