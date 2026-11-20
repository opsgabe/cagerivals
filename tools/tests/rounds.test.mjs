// Tests for rounds: the round clock (src/shell/round-clock.js), the stand-in
// judges (src/shell/standin-scoring.js) and the contract's checks for the
// round fields (src/shell/fight-contract.js). Run from the repo root:
//   node --test tools/tests/rounds.test.mjs
// The stand-in fight itself is run here too, with three.js from src/vendor
// and the model loader swapped for one that hands back a plain box, since
// Node has no images to load. How it looks is checked in the browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

import { createRoundClock, normalizeRules, DEFAULT_RULES } from '../../src/shell/round-clock.js';
import { planRecovery, stepRecovery } from '../../src/gameplay/round-recovery.js';
import { decide, judgeWeights, scoreFight, scoreRound } from '../../src/shell/standin-scoring.js';
import {
  EVENT_TYPES, KO_METHODS, PHASES, checkEvent, checkRules, checkState, readCards,
} from '../../src/shell/fight-contract.js';

const SEED = 2;
const RULES = { rounds: 3, roundSeconds: 60, breakSeconds: 15 };
const types = (bells) => bells.map((b) => `${b.type} ${b.round}${b.last ? ' last' : ''}`);

// ---- the round clock ----

test('without rules there is one endless round and no clock', () => {
  const clock = createRoundClock();
  assert.equal(clock.timed, false);
  assert.equal(clock.rounds, 1);
  assert.equal(clock.timeLeft, null);
  assert.deepEqual(clock.step(10_000), []);
  assert.equal(clock.round, 1);
  assert.equal(clock.phase, 'round');
  assert.equal(clock.elapsed, 10_000);
  assert.equal(createRoundClock(null).timed, false);
});

test('rules fill in defaults and refuse bad values', () => {
  assert.deepEqual(normalizeRules({}), { ...DEFAULT_RULES });
  assert.deepEqual(normalizeRules({ rounds: 5 }), { rounds: 5, roundSeconds: 60, breakSeconds: 15 });
  assert.equal(normalizeRules(undefined), null);
  assert.throws(() => normalizeRules({ rounds: 2 }), /rounds/);
  assert.throws(() => normalizeRules({ roundSeconds: 0 }), /roundSeconds/);
  assert.throws(() => normalizeRules({ breakSeconds: -1 }), /breakSeconds/);
  assert.throws(() => normalizeRules('3 rounds'), /object/);
});

test('a field given as undefined takes its default, like a missing one', () => {
  assert.deepEqual(normalizeRules({ rounds: 3, roundSeconds: undefined }), { rounds: 3, roundSeconds: 60, breakSeconds: 15 });
  assert.deepEqual(normalizeRules({ rounds: undefined, roundSeconds: 30, breakSeconds: undefined }), { rounds: 3, roundSeconds: 30, breakSeconds: 15 });
});

test('small steps ring each bell once, in order, through a whole fight', () => {
  const clock = createRoundClock({ rounds: 3, roundSeconds: 8, breakSeconds: 2 });
  const heard = [];
  let breakSeen = false;
  for (let i = 0; i < 2000 && clock.phase !== 'done'; i++) {
    heard.push(...clock.step(1 / 60));
    if (clock.phase === 'break') {
      breakSeen = true;
      assert.ok(clock.breakLeft >= 0 && clock.breakLeft <= 2);
      assert.equal(clock.timeLeft, 0);
    } else {
      assert.equal(clock.breakLeft, null);
    }
    assert.ok(clock.timeLeft >= 0 && clock.timeLeft <= 8);
  }
  assert.ok(breakSeen);
  assert.deepEqual(types(heard), ['roundEnd 1', 'roundStart 2', 'roundEnd 2', 'roundStart 3', 'roundEnd 3 last']);
  assert.equal(clock.phase, 'done');
  assert.equal(clock.round, 3);
  assert.deepEqual(clock.step(100), [], 'a finished clock rings no more');
});

test('one long step crosses the end of a round and the end of the break', () => {
  const clock = createRoundClock(RULES);
  clock.step(59);
  const bells = clock.step(20); // 1 s to the bell, 15 s of break, 4 s into round 2
  assert.deepEqual(types(bells), ['roundEnd 1', 'roundStart 2']);
  assert.equal(bells[0].at, 1);
  assert.equal(bells[1].at, 16);
  assert.equal(clock.phase, 'round');
  assert.equal(clock.round, 2);
  assert.equal(clock.elapsed, 4);
  assert.equal(clock.timeLeft, 56);
});

