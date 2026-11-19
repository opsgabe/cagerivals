// Tests for the judges (src/gameplay/scoring.js). Run from the repo root:
//   node --test tools/tests/scoring.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { JUDGES, STAT_KINDS, decide, judgeWeights, scoreFight, scoreRound } from '../../src/gameplay/scoring.js';
import { checkEvent, readCards } from '../../src/shell/fight-contract.js';

const SEED = 7;
const stats = (fields = {}) => Object.fromEntries(STAT_KINDS.map(k => [k, fields[k] ?? [0, 0]]));
const flip = s => Object.fromEntries(Object.entries(s).map(([k, [r, b]]) => [k, [b, r]]));
const allJudges = (s, seed = SEED) => Array.from({ length: JUDGES }, (_, j) => scoreRound(s, j, seed));

// A typical close-ish round the fight produces: red busier and cleaner.
const RED_ROUND = stats({ strikes: [14, 9], significant: [8, 5], head: [4, 2], damage: [38, 24] });

test('an empty round is 10-10 for every judge', () => {
  for (const card of allJudges(stats())) assert.deepEqual(card, [10, 10]);
  for (const card of allJudges({})) assert.deepEqual(card, [10, 10]);
});

test('identical work is 10-10 whatever the judge', () => {
  const even = stats({ strikes: [10, 10], significant: [6, 6], head: [3, 3], takedowns: [1, 1], damage: [30, 30] });
  for (const card of allJudges(even)) assert.deepEqual(card, [10, 10]);
});

test('the busier, cleaner fighter wins 10-9, and the mirror is 9-10', () => {
  for (const card of allJudges(RED_ROUND)) assert.deepEqual(card, [10, 9]);
  for (const card of allJudges(flip(RED_ROUND))) assert.deepEqual(card, [9, 10]);
});

