// Where the referee stands and how he walks there, as plain functions of mat
// positions in metres ({ x, z }), so they can be checked without a page.
// referee.js calls these every frame.
//
//   watchSpot({ fighters, ahead, camera, from, keep, side, cage })   while they fight
//   countSpot({ fighters, down, fall, ahead, camera, from, keep, side, cage })   a knockdown
//   downedBody(fighter, fall, cage)     where a downed fighter lies
//   waypoint(from, goal, obstacles, cage)   the next point on a way round the obstacles
//
// cage = { centre, radius }: the referee's own limit, already SPACING.fence
// inside the fence. A spot function returns { spot, side, near } or null
// when there is no room at all; `side` is remembered by the caller and passed
// back, so he does not swap sides of the fight on a whim.
//
// A real referee keeps a couple of metres off the fighters, square-on to
// their line on the far side from the broadcast camera, never between them
// and never in the camera's line to them. When the fight comes his way he
// gives ground. On a knockdown he steps in beside the downed fighter, on the
// side away from the one still standing, and the standing fighter keeps his
// space.

export const SPACING = Object.freeze({
  room: 1.5, // never nearer a fighter's centre than this while they fight
  spare: 0.45, // a watch spot keeps this much more, so he has time to give way
  watch: Object.freeze({ at: 2.6, radii: Object.freeze([2.3, 2.6, 3.0, 3.5]) }), // from the fighters' midpoint
  fence: 0.5, // off the fence
  sight: 0.6, // this near the camera's line to a fighter, in front of him, blocks the view
  ahead: 0.8, // seconds of the fighters' motion he reads ahead
  // A knockdown: `at` (radii) from the downed fighter's hips, `beside` the
  // angle off the line from the standing fighter through the downed one,
  // at least `body` off the body and `standing` off the fighter still up.
  count: Object.freeze({ at: 1.35, radii: Object.freeze([1.35, 1.2, 1.5]), beside: Math.PI / 3, body: 0.7, standing: 1.8 }),
  // A downed fighter lies on his back (the knockdown clip falls back, away
  // from the other fighter): feet just in front of his root, hips `hips`
  // behind it and head `head` behind it.
  body: Object.freeze({ feet: 0.1, hips: 1.0, head: 1.75 }),
});

const STEP = Math.PI / 12; // 15 degrees between the spots tried round the fight

export const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// Distance from p to the segment a to b, and where along it (0 to 1) the nearest point is.
export function segmentDistance(a, b, p) {
  return segmentPoint(a, b, p).d;
}

function segmentPoint(a, b, p) {
  const ex = b.x - a.x;
  const ez = b.z - a.z;
  const l2 = ex * ex + ez * ez;
  const t = l2 > 0 ? clamp01(((p.x - a.x) * ex + (p.z - a.z) * ez) / l2) : 0;
  return { d: Math.hypot(a.x + ex * t - p.x, a.z + ez * t - p.z), t };
}

// Shortest distance between the segments p to q and a to b (0 when they cross).
export function segmentsDistance(p, q, a, b) {
  const cross = (o, u, v) => (u.x - o.x) * (v.z - o.z) - (u.z - o.z) * (v.x - o.x);
  const d1 = cross(p, q, a);
  const d2 = cross(p, q, b);
  const d3 = cross(a, b, p);
  const d4 = cross(a, b, q);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(segmentDistance(a, b, p), segmentDistance(a, b, q), segmentDistance(p, q, a), segmentDistance(p, q, b));
}

export const fenceRoom = (p, cage) => cage.radius - dist(p, cage.centre);
const inside = (p, cage) => fenceRoom(p, cage) >= -1e-9;

// `camera` everywhere here is a point, a list of points (where the camera
// is and where it is swinging to, see cameraAhead) or null when unknown.
const views = (camera) => (!camera ? [] : Array.isArray(camera) ? camera : [camera]);

// How much p lies on the camera's side of `from`, -1 to 1 (0 without a camera).
export function cameraSide(camera, from, p) {
  const list = views(camera);
  let sum = 0;
  for (const c of list) {
    const cx = c.x - from.x;
    const cz = c.z - from.z;
    const px = p.x - from.x;
    const pz = p.z - from.z;
    const l = Math.hypot(cx, cz) * Math.hypot(px, pz) || 1;
    sum += (cx * px + cz * pz) / l;
  }
  return list.length ? sum / list.length : 0;
}

