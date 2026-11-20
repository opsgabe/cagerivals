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
// the fighters and cone half-angle; reach is its range as a multiple of distance.
export const FOLLOW = { distance: 8.5, elevation: 0.5, aim: 1.15, angle: 0.4, reach: 5 };

// A back light (a rim, or kicker) sits behind the fighters as the camera sees
// them, high, and points at their shoulders. It draws a bright edge along
// heads, shoulders and arms that separates them from the mat and the crowd.
// Its range ends a little past the fighters, so the canvas beyond them, which
// the same light would otherwise wash out, gets almost none of it.

// distance: metres from the fighters' midpoint to the light
// elevation: radians above the horizon, seen from the fighters
// aim: aim height above the canvas (metres), about shoulder height
// side: radians each light of a pair turns away from straight behind
// margin: metres the cone reaches past each fighter
// narrowest, widest: limits of the cone half-angle (radians)
// reach: the light's range as a multiple of `distance`
export const BACK = {
  distance: 7.5, elevation: 0.6, aim: 1.6, side: 0.6, margin: 0.6,
  narrowest: 0.2, widest: 0.5, penumbra: 0.35, reach: 1.3,
};

// `focus` is { x, z, spread } on the mat, `camera` the camera's [x, z],
// `turn` the light's turn away from straight behind (radians, + or -),
// `floor` the canvas height. Returns the light's position and target as
// [x, y, z], its cone half-angle and its range.
export function placeBackLight(focus, camera, turn = 0, floor = 0, cfg = BACK) {
  const fx = Number.isFinite(focus?.x) ? focus.x : 0;
  const fz = Number.isFinite(focus?.z) ? focus.z : 0;
  let bx = fx - camera[0];
  let bz = fz - camera[1];
  const l = Math.hypot(bx, bz);
  if (!(l > 0.01 && Number.isFinite(l))) [bx, bz] = [0, -1];
  else [bx, bz] = [bx / l, bz / l];
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  [bx, bz] = [bx * c - bz * s, bx * s + bz * c];
  const out = Math.cos(cfg.elevation) * cfg.distance;
  const aimY = floor + cfg.aim;
  const spread = Number.isFinite(focus?.spread) ? focus.spread : 1.5;
  const half = Math.atan((spread / 2 + cfg.margin) / cfg.distance);
  return {
    position: [fx + bx * out, aimY + Math.sin(cfg.elevation) * cfg.distance, fz + bz * out],
    target: [fx, aimY, fz],
    angle: Math.min(cfg.widest, Math.max(cfg.narrowest, half / (1 - cfg.penumbra / 2))),
    range: cfg.distance * cfg.reach,
  };
}
