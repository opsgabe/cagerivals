// The round clock: rounds, the time left in each and the breaks between
// them, with nothing else attached. It knows no fighters, no DOM and no
// three.js, so Node can test it and any fight module can use it.
//
// createRoundClock(rules) gives a clock that only moves when step(dt) is
// called. step returns the bells it passed during those seconds, in order, so
// one long step that runs past the end of a round and past the end of the
// break after it reports both, each exactly once.
//
// Without rules there is no clock at all: one round that never ends,
// timeLeft null, and step never returns a bell. That is how fights worked
// before rounds existed, so old callers keep their behaviour.

import { ROUND_COUNTS } from './fight-contract.js';

export const DEFAULT_RULES = Object.freeze({ rounds: 3, roundSeconds: 60, breakSeconds: 15 });

// Seconds closer than this count as the same moment, so adding up many small
// steps never leaves a round a hair short of its bell.
const EPSILON = 1e-9;

/**
 * Fills in the rules a caller left out and turns bad values into a thrown
 * Error, so a typo never quietly becomes a fight with no end. null or
 * undefined means no clock and comes back as null.
 * The contract asks the page for all three fields (see Rules in
 * fight-contract.js); filling in the missing ones is only this clock being
 * forgiving. A field that is there but undefined counts as missing, so a page
 * that writes { rounds, roundSeconds: lobby.roundSeconds } with nothing in the
 * lobby still gets a fight.
 * @param {{ rounds?: number, roundSeconds?: number, breakSeconds?: number }|null|undefined} rules
 * @returns {{ rounds: number, roundSeconds: number, breakSeconds: number }|null}
 */
export function normalizeRules(rules) {
  if (rules === undefined || rules === null) return null;
  if (typeof rules !== 'object') throw new Error(`rules should be an object, but is ${String(rules)}`);
  const full = {
    rounds: rules.rounds ?? DEFAULT_RULES.rounds,
    roundSeconds: rules.roundSeconds ?? DEFAULT_RULES.roundSeconds,
    breakSeconds: rules.breakSeconds ?? DEFAULT_RULES.breakSeconds,
  };
  if (!ROUND_COUNTS.includes(full.rounds)) throw new Error(`rules.rounds should be one of ${ROUND_COUNTS.join(', ')}, but is ${full.rounds}`);
  if (!(Number.isFinite(full.roundSeconds) && full.roundSeconds > 0)) {
    throw new Error(`rules.roundSeconds should be more than 0, but is ${full.roundSeconds}`);
  }
  if (!(Number.isFinite(full.breakSeconds) && full.breakSeconds >= 0)) {
    throw new Error(`rules.breakSeconds should be 0 or more, but is ${full.breakSeconds}`);
  }
  return { rounds: full.rounds, roundSeconds: full.roundSeconds, breakSeconds: full.breakSeconds };
}

/**
 * A bell the clock passed during one step.
 *   roundEnd   { round, last, at }  last is true after the final round; the clock then stops
 *   roundStart { round, at }        the next round began after a break
 * `at` is how many seconds into that step it rang. Round 1 starts without a
 * bell: the caller announces it when its fight begins.
 * @typedef {{ type: 'roundEnd'|'roundStart', round: number, last?: boolean, at: number }} Bell
 */

/**
 * @param {object|null} [rules]  see normalizeRules
 */
export function createRoundClock(rules) {
  const set = normalizeRules(rules);
  const clock = {
    timed: set !== null,
    rounds: set ? set.rounds : 1,
    roundSeconds: set ? set.roundSeconds : null,
    breakSeconds: set ? set.breakSeconds : null,
    // All set by restart().
    round: 1,
    phase: 'round', // 'round', 'break', or 'done' once the last round has ended
    elapsed: 0, // seconds into the current round; it counts even with no clock
    breakElapsed: 0,
    get timeLeft() {
      if (!set) return null;
      return this.phase === 'round' ? Math.max(0, set.roundSeconds - this.elapsed) : 0;
    },
    get breakLeft() {
      return this.phase === 'break' ? Math.max(0, set.breakSeconds - this.breakElapsed) : null;
    },
    restart() {
      this.round = 1;
      this.phase = 'round';
      this.elapsed = 0;
      this.breakElapsed = 0;
    },
    /**
     * Moves the clock on by `dt` seconds.
     * @param {number} dt
     * @returns {Bell[]} the bells passed, oldest first; usually none
     */
    step(dt) {
      const bells = [];
      let left = Number.isFinite(dt) && dt > 0 ? dt : 0;
      let used = 0;
      // Each pass spends the time up to the next bell, or all that is left.
      for (;;) {
        if (this.phase === 'done') break;
        if (!set) {
          this.elapsed += left;
          break;
        }
        if (this.phase === 'round') {
          const remain = set.roundSeconds - this.elapsed;
          if (left < remain - EPSILON) {
            this.elapsed += left;
            break;
          }
          used += Math.max(0, remain);
          left = Math.max(0, left - remain);
          this.elapsed = set.roundSeconds;
          const last = this.round >= set.rounds;
          bells.push({ type: 'roundEnd', round: this.round, last, at: used });
          this.phase = last ? 'done' : 'break';
          this.breakElapsed = 0;
          continue;
        }
        const remain = set.breakSeconds - this.breakElapsed;
        if (left < remain - EPSILON) {
          this.breakElapsed += left;
          break;
        }
        used += Math.max(0, remain);
        left = Math.max(0, left - remain);
        this.round += 1;
        this.phase = 'round';
        this.elapsed = 0;
        this.breakElapsed = 0;
        bells.push({ type: 'roundStart', round: this.round, at: used });
      }
      return bells;
    },
  };
  return clock;
}
