// Tests for the fight records (src/services/records.js). Run from the repo root:
//   node --test tools/tests/records.test.mjs
// Storage here is a small fake with the same getItem and setItem as
// localStorage, so nothing touches a real browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_SEEN, RECORDS_KEY, createRecordBook, formatRecord, outcomeFor } from '../../src/services/records.js';

// A stand-in for localStorage that keeps strings in a Map.
function fakeStorage(start = {}) {
  const items = new Map(Object.entries(start));
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
  };
}

const match = (matchId, outcome, mode = 'offline', playerId = 'p1') => ({ matchId, playerId, mode, outcome });

test('a new player has an empty record in every mode', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  const record = book.get('p1');
  for (const part of ['overall', 'offline', 'private', 'casual', 'ranked']) {
    assert.deepEqual(record[part], { wins: 0, losses: 0, draws: 0 }, part);
  }
  assert.equal(book.persistent, true);
  assert.equal(book.reason, null);
});

test('wins, losses and draws add up, and format as W-L-D', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  ['win', 'win', 'loss', 'draw', 'win'].forEach((outcome, i) => book.recordMatch(match(`m${i}`, outcome)));
  assert.deepEqual(book.get('p1').offline, { wins: 3, losses: 1, draws: 1 });
  assert.equal(book.formatRecord(book.get('p1').overall), '3-1-1');
  assert.equal(formatRecord({ wins: 7, losses: 2, draws: 0 }), '7-2-0');
  assert.equal(formatRecord({}), '0-0-0');
  assert.equal(formatRecord(undefined), '0-0-0');
  assert.equal(formatRecord({ wins: -1, losses: 1.5, draws: 'x' }), '0-0-0');
});

test('the same result sent again never counts twice', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  assert.deepEqual(book.recordMatch(match('m1', 'win')), { ok: true, duplicate: false, saved: true });
  assert.deepEqual(book.recordMatch(match('m1', 'win')), { ok: true, duplicate: true, saved: true });
  // A retry that somehow says something else is still the same match.
  assert.deepEqual(book.recordMatch(match('m1', 'loss')), { ok: true, duplicate: true, saved: true });
  assert.deepEqual(book.get('p1').overall, { wins: 1, losses: 0, draws: 0 });
});

test('a retry is still a duplicate after the page reloads', () => {
  const storage = fakeStorage();
  createRecordBook({ storage }).recordMatch(match('m1', 'win'));
  const again = createRecordBook({ storage });
  assert.equal(again.recordMatch(match('m1', 'win')).duplicate, true);
  assert.deepEqual(again.get('p1').offline, { wins: 1, losses: 0, draws: 0 });
});

test('players are kept apart, and one match can count for both', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  book.recordMatch(match('m1', 'win', 'private', 'alpha'));
  book.recordMatch(match('m1', 'loss', 'private', 'beta'));
  assert.deepEqual(book.get('alpha').private, { wins: 1, losses: 0, draws: 0 });
  assert.deepEqual(book.get('beta').private, { wins: 0, losses: 1, draws: 0 });
  book.clear('alpha');
  assert.deepEqual(book.get('alpha').overall, { wins: 0, losses: 0, draws: 0 });
  assert.deepEqual(book.get('beta').overall, { wins: 0, losses: 1, draws: 0 });
  // Once cleared, the match ids are forgotten too.
  assert.equal(book.recordMatch(match('m1', 'win', 'private', 'alpha')).duplicate, false);
});

test('modes are counted apart and overall adds them all', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  book.recordMatch(match('a', 'win', 'offline'));
  book.recordMatch(match('b', 'loss', 'private'));
  book.recordMatch(match('c', 'draw', 'casual'));
  book.recordMatch(match('d', 'win', 'ranked'));
  const r = book.get('p1');
  assert.deepEqual(r.offline, { wins: 1, losses: 0, draws: 0 });
  assert.deepEqual(r.private, { wins: 0, losses: 1, draws: 0 });
  assert.deepEqual(r.casual, { wins: 0, losses: 0, draws: 1 });
  assert.deepEqual(r.ranked, { wins: 1, losses: 0, draws: 0 });
  assert.equal(formatRecord(r.overall), '2-1-1');
});

test('a no-contest counts nowhere, but a retry of it is still a duplicate', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  assert.deepEqual(book.recordMatch(match('nc', 'no-contest')), { ok: true, duplicate: false, saved: true });
  assert.deepEqual(book.get('p1').overall, { wins: 0, losses: 0, draws: 0 });
  assert.equal(book.recordMatch(match('nc', 'no-contest')).duplicate, true);
});