test('one huge step runs the whole fight and stops at the last bell', () => {
  const clock = createRoundClock({ rounds: 5, roundSeconds: 60, breakSeconds: 15 });
  const bells = clock.step(1e6);
  assert.deepEqual(types(bells), [
    'roundEnd 1', 'roundStart 2', 'roundEnd 2', 'roundStart 3', 'roundEnd 3', 'roundStart 4', 'roundEnd 4', 'roundStart 5', 'roundEnd 5 last',
  ]);
  assert.equal(bells.at(-1).at, 5 * 60 + 4 * 15);
  assert.equal(clock.timeLeft, 0);
});

test('a step landing exactly on the bell rings it, and no second time', () => {
  const clock = createRoundClock(RULES);
  assert.deepEqual(types(clock.step(60)), ['roundEnd 1']);
  assert.deepEqual(clock.step(0), []);
  assert.equal(clock.phase, 'break');
  assert.equal(clock.breakLeft, 15);
  assert.deepEqual(types(clock.step(15)), ['roundStart 2']);
  assert.equal(clock.timeLeft, 60);
});

test('many tiny steps that add up to the round do not miss the bell', () => {
  const clock = createRoundClock({ rounds: 1, roundSeconds: 1, breakSeconds: 0 });
  const bells = [];
  for (let i = 0; i < 10; i++) bells.push(...clock.step(0.1)); // 0.1 ten times is not exactly 1
  assert.deepEqual(types(bells), ['roundEnd 1 last']);
});

test('a zero second break goes straight into the next round', () => {
  const clock = createRoundClock({ rounds: 3, roundSeconds: 5, breakSeconds: 0 });
  assert.deepEqual(types(clock.step(5)), ['roundEnd 1', 'roundStart 2']);
});

test('bad steps move nothing', () => {
  const clock = createRoundClock(RULES);
  for (const dt of [-1, NaN, Infinity, undefined]) assert.deepEqual(clock.step(dt), []);
  assert.equal(clock.timeLeft, 60);
});

test('a knockdown at the bell: the bell is heard while the count still runs', () => {
  // The stand-in steps the clock before the count in each frame. A count
  // started 1 s before the bell with 5 s to run is still running at 0:00, so
  // the round ends and the fighter is saved.
  const clock = createRoundClock(RULES);
  clock.step(59);
  const countLeft = 5;
  const bells = clock.step(1.04);
  assert.deepEqual(types(bells), ['roundEnd 1']);
  assert.ok(countLeft - bells[0].at > 0, 'the count had time left when the bell rang');
});

test('restart puts the clock back to round 1 with a full round', () => {
  const clock = createRoundClock(RULES);
  clock.step(200);
  assert.equal(clock.round, 3);
  clock.restart();
  assert.equal(clock.round, 1);
  assert.equal(clock.phase, 'round');
  assert.equal(clock.timeLeft, 60);
  assert.equal(clock.breakLeft, null);
  assert.deepEqual(types(clock.step(60)), ['roundEnd 1']);
});

// ---- the stand-in judges ----

const stats = (fields) => ({
  strikes: [0, 0], significant: [0, 0], knockdowns: [0, 0], takedowns: [0, 0], controlSeconds: [0, 0], damage: [0, 0], ...fields,
});

