// The referee's spacing (src/arena/referee-spacing.js): where he stands while the fighters fight and on a
// knockdown, from plain mat positions, and (last two tests) the referee himself giving way when the fight
// walks at him and stepping in on a knockdown. The cage is the game's: fence panels 4.57 m from the centre,
// the camera on its rail 5.57 m out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const {
  SPACING, countSpot, downedBody, segmentDistance, segmentsDistance, sightLine, waypoint, watchSpot,
} = await import('../../src/arena/referee-spacing.js');

const FENCE = 4.57; // centre to the flat fence panels
const cage = { centre: { x: 0, z: 0 }, radius: FENCE - SPACING.fence }; // what referee.js passes
const camera = { x: 0, z: 5.57 }; // square-on to fighters along the x axis, on the +z side
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// The octagon's fence: flats every 45 degrees from the x axis.
const fenceGap = (p) => FENCE - Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => p.x * Math.cos(k * Math.PI / 4) + p.z * Math.sin(k * Math.PI / 4)));

// Everything a watch spot must be, whatever the fight looks like.
function assertWatch(spot, fighters, ahead = null) {
  const [a, b] = fighters;
  const want = SPACING.room + SPACING.spare;
  for (const f of ahead ? [...fighters, ...ahead] : fighters) assert.ok(dist(spot, f) >= want - 1e-9, `${dist(spot, f)} m from a fighter`);
  assert.ok(segmentDistance(a, b, spot) >= want - 1e-9, 'not between them');
  assert.ok(fenceGap(spot) >= SPACING.fence - 1e-9, `${fenceGap(spot)} m off the fence`);
  assert.ok(sightLine(camera, [a, b], spot) >= SPACING.sight, 'out of the camera\'s line to them');
}

test('fighters in the centre: square-on, on the far side from the camera, a couple of metres off', () => {
  const fighters = [{ x: -0.6, z: 0 }, { x: 0.6, z: 0 }];
  const found = watchSpot({ fighters, camera, from: { x: 3, z: 1 }, cage });
  assert.ok(found);
  assertWatch(found.spot, fighters);
  assert.ok(found.spot.z < -2, `far side: ${JSON.stringify(found.spot)}`);
  assert.ok(Math.abs(found.spot.x) < 1, 'square-on to their line');
  assert.ok(dist(found.spot, { x: 0, z: 0 }) <= SPACING.watch.at + 0.5, 'not far off');
});

test('fighters against the fence on the far side: he moves round to their side, never through the fence', () => {
  const fighters = [{ x: -0.6, z: -3.9 }, { x: 0.6, z: -3.9 }];
  const found = watchSpot({ fighters, camera, from: { x: 2.5, z: -1.5 }, cage });
  assert.ok(found);
  assertWatch(found.spot, fighters);
  // There is no room behind them, so he stands off one end of the pair, not in front of the camera.
  assert.ok(Math.abs(found.spot.x) > 1.5, JSON.stringify(found.spot));
});

test('fighters clinched against the fence in a corner of the octagon', () => {
  const r = 3.9;
  const at = (angle, d) => ({ x: Math.cos(angle) * d, z: Math.sin(angle) * d });
  const fighters = [at(Math.PI / 4 - 0.12, r), at(Math.PI / 4 + 0.12, r)];
  const found = watchSpot({ fighters, camera: { x: -3.9, z: -3.9 }, from: { x: 0, z: 0 }, cage });
  assert.ok(found);
  assertWatch(found.spot, fighters);
});

test('fighters walking at him: the spot clears where they are heading, and he leaves the one he is on', () => {
  const here = { x: 0, z: -2.6 }; // his spot while they stood still
  const fighters = [{ x: -0.55, z: -0.4 }, { x: 0.55, z: -0.4 }];
  const step = 1.5 * SPACING.ahead; // walking at 1.5 m/s toward him
  const ahead = fighters.map((f) => ({ x: f.x, z: f.z - step }));
  const still = watchSpot({ fighters, camera, from: here, keep: [here], cage });
  assert.ok(dist(still.spot, here) < 0.5, 'standing still, he stays where he is');
  const found = watchSpot({ fighters, ahead, camera, from: here, keep: [here], side: still.side, cage });
  assert.ok(found);
  assertWatch(found.spot, fighters, ahead);
  assert.ok(dist(found.spot, here) > 0.5, 'he gives way');
});

