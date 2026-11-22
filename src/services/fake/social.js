// The local fake's friends, requests, blocks and reports (spec 8.2, 8.7). It follows SocialApi in
// src/services/contract.js: every call resolves to a Result and never rejects, `current()` is synchronous, `subscribe(cb)`
// calls back at once and then on each change, and a snapshot's `revision` only goes up.
//
//   const social = createSocial({ store, presence, identity, now, random, onBlocked });
//   await social.add('Mara');   // { request } or, when she had already asked, { friend }
//   social.current();           // { revision, friends, incoming, outgoing, blocked }
//
// What is stored: one file per person in the device's local storage, `cage-rivals.social.<lower-case name>`, holding that
// person's friends, the requests in and out, who they blocked and the reports they made. The tab's own id is not used
// (it changes with every tab), so a person's friends follow their name, and two tabs with the same name are one person.
// Both sides of a friendship, and both ends of a request, are written by whoever acts, so a request reaches a person who
// is offline too, and every tab hears about it through the presence channel ("social-dirty") and reads the files again.
// Who is online comes from presence.js. There are no invented friends: with one tab open the list is empty.
//
// Two things this fake cannot do, which a real backend does (spec 8.7, Q16): it cannot tell two people with the same name
// apart, and a rename does not follow a person who blocked the old name. Names that are not on this device are not found.

import { FRIENDS_MAX } from '../config.js';
import { checkDisplayName, fail, ok } from '../contract.js';
import { KEYS } from './store.js';
import { makeId } from './identity.js';

const VERSION = 1;
const LIST_MAX = FRIENDS_MAX; // waiting requests in one person's inbox, and reports kept
const REPORT_LIMIT = { count: 5, windowMs: 60000 };
const ADD_LIMIT = { count: 6, windowMs: 20000 };

/** The report reasons a screen may send (there is no free text). */
export const REPORT_REASONS = Object.freeze(['abusive-name', 'harassment', 'cheating', 'spam', 'other']);

/** The id of a person: their display name in lower case (spec 8.7). */
export const personIdOf = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const WORDS = {
  full: 'That fighter\'s friends list is full. Try again later.',
  foreign: 'Friends could not be saved: this browser holds friends data from another version of the game.',
};

const emptyFile = (name = '') => ({
  version: VERSION, name, friends: [], incoming: [], outgoing: [], blocked: [], reports: [],
});

// What is read from storage is never trusted: only the fields and shapes this file writes survive.
function cleanPerson(value) {
  if (!value || typeof value !== 'object') return null;
  const id = typeof value.id === 'string' ? personIdOf(value.id) : '';
  const displayName = typeof value.displayName === 'string' ? value.displayName.slice(0, 32) : '';
  return id ? { id, displayName: displayName || id } : null;
}

function cleanFile(raw) {
  const file = emptyFile(typeof raw.name === 'string' ? raw.name.slice(0, 32) : '');
  const list = (value) => (Array.isArray(value) ? value.slice(0, 200) : []);
  for (const f of list(raw.friends)) {
    const person = cleanPerson(f);
    if (person && !file.friends.some((x) => x.id === person.id)) file.friends.push({ ...person, since: Number.isFinite(f.since) ? f.since : 0 });
  }
  for (const key of ['incoming', 'outgoing']) {
    const side = key === 'incoming' ? 'from' : 'to';
    for (const r of list(raw[key])) {
      const person = r && typeof r === 'object' ? cleanPerson(r[side]) : null;
      if (!person || typeof r.id !== 'string' || file[key].some((x) => x.id === r.id)) continue;
      file[key].push({ id: r.id.slice(0, 40), [side]: person, sentAt: Number.isFinite(r.sentAt) ? r.sentAt : 0 });
    }
  }
  for (const b of list(raw.blocked)) {
    const person = cleanPerson(b);
    if (person && !file.blocked.some((x) => x.id === person.id)) file.blocked.push(person);
  }
  for (const r of list(raw.reports)) {
    if (r && typeof r.personId === 'string' && REPORT_REASONS.includes(r.reason)) {
      file.reports.push({ personId: personIdOf(r.personId), reason: r.reason, at: Number.isFinite(r.at) ? r.at : 0 });
    }
  }
  return file;
}