// How near p is to the camera's line to any of `targets`, counting only the
// part in front of the target (behind a fighter he is hidden, not in the way).
export function sightLine(camera, targets, p) {
  let near = Infinity;
  for (const c of views(camera)) {
    for (const target of targets) {
      const { d, t } = segmentPoint(c, target, p);
      if (t < 0.999) near = Math.min(near, d);
    }
  }
  return near;
}

// Where the broadcast camera is swinging to: it rides a rail round the cage
// and keeps square-on to the fighters' line, on the side it is on now. Same
// distance from the cage's centre as the camera is now.
export function cameraAhead(camera, fighters, centre) {
  if (!camera || !fighters) return null;
  const [a, b] = fighters;
  const along = unit(b.x - a.x, b.z - a.z, null);
  if (!along) return null;
  const normal = { x: -along.z, z: along.x };
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const s = (camera.x - mid.x) * normal.x + (camera.z - mid.z) * normal.z >= 0 ? 1 : -1;
  const rail = dist(camera, centre);
  return { x: centre.x + normal.x * s * rail, z: centre.z + normal.z * s * rail };
}

// A downed fighter lies along `fall` (a unit vector, away from the other
// fighter when he went down): { feet, hips, head }, kept inside the fence.
export function downedBody(fighter, fall, cage) {
  const along = (k) => ({ x: fighter.x + fall.x * k, z: fighter.z + fall.z * k });
  // The fence stops the body: no further than SPACING.fence - 0.15 beyond the referee's limit.
  const wall = { centre: cage.centre, radius: cage.radius + SPACING.fence - 0.15 };
  let reach = SPACING.body.head;
  while (reach > 0.3 && !inside(along(reach), wall)) reach -= 0.05;
  const scale = reach / SPACING.body.head;
  return { feet: along(-SPACING.body.feet), hips: along(SPACING.body.hips * scale), head: along(reach) };
}

function unit(x, z, fallback = { x: 1, z: 0 }) {
  const l = Math.hypot(x, z);
  return l > 1e-6 ? { x: x / l, z: z / l } : fallback;
}

const rotate = (u, a) => ({ x: u.x * Math.cos(a) - u.z * Math.sin(a), z: u.x * Math.sin(a) + u.z * Math.cos(a) });

