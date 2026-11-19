// Fight records: how many fights each player has won, lost and drawn, kept
// per mode and added up overall. It knows no DOM and no three.js, so Node
// can test it; the page hands it a storage (localStorage by default).
//
// createRecordBook({ storage, key, maxSeen }) gives a book with:
//   get(playerId)        { overall, offline, private, casual, ranked }, each { wins, losses, draws }
//   recordMatch({ matchId, playerId, mode, outcome })
//                        { ok, duplicate, saved, reason? }. The same (matchId, playerId) only
//                        ever counts once, so a result that is sent again never counts twice.
//                        saved is true once storage holds this match; false means it is only
//                        in memory for now, and the page may want to say so.
//   formatRecord(r)      '7-2-0': wins, losses, draws
//   clear(playerId)      forgets that player's record and the fights seen for them, including a
//                        saved record for them that could not be read
//   persistent           true while the records are being saved in storage; false when
//                        storage is missing or blocked, cannot be read or written, or holds
//                        something this book cannot read
//   reason               why persistent is false, or which players' saved records could not be
//                        read, in plain words; null when all is well
//
// A no-contest counts nowhere, but its match id is still remembered, so a
// retry of it is reported as a duplicate like any other.
//
// A fight that could not be written (storage full, say) is kept in memory and
// written again with the next change, or the next retry of that result, so it
// is not lost once storage works again.
//
// What is stored, under `key`, as JSON:
//   { version: 1, players: { [playerId]: { offline: [w, l, d], private: [...], casual: [...],
//     ranked: [...], seen: [matchId, ...] } } }
// `seen` keeps only the latest maxSeen match ids per player (500 by default),
// oldest dropped first, so it cannot grow forever. A match id older than that
// would count again, which no real retry ever reaches.
//
// Two tabs that write at almost the same moment cannot lose each other's
// fights for good: what one tab wrote is checked on its next read and written
// again if the other tab's write dropped it.
//
// Storage that holds something else (an older shape, broken JSON) is left
// exactly as it is, never overwritten: the book runs in memory and says so
// through persistent and reason. One player whose saved record cannot be read
// (wrong numbers, say) does not stop the others: their records still show
// and save, and that player's saved entry is written back unchanged.

export const MODES = Object.freeze(['offline', 'private', 'casual', 'ranked']);
export const OUTCOMES = Object.freeze(['win', 'loss', 'draw', 'no-contest']);
export const RECORDS_KEY = 'cage-rivals.records.v1';
export const MAX_SEEN = 500;

const VERSION = 1;
// Where each outcome lands in a [wins, losses, draws] triple.
const SLOT = { win: 0, loss: 1, draw: 2 };

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isTriple = (value) => Array.isArray(value) && value.length === 3 && value.every(isCount);
const isId = (value) => (typeof value === 'string' && value !== '') || Number.isFinite(value);
const emptyPlayer = () => ({ ...Object.fromEntries(MODES.map((mode) => [mode, [0, 0, 0]])), seen: [] });
const asRecord = ([wins, losses, draws]) => ({ wins, losses, draws });
const errorText = (error) => error?.message ?? String(error);
// Player ids are used as keys, so an id such as '__proto__' must stay a plain
// key and never reach the object's prototype.
const playerOf = (players, id) => (Object.hasOwn(players, id) ? players[id] : null);
const putPlayer = (players, id, player) => Object.defineProperty(players, id, {
  value: player, enumerable: true, writable: true, configurable: true,
});

// Whether one player's saved entry is whole and readable.
const readablePlayer = (player) => isObject(player)
  && MODES.every((mode) => isTriple(player[mode]))
  && Array.isArray(player.seen) && player.seen.every((id) => typeof id === 'string');

// Whether `data` is a records object this version knows. Its players are
// checked one by one when it is loaded.
const readable = (data) => isObject(data) && data.version === VERSION && isObject(data.players);

/**
 * Writes a record as wins-losses-draws. Missing or odd numbers count as 0.
 * @param {{ wins?: number, losses?: number, draws?: number }} [record]
 * @returns {string} e.g. '7-2-0'
 */
export function formatRecord(record) {
  const n = (value) => (isCount(value) ? value : 0);
  return `${n(record?.wins)}-${n(record?.losses)}-${n(record?.draws)}`;
}

