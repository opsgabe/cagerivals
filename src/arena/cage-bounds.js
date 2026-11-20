// The cage as gameplay sees it: an octagon, and one helper for how far a point is from the fence.
// All the cage numbers live here, derived from arena-config.js, so fight.js and anything else that needs them
// (referee, ragdoll) read the same ones. Flat k faces the angle k * 45 degrees from +X toward +Z, as octagon.js builds it.
import { ARENA } from './arena-config.js';

export const CAGE_FLATS = 8;
export const CAGE_INRADIUS = ARENA.cage.acrossFlats / 2;                  // the fence panels' distance from the centre (4.57 m)
export const CAGE_CIRCUMRADIUS = CAGE_INRADIUS / Math.cos(Math.PI / CAGE_FLATS); // the corner posts (4.95 m)
export const BOUNDS_INRADIUS = CAGE_INRADIUS - 0.2;                       // arena.bounds.inradius: gameplay clamps sit 0.2 m inside the fence (4.37 m)

const NORMALS = Array.from({ length: CAGE_FLATS }, (_, k) => [Math.cos((k * 2 * Math.PI) / CAGE_FLATS), Math.sin((k * 2 * Math.PI) / CAGE_FLATS)]);

// How far out the point is along the flat it is nearest to: max over the flats of p . n_k.
export function cageDepth(x, z) {
  let out = -Infinity;
  for (const [nx, nz] of NORMALS) out = Math.max(out, x * nx + z * nz);
  return out;
}

// d(p) = fence - max_k(p . n_k): the distance from the point to the fence line, positive inside, 0 on it.
export const fenceDistance = (x, z, fence) => fence - cageDepth(x, z);

// The flat normal the point is nearest to (the way "into the fence" points there).
export function nearestNormal(x, z) {
  let best = NORMALS[0], depth = -Infinity;
  for (const n of NORMALS) { const d = x * n[0] + z * n[1]; if (d > depth) { depth = d; best = n; } }
  return best;
}

// Moves p (anything with x and z) so that d(p) >= margin, sliding it along the flat it pressed on: only the part of
// the move that goes into a flat is taken back, so a body at the fence keeps its motion along it. Returns the move.
// Near a post two flats can press at once; two passes settle that.
export function keepInside(p, fence, margin = 0, move = { x: 0, z: 0 }) {
  const x0 = p.x, z0 = p.z;
  for (let pass = 0; pass < 2; pass++) {
    for (const [nx, nz] of NORMALS) {
      const over = p.x * nx + p.z * nz - (fence - margin);
      if (over > 0) { p.x -= over * nx; p.z -= over * nz; }
    }
  }
  move.x = p.x - x0; move.z = p.z - z0;
  return move;
}
