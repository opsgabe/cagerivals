// The takedown: the octagon helper, the key at a normal clinch range, what the slam and a stuffed shot tell the
// player, the grab lining up across bodies, and a takedown at the fence leaving the fighters where they were.
// The fight runs headless (tools/strike-harness/takedown-probe.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOUNDS_INRADIUS, CAGE_CIRCUMRADIUS, CAGE_INRADIUS, cageDepth, fenceDistance, keepInside, nearestNormal,
} from '../../src/arena/cage-bounds.js';
import { ARENA } from '../../src/arena/arena-config.js';
import { fenceTable, grabTable, open, runTakedown, setUp } from '../strike-harness/takedown-probe.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

test('the octagon helper: the cage numbers come from the arena config and d(p) is the distance to the fence', () => {
  near(CAGE_INRADIUS, ARENA.cage.acrossFlats / 2);
  near(CAGE_INRADIUS, 4.57, 1e-9);
  near(BOUNDS_INRADIUS, 4.37, 1e-9);
  near(CAGE_CIRCUMRADIUS, 4.946, 1e-3);
  const F = CAGE_INRADIUS;
  near(fenceDistance(0, 0, F), F);
  near(fenceDistance(4, 0, F), F - 4);
  near(fenceDistance(0, 4, F), F - 4);                    // every flat k * 45 degrees has the same inradius
  near(fenceDistance(3 * Math.SQRT1_2, 3 * Math.SQRT1_2, F), F - 3);
  const a = Math.PI / 8;                                  // a post stands between two flats, on the fence line
  near(fenceDistance(Math.cos(a) * CAGE_CIRCUMRADIUS, Math.sin(a) * CAGE_CIRCUMRADIUS, F), 0, 1e-9);
  near(cageDepth(Math.cos(a) * 4, Math.sin(a) * 4), 4 * Math.cos(a));  // 4 m out toward a post is only 3.7 m along the flat
  assert.ok(fenceDistance(4.5, 0, F) < fenceDistance(4.5 * Math.cos(a), 4.5 * Math.sin(a), F), 'at the same radius a point toward a post has more room than one toward a flat');
  assert.deepEqual(nearestNormal(4, 0.5).map(v => Math.round(v * 1000) / 1000), [1, 0]);
});

test('keepInside slides a body along the flat: only the part of the move into the fence is taken back', () => {
  const F = CAGE_INRADIUS, p = { x: 5, z: 1.5 };
  const move = keepInside(p, F, 0.47);
  near(p.x, F - 0.47);
  near(p.z, 1.5);                                         // the motion along the flat is kept
  near(move.x, F - 0.47 - 5); near(move.z, 0);
  const inside = { x: 2, z: 1 };
  keepInside(inside, F, 0.47);
  assert.deepEqual(inside, { x: 2, z: 1 });               // nothing moves when there is room
  const corner = { x: 5, z: 5 };                          // two flats press at once
  keepInside(corner, F, 0.47);
  assert.ok(fenceDistance(corner.x, corner.z, F) >= 0.47 - 1e-9);
  const lean = { x: 0, z: 0 };
  keepInside(lean, F, -0.25);                             // a head may lean 0.25 m past the fence
  assert.deepEqual(lean, { x: 0, z: 0 });
});

test('a player takedown key at a normal clinch range starts, and is finished or visibly stuffed', async () => {
  const ctx = await open();
  const { runner } = ctx, { fight, you, cpu, lab } = runner;
  const seen = [];
  const off = fight.onEvent(e => seen.push(e.type === 'message' ? `msg:${e.text}` : e.type));
  const press = (range, stamina) => {
    setUp(ctx, { x: 0, z: 0 }, { x: 0, z: range }, { defStamina: stamina, seed: Math.round(range * 100) + stamina });
    seen.length = 0;
    lab.send('keydown', 'KeyC'); lab.step(); lab.send('keyup', 'KeyC');
    const started = /^tdAtt/.test(you.move?.anim ?? '');
    for (let i = 0; i < lab.frames(6) && (you.move || cpu.move || you.pair || cpu.pair); i++) lab.step();
    return { started, seen: [...seen] };
  };
  for (const range of [0.7, 1.0, 1.15, 1.3]) {
    for (const stamina of [20, 100]) {
      const r = press(range, stamina);
      assert.ok(r.started, `range ${range}, defender stamina ${stamina}: the press starts a takedown`);
      assert.ok(r.seen.includes('takedown') !== r.seen.includes('takedownDefended'), `range ${range}: finished or defended, not both: ${r.seen}`);
    }
  }
  const far = press(1.5, 20);
  assert.ok(!far.started, 'out of reach: no takedown');
  assert.ok(far.seen.includes('msg:TOO FAR'), 'and it says why');
  off();
  runner.dispose();
});

