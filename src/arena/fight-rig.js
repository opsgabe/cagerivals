// How the fight's lights follow the fighters (see track() in lighting.js),
// kept apart from three.js so the placement can be tested in Node.

// The key in a fight: a pool that follows the fighters, bright on them and
// falling off toward the fence, so they are the brightest thing in frame.
// offset: where it hangs relative to them (a little off vertical, so the
// light still models faces); angle and penumbra shape the pool.
// The fully lit middle reaches `margin` metres past each fighter, so they
// are never at the dim edge, however far apart they are.
export const POOL = { offset: [1.2, 1.8], margin: 1.1, penumbra: 0.6, narrowest: 0.38, widest: 0.8 };

// The front fill in a fight: distance from the action, height above the
// horizon (radians; low, so bodies, which face it, take about three times
// what the canvas does), aim height on
// the fighters and cone half-angle; reach is its range as a multiple of
// distance, which ends it a few metres past the far fence, so it lights the
// fighters and not the stands behind them.
export const FOLLOW = { distance: 8.5, elevation: 0.35, aim: 1.15, angle: 0.4, reach: 2.2 };

// A back light (a rim, or kicker) hangs behind and above the fighters as the
// camera sees them and points at their heads and shoulders. Coming in at
// about 25 degrees, it skims the tops of heads, traps and shoulders, which a
// camera in front sees as a bright edge against the mat and the crowd. The
// cone is narrow and aimed at head height. What passes the fighters lands on
// the canvas in front of them, as a pool, 1.7 / tan(elevation) metres out:
// at 40 degrees that pool was the brightest thing near the fighters, so the
// light hangs lower and farther back, where the pool falls farther from
// them, is spread thinner and is dimmer for the same light on the fighters.

// distance: metres from the fighters' midpoint (at aim height) to the light
// elevation: radians above the horizon, seen from the fighters
// aim: aim height above the canvas (metres), about head height
// side: radians each light of a pair turns away from straight behind
// margin: metres the cone and the range reach past each fighter
// narrowest, widest: limits of the cone half-angle (radians)
// penumbra: share of the cone that fades out
// fit: the farthest fighter sits at no more than this share of the range
//      (so three.js' distance falloff, (1 - (d / range)^4)^2, leaves him
//      about 83 % of the light, and the nearer one more)
export const BACK = {
  distance: 7, elevation: 0.45, aim: 1.7, side: 0.6, margin: 0.6,
  narrowest: 0.15, widest: 0.5, penumbra: 0.25, fit: 0.55,
};

// How much of a light's intensity three.js leaves at distance d, for a
// light with the given range (its `distance`): (1 - (d / range)^4)^2, never
// below zero. Beyond the range there is none. Inverse-square falloff comes
// on top of this and is the same for any range.
export function rangeFalloff(d, range) {
  if (!(range > 0)) return 1;
  const x = Math.min(1, Math.max(0, d / range));
  const f = 1 - x * x * x * x;
  return f * f;
}

// Where a back light hangs. (fx, fz) is the fighters' midpoint on the mat,
// spread the distance between them, (camX, camZ) the camera, turn the
// light's turn away from straight behind (radians, + or -) and floor the
// canvas height. Writes the light's position and target ([x, y, z] each)
// into `out`, with its cone half-angle and range, and returns `out`, so a
// caller that does this every frame allocates nothing.
//
// The range is worked out from where the fighters can be: the fighter half
// the spread beyond the midpoint (from the light), plus the margin, sits at
// `fit` of it, so the range falloff leaves both fighters nearly all of the
// light. The cone, not the range, keeps the canvas out of the beam.
export function placeBackLight(fx, fz, spread, camX, camZ, turn, floor, out, cfg = BACK) {
  if (!Number.isFinite(fx)) fx = 0;
  if (!Number.isFinite(fz)) fz = 0;
  if (!(spread >= 0 && Number.isFinite(spread))) spread = 1.5;
  let bx = fx - camX;
  let bz = fz - camZ;
  const l = Math.hypot(bx, bz);
  if (l > 0.01 && Number.isFinite(l)) {
    bx /= l;
    bz /= l;
  } else {
    bx = 0;
    bz = -1;
  }
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const rx = bx * c - bz * s;
  const rz = bx * s + bz * c;
  const across = Math.cos(cfg.elevation) * cfg.distance;
  const rise = Math.sin(cfg.elevation) * cfg.distance;
  const aimY = floor + cfg.aim;
  out.position[0] = fx + rx * across;
  out.position[1] = aimY + rise;
  out.position[2] = fz + rz * across;
  out.target[0] = fx;
  out.target[1] = aimY;
  out.target[2] = fz;
  const half = Math.atan((spread / 2 + cfg.margin) / cfg.distance);
  out.angle = Math.min(cfg.widest, Math.max(cfg.narrowest, half / (1 - cfg.penumbra / 2)));
  const far = across + spread / 2 + cfg.margin;
  out.range = Math.hypot(far, rise) / cfg.fit;
  return out;
}

// A fresh `out` for placeBackLight().
export const backLightOut = () => ({ position: [0, 0, 0], target: [0, 0, 0], angle: 0, range: 0 });

// Eases `current` toward `target` over about `tau` seconds (an exponential
// approach: 95 % of the way after 3 tau), for a frame of `dt` seconds.
export function ease(current, target, dt, tau) {
  if (!(dt > 0) || !Number.isFinite(dt) || !(tau > 0)) return current;
  return target + (current - target) * Math.exp(-dt / tau);
}
