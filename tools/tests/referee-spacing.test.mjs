// The referee's spacing (src/arena/referee-spacing.js): where he stands while the fighters fight and on a
// knockdown, from plain mat positions, and the referee himself (src/arena/referee.js) giving way when the fight
// walks at him, stepping in on a knockdown, stopping a fight and separating them. The cage is the game's:
// fence panels 4.57 m from the centre, the camera on its rail 5.57 m out.
//
// The downed fighter is checked against what was measured on the real game, not against the model the
// module uses: OUTLINE is the skinned mesh of a fighter lying where the knockdown clip (Falling_Back_Death)
// leaves him, seen from above (6 cm cells, [along, side] pairs in metres from his root; along = the way he
// fell, away from the opponent, side = to the left of that), and the bones read off the same pose. A spot that
// is over his head or hips, or only a step from them, fails these checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const {
  SPACING, besideSpot, bodyDistance, cameraCrowd, countSpot, downedBody, gapSpot, segmentDistance, segmentsDistance, sightLine, waypoint, watchSpot,
} = await import('../../src/arena/referee-spacing.js');

const FENCE = 4.57; // centre to the flat fence panels
const cage = { centre: { x: 0, z: 0 }, radius: FENCE - SPACING.fence }; // what referee.js passes
const camera = { x: 0, z: 5.57 }; // square-on to fighters along the x axis, on the +z side
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// The octagon's fence: flats every 45 degrees from the x axis.
const fenceGap = (p) => FENCE - Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => p.x * Math.cos(k * Math.PI / 4) + p.z * Math.sin(k * Math.PI / 4)));

const OUTLINE = [
  -0.72, -0.36, -0.72, -0.3, -0.72, -0.24, -0.66, -0.36, -0.66, -0.3, -0.6, -0.3, -0.6, -0.24, -0.54, -0.3,
  -0.54, -0.24, -0.48, -0.3, -0.48, -0.24, -0.48, -0.18, -0.48, 0.78, -0.48, 0.84, -0.42, -0.24, -0.42, -0.18,
  -0.42, -0.12, -0.42, 0.66, -0.42, 0.72, -0.42, 0.78, -0.42, 0.84, -0.42, 0.9, -0.36, -0.24, -0.36, -0.18,
  -0.36, -0.12, -0.36, 0.54, -0.36, 0.6, -0.36, 0.66, -0.36, 0.72, -0.36, 0.78, -0.3, -0.24, -0.3, -0.18,
  -0.3, -0.12, -0.3, -0.06, -0.3, 0.48, -0.3, 0.54, -0.3, 0.6, -0.3, 0.66, -0.3, 0.72, -0.24, -0.18,
  -0.24, -0.12, -0.24, -0.06, -0.24, 0.42, -0.24, 0.48, -0.24, 0.54, -0.24, 0.6, -0.18, -0.18, -0.18, -0.12,
  -0.18, -0.06, -0.18, 0, -0.18, 0.24, -0.18, 0.3, -0.18, 0.36, -0.18, 0.42, -0.18, 0.48, -0.18, 0.54,
  -0.12, -0.18, -0.12, -0.12, -0.12, -0.06, -0.12, 0, -0.12, 0.12, -0.12, 0.18, -0.12, 0.24, -0.12, 0.3,
  -0.12, 0.36, -0.12, 0.42, -0.06, -0.18, -0.06, -0.12, -0.06, -0.06, -0.06, 0, -0.06, 0.06, -0.06, 0.12,
  -0.06, 0.18, -0.06, 0.24, -0.06, 0.3, -0.06, 0.36, -0.06, 0.42, 0, -0.12, 0, -0.06, 0, 0,
  0, 0.06, 0, 0.12, 0, 0.18, 0, 0.24, 0, 0.3, 0, 0.36, 0.06, -0.18, 0.06, -0.12,
  0.06, -0.06, 0.06, 0, 0.06, 0.06, 0.06, 0.12, 0.06, 0.18, 0.06, 0.24, 0.12, -0.42, 0.12, -0.36,
  0.12, -0.18, 0.12, -0.12, 0.12, -0.06, 0.12, 0, 0.12, 0.06, 0.12, 0.12, 0.18, -0.42, 0.18, -0.36,
  0.18, -0.3, 0.18, -0.24, 0.18, -0.18, 0.18, -0.12, 0.18, -0.06, 0.18, 0, 0.18, 0.06, 0.24, -0.42,
  0.24, -0.36, 0.24, -0.3, 0.24, -0.24, 0.24, -0.18, 0.24, -0.12, 0.24, -0.06, 0.24, 0, 0.24, 0.06,
  0.3, -0.42, 0.3, -0.36, 0.3, -0.3, 0.3, -0.24, 0.3, -0.18, 0.3, -0.12, 0.3, -0.06, 0.3, 0,
  0.36, -0.42, 0.36, -0.36, 0.36, -0.3, 0.36, -0.24, 0.36, -0.18, 0.36, -0.12, 0.36, -0.06, 0.36, 0,
  0.36, 0.06, 0.42, -0.42, 0.42, -0.36, 0.42, -0.3, 0.42, -0.24, 0.42, -0.18, 0.42, -0.12, 0.42, -0.06,
  0.42, 0, 0.42, 0.06, 0.42, 0.12, 0.42, 0.18, 0.42, 0.24, 0.42, 0.3, 0.48, -0.42, 0.48, -0.36,
  0.48, -0.3, 0.48, -0.24, 0.48, -0.18, 0.48, -0.12, 0.48, -0.06, 0.48, 0, 0.48, 0.06, 0.48, 0.12,
  0.48, 0.18, 0.48, 0.24, 0.48, 0.3, 0.48, 0.36, 0.48, 0.42, 0.48, 0.48, 0.48, 0.54, 0.54, -0.3,
  0.54, -0.24, 0.54, -0.18, 0.54, -0.12, 0.54, -0.06, 0.54, 0, 0.54, 0.06, 0.54, 0.12, 0.54, 0.18,
  0.54, 0.24, 0.54, 0.3, 0.54, 0.36, 0.54, 0.42, 0.54, 0.48, 0.54, 0.54, 0.54, 0.6, 0.6, -0.24,
  0.6, -0.18, 0.6, -0.12, 0.6, -0.06, 0.6, 0, 0.6, 0.06, 0.6, 0.12, 0.6, 0.3, 0.6, 0.36,
  0.6, 0.54, 0.6, 0.6, 0.66, -0.3, 0.66, -0.24, 0.66, -0.18, 0.72, -0.3, 0.72, -0.24, 0.72, -0.18,
  0.78, -0.24, 0.78, -0.18,];
