// Where the referee stands and how he walks there, as plain functions of mat
// positions in metres ({ x, z }), so they can be checked without a page.
// referee.js calls these every frame.
//
//   watchSpot({ fighters, ahead, camera, from, keep, side, commit, cage })    while they fight
//   countSpot({ fighters, down, fall, grown, ahead, retreat, camera, from, keep, side, commit, cage })   a knockdown
//   cameraCrowd(camera, p)              how far inside SPACING.lens of the camera p is
//   gapSpot({ fighters, bodies, camera, from, keep, cage })           near them both, off both
//   besideSpot({ fighters, winner, bodies, face, from, cage })        by the winner, off the loser
//   downedBody(fighter, fall, grown)    where a downed fighter lies
//   bodyDistance(body, p)               from p to the nearest part of him
//   waypoint(from, goal, obstacles, cage, partial, deep)   the next point on a way round the obstacles
//
// cage = { centre, radius }: the referee's own limit, already SPACING.fence
// inside the fence. A spot function returns { spot, side, near } and never
// null: when nothing has room enough it is the roomiest spot there is; `side`
// is remembered by the caller and passed back, so he does not swap sides of
// the fight on a whim.
//
// A real referee keeps a couple of metres off the fighters, square-on to
// their line on the far side from the broadcast camera, never between them
// and never in the camera's line to them. When the fight comes his way he
// gives ground. On a knockdown he steps in beside the downed fighter's upper
// body, a step and a half off the nearest part of him, on the side away from
// the one still standing, and the standing fighter keeps his space. He does
// not park at the camera's lens, and the long way round the cage to the far
// side of a body is only taken when the near side is no better than a late
// referee.

// The downed fighter, measured from the game: the knockdown clip
// (Falling_Back_Death) settles after about 1.3 s and holds until he gets up,
// and its hips stay over his root (fight.js pins them there). Bone positions
// and the skinned mesh's outline were read off the real fighter in a browser,
// in a frame with `along` pointing the way he fell (away from the opponent)
// and `side` to the left of that (x = -fall.z, z = fall.x), metres from the
// root:
//   hips (0, 0)   neck (0.52, -0.18)   top of head (0.86, -0.14) as a bone, 0.78 as mesh
//   left leg: knee (-0.17, 0.42) ankle (-0.42, 0.78) toes (-0.40, 0.91)
//   right leg: knee (-0.32, -0.13) ankle (-0.58, -0.27) toes (-0.71, -0.31)
//   left arm: shoulder (0.49, -0.13) hand (0.53, 0.51)
//   right arm: shoulder (0.47, -0.19) elbow about (0.32, -0.40) hand (0.20, -0.26)
// So the head ends about 0.85 m behind the root and the toes about 0.9 to 1.0 m
// from it, toward the opponent and out to one side (the legs lie splayed to
// his left). `parts` are capsules ([along, side] ends, radius) that cover
// that mesh to within 7 cm; `hull` is the same body as five fatter capsules,
// which is what he walks round.
const BODY = Object.freeze({
  parts: Object.freeze([
    [[0, 0], [0.52, -0.18], 0.2], // torso
    [[0.52, -0.18], [0.8, -0.14], 0.13], // head
    [[0, 0], [-0.17, 0.42], 0.14], [[-0.17, 0.42], [-0.42, 0.78], 0.11], [[-0.42, 0.78], [-0.4, 0.91], 0.1], // left leg
    [[0, 0], [-0.32, -0.13], 0.14], [[-0.32, -0.13], [-0.58, -0.27], 0.11], [[-0.58, -0.27], [-0.71, -0.31], 0.1], // right leg
    [[0.49, -0.13], [0.53, 0.51], 0.09], // left arm
    [[0.47, -0.19], [0.32, -0.4], 0.09], [[0.32, -0.4], [0.2, -0.26], 0.09], // right arm
  ].map((part) => Object.freeze(part))),
  hull: Object.freeze([
    [[0, 0], [0.8, -0.14], 0.24], // head and trunk
    [[0, 0], [-0.4, 0.91], 0.16], [[0, 0], [-0.71, -0.31], 0.16], // legs
    [[0.49, -0.13], [0.53, 0.51], 0.12], [[0.47, -0.19], [0.26, -0.33], 0.14], // arms
  ].map((part) => Object.freeze(part))),
  head: Object.freeze([0.8, -0.14]),
  feet: Object.freeze([-0.55, 0.3]), // between the toes
  upper: Object.freeze([0.4, -0.1]), // the middle of his chest and head: where the referee stands beside
});

