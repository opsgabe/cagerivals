// The strike harness grid: which presses are tried, how each trial is seeded, and how a press is classified.
// Pure data and functions (no three.js, no fight module), so the report and the tests can use them directly.

// Every strike the player can throw, as the key chord that throws it (fight.js strikeFor).
// mods are held for the press and let go a frame later.
export const STRIKES = {
  jab:        { mods: [], key: 'KeyQ', follow: 'cross' },
  bodyJab:    { mods: ['KeyS'], key: 'KeyQ', follow: 'bodyCross' },
  hook:       { mods: ['ShiftLeft'], key: 'KeyQ', follow: 'cross' },
  leadElbow:  { mods: ['KeyV'], key: 'KeyQ', follow: 'rearElbow' },
  cross:      { mods: [], key: 'KeyE', follow: 'hook' },
  bodyCross:  { mods: ['KeyS'], key: 'KeyE', follow: 'bodyHook' },
  rearHook:   { mods: ['ShiftLeft'], key: 'KeyE', follow: 'jab' },
  rearElbow:  { mods: ['KeyV'], key: 'KeyE', follow: 'jab' },
  uppercut:   { mods: [], key: 'KeyR', follow: 'cross' },
  bodyHook:   { mods: ['KeyS'], key: 'KeyR', follow: 'jab' },
  overhand:   { mods: ['ShiftLeft'], key: 'KeyR', follow: 'jab' },
  knee:       { mods: ['KeyV'], key: 'KeyR', follow: 'jab' },
  bodyKick:   { mods: [], key: 'KeyF', follow: 'cross' },
  frontKick:  { mods: ['KeyW'], key: 'KeyF', follow: 'cross' },
  headKick:   { mods: ['KeyD'], key: 'KeyF', follow: 'jab' },
  thighKick:  { mods: ['KeyA'], key: 'KeyF', follow: 'thighKick' }, // the same kick again: meets its cooldown
  calfKick:   { mods: ['KeyS'], key: 'KeyF', follow: 'jab' },
  spinKick:   { mods: ['ShiftLeft'], key: 'KeyF', follow: 'jab' },
  leadKnee:   { mods: ['KeyV'], key: 'KeyF', follow: 'cross' },
};
export const STRIKE_NAMES = Object.keys(STRIKES);

export const RANGES = Array.from({ length: 13 }, (_, i) => Math.round((0.4 + i * 0.1) * 10) / 10); // root to root, metres
export const ANGLES = [0, 20, 45];                         // degrees the player's facing is off the opponent at the press
export const BEHAVIOURS = ['idle', 'walking_back', 'guarding', 'striking', 'getting_up', 'live_ai'];
export const GAPS = [null, 0.05, 0.1, 0.15, 0.25, 0.4];  // null: one isolated press; else a second press this many seconds after the first

// What the opponent does in 'striking' and where in the get-up the press lands, picked per trial from its seed.
export const CPU_STRIKES = ['jab', 'cross', 'hook', 'bodyKick'];
export const GETUP_PHASES = ['down', 'rise', 'late'];

export const RESULTS = ['NO_START', 'WHIFF', 'BLOCKED', 'GRAZE', 'LANDED', 'CANCELLED_BY_REACTION', 'COUNTERED'];

// ---------- Seeding ----------
// A trial's randomness comes only from its own key, so any trial gives the same rows alone, in a shard or in the full run.
export function hash32(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// opts: { seed, strikes, behaviours, ranges, angles, gaps } (each list optional). Trials come out in a fixed order.
export function buildTrials(opts = {}) {
  const seed = opts.seed ?? 1;
  const strikes = opts.strikes ?? STRIKE_NAMES, behaviours = opts.behaviours ?? BEHAVIOURS;
  const ranges = opts.ranges ?? RANGES, angles = opts.angles ?? ANGLES, gaps = opts.gaps ?? GAPS;
  const trials = [];
  for (const strike of strikes) for (const behaviour of behaviours) for (const range of ranges) for (const angle of angles) for (const gap of gaps) {
    const key = [strike, behaviour, range, angle, gap ?? 'solo'].join('|');
    const h = hash32(`${seed}:${key}`);
    const pick = mulberry32(h);
    trials.push({
      id: trials.length, key, strike, behaviour, range, angle, gap, seed: h,
      side: pick() < 0.5 ? -1 : 1,
      cpuStrike: CPU_STRIKES[Math.floor(pick() * CPU_STRIKES.length)],
      phase: GETUP_PHASES[Math.floor(pick() * GETUP_PHASES.length)],
    });
  }
  return trials;
}

// ---------- Classification ----------
// A press is what the harness pressed; its record collects the fight's trace events for it. Returns
// { result, reason } where reason says why (NO_START) or how (the other results), or null while the press is unresolved.
export function classifyPress(p) {
  if (!p.seen) return { result: 'NO_START', reason: 'key_ignored' };
  if (!p.started) {
    if (p.noStart) return { result: 'NO_START', reason: p.noStart.buffered && p.noStart.reason === 'cooldown' ? 'cooldown_after_buffer' : p.noStart.reason };
    // a press that waited out a cooldown or low stamina is a refusal for that reason, not an expired buffer
    if (p.dropped) return { result: 'NO_START', reason: p.dropped.reason === 'expired' && ['cooldown', 'stamina'].includes(p.dropped.cause) ? p.dropped.cause : `buffer_${p.dropped.reason}` };
    return p.queued ? null : { result: 'NO_START', reason: 'no_trace' };
  }
  const first = p.cancel && (!p.outcome || p.cancel.order < p.outcome.order);
  if (first) return { result: 'CANCELLED_BY_REACTION', reason: p.cancel.by };
  if (!p.outcome) return null;
  switch (p.outcome.text) {
    case 'MISS': return p.counteredBy ? { result: 'COUNTERED', reason: p.counterAbandoned ? 'counter_abandoned' : 'counter_read' } : { result: 'WHIFF', reason: p.voided ?? 'out_of_reach' };
    case 'GUARD': return { result: 'BLOCKED', reason: 'guard' };
    case 'PARRIED': return { result: 'BLOCKED', reason: 'parried' };
    case 'CHECKED': return { result: 'BLOCKED', reason: 'checked' };
    case 'GRAZE': return { result: 'GRAZE', reason: p.hit?.box ?? 'graze' };
    default: return { result: 'LANDED', reason: p.hit?.zone ?? 'clean' }; // CLEAN or COUNTER!
  }
}