test('the slam is the word and the stop: TAKEDOWN comes at the impact, and a stuffed shot says so', async () => {
  const ctx = await open();
  const { runner } = ctx, { fight, hooks, you, cpu, lab } = runner;
  const play = finish => {
    setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 40 });
    const events = [];
    let t = 0;
    const off = fight.onEvent(e => events.push([e.type === 'message' ? `msg:${e.text}` : e.type, t]));
    const rng = Math.random; Math.random = () => (finish ? 0.001 : 0.999);
    hooks.attemptTakedown(you, cpu);
    Math.random = rng;
    const impact = cpu.td.impact / 1.5;
    for (let i = 0; i < lab.frames(5); i++) { lab.step(); t += lab.dt; }
    off();
    return { events, when: name => events.find(e => e[0] === name)?.[1], impact };
  };
  const landed = play(true);
  assert.ok(landed.when('takedown') > 0.3, `the takedown event is the slam, not the press (at ${landed.when('takedown')} s)`);
  near(landed.when('msg:TAKEDOWN!'), landed.when('takedown'), 0.1);
  const stuffed = play(false);
  assert.ok(stuffed.when('takedownDefended') > 0.2 && !stuffed.when('takedown'), 'a stuffed shot is defended, not a takedown');
  assert.ok(stuffed.events.some(e => /^msg:(SPRAWL!|PUSHED OFF!)$/.test(e[0])), 'and says so');
  runner.dispose();
});

test('the grab lines up within a few cm across bodies, and the shot is stuffed before the hands arrive', async () => {
  const rows = [];
  for (const pairs of [
    [{ a: ['Male', 'Middleweight', '1.80'], d: ['Female', 'Lightweight', '1.80'] }],
    [{ a: ['Female', 'Lightweight', '1.72'], d: ['Male', 'Heavyweight', '1.90'] }],
  ]) rows.push(...await grabTable({ pairs }));
  for (const r of rows.filter(r => r.outcome === 'finish')) {
    assert.ok(r.started, `${r.attacker} vs ${r.victim}: started`);
    assert.ok(r.grip.hand <= 0.08, `${r.attacker} vs ${r.victim}: hands within 8 cm of the thighs (${r.grip.hand})`);
    assert.ok(r.overlap.torsoLegs > -0.3, `${r.attacker} vs ${r.victim}: bodies do not sink into each other (${r.overlap.torsoLegs})`);
  }
  for (const r of rows.filter(r => r.outcome === 'stuffed')) assert.ok(r.grip.hand > 0.15, 'a stuffed shot never gets its hands on the legs');
});

test('a takedown at the fence leaves the fighters where they were, and nobody ends past the fence', async () => {
  const ctx = await open();
  const rows = await fenceTable(ctx, { angles: [0, 22.5] });
  ctx.runner.dispose();
  assert.equal(rows.length, 8);
  for (const r of rows) {
    const label = `${r.kind} ${r.angle}, ${r.pinned} pinned, ${r.outcome}`;
    assert.ok(r.started, `${label}: started`);
    // The old pre-slide took both fighters 1.0 to 2.3 m toward the centre; now whoever is against the fence stays put
    // (the victim lies against it: at most 0.25 m closer, the root clamp), and nobody is pushed inward by more than the
    // travel the clip really takes them.
    const pinned = r.pinned === 'att' ? 'att' : 'def';
    assert.ok(r.movedAlongNormal[pinned] > -0.5, `${label}: the fighter at the fence was pushed ${r.movedAlongNormal[pinned]} m toward the centre`);
    const limit = (CAGE_INRADIUS - 0.2) / (r.kind === 'flat' ? 1 : Math.cos(Math.PI / 8)) + 0.02;
    assert.ok(r.farthestHipsAlongNormal.def <= limit + 0.3 && r.farthestHipsAlongNormal.att <= limit + 0.3, `${label}: hips ${JSON.stringify(r.farthestHipsAlongNormal)} stay inside the fence`);
  }
  // A victim slammed against the fence lies head toward it, so the pair slides inward just far enough to keep his head and hands
  // inside the cage (arena/24 ground fence: it used to leave them 0.5 m through it, so the old rule here was "not moved inward" at all).
  // Still a small slide, far from the old pre-slide.
  for (const r of rows.filter(r => r.pinned === 'def' && r.outcome === 'finish')) {
    assert.ok(r.movedAlongNormal.def >= -0.3, `a victim against the fence slides in at most the head's overhang (${r.movedAlongNormal.def})`);
  }
});

test('the fight reports the hips as x and z', async () => {
  const ctx = await open();
  const { runner } = ctx, { fight, you, cpu, lab } = runner;
  setUp(ctx, { x: 0, z: 0 }, { x: 0, z: 1 }, { defStamina: 20 });
  runTakedown(ctx, { finish: true, seconds: 0.5 });
  const state = fight.getState();
  const hips = f => f.bones.Hips.getWorldPosition(f.root.position.clone());
  for (const [i, f] of [you, cpu].entries()) {
    const h = hips(f);
    near(state.fighters[i].x, h.x, 1e-6); near(state.fighters[i].z, h.z, 1e-6);
  }
  assert.ok(Math.hypot(state.fighters[1].x - cpu.root.position.x, state.fighters[1].z - cpu.root.position.z) > 0.2, 'mid-takedown the hips are not at the root');
  void lab;
  runner.dispose();
});
