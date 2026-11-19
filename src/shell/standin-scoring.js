// STAND-IN SCORING. A placeholder for the judges, used only by the stand-in
// fight. The real scorer belongs to gameplay; when it arrives, the stand-in
// goes and this file goes with it.
//
// Plain functions, no DOM and no three.js, so Node can test them.
//
// How a judge scores a round (the 10-point must system):
// - Each fighter's work in the round becomes points: every strike, extra for
//   a significant one, a lot for a knockdown, some for a takedown, a little
//   for control time and for damage done.
// - The fighter with more points wins the round 10-9. Only a round where the
//   points are level (inside half a point) is 10-10.
// - A dominant round is 10-8: two or more knockdowns more than the other
//   fighter, or three times the other fighter's points by a wide margin with
//   real impact behind it (a knockdown, or a lot of damage). A few clean
//   strikes against nothing are still 10-9, as under the Unified Rules.
//   Three knockdowns more, while the loser landed nothing significant, is 10-7.
// - Identical work is 10-10 for every judge: their weights differ, but equal
//   counts give equal points whatever the weights. That is rare in a real
//   fight, and a coin toss would invent a winner the work does not show.
// Judges do not agree perfectly. Each judge weighs the kinds of work a little
// differently (one likes takedowns, another counts strikes), and that is what
// lets a close round, and so a close fight, split. The weights come from a
// seeded generator, never Math.random, so the same fight always gives the
// same cards.

import { readCards } from './fight-contract.js';

// What one of each is worth to an average judge.
const WEIGHTS = { strikes: 1, significant: 1.5, knockdowns: 6, takedowns: 2.5, controlSeconds: 0.1, damage: 0.1 };
// How far a judge's weight for one kind of work may stray from the average, as a share.
const SPREAD = 0.4;
const EVEN = 0.5; // points apart that still count as a level round
// 10-8 without two knockdowns needs ratio times the points, margin points
// ahead, and either a knockdown or this much damage done.
const DOMINANT = { knockdowns: 2, ratio: 3, margin: 25, damage: 60 };
const CRUSHING = { knockdowns: 3 };

export const JUDGES = 3;

// Repeatable random numbers in 0..1 (the same generator the stand-in uses).
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * How much one judge values each kind of work. The same judge and seed always
 * give the same weights.
 * @param {number} judgeIndex  0, 1 or 2
 * @param {number} seed
 * @returns {Object<string, number>}
 */
export function judgeWeights(judgeIndex, seed) {
  const rng = seeded((seed >>> 0) ^ Math.imul(judgeIndex + 1, 0x9e3779b1));
  const weights = {};
  for (const [kind, base] of Object.entries(WEIGHTS)) weights[kind] = base * (1 + (rng() * 2 - 1) * SPREAD);
  return weights;
}

// One fighter's count of `kind`; anything missing or odd counts as none.
const count = (stats, kind, i) => {
  const value = stats?.[kind]?.[i];
  return Number.isFinite(value) && value > 0 ? value : 0;
};

// Whether the fighter's work did real harm: a knockdown, or plenty of damage.
const hurt = (stats, i) => count(stats, 'knockdowns', i) > 0 || count(stats, 'damage', i) >= DOMINANT.damage;

/**
 * One judge's score for one round.
 * @param {{ strikes?: number[], significant?: number[], knockdowns?: number[], takedowns?: number[],
 *   controlSeconds?: number[], damage?: number[] }} stats  each a [red, blue] pair; missing kinds count as 0
 * @param {number} judgeIndex  0, 1 or 2
 * @param {number} seed        the same for every round of a fight, so each judge keeps one taste
 * @returns {[number, number]} [red, blue], e.g. [10, 9]
 */
export function scoreRound(stats, judgeIndex, seed) {
  const weights = judgeWeights(judgeIndex, seed);
  const points = [0, 1].map((i) => Object.keys(WEIGHTS).reduce((sum, kind) => sum + count(stats, kind, i) * weights[kind], 0));
  const margin = points[0] - points[1];
  if (Math.abs(margin) < EVEN) return [10, 10];

  const won = margin > 0 ? 0 : 1;
  const lost = 1 - won;
  const knockdownLead = count(stats, 'knockdowns', won) - count(stats, 'knockdowns', lost);
  let loser = 9;
  if (knockdownLead >= CRUSHING.knockdowns && count(stats, 'significant', lost) === 0) loser = 7;
  else if (knockdownLead >= DOMINANT.knockdowns) loser = 8;
  else if (points[won] >= DOMINANT.ratio * points[lost] && Math.abs(margin) >= DOMINANT.margin && hurt(stats, won)) loser = 8;
  return won === 0 ? [10, loser] : [loser, 10];
}

/**
 * Every judge's total over the rounds that were fought.
 * @param {object[]} rounds  one stats object per round, as scoreRound takes
 * @param {number} seed
 * @returns {[number, number][]} three [red, blue] totals, one per judge
 */
export function scoreFight(rounds, seed) {
  return Array.from({ length: JUDGES }, (_, judge) => rounds.reduce((total, stats) => {
    const [red, blue] = scoreRound(stats, judge, seed);
    return [total[0] + red, total[1] + blue];
  }, [0, 0]));
}

/**
 * Reads the judges' totals as a decision, by the contract's own rule
 * (readCards in fight-contract.js), so the stand-in and the checks agree.
 *   all three for one fighter                       unanimous
 *   two for one fighter, one for the other          split
 *   two for one fighter, one scored it even         majority
 *   anything else (no fighter has two judges)       draw, winner null
 * A split draw (one judge each way, one even), a majority draw (two even)
 * and a unanimous draw (all three even) are all kind 'draw'; the cards tell
 * them apart.
 * @param {[number, number][]} cards  three [red, blue] totals
 * @returns {{ winner: 0|1|null, kind: 'unanimous'|'split'|'majority'|'draw', cards: [number, number][] }}
 */
export function decide(cards) {
  return { ...readCards(cards), cards: cards.map(([red, blue]) => [red, blue]) };
}