test('bad calls are refused and change nothing', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  for (const bad of [
    { playerId: 'p1', mode: 'offline', outcome: 'win' },
    { matchId: 'm', mode: 'offline', outcome: 'win' },
    match('m', 'win', 'tournament'),
    match('m', 'victory'),
    undefined,
  ]) {
    const answer = book.recordMatch(bad);
    assert.equal(answer.ok, false);
    assert.equal(typeof answer.reason, 'string');
  }
  assert.deepEqual(book.get('p1').overall, { wins: 0, losses: 0, draws: 0 });
});

test('a player id like __proto__ stays an ordinary player', () => {
  const book = createRecordBook({ storage: fakeStorage() });
  book.recordMatch(match('m1', 'win', 'offline', '__proto__'));
  assert.deepEqual(book.get('__proto__').offline, { wins: 1, losses: 0, draws: 0 });
  assert.deepEqual(book.get('someone').offline, { wins: 0, losses: 0, draws: 0 });
  assert.equal(Object.prototype.offline, undefined);
});

test('corrupt or old-shaped storage never crashes and is left untouched', () => {
  const shapes = ['{not json', '[]', '42', JSON.stringify({ wins: 3 }), JSON.stringify({ version: 2, players: {} })];
  for (const text of shapes) {
    const storage = fakeStorage({ [RECORDS_KEY]: text });
    const book = createRecordBook({ storage });
    assert.equal(book.persistent, false, text);
    assert.equal(typeof book.reason, 'string', text);
    assert.deepEqual(book.recordMatch(match('m1', 'win')), { ok: true, duplicate: false, saved: false }, text);
    assert.deepEqual(book.get('p1').offline, { wins: 1, losses: 0, draws: 0 }, text);
    assert.equal(book.recordMatch(match('m1', 'win')).duplicate, true, text);
    assert.equal(storage.getItem(RECORDS_KEY), text, 'what was there is never overwritten');
  }
});

test('storage that throws, or is missing, falls back to memory', () => {
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const full = { ...fakeStorage(), setItem() { throw new Error('quota'); } };
  for (const storage of [throwing, full, null, {}]) {
    const book = createRecordBook({ storage });
    assert.deepEqual(book.recordMatch(match('m1', 'win')), { ok: true, duplicate: false, saved: false });
    assert.deepEqual(book.recordMatch(match('m1', 'win')), { ok: true, duplicate: true, saved: false });
    assert.deepEqual(book.get('p1').overall, { wins: 1, losses: 0, draws: 0 });
    assert.equal(book.persistent, false);
    assert.equal(typeof book.reason, 'string');
  }
  // Node has no localStorage, so the default is missing storage too.
  const fallback = createRecordBook();
  if (globalThis.localStorage === undefined) assert.equal(fallback.persistent, false);
  fallback.recordMatch(match('m1', 'draw'));
  assert.deepEqual(fallback.get('p1').overall, { wins: 0, losses: 0, draws: 1 });
});

test('a localStorage that throws when it is opened falls back to memory', () => {
  // Browsers throw a SecurityError here when site storage is blocked.
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new Error('SecurityError'); },
  });
  try {
    const book = createRecordBook();
    assert.equal(book.persistent, false);
    assert.match(book.reason, /could not be opened/);
    assert.deepEqual(book.recordMatch(match('m1', 'win')), { ok: true, duplicate: false, saved: false });
    assert.deepEqual(book.get('p1').overall, { wins: 1, losses: 0, draws: 0 });
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
});

test('a failed write is reported, kept in memory and written once storage works again', () => {
  const storage = fakeStorage();
  const setItem = storage.setItem;
  const book = createRecordBook({ storage });
  assert.equal(book.recordMatch(match('m1', 'win')).saved, true);

  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.deepEqual(book.recordMatch(match('m2', 'win')), { ok: true, duplicate: false, saved: false });
  assert.equal(book.persistent, false);
  assert.match(book.reason, /could not be written/);
  assert.deepEqual(book.get('p1').overall, { wins: 2, losses: 0, draws: 0 });
  // A retry while storage is still full says it is still not saved.
  assert.deepEqual(book.recordMatch(match('m2', 'win')), { ok: true, duplicate: true, saved: false });

  // Another tab writes a loss meanwhile; this book still sees it.
  const other = JSON.parse(storage.getItem(RECORDS_KEY));
  other.players.p1.offline[1] = 1;
  other.players.p1.seen.push('t1');
  storage.items.set(RECORDS_KEY, JSON.stringify(other));
  assert.deepEqual(book.get('p1').overall, { wins: 2, losses: 1, draws: 0 });

  // Storage has room again: the retry writes the lost fight and says so.
  storage.setItem = setItem;
  assert.deepEqual(book.recordMatch(match('m2', 'win')), { ok: true, duplicate: true, saved: true });
  assert.equal(book.persistent, true);
  assert.equal(book.reason, null);
  const reloaded = createRecordBook({ storage });
  assert.deepEqual(reloaded.get('p1').overall, { wins: 2, losses: 1, draws: 0 });
  assert.equal(reloaded.recordMatch(match('t1', 'win')).duplicate, true);
});

