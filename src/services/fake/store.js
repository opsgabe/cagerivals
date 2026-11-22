// Saved data for the local fake: a thin layer over localStorage or
// sessionStorage that never throws. Browsers can block storage (private
// modes, full disks, site settings) and another tab or a hand edit can leave
// broken JSON behind, so every read and write is guarded. When the browser
// will not keep a value, it is held in memory for this tab instead and the
// game carries on; `write` says whether the value really reached storage.
//
//   const local = createStore(globalThis.localStorage);
//   local.write('cage-rivals.example', { a: 1 });   // true when it was kept
//   local.read('cage-rivals.example');               // { a: 1 }, or null
//
// Keys every part of the fake agrees on live here too.

export const KEYS = {
  identityId: 'cage-rivals.identity.id',          // sessionStorage: one player per tab
  displayName: 'cage-rivals.identity.name',       // both: localStorage is the default for new tabs, sessionStorage this tab's own
  currentRoom: 'cage-rivals.room.current',        // sessionStorage: the room this tab is in, so a reload can come back
  registry: (code) => `cage-rivals.rooms.${code}`, // localStorage: what a joiner can check before asking the host
  history: (id) => `cage-rivals.history.${id}`,    // localStorage: finished matches for one player
  inventory: 'cage-rivals.inventory.v1',           // localStorage: what the player owns and wears, per device (not per tab)
  wallet: 'cage-rivals.wallet.v1',                 // localStorage: the Cage Cash balance and its history, per device (not per tab)
  social: (personId) => `cage-rivals.social.${personId}`, // localStorage: one person's friends, requests, blocks and reports; keyed by the lower-case display name, not the tab id
};

export function createStore(backing) {
  // Values the browser refused to keep, so this tab still sees its own writes.
  const memory = new Map();

  function readRaw(key) {
    if (memory.has(key)) return memory.get(key);
    try {
      return backing ? backing.getItem(key) : null;
    } catch {
      return null;
    }
  }

  const store = {
    // The parsed value, or null when it is missing, unreadable or broken JSON.
    read(key) {
      const raw = readRaw(key);
      if (typeof raw !== 'string') return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    // True when the value reached the browser's storage, false when it is
    // only held in memory for this tab.
    write(key, value) {
      let raw;
      try {
        raw = JSON.stringify(value);
      } catch {
        return false;
      }
      try {
        if (!backing) throw new Error('no storage');
        backing.setItem(key, raw);
        memory.delete(key);
        return true;
      } catch {
        memory.set(key, raw);
        return false;
      }
    },
    // For a change the player must be able to count on (an equip, a purchase): writes `value`, and when the browser refuses
    // puts `previous` back in this tab's memory, so a change that was refused is never read back as if it had been kept.
    // True when `value` reached the browser's storage.
    writeOrKeep(key, value, previous) {
      if (store.write(key, value)) return true;
      store.write(key, previous);
      return false;
    },
    remove(key) {
      memory.delete(key);
      try {
        backing?.removeItem(key);
      } catch {
        // Nothing more to do: the value is already gone from this tab's view.
      }
    },
  };
  return store;
}
