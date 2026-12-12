// How close the two fighters may stand. Pure functions on plain {x, z} points (a three.js Vector3 works too), so the
// fight (fight.js) uses them in the game and tools/tests/spacing.test.mjs checks them without a page.
//
// Two distances, both root to root:
//   FIGHT_GAP  the fighting distance. Punches and kicks all reach from here, and a soft barrier holds the bodies at it.
//   MIN_GAP    the hard floor, and the gap of a clinch.
//   KNEE_GAP   the floor while a knee is thrown (fight.js): at MIN_GAP the knee the player sees stops 2 to 5 cm short of the belly
//              it is thrown at (tools/clip-harness), where a real one is thrown from the clinch with the hips in close.
// Between them the barrier is a spring: gentle just inside FIGHT_GAP, firm near MIN_GAP, so bodies ease apart
// instead of hitting a wall. A clinch drops the barrier to MIN_GAP for a short while.
//
// A clinch starts when someone shoots a takedown (fight.js), or when the player holds forward against the barrier
// for CLINCH.press seconds. It lasts CLINCH.dur seconds.

export const MIN_GAP = 0.6;
export const FIGHT_GAP = 0.9;
export const KNEE_GAP = 0.5;
export const PUSH = { soft: 0.6, firm: 3 }; // metres per second the pair is pushed apart: at FIGHT_GAP, and at MIN_GAP
// press: seconds holding forward to start one; dur: how long it lasts; reach: how near the barrier the player holds forward from;
// rest: extra seconds of holding forward needed to start the next one right after a clinch
export const CLINCH = { press: 0.4, dur: 1.5, reach: 0.1, rest: 1 };

// The gap the barrier keeps right now (floor: the hard floor in force, MIN_GAP or lower while a knee is thrown).
export const gapOf = (clinching, floor = MIN_GAP) => (clinching ? floor : FIGHT_GAP);

// Forward steps stop here (the barrier's own edge outside a clinch, a step short of the floor in one).
export const walkStop = clinching => (clinching ? MIN_GAP + 0.05 : FIGHT_GAP);

// Metres the pair is pushed apart in total this frame, for bodies d apart. 0 once they are at the gap; below
// MIN_GAP all of it, at once (the hard floor); in between a spring that ramps from PUSH.soft to PUSH.firm,
// never more than what closes the gap.
export function gapPush(d, dt, clinching = false, floor = MIN_GAP) {
  const gap = gapOf(clinching, floor);
  if (d >= gap) return 0;
  const t = Math.min(1, (gap - d) / (gap - floor));
  const spring = Math.min(gap - d, (PUSH.soft + (PUSH.firm - PUSH.soft) * t * t) * dt);
  return d < floor ? Math.max(floor - d, spring) : spring;
}

// Pushes a and b apart along the line between them, half each, and returns the metres moved in total.
// state: { clinching, grappling, ko, loose, floor }. Nothing moves while someone is locked in a grapple or knocked out;
// `loose` (someone is down or in a paired move) keeps only the hard floor, as the ground game always had.
export function pushApart(a, b, dt, state = {}) {
  if (state.grappling || state.ko) return 0;
  const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const push = gapPush(d, dt, state.clinching || state.loose, state.floor);
  if (!push) return 0;
  const nx = dx / d, nz = dz / d;
  a.x -= nx * push / 2; a.z -= nz * push / 2;
  b.x += nx * push / 2; b.z += nz * push / 2;
  return push;
}

// The press-in timer: seconds the player has held forward right at the barrier. It runs while forward is held
// and the bodies are within CLINCH.reach of the barrier, and starts over the moment either stops. A clinch
// begins when it reaches CLINCH.press.
export function clinchPress(timer, holdingForward, d, dt) {
  return holdingForward && d <= FIGHT_GAP + CLINCH.reach ? timer + dt : 0;
}