/**
 * @param {object} [options]
 * @param {Storage} [options.storage]  anything with getItem and setItem; localStorage by default
 * @param {string} [options.key]       where the records are kept in storage
 * @param {number} [options.maxSeen]   match ids remembered per player
 */
export function createRecordBook(options) {
  const { key = RECORDS_KEY, maxSeen = MAX_SEEN } = options ?? {};
  const limit = Number.isInteger(maxSeen) && maxSeen > 0 ? maxSeen : MAX_SEEN;

  // The readable players, plus any changes not yet written.
  let players = {};
  // Saved entries that could not be read, by player id, kept exactly as found.
  let unreadable = {};
  // Changes made here that storage does not hold yet, oldest first:
  // { id, match, mode, outcome } for a fight, { id, clear: true } for a clear.
  let pending = [];
  // Fights written here that no later read of storage has confirmed yet.
  // Another tab that read storage just before this one wrote, and writes
  // just after, would drop them; the next read finds that out and they go
  // back to pending, to be written again.
  let written = [];
  // Why storage is not being used right now, or null: one for opening or
  // reading it, one for the last write, which only a write that works clears.
  let problem = null;
  let writeProblem = null;
  // True while what is in storage could not be read: it is never written over.
  let blocked = false;

  // Opening localStorage itself throws when the browser blocks site storage,
  // so even reading the default happens inside the try.
  let storage = null;
  try {
    storage = options?.storage !== undefined ? options.storage : globalThis.localStorage;
  } catch (error) {
    storage = null;
    problem = `storage could not be opened: ${errorText(error)}`;
  }
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    storage = null;
    problem ??= 'there is no storage, so records last until the page closes';
  }

  // Applies one change to `into`. Returns false for a fight that player has
  // already seen, which then changes nothing.
  function apply(into, change) {
    if (change.clear) {
      delete into[change.id];
      return true;
    }
    const player = playerOf(into, change.id) ?? emptyPlayer();
    if (player.seen.includes(change.match)) return false;
    player.seen.push(change.match);
    if (player.seen.length > limit) player.seen.splice(0, player.seen.length - limit);
    if (change.outcome in SLOT) player[change.mode][SLOT[change.outcome]]++;
    putPlayer(into, change.id, player);
    return true;
  }

  // Reads storage again, so another tab's fights are kept and a match it
  // already counted is not counted twice here, then lays the changes not yet
  // written on top. When storage cannot be read, what is in memory stays.
  function load() {
    if (!storage) return;
    let text;
    try {
      text = storage.getItem(key);
    } catch (error) {
      problem = `storage could not be read: ${errorText(error)}`;
      blocked = true;
      return;
    }
    let parsed = { version: VERSION, players: {} };
    if (text !== null && text !== undefined) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      if (!readable(parsed)) {
        problem = 'the saved records are not in a shape this version can read, so they are left as they are';
        blocked = true;
        return;
      }
    }
    const good = {};
    const bad = {};
    for (const [id, player] of Object.entries(parsed.players)) putPlayer(readablePlayer(player) ? good : bad, id, player);
    // A clear made here also forgets an unreadable saved entry for that player.
    pending = pending.filter((change) => {
      if (change.clear) delete bad[change.id];
      return apply(good, change) || change.clear;
    });
    const lost = written.filter((change) => !Object.hasOwn(bad, change.id) && apply(good, change));
    written = [];
    pending.push(...lost);
    players = good;
    unreadable = bad;
    problem = null;
    blocked = false;
  }

  // Writes the changes not yet written. Returns true when storage now holds
  // everything it can: all but the changes for players whose saved entry
  // could not be read, which stay in memory so that entry is not lost.
  function save() {
    if (!storage || blocked) return false;
    const writable = pending.filter((change) => !Object.hasOwn(unreadable, change.id));
    if (writable.length === 0) return true;
    const out = {};
    for (const [id, player] of Object.entries(unreadable)) putPlayer(out, id, player);
    for (const [id, player] of Object.entries(players)) if (!Object.hasOwn(unreadable, id)) putPlayer(out, id, player);
    try {
      storage.setItem(key, JSON.stringify({ version: VERSION, players: out }));
    } catch (error) {
      writeProblem = `storage could not be written: ${errorText(error)}`;
      return false;
    }
    written.push(...writable.filter((change) => !change.clear));
    pending = pending.filter((change) => Object.hasOwn(unreadable, change.id));
    writeProblem = null;
    return true;
  }

  // Whether storage holds this fight for this player.
  const isSaved = (id, match) => Boolean(storage) && !blocked
    && !Object.hasOwn(unreadable, id)
    && !pending.some((change) => change.id === id && change.match === match);

  load();

  function get(playerId) {
    load();
    // A fight another tab's write dropped is written again straight away.
    if (pending.some((change) => !change.clear && !Object.hasOwn(unreadable, change.id))) save();
    const player = playerOf(players, String(playerId)) ?? emptyPlayer();
    const overall = [0, 1, 2].map((slot) => MODES.reduce((sum, mode) => sum + player[mode][slot], 0));
    return {
      overall: asRecord(overall),
      ...Object.fromEntries(MODES.map((mode) => [mode, asRecord(player[mode])])),
    };
  }

  function recordMatch({ matchId, playerId, mode, outcome } = {}) {
    if (!isId(matchId)) return { ok: false, duplicate: false, saved: false, reason: 'matchId is missing' };
    if (!isId(playerId)) return { ok: false, duplicate: false, saved: false, reason: 'playerId is missing' };
    if (!MODES.includes(mode)) return { ok: false, duplicate: false, saved: false, reason: `mode should be one of ${MODES.join(', ')}` };
    if (!OUTCOMES.includes(outcome)) return { ok: false, duplicate: false, saved: false, reason: `outcome should be one of ${OUTCOMES.join(', ')}` };
    load();
    const change = { id: String(playerId), match: String(matchId), mode, outcome };
    const duplicate = !apply(players, change);
    if (!duplicate) pending.push(change);
    // A retry is also the moment to write a fight an earlier write lost.
    save();
    return { ok: true, duplicate, saved: isSaved(change.id, change.match) };
  }

  function clear(playerId) {
    load();
    const change = { id: String(playerId), clear: true };
    apply(players, change);
    // Only the clear itself is pending for this player now; their unreadable
    // saved entry, if any, goes with it.
    pending = pending.filter((other) => other.id !== change.id);
    delete unreadable[change.id];
    pending.push(change);
    save();
  }

  function reason() {
    if (problem || writeProblem) return problem ?? writeProblem;
    const ids = Object.keys(unreadable);
    if (ids.length === 0) return null;
    const names = ids.map((id) => `'${id}'`).join(', ');
    return `the saved record for ${names} could not be read, so it is left as it is and their fights are not saved`;
  }

  return {
    get,
    recordMatch,
    formatRecord,
    clear,
    get persistent() { return Boolean(storage) && !blocked && problem === null && writeProblem === null; },
    get reason() { return reason(); },
  };
}