test('the winner of a round gets 10 and the loser 9', () => {
  const round = stats({ strikes: [20, 10], significant: [8, 4], damage: [40, 20] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(round, judge, SEED), [10, 9]);
  const mirror = stats({ strikes: [10, 20], significant: [4, 8], damage: [20, 40] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(mirror, judge, SEED), [9, 10]);
});

test('a dominant round is 10-8', () => {
  const twoKnockdowns = stats({ strikes: [12, 10], significant: [5, 4], knockdowns: [2, 0] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(twoKnockdowns, judge, SEED), [10, 8]);
  const beating = stats({ strikes: [40, 3], significant: [25, 1], damage: [90, 5] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(beating, judge, SEED), [10, 8]);
  const dropped = stats({ strikes: [30, 2], significant: [14, 0], knockdowns: [1, 0], damage: [50, 3] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(dropped, judge, SEED), [10, 8], 'one knockdown and a beating');
  const blue = stats({ knockdowns: [0, 2], strikes: [5, 6] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(blue, judge, SEED), [8, 10]);
});

test('a modest shutout with no knockdown and little damage is still 10-9', () => {
  const shutout = stats({ strikes: [6, 0], significant: [6, 0], damage: [36, 0] });
  for (let seed = 0; seed < 50; seed++) {
    for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(shutout, judge, seed), [10, 9], `seed ${seed} judge ${judge}`);
  }
  const busier = stats({ strikes: [15, 1], significant: [8, 0], damage: [50, 2] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(busier, judge, SEED), [10, 9]);
});

test('three knockdowns while the loser lands nothing significant is 10-7', () => {
  const round = stats({ strikes: [15, 4], significant: [9, 0], knockdowns: [3, 0] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(round, judge, SEED), [10, 7]);
});

test('only a truly even round is 10-10', () => {
  const level = stats({ strikes: [12, 12], significant: [5, 5], takedowns: [1, 1], damage: [30, 30] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(level, judge, SEED), [10, 10]);
  assert.deepEqual(scoreRound({}, 0, SEED), [10, 10], 'an empty round is level');
  const oneMore = stats({ strikes: [13, 12], significant: [5, 5], damage: [30, 30] });
  for (let judge = 0; judge < 3; judge++) assert.deepEqual(scoreRound(oneMore, judge, SEED), [10, 9]);
});

test('missing or odd stats count as nothing', () => {
  assert.deepEqual(scoreRound({ strikes: [10] }, 0, SEED), [10, 9]);
  assert.deepEqual(scoreRound({ strikes: [-5, NaN] }, 0, SEED), [10, 10]);
  assert.deepEqual(scoreRound(undefined, 0, SEED), [10, 10]);
});

test('the same seed gives the same weights and cards; judges differ from each other', () => {
  assert.deepEqual(judgeWeights(1, 42), judgeWeights(1, 42));
  assert.notDeepEqual(judgeWeights(0, 42), judgeWeights(1, 42));
  assert.notDeepEqual(judgeWeights(0, 42), judgeWeights(0, 43));
  const fight = [
    stats({ strikes: [14, 9], significant: [4, 6], takedowns: [2, 0] }),
    stats({ strikes: [9, 14], significant: [6, 4], takedowns: [0, 1] }),
    stats({ strikes: [11, 10], significant: [5, 5], knockdowns: [0, 1] }),
  ];
  assert.deepEqual(scoreFight(fight, 7), scoreFight(fight, 7));
  for (const card of scoreFight(fight, 7)) for (const n of card) assert.ok(Number.isInteger(n));
});

test('a close round can split the judges', () => {
  // Red lands more, blue lands harder and takes him down: which matters more
  // depends on the judge. Find a seed where the judges disagree.
  const close = stats({ strikes: [12, 7], significant: [2, 4], takedowns: [0, 1] });
  let found = null;
  for (let seed = 0; seed < 500 && found === null; seed++) {
    const scores = [0, 1, 2].map((judge) => scoreRound(close, judge, seed));
    const reds = scores.filter(([red, blue]) => red > blue).length;
    const blues = scores.filter(([red, blue]) => blue > red).length;
    if (reds + blues === 3 && (reds === 1 || reds === 2)) found = { seed, scores };
  }
  assert.ok(found, 'some seed splits the judges on a close round');
  // Two even rounds either side make the close round decide the fight, so
  // the cards split the same way.
  const even = stats({ strikes: [5, 5] });
  const verdict = decide(scoreFight([even, close, even], found.seed));
  assert.equal(verdict.kind, 'split');
});

test('decide reads the cards as unanimous, split, majority or a draw', () => {
  assert.deepEqual(decide([[30, 27], [29, 28], [29, 28]]), { winner: 0, kind: 'unanimous', cards: [[30, 27], [29, 28], [29, 28]] });
  assert.deepEqual(decide([[27, 30], [28, 29], [28, 29]]).winner, 1);
  assert.deepEqual(decide([[29, 28], [28, 29], [29, 28]]), { winner: 0, kind: 'split', cards: [[29, 28], [28, 29], [29, 28]] });
  assert.deepEqual(decide([[28, 29], [29, 28], [28, 29]]), { winner: 1, kind: 'split', cards: [[28, 29], [29, 28], [28, 29]] });
  assert.deepEqual(decide([[29, 28], [28, 28], [29, 28]]), { winner: 0, kind: 'majority', cards: [[29, 28], [28, 28], [29, 28]] });
  assert.deepEqual(decide([[28, 28], [28, 28], [28, 29]]), { winner: null, kind: 'draw', cards: [[28, 28], [28, 28], [28, 29]] }, 'majority draw');
  assert.deepEqual(decide([[29, 28], [28, 28], [28, 29]]).kind, 'draw', 'split draw');
  assert.deepEqual(decide([[28, 28], [28, 28], [28, 28]]), { winner: null, kind: 'draw', cards: [[28, 28], [28, 28], [28, 28]] });
  assert.equal(decide([[29, 28], [28, 29], [28, 28]]).kind, 'draw', 'split draw: the cards tell the kinds of draw apart');
  assert.equal(decide([[29, 28], [28, 28], [28, 28]]).kind, 'draw', 'majority draw');
  const cards = [[29, 28], [29, 28], [29, 28]];
  const verdict = decide(cards);
  verdict.cards[0][0] = 0;
  assert.equal(cards[0][0], 29, 'decide copies the cards');
});

test('a whole fight scored and decided gives cards the contract accepts', () => {
  const fight = [
    stats({ strikes: [14, 6], significant: [6, 2], knockdowns: [1, 0] }),
    stats({ strikes: [8, 12], significant: [3, 5] }),
    stats({ strikes: [6, 15], significant: [2, 7], takedowns: [0, 2] }),
  ];
  const verdict = decide(scoreFight(fight, SEED));
  assert.deepEqual(checkEvent({ type: 'decision', ...verdict }), []);
  for (const [red, blue] of verdict.cards) assert.ok(red >= 27 && red <= 30 && blue >= 27 && blue <= 30);
});

// ---- the contract's checks ----

const fighter = (name) => ({ name, health: 80, stamina: 50, maxStamina: 100, exhausted: false, height: 1.8, mass: 84 });
const oldState = () => ({ phase: 'fight', round: 1, timeLeft: null, winner: null, knockdown: null, fighters: [fighter('You'), fighter('CPU')] });
const roundState = (fields) => ({ ...oldState(), rounds: 3, timeLeft: 42, result: null, ...fields });
const decided = { winner: 1, kind: 'split', cards: [[29, 28], [28, 29], [28, 29]] };

test('the new names are in the contract lists', () => {
  assert.ok(PHASES.includes('break'));
  for (const type of ['roundStart', 'roundEnd', 'decision']) assert.ok(EVENT_TYPES.includes(type));
  for (const method of ['decision', 'draw']) assert.ok(KO_METHODS.includes(method));
});

test('an old-style state, with no round fields, still has no problems', () => {
  assert.deepEqual(checkState(oldState()), []);
  assert.deepEqual(checkState({ ...oldState(), phase: 'over', winner: 0 }), [], 'no result needed when rounds is not reported');
  assert.deepEqual(checkState(oldState(), RULES), []);
});

test('good round states pass', () => {
  assert.deepEqual(checkState(roundState({ round: 2 }), RULES), []);
  assert.deepEqual(checkState(roundState({ phase: 'break', timeLeft: 0, breakLeft: 9.5 }), RULES), []);
  assert.deepEqual(checkState(roundState({
    phase: 'over', winner: 0, round: 2, result: { winner: 0, method: 'ko', round: 2, time: 31.4 },
  }), RULES), []);
  assert.deepEqual(checkState(roundState({
    phase: 'ko', winner: 0, result: { winner: 0, method: 'countout', round: 1, time: 12 },
  }), RULES), [], 'a result may show during the knockout');
  assert.deepEqual(checkState(roundState({
    phase: 'over', winner: 1, round: 3, timeLeft: 0, result: { winner: 1, method: 'decision', round: 3, time: 60, decision: decided },
  }), RULES), []);
  assert.deepEqual(checkState(roundState({
    phase: 'over', winner: null, round: 3, timeLeft: 0,
    result: { winner: null, method: 'draw', round: 3, time: 60, decision: { winner: null, kind: 'draw', cards: [[29, 28], [28, 28], [28, 29]] } },
  }), RULES), []);
});

test('bad round states are each reported', () => {
  const problems = (fields, rules = RULES) => checkState(roundState(fields), rules);
  const has = (list, words) => assert.ok(list.some((line) => line.includes(words)), `expected "${words}" in ${JSON.stringify(list)}`);
  has(problems({ round: 4 }), 'past the 3 rounds');
  has(problems({ rounds: 0 }), 'getState().rounds');
  has(problems({ timeLeft: 61 }), 'getState().timeLeft');
  has(problems({ timeLeft: -1 }), 'getState().timeLeft');
  has(problems({ phase: 'break', breakLeft: undefined }), 'getState().breakLeft');
  has(problems({ phase: 'fight', breakLeft: 4 }), "only be set while the phase is 'break'");
  has(problems({ phase: 'break', breakLeft: 3, round: 3 }), 'no round left');
  has(problems({ phase: 'break', breakLeft: 3, knockdown: { fighter: 0, secondsLeft: 2, progress: 0.2 } }), 'knockdown should be null');
  has(problems({ phase: 'over', winner: 0 }), 'result is missing');
  has(problems({ result: { winner: 0, method: 'ko', round: 1, time: 3 } }), 'once the fight is decided');
  const over = (result, winner = result.winner) => problems({ phase: 'over', winner, result });
  has(over({ winner: 0, method: 'knockout', round: 1, time: 3 }), 'result.method');
  has(over({ winner: 0, method: 'ko', round: 4, time: 3 }), 'past the 3 rounds');
  has(over({ winner: 0, method: 'ko', round: 1, time: 75 }), 'result.time');
  has(over({ winner: 0, method: 'ko', round: 1, time: 3 }, 1), 'but getState().winner is 1');
  has(over({ winner: 0, method: 'draw', round: 3, time: 60, decision: { winner: null, kind: 'draw', cards: decided.cards } }), "null when the method is 'draw'");
  has(over({ winner: 0, method: 'decision', round: 3, time: 60 }), 'result.decision is missing');
  has(over({ winner: 0, method: 'ko', round: 1, time: 3, decision: decided }), 'only be there for a decision');
  has(over({ winner: 1, method: 'decision', round: 3, time: 60, decision: { ...decided, cards: [[29, 28], [28, 29]] } }), 'decision.cards');
  has(over({ winner: 1, method: 'decision', round: 3, time: 60, decision: { ...decided, cards: [[29.5, 28], [28, 29], [28, 29]] } }), 'decision.cards');
  has(over({ winner: 1, method: 'decision', round: 3, time: 60, decision: { ...decided, kind: 'close' } }), 'decision.kind');
  has(over({ winner: 1, method: 'decision', round: 3, time: 60, decision: { ...decided, winner: 0 } }), "the fight's winner is 1");
  has(over({ winner: 1, method: 'decision', round: 3, time: 60, decision: { ...decided, kind: 'draw' } }), "null when the kind is 'draw'");

  // The verdict has to be what the cards say.
  const judged = (decision) => over({ winner: decision.winner, method: 'decision', round: 3, time: 60, decision });
  has(judged({ winner: 0, kind: 'unanimous', cards: [[27, 30], [27, 30], [27, 30]] }), 'the cards [[27,30],[27,30],[27,30]] give 1');
  has(judged({ winner: 0, kind: 'unanimous', cards: [[30, 27], [27, 30], [30, 27]] }), "make it 'split'");
  has(judged({ winner: 1, kind: 'majority', cards: [[28, 29], [28, 29], [27, 30]] }), "make it 'unanimous'");
  has(judged({ winner: 0, kind: 'split', cards: [[0, 0], [0, 0], [0, 0]] }), '3 rounds of 10-point scoring cannot give');
  has(judged({ winner: 0, kind: 'unanimous', cards: [[300, 1], [300, 1], [300, 1]] }), '3 rounds of 10-point scoring cannot give');
  has(judged({ winner: 0, kind: 'unanimous', cards: [[50, 45], [50, 45], [50, 45]] }), '3 rounds of 10-point scoring cannot give');
});

test('round events are checked, and old events still pass', () => {
  assert.deepEqual(checkEvent({ type: 'roundStart', round: 2 }), []);
  assert.deepEqual(checkEvent({ type: 'roundEnd', round: 1 }), []);
  assert.deepEqual(checkEvent({ type: 'roundEnd', round: 1, stats: { strikes: [12, 9], knockdowns: [1, 0], controlSeconds: [14.5, 0] } }), []);
  assert.deepEqual(checkEvent({ type: 'decision', ...decided }), []);
  assert.deepEqual(checkEvent({ type: 'decision', winner: null, kind: 'draw', cards: [[28, 28], [28, 28], [28, 28]] }), []);
  assert.deepEqual(checkEvent({ type: 'ko', winner: 0 }), []);
  assert.deepEqual(checkEvent({ type: 'ko', winner: 0, method: 'countout', round: 2, time: 41.2 }), []);

  assert.notDeepEqual(checkEvent({ type: 'roundStart' }), []);
  assert.notDeepEqual(checkEvent({ type: 'roundStart', round: 0 }), []);
  assert.notDeepEqual(checkEvent({ type: 'roundEnd', round: 1, stats: { strikes: [12] } }), []);
  assert.notDeepEqual(checkEvent({ type: 'roundEnd', round: 1, stats: [1, 2] }), []);
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: 0, kind: 'split' }), []);
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: 0, kind: 'draw', cards: decided.cards }), []);
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: null, kind: 'unanimous', cards: decided.cards }), []);
  // A 'decision' event whose verdict the cards contradict, or whose cards no fight could give.
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: 0, kind: 'unanimous', cards: [[27, 30], [27, 30], [27, 30]] }), []);
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: 1, kind: 'majority', cards: [[28, 29], [28, 29], [27, 30]] }), []);
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: 0, kind: 'split', cards: [[0, 0], [0, 0], [0, 0]] }), []);
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: 0, kind: 'unanimous', cards: [[300, 1], [300, 1], [300, 1]] }), []);
  assert.notDeepEqual(checkEvent({ type: 'decision', winner: 0, kind: 'unanimous', cards: [[30, 27], [27, 30], [30, 27]] }), []);
  assert.deepEqual(checkEvent({ type: 'decision', winner: 1, kind: 'majority', cards: [[47, 48], [48, 47], [47, 48]] }).length, 1,
    'a 5 round split called majority is one problem');
  assert.deepEqual(checkEvent({ type: 'decision', winner: 0, kind: 'unanimous', cards: [[10, 9], [10, 8], [10, 9]] }), [], 'a one round fight');
  assert.notDeepEqual(checkEvent({ type: 'ko', winner: 0, round: 1.5 }), []);
  assert.notDeepEqual(checkEvent({ type: 'ko', winner: 0, time: -2 }), []);
});