// Measured bones, same frame: hips are over the root, the head bone is the centre of the head.
const BONES = { hips: [0, 0], head: [0.59, -0.19], leftAnkle: [-0.42, 0.78], rightAnkle: [-0.58, -0.27] };

const unitOf = (x, z) => { const l = Math.hypot(x, z); return { x: x / l, z: z / l }; };
// A point of the downed fighter's frame, in mat coordinates.
const worldOf = (fighter, fall, [along, side]) => ({ x: fighter.x + fall.x * along - fall.z * side, z: fighter.z + fall.z * along + fall.x * side });
// From p to the nearest cell of the measured mesh outline.
function meshDistance(fighter, fall, p) {
  let near = Infinity;
  for (let i = 0; i < OUTLINE.length; i += 2) near = Math.min(near, dist(p, worldOf(fighter, fall, [OUTLINE[i], OUTLINE[i + 1]])));
  return near;
}
const awayFrom = (down, up) => unitOf(down.x - up.x, down.z - up.z); // the way he falls

// Everything a count spot must be on the open mat: a step and a half off the nearest part of his body (not
// the root: measured on the mesh, so the model's own 7 cm are allowed), nowhere near his head, hips or feet,
// beside his upper body on the side away from the standing fighter, the standing fighter well clear.
function assertCount(p, { down, up, fall, standing = SPACING.count.standing }) {
  const mesh = meshDistance(down, fall, p);
  assert.ok(mesh >= SPACING.count.band[0] - 0.07, `${mesh.toFixed(2)} m from his body`);
  assert.ok(mesh <= SPACING.count.band[1] + 0.25, `${mesh.toFixed(2)} m from his body, too far to be beside him`);
  for (const [name, bone] of Object.entries(BONES)) {
    assert.ok(dist(p, worldOf(down, fall, bone)) >= SPACING.count.band[0], `${dist(p, worldOf(down, fall, bone)).toFixed(2)} m from his ${name}`);
  }
  assert.ok(dist(p, up) >= standing, `${dist(p, up).toFixed(2)} m from the standing fighter`);
  const away = awayFrom(down, up);
  assert.ok((p.x - down.x) * away.x + (p.z - down.z) * away.z > 0, 'on the far side from the standing fighter');
  assert.ok(segmentDistance(up, down, p) >= 1, 'not between them');
  const along = (p.x - down.x) * fall.x + (p.z - down.z) * fall.z;
  assert.ok(along > 0 && along < 1.3, `${along.toFixed(2)} m along him: beside his upper body`);
  assert.ok(fenceGap(p) >= SPACING.fence - 1e-9, 'inside the cage');
}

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

test('the downed body the module uses covers the measured one: hips over the root, head about 0.85 m behind', () => {
  const down = { x: 1, z: 0.5 };
  const fall = unitOf(0.6, 0.8);
  const body = downedBody(down, fall);
  assert.deepEqual(body.hips, down, 'his hips stay over his root');
  assert.ok(Math.abs(dist(body.hips, body.head) - 0.81) < 0.1, `head ${dist(body.hips, body.head)} m from the hips`);
  assert.ok((body.head.x - down.x) * fall.x + (body.head.z - down.z) * fall.z > 0.7, 'the head is behind him, the way he fell');
  const toes = worldOf(down, fall, [-0.71, -0.31]);
  assert.ok(bodyDistance(body, toes) <= 0.02, 'the toes are part of the body');
  assert.ok(dist(body.hips, toes) < 1, 'about a metre from the root at most');
  for (let i = 0; i < OUTLINE.length; i += 2) {
    const cell = worldOf(down, fall, [OUTLINE[i], OUTLINE[i + 1]]);
    assert.ok(bodyDistance(body, cell) <= 0.1, `the measured mesh at ${OUTLINE[i]}, ${OUTLINE[i + 1]} is ${bodyDistance(body, cell).toFixed(2)} m outside the model`);
  }
  // Still falling, he has not spread yet: all of him is near his root.
  const falling = downedBody(down, fall, 0.2);
  assert.ok(dist(falling.hips, falling.head) < 0.25);
});