test('one unreadable player does not hide or stop the others', () => {
  const good = { offline: [1, 0, 0], private: [0, 0, 0], casual: [0, 0, 0], ranked: [0, 0, 0], seen: ['g1'] };
  const bad = { offline: [1.5, 0, 0], private: [0, 0, 0], casual: [0, 0, 0], ranked: [0, 0, 0], seen: [] };
  const storage = fakeStorage({ [RECORDS_KEY]: JSON.stringify({ version: 1, players: { good, bad } }) });
  const book = createRecordBook({ storage });
  assert.equal(book.persistent, true);
  assert.match(book.reason, /'bad'/);
  assert.deepEqual(book.get('good').offline, { wins: 1, losses: 0, draws: 0 });

  // The readable player keeps saving; the unreadable entry is written back unchanged.
  assert.deepEqual(book.recordMatch(match('g2', 'win', 'offline', 'good')), { ok: true, duplicate: false, saved: true });
  let saved = JSON.parse(storage.getItem(RECORDS_KEY));
  assert.deepEqual(saved.players.good.offline, [2, 0, 0]);
  assert.deepEqual(saved.players.bad, bad);

  // A fight for the unreadable player counts in memory but is not saved over it.
  assert.deepEqual(book.recordMatch(match('b1', 'win', 'offline', 'bad')), { ok: true, duplicate: false, saved: false });
  assert.deepEqual(book.get('bad').offline, { wins: 1, losses: 0, draws: 0 });
  book.recordMatch(match('g3', 'loss', 'offline', 'good'));
  saved = JSON.parse(storage.getItem(RECORDS_KEY));
  assert.deepEqual(saved.players.bad, bad);
  assert.deepEqual(saved.players.good.offline, [2, 1, 0]);

  // Clearing that player removes the unreadable entry, and they save as normal again.
  book.clear('bad');
  assert.equal(book.reason, null);
  assert.equal(Object.hasOwn(JSON.parse(storage.getItem(RECORDS_KEY)).players, 'bad'), false);
  assert.equal(book.recordMatch(match('b2', 'draw', 'offline', 'bad')).saved, true);
  assert.deepEqual(createRecordBook({ storage }).get('bad').offline, { wins: 0, losses: 0, draws: 1 });
});

test('a storage that breaks later keeps the records in memory', () => {
  const storage = fakeStorage();
  const book = createRecordBook({ storage });
  book.recordMatch(match('m1', 'win'));
  storage.getItem = () => { throw new Error('gone'); };
  book.recordMatch(match('m2', 'loss'));
  assert.equal(book.persistent, false);
  assert.deepEqual(book.get('p1').overall, { wins: 1, losses: 1, draws: 0 });
});

test('the remembered match ids stay bounded, oldest forgotten first', () => {
  const storage = fakeStorage();
  const book = createRecordBook({ storage, maxSeen: 5 });
  for (let i = 0; i < 8; i++) book.recordMatch(match(`m${i}`, 'win'));
  const saved = JSON.parse(storage.getItem(RECORDS_KEY));
  assert.deepEqual(saved.players.p1.seen, ['m3', 'm4', 'm5', 'm6', 'm7']);
  assert.equal(book.recordMatch(match('m7', 'win')).duplicate, true);
  assert.equal(book.get('p1').offline.wins, 8);

  const big = fakeStorage();
  const defaults = createRecordBook({ storage: big });
  for (let i = 0; i < MAX_SEEN + 50; i++) defaults.recordMatch(match(`m${i}`, 'win'));
  assert.equal(MAX_SEEN, 500);
  assert.equal(JSON.parse(big.getItem(RECORDS_KEY)).players.p1.seen.length, MAX_SEEN);
});