// Square-on to the fighters' line, SPACING.watch.at from their midpoint, on
// the far side from the camera, at least room + spare from both fighters now
// and where they are heading (`ahead`, same order). Other spots round the
// fight are tried in 15 degree steps, the fewer the drawbacks the better:
// standing off square, too near or too far, against the fence, on the
// camera's side, far from where he is or past the fighters from him,
// swapping sides of the fight. Spots in
// the camera's line to a fighter cost more than any of those.
// `keep`: spots worth staying on (where he is, where he was going).
// `moving`: the way he is going (m/s), so he keeps to the way he chose.
export function watchSpot({ fighters, ahead = null, camera = null, from, moving = null, keep = [], side = 0, cage }) {
  const [a, b] = fighters;
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const along = unit(b.x - a.x, b.z - a.z);
  const normal = { x: -along.z, z: along.x };
  const bodies = ahead ? [a, b, ...ahead] : [a, b];
  const want = SPACING.room + SPACING.spare;
  const nearest = (p) => Math.min(...bodies.map((f) => dist(p, f)), segmentDistance(a, b, p));
  const sideOf = (p) => {
    const s = (p.x - mid.x) * normal.x + (p.z - mid.z) * normal.z;
    return Math.abs(s) < 0.3 ? 0 : Math.sign(s);
  };
  // Turning back on himself: a spot behind the way he is going (`moving`, a
  // velocity) costs more the faster he goes, so he does not dither.
  const back = (p) => {
    if (!moving) return 0;
    const l = dist(p, from);
    if (l < 0.3) return 0;
    const along = ((p.x - from.x) * moving.x + (p.z - from.z) * moving.z) / l;
    return Math.max(0, -along) * 3;
  };
  // How far he walks to p: straight there, or round the nearer end of the
  // fight when the straight way runs into it, now or where it is heading
  // (6 m more when neither end leaves room inside the fence).
  const pairs = ahead ? [[a, b], ahead] : [[a, b]];
  const blocked = (p, q) => pairs.some(([f, g]) => segmentsDistance(p, q, f, g) < SPACING.room - 0.05);
  const walk = (p) => {
    const straight = dist(from, p);
    if (!blocked(from, p)) return straight;
    let way = straight + 6;
    for (const [end, out] of [[a, -1], [b, 1]]) {
      const w = { x: end.x + along.x * out * (SPACING.room + 0.3), z: end.z + along.z * out * (SPACING.room + 0.3) };
      if (!inside(w, cage)) continue;
      way = Math.min(way, dist(from, w) + dist(w, p) + 0.5);
    }
    return way;
  };
  const cost = (p, near) => {
    const off = Math.abs((p.x - mid.x) * along.x + (p.z - mid.z) * along.z) / (dist(p, mid) || 1); // 0 square-on, 1 on their line
    const r = dist(p, mid);
    const s = sideOf(p);
    const line = sightLine(camera, [a, b, mid], p);
    return off * 1.5
      + Math.abs(r - SPACING.watch.at) * 0.5
      + Math.max(0, 2.6 - near) * 0.6
      + Math.max(0, 0.9 - fenceRoom(p, cage)) * 1.2
      + cameraSide(camera, mid, p) * 2.5
      + (line < SPACING.sight ? 10 + (SPACING.sight - line) * 10 : 0)
      + walk(p) * 0.3
      + (side && s && s !== side ? 1.5 : 0)
      + back(p);
  };
  const spots = [...keep];
  for (let k = 0; k < 24; k++) {
    const u = rotate(normal, k * STEP);
    for (const r of SPACING.watch.radii) spots.push({ x: mid.x + u.x * r, z: mid.z + u.z * r });
  }
  let best = null;
  let roomiest = null;
  for (const p of spots) {
    if (!inside(p, cage)) continue;
    const near = nearest(p);
    if (near >= want) {
      const c = cost(p, near);
      if (!best || c < best.cost) best = { spot: { x: p.x, z: p.z }, cost: c, near };
    } else {
      // No spot with room enough: the roomiest, not back the way he is going.
      const score = near - back(p) * 0.2;
      if (!roomiest || score > roomiest.score + 1e-6 || (Math.abs(score - roomiest.score) <= 1e-6 && dist(p, from) < dist(roomiest.spot, from))) {
        roomiest = { spot: { x: p.x, z: p.z }, near, score };
      }
    }
  }
  const pick = best ?? roomiest;
  if (!pick) return null;
  return { spot: pick.spot, side: sideOf(pick.spot) || side, near: pick.near };
}

// Beside the downed fighter's upper body, SPACING.count.at from his hips, on
// the far side of him from the fighter still standing, off the body and well
// clear of the standing fighter (also where he is heading). Relaxes the
// distances step by step when the fence leaves no room.
export function countSpot({ fighters, down, fall, ahead = null, camera = null, from, keep = [], side = 0, cage }) {
  const d = fighters[down];
  const u = fighters[1 - down];
  const uAhead = ahead ? ahead[1 - down] : u;
  const body = downedBody(d, fall, cage);
  const hips = body.hips;
  const away = unit(hips.x - u.x, hips.z - u.z, fall);
  const { count } = SPACING;
  const sideOf = (p) => {
    const s = (p.x - hips.x) * -away.z + (p.z - hips.z) * away.x;
    return Math.abs(s) < 0.2 ? 0 : Math.sign(s);
  };
  const tiers = [
    { standing: count.standing, body: count.body, radii: [...count.radii, 1.7] },
    { standing: SPACING.room + 0.1, body: count.body - 0.1, radii: [...count.radii, 1.7, 1.9] },
    { standing: SPACING.room, body: 0.55, radii: [1.0, 1.9, 2.2] },
  ];
  for (const tier of tiers) {
    const spots = [...keep];
    for (let k = 0; k < 24; k++) {
      const dir = rotate(away, k * STEP);
      for (const r of tier.radii) spots.push({ x: hips.x + dir.x * r, z: hips.z + dir.z * r });
    }
    let best = null;
    for (const p of spots) {
      if (!inside(p, cage)) continue;
      if (segmentDistance(body.feet, body.head, p) < tier.body) continue;
      const standing = Math.min(dist(p, u), dist(p, uAhead));
      if (standing < tier.standing) continue;
      if (segmentDistance(u, hips, p) < 1.0) continue; // not between them
      const r = dist(p, hips);
      const off = Math.acos(Math.max(-1, Math.min(1, ((p.x - hips.x) * away.x + (p.z - hips.z) * away.z) / (r || 1))));
      const s = sideOf(p);
      const line = sightLine(camera, [hips, u], p);
      const c = Math.abs(r - count.at) * 1.2
        + Math.abs(off - count.beside) * 0.8
        + (off > Math.PI / 2 ? 2 : 0) // on the standing fighter's side of him
        + Math.max(0, 2.6 - standing) * 0.5
        + Math.max(0, SPACING.room - dist(p, d)) * 2 // not over his legs: he gets up where his feet are
        + Math.max(0, 0.6 - fenceRoom(p, cage)) * 1.5
        + cameraSide(camera, hips, p) * 0.8
        + (line < SPACING.sight ? 10 + (SPACING.sight - line) * 10 : 0)
        + dist(p, from) * 0.25
        + (side && s && s !== side ? 1 : 0);
      if (!best || c < best.cost) best = { spot: { x: p.x, z: p.z }, cost: c, side: s };
    }
    if (best) return { spot: best.spot, side: best.side || side, near: dist(best.spot, hips) };
  }
  return null;
}