test('a spot over the real head or hips fails the count checks', () => {
  const down = { x: 1, z: 0 };
  const up = { x: -1.5, z: 0 };
  const fall = awayFrom(down, up);
  const ctx = { down, up, fall };
  // A good one passes: well beside his chest, 1.25 m off his arm.
  assertCount(worldOf(down, fall, [0.4, -1.7]), ctx);
  // Over his head, his hips, near them, and by his feet fail.
  for (const [name, at] of [['head', BONES.head], ['hips', BONES.hips], ['by the head', [0.9, -0.3]], ['by the hips', [0.1, 0.5]],
    ['on the legs', [-0.4, 0.5]], ['by the feet', [-0.8, 0.8]]]) {
    assert.throws(() => assertCount(worldOf(down, fall, at), ctx), `a spot ${name} must fail`);
  }
  // What the first model (hips 1 m and head 1.75 m behind the root) put him beside.
  assert.throws(() => assertCount(worldOf(down, fall, [1.0 + 1.35 * Math.cos(Math.PI / 3), 1.35 * Math.sin(Math.PI / 3)]), ctx));
  assert.throws(() => assertCount(worldOf(down, fall, [0.1, -0.6]), ctx), 'in the middle of the body and beside it');
});

test('a knockdown: beside the downed fighter, away from the standing one, a step and a half off his body', () => {
  const down = { x: 1, z: 0 };
  const up = { x: -1.5, z: 0 };
  const fall = { x: 1, z: 0 }; // he fell away from the other one
  const found = countSpot({ fighters: [down, up], down: 0, fall, camera, from: { x: 0, z: -2.5 }, cage });
  const p = found.spot;
  assertCount(p, { down, up, fall });
  const body = downedBody(down, fall);
  const near = bodyDistance(body, p);
  assert.ok(near >= SPACING.count.band[0] - 1e-9 && near <= SPACING.count.band[1] + 1e-9, `${near} m from the nearest part`);
  assert.ok(p.z < 0, 'on the far side from the camera');
  assert.ok(sightLine(camera, [down, up], p) >= SPACING.sight, 'out of the camera\'s line');
});

test('a knockdown anywhere on the mat, whichever way he fell: nearest part of him 1.2 to 1.5 m, standing fighter clear', () => {
  const cams = [camera, { x: 5.57, z: 0 }, { x: -3.9, z: -3.9 }];
  for (const radius of [0, 1.2, 2.4]) {
    for (let k = 0; k < 8; k++) {
      const angle = (k * Math.PI) / 4 + 0.3;
      const fall = { x: Math.cos(angle), z: Math.sin(angle) };
      const down = { x: Math.cos(angle + 1.1) * radius, z: Math.sin(angle + 1.1) * radius };
      const up = { x: down.x - fall.x * 1.1, z: down.z - fall.z * 1.1 }; // he backs off to 2.5 m, but starts here
      const retreat = { x: down.x - fall.x * 2.5, z: down.z - fall.z * 2.5 }; // (inside the cage, or as far as it goes)
      const cut = Math.hypot(retreat.x, retreat.z);
      if (cut > FIGHTER_LIMIT) { retreat.x *= FIGHTER_LIMIT / cut; retreat.z *= FIGHTER_LIMIT / cut; }
      for (const cam of cams) {
        const found = countSpot({ fighters: [down, up], down: 0, fall, retreat, camera: cam, from: { x: 2.5, z: 2.5 }, cage });
        const body = downedBody(down, fall);
        const near = bodyDistance(body, found.spot);
        const where = `radius ${radius}, angle ${k}, camera ${cam.x},${cam.z}: ${JSON.stringify(found.spot)}`;
        // He backs off from 1.1 m to `retreat`: the spot keeps its room from where he will be, and is not on him now.
        assert.ok(near >= 1.0 && near <= 1.9, `${near.toFixed(2)} m from the nearest part, ${where}`);
        assert.ok(meshDistance(down, fall, found.spot) >= 0.9, `${meshDistance(down, fall, found.spot).toFixed(2)} m from the mesh, ${where}`);
        assert.ok(dist(found.spot, retreat) >= SPACING.room + 0.1 - 1e-9, `${dist(found.spot, retreat).toFixed(2)} m from where the standing fighter backs to, ${where}`);
        assert.ok(dist(found.spot, up) >= 0.9, `${dist(found.spot, up).toFixed(2)} m from the standing fighter, ${where}`);
        assert.ok(dist(found.spot, body.hips) >= 1.0 && dist(found.spot, body.head) >= 1.0, where);
        assert.ok(fenceGap(found.spot) >= SPACING.fence - 1e-9, where);
      }
    }
  }
});