test('two books on the same storage, like two tabs, never double count', () => {
  const storage = fakeStorage();
  const tabA = createRecordBook({ storage });
  const tabB = createRecordBook({ storage });
  tabA.recordMatch(match('m1', 'win'));
  assert.equal(tabB.recordMatch(match('m1', 'win')).duplicate, true);
  tabB.recordMatch(match('m2', 'loss'));
  assert.deepEqual(tabA.get('p1').overall, { wins: 1, losses: 1, draws: 0 });
});

test('a custom key keeps records apart', () => {
  const storage = fakeStorage();
  createRecordBook({ storage, key: 'one' }).recordMatch(match('m1', 'win'));
  assert.deepEqual(createRecordBook({ storage, key: 'two' }).get('p1').overall, { wins: 0, losses: 0, draws: 0 });
});

test('outcomeFor reads a contract result for either corner', () => {
  const ko = { winner: 0, method: 'ko', round: 2, time: 31 };
  assert.equal(outcomeFor(ko), 'win', 'offline the player is index 0, red');
  assert.equal(outcomeFor(ko, 0), 'win');
  assert.equal(outcomeFor(ko, 'red'), 'win');
  assert.equal(outcomeFor(ko, 1), 'loss');
  assert.equal(outcomeFor(ko, 'blue'), 'loss');
  assert.equal(outcomeFor({ winner: 'blue', method: 'tko' }, 'blue'), 'win');

  const decision = { winner: 1, method: 'decision', round: 3, time: 60, decision: { winner: 1, kind: 'split', cards: [[29, 28], [28, 29], [28, 29]] } };
  assert.equal(outcomeFor(decision), 'loss');
  assert.equal(outcomeFor(decision, 1), 'win');

  const draw = { winner: null, method: 'draw', round: 3, time: 60, decision: { winner: null, kind: 'draw', cards: [[29, 28], [28, 29], [28, 28]] } };
  assert.equal(outcomeFor(draw), 'draw');
  assert.equal(outcomeFor(draw, 1), 'draw');

  // A forfeit is a win for whoever is left, like any other finish.
  const forfeit = { winner: 1, method: 'forfeit', round: 1, time: 12 };
  assert.equal(outcomeFor(forfeit, 1), 'win');
  assert.equal(outcomeFor(forfeit, 0), 'loss');

  assert.equal(outcomeFor({ winner: null, method: 'no-contest', round: 1, time: 5 }), 'no-contest');
  assert.equal(outcomeFor({ winner: 0, method: 'no-contest' }), 'no-contest');
  assert.equal(outcomeFor(null), 'no-contest');
  assert.equal(outcomeFor(undefined), 'no-contest');
  assert.equal(outcomeFor({ winner: null, method: 'ko' }), 'no-contest', 'no winner and no draw counts nowhere');
  assert.equal(outcomeFor(ko, 'green'), 'no-contest', 'an unknown corner counts nowhere');
  // Names every object has are not corners.
  for (const name of ['toString', 'constructor', 'hasOwnProperty', '__proto__']) {
    assert.equal(outcomeFor({ winner: name, method: 'ko' }, name), 'no-contest', name);
  }
});

test('two tabs writing at once never lose each other\'s fight for good', () => {
  const storage = fakeStorage();
  const host = createRecordBook({ storage });
  const guest = createRecordBook({ storage });
  // The guest reads storage, then the host writes, then the guest writes
  // from what it read: storage loses the host's fight for a moment.
  guest.get('guest');
  const before = storage.items.get(RECORDS_KEY);
  host.recordMatch(match('m1', 'loss', 'private', 'host'));
  if (before === undefined) storage.items.delete(RECORDS_KEY);
  else storage.items.set(RECORDS_KEY, before);
  guest.recordMatch(match('m1', 'win', 'private', 'guest'));
  assert.equal(JSON.parse(storage.items.get(RECORDS_KEY)).players.host, undefined, 'the race happened');

  // The host's next read finds its fight missing and writes it again.
  assert.deepEqual(host.get('host').private, { wins: 0, losses: 1, draws: 0 });
  const saved = JSON.parse(storage.items.get(RECORDS_KEY)).players;
  assert.deepEqual(saved.host.private, [0, 1, 0]);
  assert.deepEqual(saved.guest.private, [1, 0, 0]);
  assert.deepEqual(guest.get('host').private, { wins: 0, losses: 1, draws: 0 });
});
