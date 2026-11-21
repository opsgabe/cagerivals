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

// The corner posts: fat padded cylinders standing on the fence line at the octagon's corners (octagon.js POST.radius).
export const CAGE_POST_RADIUS = 0.165;
const POSTS = Array.from({ length: CAGE_FLATS }, (_, k) => {
  const a = Math.PI / CAGE_FLATS + (k * 2 * Math.PI) / CAGE_FLATS;
  return [Math.cos(a), Math.sin(a)];
});

// keepInside, and a body also keeps `margin` off the padded posts (a post's pad reaches CAGE_POST_RADIUS in from the
// fence line, further than the flats' inset corner does). `fence` is the panel line's inradius. Returns the move.
export function keepInCage(p, fence, margin = 0, move = { x: 0, z: 0 }) {
  const x0 = p.x, z0 = p.z, corner = fence / Math.cos(Math.PI / CAGE_FLATS), reach = CAGE_POST_RADIUS + Math.max(margin, 0);
  for (let pass = 0; pass < 2; pass++) {
    keepInside(p, fence, margin);
    for (const [ux, uz] of POSTS) {
      const dx = p.x - ux * corner, dz = p.z - uz * corner, d = Math.hypot(dx, dz);
      if (d >= reach) continue;
      if (d < 1e-6) { p.x -= ux * reach; p.z -= uz * reach; continue; } // on the post's axis: out toward the centre
      p.x += (dx / d) * (reach - d); p.z += (dz / d) * (reach - d);
    }
  }
  keepInside(p, fence, margin);
  move.x = p.x - x0; move.z = p.z - z0;
  return move;
}