test('a knockdown against the fence: the body is left where it lies and he still finds room beside it', () => {
  const down = { x: 3.6, z: 0 };
  const up = { x: 1.1, z: 0 };
  const fall = { x: 1, z: 0 };
  const found = countSpot({ fighters: [down, up], down: 0, fall, camera, from: { x: 0, z: -2 }, cage });
  const p = found.spot;
  assert.ok(fenceGap(p) >= SPACING.fence - 1e-9);
  assert.ok(meshDistance(down, fall, p) >= 1.0, `${meshDistance(down, fall, p).toFixed(2)} m from his body`);
  assert.ok(dist(p, up) >= SPACING.room, 'clear of the standing fighter');
  assert.ok(dist(p, down) <= 2.5, 'still close enough to watch him');
  // Backed into a corner of the cage with the other fighter close: the roomiest spot, never null, never on the body.
  const corner = { x: Math.cos(Math.PI / 8) * 3.95, z: Math.sin(Math.PI / 8) * 3.95 };
  const standing = { x: corner.x - 0.9, z: corner.z - 0.35 };
  const tight = countSpot({ fighters: [corner, standing], down: 0, fall: unitOf(0.9, 0.35), camera, from: { x: 0, z: 0 }, cage });
  assert.ok(tight && Number.isFinite(tight.spot.x));
  assert.ok(meshDistance(corner, unitOf(0.9, 0.35), tight.spot) >= 0.7, 'off his body even then');
  assert.ok(dist(tight.spot, corner) >= 0.7 + 0.2, 'and off his hips');
});

test('a count spot is never parked far off the body: fallen against the fence, the other fighter close, he stands on the near side', () => {
  // Found in the headless fight (referee idling 2.3 m off the body for a whole count): the fallen fighter lies against
  // the fence, the one still up has backed to 1.8 m, and the referee comes from the far side of the cage. The spot
  // beside his upper body on the far side is a long way round; the old weighing took a spot 2.3 m off him instead.
  const down = { x: -3.505, z: -1.706 };
  const up = { x: -1.529, z: 0.131 };
  const fall = awayFrom(down, up);
  const cams = [{ x: -3.8, z: 4.05 }, { x: -3.8, z: 4.05 }];
  const stuck = { x: -3.03, z: 1.41 };
  for (const commit of [null, stuck]) {
    const found = countSpot({ fighters: [up, down], down: 1, fall, ahead: [up, down], retreat: up, camera: cams, from: stuck, keep: [stuck, stuck], commit, cage });
    const mesh = meshDistance(down, fall, found.spot);
    assert.ok(mesh >= 1.2 - 0.07 && mesh <= 1.5 + 0.1, `${mesh.toFixed(2)} m from his body (commit ${JSON.stringify(commit)}): ${JSON.stringify(found.spot)}`);
    assert.ok(dist(found.spot, up) >= SPACING.room, `${dist(found.spot, up).toFixed(2)} m from the standing fighter`);
  }
  // Wherever he starts, a spot outside the band is never preferred to one inside it on any side: sweep him round the cage.
  for (let k = 0; k < 16; k++) {
    const angle = (k * Math.PI) / 8;
    const from = { x: Math.cos(angle) * 3.6, z: Math.sin(angle) * 3.6 };
    const found = countSpot({ fighters: [up, down], down: 1, fall, ahead: [up, down], retreat: up, camera: cams, from, keep: [from], cage });
    const mesh = meshDistance(down, fall, found.spot);
    assert.ok(mesh >= 1.2 - 0.07 && mesh <= 1.5 + 0.1, `from ${angle.toFixed(2)} rad: ${mesh.toFixed(2)} m from his body`);
  }
});

test('the fighter still up is where he backs to, not where he was heading: the near side is not shut by his old heading', () => {
  // Fighter 1 is down against the east fence; fighter 0 is still 1.1 m off him and was walking north-east a moment
  // ago (the guess of where he is heading), but he backs off west. The referee comes from the north: the spot
  // beside the body on his side is free by the time anyone is there, so he does not go 4.5 m round the other way.
  const down = { x: 3.4, z: 0.3 };
  const up = { x: 2.3, z: 0.6 };
  const fall = awayFrom(down, up);
  const gap = dist(up, down);
  const back = Math.max(0, 2.5 - gap) / gap;
  const retreat = { x: up.x + (up.x - down.x) * back, z: up.z + (up.z - down.z) * back };
  const heading = { x: up.x + Math.cos(1.18) * 1.2, z: up.z + Math.sin(1.18) * 1.2 };
  const from = { x: 2, z: 3 };
  const found = countSpot({ fighters: [up, down], down: 1, fall, ahead: [heading, down], retreat, camera, from, cage });
  assert.ok(dist(found.spot, retreat) >= 1.5, 'clear of where he is going');
  const mesh = meshDistance(down, fall, found.spot);
  assert.ok(mesh >= 1.2 - 0.07 && mesh <= 1.5 + 0.1, `${mesh.toFixed(2)} m from his body`);
  assert.ok(dist(found.spot, from) < 2, `${dist(found.spot, from).toFixed(2)} m to walk: on the side he is on, not round the whole body`);
});