const CORNERS = { red: 0, blue: 1 };
// Only 'red' and 'blue' themselves count, never a name every object has,
// such as 'toString'.
const cornerIndex = (value) => {
  if (value === 0 || value === 1) return value;
  return typeof value === 'string' && Object.hasOwn(CORNERS, value) ? CORNERS[value] : null;
};

/**
 * What a finished fight means for one player. Offline the player is always
 * fight index 0, the red corner, so offline callers can leave myCorner out.
 * Online the page passes the corner the player fought in.
 *   no result, method 'no-contest', or no winner without a draw   'no-contest'
 *   method 'draw', or a judges' draw                              'draw'
 *   the winner is my corner                                       'win'
 *   the winner is the other corner (ko, decision, forfeit, ...)   'loss'
 * @param {{ winner: 0|1|'red'|'blue'|null, method?: string, decision?: { kind?: string } }|null} result
 *   getState().result from the fight contract, or a result from the server
 * @param {0|1|'red'|'blue'} [myCorner]  0 or 'red' is red, 1 or 'blue' is blue
 * @returns {'win'|'loss'|'draw'|'no-contest'}
 */
export function outcomeFor(result, myCorner = 0) {
  if (!isObject(result) || result.method === 'no-contest') return 'no-contest';
  if (result.method === 'draw' || result.decision?.kind === 'draw') return 'draw';
  const winner = cornerIndex(result.winner);
  const me = cornerIndex(myCorner);
  if (winner === null || me === null) return 'no-contest';
  return winner === me ? 'win' : 'loss';
}