test('checkRules accepts the issue rules and nothing odd', () => {
  assert.deepEqual(checkRules(undefined), []);
  assert.deepEqual(checkRules(RULES), []);
  assert.deepEqual(checkRules({ rounds: 5, roundSeconds: 300, breakSeconds: 60 }), []);
  assert.equal(checkRules({ rounds: 4, roundSeconds: 60, breakSeconds: 15 }).length, 1);
  // The contract asks the page for all three fields; only the stand-in's clock forgives a missing one.
  assert.equal(checkRules({ rounds: 3 }).length, 2);
  assert.equal(checkRules('three').length, 1);
});

test('readCards gives the same verdict as decide', () => {
  for (const cards of [
    [[30, 27], [29, 28], [29, 28]], [[29, 28], [28, 29], [29, 28]], [[29, 28], [28, 28], [29, 28]],
    [[28, 28], [28, 28], [28, 29]], [[29, 28], [28, 28], [28, 29]], [[28, 28], [28, 28], [28, 28]],
  ]) {
    const { winner, kind } = decide(cards);
    assert.deepEqual(readCards(cards), { winner, kind });
  }
});

// ---- the stand-in fight, run in Node ----

// 'three' is a bare name the page maps in its import map; here it maps to the
// vendored copy. people-bake.js needs real model images, so it is swapped for
// a box of the right height. Neither change touches the fight's own code.
const THREE_URL = new URL('../../src/vendor/three/three.module.js', import.meta.url).href;
const FAKE_BAKE = `data:text/javascript,${encodeURIComponent(`import * as THREE from '${THREE_URL}';
export async function loadCharacter() { return { image: null }; }
export function bakeFigure() { const g = new THREE.BoxGeometry(0.5, 1.8, 0.3); g.computeBoundingBox(); return g; }`)}`;
const HOOKS = `data:text/javascript,${encodeURIComponent(`
export async function resolve(name, context, next) {
  if (name === 'three') return { url: ${JSON.stringify(THREE_URL)}, shortCircuit: true };
  if (name.endsWith('/people-bake.js')) return { url: ${JSON.stringify(FAKE_BAKE)}, shortCircuit: true };
  return next(name, context);
}`)}`;
register(HOOKS);
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
const { createFight } = await import('../../src/shell/standin-fight.js');
const { Scene } = await import('three');