test('the lens: a spot near the camera costs, so a referee is not parked in the picture', () => {
  assert.equal(cameraCrowd(null, { x: 0, z: 0 }), 0);
  assert.equal(cameraCrowd({ x: 0, z: 5.57 }, { x: 0, z: 0 }), 0);
  assert.ok(cameraCrowd({ x: 0, z: 5.57 }, { x: 0, z: 3.9 }) > cameraCrowd({ x: 0, z: 5.57 }, { x: 0, z: 2.0 }), 'nearer, more');
  assert.ok(cameraCrowd([{ x: 0, z: 5.57 }, { x: 5.57, z: 0 }], { x: 3.9, z: 0 }) > 0, 'either camera counts');
  // Fighters either side of the middle, the camera on the +z rail: he stands on the far side, not at the lens.
  for (const cam of [{ x: 0, z: 5.57 }, { x: 3.9, z: 3.9 }, { x: -5.57, z: 0 }]) {
    const found = watchSpot({ fighters: [{ x: -0.6, z: 0 }, { x: 0.6, z: 0 }], camera: [cam, cam], from: { x: 0, z: 2 }, keep: [{ x: 0, z: 2 }], cage });
    assert.ok(Math.hypot(found.spot.x - cam.x, found.spot.z - cam.z) >= SPACING.lens, `${JSON.stringify(found.spot)} is at the lens ${JSON.stringify(cam)}`);
  }
});

test('stopping a fight between two who stand close: a spot that is already clear, not the midpoint', () => {
  for (const gap of [0.6, 1.2, 2.2, 3.4]) {
    for (const angle of [0, 0.7, 1.9]) {
      const mid = { x: 0.4, z: -0.3 };
      const u = { x: Math.cos(angle), z: Math.sin(angle) };
      const fighters = [{ x: mid.x - u.x * gap / 2, z: mid.z - u.z * gap / 2 }, { x: mid.x + u.x * gap / 2, z: mid.z + u.z * gap / 2 }];
      const found = gapSpot({ fighters, camera, from: { x: 2, z: 2 }, cage });
      const near = Math.min(...fighters.map((f) => dist(found.spot, f)));
      assert.ok(near >= 1.5 - 1e-9, `gap ${gap}, angle ${angle}: ${near.toFixed(2)} m from a fighter`);
      assert.ok(segmentDistance(fighters[0], fighters[1], found.spot) >= 1.5 - 1e-9, 'not between them');
      assert.ok(dist(found.spot, mid) < 3, 'still near them');
      assert.ok(fenceGap(found.spot) >= SPACING.fence - 1e-9);
    }
  }
});

test('stopping a fight with a fighter down: clear of his body and of the one who stands', () => {
  const down = { x: 0.3, z: 0 };
  const up = { x: -0.7, z: 0.2 };
  const fall = awayFrom(down, up);
  const bodies = [downedBody(down, fall), null];
  const found = gapSpot({ fighters: [down, up], bodies, camera, from: { x: 0, z: -3 }, cage });
  assert.ok(meshDistance(down, fall, found.spot) >= 1.2 - 0.07, `${meshDistance(down, fall, found.spot).toFixed(2)} m from his body`);
  assert.ok(dist(found.spot, up) >= 1.5 - 1e-9, `${dist(found.spot, up).toFixed(2)} m from the one standing`);
  assert.ok(dist(found.spot, down) >= 1.2, 'and his hips');
});

