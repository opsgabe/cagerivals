// The local fake's Quick Match (spec 8.9): tabs of one browser that are looking for a fight find each other on the presence
// bus and are put into one room of mode 'casual'. It follows MatchmakingApi in src/services/contract.js: every call resolves
// to a Result and never rejects, `current()` is synchronous, `subscribe(cb)` calls back at once and then on each change, and
// the state's `revision` only goes up.
//
//   const matchmaking = createMatchmaking({ presence, social, party, identity, gameVersion, now, setTimer, clearTimer, rooms });
//   await matchmaking.find();      // { status: 'searching', startedAt, fallbackAt, giveUpAt, ... }
//   matchmaking.current();         // later: 'found' with the opponent, then 'idle' once the room starts its match
//   await matchmaking.cancel();    // safe to repeat
//
// How two tabs are paired. Every searching tab says so in its presence heartbeat (`queue: { since, gameVersion }`; the
// heartbeat is also how a tab that went away drops out of the queue within STALE_AFTER_MS). Each tab sorts the searching
// tabs it can see, itself included, by `(since, tabId)`, the same order on every tab, and pairs them in twos from the front:
// the tab at an even place is the ELDER of the pair and the one after it the younger. Only the elder acts: it makes a room of
// mode 'casual' and sends the younger one a `qm-offer` over the bus. The younger accepts atomically (it is searching, it is
// not already pairing, same version, not blocked, not in a party of two) and joins that room; anything else is refused, the
// elder takes its room down again and does not ask that tab for a few seconds. A younger tab that is offered two rooms at
// once joins the first and refuses the second, so nobody is ever in two rooms. A third searcher is at an even place of its
// own and waits for a fourth: it never joins a full pair. Tabs of the same person are never paired, and a person you blocked
// is skipped (the one who blocked you refuses the offer without a word).
//
// Where it ends. The elder's tab is the room's authority; once the second fighter has joined, fake-service.js starts the
// match by itself a moment later (room-authority.js casualStart), so nobody readies anything. The search is over
// ('found' becomes 'idle') when the room starts its match. A pairing that does not get there in FOUND_GIVE_UP_MS, an
// opponent who leaves in between, a search that nobody ended after QUICK_MATCH_GIVE_UP_SECONDS and a pairing that falls
// through are all 'failed', with a code, so a screen can start the CPU sparring partner instead and never leaves the player
// with nothing. The service itself never starts a fight against the CPU: `fallbackAt` is only the time a screen should do it.
//
// A search also ends by itself when this tab joins any other room, or a party grows a partner (there is no queue for a party
// of two: it fights in a private room), and the service refuses to make or join another room while a pairing is on its way.

import {
  QUICK_MATCH_FALLBACK_SECONDS, QUICK_MATCH_GIVE_UP_SECONDS, REQUEST_TIMEOUT_MS, ROOM_SIZE,
} from '../config.js';
import {
  ERRORS, applyRules, defaultRules, fail, ok, parseRoomCode,
} from '../contract.js';
import { personIdOf } from './social.js';

// A tab that refused an offer, or did not answer one, is left alone this long.
export const REFUSE_MS = 4000;
// A pairing whose room has not started its match this long after it was made is given up (the room starts itself after
// CASUAL_START_DELAY_MS, so this is only for a room whose authority went away).
export const FOUND_GIVE_UP_MS = 10000;
const OFFER_MS = REQUEST_TIMEOUT_MS;

const IDLE = Object.freeze({
  startedAt: null, fallbackAt: null, giveUpAt: null, opponent: null, error: null,
});

/**
 * @param {object} options
 * @param {ReturnType<import('./presence.js').createPresence>} options.presence
 * @param {ReturnType<import('./social.js').createSocial>} options.social
 * @param {ReturnType<import('./party.js').createParty>} options.party
 * @param {{ get(): { id: string, displayName: string } }} options.identity
 * @param {string} options.gameVersion
 * @param {() => number} options.now
 * @param {(fn: () => void, ms: number) => any} options.setTimer
 * @param {(id: any) => void} options.clearTimer
 * @param {{ busy(): boolean, current(): object|null, createCasual(rules: object): Promise<object>, join(code: string): Promise<object>, leave(): Promise<object> }} options.rooms
 *   what the service lets this module do with rooms: whether this tab is in one or joining one, the room it holds, make a
 *   casual one, join one by code, leave. None of them goes through the public `rooms` guard that refuses while a pairing runs.
 * @returns {import('../contract.js').MatchmakingApi & { queueInfo(): object|null, roomChanged(room: object|null): void, interrupt(notice?: string): boolean, dispose(): void }}
 */
