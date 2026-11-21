// What the gym fighter does while the player looks at it, as a pure plan: a list of steps (a clip played a number
// of times), looped for ever, and a function that says which step a given moment falls in. Nothing here touches
// three.js or the page, so a test can step it. src/arena/gym/gym-fighter.js plays whatever the plan names.
//
// The plan (spec 6.3): the bounce idle three times, the warm-up once, the bounce twice, the heavy bag clip twice.
// With reduced motion the plan is the bounce idle alone and there are no automatic taunts.

/** Where each clip lives under assets/animations/ (without .fbx). */
export const CLIPS = {
  bounce: 'stance/Bouncing_Fight_Idle',
  warmUp: 'stance/Warming_Up',
  bag: 'punch/Punching_Bag',
  fightIdle: 'stance/Fighting_Idle', // not played here: the fight's own idle, which the feet are fitted to (rig-kit.js)
  taunt: 'stance/Taunt',
  chest: 'stance/Standing_Taunt_Chest_Thump',
  battlecry: 'stance/Standing_Taunt_Battlecry',
  fistPump: 'stance/Standing_Fist_Pump',
};

/** The four taunts, in the order a click rotates through them. They match the four EmoteId values in contract.js. */
export const TAUNTS = Object.freeze([CLIPS.taunt, CLIPS.fistPump, CLIPS.chest, CLIPS.battlecry]);

/** Clip lengths in seconds as measured on the shipped files; the real ones, once loaded, replace them. */
export const NOMINAL_SECONDS = Object.freeze({
  [CLIPS.bounce]: 2.97,
  [CLIPS.warmUp]: 6.3,
  [CLIPS.bag]: 3.23,
  [CLIPS.taunt]: 2.83,
  [CLIPS.chest]: 2.83,
  [CLIPS.battlecry]: 2.83,
  [CLIPS.fistPump]: 3.5,
});

/** Seconds a clip crossfades into the next. */
export const CROSSFADE = 0.25;

/** The seconds the second fighter of a party starts later, so two fighters never move in step. */
export const PARTNER_DELAY = 1.1;

const STEPS = [
  { clip: CLIPS.bounce, repeats: 3 },
  { clip: CLIPS.warmUp, repeats: 1 },
  { clip: CLIPS.bounce, repeats: 2 },
  { clip: CLIPS.bag, repeats: 2 },
];

/**
 * The plan for the lengths given (a clip's seconds, by path; missing ones use NOMINAL_SECONDS).
 * @param {{ lengths?: Record<string, number>, reduced?: boolean }} [options]
 * @returns {{ steps: { clip: string, repeats: number, seconds: number, start: number }[], total: number }}
 */
export function createIdlePlan({ lengths = {}, reduced = false } = {}) {
  const lengthOf = (clip) => {
    const seconds = lengths[clip] ?? NOMINAL_SECONDS[clip];
    return Number.isFinite(seconds) && seconds > 0 ? seconds : NOMINAL_SECONDS[clip];
  };
  const source = reduced ? [{ clip: CLIPS.bounce, repeats: 1 }] : STEPS;
  let start = 0;
  const steps = source.map(({ clip, repeats }) => {
    const seconds = lengthOf(clip) * repeats;
    const step = { clip, repeats, seconds, start };
    start += seconds;
    return step;
  });
  return { steps, total: start };
}

/**
 * Which step a moment falls in. `seconds` counts from when the plan began; it loops, and a negative moment (a partner
 * that has not started yet) holds the first step at its start.
 * @param {ReturnType<typeof createIdlePlan>} plan
 * @param {number} seconds
 * @returns {{ index: number, clip: string, stepTime: number, next: string, untilNext: number }}
 */
export function stepAt(plan, seconds) {
  const t = Number.isFinite(seconds) && seconds > 0 ? seconds % plan.total : 0;
  let index = plan.steps.length - 1;
  for (let i = 0; i < plan.steps.length; i++) {
    if (t < plan.steps[i].start + plan.steps[i].seconds) {
      index = i;
      break;
    }
  }
  const step = plan.steps[index];
  const after = plan.steps[(index + 1) % plan.steps.length];
  return {
    index,
    clip: step.clip,
    stepTime: t - step.start,
    next: after.clip,
    untilNext: step.start + step.seconds - t,
  };
}

/**
 * The taunt for the nth click (0 is the first), rotating through the four.
 * @param {number} count
 * @returns {string} a clip path
 */
export function tauntFor(count) {
  const n = Number.isInteger(count) && count >= 0 ? count : 0;
  return TAUNTS[n % TAUNTS.length];
}
