// Fight records: how many fights each player has won, lost and drawn, kept
// per mode and added up overall. It knows no DOM and no three.js, so Node
// can test it; the page hands it a storage (localStorage by default).
//
// createRecordBook({ storage, key, maxSeen }) gives a book with:
//   get(playerId)        { overall, offline, private, casual, ranked }, each { wins, losses, draws }
//   recordMatch({ matchId, playerId, mode, outcome })
//                        { ok, duplicate, reason? }. The same (matchId, playerId) only ever
//                        counts once, so a result that is sent again never counts twice.
//   formatRecord(r)      '7-2-0': wins, losses, draws
//   clear(playerId)      forgets that player's record and the fights seen for them
//   persistent           true while the records are being saved in storage; false when
//                        storage is missing, throws, or holds something this book cannot
//                        read, and the records then live in memory until the page closes
//   reason               why persistent is false, in plain words, or null
//
// A no-contest counts nowhere, but its match id is still remembered, so a
// retry of it is reported as a duplicate like any other.
//
// What is stored, under `key`, as JSON:
//   { version: 1, players: { [playerId]: { offline: [w, l, d], private: [...], casual: [...],
//     ranked: [...], seen: [matchId, ...] } } }
// `seen` keeps only the latest maxSeen match ids per player (500 by default),
// oldest dropped first, so it cannot grow forever. A match id older than that
// would count again, which no real retry ever reaches.
//
// Storage that holds something else (an older shape, broken JSON, wrong
// numbers) is left exactly as it is, never overwritten: the book runs in
// memory and says so through persistent and reason.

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
// Player ids are used as keys, so an id such as '__proto__' must stay a plain
// key and never reach the object's prototype.
const playerOf = (players, id) => (Object.hasOwn(players, id) ? players[id] : null);
const putPlayer = (players, id, player) => Object.defineProperty(players, id, {
  value: player, enumerable: true, writable: true, configurable: true,
});

// Whether `data` is a whole, readable records object. Anything else is left alone.
function readable(data) {
  if (!isObject(data) || data.version !== VERSION || !isObject(data.players)) return false;
  return Object.values(data.players).every((player) => isObject(player)
    && MODES.every((mode) => isTriple(player[mode]))
    && Array.isArray(player.seen) && player.seen.every((id) => typeof id === 'string'));
}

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
export function createRecordBook({ storage = globalThis.localStorage, key = RECORDS_KEY, maxSeen = MAX_SEEN } = {}) {
  const limit = Number.isInteger(maxSeen) && maxSeen > 0 ? maxSeen : MAX_SEEN;
  let data = { version: VERSION, players: {} };
  let persistent = false;
  let reason = null;

  // From here on the records live in memory only.
  const goMemory = (why) => {
    persistent = false;
    reason = why;
  };

  // Reads storage into `data`. Returns false, having gone to memory, when it cannot.
  function load() {
    let text;
    try {
      text = storage.getItem(key);
    } catch (error) {
      goMemory(`storage could not be read: ${error?.message ?? error}`);
      return false;
    }
    if (text === null || text === undefined) {
      data = { version: VERSION, players: {} };
      return true;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      goMemory('the saved records are not readable, so they are left as they are');
      return false;
    }
    if (!readable(parsed)) {
      goMemory('the saved records are in a shape this version does not know, so they are left as they are');
      return false;
    }
    data = parsed;
    return true;
  }

  function save() {
    if (!persistent) return;
    try {
      storage.setItem(key, JSON.stringify(data));
    } catch (error) {
      goMemory(`storage could not be written: ${error?.message ?? error}`);
    }
  }

  // Storage is only used when it looks like storage and can be read.
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    goMemory('there is no storage, so records last until the page closes');
  } else {
    persistent = true;
    load();
  }

  // Before each change the saved copy is read again, so another tab's fights
  // are kept and a match it already counted is not counted twice here.
  const refresh = () => {
    if (persistent) load();
  };

  function get(playerId) {
    refresh();
    const player = playerOf(data.players, String(playerId)) ?? emptyPlayer();
    const overall = [0, 1, 2].map((slot) => MODES.reduce((sum, mode) => sum + player[mode][slot], 0));
    return {
      overall: asRecord(overall),
      ...Object.fromEntries(MODES.map((mode) => [mode, asRecord(player[mode])])),
    };
  }

  function recordMatch({ matchId, playerId, mode, outcome } = {}) {
    if (!isId(matchId)) return { ok: false, duplicate: false, reason: 'matchId is missing' };
    if (!isId(playerId)) return { ok: false, duplicate: false, reason: 'playerId is missing' };
    if (!MODES.includes(mode)) return { ok: false, duplicate: false, reason: `mode should be one of ${MODES.join(', ')}` };
    if (!OUTCOMES.includes(outcome)) return { ok: false, duplicate: false, reason: `outcome should be one of ${OUTCOMES.join(', ')}` };
    refresh();
    const id = String(playerId);
    const match = String(matchId);
    const player = playerOf(data.players, id) ?? emptyPlayer();
    if (player.seen.includes(match)) return { ok: true, duplicate: true };
    player.seen.push(match);
    if (player.seen.length > limit) player.seen.splice(0, player.seen.length - limit);
    if (outcome in SLOT) player[mode][SLOT[outcome]]++;
    putPlayer(data.players, id, player);
    save();
    return { ok: true, duplicate: false };
  }

  function clear(playerId) {
    refresh();
    delete data.players[String(playerId)];
    save();
  }

  return {
    get,
    recordMatch,
    formatRecord,
    clear,
    get persistent() { return persistent; },
    get reason() { return reason; },
  };
}

const CORNERS = { red: 0, blue: 1 };
const cornerIndex = (value) => (value === 0 || value === 1 ? value : CORNERS[value] ?? null);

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