export function createMatchmaking({
  presence, social, party, identity, gameVersion, now, setTimer, clearTimer, rooms,
}) {
  const subscribers = new Set();
  let status = 'idle'; // idle | searching | found | failed
  let fields = { ...IDLE };
  let notice = null;
  let rules = null; // the rules of the casual room this search makes
  let revision = 0;
  let lastSignature = '';
  let giveUpTimer = null;
  let foundTimer = null;
  let attempt = null; // the offer this tab has on its way, as the elder
  let joining = false; // an offer this tab accepted is being joined, as the younger
  const refused = new Map(); // tab id -> epoch ms until which it is left alone
  let disposed = false;

  const myTab = () => identity.get().id;
  const myPerson = () => personIdOf(identity.get().displayName);
  const partnered = () => (party.current().party?.members.length ?? 0) >= 2;

  // ---- The view ----

  function searchers() {
    if (status !== 'searching') return null;
    return 1 + presence.peers().filter((p) => p.queue && p.queue.gameVersion === gameVersion && p.personId !== myPerson()).length;
  }

  function view() {
    return {
      revision,
      status,
      startedAt: fields.startedAt,
      fallbackAt: fields.fallbackAt,
      giveUpAt: fields.giveUpAt,
      opponent: fields.opponent ? { ...fields.opponent } : null,
      searchers: searchers(),
      error: fields.error ? { ...fields.error } : null,
      notice,
    };
  }

  function notify() {
    const state = view();
    const signature = JSON.stringify({ ...state, revision: 0 });
    if (signature === lastSignature) return;
    lastSignature = signature;
    revision += 1;
    state.revision = revision;
    for (const cb of [...subscribers]) {
      try {
        cb(structuredClone(state));
      } catch (error) {
        console.error('[services] matchmaking subscriber failed', error);
      }
    }
  }

  // ---- Changing the state ----

  function clearTimers() {
    if (giveUpTimer !== null) clearTimer(giveUpTimer);
    if (foundTimer !== null) clearTimer(foundTimer);
    giveUpTimer = null;
    foundTimer = null;
  }

  // Back to nothing, with a line when the player did not ask for it.
  function end(line = null) {
    clearTimers();
    status = 'idle';
    fields = { ...IDLE };
    notice = line;
    presence.publish();
    notify();
  }

  function fall(code, message = ERRORS[code]) {
    clearTimers();
    status = 'failed';
    fields = { ...IDLE, error: { code, message } };
    notice = null;
    presence.publish();
    notify();
  }

  // Paired with someone: the room is theirs and ours; its match starts by itself in a moment.
  function paired(person) {
    if (status !== 'searching') return;
    if (giveUpTimer !== null) clearTimer(giveUpTimer);
    giveUpTimer = null;
    status = 'found';
    fields = { ...fields, opponent: { id: person.personId, displayName: person.displayName } };
    foundTimer = setTimer(() => {
      foundTimer = null;
      if (status !== 'found') return;
      rooms.leave();
      fall('MATCH_UNAVAILABLE');
    }, FOUND_GIVE_UP_MS);
    presence.publish();
    notify();
  }

  // ---- Choosing who to offer ----

  const older = (a, b) => (a.since - b.since) || (a.tabId < b.tabId ? -1 : a.tabId > b.tabId ? 1 : 0);

  // The tab this one should make a room for, or null: this tab must be the elder of its pair and have a younger one next.
  function pickTarget() {
    const mine = { since: fields.startedAt, tabId: myTab(), personId: myPerson() };
    const queue = [mine];
    for (const peer of presence.peers()) {
      if (!peer.queue || peer.queue.gameVersion !== gameVersion) continue;
      if (peer.personId === mine.personId || social.isBlocked(peer.personId)) continue;
      if ((refused.get(peer.tabId) ?? 0) > now()) continue;
      queue.push({
        since: peer.queue.since, tabId: peer.tabId, personId: peer.personId, displayName: peer.displayName,
      });
    }
    queue.sort(older);
    const place = queue.findIndex((entry) => entry.tabId === mine.tabId);
    return place % 2 === 0 && place + 1 < queue.length ? queue[place + 1] : null;
  }

  async function offer(target) {
    const mine = {};
    attempt = mine;
    let made = false;
    try {
      const room = await rooms.createCasual(rules);
      if (!room.ok) {
        refused.set(target.tabId, now() + REFUSE_MS);
        return;
      }
      made = true;
      if (attempt !== mine || status !== 'searching') return;
      const answer = await presence.request(target.tabId, 'qm-offer', { code: room.value.code, gameVersion });
      if (attempt !== mine || status !== 'searching') return; // cancelled while waiting: the finally clause takes the room down
      if (answer.ok) {
        made = false; // the room is the match now
        paired(target);
        return;
      }
      refused.set(target.tabId, now() + REFUSE_MS);
    } finally {
      if (made) await rooms.leave();
      if (attempt === mine) attempt = null;
      // Somebody else may be waiting for the answer to this: try again at once.
      if (status === 'searching') setTimer(pump, 0);
    }
  }

  function pump() {
    if (disposed || status !== 'searching' || attempt || joining) return;
    const target = pickTarget();
    if (target) offer(target);
  }

  // ---- What another tab asks of this one ----

  presence.handle('qm-offer', async (args, from) => {
    if (status !== 'searching' || attempt || joining) return fail('WRONG_STATE', 'That fighter is already being matched.');
    if (args?.gameVersion !== gameVersion) return fail('VERSION_MISMATCH');
    const person = from.personId;
    // The same words for every reason, so a block cannot be told from a busy tab.
    if (!person || person === myPerson() || social.isBlocked(person) || partnered()) return fail('USER_UNAVAILABLE');
    const code = parseRoomCode(args?.code);
    if (!code) return fail('BAD_CODE');
    joining = true;
    try {
      const joined = await rooms.join(code);
      if (!joined.ok) return joined;
      if (status !== 'searching') {
        // Cancelled while joining: nobody is waiting for this tab in that room.
        await rooms.leave();
        return fail('WRONG_STATE');
      }
      const peer = presence.find(person);
      paired({ personId: person, displayName: peer?.displayName ?? person });
      return ok();
    } finally {
      joining = false;
    }
  });

  presence.onChange(() => {
    notify();
    pump();
  });
  presence.onTick(() => {
    if (status === 'searching') pump();
  });
  // A party that grows a partner has no queue (it fights in a private room).
  const offParty = party.subscribe(() => {
    if (status === 'searching' && partnered()) end('Search ended: you joined a party.');
  });

  // ---- The calls ----

  async function find(options = {}) {
    if (disposed) return fail('WRONG_STATE');
    if (status === 'searching' || status === 'found') return ok(view());
    if (partnered()) return fail('ALREADY_IN_PARTY', 'Leave your party to find an opponent, or fight your partner in a private room.');
    // A casual room left over from a search that was lost with its page (a reload) is let go first; any other room is the player's own.
    const held = rooms.current();
    if (held && held.mode === 'casual' && held.status === 'lobby') await rooms.leave();
    if (rooms.busy()) return fail('ALREADY_IN_ROOM');
    const next = applyRules({ ...defaultRules(), walkouts: false }, options?.rules ?? {});
    if (!next) return fail('INVALID_RULES');
    if (status === 'searching' || status === 'found') return ok(view()); // a second find got in while the first waited
    rules = next;
    const t = now();
    status = 'searching';
    notice = null;
    fields = {
      ...IDLE, startedAt: t, fallbackAt: t + QUICK_MATCH_FALLBACK_SECONDS * 1000, giveUpAt: t + QUICK_MATCH_GIVE_UP_SECONDS * 1000,
    };
    giveUpTimer = setTimer(() => {
      giveUpTimer = null;
      if (status === 'searching' && !attempt && !joining) fall('NO_OPPONENT');
    }, QUICK_MATCH_GIVE_UP_SECONDS * 1000);
    presence.publish();
    notify();
    pump();
    return ok(view());
  }

  async function cancel() {
    if (status === 'idle') {
      if (notice !== null) {
        notice = null;
        notify();
      }
      return ok(view());
    }
    const held = rooms.current();
    const inRoom = status === 'found' && held && held.mode === 'casual' && held.status === 'lobby';
    end();
    if (inRoom) await rooms.leave();
    return ok(view());
  }

  const api = {
    current: view,
    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      subscribers.add(cb);
      try {
        cb(structuredClone(view()));
      } catch (error) {
        console.error('[services] matchmaking subscriber failed', error);
      }
      return () => subscribers.delete(cb);
    },
    find,
    cancel,

    /** What this tab says about itself on the bus: in the queue since when, or null. */
    queueInfo() {
      return status === 'searching' ? { since: fields.startedAt, gameVersion } : null;
    },

    /** The room this tab holds changed (made, joined, started, closed): a pairing ends or falls through with it. */
    roomChanged(room) {
      if (status === 'searching') {
        // Some other room took this tab (a link, a party's room): there is nothing left to search for.
        if (room && room.status !== 'closed' && room.mode !== 'casual' && !attempt && !joining) end('Search ended: you joined a room.');
        return;
      }
      if (status !== 'found') return;
      if (!room || room.status === 'closed' || room.mode !== 'casual' || room.members.length < ROOM_SIZE) {
        if (room && room.mode === 'casual') rooms.leave();
        fall('OPPONENT_LEFT');
      } else if (room.status === 'match') {
        end(); // the match is loading: the search is over
      }
    },

    /**
     * The service is about to make or join a room for something else. A plain search ends (with a line saying so) and the
     * call may go on (true); a pairing that is already on its way does not (false), and the call is refused.
     */
    interrupt(line = 'Search ended: you joined a room.') {
      if (status === 'idle') return true;
      if (status === 'failed' || (status === 'searching' && !attempt && !joining)) {
        end(line);
        return true;
      }
      return false;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimers();
      offParty();
      subscribers.clear();
      status = 'idle';
      fields = { ...IDLE };
    },
  };
  return api;
}