const ARENA = { bounds: { shape: 'octagon', inradius: 4.4, floorY: 0.9 }, spawnPoints: { red: { x: -2.6, z: 0 }, blue: { x: 2.6, z: 0 } } };

// Plays a fight at 30 frames a second until it is over or `seconds` run out,
// checking every state against the rules it was given and every event.
async function play({ rules, script, seconds = 400, dt = () => 1 / 30 }) {
  const fight = await createFight({ scene: new Scene(), arena: ARENA, fighters: [{}, {}], rules, script });
  const events = [];
  const problems = new Set();
  fight.onEvent((event) => {
    events.push(event);
    for (const problem of checkEvent(event)) problems.add(problem);
  });
  let t = 0;
  for (let frame = 0; t < seconds; frame++) {
    const step = dt(frame);
    fight.update(step);
    t += Number.isFinite(step) ? step : 0;
    for (const problem of checkState(fight.getState(), rules)) problems.add(problem);
    if (fight.getState().phase === 'over') break;
  }
  const state = fight.getState();
  fight.dispose();
  return { state, events, problems: [...problems], t };
}

test("'decision' without rules still ends, by the old finish-off", async () => {
  for (const script of ['decision', 'fast,decision']) {
    const { state, problems } = await play({ script, seconds: 600 });
    assert.equal(state.phase, 'over', script);
    assert.notEqual(state.winner, null, script);
    assert.ok(['ko', 'countout'].includes(state.result.method), script);
    assert.deepEqual(problems, [], script);
  }
});

