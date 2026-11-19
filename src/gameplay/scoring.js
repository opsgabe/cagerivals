// The judges: MMA 10-point must scoring from the work fight.js tracks each round. Pure, no three.js, so Node tests it.
// stats: each kind a [red, blue] pair (see fight.js roundStats):
//   strikes        strikes landed (clean, grazes, everything that got past the guard)
//   significant    clean strikes landed, any target
//   head           of those, clean shots to the head
//   knockdowns, takedowns (finished), controlSeconds (on top after a takedown), damage (health taken off)
// Whiffs and strikes on the guard are not landed, so they score nothing.
// A judge turns the work into points: head shots weigh most, then body/leg significant, then any landed strike;
// knockdowns, damage and takedowns on top. The winner of the round gets 10, the loser:
//   9  the usual round
//   8  two knockdowns more while also ahead on the rest of the work (knockdowns are impact, not dominance), or
//      impact (a knockdown, or heavy damage well beyond the other's) plus duration (out-working him on the scale
//      of the whole round, not one shot, or heavy damage against nothing significant back) and a wide margin
//   7  three knockdowns more while the loser landed nothing significant
// 10-10 only when the points are genuinely level (inside EVEN) and neither fighter scored a knockdown more.
// Three judges with their own taste: each weight strays up to SPREAD from the average, drawn from a seeded
// generator (never Math.random), so the same fight always gives the same cards and close rounds can split.
// Knockdowns stray less (KD_SPREAD): every judge rates one above a few clean shots.
import { readCards } from '../shell/fight-contract.js';

export const JUDGES = 3;
export const STAT_KINDS = ['strikes', 'significant', 'head', 'knockdowns', 'takedowns', 'controlSeconds', 'damage'];
// What one of each is worth to an average judge. head is on top of significant (a clean head shot counts both).
const WEIGHTS = { strikes: 0.5, significant: 1, head: 0.6, knockdowns: 10, takedowns: 3, controlSeconds: 0.15, damage: 0.12 };
const SPREAD = 0.3, KD_SPREAD = 0.1;
const EVEN = 0.5; // points apart that still count as a level round
const DOMINANT = { knockdowns: 2, ratio: 2.5, margin: 12, damage: 35, damageRatio: 3, work: 8, onesided: 1.5 };
const CRUSHING = { knockdowns: 3 };

// Repeatable random numbers in 0..1 (mulberry32).
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One judge's taste: the same judge and seed always give the same weights.
export function judgeWeights(judgeIndex, seed) {
  const rng = seeded((seed >>> 0) ^ Math.imul(judgeIndex + 1, 0x9e3779b1));
  const w = {};
  for (const [kind, base] of Object.entries(WEIGHTS)) w[kind] = base * (1 + (rng() * 2 - 1) * (kind === 'knockdowns' ? KD_SPREAD : SPREAD));
  return w;
}

const count = (stats, kind, i) => { const v = stats?.[kind]?.[i]; return Number.isFinite(v) && v > 0 ? v : 0; };

// The points one judge gives fighter i for the round.
export function roundPoints(stats, i, weights) {
  return Object.keys(WEIGHTS).reduce((sum, kind) => sum + count(stats, kind, i) * weights[kind], 0);
}

/**
 * One judge's score for one round.
 * @param {object} stats  STAT_KINDS as [red, blue] pairs; missing kinds count as 0
 * @param {number} judgeIndex  0, 1 or 2
 * @param {number} seed  the same for the whole fight, so each judge keeps one taste
 * @returns {[number, number]} [red, blue], e.g. [10, 9]
 */
export function scoreRound(stats, judgeIndex, seed) {
  const w = judgeWeights(judgeIndex, seed);
  const pts = [0, 1].map(i => roundPoints(stats, i, w));
  const kd = [0, 1].map(i => count(stats, 'knockdowns', i));
  const margin = pts[0] - pts[1];
  // Level on points: even, unless one of them put the other down more often.
  if (Math.abs(margin) < EVEN && kd[0] === kd[1]) return [10, 10];
  const won = Math.abs(margin) < EVEN ? (kd[0] > kd[1] ? 0 : 1) : margin > 0 ? 0 : 1;
  const lost = 1 - won;
  const kdLead = kd[won] - kd[lost];
  const dmg = [count(stats, 'damage', won), count(stats, 'damage', lost)];
  const impact = kdLead >= 1 || (dmg[0] >= DOMINANT.damage && dmg[0] >= DOMINANT.damageRatio * dmg[1]);
  const sig = [count(stats, 'significant', won), count(stats, 'significant', lost)];
  // Duration: steady work, or a beating with nothing significant back (short rounds rarely reach the work count).
  const onesided = sig[1] === 0 && sig[0] >= DOMINANT.work / 2 && dmg[0] >= DOMINANT.damage * DOMINANT.onesided;
  const duration = (sig[0] + count(stats, 'takedowns', won) * 2 >= DOMINANT.work || onesided)
    && pts[won] >= DOMINANT.ratio * pts[lost] && pts[won] - pts[lost] >= DOMINANT.margin;
  // Two knockdowns are impact; the 10-8 also wants the rest of the round, so the loser can't have out-worked him.
  const rest = [won, lost].map(f => pts[f] - kd[f] * w.knockdowns);
  let loser = 9;
  if (kdLead >= CRUSHING.knockdowns && sig[1] === 0) loser = 7;
  else if ((kdLead >= DOMINANT.knockdowns && rest[0] >= rest[1]) || (impact && duration)) loser = 8;
  return won === 0 ? [10, loser] : [loser, 10];
}

// Every judge's total over the rounds fought: three [red, blue] cards.
export function scoreFight(rounds, seed) {
  return Array.from({ length: JUDGES }, (_, j) => rounds.reduce((t, stats) => {
    const [r, b] = scoreRound(stats, j, seed);
    return [t[0] + r, t[1] + b];
  }, [0, 0]));
}

// The verdict the cards give, by the contract's own rule (readCards), so the page and the checks agree.
export function decide(cards) {
  return { ...readCards(cards), cards: cards.map(([r, b]) => [r, b]) };
}