export const SPACING = Object.freeze({
  room: 1.5, // never nearer a fighter's centre than this while they fight
  pass: 1.3, // running past the fighter still up on a knockdown: this near his centre at the least
  spare: 0.45, // a watch spot keeps this much more, so he has time to give way
  watch: Object.freeze({ at: 2.6, radii: Object.freeze([2.3, 2.6, 3.0, 3.5]) }), // from the fighters' midpoint
  fence: 0.5, // off the fence
  lens: 4.0, // nearer the camera than this he starts to fill the frame (metres, on the mat)
  sight: 0.6, // this near the camera's line to a fighter, in front of him, blocks the view
  ahead: 0.8, // seconds of the fighters' motion he reads ahead
  // A knockdown: `band` from the nearest part of the downed fighter (`at`
  // the aim), beside his upper body, `standing` off the fighter still up.
  count: Object.freeze({ at: 1.35, band: Object.freeze([1.2, 1.5]), standing: 1.8 }),
  // Stopping the fight, or the result: off every standing fighter's centre
  // by the first of each pair, off a downed body by the second (metres), the
  // pairs tried in turn.
  clear: Object.freeze([Object.freeze([1.5, 1.2]), Object.freeze([1.2, 1.0]), Object.freeze([1.0, 0.8])]),
  body: BODY,
  sideRadii: Object.freeze([0.9, 1.0, 1.1]), // the result: how far off the winner he stands (0.9 is as near as he comes to a standing fighter)
  sideWedge: (25 * Math.PI) / 180, // the result: beside the winner means within this of square to the way he faces
  fall: 0.8, // seconds a fighter takes to land on his back (the body grows from his root over that)
});

const STEP = Math.PI / 12; // 15 degrees between the spots tried round the fight
const SHORT = 5; // cost per metre a watch spot lies short of the room he likes to keep (room + spare)
const COMMIT = 1.5; // what keeping to the spot chosen last time is worth to a watch spot
const MISS = 30; // cost per metre a count spot lies outside SPACING.count.band, more than a long walk round
const STAY = 10; // what keeping to exactly the count spot chosen last time is worth: he does not drift about it or swap sides of the body on a whim
// What walking `way` metres to a count spot costs: the first five are cheap, past that every metre counts more
// (past seven, two seconds at a run, a lot more).
const walkCost = (way) => way * 0.35 + Math.max(0, way - 5) * 1.5 + Math.max(0, way - 7) * 5;

export const dist = (a, b) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z));
const clamp01 = (t) => Math.min(1, Math.max(0, t));

// Distance from p to the segment a to b (no allocation: this runs thousands of times a frame).
export function segmentDistance(a, b, p) {
  const ex = b.x - a.x;
  const ez = b.z - a.z;
  const l2 = ex * ex + ez * ez;
  let t = l2 > 0 ? ((p.x - a.x) * ex + (p.z - a.z) * ez) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = a.x + ex * t - p.x;
  const dz = a.z + ez * t - p.z;
  return Math.sqrt(dx * dx + dz * dz);
}

// The same, and where along it (0 to 1) the nearest point is.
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