test('head shots weigh more than body and leg shots', () => {
  // Same number of clean shots each; red's land on the head, blue's on the body and legs.
  const s = stats({ strikes: [6, 6], significant: [6, 6], head: [6, 0], damage: [20, 20] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});

test('whiffs and blocked shots do not score: only landed work is in the stats', () => {
  // Blue threw a lot and landed little; there is nothing for that in the stats, so red wins on what landed.
  const s = stats({ strikes: [5, 2], significant: [3, 1], head: [1, 0], damage: [14, 5] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});

test('a knockdown wins a round that is otherwise even', () => {
  const s = stats({ strikes: [8, 8], significant: [4, 4], head: [2, 2], knockdowns: [1, 0], damage: [25, 25] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});

test('one knockdown in a competitive round is 10-9, not 10-8', () => {
  const s = stats({ strikes: [10, 9], significant: [6, 5], head: [3, 3], knockdowns: [1, 0], damage: [35, 28] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});

test('two knockdowns more is 10-8', () => {
  const s = stats({ strikes: [9, 7], significant: [5, 4], head: [3, 2], knockdowns: [2, 0], damage: [40, 22] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 8]);
  for (const card of allJudges(flip(s))) assert.deepEqual(card, [8, 10]);
});

test('heavy damage held over the round is 10-8', () => {
  const s = stats({ strikes: [24, 4], significant: [16, 2], head: [9, 1], takedowns: [1, 0], controlSeconds: [12, 0], damage: [62, 8] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 8]);
});

test('one big shot without duration stays 10-9', () => {
  // Plenty of damage from very little work: impact without duration.
  const s = stats({ strikes: [3, 1], significant: [3, 0], head: [2, 0], damage: [40, 3] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});

test('lots of work without impact stays 10-9', () => {
  const s = stats({ strikes: [30, 10], significant: [12, 3], head: [2, 0], damage: [30, 12] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});

test('three knockdowns more against nothing significant is 10-7', () => {
  const s = stats({ strikes: [12, 2], significant: [9, 0], head: [6, 0], knockdowns: [3, 0], damage: [70, 2] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 7]);
});

test('takedowns and control time score', () => {
  const s = stats({ strikes: [3, 4], significant: [1, 2], takedowns: [2, 0], controlSeconds: [10, 0], damage: [24, 8] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});

test('judges differ in taste, but each one is repeatable and seeded', () => {
  const a = [0, 1, 2].map(j => judgeWeights(j, SEED));
  assert.notDeepEqual(a[0], a[1]);
  assert.notDeepEqual(a[1], a[2]);
  assert.deepEqual(judgeWeights(1, SEED), a[1]);
  assert.notDeepEqual(judgeWeights(1, SEED + 1), a[1]);
  for (const w of a) for (const v of Object.values(w)) assert.ok(v > 0);
});

test('a close round can split the judges for some seed', () => {
  // Red lands more, blue lands harder and takes him down: taste decides it.
  const close = stats({ strikes: [12, 7], significant: [6, 4], head: [2, 2], takedowns: [0, 1], controlSeconds: [0, 3], damage: [24, 26] });
  let split = false;
  for (let seed = 0; seed < 200 && !split; seed++) {
    const cards = allJudges(close, seed).map(([r, b]) => Math.sign(r - b));
    split = cards.includes(1) && cards.includes(-1);
  }
  assert.ok(split, 'no seed split a close round');
});

test('every round card is 10-point must: someone has 10 and the other 7 to 10', () => {
  const rounds = [RED_ROUND, flip(RED_ROUND), stats(), stats({ knockdowns: [0, 3], significant: [0, 6], strikes: [0, 6] })];
  for (const r of rounds) for (const [red, blue] of allJudges(r)) {
    assert.ok(Math.max(red, blue) === 10 && Math.min(red, blue) >= 7, `${red}-${blue}`);
  }
});

test('the fight is scored round by round and read as the contract reads cards', () => {
  const big = stats({ strikes: [20, 5], significant: [12, 2], head: [7, 1], knockdowns: [2, 0], damage: [60, 10] });
  const cards = scoreFight([RED_ROUND, flip(RED_ROUND), big], SEED);
  assert.equal(cards.length, 3);
  for (const card of cards) assert.deepEqual(card, [29, 27]);
  const verdict = decide(cards);
  assert.deepEqual(verdict, { winner: 0, kind: 'unanimous', cards });
  assert.deepEqual(checkEvent({ type: 'decision', ...verdict }), []);
});

test('even fights are draws, and decide always agrees with readCards', () => {
  const cards = scoreFight([RED_ROUND, flip(RED_ROUND), stats()], SEED);
  for (const card of cards) assert.deepEqual(card, [29, 29]);
  assert.deepEqual(decide(cards), { winner: null, kind: 'draw', cards });
  for (const c of [[[29, 28], [28, 29], [29, 28]], [[29, 28], [29, 29], [29, 28]], [[29, 28], [28, 29], [28, 28]]]) {
    const v = decide(c);
    assert.deepEqual({ winner: v.winner, kind: v.kind }, readCards(c));
    assert.deepEqual(checkEvent({ type: 'decision', ...v }), []);
  }
});

test('decide copies the cards, so later changes do not leak into the verdict', () => {
  const cards = [[30, 27], [29, 28], [29, 28]];
  const v = decide(cards);
  cards[0][0] = 1;
  assert.deepEqual(v.cards[0], [30, 27]);
});

test('odd input counts as no work', () => {
  const s = { strikes: [NaN, -3], significant: ['x', null], damage: [Infinity, 2] };
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 10]);
});

test('two knockdowns in a round the other fighter out-worked are not 10-8', () => {
  const s = stats({ strikes: [4, 10], significant: [4, 10], head: [2, 5], knockdowns: [2, 0], damage: [34, 42] });
  for (const [r, b] of allJudges(s)) assert.ok(r - b < 2 && b - r < 2, `${r}-${b}`);
  const more = stats({ strikes: [4, 12], significant: [4, 12], head: [2, 5], knockdowns: [2, 0], damage: [34, 45] });
  for (const [r, b] of allJudges(more)) assert.ok(r >= 9 && b >= 9, `${r}-${b}`);
});

test('a one-sided beating with nothing back is 10-8 even short of the work count', () => {
  const s = stats({ strikes: [7, 0], significant: [7, 0], head: [7, 0], damage: [70, 0] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 8]);
});

test('a knockdown outweighs a few more clean head shots for every judge', () => {
  for (const j of [0, 1, 2]) assert.ok(judgeWeights(j, SEED).knockdowns >= 9);
  const s = stats({ strikes: [2, 5], significant: [2, 5], head: [2, 5], knockdowns: [1, 0], damage: [30, 40] });
  for (const card of allJudges(s)) assert.deepEqual(card, [10, 9]);
});
