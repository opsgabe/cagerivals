// The local fake's wallet (spec 8.4, 8.7): the player's Cage Cash, kept on this device in `cage-rivals.wallet.v1` (no
// player id in the key: the fake's id is per tab, so anything keyed by it would be lost when the tab closes, finding F1).
// It follows WalletApi in src/services/contract.js: every call resolves to a Result and never rejects, `current()` is
// synchronous, `subscribe(cb)` calls back at once and then on each change, and a snapshot's `revision` only goes up.
//
//   const wallet = createWallet({ store, now });
//   wallet.current();                                            // { revision, balance: 0, currency: 'Cage Cash' }
//   await wallet.earn({ requestId: matchId, reason: 'fight-win', matchId, mode: 'offline' });
//   await wallet.history(20);                                    // newest first
//
// Two rules the screens lean on:
//   - A screen never sends an amount. `earn` takes a reason and the amount comes from REWARDS in src/services/catalog.js.
//   - `earn` and a purchase are idempotent on `requestId`: an id that was already used answers with the first entry and
//     `repeated: true` and changes nothing, in this tab or in another tab of the same browser (every call first reads what
//     the other tabs may have written). A retry or a second tab can therefore never pay twice.
//
// The inventory (src/services/fake/inventory.js) charges a purchase through the second, internal half of this object
// (`charge`, `answerFor`), which the page never sees: fake-service.js hands the page only the contract's four calls.
//
// What is stored is never trusted: a bad entry is dropped, and a file of another version, or one whose balance is not a
// whole number of at least 0, is left exactly as it is. This session then runs in memory and saves nothing over it. A
// write the browser refuses changes nothing and says STORAGE_UNAVAILABLE.

import { fail, ok } from '../contract.js';
import { REWARDS, rewardFor } from '../catalog.js';
import { KEYS } from './store.js';