test('a knockdown: beside the downed fighter, away from the standing one, off the body', () => {
  const down = { x: 1, z: 0 };
  const up = { x: -1.5, z: 0 };
  const fall = { x: 1, z: 0 }; // he fell away from the other one
  const found = countSpot({ fighters: [down, up], down: 0, fall, camera, from: { x: 0, z: -2.5 }, cage });
  assert.ok(found);
  const p = found.spot;
  const body = downedBody(down, fall, cage);
  const fromHips = dist(p, body.hips);
  assert.ok(fromHips >= 1.2 - 1e-9 && fromHips <= 1.5 + 1e-9, `${fromHips} m from his hips`);
  assert.ok(segmentDistance(body.feet, body.head, p) >= SPACING.count.body - 1e-9, 'not over the body');
  assert.ok(dist(p, up) >= SPACING.count.standing, 'the standing fighter keeps his room');
  assert.ok((p.x - down.x) * fall.x + (p.z - down.z) * fall.z > 0, 'on the far side from the standing fighter');
  assert.ok(segmentDistance(up, body.hips, p) >= 1, 'not between them');
  assert.ok(p.z < 0, 'on the far side from the camera');
  assert.ok(sightLine(camera, [body.hips, up], p) >= SPACING.sight, 'out of the camera\'s line');
  assert.ok(fenceGap(p) >= SPACING.fence - 1e-9);
});

test('a knockdown against the fence: the body stops at the fence and he still finds room', () => {
  const down = { x: 3.6, z: 0 };
  const up = { x: 1.1, z: 0 };
  const fall = { x: 1, z: 0 };
  const body = downedBody(down, fall, cage);
  assert.ok(Math.hypot(body.head.x, body.head.z) < FENCE, 'the body ends inside the fence');
  const found = countSpot({ fighters: [down, up], down: 0, fall, camera, from: { x: 0, z: -2 }, cage });
  assert.ok(found);
  const p = found.spot;
  assert.ok(fenceGap(p) >= SPACING.fence - 1e-9);
  assert.ok(segmentDistance(body.feet, body.head, p) >= 0.55, 'not over the body');
  assert.ok(dist(p, up) >= SPACING.room, 'clear of the standing fighter');
  assert.ok(dist(p, body.hips) <= 2.2, 'still close enough to watch him');
});

test('the way round: never between the fighters, and straight there when nothing is in the way', () => {
  const pair = { a: { x: -0.6, z: 0 }, b: { x: 0.6, z: 0 }, r: SPACING.room };
  const from = { x: 0, z: -2.6 };
  assert.deepEqual(waypoint(from, { x: 2, z: -2.6 }, [pair], cage), { x: 2, z: -2.6 });
  const goal = { x: 0, z: 2.6 };
  const w = waypoint(from, goal, [pair], cage);
  assert.ok(w && w !== goal);
  assert.ok(segmentsDistance(from, w, pair.a, pair.b) >= pair.r - 0.03, 'first leg clears the pair');
  assert.ok(fenceGap(w) >= SPACING.fence - 1e-9);
});

// The referee himself (src/arena/referee.js), stepped at 60 fps without a page: 'three' is mapped to the
// vendored copy and no models are given, so no figure loads and only the logic runs.
let refereeModule = null;
async function newReferee() {
  if (!refereeModule) {
    const VENDOR = new URL('../../src/vendor/three/', import.meta.url).href;
    register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(name, context, next) {
  if (name === 'three') return { url: ${JSON.stringify(`${VENDOR}three.module.js`)}, shortCircuit: true };
  if (name.startsWith('three/addons/')) return { url: ${JSON.stringify(`${VENDOR}addons/`)} + name.slice(13), shortCircuit: true };
  return next(name, context);
}`)}`);
    refereeModule = await import('../../src/arena/referee.js');
  }
  const arena = { bounds: { inradius: FENCE - 0.2, floorY: 0 }, spawnPoints: { red: { x: -2.17, z: 2.17 }, blue: { x: 2.17, z: -2.17 } } };
  const referee = refereeModule.createReferee({ arena, figure: 'baked', models: [] });
  referee.reset();
  return referee;
}