test("'fast,decision' with rules goes the distance to a decision the contract accepts", async () => {
  const runs = [await play({ rules: RULES, script: 'fast,decision' }), await play({ rules: RULES, script: 'fast,decision' })];
  const [{ state, events, problems }] = runs;
  assert.deepEqual(problems, []);
  assert.equal(state.phase, 'over');
  assert.ok(['decision', 'draw'].includes(state.result.method));
  assert.equal(state.result.round, 3);
  assert.equal(state.result.time, 8, 'fast rounds are 8 seconds');
  const sequence = events.map((e) => e.type).filter((type) => ['start', 'roundStart', 'roundEnd', 'decision', 'ko'].includes(type));
  assert.deepEqual(sequence, ['start', 'roundStart', 'roundEnd', 'roundStart', 'roundEnd', 'roundStart', 'roundEnd', 'decision']);
  assert.deepEqual(runs[1].state.result, state.result, 'the same fight gives the same cards');
});

test("'fast' keeps rules shorter than its own timing", async () => {
  const rules = { rounds: 3, roundSeconds: 5, breakSeconds: 1 };
  for (const script of ['fast', 'fast,decision']) {
    const { state, problems } = await play({ rules, script });
    assert.deepEqual(problems, [], script);
    assert.equal(state.phase, 'over', script);
  }
  const { state } = await play({ rules, script: 'fast,decision' });
  assert.equal(state.result.time, 5);
});