// The point to head for next on the way from `from` to `goal` without
// coming nearer than r to any obstacle ({ a, b, r }: a disc round a, or a
// capsule round the segment a to b): the goal itself when the straight line
// is clear, else the first of one or two points round the outside of the
// obstacles that lead on to it (the shortest such way), else the free point
// that gets him nearest. An obstacle he is already inside only stops him going
// deeper, and a `soft` one (a guess, such as where the fighters are heading)
// not even that; one round the goal is ignored (he was sent there). Returns
// null when every way is shut, or with `partial` false when no way reaches
// the goal.
export function waypoint(from, goal, obstacles, cage, partial = true) {
  const toward = (o, p) => segmentDistance(o.a, o.b ?? o.a, p);
  const live = obstacles.filter((o) => toward(o, goal) >= o.r - 0.02 && !(o.soft && toward(o, from) < o.r))
    .map((o) => ({ ...o, b: o.b ?? o.a, r: Math.min(o.r, toward(o, from) - 0.01) }));
  const clear = (p, q) => live.every((o) => segmentsDistance(p, q, o.a, o.b) >= o.r - 0.02);
  if (clear(from, goal)) return goal;
  const nodes = [];
  for (const o of live) {
    const centres = o.a === o.b ? [o.a] : [o.a, o.b, { x: (o.a.x + o.b.x) / 2, z: (o.a.z + o.b.z) / 2 }];
    for (const c of centres) {
      for (let k = 0; k < 16; k++) {
        const angle = (k / 16) * Math.PI * 2;
        // A comfortable berth, or a tight one where the fence leaves no more.
        for (const berth of [0.3, 0.06]) {
          const w = { x: c.x + Math.cos(angle) * (o.r + berth), z: c.z + Math.sin(angle) * (o.r + berth) };
          if (inside(w, cage) && live.every((q) => toward(q, w) >= q.r + berth / 3)) {
            nodes.push(w);
            break;
          }
        }
      }
    }
  }
  const reached = nodes.filter((w) => clear(from, w));
  let best = null;
  for (const w of reached) {
    if (!clear(w, goal)) continue;
    const length = dist(from, w) + dist(w, goal);
    if (!best || length < best.length) best = { w, length };
  }
  if (best) return best.w;
  // Two points on the way: tried from the most promising first points only.
  const first = reached.map((w) => ({ w, guess: dist(from, w) + dist(w, goal) }))
    .sort((p, q) => p.guess - q.guess).slice(0, 12);
  for (const { w } of first) {
    for (const v of nodes) {
      if (v === w || !clear(w, v) || !clear(v, goal)) continue;
      const length = dist(from, w) + dist(w, v) + dist(v, goal);
      if (!best || length < best.length) best = { w, length };
    }
  }
  if (best || !partial) return best?.w ?? null;
  let fallback = null;
  for (const w of reached) {
    const left = dist(w, goal) + dist(from, w) * 0.5;
    if (!fallback || left < fallback.left) fallback = { w, left };
  }
  return fallback?.w ?? null;
}