test('beside the winner: about a metre off him, the loser clear whether he stands or lies', () => {
  const winner = { x: 1, z: 0 };
  const face = { x: 0, z: 1 }; // toward the camera
  const loser = { x: -0.2, z: 0 };
  const standing = besideSpot({ fighters: [winner, loser], winner: 0, face, camera, from: { x: 0, z: -3 }, cage });
  assert.ok(dist(standing.spot, winner) >= 1 - 1e-9 && dist(standing.spot, winner) <= 1.31, `${dist(standing.spot, winner)} m from the winner`);
  assert.ok(dist(standing.spot, loser) >= 1.5 - 1e-9, `${dist(standing.spot, loser).toFixed(2)} m from the loser`);
  const fall = awayFrom(loser, winner);
  const lying = besideSpot({ fighters: [winner, loser], winner: 0, bodies: [null, downedBody(loser, fall)], face, camera, from: { x: 0, z: -3 }, cage });
  assert.ok(meshDistance(loser, fall, lying.spot) >= 1.2 - 0.07, `${meshDistance(loser, fall, lying.spot).toFixed(2)} m from his body`);
  assert.ok(dist(lying.spot, winner) <= 1.31);
  // Cornered by the fence with the loser close: still the roomiest spot, never null.
  const wall = { x: 3.9, z: 0 };
  const cornered = besideSpot({ fighters: [wall, { x: 3.1, z: 0.2 }], winner: 0, face: { x: -1, z: 0 }, camera, from: { x: 0, z: 0 }, cage });
  assert.ok(cornered && Number.isFinite(cornered.spot.x) && fenceGap(cornered.spot) >= SPACING.fence - 1e-9);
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
const FIGHTER_LIMIT = FENCE - 0.47; // how far from the centre fight.js lets a fighter's root go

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
      if (r > FIGHTER_LIMIT) { f.x *= FIGHTER_LIMIT / r; f.z *= FIGHTER_LIMIT / r; }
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

test('backed against the fence by the fight walking onto him, he slides along it and keeps 1.45 m off', async () => {
  let backedOnto = 0;
  for (const [name, angle] of [['a flat of the fence', Math.PI / 2], ['a corner', Math.PI / 2 + Math.PI / 8], ['the camera side', -Math.PI / 2]]) {
    const referee = await newReferee();
    // They fight side by side near the middle; he settles square-on to them, behind them, toward the fence.
    const dir = { x: Math.cos(angle), z: -Math.sin(angle) }; // toward the fence he is at
    const at = (r, across) => ({ x: dir.x * r - dir.z * across, z: dir.z * r + dir.x * across });
    const fighters = [{ ...at(0.8, -0.55), down: false }, { ...at(0.8, 0.55), down: false }];
    const view = () => ({ phase: 'fight', fighters: fighters.map((f) => ({ ...f })), camera, knockdown: null, winner: null });
    for (let i = 0; i < 300; i++) referee.update(1 / 60, view());
    const start = referee.position;
    // Then the pair walks at him until the fence stops them.
    const toward = unitOf(start.x, start.z);
    let nearest = Infinity;
    let fastest = 0;
    let outermost = 0;
    let last = start;
    for (let i = 0; i < 480; i++) {
      for (const f of fighters) {
        f.x += toward.x * 1.2 / 60;
        f.z += toward.z * 1.2 / 60;
        const r = Math.hypot(f.x, f.z);
        if (r > FIGHTER_LIMIT) { f.x *= FIGHTER_LIMIT / r; f.z *= FIGHTER_LIMIT / r; }
      }
      referee.update(1 / 60, view());
      const q = referee.position;
      nearest = Math.min(nearest, ...fighters.map((f) => dist(f, q)));
      outermost = Math.max(outermost, Math.hypot(q.x, q.z));
      fastest = Math.max(fastest, dist(q, last) * 60);
      assert.ok(Math.hypot(q.x, q.z) <= cage.radius + 1e-6, 'inside his own limit');
      last = q;
    }
    const q = referee.position;
    assert.ok(Math.hypot(fighters[0].x, fighters[0].z) > FIGHTER_LIMIT - 0.05, `${name}: the fighters really are at the fence`);
    backedOnto = Math.max(backedOnto, outermost);
    assert.ok(nearest >= 1.45, `${name}: came within ${nearest.toFixed(2)} m of a fighter`);
    assert.ok(dist(q, fighters[0]) >= 1.45 && dist(q, fighters[1]) >= 1.45, `${name}: ends ${Math.min(dist(q, fighters[0]), dist(q, fighters[1])).toFixed(2)} m from the nearer one`);
    assert.ok(fastest <= 3.7, `${name}: moved at ${fastest.toFixed(2)} m/s`);
    referee.dispose();
  }
  assert.ok(backedOnto > cage.radius - 0.3, `he was backed onto the fence in at least one of them (${backedOnto.toFixed(2)} m out of ${cage.radius})`);
});

// A knockdown for the referee: fighter 1 goes down at (x, z), knocked there by fighter 0, who backs off to 2.5 m.
// Returns what the check needs: how long he takes to be beside him and the nearest he came to either.
async function knockdownRun({ settle, down, up, camera: cam = camera, seconds = 5 }) {
  const referee = await newReferee();
  const fighters = [{ ...settle[0], down: false }, { ...settle[1], down: false }];
  const view = (phase, knockdown = null) => ({ phase, fighters: fighters.map((f) => ({ ...f })), camera: cam, knockdown, winner: null });
  for (let i = 0; i < 240; i++) referee.update(1 / 60, view('fight')); // settles somewhere
  const start = referee.position;
  fighters[0] = { ...up, down: false };
  fighters[1] = { ...down, down: true };
  const fall = awayFrom(down, up);
  let nearestUp = Infinity;
  let nearestMesh = Infinity;
  let fastest = 0;
  let last = referee.position;
  let last0 = last;
  let arrived = null;
  let settled = null; // in the band 1.0 to 1.9 m off his body and standing still
  for (let i = 0; i < seconds * 60; i++) {
    // The fighter still up backs off from the one down to 2.5 m.
    const gap = dist(fighters[0], fighters[1]);
    if (gap < 2.5) {
      const back = (1.6 / 60) / gap;
      const r = Math.hypot(fighters[0].x + (fighters[0].x - fighters[1].x) * back, fighters[0].z + (fighters[0].z - fighters[1].z) * back);
      if (r < FIGHTER_LIMIT) { fighters[0].x += (fighters[0].x - fighters[1].x) * back; fighters[0].z += (fighters[0].z - fighters[1].z) * back; }
    }
    referee.update(1 / 60, view('knockdown', { fighter: 1 }));
    const p = referee.position;
    nearestUp = Math.min(nearestUp, dist(p, fighters[0]));
    // The body is only there once it has landed (about 0.8 s).
    if (i / 60 > 0.9) nearestMesh = Math.min(nearestMesh, meshDistance(fighters[1], fall, p));
    fastest = Math.max(fastest, dist(p, last) * 60);
    last = p;
    const mesh = meshDistance(fighters[1], fall, p);
    const far = (p.x - down.x) * fall.x + (p.z - down.z) * fall.z > 0;
    if (arrived === null && mesh >= 1.15 && mesh <= 1.75 && far && dist(p, fighters[0]) >= 1.5) arrived = i / 60;
    if (settled === null && i / 60 > 0.5 && mesh >= 1.0 && mesh <= 1.9 && dist(p, last0) * 60 < 0.3) settled = i / 60;
    last0 = p;
  }
  const end = referee.position;
  const result = { start, end, arrived, settled, nearestUp, nearestMesh, fastest, fall, fighters, act: referee.act };
  referee.dispose();
  return result;
}

test('a knockdown with the referee behind the fighter still up: round him, not through either of them', async () => {
  const run = await knockdownRun({
    settle: [{ x: -0.5, z: 0 }, { x: 0.5, z: 0 }],
    // Fighter 0 knocks fighter 1 down, standing between him and the referee, and backs off toward the referee.
    down: { x: 0, z: 0.25 }, up: { x: 0, z: -0.7 },
  });
  assert.ok(run.start.z < -2, JSON.stringify(run.start));
  assert.ok(run.nearestUp >= SPACING.pass - 0.05, `came within ${run.nearestUp.toFixed(2)} m of the fighter still up`);
  assert.ok(run.nearestMesh >= 0.7, `came within ${run.nearestMesh.toFixed(2)} m of the body`);
  assert.ok(run.fastest <= 4.5, `moved at ${run.fastest.toFixed(2)} m/s`); // a run is 4 m/s; a jump would be far more
  assert.ok(run.arrived !== null && run.arrived < 3, `beside him after ${run.arrived} s`);
  const mesh = meshDistance(run.fighters[1], run.fall, run.end);
  assert.ok(mesh >= 1.2 - 0.07 && mesh <= 1.5 + 0.25, `${mesh.toFixed(2)} m from his body`);
  assert.ok(run.end.z > run.fighters[1].z, 'on the far side of him from the fighter still up');
  assert.ok(fenceGap(run.end) >= SPACING.fence - 1e-6, 'inside the cage');
});

test('he is beside a downed fighter in under 3 s from anywhere in the cage, never over his body', async () => {
  let worst = 0;
  const cams = [camera, { x: 4, z: -4 }];
  for (const [i, angle] of [0.4, 2.1, 3.9, 5.2].entries()) {
    for (const [j, reach] of [0, 1.6, 3.0].entries()) {
      const down = { x: Math.cos(angle) * reach, z: Math.sin(angle) * reach };
      const away = { x: Math.cos(angle + 2.4 + j), z: Math.sin(angle + 2.4 + j) }; // where the other fighter stands from him
      const up = { x: down.x + away.x * 0.8, z: down.z + away.z * 0.8 };
      const mid = { x: (down.x + up.x) / 2, z: (down.z + up.z) / 2 };
      const run = await knockdownRun({
        settle: [{ x: mid.x - 0.5, z: mid.z }, { x: mid.x + 0.5, z: mid.z }], down, up, camera: cams[i % 2], seconds: 4,
      });
      const where = `angle ${angle}, reach ${reach}`;
      assert.ok(run.arrived !== null, `${where}: never beside him (ended ${JSON.stringify(run.end)})`);
      assert.ok(run.arrived <= 3, `${where}: ${run.arrived.toFixed(2)} s`);
      assert.ok(run.nearestMesh >= 0.6, `${where}: came within ${run.nearestMesh.toFixed(2)} m of the body`);
      assert.ok(run.nearestUp >= 0.9, `${where}: came within ${run.nearestUp.toFixed(2)} m of the fighter still up`);
      worst = Math.max(worst, run.arrived);
    }
  }
  assert.ok(worst <= 3, `slowest ${worst} s`);
});

test('the worst knockdowns a sweep found (the long way round the cage, the fighter up backing toward him): in the band and still inside 3 s', async () => {
  // [angle step, how far out the fallen fighter is, which way the other stands from him, camera]: scenarios from a
  // sweep of 378 knockdowns where the earlier referee took 3.3 to 3.6 s, or never settled (stuck 1.9 m off the body).
  const cams = [camera, { x: 4, z: -4 }, { x: -5, z: 0 }, { x: 0, z: -5.57 }];
  const worst = [[12, 2.6, 0, 0], [8, 3.2, 3, 3], [14, 3.2, 3, 1], [10, 3.2, 3, 1], [3, 2.6, 0, 3], [10, 3.6, 3, 1], [12, 3.2, 0, 0]];
  for (const [a, reach, j, c] of worst) {
    const angle = a * 0.3;
    const down = { x: Math.cos(angle) * reach, z: Math.sin(angle) * reach };
    const away = { x: Math.cos(angle + 2.0 + j * 0.7), z: Math.sin(angle + 2.0 + j * 0.7) };
    const up = { x: down.x + away.x * 0.9, z: down.z + away.z * 0.9 };
    const mid = { x: (down.x + up.x) / 2, z: (down.z + up.z) / 2 };
    const run = await knockdownRun({ settle: [{ x: mid.x - 0.5, z: mid.z }, { x: mid.x + 0.5, z: mid.z }], down, up, camera: cams[c], seconds: 5 });
    const where = `step ${a}, reach ${reach}, other ${j}, camera ${c}: start ${JSON.stringify(run.start)}`;
    assert.ok(run.settled !== null, `${where}: never settled in the band (ended ${meshDistance(run.fighters[1], run.fall, run.end).toFixed(2)} m off his body)`);
    assert.ok(run.settled < 3, `${where}: settled after ${run.settled.toFixed(2)} s`);
    const mesh = meshDistance(run.fighters[1], run.fall, run.end);
    assert.ok(mesh >= 1.2 - 0.07 && mesh <= 1.5 + 0.1, `${where}: ends ${mesh.toFixed(2)} m from his body`);
  }
});

test('a pair that keeps turning onto him at 1.6 m/s, with the fence behind him: he slides along it and keeps 1.45 m off', async () => {
  for (const angle of [0, 0.4, 0.8, Math.PI / 2]) {
    const referee = await newReferee();
    const dir = { x: Math.cos(angle), z: -Math.sin(angle) };
    const at = (r, across) => ({ x: dir.x * r - dir.z * across, z: dir.z * r + dir.x * across });
    const fighters = [{ ...at(0.8, -0.55), down: false }, { ...at(0.8, 0.55), down: false }];
    const view = () => ({ phase: 'fight', fighters: fighters.map((f) => ({ ...f })), camera, knockdown: null, winner: null });
    for (let i = 0; i < 300; i++) referee.update(1 / 60, view());
    let nearest = Infinity;
    let fastest = 0;
    let last = referee.position;
    for (let i = 0; i < 600; i++) {
      // Both turn onto wherever he is now (a chase no real pair makes, the worst case) and walk at him.
      const p = referee.position;
      const mid = { x: (fighters[0].x + fighters[1].x) / 2, z: (fighters[0].z + fighters[1].z) / 2 };
      const l = dist(p, mid) || 1;
      for (const f of fighters) {
        f.x += ((p.x - mid.x) / l) * 1.6 / 60;
        f.z += ((p.z - mid.z) / l) * 1.6 / 60;
        const r = Math.hypot(f.x, f.z);
        if (r > FIGHTER_LIMIT) { f.x *= FIGHTER_LIMIT / r; f.z *= FIGHTER_LIMIT / r; }
      }
      referee.update(1 / 60, view());
      const q = referee.position;
      nearest = Math.min(nearest, ...fighters.map((f) => dist(f, q)));
      fastest = Math.max(fastest, dist(q, last) * 60);
      last = q;
    }
    assert.ok(nearest >= 1.45, `from ${angle.toFixed(2)} rad: came within ${nearest.toFixed(2)} m of a fighter`);
    assert.ok(fastest <= 3.8, `from ${angle.toFixed(2)} rad: moved at ${fastest.toFixed(2)} m/s`);
    referee.dispose();
  }
});

test('a knockout: he steps in beside the loser, a spot already clear from the first frame, not between them', async () => {
  const referee = await newReferee();
  const winner = { x: 0.6, z: 0.1, down: false };
  const loser = { x: -0.5, z: 0, down: true };
  const view = () => ({ phase: 'ko', fighters: [winner, loser].map((f) => ({ ...f })), camera, knockdown: null, winner: 0 });
  const fall = awayFrom(loser, winner);
  referee.update(1 / 60, view());
  const first = referee.goal;
  assert.ok(dist(first, winner) >= 1.5 - 1e-6, `${dist(first, winner).toFixed(2)} m from the winner`);
  assert.ok(meshDistance(loser, fall, first) >= 1.2 - 0.07, `${meshDistance(loser, fall, first).toFixed(2)} m from the loser's body`);
  const mid = { x: (winner.x + loser.x) / 2, z: (winner.z + loser.z) / 2 };
  assert.ok(dist(first, mid) > 1.2, 'not the midpoint between them');
  let nearestMesh = Infinity;
  let nearestWinner = Infinity;
  for (let i = 0; i < 240; i++) {
    referee.update(1 / 60, view());
    const p = referee.position;
    if (i > 60) nearestMesh = Math.min(nearestMesh, meshDistance(loser, fall, p));
    if (i > 60) nearestWinner = Math.min(nearestWinner, dist(p, winner)); // he starts at the centre, 0.6 m from the winner
  }
  assert.ok(nearestMesh >= 0.7, `came within ${nearestMesh.toFixed(2)} m of the body`);
  assert.ok(nearestWinner >= SPACING.room - 0.1, `came within ${nearestWinner.toFixed(2)} m of the winner`);
  assert.equal(referee.act, 'ko');
  referee.dispose();
});

test('at the bell he walks to a spot already clear of both fighters, not their midpoint', async () => {
  for (const gap of [0.7, 1.4]) {
    const referee = await newReferee();
    const fighters = [{ x: -gap / 2, z: 0.2, down: false }, { x: gap / 2, z: 0.2, down: false }];
    const view = (extra = {}) => ({ phase: 'break', fighters: fighters.map((f) => ({ ...f })), camera, knockdown: null, winner: null, ...extra });
    referee.update(1 / 60, view({ roundJustEnded: true }));
    assert.equal(referee.act, 'separate');
    const goal = referee.goal;
    for (const f of fighters) assert.ok(dist(goal, f) >= 1.5 - 1e-6, `gap ${gap}: his spot is ${dist(goal, f).toFixed(2)} m from a fighter`);
    assert.ok(segmentDistance(fighters[0], fighters[1], goal) >= 1.5 - 1e-6, 'not between them');
    let nearest = Infinity;
    for (let i = 0; i < 300; i++) {
      referee.update(1 / 60, view());
      if (i > 30) nearest = Math.min(nearest, ...fighters.map((f) => dist(referee.position, f)));
    }
    assert.ok(nearest >= 1.0, `gap ${gap}: came within ${nearest.toFixed(2)} m`);
    referee.dispose();
  }
});