const VERSION = 1;
const MAX_ENTRIES = 100; // the history the fake keeps
const MAX_SEEN = 200; // request ids remembered, so a repeat is told from a new one
const MAX_ID = 120; // a longer request id is not one this game makes
const CURRENCY = 'Cage Cash';
const MODES = ['offline', 'private', 'casual', 'ranked'];
const REASONS = [...Object.keys(REWARDS), 'purchase'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isWhole = (value) => Number.isInteger(value) && value >= 0;
const isId = (value) => typeof value === 'string' && value !== '' && value.length <= MAX_ID;

// An entry from storage, or null when it is not one this game could have written.
function cleanEntry(raw) {
  if (!isObject(raw) || !isId(raw.id) || !Number.isFinite(raw.at) || !Number.isInteger(raw.amount) || !isWhole(raw.balanceAfter)) return null;
  if (!REASONS.includes(raw.reason)) return null;
  const entry = { id: raw.id, at: raw.at, amount: raw.amount, reason: raw.reason, balanceAfter: raw.balanceAfter };
  if (typeof raw.matchId === 'string') entry.matchId = raw.matchId;
  if (MODES.includes(raw.mode)) entry.mode = raw.mode;
  if (typeof raw.itemId === 'string') entry.itemId = raw.itemId;
  return entry;
}

/**
 * @param {object} options
 * @param {{ read(key: string): unknown, write(key: string, value: unknown): boolean, writeOrKeep(key: string, value: unknown, previous: unknown): boolean }} options.store  the device store (src/services/fake/store.js)
 * @param {() => number} [options.now]  epoch ms
 * @returns {import('../contract.js').WalletApi & { sync(): void, answerFor(requestId: string, reason?: string): object|null,
 *   charge(request: { requestId: string, amount: number, itemId: string }): object }}
 */
export function createWallet({ store, now = () => Date.now() }) {
  const stored = store.read(KEYS.wallet);
  // A file this version cannot read is left alone: nothing is saved over it this session.
  const foreign = stored !== null && (!isObject(stored) || stored.version !== VERSION || !isWhole(stored.balance));

  function fromFile(file) {
    const entries = (Array.isArray(file.entries) ? file.entries : []).map(cleanEntry).filter(Boolean).slice(0, MAX_ENTRIES);
    const seen = [...new Set((Array.isArray(file.seen) ? file.seen : []).filter(isId))].slice(-MAX_SEEN);
    // An entry's id is a request id it answered, so it counts as seen even if the list was cut short.
    for (const entry of entries) if (!seen.includes(entry.id)) seen.push(entry.id);
    return {
      revision: Number.isInteger(file.revision) && file.revision >= 0 ? file.revision : 0,
      balance: isWhole(file.balance) ? file.balance : 0,
      entries,
      seen: seen.slice(-MAX_SEEN),
    };
  }

  let state = fromFile(!foreign && isObject(stored) ? stored : {});
  const subscribers = new Set();
  const snapshot = () => ({ revision: state.revision, balance: state.balance, currency: CURRENCY });
  const fileOf = (s) => ({ version: VERSION, ...s });

  function notify() {
    for (const cb of [...subscribers]) {
      try {
        cb(snapshot());
      } catch (error) {
        console.error('[services] wallet subscriber failed', error);
      }
    }
  }

  // What another tab of this browser may have written since this one last looked. Only a newer file counts, and a file
  // that was refused here (held in memory) is never read back as news.
  function sync() {
    if (foreign) return;
    const file = store.read(KEYS.wallet);
    if (!isObject(file) || file.version !== VERSION || !isWhole(file.balance)) return;
    if (!Number.isInteger(file.revision) || file.revision <= state.revision) return;
    state = fromFile(file);
    notify();
  }

  // Puts a new state on disk and in this tab as one step. A refused write changes nothing.
  function commit(next) {
    if (!foreign && !store.writeOrKeep(KEYS.wallet, fileOf(next), fileOf(state))) return false;
    state = next;
    notify();
    return true;
  }

  const entryFor = (id) => state.entries.find((entry) => entry.id === id) ?? null;

  // Adds one entry: the balance moves by `entry.amount`, the request id is remembered and the history keeps the newest 100.
  function book(entry) {
    return commit({
      revision: state.revision + 1,
      balance: entry.balanceAfter,
      entries: [entry, ...state.entries].slice(0, MAX_ENTRIES),
      seen: [...state.seen, entry.id].slice(-MAX_SEEN),
    });
  }

  // The first answer for a request id that was used before. An entry that has aged out of the 100 kept is answered with
  // what is still true: nothing more is paid and the balance is today's.
  function answerFor(requestId, reason = 'purchase') {
    sync();
    if (!state.seen.includes(requestId)) return null;
    return entryFor(requestId) ?? {
      id: requestId, at: 0, amount: 0, reason, balanceAfter: state.balance,
    };
  }

  return {
    current: snapshot,

    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      subscribers.add(cb);
      try {
        cb(snapshot());
      } catch (error) {
        console.error('[services] wallet subscriber failed', error);
      }
      return () => subscribers.delete(cb);
    },

    async earn(request) {
      const requestId = request?.requestId;
      if (!isId(requestId) || !Object.hasOwn(REWARDS, request?.reason) || !MODES.includes(request?.mode) || !isId(request?.matchId)) {
        return fail('WRONG_STATE');
      }
      const first = answerFor(requestId, request.reason);
      if (first) return ok({ balance: state.balance, entry: { ...first }, repeated: true });
      const amount = rewardFor(request.reason);
      const entry = {
        id: requestId, at: now(), amount, reason: request.reason, balanceAfter: state.balance + amount, matchId: request.matchId, mode: request.mode,
      };
      if (!book(entry)) return fail('STORAGE_UNAVAILABLE');
      return ok({ balance: state.balance, entry: { ...entry }, repeated: false });
    },

    async history(limit = MAX_ENTRIES) {
      sync();
      const count = Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_ENTRIES) : MAX_ENTRIES;
      return ok(state.entries.slice(0, count).map((entry) => ({ ...entry })));
    },

    // ---- the inventory's half ----

    sync,
    answerFor,

    /**
     * Takes `amount` for an item, once per request id. Synchronous on purpose: the inventory puts the item in and takes the
     * cash in one task, so two presses of Buy can never both pass the balance check.
     * @returns {{ ok: true, value: { entry: object, balance: number } } | { ok: false, error: object }}
     */
    charge({ requestId, amount, itemId }) {
      if (!isId(requestId) || !isWhole(amount) || amount === 0) return fail('WRONG_STATE');
      sync();
      if (state.balance < amount) return fail('INSUFFICIENT_FUNDS');
      const entry = {
        id: requestId, at: now(), amount: -amount, reason: 'purchase', balanceAfter: state.balance - amount, itemId,
      };
      if (!book(entry)) return fail('STORAGE_UNAVAILABLE');
      return ok({ entry: { ...entry }, balance: state.balance });
    },
  };
}
