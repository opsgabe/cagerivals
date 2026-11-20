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
// horizon (radians; low, so the canvas takes little of it), aim height on
// the fighters and cone half-angle; reach is its range as a multiple of
// distance, which ends it a few metres past the far fence, so it lights the
// fighters and not the stands behind them.
export const FOLLOW = { distance: 8.5, elevation: 0.55, aim: 1.15, angle: 0.4, reach: 2.2 };

// A back light (a rim, or kicker) hangs high behind the fighters as the
// camera sees them and points at their shoulders. Coming in steeply, it
// skims the tops of heads, traps and shoulders, which a camera above the
// fighters sees as a bright edge against the mat and the crowd.

// distance: metres from the fighters' midpoint (at aim height) to the light
// elevation: radians above the horizon, seen from the fighters
// aim: aim height above the canvas (metres), about shoulder height
// side: radians each light of a pair turns away from straight behind
// margin: metres the cone and the range reach past each fighter
// narrowest, widest: limits of the cone half-angle (radians)
// fit: the farthest shoulder sits at no more than this share of the range,
//      so the range falloff leaves both fighters most of the light
export const BACK = {
  distance: 7.5, elevation: 1.05, aim: 1.6, side: 0.6, margin: 0.6,
  narrowest: 0.2, widest: 0.5, penumbra: 0.35, fit: 0.82,
};

// Where a back light hangs. (fx, fz) is the fighters' midpoint on the mat,
// spread the distance between them, (camX, camZ) the camera, turn the
// light's turn away from straight behind (radians, + or -) and floor the
// canvas height. Writes the light's position and target ([x, y, z] each)
// into `out`, with its cone half-angle and range, and returns `out`, so a
// caller that does this every frame allocates nothing.
//
// The range is worked out from where the fighters can be: a fighter half
// the spread on the far side of the midpoint (from the light), plus the
// margin, at shoulder height, sits at `fit` of it. It never reaches past the
// canvas just beyond that fighter's feet, so the mat in front of the
// fighters, which the camera sees, gets little of it.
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
  out.range = Math.min(Math.hypot(far, rise) / cfg.fit, Math.hypot(far, rise + cfg.aim));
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