test('a bad dt moves nothing and the fight carries on', async () => {
  for (const bad of [NaN, undefined]) {
    const { state, events, problems } = await play({ rules: { rounds: 3 }, script: 'fast', dt: (frame) => (frame === 1 ? bad : 1 / 30) });
    assert.deepEqual(problems, []);
    assert.equal(state.phase, 'over');
    assert.ok(events.some((e) => e.type === 'ko'), 'the script still lands its knockout');
  }
});

test('each fighter reports where he stands on the mat and whether he is down', async () => {
  const fight = await createFight({ scene: new Scene(), arena: ARENA, fighters: [{}, {}], rules: RULES, script: 'fast' });
  let sawDown = false;
  for (let frame = 0; frame < 30 * 60 && fight.getState().phase !== 'over'; frame++) {
    fight.update(1 / 30);
    for (const f of fight.getState().fighters) {
      assert.ok(Number.isFinite(f.x) && Number.isFinite(f.z), 'x and z are finite metres');
      assert.equal(typeof f.down, 'boolean');
      sawDown ||= f.down;
    }
  }
  assert.ok(sawDown, 'the knockout shows a fighter down');
  fight.dispose();
});

// The 'decision' fight with rules gasses fighters out often enough that one
// climbs back on his own (during a count), not only through a break or a get-up.
test('a gassed fighter recovers at 20% of his max stamina, as in the real fight', async () => {
  const fight = await createFight({ scene: new Scene(), arena: ARENA, fighters: [{}, {}], rules: RULES, script: 'decision' });
  let recoveries = 0;
  let before = fight.getState();
  for (let frame = 0; frame < 30 * 400 && before.phase !== 'over'; frame++) {
    fight.update(1 / 30);
    const now = fight.getState();
    now.fighters.forEach((f, i) => {
      const was = before.fighters[i];
      // Only the slow climb back counts, not a full tank at the break or the stamina for getting up.
      if (!was.exhausted || f.exhausted || f.stamina - was.stamina > 1) return;
      recoveries++;
      assert.ok(was.stamina < 0.2 * f.maxStamina && f.stamina >= 0.2 * f.maxStamina,
        `recovered at ${f.stamina.toFixed(2)} of ${f.maxStamina}`);
    });
    before = now;
  }
  fight.dispose();
  assert.ok(recoveries > 0, 'someone gasses out and climbs back on his own');
});