test('the referee gives way when the fight walks straight at him, without jumping', async () => {
  const referee = await newReferee();
  const fighters = [{ x: -0.55, z: 1.5, down: false }, { x: 0.55, z: 1.5, down: false }];
  const view = () => ({ phase: 'fight', fighters: fighters.map((f) => ({ ...f })), camera, knockdown: null, winner: null });
  for (let i = 0; i < 240; i++) referee.update(1 / 60, view()); // settles on the far side
  let nearest = Infinity;
  let fastest = 0;
  let last = referee.position;
  for (let i = 0; i < 300; i++) {
    // The pair keeps turning onto wherever he is now, at a walk, until the fence stops them.
    const p = referee.position;
    const mid = { x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 };
    const l = dist(p, mid) || 1;
    for (const f of fighters) {
      f.x += ((p.x - mid.x) / l) * 1.5 / 60;
      f.z += ((p.z - mid.z) / l) * 1.5 / 60;
      const r = Math.hypot(f.x, f.z);
      if (r > FENCE - 0.47) { f.x *= (FENCE - 0.47) / r; f.z *= (FENCE - 0.47) / r; }
    }
    referee.update(1 / 60, view());
    const q = referee.position;
    nearest = Math.min(nearest, ...fighters.map((f) => dist(f, q)));
    fastest = Math.max(fastest, dist(q, last) * 60);
    assert.ok(fenceGap(q) >= SPACING.fence - 1e-6, 'inside the cage');
    last = q;
  }
  assert.ok(nearest >= SPACING.room - 0.1, `came within ${nearest.toFixed(2)} m`);
  assert.ok(fastest <= 3.7, `moved at ${fastest.toFixed(2)} m/s`);
  referee.dispose();
});

test('a knockdown with the referee behind the fighter still up: round him, not through either of them', async () => {
  const referee = await newReferee();
  const fighters = [{ x: -0.5, z: 0, down: false }, { x: 0.5, z: 0, down: false }];
  const view = (phase, knockdown = null) => ({ phase, fighters: fighters.map((f) => ({ ...f })), camera, knockdown, winner: null });
  for (let i = 0; i < 240; i++) referee.update(1 / 60, view('fight')); // settles on the far side, about (0, -2.6)
  const start = referee.position;
  assert.ok(start.z < -2, JSON.stringify(start));
  // Fighter 0 knocks fighter 1 down, standing between him and the referee, and backs off toward the referee.
  fighters[0] = { x: start.x, z: -0.7, down: false };
  fighters[1] = { x: start.x, z: 0.25, down: true };
  const fall = { x: 0, z: 1 }; // away from the fighter still up
  let nearestUp = Infinity;
  let nearestBody = Infinity;
  let fastest = 0;
  let last = referee.position;
  let arrived = null;
  for (let i = 0; i < 300; i++) {
    if (fighters[1].z - fighters[0].z < 2.5) fighters[0].z -= 1.6 / 60;
    referee.update(1 / 60, view('knockdown', { fighter: 1 }));
    const p = referee.position;
    const body = downedBody(fighters[1], fall, cage);
    nearestUp = Math.min(nearestUp, dist(p, fighters[0]));
    nearestBody = Math.min(nearestBody, segmentDistance(body.feet, body.head, p));
    fastest = Math.max(fastest, dist(p, last) * 60);
    last = p;
    const fromHips = dist(p, body.hips);
    if (arrived === null && fromHips >= 1.15 && fromHips <= 1.6 && p.z > fighters[1].z) arrived = i / 60;
  }
  const p = referee.position;
  const body = downedBody(fighters[1], fall, cage);
  assert.ok(nearestUp >= SPACING.room, `came within ${nearestUp.toFixed(2)} m of the fighter still up`);
  assert.ok(nearestBody >= 0.5, `came within ${nearestBody.toFixed(2)} m of the body`);
  assert.ok(fastest <= 3.7, `moved at ${fastest.toFixed(2)} m/s`);
  assert.ok(arrived !== null && arrived < 3, `beside him after ${arrived} s`);
  const fromHips = dist(p, body.hips);
  assert.ok(fromHips >= 1.2 - 0.05 && fromHips <= 1.5 + 0.05, `${fromHips.toFixed(2)} m from his hips`);
  assert.ok(p.z > fighters[1].z, 'on the far side of him from the fighter still up');
  assert.ok(fenceGap(p) >= SPACING.fence - 1e-6, 'inside the cage');
  referee.dispose();
});