/**
 * @param {object} options
 * @param {{ read(key: string): unknown, write(key: string, value: unknown): boolean }} options.store  the device store
 * @param {ReturnType<import('./presence.js').createPresence>} options.presence
 * @param {{ get(): { id: string, displayName: string } }} options.identity
 * @param {() => number} options.now
 * @param {() => number} options.random
 * @param {(personId: string) => void} [options.onBlocked]  a person was blocked: the party lets them go
 * @returns {import('../contract.js').SocialApi & { rename(oldName: string, newName: string, options?: { carry?: boolean }): void, poke(): void, isFriend(id: string): boolean, isBlocked(id: string): boolean, personFor(id: string): { id: string, displayName: string }|null, dispose(): void }}
 */
export function createSocial({ store, presence, identity, now, random, onBlocked = () => {} }) {
  const subscribers = new Set();
  let revision = 1;
  let lastSignature = '';
  const addTimes = [];
  const reportTimes = [];

  const me = () => personIdOf(identity.get().displayName);
  const myName = () => identity.get().displayName;

  // ---- Files ----
  // A file is read fresh every time: another tab may have written it a moment ago.
  function read(id) {
    const raw = store.read(KEYS.social(id));
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { file: emptyFile(), exists: false, foreign: false };
    if (raw.version !== VERSION) return { file: emptyFile(), exists: true, foreign: true };
    return { file: cleanFile(raw), exists: true, foreign: false };
  }

  // A file of another version is left as it is (nothing is written over it), like the wallet and the inventory.
  function write(id, file, name) {
    const current = store.read(KEYS.social(id));
    if (current && typeof current === 'object' && current.version !== VERSION) return false;
    return store.write(KEYS.social(id), { ...file, version: VERSION, name: file.name || name || id });
  }

  // Looks a person up by id in what is already known: friends, requests, blocks, a live tab.
  function personFor(id) {
    const key = personIdOf(id);
    const mine = read(me()).file;
    const known = mine.friends.find((x) => x.id === key) ?? mine.incoming.find((x) => x.from.id === key)?.from
      ?? mine.outgoing.find((x) => x.to.id === key)?.to ?? mine.blocked.find((x) => x.id === key);
    if (known) return { id: known.id, displayName: known.displayName };
    const live = presence.find(key);
    if (live) return { id: key, displayName: live.displayName };
    const file = read(key);
    return file.exists && file.file.name ? { id: key, displayName: file.file.name } : null;
  }

  function dirty(...ids) {
    presence.post({ type: 'social-dirty', ids: [...new Set(ids)] });
  }

  // ---- The view ----
  function friendView(entry) {
    const live = presence.find(entry.id);
    const kind = live ? live.presence : 'offline';
    // An open room beats an open party: a friend in a lobby with a free seat is joined there.
    const joinable = live?.room?.open ? { kind: 'room', code: live.room.code } : live?.party?.open ? { kind: 'party', code: live.party.id } : null;
    return {
      id: entry.id,
      displayName: live?.displayName ?? entry.displayName,
      presence: kind,
      lastSeenAt: live ? null : presence.lastSeen(entry.id),
      joinable,
      fighter: null, // the fake does not know a friend's look until they are in your party
    };
  }

  function view() {
    const { file } = read(me());
    return {
      revision,
      friends: file.friends.map(friendView),
      incoming: file.incoming.map((r) => ({ id: r.id, direction: 'in', person: { ...r.from }, sentAt: r.sentAt })),
      outgoing: file.outgoing.map((r) => ({ id: r.id, direction: 'out', person: { ...r.to }, sentAt: r.sentAt })),
      blocked: file.blocked.map((p) => ({ ...p })),
    };
  }

  const signatureOf = (state) => JSON.stringify({ ...state, revision: 0 });

  function notify({ force = false } = {}) {
    const state = view();
    const signature = signatureOf(state);
    if (!force && signature === lastSignature) return;
    lastSignature = signature;
    revision += 1;
    state.revision = revision;
    for (const cb of [...subscribers]) {
      try {
        cb(structuredClone(state));
      } catch (error) {
        console.error('[services] social subscriber failed', error);
      }
    }
  }

  // Another tab changed a file, or someone came or went: say so if what this screen shows is different.
  function poke() {
    notify();
  }
  const offDirty = presence.on('social-dirty', (message) => {
    if (Array.isArray(message.ids) && message.ids.includes(me())) poke();
  });
  const offPresence = presence.onChange(poke);
  // And once a heartbeat, for a message that never came (a tab that was frozen, a channel that lost one): the files are the
  // truth, so a tab that reads its own again is never more than a second behind. It only tells the screens if it changed.
  const offTick = presence.onTick(poke);
  lastSignature = signatureOf(view());

  // ---- Limits ----
  function limited(times, { count, windowMs }) {
    const t = now();
    while (times.length > 0 && t - times[0] > windowMs) times.shift();
    if (times.length >= count) return true;
    times.push(t);
    return false;
  }

  function befriend(mine, theirs, them, now0) {
    const self = { id: me(), displayName: myName(), since: now0 };
    if (!mine.friends.some((x) => x.id === them.id)) mine.friends.push({ ...them, since: now0 });
    if (!theirs.friends.some((x) => x.id === self.id)) theirs.friends.push(self);
    // Any other request between the two is moot now.
    mine.incoming = mine.incoming.filter((r) => r.from.id !== them.id);
    mine.outgoing = mine.outgoing.filter((r) => r.to.id !== them.id);
    theirs.incoming = theirs.incoming.filter((r) => r.from.id !== self.id);
    theirs.outgoing = theirs.outgoing.filter((r) => r.to.id !== self.id);
  }

  // Writes both files; a write that fails puts the first one back, so a request is never half there.
  function commitPair(mineId, mine, theirId, theirs, before) {
    if (write(mineId, mine, myName()) && write(theirId, theirs, theirs.name)) return true;
    write(mineId, before.mine, myName());
    write(theirId, before.theirs, before.theirs.name);
    return false;
  }

  const saveFailed = (foreign) => (foreign ? fail('STORAGE_UNAVAILABLE', WORDS.foreign) : fail('STORAGE_UNAVAILABLE'));

  function current() {
    const state = view();
    state.revision = revision;
    return state;
  }

  const api = {
    current,

    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      subscribers.add(cb);
      try {
        cb(current());
      } catch (error) {
        console.error('[services] social subscriber failed', error);
      }
      return () => subscribers.delete(cb);
    },

    async add(name) {
      const clean = checkDisplayName(name);
      if (!clean) return fail('INVALID_NAME');
      if (limited(addTimes, ADD_LIMIT)) return fail('RATE_LIMITED');
      const id = personIdOf(clean);
      const mineId = me();
      if (id === mineId) return fail('SELF_TARGET');
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      const live = presence.find(id);
      const theirs = read(id);
      // A name nobody on this device has used, a person who blocked you and one you blocked all answer alike, so a block
      // cannot be told from a name that is not there (contract.js, USER_UNAVAILABLE).
      if ((!live && !theirs.exists) || theirs.foreign || mine.blocked.some((x) => x.id === id) || theirs.file.blocked.some((x) => x.id === mineId)) {
        return fail('USER_UNAVAILABLE');
      }
      const them = { id, displayName: live?.displayName ?? (theirs.file.name || clean) };
      if (mine.friends.some((x) => x.id === id)) return fail('ALREADY_FRIENDS');
      const asked = mine.incoming.find((r) => r.from.id === id);
      if (asked) return api.accept(asked.id);
      if (mine.outgoing.some((r) => r.to.id === id)) return fail('REQUEST_PENDING');
      if (mine.friends.length >= FRIENDS_MAX) return fail('FRIEND_LIMIT');
      if (theirs.file.incoming.length >= LIST_MAX) return fail('USER_UNAVAILABLE');
      const before = { mine: structuredClone(mine), theirs: structuredClone(theirs.file) };
      const request = { id: makeId(random, 'q-', 12), sentAt: now() };
      mine.outgoing.push({ ...request, to: them });
      theirs.file.incoming.push({ ...request, from: { id: mineId, displayName: myName() } });
      theirs.file.name = theirs.file.name || them.displayName;
      if (!commitPair(mineId, mine, id, theirs.file, before)) return fail('STORAGE_UNAVAILABLE');
      dirty(id, mineId);
      notify();
      return ok({ request: { id: request.id, direction: 'out', person: them, sentAt: request.sentAt } });
    },

    async accept(requestId) {
      const mineId = me();
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      const request = mine.incoming.find((r) => r.id === requestId);
      if (!request) return fail('REQUEST_NOT_FOUND');
      if (mine.friends.length >= FRIENDS_MAX) return fail('FRIEND_LIMIT');
      const them = request.from;
      const theirs = read(them.id);
      if (theirs.foreign) return saveFailed(true);
      if (theirs.file.friends.length >= FRIENDS_MAX) return fail('FRIEND_LIMIT', WORDS.full);
      const before = { mine: structuredClone(mine), theirs: structuredClone(theirs.file) };
      befriend(mine, theirs.file, them, now());
      if (!commitPair(mineId, mine, them.id, theirs.file, before)) return fail('STORAGE_UNAVAILABLE');
      dirty(them.id, mineId);
      notify();
      return ok({ friend: friendView({ ...them, since: now() }) });
    },

    // The sender is told nothing: their request just stays "waiting" until they cancel it.
    async decline(requestId) {
      const mineId = me();
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      if (!mine.incoming.some((r) => r.id === requestId)) return fail('REQUEST_NOT_FOUND');
      mine.incoming = mine.incoming.filter((r) => r.id !== requestId);
      if (!write(mineId, mine, myName())) return fail('STORAGE_UNAVAILABLE');
      notify();
      return ok();
    },

    async cancel(requestId) {
      const mineId = me();
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      const request = mine.outgoing.find((r) => r.id === requestId);
      if (!request) return fail('REQUEST_NOT_FOUND');
      const theirs = read(request.to.id);
      const before = { mine: structuredClone(mine), theirs: structuredClone(theirs.file) };
      mine.outgoing = mine.outgoing.filter((r) => r.id !== requestId);
      theirs.file.incoming = theirs.file.incoming.filter((r) => r.id !== requestId);
      const wrote = theirs.exists && !theirs.foreign ? commitPair(mineId, mine, request.to.id, theirs.file, before) : write(mineId, mine, myName());
      if (!wrote) return fail('STORAGE_UNAVAILABLE');
      dirty(request.to.id, mineId);
      notify();
      return ok();
    },

    async remove(friendId) {
      const mineId = me();
      const id = personIdOf(friendId);
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      if (!mine.friends.some((x) => x.id === id)) return fail('FRIEND_NOT_FOUND');
      const theirs = read(id);
      mine.friends = mine.friends.filter((x) => x.id !== id);
      theirs.file.friends = theirs.file.friends.filter((x) => x.id !== mineId);
      if (!write(mineId, mine, myName())) return fail('STORAGE_UNAVAILABLE');
      if (theirs.exists) write(id, theirs.file, theirs.file.name);
      dirty(id, mineId);
      notify();
      return ok();
    },

    // Also removes the friendship, drops the requests both ways and ends any party between the two.
    async block(personId) {
      const mineId = me();
      const id = personIdOf(personId);
      if (!id) return fail('USER_UNAVAILABLE');
      if (id === mineId) return fail('SELF_TARGET');
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      const person = personFor(id) ?? { id, displayName: id };
      const theirs = read(id);
      const before = { mine: structuredClone(mine), theirs: structuredClone(theirs.file) };
      mine.friends = mine.friends.filter((x) => x.id !== id);
      mine.incoming = mine.incoming.filter((r) => r.from.id !== id);
      mine.outgoing = mine.outgoing.filter((r) => r.to.id !== id);
      theirs.file.friends = theirs.file.friends.filter((x) => x.id !== mineId);
      theirs.file.incoming = theirs.file.incoming.filter((r) => r.from.id !== mineId);
      theirs.file.outgoing = theirs.file.outgoing.filter((r) => r.to.id !== mineId);
      if (!mine.blocked.some((x) => x.id === id)) mine.blocked.push(person);
      const wrote = theirs.exists ? commitPair(mineId, mine, id, theirs.file, before) : write(mineId, mine, myName());
      if (!wrote) return fail('STORAGE_UNAVAILABLE');
      dirty(id, mineId);
      notify();
      onBlocked(id);
      return ok();
    },

    async unblock(personId) {
      const mineId = me();
      const id = personIdOf(personId);
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      if (!mine.blocked.some((x) => x.id === id)) return ok();
      mine.blocked = mine.blocked.filter((x) => x.id !== id);
      if (!write(mineId, mine, myName())) return fail('STORAGE_UNAVAILABLE');
      notify();
      return ok();
    },

    // Kept on this device, with nothing but the reason: there is nobody to send it to (spec 7.8, 8.7).
    async report(personId, reason) {
      if (!REPORT_REASONS.includes(reason)) return fail('INVALID_REASON');
      if (limited(reportTimes, REPORT_LIMIT)) return fail('RATE_LIMITED');
      const mineId = me();
      const { file: mine, foreign } = read(mineId);
      if (foreign) return saveFailed(true);
      mine.reports.push({ personId: personIdOf(personId), reason, at: now() });
      mine.reports = mine.reports.slice(-LIST_MAX);
      if (!write(mineId, mine, myName())) return fail('STORAGE_UNAVAILABLE');
      return ok();
    },

    /**
     * The person's name changed: their file follows the new name, and so do the files of everyone they are linked to. Not
     * when another tab still uses the old name (`carry: false`): a new tab starts with the name the last one saved, so
     * picking a different name there makes a second person, and the first keeps what is theirs.
     */
    rename(oldName, newName, { carry = true } = {}) {
      const from = personIdOf(oldName);
      const to = personIdOf(newName);
      if (from === to) {
        // A change of capitals: the same person, shown differently.
        const { file, exists } = read(from);
        if (exists) write(from, { ...file, name: newName }, newName);
        dirty(...file.friends.map((x) => x.id));
        notify({ force: true });
        return;
      }
      const old = read(from);
      if (carry && old.exists && !old.foreign) {
        const target = read(to);
        const merged = target.foreign ? null : target.file;
        const next = merged ?? emptyFile(newName);
        const union = (a, b, key) => [...a, ...b.filter((x) => !a.some((y) => key(y) === key(x)))];
        next.friends = union(next.friends, old.file.friends, (x) => x.id).filter((x) => x.id !== to);
        next.incoming = union(next.incoming, old.file.incoming, (x) => x.id);
        next.outgoing = union(next.outgoing, old.file.outgoing, (x) => x.id);
        next.blocked = union(next.blocked, old.file.blocked, (x) => x.id);
        next.reports = [...next.reports, ...old.file.reports].slice(-LIST_MAX);
        next.name = newName;
        if (write(to, next, newName)) {
          store.remove?.(KEYS.social(from));
          // The people linked to the old name now point at the new one.
          const ids = new Set([...next.friends.map((x) => x.id), ...next.incoming.map((r) => r.from.id), ...next.outgoing.map((r) => r.to.id)]);
          for (const id of ids) {
            const other = read(id);
            if (!other.exists || other.foreign) continue;
            const swap = (p) => (p.id === from ? { ...p, id: to, displayName: newName } : p);
            other.file.friends = other.file.friends.map(swap);
            other.file.incoming = other.file.incoming.map((r) => ({ ...r, from: swap(r.from) }));
            other.file.outgoing = other.file.outgoing.map((r) => ({ ...r, to: swap(r.to) }));
            write(id, other.file, other.file.name);
          }
          dirty(...ids, to);
        }
      }
      notify({ force: true });
    },

    poke,
    isFriend: (id) => read(me()).file.friends.some((x) => x.id === personIdOf(id)),
    isBlocked: (id) => read(me()).file.blocked.some((x) => x.id === personIdOf(id)),
    personFor,
    dispose() {
      offDirty();
      offPresence();
      offTick();
      subscribers.clear();
    },
  };
  return api;
}