// ---- the recovery floor between rounds ----

test('the recovery plan lifts 3 hp to the floor and 80 hp to 90, and refills stamina to the cap', () => {
  const low = planRecovery(3, 12, 80, 15);
  assert.equal(low.health, 50);
  assert.equal(low.stamina, 80, 'the cap lost to exhaustion stays lost');
  const high = planRecovery(80, 100, 100, 15);
  assert.equal(high.health, 90, 'above the floor he still gets the normal heal');
  assert.equal(planRecovery(98, 100, 100, 15).health, 100, 'health never passes 100');
  assert.equal(planRecovery(3, 0, 100, 0).health, 50, 'a 0 s break plans the same targets');
});

test('the climb moves both bars up each frame and stops on the targets', () => {
  for (const hp of [3, 80]) {
    const plan = planRecovery(hp, 10, 100, 15);
    let h = hp, s = 10, lastH = h, lastS = s;
    for (let i = 0; i < 30 * 5; i++) {
      ({ health: h, stamina: s } = stepRecovery(plan, h, s, 1 / 30));
      assert.ok(h >= lastH && s >= lastS, 'never falls');
      lastH = h; lastS = s;
    }
    assert.equal(h, plan.health, `${hp} hp ends on its target`);
    assert.equal(s, 100);
    const mid = stepRecovery(plan, hp, 10, 1);
    assert.ok(mid.health > hp && mid.health < plan.health && mid.stamina > 10 && mid.stamina < 100, 'one second in, both are part way');
  }
});

test('in the stand-in every round after the first starts at 50 health or more with a full tank, and the bars climb in the break', async () => {
  const fight = await createFight({ scene: new Scene(), arena: ARENA, fighters: [{}, {}], rules: RULES, script: 'fast,decision' });
  let before = fight.getState();
  let low = Infinity, roundStarts = 0, climbed = 0;
  fight.onEvent((e) => {
    if (e.type === 'roundEnd') low = Math.min(low, ...before.fighters.map((f) => f.health));
    if (e.type === 'roundStart' && e.round > 1) {
      roundStarts++;
      for (const f of fight.getState().fighters) {
        assert.ok(f.health >= 50, `round ${e.round} starts at ${f.health}`);
        assert.equal(f.stamina, f.maxStamina, 'stamina is at its cap');
      }
    }
  });
  for (let frame = 0; frame < 30 * 400 && before.phase !== 'over'; frame++) {
    fight.update(1 / 30);
    const now = fight.getState();
    if (before.phase === 'break' && now.phase === 'break') {
      now.fighters.forEach((f, i) => {
        assert.ok(f.health >= before.fighters[i].health && f.stamina >= before.fighters[i].stamina, 'bars only climb in the break');
        if (f.health > before.fighters[i].health) climbed++;
      });
    }
    before = now;
  }
  fight.dispose();
  assert.equal(roundStarts, 2);
  assert.ok(climbed > 0, 'health visibly climbs during the break');
  assert.ok(low < 50, `someone ended a round under the floor (lowest ${low}), so the test exercises it`);
});