// How far inside SPACING.lens of the nearest camera p is (0 when none is near): a referee at the lens fills the frame.
export function cameraCrowd(camera, p) {
  let near = Infinity;
  for (const c of views(camera)) near = Math.min(near, dist(c, p));
  return Math.max(0, SPACING.lens - near);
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
// fighter when he went down). `grown` (0 to 1) is how far he has landed: the
// body spreads from his root, which stays under his hips. Returns
// { hips, head, feet, upper, parts, hull }: the key points, the capsules
// ({ a, b, r }) that make up his body and the five fatter ones to walk round.
export function downedBody(fighter, fall, grown = 1) {
  const normal = { x: -fall.z, z: fall.x };
  const at = ([along, side]) => ({
    x: fighter.x + (fall.x * along + normal.x * side) * grown,
    z: fighter.z + (fall.z * along + normal.z * side) * grown,
  });
  const capsules = (list) => list.map(([a, b, r]) => ({ a: at(a), b: at(b), r }));
  const { head, feet, upper, parts, hull } = SPACING.body;
  return { hips: { x: fighter.x, z: fighter.z }, head: at(head), feet: at(feet), upper: at(upper), parts: capsules(parts), hull: capsules(hull) };
}

// From p to the nearest part of a downed body's surface (negative inside it).
export function bodyDistance(body, p) {
  let near = Infinity;
  for (const part of body.parts) near = Math.min(near, segmentDistance(part.a, part.b, p) - part.r);
  return near;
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
// `keep`: spots worth staying on (where he is, where he was going); `commit`: the spot he chose last, which
// wins from one a little better.
// `moving`: the way he is going (m/s), so he keeps to the way he chose.
export function watchSpot({ fighters, ahead = null, camera = null, from, moving = null, keep = [], side = 0, commit = null, cage }) {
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
  // The fight coming at him: getting clear of it comes before keeping out of the camera's picture.
  const view = nearest(from) < want + 0.3 ? 0.35 : 1;
  const cost = (p, near) => {
    const off = Math.abs((p.x - mid.x) * along.x + (p.z - mid.z) * along.z) / (dist(p, mid) || 1); // 0 square-on, 1 on their line
    const r = dist(p, mid);
    const s = sideOf(p);
    const line = sightLine(camera, [a, b, mid], p);
    return off * 1.5
      + Math.abs(r - SPACING.watch.at) * 0.5
      + Math.max(0, 2.6 - near) * 0.6
      + Math.max(0, 0.9 - fenceRoom(p, cage)) * 1.2
      + (cameraSide(camera, mid, p) * 2.5 + (line < SPACING.sight ? 10 + (SPACING.sight - line) * 10 : 0)) * view
      + cameraCrowd(camera, p) * 1.5
      + walk(p) * 0.3
      + (side && s && s !== side ? 1.5 : 0)
      + back(p)
      - (commit && dist(p, commit) < 0.6 ? COMMIT : 0); // he sticks to the spot he chose unless another is clearly better
  };
  const spots = [...keep];
  for (let k = 0; k < 24; k++) {
    const u = rotate(normal, k * STEP);
    for (const r of SPACING.watch.radii) spots.push({ x: mid.x + u.x * r, z: mid.z + u.z * r });
  }
  let best = null;
  let roomiest = null;
  let cut = null; // spots he cannot get to without crossing the fight: the last resort
  for (const p of spots) {
    if (!inside(p, cage)) continue;
    const near = nearest(p);
    if (walk(p) >= dist(from, p) + 6 - 1e-9) {
      if (!cut || near > cut.near) cut = { spot: { x: p.x, z: p.z }, near };
    } else if (near >= SPACING.room) {
      const c = cost(p, near) + Math.max(0, want - near) * SHORT; // a little short of the spare room: only a step to the side, cheaper than a run round the fight
      if (!best || c < best.cost) best = { spot: { x: p.x, z: p.z }, cost: c, near };
    } else {
      // No spot with room enough: the roomiest, not back the way he is going.
      const score = near - back(p) * 0.2;
      if (!roomiest || score > roomiest.score + 1e-6 || (Math.abs(score - roomiest.score) <= 1e-6 && dist(p, from) < dist(roomiest.spot, from))) {
        roomiest = { spot: { x: p.x, z: p.z }, near, score };
      }
    }
  }
  // Nothing inside the cage was tried: where he is, brought inside it.
  const stay = clampTo(from, cage);
  const pick = best ?? roomiest ?? cut ?? { spot: stay, near: nearest(stay) };
  return { spot: pick.spot, side: sideOf(pick.spot) || side, near: pick.near };
}

// How near p is to the fighters, for the spots that must stay clear of them:
// a standing fighter is measured from his centre, a downed one (bodies[i])
// from the nearest part of his body, and the line between two standing ones
// counts as theirs too (never between them). Each as a shortfall against
// `need` ([standing, body]); the least of them, negative when too near.
function spare(p, fighters, bodies, need) {
  let least = Infinity;
  fighters.forEach((f, i) => {
    least = Math.min(least, bodies[i] ? bodyDistance(bodies[i], p) - need[1] : dist(p, f) - need[0]);
  });
  if (fighters.length === 2 && !bodies[0] && !bodies[1]) least = Math.min(least, segmentDistance(fighters[0], fighters[1], p) - need[0]);
  return least;
}

// Beside the downed fighter's upper body, SPACING.count.band off the nearest
// part of him, on the far side of him from the fighter still standing, well
// clear of the standing fighter (where he backs off to, `retreat`, when it is
// given). Relaxes the distances step by step when the fence leaves no room,
// and when nothing is left, the spot with the most room. Every spot costs for
// where it is, for the tier that takes it and (a lot) for lying outside the
// band, and the cheapest few are weighed by the walk there, so the far side
// wins unless it is a long way round. `commit` is the spot he chose last
// time: he keeps to exactly it unless another is clearly better.
export function countSpot({ fighters, down, fall, grown = 1, ahead = null, retreat = null, camera = null, from, keep = [], side = 0, commit = null, cage }) {
  const d = fighters[down];
  const u = fighters[1 - down];
  // Where the fighter still up is going: backing off to `retreat` once the other one is down, not where he was heading.
  const uAhead = retreat ?? (ahead ? ahead[1 - down] : u);
  const body = downedBody(d, fall, grown);
  const away = unit(d.x - u.x, d.z - u.z, fall);
  const { count } = SPACING;
  const normal = { x: -fall.z, z: fall.x };
  const along0 = SPACING.body.upper[0];
  // Spots on a grid laid over the body (along him and out from him), and the ones he is on or heading for.
  const spots = [...keep];
  for (let a = -2.0; a <= 1.6 + 1e-9; a += 0.1) { // from past his feet to past his head
    for (let s = -2.8; s <= 2.8 + 1e-9; s += 0.1) {
      spots.push({ x: d.x + fall.x * a + normal.x * s, z: d.z + fall.z * a + normal.z * s });
    }
  }
  const options = [];
  for (const p of spots) {
    if (!inside(p, cage)) continue;
    options.push({
      p,
      body: bodyDistance(body, p),
      // The fighter still up is backing off to `retreat`: that is where he will be, and he is only a little nearer on the way.
      standing: Math.min(dist(p, uAhead), dist(p, u) + (retreat ? 0.7 : 0)),
      far: (p.x - d.x) * away.x + (p.z - d.z) * away.z,
      along: (p.x - d.x) * fall.x + (p.z - d.z) * fall.z,
      side: Math.sign((p.x - d.x) * normal.x + (p.z - d.z) * normal.z),
    });
  }
  const tiers = [
    { band: count.band, standing: count.standing, far: true },
    { band: [1.0, 1.9], standing: SPACING.room + 0.1, far: true },
    { band: [0.9, 2.4], standing: SPACING.room, far: false },
    { band: [0.7, 3.2], standing: 1.2, far: false },
  ];
  // What is in his way to a spot: the body, the standing fighter and where he is backing to.
  const blockers = [...body.hull.map((h) => ({ a: h.a, b: h.b, r: h.r + 0.4 })), { a: u, b: uAhead, r: SPACING.pass }];
  const cost = (o) => {
    const line = sightLine(camera, [d, u], o.p);
    return Math.abs(o.body - count.at) * 1.5
      + Math.abs(o.along - along0) * 1.2 // beside the upper body, not by his feet
      + (o.far > 0.05 ? 0 : 3) // on the standing fighter's side of him
      + Math.max(0, 2.6 - o.standing) * 0.5
      + Math.max(0, 0.6 - fenceRoom(o.p, cage)) * 1.5
      + cameraSide(camera, d, o.p) * 0.8
      + cameraCrowd(camera, o.p) * 1.5
      + (line < SPACING.sight ? 10 + (SPACING.sight - line) * 5 : 0)
      + (side && o.side && o.side !== side ? 2 : 0); // he does not swap sides of him on a whim
  };
  // Every spot is priced by the strictest tier that takes it (3 a tier), by where it is (cost above) and by how
  // far outside the band it lies (MISS a metre: more than any way round, a referee idling 2 m off the body is no
  // referee). The cheapest few of different places, and the few nearest, are then weighed by the real walk there
  // (walkCost): so the far side of him from the fighter still up wins unless it is a long way round, and then the
  // near side is better than a late referee.
  const priced = [];
  for (const o of options) {
    const level = tiers.findIndex((tier) => o.body >= tier.band[0] && o.body <= tier.band[1] && o.standing >= tier.standing && !(tier.far && o.far <= 0.05));
    if (level < 0) continue;
    const miss = Math.max(0, count.band[0] - o.body, o.body - count.band[1]);
    const price = cost(o) + level * 3 + miss * MISS - (commit && dist(o.p, commit) < 0.05 ? STAY : 0);
    priced.push({ o, level, miss, price, crow: dist(from, o.p) });
  }
  const shortlist = new Set();
  const cells = new Map();
  for (const q of priced.sort((x, y) => (x.price + walkCost(x.crow)) - (y.price + walkCost(y.crow)))) {
    const cell = `${Math.round(q.o.p.x / 0.6)},${Math.round(q.o.p.z / 0.6)}`;
    if (shortlist.size >= 20 || (cells.get(cell) ?? 0) >= 2) continue;
    cells.set(cell, (cells.get(cell) ?? 0) + 1);
    shortlist.add(q);
  }
  for (const q of [...priced].sort((x, y) => x.crow - y.crow).slice(0, 6)) shortlist.add(q);
  let chosen = null;
  for (const q of shortlist) {
    const way = walkLength(from, q.o.p, blockers, cage);
    const total = q.price + walkCost(way);
    if (!chosen || total < chosen.total) chosen = { o: q.o, total };
  }
  if (chosen) return { spot: { x: chosen.o.p.x, z: chosen.o.p.z }, side: chosen.o.side || side, near: chosen.o.body };
  // Nothing has room: the spot furthest from them both (there is always one, he is inside the cage).
  if (!options.length) {
    const p = clampTo(from, cage);
    options.push({ p, body: bodyDistance(body, p), standing: Math.min(dist(p, u), dist(p, uAhead)), side: 0 });
  }
  let roomiest = null;
  for (const o of options) {
    const room = Math.min(o.body, o.standing - 0.5);
    if (!roomiest || room > roomiest.room) roomiest = { o, room };
  }
  return { spot: { x: roomiest.o.p.x, z: roomiest.o.p.z }, side: roomiest.o.side || side, near: roomiest.o.body };
}

// How far he walks from `from` to p round `blockers` ({ a, b, r } capsules; one he is inside does not count):
// straight there, or by way of a point a step off the end of one of them (6 m more when no such way is open).
function walkLength(from, p, blockers, cage) {
  const free = (q, r) => blockers.every((o) => segmentsDistance(q, r, o.a, o.b) >= o.r - 0.05 || segmentDistance(o.a, o.b, q) < o.r);
  const straight = dist(from, p);
  if (free(from, p)) return straight;
  let best = straight + 6;
  for (const o of blockers) {
    for (const end of [o.a, o.b]) {
      for (let k = 0; k < 6; k++) {
        const w = { x: end.x + Math.cos(k * Math.PI / 3) * (o.r + 0.3), z: end.z + Math.sin(k * Math.PI / 3) * (o.r + 0.3) };
        if (!inside(w, cage)) continue;
        const way = dist(from, w) + dist(w, p);
        if (way < best && free(from, w) && free(w, p)) best = way;
      }
    }
  }
  return best;
}

function clampTo(p, cage) {
  const d = dist(p, cage.centre);
  return d <= cage.radius ? { x: p.x, z: p.z }
    : { x: cage.centre.x + ((p.x - cage.centre.x) / d) * cage.radius, z: cage.centre.z + ((p.z - cage.centre.z) / d) * cage.radius };
}

// The nearest of `spots` to `goal` that clears the fighters by SPACING.clear
// (the first pair that anyone does; fighters[i] with a body in bodies[i] is
// measured from his body), cheapest by `extra` too; failing that the spot
// with the most room. Spots outside the cage do not count.
function clearest(spots, { fighters, bodies, cage, goal, from, camera, extra = () => 0 }) {
  const live = spots.filter((p) => inside(p, cage));
  if (!live.length) live.push(clampTo(from, cage));
  const cost = (p) => dist(p, goal) + extra(p)
    + cameraSide(camera, goal, p) * 0.8
    + cameraCrowd(camera, p) * 1.5
    + Math.max(0, 0.6 - fenceRoom(p, cage)) * 1.5
    + (sightLine(camera, fighters.map((f, i) => (bodies[i] ? bodies[i].hips : f)), p) < SPACING.sight ? 6 : 0)
    + dist(p, from) * 0.3;
  for (const need of SPACING.clear) {
    let best = null;
    for (const p of live) {
      if (spare(p, fighters, bodies, need) < 0) continue;
      const c = cost(p);
      if (!best || c < best.cost) best = { p, cost: c };
    }
    if (best) return { spot: { x: best.p.x, z: best.p.z }, near: Math.min(...fighters.map((f, i) => (bodies[i] ? bodyDistance(bodies[i], best.p) : dist(best.p, f)))) };
  }
  const last = SPACING.clear.at(-1);
  let roomiest = null;
  for (const p of live) {
    const room = spare(p, fighters, bodies, last);
    if (!roomiest || room > roomiest.room + 1e-6 || (Math.abs(room - roomiest.room) <= 1e-6 && cost(p) < roomiest.cost)) roomiest = { p, room, cost: cost(p) };
  }
  return { spot: { x: roomiest.p.x, z: roomiest.p.z }, near: Math.min(...fighters.map((f, i) => (bodies[i] ? bodyDistance(bodies[i], roomiest.p) : dist(roomiest.p, f)))) };
}

// Near the two of them, on neither: the nearest spot to the middle of the
// fight that is clear of both (for the bell, a draw, the opening gesture),
// pushed off their line when they are too close for room between them.
// bodies[i] is fighter i's downed body (downedBody), or null while he stands.
export function gapSpot({ fighters, bodies = [null, null], camera = null, from, keep = [], cage }) {
  const [a, b] = fighters;
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const spots = [mid, ...keep];
  for (let k = 0; k < 24; k++) {
    const u = rotate({ x: 1, z: 0 }, k * STEP);
    for (let r = 0.4; r <= 3.6 + 1e-9; r += 0.2) spots.push({ x: mid.x + u.x * r, z: mid.z + u.z * r });
  }
  return clearest(spots, { fighters, bodies, cage, goal: mid, from, camera });
}

// Beside the winner (about a metre off, square to the way he faces, `face` a
// unit vector), the loser well clear of the referee: off his centre while he
// stands, off his body while he lies.
// `ahead` (a unit vector, the way the winner faces) keeps the spots to his sides, within SPACING.sideWedge of square
// to it, so a hand of the referee's can take his wrist; with no room there, or without `ahead`, any side will do.
export function besideSpot({ fighters, winner, bodies = [null, null], face, ahead = null, camera = null, from, cage }) {
  const w = fighters[winner];
  const loser = 1 - winner;
  let spots = [];
  for (let k = 0; k < 24; k++) {
    const u = rotate(face, k * STEP);
    for (const r of ahead ? SPACING.sideRadii : [1.0, 1.15, 1.3]) spots.push({ x: w.x + u.x * r, z: w.z + u.z * r });
  }
  if (ahead) {
    const sides = spots.filter((p) => Math.abs((p.x - w.x) * ahead.x + (p.z - w.z) * ahead.z) / (dist(p, w) || 1) <= Math.sin(SPACING.sideWedge));
    if (sides.some((p) => inside(p, cage))) spots = sides;
  }
  const inLine = (p) => Math.abs((p.x - w.x) * face.x + (p.z - w.z) * face.z) / (dist(p, w) || 1); // 0 square to him
  // With `ahead`, the nearer square to his side, the nearer his wrist is to a hand of the referee's as it swings to and fro.
  const along = (p) => (ahead ? Math.abs((p.x - w.x) * ahead.x + (p.z - w.z) * ahead.z) / (dist(p, w) || 1) : 0);
  return clearest(spots, {
    fighters: [fighters[loser]], bodies: [bodies[loser]], cage, goal: w, from, camera, extra: (p) => inLine(p) * 1.5 + along(p) * 2,
  });
}

// The point to head for next on the way from `from` to `goal` without
// coming nearer than r to any obstacle ({ a, b, r }: a disc round a, or a
// capsule round the segment a to b): the goal itself when the straight line
// is clear, else the first of one or two points round the outside of the
// obstacles that lead on to it (the shortest such way; `deep` searches longer ways too), else the free point
// that gets him nearest. An obstacle he is already inside only stops him going
// deeper, and a `soft` one (a guess, such as where the fighters are heading)
// not even that; one round the goal is ignored (he was sent there). Returns
// null when every way is shut, or with `partial` false when no way reaches
// the goal.
export function waypoint(from, goal, obstacles, cage, partial = true, deep = false) {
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
  if (best) return best.w;
  // A long way round (a fighter and a body between him and his spot): the shortest way over all the free points.
  if (deep) {
    const way = shortestWay(from, goal, nodes, reached, clear);
    if (way) return way;
  }
  if (!partial) return null;
  let fallback = null;
  for (const w of reached) {
    const left = dist(w, goal) + dist(from, w) * 0.5;
    if (!fallback || left < fallback.left) fallback = { w, left };
  }
  return fallback?.w ?? null;
}

// A* over `nodes` (free points round the obstacles) from `from` to `goal`: `reached` are the nodes in sight of
// `from`, `clear(p, q)` says whether the straight way between two points is open. Returns the first node on the
// shortest way (the goal itself when it is in sight of one on it), or null when none leads there. Edges are only
// tested from nodes as they are expanded, and the search gives up after a few dozen of them.
function shortestWay(from, goal, nodes, reached, clear) {
  const best = new Map(); // node -> { g, first }
  const open = [];
  const push = (node, g, first) => {
    const known = best.get(node);
    if (known && known.g <= g) return;
    best.set(node, { g, first });
    open.push({ node, f: g + dist(node, goal), g });
  };
  for (const w of reached) push(w, dist(from, w), w);
  const closed = new Set();
  for (let expanded = 0; open.length && expanded < 60; expanded++) {
    let k = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[k].f) k = i;
    const { node, g } = open.splice(k, 1)[0];
    if (closed.has(node) || g > best.get(node).g + 1e-9) continue;
    if (node === goal) return best.get(node).first;
    closed.add(node);
    const { first } = best.get(node);
    if (clear(node, goal)) push(goal, g + dist(node, goal), first);
    const limit = best.get(goal)?.g ?? Infinity;
    for (const v of nodes) {
      if (v === node || closed.has(v)) continue;
      const step = g + dist(node, v);
      if (step + dist(v, goal) >= limit) continue;
      if (best.get(v) && best.get(v).g <= step) continue;
      if (clear(node, v)) push(v, step, first);
    }
  }
  return best.get(goal)?.first ?? null;
}
